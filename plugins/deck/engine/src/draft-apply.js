// 시안 화면에서 사용자가 직접 고친 제목 · 부제를 목차(storyline.md)와 구성(deck.yaml) 둘 다에 그대로 옮긴다.
// deck.yaml은 사람과 실행자가 쓴 주석 · 줄 모양을 남기려고 그 칸 줄만 바꾸고, 바꾼 뒤 다시 읽어 다른 칸이 그대로인지 대조한다.
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as yaml from 'js-yaml';
import { applyStory, storyBlocks } from './story-apply.js';
import { carryApproval, gateHash } from './progress.js';

const SUB_KEYS = ['lead', 'subtitle', 'sub'];
const SUB_BY_PATTERN = { cover: 'subtitle', statement: 'sub', closing: 'sub' };
const FOOT = /\[\^[^\]]+\]/g;
const oneLine = (v) => String(v ?? '').replace(/\s*\r?\n\s*/g, ' ').trim();
const bare = (v) => String(v ?? '').replace(FOOT, '').replace(/\*\*/g, '');
/** 부제가 든 칸 이름 — 패턴마다 다르다 */
export const subKey = (s) => SUB_KEYS.find((k) => s[k] != null) || SUB_BY_PATTERN[s.pattern] || 'lead';

/** slides 목록을 장 덩어리로 — { lines, items: [{ from, to, key(칸 들여쓰기) }] }. 한 줄 묶음({ … })으로 쓴 장은 key가 없다 */
function chunks(text) {
  const lines = text.split('\n');
  const top = lines.findIndex((l) => /^slides:\s*(#.*)?$/.test(l));
  if (top < 0) return { lines, items: [] };
  let dash = null;
  const items = [];
  let end = lines.length;
  for (let i = top + 1; i < lines.length; i++) {
    if (/^\S/.test(lines[i]) && !/^(-\s|#)/.test(lines[i])) {
      end = i;
      break;
    }
    const m = lines[i].match(/^(\s*)-(\s+)(\S?)/);
    if (!m || (dash != null && m[1].length !== dash)) continue;
    dash = m[1].length;
    items.push({ from: i, key: m[3] === '{' ? null : dash + 1 + m[2].length });
  }
  items.forEach((it, i) => (it.to = items[i + 1]?.from ?? end));
  return { lines, items };
}
/** 장 덩어리에서 칸 하나의 줄 범위 [시작, 끝) */
function fieldAt(lines, it, name) {
  if (it.key == null) return null;
  for (let i = it.from; i < it.to; i++) {
    const head = i === it.from ? lines[i].slice(it.key) : new RegExp(`^ {${it.key}}(?=\\S)`).test(lines[i]) ? lines[i].slice(it.key) : '';
    if (!new RegExp(`^${name}:(\\s|$)`).test(head)) continue;
    let j = i + 1;
    while (j < it.to && (!lines[j].trim() || /^\s*/.exec(lines[j])[0].length > it.key)) j += 1;
    while (j > i + 1 && !lines[j - 1].trim()) j -= 1;
    return [i, j];
  }
  return null;
}

/** 화면에서 바로 고칠 수 있는 장 ID — 제목 칸 줄을 찾을 수 있는 장 */
export function editableIds(text, spec) {
  const { lines, items } = chunks(text);
  const slides = spec?.slides || [];
  if (items.length !== slides.length) return new Set();
  return new Set(slides.filter((s, i) => fieldAt(lines, items[i], 'title')).map((s) => s.id));
}

/** 옛 글의 강조(**)와 출처 번호([^F-01])를 새 글의 같은 낱말에 다시 단다 → { text, lost: 붙일 자리가 없어진 번호 } */
export function carryMarks(was, next) {
  let out = oneLine(next);
  const lost = [];
  const after = (word, mark) => {
    let at = out.indexOf(word);
    while (at > 0 && /^\d/.test(word) && /[\d.,]/.test(out[at - 1])) at = out.indexOf(word, at + 1); // 「12.4%」 속 「2.4%」는 다른 숫자
    if (at < 0) return false;
    out = out.slice(0, at + word.length) + mark + out.slice(at + word.length);
    return true;
  };
  for (const m of String(was ?? '').matchAll(/(?:\[\^[^\]]+\])+/g)) {
    const word = bare(String(was).slice(0, m.index)).trimEnd().match(/\S+$/)?.[0];
    if (!word || !after(word, m[0])) lost.push(m[0]);
  }
  for (const m of String(was ?? '').matchAll(/\*\*([^*]+)\*\*/g)) {
    const p = [m[1], bare(m[1])].find((x) => x.trim() && out.split(x).length === 2);
    if (p) out = out.replace(p, () => `**${p}**`);
  }
  return { text: out, lost };
}

/** 순수 함수 — deck.yaml 글에 고친 제목 · 부제를 넣는다 → { text, lost: [{ id, marks }] } */
export function editSpec(text, edits) {
  const spec = yaml.load(text);
  const want = structuredClone(spec);
  const lost = [];
  let out = text;
  for (const e of edits) {
    const at = (spec?.slides || []).findIndex((s) => s.id === e.id);
    if (at < 0) throw new Error(`deck.yaml에 없는 장입니다: ${e.id}`);
    for (const [name, value] of [['title', e.title], [subKey(spec.slides[at]), e.subtitle]]) {
      if (value == null) continue;
      const marked = carryMarks(spec.slides[at][name], value);
      if (name === 'title' && !marked.text) throw new Error(`${e.id}: 제목이 비었습니다`);
      if (marked.lost.length) lost.push({ id: e.id, marks: marked.lost });
      const { lines, items } = chunks(out);
      const it = items[at];
      const range = it && items.length === spec.slides.length ? fieldAt(lines, it, name) : null;
      const line = `${name}: ${JSON.stringify(marked.text)}`;
      if (range) {
        const head = lines[range[0]].slice(0, it.key);
        if (!marked.text && range[0] === it.from) throw new Error(`${e.id}: 첫 칸은 지울 수 없습니다`);
        lines.splice(range[0], range[1] - range[0], ...(marked.text ? [head + line] : []));
      } else if (marked.text) {
        const title = it && fieldAt(lines, it, 'title');
        if (!title) throw new Error(`${e.id}: 이 장은 화면에서 바로 고칠 수 없습니다. 의견으로 적어 주세요`);
        lines.splice(title[1], 0, ' '.repeat(it.key) + line);
      }
      if (marked.text) want.slides[at][name] = marked.text;
      else delete want.slides[at][name];
      out = lines.join('\n');
    }
  }
  let got = null;
  try {
    got = yaml.load(out);
  } catch {}
  if (!isDeepStrictEqual(got, want)) throw new Error('이 덱의 구성 파일은 화면에서 바로 고칠 수 없습니다. 의견으로 적어 주세요');
  return { text: out, lost };
}

const files = (deck) => ({ story: path.join(deck, '02_story', 'storyline.md'), spec: path.join(deck, '03_spec', 'deck.yaml') });
/** 쓰지 않고 결과만 — 보내기 전에 옮길 수 있는지 볼 때 */
export function planDraft(deck, edits) {
  const f = files(deck);
  const spec = editSpec(fs.readFileSync(f.spec, 'utf8'), edits);
  const story = fs.existsSync(f.story) ? fs.readFileSync(f.story, 'utf8') : '';
  const known = new Set(storyBlocks(story).map((b) => b.id).filter(Boolean));
  const mine = edits.filter((e) => known.has(e.id)); // 목차에 없는 장(출처 · 간지)은 구성에만
  return { spec, story: mine.length ? applyStory(story, { edits: mine }).text : null, notInStory: edits.filter((e) => !known.has(e.id)).map((e) => e.id) };
}

/** 의견 파일의 고친 제목 · 부제를 덱에 옮긴다. 목차를 승인한 그대로였으면 승인도 잇는다(사용자가 고친 것이므로) */
export function applyDraftReview(deck, review, file) {
  if (review.kind !== 'draft') throw new Error('시안 의견 파일이 아닙니다');
  if (!review.edits?.length) throw new Error('직접 고친 제목 · 부제가 없는 파일입니다');
  if (review.applied) return { already: true, at: review.applied.at };
  if (review.hash !== gateHash(deck, '시안')) throw new Error('사용자가 본 뒤에 새 판이 나왔습니다 — 새 판으로 「시안 확인」을 다시 물으세요');
  const plan = planDraft(deck, review.edits);
  const f = files(deck);
  const before = gateHash(deck, '목차');
  const write = (to, text) => {
    const tmp = `${to}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, to);
  };
  write(f.spec, plan.spec.text);
  if (plan.story != null) write(f.story, plan.story);
  const carried = plan.story != null && carryApproval(deck, '목차', before, `사용자가 시안 화면에서 제목 · 부제를 고침(${path.basename(file)})`);
  fs.writeFileSync(file, JSON.stringify({ ...review, applied: { at: new Date().toISOString() } }, null, 1) + '\n');
  return { already: false, edited: review.edits.map((e) => e.id), lost: plan.spec.lost, notInStory: plan.notInStory, carried };
}
