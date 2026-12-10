// deck studio — 작업 화면 서버. 브라우저(studio-ui/dist/studio.html 한 파일)와 질문 훅(scripts/hook-studio.mjs) 사이를 잇는다.
//
// 흐름: 훅이 Claude의 질문을 /hook/ask로 맡긴다 → 화면이 보여 주고 답을 /api/answer로 보낸다 → 답을 덱 폴더 · 디스크에 적은 뒤 훅에 돌려준다.
// 보안: 127.0.0.1에만 연다. 화면은 주소의 토큰(?t=), 훅은 다른 토큰(x-deck-hook)이 맞아야 하고, Host가 다르면 거절(DNS 재바인딩 방어),
// 화면의 POST는 같은 Origin일 때만. 파일은 decks/ 안 실제 경로의 장 그림 · 판 · 최종본만 내준다. progress.json은 쓰지 않는다(새 덱 만들기만 init으로).
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { ROOT } from '../tokens.js';
import { MAX_BYTES, SCHEMA_PATH, applyIntake, logoProblem, openBrowser as openDefault, safeName, uniquePath, validateFields } from '../intake.js';
import { guessType, intakeNotes } from '../intake-rules.js';
import { feedbackItems, gateHash, init, isLegacy, latestSnapshot, load, openStage, researchOf } from '../progress.js';
import { lintFile } from '../lint.js';
import { storyBlocks, applyStory } from '../story-apply.js';
import { autoAllow, describe, splitHint, inside } from './allow.js';
import { studioHome, connFile } from './conn.js';
import { deckCard, deckDetail, deckDirs, draftView, finalView, fingerprint, storyView, titleOf } from './view.js';
import { draftAnswer, finalAnswer, storyAnswer, writeReview } from './review.js';

/** 화면 파일 — 배포판은 DECK_STUDIO_HTML로 다른 경로를 줄 수 있다 */
export const STUDIO_HTML = process.env.DECK_STUDIO_HTML || path.join(ROOT, 'studio-ui', 'dist', 'studio.html');
/** 전용 화면으로 여는 질문 제목(header) */
export const KINDS = { '시작': 'home', '목차 확인': 'story', '시안 확인': 'draft', '최종본 확인': 'final', '다음 작업': 'next' };
const FILE_OK = /^[^/]+\/(05_qa\/(work|v\d+)\/png\/slide-\d+\.png|04_out\/v\d+\/deck\.(pptx|pdf)|final\/[^/]+\.(pptx|pdf))$/;
const TYPES = { '.png': 'image/png', '.pdf': 'application/pdf', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
const ASKED_IN_TERMINAL = '답을 기다리는 질문이 터미널에 있습니다';
const FAILURE = { rate_limit: '사용량 한도에 닿았습니다. 한도가 풀린 뒤 이어 주세요.', authentication_failed: '로그인이 풀렸습니다. 터미널에서 /login을 입력해 주세요.', billing_error: '결제 정보에 문제가 있습니다.', server_error: 'Claude 서버가 응답하지 않습니다.', max_output_tokens: '한 번에 쓸 수 있는 길이를 넘었습니다.' };

const same = (a, b) => {
  const [x, y] = [Buffer.from(String(a ?? '')), Buffer.from(String(b ?? ''))];
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const alivePid = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
const fail = (code, message) => Object.assign(new Error(message), { code });
/** 화면 파일과 서버 코드의 지문 — 업데이트 뒤 예전 서버가 떠 있으면 /start가 새로 띄운다 */
export function buildStamp(html = STUDIO_HTML) {
  const h = crypto.createHash('sha256');
  const here = path.join(ROOT, 'engine', 'src', 'studio');
  for (const f of [html, ...fs.readdirSync(here).sort().map((n) => path.join(here, n))]) if (fs.existsSync(f)) h.update(fs.readFileSync(f));
  return h.digest('hex').slice(0, 16);
}

/**
 * 서버를 연다. opts: project · decksDir · port · token · hookToken · html · open(주소를 여는 함수, null이면 안 엶) · wait(시험용 시간 값)
 * 반환: { url, port, token, hookToken, close(), idle() }
 */
export function startStudio({ project, decksDir = path.join(project, 'decks'), port = 0, token = crypto.randomBytes(16).toString('hex'), hookToken = crypto.randomBytes(16).toString('hex'), html = STUDIO_HTML, maxBytes = MAX_BYTES, open = openDefault, onExit, wait = {} } = {}) {
  if (!fs.existsSync(html)) throw new Error(`작업 화면 파일이 없습니다: ${html} — studio-ui에서 npm run build`);
  const T = { tab: 30000, poll: 15000, idle: 10 * 60000, tick: 2000, settle: 2000, ...wait };
  const page = fs.readFileSync(html);
  const stamp = buildStamp(html);
  const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  const storeFile = path.join(studioHome(), `${path.basename(connFile(project), '.json')}.store.json`);
  const store = { memos: {}, received: {}, answers: {}, ...readJson(storeFile) };

  const clients = new Set();
  const waiters = new Set();
  let lastTab = 0; // 마지막 탭이 닫힌 시각
  let quietSince = Date.now();
  const S = { session: null, claudePid: null, transcript: null, engaged: false, requests: [], permissions: [], status: 'waiting', message: undefined, statusAt: Date.now(), nudged: false, startedAt: new Date().toISOString(), ended: false, defaults: {}, hinted: new Set() };

  function readJson(f) {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {
      return {};
    }
  }
  function saveStore() {
    fs.mkdirSync(studioHome(), { recursive: true, mode: 0o700 });
    const tmp = `${storeFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, storeFile);
  }
  const changed = () => {
    for (const r of clients) r.write('data: 1\n\n');
    for (const w of [...waiters]) w();
  };
  const current = () => {
    try {
      const slug = fs.readFileSync(path.join(decksDir, '.current'), 'utf8').trim();
      const dir = path.join(decksDir, slug);
      return slug && !slug.includes('/') && fs.existsSync(path.join(dir, 'progress.json')) ? dir : null;
    } catch {
      return null;
    }
  };
  const deckBySlug = (slug) => {
    const dir = path.join(decksDir, path.basename(String(slug || '')));
    if (!slug || !fs.existsSync(path.join(dir, 'progress.json'))) throw fail(404, '없는 덱입니다');
    return dir;
  };
  // 웹 자동 허용은 착수(조사 여부 · 검색 금지어 확인)가 끝난 덱만
  const startDone = (dir) => {
    const d = load(dir);
    return !isLegacy(d) && d.stages.find((s) => s.id === 1)?.status === 'done';
  };
  const pending = () => S.requests.find((r) => r.status === 'pending') || null;
  const setStatus = (status, message) => {
    if (S.status === status && S.message === message) return;
    Object.assign(S, { status, message, statusAt: Date.now() });
  };
  const working = () => {
    S.ended = false;
    setStatus('working');
  };

  // ── 화면에 보낼 상태 ─────────────────────────────
  const lastActivity = () => {
    let t = S.statusAt;
    const bump = (f) => {
      try {
        t = Math.max(t, fs.statSync(f).mtimeMs);
      } catch {}
    };
    if (S.transcript) {
      bump(S.transcript);
      const sub = path.join(S.transcript.replace(/\.jsonl$/, ''), 'subagents');
      try {
        for (const n of fs.readdirSync(sub)) if (n.endsWith('.jsonl')) bump(path.join(sub, n));
      } catch {}
    }
    return new Date(Math.min(t, Date.now())).toISOString();
  };
  const requestView = (r) => {
    const dir = current();
    const base = { id: r.id, kind: r.kind, questions: r.questions };
    const question = r.questions[0]?.question;
    if (r.kind === 'story') return { ...base, story: storyView(dir, { question }) };
    if (r.kind === 'draft') return { ...base, draft: draftView(dir, { question }) };
    if (r.kind === 'final') return { ...base, final: finalView(dir, { received: false }) };
    return base;
  };
  const needs = (r) => ({ story: '목차 확인이 필요합니다', draft: '시안 확인이 필요합니다', final: '받을 파일이 준비됐습니다', ask: '답할 질문이 있습니다' })[r?.kind] || '';
  const memosOf = (dir) => (store.memos[path.basename(dir)] || []).map((m) => m.text);
  /** 완성 화면을 보일 때 — 받은 뒤이거나 「다음 작업」을 묻는 중. 고칠 곳을 남기면 다시 작업 중으로 */
  const shownFinal = (dir, open, req) => {
    if (open != null && open !== 5) return null;
    const f = finalView(dir);
    const got = !!f && store.received[path.basename(dir)] === f.version;
    if (!f || !(got || (open == null && req?.kind === 'next')) || feedbackItems(dir).some((i) => i.status === '열림')) return null;
    return { ...f, received: got };
  };
  function state() {
    const dir = S.engaged ? current() : null;
    const req = pending();
    const decks = deckDirs(decksDir).map((d) => deckCard(d, { isCurrent: d === dir, needsYou: d === dir ? needs(req) : '', working: S.status === 'working' }));
    const open = dir && !isLegacy(load(dir)) ? openStage(load(dir)) : null;
    return {
      project: path.basename(project),
      stamp,
      live: { status: S.status, lastActivityAt: lastActivity(), ...(S.message ? { message: S.message } : {}), ...(S.message === ASKED_IN_TERMINAL ? { inTerminal: true } : {}) },
      decks,
      deck: dir ? deckDetail(dir, { startedAt: S.startedAt, memos: memosOf(dir) }) : null,
      final: dir ? shownFinal(dir, open, req) : null,
      request: req ? requestView(req) : null,
      permissions: S.permissions.filter((p) => p.status === 'pending').map(({ id, title, detail }) => ({ id, title, detail })),
      maxBytes,
      defaults: S.defaults,
    };
  }

  // ── 질문 ────────────────────────────────────────
  /** 전용 화면 질문인데 보여 줄 것이 없으면 이유를 돌려준다(Claude가 먼저 만들게) */
  function notReady(kind, questions) {
    if (kind !== 'ask' && questions.length > 1) return `「${questions[0].header}」은 한 번에 하나만 묻습니다 — 다른 질문은 먼저 따로 물으세요.`;
    if (kind === 'ask' && questions.some((q) => KINDS[q.header])) return `「${questions.find((q) => KINDS[q.header]).header}」은 다른 질문과 함께 묻지 않고 혼자 묻습니다.`;
    if (['home', 'next', 'ask'].includes(kind)) return '';
    const dir = current();
    if (!dir) return '현재 덱이 없습니다 — deck use <덱> 먼저.';
    if (kind === 'story' && !storyView(dir).items.length) return '02_story/storyline.md에 장이 없습니다 — 목차를 먼저 쓰세요.';
    if (kind === 'draft') {
      const v = latestSnapshot(dir);
      if (!v || !draftView(dir).slides.length) return '보여 줄 판이 없습니다 — deck render · deck snapshot 먼저.';
    }
    if (kind === 'final' && !finalView(dir)) return '최종본이 없습니다 — deck finalize 먼저.';
    return '';
  }
  /** 같은 것을 다시 물었나 — 답을 적어 두고 전하지 못한 채 세션이 끊겼을 때 이어 준다 */
  const askKey = (kind, questions) => {
    const dir = current();
    const what = kind === 'story' ? gateHash(dir, '목차') : kind === 'draft' ? gateHash(dir, '시안') : kind === 'ask' ? JSON.stringify(questions) : '';
    return what ? crypto.createHash('sha256').update(`${kind}|${path.basename(dir || '')}|${what}`).digest('hex').slice(0, 20) : '';
  };
  function deliver(req, result) {
    const dir = current();
    const memos = dir ? store.memos[path.basename(dir)] || [] : [];
    let { context = '' } = result;
    if (memos.length && req.kind !== 'home') {
      context = [context, `작업하는 동안 사용자가 남긴 메모 ${memos.length}개(이번에 함께 반영):\n${memos.map((m) => `- ${m.text}`).join('\n')}`].filter(Boolean).join('\n\n');
      delete store.memos[path.basename(dir)];
    }
    req.result = { answers: result.answers, context };
    const key = askKey(req.kind, req.questions);
    if (key) store.answers[key] = { at: new Date().toISOString(), ...req.result };
    req.key = key;
    saveStore(); // 답은 디스크에 먼저 — 그다음 훅에 돌려준다
    req.status = 'answered';
    S.startedAt = new Date().toISOString();
    S.nudged = false;
    working();
    changed();
  }
  const answerAll = (req, text) => Object.fromEntries(req.questions.map((q) => [q.question, text]));

  function makeSlug(title) {
    const words = (title.toLowerCase().match(/[a-z0-9]+/g) || []).join('-').slice(0, 32).replace(/-+$/, '');
    const d = new Date();
    const day = `${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const base = /[a-z]/.test(words) ? words : `deck-${day}`;
    const month = new Date().toISOString().slice(0, 7);
    for (let i = 1; ; i++) {
      const dir = path.join(decksDir, `${month}-${base}${i > 1 ? `-${i}` : ''}`);
      if (!fs.existsSync(dir)) return dir;
    }
  }
  const useDeck = (dir) => {
    fs.mkdirSync(decksDir, { recursive: true });
    fs.writeFileSync(path.join(decksDir, '.current'), path.basename(dir));
    S.engaged = true;
  };

  async function createDeck(req, form) {
    let raw;
    try {
      raw = JSON.parse(String(form.get('fields') || '{}'));
    } catch {
      throw fail(400, '칸 값을 읽지 못했습니다');
    }
    const { values, errors } = validateFields(raw, schema);
    const logo = form.get('logo');
    const hasLogo = logo && typeof logo !== 'string';
    if (hasLogo && logoProblem(logo.name, schema)) errors.push(logoProblem(logo.name, schema));
    if (errors.length) throw fail(400, errors.join(' · '));
    const ask = S.requests.find((r) => r.id === String(form.get('id')) && r.status === 'pending' && ['home', 'next'].includes(r.kind));
    if (!ask) throw fail(409, '지금은 새 덱을 시작할 수 없습니다. 만들던 덱을 마친 뒤 다시 눌러 주세요.');
    ask.status = 'answering';
    let dir = null;
    try {
      dir = makeSlug(values.title);
      init(dir, { title: '', type: guessType(schema.recommend, `${values.title} ${values.overview}`) });
      const inbox = path.join(dir, '00_inbox');
      const saved = [];
      const put = async (f) => {
        const to = uniquePath(inbox, safeName(f.name));
        fs.writeFileSync(to, Buffer.from(await f.arrayBuffer()));
        saved.push(`00_inbox/${path.basename(to)}`);
        return saved.at(-1);
      };
      for (const f of form.getAll('files')) if (typeof f !== 'string') await put(f);
      if (hasLogo) values['brand.logo'] = await put(logo);
      applyIntake(dir, values, saved);
      fs.writeFileSync(path.join(dir, 'intake.json'), JSON.stringify({ at: new Date().toISOString(), source: 'studio', values, files: saved }, null, 1));
      useDeck(dir);
      const label = (k) => schema.fields.find((f) => f.key === k)?.options?.find((o) => o.value === values[k])?.label || values[k];
      const notes = intakeNotes(schema, values);
      deliver(ask, {
        answers: answerAll(ask, `새 덱을 만듭니다: ${values.title}`),
        context: [
          `작업 화면에서 새 덱 입력을 받았습니다. 덱 폴더 decks/${path.basename(dir)}(현재 덱으로 지정됨). brief.md 앞머리 · 개요와 00_inbox는 채워졌으니 같은 것을 다시 묻지 말고 1단계 남은 칸(유형 · 목적 · 청중 · 결정)을 개요에서 추론해 채운 뒤 이어 갑니다.`,
          `고른 값: ${label('mode')} · ${label('size')} · 본문 약 ${values.length}장 · 리서치 ${label('research')} · 출처 ${label('citations')} · 포인트 컬러 ${values['brand.accent'] || '무채색'} · 로고 ${values['brand.logo'] || '없음'} · 검색 금지어 ${values.confidential_terms?.length ? values.confidential_terms.join(', ') : '없음'}`,
          `받은 자료 ${saved.length}개${saved.length ? `: ${saved.join(', ')}` : ''}`,
          ...notes.map((n) => `안내: ${n}`),
        ].join('\n'),
      });
      return { slug: path.basename(dir), files: saved };
    } catch (e) {
      if (ask.status === 'answering') ask.status = 'pending';
      throw e;
    }
  }

  /** /start 때 이미 들은 것(제목 · 개요)과 설치 때 정한 값(색 · 크기) — 새 덱 화면의 처음 값 */
  function cleanDefaults(d = {}) {
    const out = { title: str(d.title, 200), overview: str(d.overview), accent: /^#?[0-9A-Fa-f]{6}$/.test(String(d.accent || '')) ? `#${String(d.accent).replace('#', '').toUpperCase()}` : '', size: ['16x9', '4x3', 'a4'].includes(d.size) ? d.size : '' };
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
  }
  const str = (v, n = 4000) => String(v ?? '').slice(0, n).trim();
  const list = (v) => (Array.isArray(v) ? v : []);
  function answer(body) {
    const req = S.requests.find((r) => r.id === body.id);
    if (!req || req.status !== 'pending') throw fail(409, req ? '이미 답한 질문입니다' : '지난 질문입니다. 화면을 새로 고쳐 주세요.');
    const kind = body.kind;
    if (['home', 'next'].includes(req.kind) && kind === 'home') {
      const dir = deckBySlug(body.slug);
      if (isLegacy(load(dir))) throw fail(400, '이전 방식으로 만든 덱은 이어서 만들 수 없습니다');
      useDeck(dir);
      const open = openStage(load(dir));
      return deliver(req, { answers: answerAll(req, `이어서 만듭니다: ${titleOf(dir)}`), context: open ? `이어 갈 덱: decks/${path.basename(dir)}(현재 덱으로 지정됨). deck progress로 남은 조건을 보고 다음 확인 지점까지 이어 갑니다.` : `decks/${path.basename(dir)}(현재 덱으로 지정됨)은 완성된 덱입니다. 바로 「다음 작업」을 묻습니다.` });
    }
    const dir = current();
    if (req.kind === 'ask' && kind === 'ask') {
      const answers = Object.fromEntries(req.questions.map((q) => [q.question, str(body.answers?.[q.question])]));
      if (Object.values(answers).some((a) => !a)) throw fail(400, '답하지 않은 질문이 있습니다');
      return deliver(req, { answers });
    }
    if (req.kind === 'story' && kind === 'story') {
      const now = storyView(dir);
      if (body.hash !== now.hash) throw (changed(), fail(409, '그사이 목차가 바뀌었습니다. 새 목차로 다시 보여 드립니다.'));
      const review = {
        kind: 'story', action: body.action === 'comments' ? 'comments' : 'approve', hash: body.hash,
        edits: list(body.edits).map((e) => ({ id: str(e.id, 8), ...(e.title != null ? { title: str(e.title, 300) } : {}), ...(e.subtitle != null ? { subtitle: str(e.subtitle, 600) } : {}) })),
        order: body.order ? list(body.order).map((o) => ({ id: str(o.id, 8), section: str(o.section, 200) })) : null,
        removed: list(body.removed).map((x) => str(x, 8)),
        comments: list(body.comments).map((c) => ({ slide: str(c.slide, 8), text: str(c.text) })).filter((c) => c.text),
        overall: str(body.overall),
      };
      try {
        applyStory(fs.readFileSync(path.join(dir, '02_story', 'storyline.md'), 'utf8'), review); // 적용할 수 있는지 먼저 본다(쓰지 않음)
      } catch (e) {
        throw fail(400, e.message);
      }
      if (review.action === 'comments' && !review.comments.length && !review.overall) throw fail(400, '의견이 비었습니다');
      const left = now.items.filter((x) => !review.removed.includes(x.id) && x.kind === 'body').length;
      const { rel } = writeReview(dir, review);
      const r = storyAnswer(dir, review, rel, { body: left, requested: now.requested });
      return deliver(req, { answers: answerAll(req, r.answer), context: r.context });
    }
    if (req.kind === 'draft' && kind === 'draft') {
      const v = latestSnapshot(dir);
      if (body.version !== v || body.hash !== gateHash(dir, '시안')) throw (changed(), fail(409, '그사이 새 판이 나왔습니다. 새 판으로 다시 보여 드립니다.'));
      const num = (x) => (Number.isFinite(Number(x)) && x != null ? Math.min(1, Math.max(0, Number(x))) : undefined);
      const review = {
        kind: 'draft', action: body.action === 'comments' ? 'comments' : 'approve', version: v, hash: body.hash,
        comments: list(body.comments).map((c) => ({ no: Number(c.no) || null, slide: str(c.slide, 8), ...(num(c.x) != null ? { x: num(c.x), y: num(c.y) ?? 0 } : {}), text: str(c.text) })).filter((c) => c.text),
        overall: str(body.overall),
      };
      if (review.action === 'comments' && !review.comments.length && !review.overall) throw fail(400, '의견이 비었습니다');
      const { rel } = writeReview(dir, review);
      const r = draftAnswer(dir, review, rel);
      return deliver(req, { answers: answerAll(req, r.answer), context: r.context });
    }
    if (['final', 'next'].includes(req.kind) && kind === 'final') {
      const overall = str(body.overall);
      if (!overall) throw fail(400, '의견이 비었습니다');
      const review = { kind: 'final', action: 'comments', version: finalView(dir)?.version || latestSnapshot(dir), comments: [], overall };
      const { rel } = writeReview(dir, review);
      const r = finalAnswer(dir, review, rel);
      delete store.received[path.basename(dir)];
      return deliver(req, { answers: answerAll(req, r.answer), context: r.context });
    }
    throw fail(400, '이 질문에 맞지 않는 답입니다');
  }

  function received(body) {
    const req = S.requests.find((r) => r.id === body.id);
    const dir = current();
    const f = dir && finalView(dir);
    if (!f) throw fail(404, '최종본이 없습니다');
    store.received[path.basename(dir)] = f.version;
    saveStore();
    if (req?.kind === 'final' && req.status === 'pending') deliver(req, { answers: answerAll(req, '받았습니다'), context: `사용자가 최종본(${f.version})을 ${body.kind === 'pdf' ? 'PDF' : 'PPTX'}로 받아 확인했습니다. deck done 5 --confirm "…" 으로 마친 뒤 「다음 작업」을 묻습니다.` });
    else changed();
  }

  /** 고친 문구를 같은 글 규칙으로 — 임시 사본에서 앞뒤를 견준다(덱 폴더에 쓰지 않음) */
  function checkCopy({ id, title, subtitle }) {
    const dir = current();
    const file = path.join(dir, '02_story', 'storyline.md');
    const text = fs.readFileSync(file, 'utf8');
    if (!storyBlocks(text).some((b) => b.id === id)) return [];
    if (!str(title)) return ['제목이 비었습니다.'];
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-check-'));
    try {
      fs.mkdirSync(path.join(tmp, '02_story'));
      for (const f of ['brief.md']) if (fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(dir, f), path.join(tmp, f));
      const to = path.join(tmp, '02_story', 'storyline.md');
      fs.writeFileSync(to, applyStory(text, { edits: [{ id, title: str(title, 300), subtitle: str(subtitle, 600) }] }).text);
      const say = {
        'CP-01': (m) => (/2줄|3줄|줄입니다/.test(m) ? '제목이 두 줄로 넘어갑니다. 핵심만 남기고 나머지는 부제로 옮기면 잘 보입니다.' : /문장/.test(m) ? '제목은 문장보다 핵심 낱말로 끝내면 눈에 잘 들어옵니다.' : ''),
        'CP-02': (m) => (/겹칩/.test(m) ? '부제가 제목과 비슷합니다. 제목에 없는 내용을 적으면 좋습니다.' : ''),
        'CP-03': () => '숫자와 단위를 확인해 주세요. 예: 74%, 3,200억 원',
        'DS-30': () => '부제가 길어 본문 자리를 침범합니다. 조금 줄여 주세요.',
        'AT-14': () => '이모지나 장식 기호가 들어 있습니다.',
      };
      const notes = lintFile(to).items.filter((i) => i.where.startsWith(`${id}.`)).map((i) => say[i.rule]?.(i.msg)).filter(Boolean);
      return [...new Set(notes)].slice(0, 2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  // ── 훅 ──────────────────────────────────────────
  const mine = (p) => {
    if (!S.session && KINDS[p.questions?.[0]?.header] === 'home') S.session = p.session_id; // 세션 ID 없이 켠 경우 — 「시작」을 물은 세션이 주인
    return !!S.session && p.session_id === S.session;
  };
  const note = (p) => {
    if (p.transcript_path) S.transcript = p.transcript_path;
    if (S.status === 'stopped' || S.status === 'ended') working();
  };
  const dropPermissions = (match) => {
    for (const p of S.permissions) if (p.status === 'pending' && match(p)) p.status = 'gone';
  };
  const cancelAll = () => {
    for (const r of S.requests) if (r.status === 'pending') r.status = 'cancelled';
    dropPermissions(() => true);
  };
  function openTab() {
    if (!open || clients.size) return;
    try {
      open(url());
    } catch {}
  }
  const hook = {
    ping: () => ({ ok: true, stamp, project: fs.realpathSync(project), session: S.session, tabs: clients.size, url: url() }),
    attach(p) {
      if (S.session && p.session && S.session !== p.session) cancelAll();
      if (!pending()) S.engaged = false;
      Object.assign(S, { session: p.session || null, claudePid: Number(p.claudePid) || null, transcript: null, ended: false, nudged: false, startedAt: new Date().toISOString(), defaults: cleanDefaults(p.defaults) });
      S.requests = S.requests.filter((r) => r.status === 'pending');
      setStatus('working');
      changed();
      return { ok: true, url: url(), tabs: clients.size };
    },
    open() {
      openTab();
      return { ok: true };
    },
    ask(p) {
      if (!mine(p)) return { pass: true };
      note(p);
      dropPermissions((x) => !x.agent);
      const known = S.requests.find((r) => r.id === p.id);
      if (known) return { ok: true };
      const questions = list(p.questions);
      const kind = KINDS[questions[0]?.header] || 'ask';
      const why = notReady(kind, questions);
      if (why) return { deny: why };
      const req = { id: p.id, kind, questions, status: 'pending', at: Date.now(), tabLostAt: clients.size ? 0 : Date.now(), reopened: false };
      S.requests.push(req);
      const key = askKey(kind, questions);
      const old = key && store.answers[key];
      if (kind === 'home') S.engaged = false;
      else S.engaged = !!current();
      if (old) {
        req.result = { answers: kind === 'ask' ? old.answers : answerAll(req, Object.values(old.answers)[0]), context: old.context };
        req.key = key;
        req.status = 'answered';
        return { ok: true };
      }
      if (!clients.size) {
        openTab();
        req.reopened = true;
      }
      setStatus('waiting');
      changed();
      return { ok: true };
    },
    /** 답이 올 때까지 잠깐씩 기다린다 — 훅이 되풀이해 부른다 */
    poll(p) {
      const req = S.requests.find((r) => r.id === p.id);
      if (!req) return { status: 'gone' };
      if (req.status === 'answered') {
        if (req.key && store.answers[req.key]) {
          delete store.answers[req.key];
          saveStore();
        }
        return { status: 'answered', ...req.result };
      }
      if (req.status === 'cancelled' || req.status === 'lost') return { status: 'gone' };
      return null; // 아직
    },
    cancel(p) {
      const req = S.requests.find((r) => r.id === p.id);
      if (req?.status === 'pending') {
        req.status = 'cancelled';
        setStatus('stopped', '터미널에서 질문을 닫았습니다.');
      }
      const perm = S.permissions.find((x) => x.id === p.id);
      if (perm) perm.status = 'gone';
      changed();
      return { ok: true };
    },
    permission(p) {
      if (!mine(p)) return { pass: true };
      note(p);
      const dir = current();
      const ctx = { root: ROOT, decksDir, deck: S.engaged ? dir : null, cwd: p.cwd || project, research: dir && startDone(dir) ? researchOf(dir) : 'none' };
      if (autoAllow(p.tool, p.input || {}, ctx)) return { allow: true };
      const hint = splitHint(p.tool, p.input, ctx);
      if (hint && !S.hinted.has(p.input.command)) {
        S.hinted.add(p.input.command);
        return { deny: hint };
      }
      if (!clients.size) return { pass: true };
      const agent = p.agent_id || '';
      dropPermissions((x) => x.agent === agent);
      const d = describe(p.tool, p.input || {}, project);
      S.permissions.push({ id: p.id, agent, title: d.title, detail: d.detail, status: 'pending', at: Date.now(), tabLostAt: 0, seen: 0 });
      S.permissions = S.permissions.slice(-50);
      changed();
      return { ok: true };
    },
    pollPermission(p) {
      const perm = S.permissions.find((x) => x.id === p.id);
      if (!perm || perm.status === 'gone') return { status: 'gone' };
      return perm.status === 'pending' ? null : { status: perm.status };
    },
    stop(p) {
      if (!mine(p)) return { pass: true };
      if (p.transcript_path) S.transcript = p.transcript_path;
      if (p.event === 'SessionEnd') {
        S.ended = true;
        cancelAll();
        setStatus('ended');
        changed();
        return { ok: true };
      }
      dropPermissions((x) => !x.agent);
      if (p.event === 'StopFailure') {
        setStatus('stopped', FAILURE[p.error] || '');
        changed();
        return { ok: true };
      }
      const running = list(p.background_tasks).some((t) => t.status === 'running');
      if (running) return { ok: true }; // 조사 · 시안 작업자가 도는 중 — 끝나면 스스로 이어진다
      const dir = S.engaged ? current() : null;
      if (dir && !p.stop_hook_active && !S.nudged) {
        S.nudged = true;
        const open = openStage(load(dir));
        return { block: `사용자는 작업 화면(브라우저)에서 기다리고 있고 터미널 글을 보지 않습니다. ${open ? `decks/${path.basename(dir)}의 ${open}단계가 남았습니다. 확인 지점이 아니면 이어서 진행하고, 사용자에게 물을 것이 있거나 막혔으면 AskUserQuestion으로 물으세요.` : '덱을 마쳤으면 AskUserQuestion으로 「다음 작업」을 물으세요.'} 사용자가 터미널에서 직접 멈추라고 했으면 그대로 마칩니다.` };
      }
      setStatus('stopped');
      changed();
      return { ok: true };
    },
  };

  // ── 시간 살피기 ──────────────────────────────────
  let print = '';
  const timer = setInterval(() => {
    const now = Date.now();
    const dir = S.engaged ? current() : null;
    const next = `${dir || ''}|${dir ? fingerprint(dir) : ''}`;
    if (print && next !== print) changed();
    print = next;
    if (S.claudePid && !S.ended && !alivePid(S.claudePid)) {
      S.ended = true;
      cancelAll();
      setStatus('ended');
      changed();
    }
    // 멈춘 뒤 터미널에서 다시 시키면 기록 파일이 움직인다
    if (S.status === 'stopped' && S.transcript) {
      try {
        if (fs.statSync(S.transcript).mtimeMs > S.statusAt + 3000) (working(), changed());
      } catch {}
    }
    // 탭이 닫혔다 — 한 번 다시 열고, 그래도 안 붙으면 터미널 질문으로 넘긴다
    const req = pending();
    if (req) {
      if (clients.size) Object.assign(req, { tabLostAt: 0, reopened: false });
      else if (!req.tabLostAt) req.tabLostAt = now;
      else if (now - req.tabLostAt > T.tab) {
        if (!req.reopened && open) {
          openTab();
          Object.assign(req, { reopened: true, tabLostAt: now });
        } else {
          req.status = 'lost';
          setStatus('stopped', ASKED_IN_TERMINAL);
          changed();
        }
      }
    }
    for (const p of S.permissions) {
      if (p.status !== 'pending') continue;
      if (!clients.size && now - lastTab > T.tab) p.status = 'gone';
      // 본 세션의 허용 창은 터미널에도 떠 있다 — 거기서 답하면 기록이 다시 움직이므로 카드를 거둔다
      if (!p.agent && S.transcript && now - p.at > T.settle) {
        let m = 0;
        try {
          m = fs.statSync(S.transcript).mtimeMs;
        } catch {}
        if (!p.seen) p.seen = m || 1;
        else if (m > p.seen) p.status = 'gone';
      }
      if (p.status !== 'pending') changed();
    }
    for (const r of clients) r.write(': \n\n');
    if (clients.size || (S.session && !S.ended && S.claudePid)) quietSince = now;
    else if (now - quietSince > T.idle) (close(), onExit?.());
  }, T.tick);

  // ── HTTP ────────────────────────────────────────
  let server;
  const url = () => `http://127.0.0.1:${server.address().port}/?t=${token}`;
  const HEAD = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
  const send = (res, code, body) => {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(code, { ...HEAD, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  /** 상한까지만 흘려보낸다 — 길이를 속여도 실제 바이트로 센다 */
  const limited = (req, max) => {
    let seen = 0;
    return req.pipe(new Transform({
      transform(chunk, _e, cb) {
        seen += chunk.length;
        if (seen > max) cb(fail(413, `한 번에 ${Math.round(maxBytes / 1024 / 1024)}MB까지 받습니다`));
        else cb(null, chunk);
      },
    }));
  };
  const readBody = async (req, max = 1024 * 1024) => {
    const chunks = [];
    for await (const c of limited(req, max)) chunks.push(c);
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') || {};
    } catch {
      throw fail(400, '내용을 읽지 못했습니다');
    }
  };
  const sendFile = (res, u) => {
    const rel = u.searchParams.get('p') || '';
    const f = path.join(decksDir, rel);
    if (!FILE_OK.test(rel) || rel.includes('..') || !fs.existsSync(f) || !inside(decksDir, f) || !fs.statSync(f).isFile()) return send(res, 404, { error: '없는 파일입니다' });
    const name = u.searchParams.get('name');
    const st = fs.statSync(f);
    res.writeHead(200, {
      ...HEAD, 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Content-Length': st.size,
      'Cache-Control': u.searchParams.get('v') && !name ? 'private, max-age=86400' : 'no-store',
      ...(name ? { 'Content-Disposition': `attachment; filename="deck${path.extname(f)}"; filename*=UTF-8''${encodeURIComponent(safeName(name)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}` } : {}),
    });
    fs.createReadStream(f).on('error', () => res.destroy()).pipe(res);
  };
  /** 답이 생기거나 시간이 되면 돌려준다 */
  const hold = (res, check) =>
    new Promise((resolve) => {
      const first = check();
      if (first) return resolve(first);
      let done = false;
      const end = (v) => {
        if (done) return;
        done = true;
        waiters.delete(look);
        clearTimeout(t);
        resolve(v);
      };
      const look = () => {
        const v = check();
        if (v) end(v);
      };
      const t = setTimeout(() => end({ status: 'pending' }), T.poll);
      waiters.add(look);
      res.on('close', () => end({ status: 'pending' }));
    });

  server = http.createServer(async (req, res) => {
    try {
      const at = server.address();
      if (!at) return res.destroy();
      const hosts = [`127.0.0.1:${at.port}`, `localhost:${at.port}`];
      if (!hosts.includes(req.headers.host)) return send(res, 421, { error: '이 주소로는 받지 않습니다' });
      const u = new URL(req.url, `http://127.0.0.1:${at.port}`);
      const origin = req.headers.origin;

      if (u.pathname.startsWith('/hook/')) {
        if (origin || !same(req.headers['x-deck-hook'], hookToken)) return send(res, 403, { error: '토큰이 맞지 않습니다' });
        const name = u.pathname.slice(6);
        const body = req.method === 'POST' ? await readBody(req, 8 * 1024 * 1024) : {};
        if (name === 'shutdown') {
          send(res, 200, { ok: true });
          close();
          return onExit?.();
        }
        if (name === 'poll') return send(res, 200, await hold(res, () => hook.poll(body)));
        if (name === 'poll-permission') return send(res, 200, await hold(res, () => hook.pollPermission(body)));
        if (!Object.hasOwn(hook, name)) return send(res, 404, { error: '없는 주소' });
        return send(res, 200, hook[name](body));
      }

      if (!same(u.searchParams.get('t'), token)) return send(res, 403, { error: '주소가 맞지 않습니다. 터미널에서 /start를 다시 입력해 주세요.' });
      if (req.method === 'GET') {
        if (u.pathname === '/') {
          res.writeHead(200, { ...HEAD, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'; frame-ancestors 'none'" });
          return res.end(page);
        }
        if (u.pathname === '/api/state') return send(res, 200, state());
        if (u.pathname === '/api/events') {
          res.writeHead(200, { ...HEAD, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
          res.write(': \n\n');
          clients.add(res);
          res.on('close', () => {
            clients.delete(res);
            if (!clients.size) lastTab = Date.now();
          });
          return;
        }
        if (u.pathname === '/api/file') return sendFile(res, u);
        if (u.pathname === '/api/stage') {
          const dir = current();
          const key = u.searchParams.get('key');
          if (dir && key === 'story' && storyView(dir).items.length) return send(res, 200, { story: storyView(dir) });
          if (dir && key === 'draft' && latestSnapshot(dir)) return send(res, 200, { draft: draftView(dir) });
        }
        return send(res, 404, { error: '없는 주소' });
      }
      if (req.method !== 'POST') return send(res, 405, { error: '받지 않는 요청입니다' });
      if (!origin || !hosts.some((h) => origin === `http://${h}`)) return send(res, 403, { error: '다른 곳에서 온 요청은 받지 않습니다' });
      if (u.pathname === '/api/new') {
        const len = Number(req.headers['content-length']);
        if (Number.isFinite(len) && len > maxBytes + 1024 * 1024) return send(res, 413, { error: `한 번에 ${Math.round(maxBytes / 1024 / 1024)}MB까지 받습니다` });
        let form;
        try {
          form = await new Request('http://127.0.0.1/', { method: 'POST', headers: { 'content-type': req.headers['content-type'] || '' }, body: Readable.toWeb(limited(req, maxBytes + 1024 * 1024)), duplex: 'half' }).formData();
        } catch (e) {
          const big = [e, e?.cause].some((x) => x?.code === 413);
          throw fail(big ? 413 : 400, big ? `한 번에 ${Math.round(maxBytes / 1024 / 1024)}MB까지 받습니다` : '올린 내용을 읽지 못했습니다');
        }
        const made = await createDeck(req, form);
        const { accent, size } = S.defaults; // 제목 · 개요는 이 덱의 것 — 다음 새 덱에는 색 · 크기만 남긴다
        S.defaults = Object.fromEntries(Object.entries({ accent, size }).filter(([, v]) => v));
        return send(res, 200, { ok: true, ...made });
      }
      const body = await readBody(req);
      if (u.pathname === '/api/answer') return (answer(body), send(res, 200, { ok: true }));
      if (u.pathname === '/api/received') return (received(body), send(res, 200, { ok: true }));
      if (u.pathname === '/api/check') return send(res, 200, { notes: checkCopy(body) });
      if (u.pathname === '/api/permission') {
        const p = S.permissions.find((x) => x.id === body.id);
        if (p?.status === 'pending') p.status = body.behavior === 'allow' ? 'allow' : 'deny';
        changed();
        return send(res, 200, { ok: true });
      }
      if (u.pathname === '/api/memo') {
        const dir = S.engaged ? current() : null;
        const text = str(body.text);
        if (!dir) throw fail(409, '메모를 붙일 덱이 없습니다');
        if (!text) throw fail(400, '메모가 비었습니다');
        (store.memos[path.basename(dir)] ||= []).push({ text, at: new Date().toISOString() });
        saveStore();
        changed();
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: '없는 주소' });
    } catch (e) {
      const code = Number.isInteger(e.code) && e.code >= 400 && e.code < 600 ? e.code : 500;
      if (code === 500) process.stderr.write(`${new Date().toISOString()} ${req.method} ${String(req.url).split('?')[0]} ${e.stack || e.message}\n`);
      send(res, code, { error: code === 500 ? `처리하지 못했습니다: ${e.message}` : e.message });
    }
  });

  function close() {
    clearInterval(timer);
    for (const r of S.requests) if (r.status === 'pending') r.status = 'cancelled';
    changed();
    for (const r of clients) r.end();
    server.close();
    server.closeIdleConnections?.();
  }

  return new Promise((resolve, reject) => {
    server.once('error', (e) => {
      clearInterval(timer);
      reject(e);
    });
    server.listen(port, '127.0.0.1', () => resolve({ url: url(), port: server.address().port, token, hookToken, stamp, close }));
  });
}
