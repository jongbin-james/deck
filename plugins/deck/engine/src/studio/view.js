// 덱 폴더 → 작업 화면에 보일 값. 읽기만 한다(진행 기록 · 산출물을 바꾸지 않음).
// 돌려주는 모양의 정본은 studio-ui/src/api.ts. 화면에 나가는 글에는 하네스 안쪽 말을 쓰지 않는다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { editableIds, subKey } from '../draft-apply.js';
import { feedbackItems, gateHash, isLegacy, isQuick, latestSnapshot, loadFactList, openStage, researchOf, snapshots } from '../progress.js';
import { parseStoryline, parseSpine, parseLink, storyMessageOf } from '../story.js';
import { SIZES, readFrontmatter } from '../tokens.js';
import { liveSlides, liveUrl, outlineSlides } from './live.js';

const STAGES = [['input', '입력'], ['research', '자료'], ['story', '목차'], ['draft', '시안'], ['final', '완료']];
const RESEARCH_NOTE = { none: '받은 자료만', augment: '받은 자료와 공개 자료', full: '전면 조사' };
/** 본문이 아닌 장 — 「장 유형」 · 「패턴」 첫 낱말 → 화면에 붙일 이름(빈 값은 이름 없이). 낱말 목록은 story.js NOT_BODY와 같다(studio.test.js가 대조) */
export const FRAME_LABEL = { cover: '표지', 표지: '표지', section: '간지', 간지: '간지', statement: '', 진술: '', closing: '맺음', 마무리: '맺음', 맺음: '맺음', agenda: '목차', 목차: '목차', sources: '출처', 출처: '출처' };
const ORDINAL = ['', '첫', '두 번째', '세 번째', '네 번째', '다섯 번째'];
export const versionText = (v) => `${ORDINAL[Number(v.slice(1))] || `${v.slice(1)}번째`} 판`;

const read = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};
const mtime = (f) => {
  try {
    return fs.statSync(f).mtimeMs;
  } catch {
    return 0;
  }
};
/** 같은 파일을 상태 요청마다 다시 풀지 않는다 — 수정 시각 · 크기가 같으면 지난 결과 */
const cache = new Map();
function cached(f, fn, empty) {
  let st;
  try {
    st = fs.statSync(f);
  } catch {
    return empty;
  }
  const key = `${st.mtimeMs}:${st.size}`;
  const hit = cache.get(f);
  if (hit?.key === key) return hit.value;
  let value = empty;
  try {
    value = fn(fs.readFileSync(f, 'utf8'));
  } catch {
    // 쓰는 중이라 반쯤 있는 파일 — 지난 결과를 그대로 보인다
    return hit ? hit.value : empty;
  }
  if (cache.size > 400) cache.clear();
  cache.set(f, { key, value });
  return value;
}
const jsonOf = (f, empty = null) => cached(f, JSON.parse, empty);
const yamlOf = (f, empty = null) => cached(f, (t) => yaml.load(t) ?? empty, empty);
export const briefOf = (dir) => cached(path.join(dir, 'brief.md'), (t) => readFrontmatter(t) || {}, {});
const specOf = (dir) => yamlOf(path.join(dir, '03_spec', 'deck.yaml'), null);
const progressOf = (dir) => jsonOf(path.join(dir, 'progress.json'), null);

/** 꾸밈 표시(각주 · 강조 · 줄바꿈)를 뺀 글 */
export const plain = (t) => String(t ?? '').replace(/\[\^[^\]]+\]/g, '').replace(/\*\*/g, '').replace(/\s*\n\s*/g, ' ').trim();
export const titleOf = (dir) => plain(briefOf(dir).title || specOf(dir)?.deck?.title || path.basename(dir).replace(/^\d{4}-\d{2}-/, ''));
export const sizeOf = (dir) => {
  const s = String(briefOf(dir).size || specOf(dir)?.deck?.size || '16x9').replace(':', 'x');
  return SIZES.includes(s) ? s : '16x9';
};

// ── 파일 ──────────────────────────────────────────────
/** 받을 때 파일 이름 = 덱 제목 */
const downloadName = (title, ext) => `${title.normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 80) || 'deck'}.${ext}`;
const fileUrl = (dir, rel, { name, v } = {}) => `/api/file?p=${encodeURIComponent(`${path.basename(dir)}/${rel}`)}${name ? `&name=${encodeURIComponent(name)}` : ''}${v ? `&v=${Math.round(v)}` : ''}`;
function fileItems(dir, list) {
  const title = titleOf(dir);
  return list.map(({ kind, rel }) => {
    const f = path.join(dir, rel);
    const name = downloadName(title, kind);
    return fs.existsSync(f) ? { kind, name, bytes: fs.statSync(f).size, url: fileUrl(dir, rel, { name, v: mtime(f) }) } : null;
  }).filter(Boolean);
}
export function finalFiles(dir) {
  let names = [];
  try {
    names = fs.readdirSync(path.join(dir, 'final')).filter((n) => !n.startsWith('~$'));
  } catch {}
  return fileItems(dir, ['pptx', 'pdf'].map((kind) => ({ kind, n: names.find((n) => n.toLowerCase().endsWith(`.${kind}`)) })).filter((x) => x.n).map((x) => ({ kind: x.kind, rel: `final/${x.n}` })));
}

/** 그 판의 장 그림 — 장 ID → 주소. PowerPoint 그림(png)이 없으면 엔진이 그린 미리보기(preview). 장 번호와 ID는 layout.json이 잇는다 */
function pngs(dir, version) {
  const byNo = new Map();
  const kind = ['png', 'preview'].find((k) => {
    try {
      for (const n of fs.readdirSync(path.join(dir, '05_qa', version, k))) {
        const m = n.match(/^slide-0*(\d+)\.(png|svg)$/);
        if (m) byNo.set(Number(m[1]), n);
      }
    } catch {}
    return byNo.size > 0;
  });
  if (!kind) return { byId: new Map(), byNo };
  const url = (n) => fileUrl(dir, `05_qa/${version}/${kind}/${n}`, { v: mtime(path.join(dir, '05_qa', version, kind, n)) });
  const layout = jsonOf(path.join(dir, '04_out', version, 'layout.json'), null);
  const byId = new Map((layout?.slides || []).filter((s) => byNo.has(s.n)).map((s) => [s.id, url(byNo.get(s.n))]));
  return { byId, byNo: new Map([...byNo].map(([k, n]) => [k, url(n)])), isPreview: kind === 'preview' };
}

// ── 목차 ──────────────────────────────────────────────
const storyFile = (dir) => path.join(dir, '02_story', 'storyline.md');
const storySlides = (dir) => cached(storyFile(dir), (t) => parseStoryline(t), []);
const frameKey = (s) => [s.fields['장 유형'], s.fields['패턴']].map((v) => String(v || '').trim().match(/^[A-Za-z가-힣]+/)?.[0] || '').map((w) => Object.keys(FRAME_LABEL).find((k) => w.startsWith(k))).find(Boolean);
const isNumber = (v) => /^[약\s]*[+\-−]?[\d.,]/.test(String(v ?? '')) && !/^\d{4}-\d{2}/.test(String(v)); // 날짜는 숫자로 세지 않는다
const valueText = (f) => (f.value == null ? '' : `${typeof f.value === 'object' ? Object.values(f.value).join(', ') : f.value}${f.unit || ''}`);

function storyItems(dir) {
  return storySlides(dir).map((s) => {
    const k = frameKey(s);
    const link = parseLink(s.fields['잇기']);
    return {
      id: s.id, title: plain(s.fields['제목'] || s.head), subtitle: plain(s.fields['부제']), section: plain(s.fields['섹션']), kind: k ? 'frame' : 'body',
      ...(k && FRAME_LABEL[k] ? { label: FRAME_LABEL[k] } : {}),
      ...(!k && s.fields['목표'] ? { goal: plain(s.fields['목표']) } : {}),
      ...(!k && link ? { link: link.word } : {}),
    };
  });
}

/** 핵심 수치표(「## 핵심 수치표」)의 줄 — 머리글에서 「수치 · 값 · 사실 ID」 자리를 찾는다 */
function numberTable(text) {
  const rows = (text.split(/^##\s*핵심 수치표/m)[1] || '').split(/^##\s/m)[0].split('\n').filter((l) => /^\s*\|/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
  const head = rows[0] || [];
  const at = (re) => head.findIndex((h) => re.test(h));
  const [label, value] = [at(/^수치/), at(/^값/)];
  return rows.slice(1).map((c) => ({ id: c.join(' ').match(/F-\d+[a-z]?/)?.[0], label: c[label], value: c[value] })).filter((r) => r.id);
}

export const extraLines = (question) => String(question || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(1);

/** 지난 의견과 반영 결과 — 마지막 의견 파일(05_qa/review)의 의견을 원장에서 찾는다. 아직 원장에 없으면 「반영 전」 */
function replies(dir, kinds) {
  const base = path.join(dir, '05_qa', 'review');
  let files = [];
  try {
    files = fs.readdirSync(base).filter((n) => n.endsWith('.json')).map((n) => ({ key: n.slice(0, -5), review: jsonOf(path.join(base, n), null) }));
  } catch {
    return { items: [], round: 1 };
  }
  files = files.filter((f) => f.review && kinds.includes(f.review.kind)).sort((a, b) => String(a.review.at).localeCompare(String(b.review.at)));
  const last = files.at(-1);
  if (!last || last.review.action !== 'comments') return { items: [], round: files.length + 1 };
  const ledger = feedbackItems(dir).filter((i) => i.review === last.key);
  const no = new Map(storySlides(dir).map((s, i) => [s.id, i + 1]));
  const label = (id, n) => (n ?? no.get(id)) != null ? String(n ?? no.get(id)) : undefined;
  const items = ledger.length
    ? ledger.map((i) => ({ slide: label(i.slide, i.no), text: i.text, status: i.status === '닫힘' ? 'done' : i.status === '반려' ? 'declined' : 'open', ...(i.resolution ? { answer: i.resolution } : {}) }))
    : [...(last.review.comments || []).map((c) => ({ slide: label(c.slide, c.no), text: c.text, status: 'open' })), ...(last.review.overall ? [{ text: last.review.overall, status: 'open' }] : [])];
  return { items, round: files.length + 1 };
}

const storyMessage = (dir) => plain(storyMessageOf(read(storyFile(dir))) || titleOf(dir));

/** 줄거리 — 화면은 보기만(고치기는 제목 · 부제 · 순서 · 의견) */
function storySpine(text) {
  const sp = parseSpine(text);
  if (!sp || !sp.sections.length) return null;
  return { start: plain(sp.start), end: plain(sp.end), questions: sp.questions.map(plain), sections: sp.sections.map((x) => ({ name: plain(x.name), claim: plain(x.claim), question: plain(x.question) })) };
}

export function storyView(dir, { question = '' } = {}) {
  const text = read(storyFile(dir));
  const items = storyItems(dir);
  const facts = new Map(loadSafe(() => loadFactList(dir), []).map((f) => [String(f.id), f]));
  const sources = new Map((yamlOf(path.join(dir, '01_research', 'sources.yaml'), []) || []).map((s) => [String(s.id), s]));
  // 핵심 수치표가 있으면 거기 적은 이름 · 값 그대로, 없으면 장마다 인용한 사실에서
  const table = numberTable(text).map((r) => ({ ...r, fact: facts.get(r.id) }));
  const cited = (table.length ? table : [...new Set(text.match(/F-\d+[a-z]?/g) || [])].map((id) => ({ fact: facts.get(id) })))
    .filter((r) => r.fact)
    .map((r) => ({ label: plain(r.label || r.fact.claim), value: plain(r.value) || valueText(r.fact), fact: r.fact }))
    .filter((r) => isNumber(r.value));
  const src = (f) => {
    const s = sources.get(String(f.source));
    return f.type === 'internal' || s?.file ? '받은 자료' : [s?.publisher, s?.title].filter(Boolean).join(', ') || '출처 확인 필요';
  };
  const past = replies(dir, ['story']);
  return {
    hash: gateHash(dir, '목차'),
    message: storyMessage(dir),
    spine: storySpine(text),
    requested: Number(briefOf(dir).length) || items.filter((x) => x.kind === 'body').length,
    items,
    numbers: cited.map((r) => ({ label: r.label, value: r.value, source: src(r.fact), kind: r.fact.type })),
    round: past.round,
    notes: extraLines(question),
    replies: past.items,
  };
}
function loadSafe(fn, empty) {
  try {
    return fn() ?? empty;
  } catch {
    return empty;
  }
}

// ── 시안 ──────────────────────────────────────────────
const layoutOf = (dir, v) => jsonOf(path.join(dir, '04_out', v, 'layout.json'), null)?.slides || [];
const textOf = (s, role) => plain((s.elements || []).find((e) => e.kind === 'text' && (e.placeholder === role || String(e.id).endsWith(`.${role}`)))?.text?.join(' '));
const isPageNo = (e) => /\.(page|pageno|number|folio)$/i.test(String(e.id));
/** 장끼리 비교할 모양 — 쪽 번호처럼 순서만 바뀌어도 달라지는 값은 뺀다 */
const shapeOf = (s) => JSON.stringify((s.elements || []).filter((e) => !isPageNo(e)));
/** 그림이 없을 때 대신 보일 글 — 숫자와 단위가 다른 상자면 한 줄로 잇는다 */
function bodyText(s, title) {
  const out = [];
  for (const e of s.elements || []) {
    const t = e.kind === 'text' && !isPageNo(e) ? plain((e.text || []).join(' ')) : '';
    if (!t || t === title || t === String(s.n)) continue;
    if (/^[\d.,+-]+$/.test(out.at(-1) || '') && t.length <= 4 && !/\d/.test(t)) out[out.length - 1] += t;
    else out.push(t);
  }
  return out.slice(0, 14);
}

/** 화면에서 바로 고칠 제목 · 부제 — 구성 파일(deck.yaml)의 값. 장 ID → { title, subtitle } */
function editsOf(dir) {
  const spec = specOf(dir);
  const ids = loadSafe(() => editableIds(read(path.join(dir, '03_spec', 'deck.yaml')), spec), new Set());
  return new Map((spec?.slides || []).filter((s) => ids.has(s.id)).map((s) => [s.id, { title: plain(s.title), subtitle: plain(s[subKey(s)]), sub: subKey(s) }]));
}

export function draftView(dir, { version = latestSnapshot(dir), question = '' } = {}) {
  const vs = snapshots(dir);
  const prev = vs[vs.indexOf(version) - 1];
  const now = layoutOf(dir, version);
  const before = new Map((prev ? layoutOf(dir, prev) : []).map((s) => [s.id, s]));
  const img = pngs(dir, version);
  const old = prev ? pngs(dir, prev) : { byId: new Map() };
  const edits = editsOf(dir);
  const slides = now.map((s) => {
    const was = before.get(s.id);
    const title = textOf(s, 'title') || plain((s.elements || []).find((e) => e.kind === 'text')?.text?.join(' '));
    return {
      no: s.n, id: s.id, title,
      ...(edits.get(s.id) ? { edit: edits.get(s.id) } : {}),
      ...(img.byId.get(s.id) ? { img: img.byId.get(s.id) } : {}),
      ...(old.byId.get(s.id) ? { prevImg: old.byId.get(s.id) } : {}),
      ...(prev ? { isChanged: !was || shapeOf(was) !== shapeOf(s) } : {}),
      ...(img.byId.get(s.id) ? {} : { text: bodyText(s, title) }),
    };
  });
  return {
    version, hash: gateHash(dir, '시안'), ...(prev ? { prev } : {}), ...(img.isPreview ? { isPreview: true } : {}), slides,
    ...(isQuick(dir) ? { outline: { message: storyMessage(dir), count: storyItems(dir).filter((x) => x.kind === 'body').length, requested: Number(briefOf(dir).length) || 0 } } : {}),
    notes: extraLines(question),
    replies: replies(dir, ['draft', 'final']).items,
    ...(fileItems(dir, [{ kind: 'pptx', rel: `04_out/${version}/deck.pptx` }])[0] ? { pptx: fileItems(dir, [{ kind: 'pptx', rel: `04_out/${version}/deck.pptx` }])[0] } : {}),
  };
}

export function finalView(dir, { received = false } = {}) {
  const files = finalFiles(dir);
  if (!files.length) return null;
  const version = read(path.join(dir, 'final', 'VERSION')).split('\n')[0].trim() || latestSnapshot(dir) || 'v1';
  const home = os.homedir();
  const folder = path.join(dir, 'final');
  return { version, files, folder: folder.startsWith(home + path.sep) ? `~${folder.slice(home.length)}` : folder, received };
}

/** 이 덱의 목차 그림 — 아직 구성하지 않은 장을 제목 · 부제만으로 그린 것(live.js). 서버가 그림을 내줄 때도 쓴다 */
export const outlineOf = (dir) => loadSafe(() => outlineSlides(dir, { brief: briefOf(dir), items: storyItems(dir) }), new Map());

// ── 진행 ──────────────────────────────────────────────
function frames(dir, open) {
  const story = open == null || open >= 3 ? storyItems(dir).filter((x) => x.title) : [];
  const spec = open == null || open >= 4 ? specOf(dir)?.slides : null;
  const v = latestSnapshot(dir);
  const work = pngs(dir, 'work');
  const last = v ? pngs(dir, v) : { byId: new Map(), byNo: new Map() };
  if (Array.isArray(spec) && spec.length) {
    const ids = new Set(spec.map((s) => s.id));
    const rows = [...spec.map((s) => ({ id: s.id, title: plain(s.title), made: true })), ...(open === 4 && !v ? story.filter((s) => !ids.has(s.id)).map((s) => ({ ...s, made: false })) : [])];
    // 아직 그림이 없는 장은 방금 구성한 모습을 바로 그려 보여 준다(미리 보기 — live.js). 그림이 다 있으면 짓지 않는다
    let live = null;
    let outline = null;
    return rows.map((s, i) => {
      // 그림이 나온 판 — 크게 보기의 핀이 그 판의 layout.json에서 누른 곳을 찾는다
      const from = work.byId.get(s.id) ? 'work' : last.byId.get(s.id) ? v : '';
      const img = from && (from === 'work' ? work : last).byId.get(s.id);
      const pre = !img && s.made ? (live ||= loadSafe(() => liveSlides(dir), new Map())).get(s.id) : null;
      const out = !img && !s.made ? (outline ||= outlineOf(dir)).get(s.id) : null;
      return { no: i + 1, id: s.id, title: s.title, state: img ? 'drawn' : s.made ? 'composed' : 'titled', ...(img ? { img, v: from } : pre ? { img: liveUrl(dir, s.id, pre.tag), isPreview: true } : out ? { img: liveUrl(dir, s.id, out.tag, 'o'), isOutline: true } : {}) };
    });
  }
  // 이전 방식 덱 · 목차 파일이 다른 꼴인 덱 — 그림만이라도
  if (last.byNo.size && (open == null || open >= 4)) return [...last.byNo].sort((a, b) => a[0] - b[0]).map(([no, img]) => ({ no, state: 'drawn', img, v }));
  if (story.length) {
    const outline = outlineOf(dir);
    return story.map((s, i) => ({ no: i + 1, id: s.id, title: s.title, state: 'titled', ...(outline.get(s.id) ? { img: liveUrl(dir, s.id, outline.get(s.id).tag, 'o'), isOutline: true } : {}) }));
  }
  const n = Math.min(200, Math.max(1, Number(briefOf(dir).length) || 10));
  return Array.from({ length: n }, (_, i) => ({ no: i + 1, state: 'blank' }));
}

/** 지금 하는 일 — 단계와 폴더 모양을 사람 말로 */
function workOf(dir, open, list) {
  const inbox = loadSafe(() => fs.readdirSync(path.join(dir, '00_inbox')).filter((n) => !n.startsWith('.')).length, 0);
  // 원장에 열린 의견 — 방금 보내 아직 원장에 옮기지 않은 것도 센다
  const waiting = Math.max(feedbackItems(dir).filter((i) => i.status === '열림').length, replies(dir, ['story', 'draft', 'final']).items.filter((i) => i.status === 'open').length);
  if (open == null) return { title: waiting ? '의견을 반영하는 중' : '마무리하는 중' };
  if (open === 1) return { title: '적어 주신 내용을 정리하는 중', detail: inbox ? `받은 자료가 ${inbox}개 있습니다.` : '' };
  if (open === 2) {
    if (researchOf(dir) === 'none') return { title: '받은 자료에서 쓸 숫자를 찾는 중', detail: inbox ? `자료 ${inbox}개를 읽고 있습니다.` : '받은 자료가 없어 적어 주신 내용만 씁니다.' };
    const qs = [...new Set(read(path.join(dir, '01_research', 'questions.md')).match(/^\|\s*(Q\d+)/gm) || [])].length;
    const got = loadSafe(() => fs.readdirSync(path.join(dir, '01_research', 'facts')).filter((n) => /\.ya?ml$/.test(n)).length, 0);
    return { title: '자료를 조사하는 중', detail: qs ? `질문 ${qs}개 가운데 ${Math.min(got, qs)}개의 답을 찾았습니다.` : '무엇을 찾아볼지 정하고 있습니다.' };
  }
  if (waiting) return { title: '의견을 반영하는 중', detail: `남은 의견이 ${waiting}개 있습니다.` };
  if (open === 3) return { title: storyItems(dir).length ? '목차를 다듬는 중' : '목차를 짜는 중' };
  if (open === 4) {
    const made = list.filter((f) => f.state === 'composed' || f.state === 'drawn').length;
    if (made && made === list.length) return { title: '장을 그려 확인하는 중', detail: '글이 넘치거나 겹치는 곳이 없는지 보고 있습니다.' };
    return { title: '시안을 만드는 중', done: made, total: list.length };
  }
  return { title: '최종본을 정리하는 중', detail: 'PPTX와 PDF를 만들고 있습니다.' };
}

export function deckDetail(dir, { startedAt, memos = [] } = {}) {
  const data = progressOf(dir);
  const legacy = !data || isLegacy(data);
  const open = legacy ? null : openStage(data);
  const brief = briefOf(dir);
  const size = sizeOf(dir);
  const bodies = storyItems(dir).length;
  const approved = data?.stages?.find((s) => s.id === 4)?.approval?.files?.[0]?.match(/v\d+/)?.[0];
  const notes = {
    input: `약 ${brief.length || '?'}장, ${size === 'a4' ? 'A4 가로' : `화면 ${size.replace('x', ':')}`}`,
    research: RESEARCH_NOTE[researchOf(dir)],
    story: bodies ? `${bodies}장${isQuick(dir) ? ', 시안에서 함께 확인' : '으로 승인'}` : undefined,
    draft: approved ? `${versionText(approved)}으로 승인` : undefined,
  };
  const stages = STAGES.map(([key, label], i) => {
    const status = open == null || i + 1 < open ? 'done' : i + 1 === open ? 'active' : 'todo';
    return { key, label, status, ...(status === 'done' && notes[key] ? { note: notes[key] } : {}) };
  });
  const list = frames(dir, open);
  return { slug: path.basename(dir), title: titleOf(dir), size, length: Number(brief.length) || 0, stages, frames: list, memos, work: { ...workOf(dir, open, list), startedAt } };
}

// ── 크게 보기 핀 ───────────────────────────────────────
const PIN_STATUS = { 열림: 'working', 닫힘: 'done', 반려: 'declined' };
/**
 * 크게 보기에서 단 핀(05_qa/review/pin-N.json)과 지금 상태. sent(아직 Claude에게 안 감) · received(전해짐)는 서버가 안다(states: 파일 키 → 상태).
 * 원장에 올라간 뒤에는 원장이 정본 — 열림 → 반영 중, 닫힘 → 반영함, 반려 → 반영 안 함(닫을 때 쓴 말이 답)
 */
export function pinsView(dir, states = new Map()) {
  const base = path.join(dir, '05_qa', 'review');
  let names = [];
  try {
    names = fs.readdirSync(base).filter((n) => /^pin-\d+\.json$/.test(n));
  } catch {
    return [];
  }
  const ledger = new Map(feedbackItems(dir).filter((i) => /^pin-\d+$/.test(i.review || '')).map((i) => [i.review, i]));
  return names
    .map((n) => ({ key: n.slice(0, -5), review: jsonOf(path.join(base, n), null) }))
    .filter((f) => f.review?.kind === 'pin' && f.review.comments?.[0])
    .map(({ key, review }) => {
      const c = review.comments[0];
      const row = ledger.get(key);
      const status = row ? PIN_STATUS[row.status] || 'working' : states.get(key) || 'received';
      return { id: key, no: Number(c.no) || 0, slide: c.slide || '', v: review.version, x: c.x ?? 0.5, y: c.y ?? 0.5, text: c.text, status, ...(row?.resolution ? { answer: row.resolution } : {}), at: review.at };
    })
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

const WATCH = ['progress.json', 'brief.md', '01_research', '01_research/questions.md', '01_research/facts', '01_research/facts.yaml', '02_story/storyline.md', '03_spec/deck.yaml', '04_out', '04_out/work', '04_out/work/layout.json', '05_qa/work/png', '05_qa/work/preview', '05_qa/feedback.jsonl', '05_qa/review', 'final', 'final/VERSION'];
/** 화면을 다시 그릴 만큼 바뀌었나 — 덱 폴더의 주요 파일 수정 시각만 본다 */
export const fingerprint = (dir) => WATCH.map((f) => mtime(path.join(dir, f))).join();
export const touchedAt = (dir) => Math.max(...WATCH.map((f) => mtime(path.join(dir, f))));

export function deckCard(dir, { isCurrent = false, needsYou = '', working = false } = {}) {
  const data = progressOf(dir);
  const legacy = isLegacy(data);
  const open = openStage(data);
  const files = finalFiles(dir);
  const v = latestSnapshot(dir);
  const cover = [v && pngs(dir, v).byNo.get(1), pngs(dir, 'work').byNo.get(1)].find(Boolean);
  const label = open ? STAGES[open - 1]?.[1] : '';
  const status = legacy ? 'legacy' : open ? 'active' : 'done';
  const line = needsYou || (status === 'legacy' ? (files.length ? '이전 방식, 받기만 됩니다' : '이전 방식, 이어서 만들 수 없습니다') : status === 'done' ? '완성' : isCurrent && working ? workOf(dir, open, frames(dir, open)).title : open === 5 ? '마무리하면 끝납니다' : `${label} 단계까지 왔습니다`);
  return { slug: path.basename(dir), title: titleOf(dir), size: sizeOf(dir), status, line, ...(needsYou ? { needsYou: true } : {}), updatedAt: new Date(touchedAt(dir)).toISOString(), ...(cover ? { cover } : {}), ...(files.length ? { files } : {}) };
}

export function deckDirs(decksDir) {
  let names = [];
  try {
    names = fs.readdirSync(decksDir);
  } catch {}
  return names.map((n) => path.join(decksDir, n)).filter((d) => progressOf(d)?.stages);
}
