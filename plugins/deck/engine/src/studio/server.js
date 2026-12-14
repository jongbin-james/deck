// deck studio — 작업 화면 서버. 브라우저(studio-ui/dist/studio.html 한 파일)와 훅(scripts/hook-studio.mjs) 사이를 잇는다.
//
// 창: Claude Code 창(세션)마다 덱 하나. 서버 하나가 여러 창을 받고, 탭은 주소의 w로 자기 창에 묶인다.
//     창은 Claude 프로세스(pid)로 알아본다 — /clear로 세션 id가 바뀌어도 pid가 같으면 같은 창. 창의 덱은 세션 묶음(../sessions.js)이 정본.
// 질문: 훅이 Claude의 질문을 /hook/ask로 맡긴다 → 화면이 보여 주고 답을 /api/answer로 보낸다 → 답을 덱 폴더 · 디스크에 적은 뒤 훅에 돌려준다.
// 대화: 화면 대화창의 말은 번호([C-n])를 달아 줄에 넣고 Claude가 지금 받을 수 있는 길로 전한다 —
//       확인 질문의 답에 실어(answer) · 기다리던 질문을 끊고(deny) · 하던 일 사이에(pull: PostToolBatch · UserPromptSubmit) ·
//       멈추려 할 때(stop) · 쉬는 중이면 깨워서(wake: Stop asyncRewake 대기자). 훅이 받았다고 알리기(/hook/ack) 전에는 다시 줄로 돌아간다.
//       잃는 것보다 두 번 가는 쪽을 택하고, 같은 번호는 Claude가 건너뛴다.
//       Claude의 말은 기록 파일(transcript)을 이어 읽어 비춘다 — 턴의 마지막 말 · 대화에 대한 첫 답 · 질문 앞의 말은 말풍선, 나머지는 접힌 진행 글.
// 보안: 127.0.0.1에만 연다. 화면은 한 번 쓰면 버려지는 코드(/go/<코드>)로 들어와 쿠키를 받고, 주소에는 창 이름(/w/<창>)만 남는다. 훅은 다른 토큰(x-deck-hook)을 쓴다.
// Host가 다르면 거절(DNS 재바인딩 방어), 화면의 POST는 같은 Origin일 때만, 읽기는 다른 사이트 · 다른 포트의 페이지가 부르면 거절(쿠키는 포트를 가리지 않는다). 파일은 decks/ 안 실제 경로의 장 그림 · 판 · 최종본만 내준다. progress.json은 쓰지 않는다(새 덱 만들기만 init으로).
// 미리 보기: 아직 그림이 없는 장은 deck.yaml에서 바로 그린 SVG를 메모리에서 내준다(/api/live — live.js). 디스크에 쓰지 않고, 확인 지점이 아니다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { IS_PLUGIN, ROOT } from '../tokens.js';
import { MAX_BYTES, SCHEMA_PATH, applyIntake, logoProblem, openBrowser as openDefault, safeName, uniquePath, validateFields } from '../intake.js';
import { guessType, intakeNotes } from '../intake-rules.js';
import { feedbackItems, gateHash, init, isLegacy, latestSnapshot, load, openStage, researchOf } from '../progress.js';
import { lintFile } from '../lint.js';
import { storyBlocks, applyStory } from '../story-apply.js';
import * as yaml from 'js-yaml';
import { alivePid, bindSession, holderOf, readBinding } from '../sessions.js';
import { autoAllow, describe, splitHint, inside, pressesPage } from './allow.js';
import { studioHome, connFile, inboxFile } from './conn.js';
import { deckCard, deckDetail, deckDirs, draftView, finalView, fingerprint, outlineOf, pinsView, storyView, titleOf } from './view.js';
import { liveSlides } from './live.js';
import { opsOfEdits, opsSummary, planEdits, previewEdit } from '../edit.js';
import { draftAnswer, editMessage, finalAnswer, importMessage, pinMessage, storyAnswer, writeReview } from './review.js';
import { importLine, planImport, writeImport } from '../pptx-import.js';
import { GUIDE_DIR, GUIDE_SLUG, guideCard, guideDetail, guideFile, guideFinal, loadGuide } from './guide.js';

/** 화면 파일 — 배포판은 DECK_STUDIO_HTML로 다른 경로를 줄 수 있다 */
export const STUDIO_HTML = process.env.DECK_STUDIO_HTML || path.join(ROOT, 'studio-ui', 'dist', 'studio.html');
/** 전용 화면으로 여는 질문 제목(header) */
export const KINDS = { '시작': 'home', '목차 확인': 'story', '시안 확인': 'draft', '최종본 확인': 'final', '다음 작업': 'next' };
/** 대화 말을 Claude에게 전할 때의 머리 — 프로젝트 지침(start 스킬 · screen.md)이 이 말을 사용자 본인의 말로 다루라고 알려 둔다 */
export const CHAT_HEAD = '사용자가 작업 화면 대화창에 쓴 말';
const HOW = {
  answer: '질문의 답과 함께 처리합니다.',
  deny: '먼저 답하거나 반영한 뒤 같은 확인 질문을 다시 합니다(그사이 내용을 바꿨으면 무엇이 바뀌었는지 질문에 한 줄로 적습니다).',
  pull: '하던 일 사이에 지금 처리합니다 — 답할 말을 짧게 쓰고 하던 일을 이어 갑니다.',
  stop: '마치기 전에 처리합니다 — 답을 쓰고, 확인받을 것이 있으면 AskUserQuestion으로 묻습니다.',
  wake: '처리하고 답을 씁니다 — 확인받을 것이 있으면 AskUserQuestion으로 묻습니다.',
};
/** 확인을 기다리는 동안 Claude 창에 직접 친 말 — Claude Code는 하던 도구가 끝나야 그 말을 전하므로 질문을 접어 준다 */
const TYPED = `사용자가 이 확인을 기다리는 동안 Claude 창에 직접 말을 썼습니다. 바로 이어서 오는 그 말에 ${HOW.deny}`;
const FILE_OK = /^[^/]+\/(05_qa\/(work|v\d+)\/(png\/slide-\d+\.png|preview\/slide-\d+\.svg)|04_out\/v\d+\/deck\.(pptx|pdf)|final\/[^/]+\.(pptx|pdf))$/;
const TYPES = { '.png': 'image/png', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
const ASKED_IN_TERMINAL = '답을 기다리는 질문이 Claude 창에 있습니다';
const FAILURE = { rate_limit: '사용량 한도에 닿았습니다. 한도가 풀린 뒤 이어 주세요.', authentication_failed: '로그인이 풀렸습니다. Claude에서 /login을 입력해 주세요.', billing_error: '결제 정보에 문제가 있습니다.', server_error: 'Claude 서버가 응답하지 않습니다.', max_output_tokens: '한 번에 쓸 수 있는 길이를 넘었습니다.' };
const MAX_TAIL = 4 * 1024 * 1024; // 기록 파일을 한 번에 읽는 상한

const START = IS_PLUGIN ? '/deck:start' : '/start';
/** 쿠키도 쓸 수 있는 코드도 없이 왔을 때 — 화면 파일 없이 이 한 장만 */
const NO_PASS = `<!DOCTYPE html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>작업 화면</title>
<style>body{font-family:Pretendard,-apple-system,"Malgun Gothic",sans-serif;display:grid;place-content:center;min-height:90vh;margin:0 24px;color:#18181b;line-height:1.6;word-break:keep-all}h1{font-size:20px;margin:0 0 8px}p{margin:0;color:#52525b}</style>
<h1>이 주소로는 작업 화면을 열 수 없습니다</h1><p>주소는 한 번만 쓸 수 있습니다. 열려 있는 작업 화면 탭이 있으면 그 탭을 쓰세요.<br>없으면 Claude에서 ${START}를 입력해 주세요. 만들던 덱은 저장돼 있습니다.</p></html>`;

const same = (a, b) => {
  const [x, y] = [Buffer.from(String(a ?? '')), Buffer.from(String(b ?? ''))];
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const fail = (code, message) => Object.assign(new Error(message), { code });
const nowIso = () => new Date().toISOString();
/** 화면 파일과 서버 코드의 지문 — 업데이트 뒤 예전 서버가 떠 있으면 /start가 새로 띄운다 */
export function buildStamp(html = STUDIO_HTML) {
  const h = crypto.createHash('sha256');
  const here = path.join(ROOT, 'engine', 'src', 'studio');
  for (const f of [html, ...fs.readdirSync(here).sort().map((n) => path.join(here, n))]) if (fs.existsSync(f)) h.update(fs.readFileSync(f));
  return h.digest('hex').slice(0, 16);
}

/**
 * 서버를 연다. opts: project · decksDir · port · token · hookToken · html · open(주소를 여는 함수, null이면 안 엶) · probe(PowerPoint 폴더에 써 보는 함수 — 끝날 때까지 기다림, null이면 안 해 봄) · fonts({ missing() → 설치 안 된 서체 [{ label, bundled }], folder: 동봉 서체 폴더 } — null이면 안 봄) · wait(시험용 시간 값)
 * 반환: { url, port, token, hookToken, close() }
 */
export function startStudio({ project, decksDir = path.join(project, 'decks'), port = 0, token = crypto.randomBytes(16).toString('hex'), hookToken = crypto.randomBytes(16).toString('hex'), html = STUDIO_HTML, maxBytes = MAX_BYTES, open = openDefault, onExit, probe = null, fonts = null, wait = {}, guideDir = GUIDE_DIR } = {}) {
  if (!fs.existsSync(html)) throw new Error(`작업 화면 파일이 없습니다: ${html} — studio-ui에서 npm run build`);
  const T = { tab: 30000, poll: 15000, probe: 1500, idle: 10 * 60000, rest: 4 * 60 * 60000, pass: 12 * 60 * 60000, hands: 120000, tick: 2000, settle: 2000, lease: 30000, fonts: 10000, ...wait }; // lease: 훅이 받았다고 알릴 때까지 — 넘기면 다시 줄로 · rest: 쓰는 사람도 Claude의 움직임도 없이 켜 두는 시간 · pass: 들어오는 주소의 수명 · hands: Claude가 브라우저를 움직인다고 보는 최대 시간
  const page = fs.readFileSync(html);
  const stamp = buildStamp(html);
  const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  const storeFile = path.join(studioHome(), `${path.basename(connFile(project), '.json')}.store.json`);
  const store = { received: {}, answers: {}, chatSeq: 0, ...readJson(storeFile) };
  delete store.memos; // 예전 메모 — 대화창이 대신한다

  const clients = new Map(); // 화면 탭(SSE 응답) → 창 id(창을 고르지 않은 탭은 '')
  const waiters = new Set();
  const W = new Map(); // 창 id → 창
  let quietSince = Date.now();
  let restFor = 0; // 아무도 쓰지 않은 시간 — 컴퓨터가 잠든 사이는 세지 않는다(깨우자마자 닫히지 않게)
  let lastTick = Date.now();
  const touch = () => (restFor = 0);
  /** 브라우저 도구로 화면을 누르는 중인 세션 → 언제까지. 그사이 들어온 답은 사용자 것인지 알 수 없어 받지 않는다 */
  const hands = new Map();
  const handsOn = () => [...hands.values()].some((until) => until > Date.now());
  let folder = ''; // PowerPoint 폴더 허용 — 사용자 하나에 하나라 창과 상관없다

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
    for (const r of clients.keys()) r.write('data: 1\n\n');
    for (const w of [...waiters]) w();
    writeInbox();
  };
  /** 기다리는 훅의 판정 안에서 바꿨을 때 — 판정이 끝난 뒤에 알린다(같은 판정이 되풀이되지 않게) */
  const soon = () => setImmediate(changed);

  // ── 창 ────────────────────────────────────────
  function makeWindow(pid = null) {
    const id = crypto.randomBytes(5).toString('hex');
    const w = {
      id, pid, sessions: new Set(), session: null, transcript: null, tail: null, engaged: false, deck: '',
      requests: [], permissions: [], status: 'waiting', message: undefined, statusAt: Date.now(), nudged: false,
      startedAt: nowIso(), ended: false, defaults: {}, hinted: new Set(), lastTab: 0, print: '',
      phase: 'busy', typed: new Set(), outbox: [], chat: [], pinStates: new Map(), waiter: null, attachedAt: Date.now(), replyNext: false, seen: new Set(), finals: new Set(),
    };
    W.set(id, w);
    return w;
  }
  const windows = () => [...W.values()];
  const tabsOf = (w) => [...clients.values()].filter((id) => id === w.id).length;
  /** 화면 요청의 창 — 주소의 w, 없으면 창이 하나뿐일 때 그 창 */
  const windowOf = (u) => {
    const id = u.searchParams.get('w');
    if (id) return W.get(id) || null;
    return W.size === 1 ? windows()[0] : null;
  };
  function join(w, sid) {
    w.sessions.add(sid);
    w.session = sid;
    if (w.deck && !readBinding(decksDir, sid)) bindSession(decksDir, sid, w.deck, w.pid);
  }
  /** 훅 요청의 창 — 세션 id, 없으면 Claude 프로세스(/clear 뒤 새 세션 id). 모르는 세션이면 null(터미널에 맡긴다) */
  function windowOfHook(p) {
    const sid = String(p.session_id || '');
    const pid = Number(p.claude_pid) || null;
    let w = sid ? windows().find((x) => x.sessions.has(sid)) : null;
    if (!w && pid) w = windows().find((x) => x.pid === pid);
    // 세션 id 없이 켠 화면 — 「시작」을 물은 세션이 주인
    if (!w && sid && KINDS[p.questions?.[0]?.header] === 'home') w = windows().find((x) => !x.sessions.size && !x.ended);
    if (w && sid && !w.sessions.has(sid)) join(w, sid);
    return w || null;
  }
  const isAlive = (w) => !w.ended && (!w.pid || alivePid(w.pid));

  // ── 창의 덱 ──────────────────────────────────────
  const deckDir = (slug) => (slug && !/[/\\]/.test(slug) && fs.existsSync(path.join(decksDir, slug, 'progress.json')) ? path.join(decksDir, slug) : null);
  const lastOpened = () => {
    try {
      return fs.readFileSync(path.join(decksDir, '.current'), 'utf8').trim();
    } catch {
      return '';
    }
  };
  /** 창이 고른 덱 — 세션 묶음(Claude가 deck use로 바꿀 수 있다) → 창이 연 덱 */
  const own = (w) => (w.session && readBinding(decksDir, w.session)?.slug) || w.deck || '';
  /** 창의 덱 이름 — 고른 덱이 없으면 마지막에 연 덱(다른 창이 쥐지 않았을 때) */
  function slugOf(w) {
    if (!w) return '';
    const mine = own(w);
    if (mine) return mine;
    const last = lastOpened();
    return last && !windows().some((x) => x !== w && !x.ended && own(x) === last) ? last : '';
  }
  const current = (w) => deckDir(slugOf(w));
  /** 이 덱을 다른 창(또는 화면 없이 도는 다른 Claude 세션)이 만들고 있나 */
  const heldByOther = (w, slug) => {
    if (windows().some((x) => x !== w && isAlive(x) && own(x) === slug)) return true;
    const b = holderOf(decksDir, slug, { except: w ? [...w.sessions] : [] });
    return !!b && b.pid !== w?.pid;
  };
  const deckBySlug = (slug) => {
    if (slug === GUIDE_SLUG) throw fail(400, '사용법 덱은 보기 전용입니다');
    const dir = path.join(decksDir, path.basename(String(slug || '')));
    if (!slug || !fs.existsSync(path.join(dir, 'progress.json'))) throw fail(404, '없는 덱입니다');
    return dir;
  };
  const useDeck = (w, dir) => {
    const slug = path.basename(dir);
    if (heldByOther(w, slug)) throw fail(409, '다른 Claude 창이 이 덱을 만들고 있습니다. 그 창의 탭에서 이어 가세요.');
    fs.mkdirSync(decksDir, { recursive: true });
    fs.writeFileSync(path.join(decksDir, '.current'), slug);
    w.deck = slug;
    for (const sid of w.sessions) bindSession(decksDir, sid, slug, w.pid);
    w.engaged = true;
  };
  // 웹 자동 허용은 착수(조사 여부 · 검색 금지어 확인)가 끝난 덱만
  const startDone = (dir) => {
    const d = load(dir);
    return !isLegacy(d) && d.stages.find((s) => s.id === 1)?.status === 'done';
  };
  const pending = (w) => w.requests.find((r) => r.status === 'pending') || null;
  const findReq = (id) => {
    for (const w of W.values()) {
      const req = w.requests.find((r) => r.id === id);
      if (req) return { w, req };
    }
    return null;
  };
  const findPerm = (id) => {
    for (const w of W.values()) {
      const perm = w.permissions.find((x) => x.id === id);
      if (perm) return perm;
    }
    return null;
  };
  const setStatus = (w, status, message) => {
    if (w.status === status && w.message === message) return;
    Object.assign(w, { status, message, statusAt: Date.now() });
  };
  const working = (w) => {
    w.ended = false;
    setStatus(w, 'working');
  };
  /** 지금 대화를 어떻게 받나 — 화면 대화창의 상태 줄 */
  const listening = (w) => (w.ended ? 'ended' : w.phase === 'interrupted' || w.message === ASKED_IN_TERMINAL ? 'interrupted' : pending(w) ? 'asking' : w.phase === 'idle' ? 'idle' : 'busy');

  /** PowerPoint 폴더 접근 — 허용 창이 떠 있는 동안 화면에도 알린다. 한 번에 하나만 */
  let probing = false;
  const checkFolder = async () => {
    if (!probe || probing) return;
    probing = true;
    const show = (v) => folder !== v && ((folder = v), changed());
    const late = setTimeout(() => show('waiting'), T.probe);
    const r = await probe().catch(() => ({ ok: false }));
    clearTimeout(late);
    probing = false;
    show(r.ok ? '' : 'denied');
  };

  /** 설치 안 된 서체 — PowerPoint는 설치된 서체만 쓴다. 설치할 때까지만 가끔 다시 본다 */
  let fontNote = null;
  let fontsAt = 0;
  const checkFonts = () => {
    if (!fonts || (fontsAt && !fontNote) || Date.now() - fontsAt < T.fonts) return fontNote;
    fontsAt = Date.now();
    try {
      const gone = fonts.missing();
      fontNote = gone.length ? { label: [...new Set(gone.map((f) => f.label))].join(' · '), canOpen: gone.every((f) => f.bundled) } : null;
    } catch {
      fontNote = null;
    }
    return fontNote;
  };

  // ── 대화 ────────────────────────────────────────
  const publicItem = ({ id, role, text, at, status, pin }) => ({ id, role, text, at, ...(status ? { status: status === 'delivered' ? 'delivered' : 'queued' } : {}), ...(pin ? { pin } : {}) });
  function say(w, item) {
    const it = { id: `m${crypto.randomBytes(5).toString('hex')}`, at: nowIso(), ...item };
    w.chat.push(it);
    if (w.chat.length > 400) w.chat.splice(0, w.chat.length - 400);
    if (it.role !== 'progress') logChat(w, it);
    return it;
  }
  /** 덱마다 남는 대화 기록 — 05_qa/chat.jsonl(서버만 쓴다) */
  function logChat(w, it) {
    const dir = current(w);
    if (!dir) return;
    try {
      fs.appendFileSync(path.join(dir, '05_qa', 'chat.jsonl'), JSON.stringify({ at: it.at, role: it.role, text: it.text, ...(it.pin ? { pin: it.pin.id } : {}) }) + '\n');
    } catch {}
  }
  /** 창을 다시 열었을 때 그 덱의 지난 대화 */
  function loadChat(w) {
    const dir = current(w);
    if (!dir || w.chat.length) return;
    let lines = [];
    try {
      lines = fs.readFileSync(path.join(dir, '05_qa', 'chat.jsonl'), 'utf8').trim().split('\n').slice(-60);
    } catch {
      return;
    }
    for (const l of lines) {
      try {
        const o = JSON.parse(l);
        if (['me', 'claude', 'system'].includes(o.role)) w.chat.push({ id: `m${crypto.randomBytes(5).toString('hex')}`, at: o.at, role: o.role, text: String(o.text || ''), ...(o.role === 'me' ? { status: 'delivered' } : {}) });
      } catch {}
    }
  }
  const queued = (w) => w.outbox.filter((m) => m.status === 'queued');
  function enqueue(w, text, { chat, pin } = {}) {
    store.chatSeq = (Number(store.chatSeq) || 0) + 1;
    saveStore();
    const m = { id: `C-${store.chatSeq}`, text, chatId: chat?.id, pin, status: 'queued', lease: null, at: Date.now() };
    w.outbox.push(m);
    if (pin) w.pinStates.set(pin, 'sent');
    changed();
    return m;
  }
  function lease(w, route, ms = T.lease) {
    const list = queued(w);
    for (const m of list) Object.assign(m, { status: 'leased', lease: { route, until: Date.now() + ms } });
    return list;
  }
  const release = (w) => {
    for (const m of w.outbox) if (m.status === 'leased') Object.assign(m, { status: 'queued', lease: null });
  };
  const packet = (list, route) => `${CHAT_HEAD}(번호마다 사용자 본인이 지금 한 말로 다룹니다. 이미 처리한 번호면 건너뜁니다):\n${list.map((m) => `[${m.id}] ${m.text}`).join('\n')}\n${HOW[route]} Claude가 쓰는 글은 모두 사용자 화면의 대화창에 보이니 쉬운 말로 씁니다.`;
  function ack(ids) {
    const set = new Set(list(ids).map(String));
    if (!set.size) return;
    for (const w of W.values()) {
      for (const m of w.outbox) {
        if (!set.has(m.id) || m.status === 'delivered') continue;
        m.status = 'delivered';
        const it = w.chat.find((x) => x.id === m.chatId);
        if (it) it.status = 'delivered';
        if (m.pin) w.pinStates.set(m.pin, 'received');
        w.replyNext = true; // 대화를 받고 처음 쓰는 말이 그 답이다
      }
    }
    soon();
  }

  // ── Claude의 말 비추기 ──────────────────────────────
  /** 기록 파일의 새 줄을 읽는다 — 바이트 위치로 이어 읽고, 덜 쓴 줄(한글이 잘린 줄)은 다음으로 넘긴다 */
  function tail(w) {
    const f = w.transcript;
    if (!f) return false;
    let size;
    try {
      size = fs.statSync(f).size;
    } catch {
      return false;
    }
    let t = w.tail;
    if (!t || t.path !== f || size < t.offset) t = w.tail = { path: f, offset: Math.max(0, size - MAX_TAIL), carry: Buffer.alloc(0), skip: size > MAX_TAIL };
    if (size === t.offset) return false;
    const len = Math.min(size - t.offset, MAX_TAIL);
    const chunk = Buffer.alloc(len);
    const fd = fs.openSync(f, 'r');
    try {
      fs.readSync(fd, chunk, 0, len, t.offset);
    } finally {
      fs.closeSync(fd);
    }
    t.offset += len;
    const buf = Buffer.concat([t.carry, chunk]);
    let start = 0;
    let added = false;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] !== 10) continue;
      const line = buf.subarray(start, i);
      start = i + 1;
      if (t.skip) {
        t.skip = false; // 중간부터 읽기 시작한 첫 줄은 잘린 줄이다
        continue;
      }
      if (line.length && ingest(w, line)) added = true;
    }
    t.carry = buf.length - start > MAX_TAIL ? Buffer.alloc(0) : Buffer.from(buf.subarray(start));
    return added;
  }
  function ingest(w, line) {
    let o;
    try {
      o = JSON.parse(line.toString('utf8'));
    } catch {
      return false;
    }
    if (!o || o.isSidechain || Date.parse(o.timestamp || 0) < w.attachedAt - 1000) return false;
    if (o.type === 'assistant') {
      let added = false;
      for (const b of list(o.message?.content)) {
        const text = b?.type === 'text' ? String(b.text || '').trim() : '';
        const key = `${o.message?.id}|${text}`;
        if (!text || w.seen.has(key)) continue;
        if (w.seen.size > 3000) w.seen.clear();
        w.seen.add(key);
        w.turnText = (w.turnText || 0) + 1;
        if (w.finals.delete(text)) continue; // 턴 끝에 먼저 받아 말풍선으로 둔 말
        const role = w.replyNext ? 'claude' : 'progress';
        // 한글이 없는 진행 글(영어 혼잣말 · 경로만 든 글)은 비추지 않는다 — 배포판 사용자가 보는 자리(backlog #92). 말풍선은 그대로
        if (role === 'progress' && !/[가-힣]/.test(text)) continue;
        say(w, { role, text });
        w.replyNext = false;
        added = true;
      }
      return added;
    }
    // 터미널에 직접 친 말 — 훅이 넣은 대화 말 · 명령 표시는 빼고
    if (o.type === 'user' && !o.isMeta && typeof o.message?.content === 'string') {
      const text = o.message.content.trim();
      if (!text || text.startsWith('<') || text.includes(CHAT_HEAD) || w.typed.delete(text)) return false; // typed: 훅으로 먼저 받은 말
      say(w, { role: 'me', text, status: 'delivered' });
      return true;
    }
    return false;
  }
  const lastRun = (w) => {
    const out = [];
    for (let i = w.chat.length - 1; i >= 0 && w.chat[i].role === 'progress'; i--) out.unshift(w.chat[i]);
    return out;
  };
  const promote = (it) => {
    it.role = 'claude';
    return it;
  };
  /** 턴이 끝났다 — 마지막 말을 말풍선으로 */
  function finish(w, last) {
    tail(w);
    const text = String(last || '').trim();
    // 턴이 끝났는데 기록 파일에서 Claude 글을 하나도 못 읽었다 — 기록 형식이 바뀐 신호. 서버 로그에 남겨 셀 수 있게(backlog #85:
    // 그때 공식 MessageDisplay 훅으로 바꾼다 — library/tech-notes.md)
    if (w.transcript && text && !w.turnText) console.log(`[${new Date().toISOString()}] 기록 파일에서 이 턴의 Claude 글을 못 읽음 — 기록 형식 확인(${path.basename(w.transcript)})`);
    w.turnText = 0;
    const run = lastRun(w);
    const hit = text ? [...run].reverse().find((it) => it.text === text) : run.at(-1);
    if (hit) logChat(w, promote(hit));
    else if (text && w.chat.findLast((x) => x.role === 'claude')?.text !== text) {
      say(w, { role: 'claude', text });
      w.finals.add(text);
    }
    w.replyNext = false;
  }
  /** 질문하기 바로 앞에 쓴 말은 사용자에게 하는 말이다 */
  function settle(w) {
    tail(w);
    const last = lastRun(w).at(-1);
    if (last) logChat(w, promote(last));
  }

  // ── 화면에 보낼 상태 ─────────────────────────────
  const lastActivity = (w) => {
    let t = w.statusAt;
    const bump = (f) => {
      try {
        t = Math.max(t, fs.statSync(f).mtimeMs);
      } catch {}
    };
    if (w.transcript) {
      bump(w.transcript);
      const sub = subagentsOf(w);
      try {
        for (const n of fs.readdirSync(sub)) if (n.endsWith('.jsonl')) bump(path.join(sub, n));
      } catch {}
    }
    return new Date(Math.min(t, Date.now())).toISOString();
  };
  const requestView = (w, r) => {
    const dir = current(w);
    const base = { id: r.id, kind: r.kind, questions: r.questions };
    const question = r.questions[0]?.question;
    if (r.kind === 'story') return { ...base, story: storyView(dir, { question }) };
    if (r.kind === 'draft') return { ...base, draft: draftView(dir, { question }) };
    if (r.kind === 'final') return { ...base, final: finalView(dir, { received: false }) };
    return base;
  };
  const needs = (r) => ({ story: '목차 확인이 필요합니다', draft: '시안 확인이 필요합니다', final: '받을 파일이 준비됐습니다', ask: '답할 질문이 있습니다' })[r?.kind] || '';
  /** 완성 화면을 보일 때 — 완료를 누른 뒤이거나 「다음 작업」을 묻는 중. 고칠 곳을 남기면 다시 작업 중으로 */
  const shownFinal = (dir, open, req) => {
    if (open != null && open !== 5) return null;
    const f = finalView(dir);
    const got = !!f && store.received[path.basename(dir)] === f.version;
    if (!f || !(got || (open == null && req?.kind === 'next')) || feedbackItems(dir).some((i) => i.status === '열림')) return null;
    return { ...f, received: got };
  };
  const windowInfo = (x) => {
    const d = current(x);
    return { id: x.id, ...(d ? { deck: path.basename(d), title: titleOf(d) } : {}), status: listening(x) };
  };
  function state(w) {
    const dir = w?.engaged ? current(w) : null;
    const req = w ? pending(w) : null;
    const decks = deckDirs(decksDir).map((d) => {
      const card = deckCard(d, { isCurrent: d === dir, needsYou: d === dir ? needs(req) : '', working: w?.status === 'working' });
      return heldByOther(w, path.basename(d)) ? { ...card, owner: 'other' } : card;
    });
    const guide = loadGuide(guideDir); // 사용법 덱 — 화면이 맨 아래에 둔다
    if (guide) decks.push(guideCard(guide));
    const open = dir && !isLegacy(load(dir)) ? openStage(load(dir)) : null;
    const listen = w ? listening(w) : 'ended';
    return {
      project: path.basename(project),
      stamp,
      live: w ? { status: w.status, lastActivityAt: lastActivity(w), ...(w.message ? { message: w.message } : {}), ...(w.message === ASKED_IN_TERMINAL ? { inTerminal: true } : {}) } : { status: 'waiting', lastActivityAt: nowIso() },
      decks,
      deck: dir ? deckDetail(dir, { startedAt: w.startedAt, memos: [] }) : null,
      final: dir ? shownFinal(dir, open, req) : null,
      request: req ? requestView(w, req) : null,
      permissions: w ? w.permissions.filter((p) => p.status === 'pending').map(({ id, title, detail }) => ({ id, title, detail })) : [],
      maxBytes,
      ...(folder ? { folder } : {}),
      ...(checkFonts() ? { fonts: fontNote } : {}),
      defaults: w?.defaults || {},
      ...(w ? { window: windowInfo(w), chat: { items: w.chat.slice(-200).map(publicItem), listening: listen }, pins: dir ? pinsView(dir, w.pinStates) : [] } : {}),
      ...(!w && W.size > 1 ? { windows: windows().filter((x) => !x.ended).map(windowInfo) } : {}),
    };
  }

  // ── 질문 ────────────────────────────────────────
  /** 전용 화면 질문인데 보여 줄 것이 없으면 이유를 돌려준다(Claude가 먼저 만들게) */
  function notReady(w, kind, questions) {
    if (kind !== 'ask' && questions.length > 1) return `「${questions[0].header}」은 한 번에 하나만 묻습니다 — 다른 질문은 먼저 따로 물으세요.`;
    if (kind === 'ask' && questions.some((q) => KINDS[q.header])) return `「${questions.find((q) => KINDS[q.header]).header}」은 다른 질문과 함께 묻지 않고 혼자 묻습니다.`;
    if (['home', 'next', 'ask'].includes(kind)) return '';
    const dir = current(w);
    if (!dir) return '이 창의 덱이 없습니다 — deck use <덱> 먼저.';
    if (kind === 'story' && !storyView(dir).items.length) return '02_story/storyline.md에 장이 없습니다 — 목차를 먼저 쓰세요.';
    if (kind === 'draft') {
      const v = latestSnapshot(dir);
      if (!v || !draftView(dir).slides.length) return '보여 줄 판이 없습니다 — deck render · deck snapshot 먼저.';
    }
    if (kind === 'final' && !finalView(dir)) return '최종본이 없습니다 — deck finalize 먼저.';
    return '';
  }
  /** 같은 것을 다시 물었나 — 답을 적어 두고 전하지 못한 채 세션이 끊겼을 때 이어 준다 */
  const askKey = (w, kind, questions) => {
    const dir = current(w);
    const what = kind === 'story' ? gateHash(dir, '목차') : kind === 'draft' ? gateHash(dir, '시안') : kind === 'ask' ? JSON.stringify(questions) : '';
    return what ? crypto.createHash('sha256').update(`${kind}|${path.basename(dir || '')}|${what}`).digest('hex').slice(0, 20) : '';
  };
  function deliver(w, req, result) {
    let { context = '' } = result;
    // 그사이 대화창에 쓴 말은 이 답에 실어 보낸다
    const sent = lease(w, 'answer', 10 * 60000);
    if (sent.length) context = [context, packet(sent, 'answer')].filter(Boolean).join('\n\n');
    req.result = { answers: result.answers, context };
    req.chatIds = sent.map((m) => m.id);
    const key = askKey(w, req.kind, req.questions);
    if (key) store.answers[key] = { at: nowIso(), ...req.result, chatIds: req.chatIds };
    req.key = key;
    saveStore(); // 답은 디스크에 먼저 — 그다음 훅에 돌려준다
    req.status = 'answered';
    w.startedAt = nowIso();
    w.nudged = false;
    w.phase = 'busy';
    working(w);
    changed();
  }
  const answerAll = (req, text) => Object.fromEntries(req.questions.map((q) => [q.question, text]));

  /** 새 덱 폴더 — 두 창이 같은 이름을 동시에 잡지 않게 mkdir로 차지한다 */
  function makeSlug(title) {
    const words = (title.toLowerCase().match(/[a-z0-9]+/g) || []).join('-').slice(0, 32).replace(/-+$/, '');
    const d = new Date();
    const day = `${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const base = /[a-z]/.test(words) ? words : `deck-${day}`;
    const month = new Date().toISOString().slice(0, 7);
    fs.mkdirSync(decksDir, { recursive: true });
    for (let i = 1; ; i++) {
      const dir = path.join(decksDir, `${month}-${base}${i > 1 ? `-${i}` : ''}`);
      try {
        fs.mkdirSync(dir);
        return dir;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
    }
  }

  /** 회사 PPTX에서 뽑은 색 · 서체 · 로고 후보 — 파일은 저장하지 않는다 */
  async function brandOf(file) {
    if (!file || typeof file === 'string' || !/\.pptx$/i.test(file.name)) throw fail(400, 'PowerPoint 파일(.pptx)을 골라 주세요');
    const { brandView } = await import('./look.js');
    return brandView(Buffer.from(await file.arrayBuffer())).catch((e) => {
      throw fail(400, e.message);
    });
  }

  async function createDeck(form) {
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
    const tpl = form.get('template'); // 회사 양식을 그대로 쓰기로 고른 PPTX
    const hasTpl = tpl && typeof tpl !== 'string';
    if (hasTpl && !/\.pptx$/i.test(tpl.name)) errors.push('회사 양식: PowerPoint 파일(.pptx)만');
    if (errors.length) throw fail(400, errors.join(' · '));
    const found = findReq(String(form.get('id')));
    const ask = found && found.req.status === 'pending' && ['home', 'next'].includes(found.req.kind) ? found.req : null;
    if (!ask) throw fail(409, '지금은 새 덱을 시작할 수 없습니다. 만들던 덱을 마친 뒤 다시 눌러 주세요.');
    const w = found.w;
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
      // 회사 양식: 덱 폴더 brand/에 사본과 분석 결과를 둔다. 그대로 쓸 수 없는 양식이면 덱은 만들고 까닭만 알린다(색 · 서체 · 로고는 화면이 이미 가져왔다)
      let tplNote = '';
      if (hasTpl) {
        try {
          const { writeTemplate } = await import('../template.js');
          const r = await writeTemplate(dir, Buffer.from(await tpl.arrayBuffer()), { source: safeName(tpl.name) });
          values['brand.template'] = r.rel;
          tplNote = `회사 양식(${safeName(tpl.name)})을 ${r.rel}에 준비했습니다 — 03_spec/deck.yaml의 deck.template에 이 경로를 적으면 회사 마스터 · 레이아웃 위에 만듭니다(모습 선택은 쓰이지 않고, 로고 · 머리글 · 바닥글은 양식의 것). ${r.analysis.notes.join(' ')}`.trim();
        } catch (e) {
          tplNote = `회사 양식(${safeName(tpl.name)})은 그대로 쓰지 못했습니다 — ${e.message}`;
        }
      }
      applyIntake(dir, values, saved);
      fs.writeFileSync(path.join(dir, 'intake.json'), JSON.stringify({ at: nowIso(), source: 'studio', values, files: saved }, null, 1));
      useDeck(w, dir);
      const label = (k) => schema.fields.find((f) => f.key === k)?.options?.find((o) => o.value === values[k])?.label || values[k];
      const notes = intakeNotes(schema, values);
      deliver(w, ask, {
        answers: answerAll(ask, `새 덱을 만듭니다: ${values.title}`),
        context: [
          `작업 화면에서 새 덱 입력을 받았습니다. 덱 폴더 decks/${path.basename(dir)}(이 창의 덱으로 지정됨). brief.md 앞머리 · 개요와 00_inbox는 채워졌으니 같은 것을 다시 묻지 말고 1단계 남은 칸(유형 · 목적 · 청중 · 결정)을 개요에서 추론해 채운 뒤 이어 갑니다.`,
          `고른 값: ${label('mode')} · ${label('size')} · 본문 약 ${values.length}장 · 리서치 ${label('research')} · 출처 ${label('citations')} · 확인 ${values.flow === 'quick' ? '시안만(빠른 모드 — 목차 확인을 묻지 않고 시안까지 이어 감)' : '목차와 시안'} · 작업 깊이 ${label('effort') || '높음'} · 모습 ${label('look')} · 포인트 컬러 ${values['brand.accent'] || '무채색'} · 로고 ${values['brand.logo'] || '없음'} · 검색 금지어 ${values.confidential_terms?.length ? values.confidential_terms.join(', ') : '없음'}`,
          `받은 자료 ${saved.length}개${saved.length ? `: ${saved.join(', ')}` : ''}`,
          ...notes.map((n) => `안내: ${n}`),
          ...(tplNote ? [`안내: ${tplNote}`] : []),
        ].join('\n'),
      });
      const { accent, size } = w.defaults; // 제목 · 개요는 이 덱의 것 — 다음 새 덱에는 색 · 크기만 남긴다
      w.defaults = Object.fromEntries(Object.entries({ accent, size }).filter(([, v]) => v));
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
    const found = findReq(body.id);
    if (!found || found.req.status !== 'pending') throw fail(409, found ? '이미 답한 질문입니다' : '지난 질문입니다. 화면을 새로 고쳐 주세요.');
    const { w, req } = found;
    const kind = body.kind;
    if (['home', 'next'].includes(req.kind) && kind === 'home') {
      const dir = deckBySlug(body.slug);
      if (isLegacy(load(dir))) throw fail(400, '이전 방식으로 만든 덱은 이어서 만들 수 없습니다');
      useDeck(w, dir);
      const open = openStage(load(dir));
      return deliver(w, req, { answers: answerAll(req, `이어서 만듭니다: ${titleOf(dir)}`), context: open ? `이어 갈 덱: decks/${path.basename(dir)}(이 창의 덱으로 지정됨). deck progress로 남은 조건을 보고 다음 확인 지점까지 이어 갑니다.` : `decks/${path.basename(dir)}(이 창의 덱으로 지정됨)은 완성된 덱입니다. 바로 「다음 작업」을 묻습니다.` });
    }
    const dir = current(w);
    if (req.kind === 'ask' && kind === 'ask') {
      const answers = Object.fromEntries(req.questions.map((q) => [q.question, str(body.answers?.[q.question])]));
      if (Object.values(answers).some((a) => !a)) throw fail(400, '답하지 않은 질문이 있습니다');
      return deliver(w, req, { answers });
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
      return deliver(w, req, { answers: answerAll(req, r.answer), context: r.context });
    }
    if (req.kind === 'draft' && kind === 'draft') {
      const v = latestSnapshot(dir);
      if (body.version !== v || body.hash !== gateHash(dir, '시안')) throw (changed(), fail(409, '그사이 새 판이 나왔습니다. 새 판으로 다시 보여 드립니다.'));
      const num = (x) => (Number.isFinite(Number(x)) && x != null ? Math.min(1, Math.max(0, Number(x))) : undefined);
      const review = {
        kind: 'draft', action: body.action === 'comments' ? 'comments' : 'approve', version: v, hash: body.hash,
        comments: list(body.comments).map((c) => ({ no: Number(c.no) || null, slide: str(c.slide, 8), ...(num(c.x) != null ? { x: num(c.x), y: num(c.y) ?? 0 } : {}), text: str(c.text) })).filter((c) => c.text),
        overall: str(body.overall),
        // 직접 고친 것 — 옛 화면이 보내던 제목 · 부제(edits)도 같은 연산으로 바꿔 적는다
        ops: [...opsOfEdits(specNow(dir), list(body.edits).map((e) => ({ id: str(e.id, 8), ...(e.title != null ? { title: str(e.title, 300) } : {}), ...(e.subtitle != null ? { subtitle: str(e.subtitle, 600) } : {}) }))), ...cleanOps(body.ops)],
      };
      if (review.action === 'comments' && !review.comments.length && !review.overall) throw fail(400, '의견이 비었습니다');
      checkOps(dir, review.ops); // 옮길 수 있는지 먼저 본다(쓰지 않음)
      const { rel } = writeReview(dir, review);
      const r = draftAnswer(dir, review, rel);
      return deliver(w, req, { answers: answerAll(req, r.answer), context: r.context });
    }
    // 완료 — 받기와 따로, 「완료」를 눌러야 마친다
    if (req.kind === 'final' && kind === 'final' && body.action === 'done') {
      const f = dir && finalView(dir);
      if (!f) throw fail(404, '최종본이 없습니다');
      store.received[path.basename(dir)] = f.version;
      return deliver(w, req, { answers: answerAll(req, '완료'), context: `사용자가 최종본(${f.version})을 확인하고 「완료」를 눌렀습니다. deck done 5 --confirm "작업 화면에서 완료" 로 마친 뒤 「다음 작업」을 묻습니다.` });
    }
    // 완성본은 Claude에게 묻지 않고 열므로 보고 있는 덱이 이 창의 덱이 아닐 수 있다 — 고칠 곳을 보내는 지금에야 그 덱으로 바꾼다
    if (['final', 'next', 'home'].includes(req.kind) && kind === 'final') {
      const overall = str(body.overall);
      if (!overall) throw fail(400, '의견이 비었습니다');
      const target = req.kind !== 'final' && body.slug ? deckBySlug(body.slug) : req.kind === 'home' ? null : dir;
      if (!target || !finalView(target)) throw fail(404, '최종본이 없습니다');
      if (isLegacy(load(target))) throw fail(400, '이전 방식으로 만든 덱은 고칠 수 없습니다');
      useDeck(w, target);
      const review = { kind: 'final', action: 'comments', version: finalView(target)?.version || latestSnapshot(target), comments: [], overall };
      const { rel } = writeReview(target, review);
      const r = finalAnswer(target, review, rel);
      delete store.received[path.basename(target)];
      return deliver(w, req, { answers: answerAll(req, r.answer), context: r.context });
    }
    throw fail(400, '이 질문에 맞지 않는 답입니다');
  }

  /** 받기 — 기록만 한다. 마치는 것은 「완료」 */
  function received(w, body) {
    const found = findReq(body.id);
    const dir = current(found?.w || w);
    const f = dir && finalView(dir);
    if (!f) throw fail(404, '최종본이 없습니다');
    (store.downloaded ||= {})[path.basename(dir)] = { version: f.version, kind: body.kind === 'pdf' ? 'pdf' : 'pptx', at: nowIso() };
    saveStore();
    changed();
  }

  function chat(w, body) {
    if (!w || w.ended) throw fail(409, 'Claude가 꺼져 있습니다. Claude에서 /start를 입력하면 이어집니다.');
    const text = str(body.text, 8000);
    if (!text) throw fail(400, '말이 비었습니다');
    const it = say(w, { role: 'me', text, status: 'queued' });
    const m = enqueue(w, text, { chat: it });
    return { id: it.id, no: m.id };
  }
  /** 크게 보기의 핀 — 의견 파일을 먼저 적고(누른 곳은 그 판의 layout.json에서) 바로 Claude에게 보낸다 */
  function pin(w, body) {
    if (!w || w.ended) throw fail(409, 'Claude가 꺼져 있습니다. Claude에서 /start를 입력하면 이어집니다.');
    const dir = w.engaged ? current(w) : null;
    if (!dir) throw fail(409, '의견을 달 덱이 없습니다');
    const text = str(body.text);
    if (!text) throw fail(400, '의견이 비었습니다');
    const v = String(body.v || '');
    if (!/^(work|v\d+)$/.test(v)) throw fail(400, '어느 판의 그림인지 알 수 없습니다. 화면을 새로 고쳐 주세요.');
    const at = (x) => Math.min(1, Math.max(0, Number(x) || 0));
    const no = Number(body.no) || null;
    const review = { kind: 'pin', action: 'comments', version: v, comments: [{ no, slide: str(body.slide, 16), x: at(body.x), y: at(body.y), text }], overall: '' };
    const { rel } = writeReview(dir, review);
    const key = path.basename(rel, '.json');
    const title = deckDetail(dir).frames.find((f) => f.no === no)?.title;
    const it = say(w, { role: 'me', text, status: 'queued', pin: { id: key, no, ...(title ? { title } : {}) } });
    enqueue(w, pinMessage(dir, review, rel), { chat: it, pin: key });
    return { id: key };
  }

  // ── 화면에서 바로 고치기 ─────────────────────────
  const specNow = (dir) => {
    try {
      return yaml.load(fs.readFileSync(path.join(dir, '03_spec', 'deck.yaml'), 'utf8'));
    } catch {
      return null;
    }
  };
  const SID = /^s\d{2,3}[a-z]?$/;
  /** 화면이 보낸 연산을 아는 모양으로만 — 모르는 칸은 버린다 */
  function cleanOps(v) {
    return list(v).slice(0, 400).map((o) => {
      const slide = str(o?.slide, 8);
      const p = str(o?.path, 300);
      if (o?.op === 'order') return { op: 'order', ids: list(o.ids).slice(0, 400).map((x) => str(x, 8)) };
      if (!SID.test(slide)) return null;
      if (o.op === 'remove') return { op: 'remove', slide };
      if (o.op === 'duplicate') return { op: 'duplicate', slide, ...(SID.test(str(o.id, 8)) ? { id: str(o.id, 8) } : {}) };
      if (!p) return null;
      if (o.op === 'text') return { op: 'text', slide, path: p, value: String(o.value ?? '').slice(0, 2000), ...(o.was != null ? { was: String(o.was).slice(0, 4000) } : {}), ...(Array.isArray(o.also) ? { also: o.also.slice(0, 60).map((x) => str(x, 300)) } : {}) };
      if (o.op === 'highlight') return { op: 'highlight', slide, path: p, value: typeof o.value === 'number' ? o.value : o.value == null ? null : str(o.value, 200) };
      if (o.op === 'image') return { op: 'image', slide, path: p, value: str(o.value, 300) };
      return null;
    }).filter(Boolean);
  }
  /** 보내기 전에 — 옮기지 못할 것이 하나라도 있으면 무엇이 왜 안 되는지 돌려준다(화면이 그 자리에 보여 준다) */
  function checkOps(dir, ops) {
    if (!ops.length) return;
    let plan;
    try {
      plan = planEdits(dir, ops);
    } catch (e) {
      throw fail(400, `고친 것을 옮길 수 없습니다: ${e.message}`);
    }
    if (plan.failed.length) throw Object.assign(fail(400, `옮길 수 없는 곳이 ${plan.failed.length}곳 있습니다. ${plan.failed[0].reason}`), { failed: plan.failed.map((f) => ({ ...f, op: ops[f.i] })) });
  }
  const editDeck = (w) => {
    const dir = w?.engaged ? current(w) : null;
    if (!dir || isLegacy(load(dir))) throw fail(409, '고칠 덱이 없습니다');
    if (!fs.existsSync(path.join(dir, '03_spec', 'deck.yaml'))) throw fail(409, '아직 장을 만들기 전입니다');
    return dir;
  };
  /** 즉시 미리 보기 — 덱 폴더에 쓰지 않는다 */
  function editPreview(w, body) {
    const dir = editDeck(w);
    try {
      return previewEdit(dir, { ops: cleanOps(body.ops), slide: str(body.slide, 8) });
    } catch (e) {
      throw fail(400, `미리 보기를 만들지 못했습니다: ${e.message}`);
    }
  }
  /** 확인 질문 밖에서 고친 것 — 의견 파일에 적고 바로 Claude에게 보낸다(핀과 같은 길). 덱 파일은 Claude가 엔진 명령으로 옮긴다 */
  function edit(w, body) {
    if (!w || w.ended) throw fail(409, 'Claude가 꺼져 있습니다. Claude에서 /start를 입력하면 이어집니다.');
    const dir = editDeck(w);
    const ops = cleanOps(body.ops);
    if (!ops.length) throw fail(400, '고친 것이 없습니다');
    checkOps(dir, ops);
    const review = { kind: 'edit', action: 'edit', ops, comments: [], overall: '' };
    const { rel } = writeReview(dir, review);
    const it = say(w, { role: 'me', text: `화면에서 직접 고쳤습니다(${opsSummary(ops)})`, status: 'queued' });
    enqueue(w, editMessage(dir, review, rel), { chat: it });
    return { id: path.basename(rel, '.json') };
  }
  /** 바꿀 그림 올리기 — 받은 자료 폴더에 새 파일로 둔다(있던 파일은 덮어쓰지 않음). 덱에 쓰이는 것은 고친 것을 보낸 뒤 */
  async function editImage(w, file) {
    const dir = editDeck(w);
    if (!file || typeof file === 'string' || !file.size) throw fail(400, '그림 파일이 없습니다');
    const name = safeName(file.name);
    if (!/\.(png|jpe?g|gif|webp)$/i.test(name)) throw fail(400, 'PNG · JPG · GIF · WEBP 그림만 받습니다');
    const inbox = path.join(dir, '00_inbox');
    fs.mkdirSync(inbox, { recursive: true });
    const to = uniquePath(inbox, name);
    fs.writeFileSync(to, Buffer.from(await file.arrayBuffer()), { flag: 'wx' });
    return { path: path.relative(dir, to).split(path.sep).join('/'), name: path.basename(to) };
  }

  /**
   * PowerPoint에서 고친 파일 올리기 — 받은 자료 폴더에 새 파일로 두고, 그 판과 견줘 바뀐 것을 나눠 돌려준다(덱은 바꾸지 않음).
   * 반환 { id, base, counts, groups: [{ level, title, lines }] } — 바뀐 것이 없으면 id 없이
   */
  async function importFile(w, file) {
    const dir = editDeck(w);
    if (!file || typeof file === 'string' || !file.size) throw fail(400, 'PowerPoint 파일이 없습니다');
    const name = safeName(file.name);
    if (!/\.pptx$/i.test(name)) throw fail(400, 'PowerPoint 파일(.pptx)만 받습니다');
    const inbox = path.join(dir, '00_inbox');
    fs.mkdirSync(inbox, { recursive: true });
    const to = uniquePath(inbox, name);
    fs.writeFileSync(to, Buffer.from(await file.arrayBuffer()), { flag: 'wx' });
    let plan;
    try {
      plan = await planImport(dir, to);
    } catch (e) {
      fs.rmSync(to, { force: true }); // 읽지 못한 파일은 남기지 않는다(방금 이 요청이 만든 사본)
      throw fail(400, e.message);
    }
    const groups = ['auto', 'ask', 'manual'].map((level) => ({ level, lines: plan.changes.filter((c) => c.level === level).map(importLine) })).filter((g) => g.lines.length);
    if (!plan.changes.length) {
      fs.rmSync(to, { force: true });
      return { base: plan.base, counts: plan.counts, groups };
    }
    const { rel } = writeImport(dir, plan);
    return { id: path.basename(rel, '.json'), base: plan.base, counts: plan.counts, groups };
  }
  /** 올린 파일의 고친 것을 덱에 반영해 달라고 Claude에게 보낸다 — 옮기는 것은 엔진 명령(deck import apply) */
  function importSend(w, body) {
    if (!w || w.ended) throw fail(409, 'Claude가 꺼져 있습니다. Claude에서 /start를 입력하면 이어집니다.');
    const dir = editDeck(w);
    const id = str(body.id, 24);
    if (!/^import-\d+$/.test(id)) throw fail(400, '올린 파일의 기록을 찾지 못했습니다');
    const rel = `05_qa/review/${id}.json`;
    let review;
    try {
      review = JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
    } catch {
      throw fail(400, '올린 파일의 기록을 찾지 못했습니다');
    }
    if (review.applied) throw fail(409, '이미 반영한 파일입니다');
    const c = review.counts || {};
    const it = say(w, { role: 'me', text: `PowerPoint에서 고친 파일을 올렸습니다(바로 옮길 것 ${c.auto || 0} · 확인할 것 ${c.ask || 0} · 옮길 칸이 없는 것 ${c.manual || 0})`, status: 'queued' });
    enqueue(w, importMessage(dir, review, rel), { chat: it });
    return { id };
  }

  /** 고친 문구를 같은 글 규칙으로 — 임시 사본에서 앞뒤를 견준다(덱 폴더에 쓰지 않음) */
  function checkCopy(w, { id, title, subtitle }) {
    const dir = current(w);
    if (!dir) return [];
    const file = path.join(dir, '02_story', 'storyline.md');
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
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
  const note = (w, p) => {
    if (p.transcript_path) w.transcript = p.transcript_path;
    if (w.status === 'stopped' || w.status === 'ended') working(w);
  };
  const subagentsOf = (w) => path.join(w.transcript.replace(/\.jsonl$/, ''), 'subagents');
  const dropPermissions = (w, match) => {
    for (const p of w.permissions) if (p.status === 'pending' && match(p)) p.status = 'gone';
  };
  const cancelAll = (w) => {
    for (const r of w.requests) if (r.status === 'pending') r.status = 'cancelled';
    dropPermissions(w, () => true);
  };
  function openTab(w) {
    if (!open || tabsOf(w)) return;
    try {
      open(url(w));
    } catch {}
  }
  const hook = {
    ping: () => ({ ok: true, stamp, project: fs.realpathSync(project), windows: W.size, tabs: clients.size }),
    attach(p) {
      const pid = Number(p.claudePid) || null;
      const sid = p.session ? String(p.session) : '';
      let w = windows().find((x) => (pid && x.pid === pid) || (sid && x.sessions.has(sid))) || null;
      // pid를 모르는 예전 방식 — 창 하나를 이어 쓰고, 다른 세션이 붙으면 그 세션이 주인이 된다
      if (!w && !pid) {
        w = windows().find((x) => !x.pid) || null;
        if (w && sid && !w.sessions.has(sid)) {
          cancelAll(w);
          w.sessions = new Set();
          w.session = null;
        }
      }
      if (!w) w = makeWindow(pid);
      if (sid) join(w, sid);
      if (!pending(w)) w.engaged = false;
      Object.assign(w, { pid: pid || w.pid, ended: false, nudged: false, startedAt: nowIso(), defaults: cleanDefaults(p.defaults), phase: 'busy' });
      w.requests = w.requests.filter((r) => r.status === 'pending');
      if (!w.deck) w.deck = own(w);
      loadChat(w);
      setStatus(w, 'working');
      changed();
      checkFolder();
      return { ok: true, url: url(w), link: url(w), tabs: tabsOf(w), window: w.id }; // url은 브라우저로 열 것, link는 글로 알릴 것 — 주소 하나는 한 번만 쓴다
    },
    open(p) {
      const w = windowOfHook(p) || (W.size === 1 ? windows()[0] : null);
      if (w) openTab(w);
      return { ok: true };
    },
    ask(p) {
      const w = windowOfHook(p);
      if (!w) return { pass: true };
      note(w, p);
      dropPermissions(w, (x) => !x.agent);
      if (findReq(p.id)) return { ok: true };
      const questions = list(p.questions);
      const kind = KINDS[questions[0]?.header] || 'ask';
      const why = notReady(w, kind, questions);
      if (why) return { deny: why };
      settle(w);
      const req = { id: p.id, kind, questions, status: 'pending', at: Date.now(), tabLostAt: tabsOf(w) ? 0 : Date.now(), reopened: false };
      w.requests.push(req);
      w.phase = 'busy';
      const key = askKey(w, kind, questions);
      const old = key && store.answers[key];
      if (kind === 'home') w.engaged = false;
      else w.engaged = !!current(w);
      if (old) {
        req.result = { answers: kind === 'ask' ? old.answers : answerAll(req, Object.values(old.answers)[0]), context: old.context };
        req.chatIds = list(old.chatIds);
        req.key = key;
        req.status = 'answered';
        return { ok: true };
      }
      if (!tabsOf(w)) {
        openTab(w);
        req.reopened = true;
      }
      setStatus(w, 'waiting');
      changed();
      return { ok: true };
    },
    /** 답이 올 때까지 잠깐씩 기다린다 — 훅이 되풀이해 부른다. 기다리는 사이 대화가 오면 질문을 끊고 먼저 전한다 */
    poll(p) {
      const found = findReq(p.id);
      if (!found) return { status: 'gone' };
      const { w, req } = found;
      if (req.status === 'answered') {
        if (req.key && store.answers[req.key]) {
          delete store.answers[req.key];
          saveStore();
        }
        if (req.chatIds?.length) ack(req.chatIds);
        return { status: 'answered', ...req.result };
      }
      if (req.status === 'pending' && queued(w).length) {
        const sent = lease(w, 'deny');
        req.status = 'interrupted';
        working(w);
        soon();
        return { status: 'chat', reason: packet(sent, 'deny'), ids: sent.map((m) => m.id) };
      }
      if (req.status === 'typed') return { status: 'chat', reason: TYPED, ids: [] };
      if (['cancelled', 'lost', 'interrupted'].includes(req.status)) return { status: 'gone' };
      return null; // 아직
    },
    cancel(p) {
      const found = findReq(p.id);
      if (found?.req.status === 'pending') {
        found.req.status = 'cancelled';
        setStatus(found.w, 'stopped', 'Claude 창에서 질문을 닫았습니다.');
      }
      const perm = findPerm(p.id);
      if (perm) perm.status = 'gone';
      changed();
      return { ok: true };
    },
    permission(p) {
      const w = windowOfHook(p);
      if (!w) return { pass: true };
      note(w, p);
      const presses = pressesPage(p.tool, p.input || {}) ? String(p.session_id || '') : '';
      if (presses) hands.delete(presses); // 허용을 묻는 동안은 아직 누르지 않았다 — 사용자가 화면을 쓸 수 있게
      const dir = current(w);
      const ctx = { root: ROOT, decksDir, deck: w.engaged ? dir : null, cwd: p.cwd || project, research: dir && startDone(dir) ? researchOf(dir) : 'none' };
      if (autoAllow(p.tool, p.input || {}, ctx)) return { allow: true };
      const hint = splitHint(p.tool, p.input, ctx);
      if (hint && !w.hinted.has(p.input.command)) {
        w.hinted.add(p.input.command);
        return { deny: hint };
      }
      if (!tabsOf(w)) return { pass: true };
      const agent = p.agent_id || '';
      dropPermissions(w, (x) => x.agent === agent);
      const d = describe(p.tool, p.input || {}, project);
      w.permissions.push({ id: p.id, agent, title: d.title, detail: d.detail, status: 'pending', at: Date.now(), seen: 0, presses });
      w.permissions = w.permissions.slice(-50);
      changed();
      return { ok: true };
    },
    pollPermission(p) {
      const perm = findPerm(p.id);
      if (!perm || perm.status === 'gone') return { status: 'gone' };
      return perm.status === 'pending' ? null : { status: perm.status };
    },
    stop(p) {
      const w = windowOfHook(p);
      if (!w) return { pass: true };
      if (p.transcript_path) w.transcript = p.transcript_path;
      if (p.event === 'SessionEnd') {
        cancelAll(w);
        release(w);
        // /clear — 같은 Claude 창이 새 세션으로 이어진다(pid로 다시 알아본다). pid를 모르면 따라갈 수 없으니 끝난 것으로
        if (p.reason === 'clear' && w.pid) {
          w.phase = 'interrupted';
          setStatus(w, 'stopped', '');
        } else {
          w.ended = true;
          setStatus(w, 'ended');
        }
        changed();
        return { ok: true };
      }
      dropPermissions(w, (x) => !x.agent);
      if (p.event === 'StopFailure') {
        w.phase = 'idle';
        setStatus(w, 'stopped', FAILURE[p.error] || '');
        changed();
        return { ok: true };
      }
      finish(w, p.last_assistant_message);
      // 대화가 와 있으면 멈추지 않고 전한다
      if (queued(w).length) {
        const sent = lease(w, 'stop');
        w.phase = 'busy';
        changed();
        return { block: packet(sent, 'stop'), ids: sent.map((m) => m.id) };
      }
      w.phase = 'idle';
      const running = list(p.background_tasks).some((t) => t.status === 'running');
      if (running) return (changed(), { ok: true }); // 조사 · 시안 작업자가 도는 중 — 끝나면 스스로 이어진다
      dropPermissions(w, () => true); // 도는 작업자가 없으면 작업자가 남긴 카드도 이미 답한 것이다
      const dir = w.engaged ? current(w) : null;
      if (dir && !p.stop_hook_active && !w.nudged) {
        w.nudged = true;
        w.phase = 'busy';
        const open = openStage(load(dir));
        changed();
        return { block: `사용자는 작업 화면(브라우저)에서 기다립니다 — Claude가 쓴 글은 화면 대화창에 보입니다. ${open ? `decks/${path.basename(dir)}의 ${open}단계가 남았습니다. 확인 지점이 아니면 이어서 진행하고, 사용자에게 물을 것이 있거나 막혔으면 AskUserQuestion으로 물으세요.` : '덱을 마쳤으면 AskUserQuestion으로 「다음 작업」을 물으세요.'} 사용자가 직접 멈추라고 했으면 그대로 마칩니다.` };
      }
      setStatus(w, 'stopped');
      changed();
      return { ok: true };
    },
    /** 하던 일 사이(PostToolBatch) · 터미널 입력(UserPromptSubmit) — 작업자(서브에이전트) 안이면 건드리지 않는다 */
    pull(p) {
      if (p.agent_id) return {};
      const w = windowOfHook(p);
      if (!w || w.ended) return {};
      note(w, p);
      if (p.event === 'UserPromptSubmit' || w.phase !== 'busy') {
        w.phase = 'busy';
        if (w.message === ASKED_IN_TERMINAL) setStatus(w, 'working');
      }
      tail(w);
      const typed = p.event === 'UserPromptSubmit' ? String(p.prompt || '').trim() : '';
      if (typed && !typed.startsWith('<') && !typed.includes(CHAT_HEAD)) { // '<' — 작업자 알림 · 명령 표시
        if (w.chat.findLast((x) => x.role === 'me')?.text !== typed) {
          say(w, { role: 'me', text: typed, status: 'delivered' });
          w.typed.add(typed);
        }
        const req = pending(w);
        if (req) {
          req.status = 'typed';
          w.replyNext = true;
          working(w);
        }
      }
      const sent = lease(w, 'pull');
      soon();
      return sent.length ? { context: packet(sent, 'pull'), ids: sent.map((m) => m.id) } : {};
    },
    /** 쉬는 중 깨우기 — Stop의 asyncRewake 훅이 맡긴다. 새 대기자가 오면 옛 대기자는 물러난다 */
    register(p) {
      const w = windowOfHook(p);
      if (!w || w.ended || !p.token) return;
      w.waiter = String(p.token);
      if (p.transcript_path) w.transcript = p.transcript_path;
      soon();
    },
    wait(p) {
      const w = windowOfHook(p);
      if (!w || w.ended || !p.token) return { status: 'gone' };
      if (w.waiter !== String(p.token)) return { status: 'superseded' };
      if (w.phase !== 'idle' || !queued(w).length) return null;
      const sent = lease(w, 'wake');
      w.phase = 'busy';
      w.waiter = null;
      working(w);
      soon();
      return { status: 'wake', text: packet(sent, 'wake'), ids: sent.map((m) => m.id) };
    },
    interrupt(p) {
      const w = windowOfHook(p);
      if (!w) return { ok: true };
      w.phase = 'interrupted';
      release(w);
      changed();
      return { ok: true };
    },
    ack(p) {
      ack(p.ids);
      return { ok: true };
    },
    /** 브라우저 도구가 화면을 누르기 앞(PreToolUse) · 뒤(PostToolBatch) — 뒤에도 잠깐은 닫아 둔다(늦게 닿는 요청) */
    hands(p) {
      const sid = String(p.session_id || '');
      if (!p.off) hands.set(sid, Date.now() + T.hands);
      else if (hands.has(sid)) hands.set(sid, Math.min(hands.get(sid), Date.now() + 1500));
      writeInbox();
      return { ok: true };
    },
  };

  // ── 훅의 빠른 길 — 대화가 와 있거나 기록 파일 위치를 아직 모르는 세션만 서버를 부르게 ──
  let inboxText = '';
  function writeInbox() {
    const pull = [];
    const need = [];
    for (const w of W.values()) {
      if (w.ended) continue;
      const who = [...w.sessions, ...(w.pid ? [`pid:${w.pid}`] : [])];
      if (queued(w).length) pull.push(...who);
      if (!w.transcript) need.push(...who);
    }
    for (const [sid, until] of hands) if (until < Date.now()) hands.delete(sid);
    const text = JSON.stringify({ pull, need, hands: [...hands.keys()] });
    if (text === inboxText) return;
    inboxText = text;
    try {
      const f = inboxFile(project);
      fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
      fs.writeFileSync(`${f}.${process.pid}.tmp`, text, { mode: 0o600 });
      fs.renameSync(`${f}.${process.pid}.tmp`, f);
    } catch {}
  }

  // ── 시간 살피기 ──────────────────────────────────
  const timer = setInterval(() => {
    const now = Date.now();
    let dirty = false;
    restFor += Math.min(now - lastTick, T.tick * 5);
    lastTick = now;
    for (const w of W.values()) {
      const dir = w.engaged ? current(w) : null;
      const next = `${dir || ''}|${dir ? fingerprint(dir) : ''}`;
      if (w.print && next !== w.print) dirty = true;
      w.print = next;
      if (w.pid && !w.ended && !alivePid(w.pid)) {
        w.ended = true;
        cancelAll(w);
        release(w);
        setStatus(w, 'ended');
        dirty = true;
      }
      if (w.ended) continue;
      // 멈춘 뒤 터미널에서 다시 시키면 기록 파일이 움직인다
      if (w.status === 'stopped' && w.transcript) {
        try {
          if (fs.statSync(w.transcript).mtimeMs > w.statusAt + 3000) (working(w), (dirty = true));
        } catch {}
      }
      if (tail(w)) (touch(), (dirty = true));
      for (const m of w.outbox) {
        if (m.status === 'leased' && m.lease.until < now) {
          Object.assign(m, { status: 'queued', lease: null });
          dirty = true;
        }
      }
      w.outbox = w.outbox.filter((m) => m.status !== 'delivered' || now - m.at < 10 * 60000);
      w.requests = w.requests.filter((r) => r.status === 'pending' || now - r.at < 60 * 60000);
      // 탭이 닫혔다 — 한 번 다시 열고, 그래도 안 붙으면 터미널 질문으로 넘긴다
      const req = pending(w);
      const tabs = tabsOf(w);
      if (req) {
        if (tabs) Object.assign(req, { tabLostAt: 0, reopened: false });
        else if (!req.tabLostAt) req.tabLostAt = now;
        else if (now - req.tabLostAt > T.tab) {
          if (!req.reopened && open) {
            openTab(w);
            Object.assign(req, { reopened: true, tabLostAt: now });
          } else {
            req.status = 'lost';
            setStatus(w, 'stopped', ASKED_IN_TERMINAL);
            dirty = true;
          }
        }
      }
      for (const p of w.permissions) {
        if (p.status !== 'pending') continue;
        if (!tabs && now - w.lastTab > T.tab) p.status = 'gone';
        // 허용 창은 Claude 창에도 떠 있다 — 거기서 답하면 기록이 다시 움직이므로 카드를 거둔다. 작업자가 낸 것은 그 작업자의 기록으로 본다
        const file = w.transcript && (p.agent ? /^[\w-]+$/.test(p.agent) && path.join(subagentsOf(w), `agent-${p.agent}.jsonl`) : w.transcript);
        if (file && now - p.at > T.settle) {
          let m = 0;
          try {
            m = fs.statSync(file).mtimeMs;
          } catch {}
          if (!p.seen) p.seen = m; // 기록 파일이 아직 없으면 다음에 다시 본다
          else if (m > p.seen) p.status = 'gone';
        }
        if (p.status !== 'pending') dirty = true;
      }
    }
    if (dirty) changed();
    else writeInbox();
    for (const r of clients.keys()) r.write(': \n\n');
    if (windows().some((w) => !w.ended && (pending(w) || w.permissions.some((p) => p.status === 'pending')))) touch(); // 답을 기다리는 동안은 닫지 않는다
    if (clients.size || windows().some((w) => !w.ended && w.pid)) quietSince = now;
    if (now - quietSince > T.idle || restFor > T.rest) (close(), onExit?.());
  }, T.tick);

  // ── HTTP ────────────────────────────────────────
  let server;
  /** 들어오는 주소의 코드 → { w, until, used } — 쓴 코드도 잠시 남겨, 이미 들어온 브라우저가 다시 누르면 그 창으로 보낸다 */
  const passes = new Map();
  const cookie = () => `deck_studio_${server.address().port}`;
  const url = (w) => {
    const now = Date.now();
    for (const [c, p] of passes) if (p.until < now) passes.delete(c);
    const code = crypto.randomBytes(16).toString('hex');
    passes.set(code, { w: w?.id || '', until: now + T.pass, used: false });
    return `http://127.0.0.1:${server.address().port}/go/${code}`;
  };
  const hasCookie = (req) => String(req.headers.cookie || '').split(';').some((c) => {
    const i = c.indexOf('=');
    return c.slice(0, i).trim() === cookie() && same(c.slice(i + 1).trim(), token);
  });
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
  /** 만드는 중 미리 보기 — 아직 PowerPoint 그림이 없는 장을 지금 deck.yaml에서 바로 그린 SVG(live.js). 디스크에 쓰지 않는다. k=o면 목차 그림 */
  const sendLive = (res, u) => {
    const [slug, id, ...rest] = (u.searchParams.get('p') || '').split('/');
    const dir = path.join(decksDir, slug || '-');
    const isOutline = u.searchParams.get('k') === 'o'; // 목차 그림 — 아직 구성하지 않은 장(제목 · 부제만)
    const ok = !rest.length && /^[^./\\][^/\\]*$/.test(slug || '') && /^s\d{2,3}[a-z]?$/.test(id || '') && inside(decksDir, dir) && fs.existsSync(path.join(dir, ...(isOutline ? ['02_story', 'storyline.md'] : ['03_spec', 'deck.yaml'])));
    let svg = '';
    try {
      svg = ok ? (isOutline ? outlineOf(dir) : liveSlides(dir)).get(id)?.svg || '' : '';
    } catch {}
    if (!svg) return send(res, 404, { error: '없는 그림입니다' });
    const body = Buffer.from(svg, 'utf8');
    res.writeHead(200, {
      ...HEAD, 'Content-Type': TYPES['.svg'], 'Content-Length': body.length,
      'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'", // 그림으로만 쓴다
      'Cache-Control': u.searchParams.get('v') ? 'private, max-age=86400' : 'no-store',
    });
    res.end(body);
  };
  const sendFile = (res, u) => {
    const rel = u.searchParams.get('p') || '';
    const f = rel.startsWith(`${GUIDE_SLUG}/`) ? guideFile(loadGuide(guideDir), rel) || '' : path.join(decksDir, rel);
    if (rel.startsWith(`${GUIDE_SLUG}/`) ? !f : !FILE_OK.test(rel) || rel.includes('..') || !fs.existsSync(f) || !inside(decksDir, f) || !fs.statSync(f).isFile()) return send(res, 404, { error: '없는 파일입니다' });
    const name = u.searchParams.get('name');
    const st = fs.statSync(f);
    res.writeHead(200, {
      ...HEAD, 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Content-Length': st.size,
      ...(path.extname(f) === '.svg' ? { 'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'" } : {}), // 그림으로만 쓴다 — 따로 열어도 스크립트가 돌지 않게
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
        if (done) return;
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
        if (!['ping', 'poll', 'poll-permission', 'wait'].includes(name)) touch();
        if (name === 'shutdown') {
          send(res, 200, { ok: true });
          close();
          return onExit?.();
        }
        if (name === 'poll') return send(res, 200, await hold(res, () => hook.poll(body)));
        if (name === 'poll-permission') return send(res, 200, await hold(res, () => hook.pollPermission(body)));
        if (name === 'wait') {
          if (body.first) hook.register(body);
          return send(res, 200, await hold(res, () => hook.wait(body)));
        }
        if (name === 'register' || !Object.hasOwn(hook, name)) return send(res, 404, { error: '없는 주소' });
        return send(res, 200, hook[name](body));
      }

      if (u.pathname === '/favicon.ico') return (res.writeHead(204, HEAD), res.end()); // 브라우저가 알아서 찾는 탭 아이콘 — 없다고 화면 콘솔에 오류가 남지 않게
      const isIn = hasCookie(req);
      const isPage = req.method === 'GET' && (u.pathname === '/' || /^\/w\/[0-9a-f]+$/.test(u.pathname));
      const html = (code, body, more = {}) => {
        res.writeHead(code, { ...HEAD, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'; frame-ancestors 'none'", ...more });
        res.end(body);
      };
      if (req.method === 'GET' && u.pathname.startsWith('/go/')) {
        const p = passes.get(u.pathname.slice(4));
        const isNew = !!p && !p.used && p.until > Date.now();
        if (!isNew && !isIn) return html(403, NO_PASS);
        if (isNew) p.used = true;
        touch();
        res.writeHead(302, { ...HEAD, Location: p?.w ? `/w/${p.w}` : '/', 'Cache-Control': 'no-store', ...(isNew ? { 'Set-Cookie': `${cookie()}=${token}; Path=/; HttpOnly; SameSite=Lax` } : {}) });
        return res.end();
      }
      if (!isIn) return isPage ? html(403, NO_PASS) : send(res, 403, { error: `작업 화면에 들어온 적이 없는 브라우저입니다. Claude에서 ${START}를 다시 입력해 주세요.` });
      // 다른 사이트 · 다른 포트의 페이지가 부른 읽기 — 쿠키는 따라오지만 받지 않는다(주소창에 직접 친 것은 none)
      const from = req.headers['sec-fetch-site'];
      if (!isPage && from && !['same-origin', 'none'].includes(from)) return send(res, 403, { error: '다른 곳에서 온 요청은 받지 않습니다' });
      const w = windowOf(u);
      if (req.method === 'GET') {
        if (isPage) return (touch(), html(200, page));
        if (u.pathname === '/api/state') return send(res, 200, state(w));
        if (u.pathname === '/api/events') {
          res.writeHead(200, { ...HEAD, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
          res.write(': \n\n');
          clients.set(res, w?.id || '');
          res.on('close', () => {
            const id = clients.get(res);
            clients.delete(res);
            const x = W.get(id);
            if (x && !tabsOf(x)) x.lastTab = Date.now();
          });
          return;
        }
        if (u.pathname === '/api/file') return sendFile(res, u);
        if (u.pathname === '/api/live') return sendLive(res, u);
        if (u.pathname === '/api/look') {
          const { lookSvg } = await import('./look.js'); // 엔진 전체가 딸려 오므로 처음 볼 때만
          res.writeHead(200, { ...HEAD, 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'private, max-age=600' });
          return res.end(lookSvg(Object.fromEntries(u.searchParams)));
        }
        if (u.pathname === '/api/stage') {
          const slug = u.searchParams.get('slug');
          if (slug === GUIDE_SLUG) {
            const g = loadGuide(guideDir);
            return g && u.searchParams.get('key') === 'final' ? send(res, 200, { deck: guideDetail(g), final: guideFinal(g) }) : send(res, 404, { error: '없는 주소' });
          }
          const dir = slug ? deckBySlug(slug) : current(w); // 보기만 — 창의 덱을 바꾸지 않는다
          const key = u.searchParams.get('key');
          if (dir && key === 'final' && finalView(dir)) return send(res, 200, { deck: deckDetail(dir), final: finalView(dir, { received: true }) });
          if (dir && key === 'story' && storyView(dir).items.length) return send(res, 200, { deck: deckDetail(dir), story: storyView(dir) });
          if (dir && key === 'draft' && latestSnapshot(dir)) return send(res, 200, { deck: deckDetail(dir), draft: draftView(dir) });
        }
        return send(res, 404, { error: '없는 주소' });
      }
      if (req.method !== 'POST') return send(res, 405, { error: '받지 않는 요청입니다' });
      if (!origin || !hosts.some((h) => origin === `http://${h}`)) return send(res, 403, { error: '다른 곳에서 온 요청은 받지 않습니다' });
      if (handsOn() && u.pathname !== '/api/permission') return send(res, 409, { error: 'Claude가 브라우저를 움직이는 중이라 받지 않았습니다. 잠깐 뒤에 다시 눌러 주세요.' });
      touch();
      if (u.pathname === '/api/new' || u.pathname === '/api/brand' || u.pathname === '/api/edit/image' || u.pathname === '/api/import') {
        const len = Number(req.headers['content-length']);
        if (Number.isFinite(len) && len > maxBytes + 1024 * 1024) return send(res, 413, { error: `한 번에 ${Math.round(maxBytes / 1024 / 1024)}MB까지 받습니다` });
        let form;
        try {
          form = await new Request('http://127.0.0.1/', { method: 'POST', headers: { 'content-type': req.headers['content-type'] || '' }, body: Readable.toWeb(limited(req, maxBytes + 1024 * 1024)), duplex: 'half' }).formData();
        } catch (e) {
          const big = [e, e?.cause].some((x) => x?.code === 413);
          throw fail(big ? 413 : 400, big ? `한 번에 ${Math.round(maxBytes / 1024 / 1024)}MB까지 받습니다` : '올린 내용을 읽지 못했습니다');
        }
        if (u.pathname === '/api/brand') return send(res, 200, await brandOf(form.get('file')));
        if (u.pathname === '/api/edit/image') return send(res, 200, await editImage(w, form.get('file')));
        if (u.pathname === '/api/import') return send(res, 200, await importFile(w, form.get('file')));
        return send(res, 200, { ok: true, ...(await createDeck(form)) });
      }
      const body = await readBody(req);
      if (u.pathname === '/api/answer') return (answer(body), send(res, 200, { ok: true }));
      if (u.pathname === '/api/received') return (received(w, body), send(res, 200, { ok: true }));
      if (u.pathname === '/api/check') return send(res, 200, { notes: checkCopy(w, body) });
      if (u.pathname === '/api/chat') return send(res, 200, { ok: true, ...chat(w, body) });
      if (u.pathname === '/api/pin') return send(res, 200, { ok: true, ...pin(w, body) });
      if (u.pathname === '/api/edit/preview') return send(res, 200, editPreview(w, body));
      if (u.pathname === '/api/edit') return send(res, 200, { ok: true, ...edit(w, body) });
      if (u.pathname === '/api/import/send') return send(res, 200, { ok: true, ...importSend(w, body) });
      if (u.pathname === '/api/fonts') {
        if (!fonts?.folder || !fontNote?.canOpen) return send(res, 409, { error: '열 폴더가 없습니다' });
        open?.(fonts.folder); // 주소가 아니라 서버가 아는 폴더 하나만 연다
        return send(res, 200, { ok: true });
      }
      if (u.pathname === '/api/permission') {
        const p = findPerm(body.id);
        if (p?.status === 'pending') {
          p.status = body.behavior === 'allow' ? 'allow' : 'deny';
          if (p.presses && p.status === 'allow') hands.set(p.presses, Date.now() + T.hands);
        }
        changed();
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: '없는 주소' });
    } catch (e) {
      const code = Number.isInteger(e.code) && e.code >= 400 && e.code < 600 ? e.code : 500;
      if (code === 500) process.stderr.write(`${nowIso()} ${req.method} ${String(req.url).split('?')[0]} ${e.stack || e.message}\n`);
      send(res, code, { error: code === 500 ? `처리하지 못했습니다: ${e.message}` : e.message, ...(e.failed ? { failed: e.failed } : {}) });
    }
  });

  function close() {
    clearInterval(timer);
    for (const w of W.values()) for (const r of w.requests) if (r.status === 'pending') r.status = 'cancelled';
    changed();
    for (const r of clients.keys()) r.end();
    try {
      fs.rmSync(inboxFile(project), { force: true });
    } catch {}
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
