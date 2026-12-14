// 시안 화면에서 사용자가 직접 고친 제목 · 부제를 목차(storyline.md)와 구성(deck.yaml) 둘 다에 그대로 옮긴다.
// deck.yaml은 사람과 실행자가 쓴 주석 · 줄 모양을 남기려고 그 칸만 바꾼다 — 원본 편집기(spec-edit.js)가 바꾼 뒤 다시 읽어 다른 칸이 그대로인지 대조한다.
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { applyStory, storyBlocks } from './story-apply.js';
import { carryApproval, gateHash } from './progress.js';
import { applyOp, SpecEditError } from './spec-edit.js';

const SUB_KEYS = ['lead', 'subtitle', 'sub'];
const SUB_BY_PATTERN = { cover: 'subtitle', statement: 'sub', closing: 'sub' };
const FOOT = /\[\^[^\]]+\]/g;
const oneLine = (v) => String(v ?? '').replace(/\s*\r?\n\s*/g, ' ').trim();
const bare = (v) => String(v ?? '').replace(FOOT, '').replace(/\*\*/g, '');
/** 부제가 든 칸 이름 — 패턴마다 다르다 */
export const subKey = (s) => SUB_KEYS.find((k) => s[k] != null) || SUB_BY_PATTERN[s.pattern] || 'lead';

/** 화면에서 바로 고칠 수 있는 장 ID — 구성 파일을 칸 단위로 읽을 수 있으면 모든 장(한 줄 묶음으로 쓴 장도) */
export function editableIds(text, spec) {
  const slides = spec?.slides || [];
  try {
    applyOp(text, { op: 'set', slide: slides[0]?.id, path: 'title', value: slides[0]?.title ?? '' });
  } catch {
    return new Set();
  }
  return new Set(slides.filter((x) => typeof x.title === 'string').map((x) => x.id));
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
  const lost = [];
  let out = text;
  for (const e of edits) {
    const slide = (spec?.slides || []).find((s) => s.id === e.id);
    if (!slide) throw new Error(`deck.yaml에 없는 장입니다: ${e.id}`);
    for (const [name, value] of [['title', e.title], [subKey(slide), e.subtitle]]) {
      if (value == null) continue;
      const marked = carryMarks(slide[name], value);
      if (name === 'title' && !marked.text) throw new Error(`${e.id}: 제목이 비었습니다`);
      if (marked.lost.length) lost.push({ id: e.id, marks: marked.lost });
      try {
        out = applyOp(out, marked.text ? { op: 'set', slide: e.id, path: name, value: marked.text, after: 'title' } : { op: 'unset', slide: e.id, path: name }).text;
      } catch (err) {
        if (!(err instanceof SpecEditError)) throw err;
        throw new Error(/첫 칸/.test(err.message) ? `${e.id}: ${err.message}` : `${e.id}: 이 장은 화면에서 바로 고칠 수 없습니다. 의견으로 적어 주세요`);
      }
    }
  }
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
