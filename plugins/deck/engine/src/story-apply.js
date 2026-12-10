// 목차 화면에서 사용자가 직접 고친 것(제목 · 부제 · 순서 · 빼기)을 storyline.md에 그대로 옮긴다.
// 글을 다시 쓰지 않는다 — 장 블록의 「- 제목:」 「- 부제:」 줄과 블록 차례만 바꾼다. 장 ID는 다시 매기지 않는다(deck.yaml · 피드백이 ID로 이어져 있음).
// 사용자가 고친 칸은 「- 고정:」 줄로 남긴다 — 뒤 단계(시안 구성)가 그 문구를 바꾸지 않게 하는 표시.
import fs from 'node:fs';
import path from 'node:path';

const HEAD = /^###\s+(s\d{2,3}[a-z]?)\b/;
const oneLine = (v) => String(v ?? '').replace(/\s*\r?\n\s*/g, ' ').trim();

/** 장 블록과 그 밖 글로 나눈다 — [{ id?, lines }] */
export function storyBlocks(text) {
  const blocks = [{ lines: [] }];
  for (const line of String(text).split('\n')) {
    const h = line.match(HEAD);
    if (h) blocks.push({ id: h[1], lines: [line] });
    else if (/^##\s/.test(line) && blocks.at(-1).id) blocks.push({ lines: [line] });
    else blocks.at(-1).lines.push(line);
  }
  return blocks;
}
const fieldRe = (name) => new RegExp(`^(\\s*-\\s*${name}\\s*:)\\s*(.*)$`);
export function getField(block, name) {
  const l = block.lines.find((x) => fieldRe(name).test(x));
  return l ? l.match(fieldRe(name))[2].trim() : null;
}
function setField(block, name, value, after = []) {
  const i = block.lines.findIndex((x) => fieldRe(name).test(x));
  if (!value) return i >= 0 ? void block.lines.splice(i, 1) : undefined;
  if (i >= 0) return void (block.lines[i] = block.lines[i].replace(fieldRe(name), (_, k) => `${k} ${value}`));
  let at = 1;
  for (const a of after) {
    const j = block.lines.findIndex((x) => fieldRe(a).test(x));
    if (j >= 0) at = Math.max(at, j + 1);
  }
  block.lines.splice(at, 0, `- ${name}: ${value}`);
}

/** 사용자가 화면에서 고친 문구 — Map(장 ID → { 제목?, 부제? }). 「- 고정:」 줄이 정본 */
export function fixedCopy(text) {
  const out = new Map();
  for (const b of storyBlocks(text)) {
    const names = b.id ? (getField(b, '고정') || '').split(/[,·]/).map((x) => x.trim()).filter((x) => x === '제목' || x === '부제') : [];
    if (names.length) out.set(b.id, Object.fromEntries(names.map((n) => [n, getField(b, n) || ''])));
  }
  return out;
}

/** 순수 함수 — { text, changed: { edited, moved, removed }, staleNumbers } */
export function applyStory(text, { edits = [], order = null, removed = [] } = {}) {
  const blocks = storyBlocks(text);
  const byId = new Map(blocks.filter((b) => b.id).map((b) => [b.id, b]));
  const need = (id) => {
    const b = byId.get(id);
    if (!b) throw new Error(`목차에 없는 장입니다: ${id}`);
    return b;
  };
  const changed = { edited: [], moved: [], removed: [] };
  for (const e of edits) {
    const b = need(e.id);
    const fixed = new Set((getField(b, '고정') || '').split(/[,·]/).map((x) => x.replace(/\(.*/, '').trim()).filter(Boolean));
    if (e.title != null) {
      const v = oneLine(e.title);
      if (!v) throw new Error(`${e.id}: 제목이 비었습니다`);
      setField(b, '제목', v, ['섹션', '장 유형']);
      fixed.add('제목');
    }
    if (e.subtitle != null) {
      setField(b, '부제', oneLine(e.subtitle), ['제목']);
      fixed.add('부제');
    }
    setField(b, '고정', [...fixed].join(', '), ['제목', '부제', '근거', '장 유형', '메모']);
    changed.edited.push(e.id);
  }
  for (const id of removed) {
    need(id);
    changed.removed.push(id);
  }
  const gone = new Set(removed);
  const before = blocks.filter((b) => b.id && !gone.has(b.id)).map((b) => b.id);
  let after = before;
  if (order) {
    after = order.map((o) => o.id).filter((id) => !gone.has(id));
    if (after.length !== before.length || new Set(after).size !== after.length || after.some((id) => !before.includes(id))) throw new Error('순서에 든 장이 목차와 다릅니다');
    for (const o of order) {
      if (gone.has(o.id)) continue;
      const b = need(o.id);
      const cur = getField(b, '섹션');
      // 섹션 칸이 있던 장만 — 표지 · 간지처럼 섹션이 없던 장에 새로 적지 않는다
      if (cur && o.section && cur !== o.section) {
        setField(b, '섹션', oneLine(o.section));
        changed.moved.push(o.id);
      }
    }
    const rel = (list, id) => list[list.indexOf(id) - 1] ?? '';
    for (const id of after) if (rel(before, id) !== rel(after, id) && !changed.moved.includes(id)) changed.moved.push(id);
  }
  // 장 자리는 그대로 두고 그 자리에 들어갈 장만 바꾼다
  const queue = after.map((id) => byId.get(id));
  const out = [];
  for (const b of blocks) {
    if (!b.id) out.push(b);
    else if (queue.length) out.push(queue.shift());
  }
  const trimEnd = (ls) => {
    const c = [...ls];
    while (c.length && !c.at(-1).trim()) c.pop();
    return c;
  };
  const body = out.map((b) => (b.id ? [...trimEnd(b.lines), ''] : b.lines).join('\n')).join('\n');
  // 뺀 장만 쓰던 핵심 수치 행 — 지울지는 메인이 판단한다
  const staleNumbers = text.split('\n').filter((l) => {
    if (!/^\|/.test(l)) return false;
    const ids = l.match(/\bs\d{2,3}[a-z]?\b/g) || [];
    return ids.length && ids.every((id) => gone.has(id));
  });
  return { text: body, changed, staleNumbers };
}

/** 의견 파일을 목차에 적용한다. 본 목차와 지금 목차가 다르면 멈춘다 */
export function applyStoryReview(deck, review, file, currentHash) {
  if (review.kind !== 'story') throw new Error('목차 의견 파일이 아닙니다');
  if (review.applied) return { already: true, at: review.applied.at };
  if (review.hash !== currentHash) throw new Error('사용자가 본 뒤에 목차가 바뀌었습니다 — 바뀐 목차로 「목차 확인」을 다시 물으세요');
  const f = path.join(deck, '02_story', 'storyline.md');
  const r = applyStory(fs.readFileSync(f, 'utf8'), review);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, r.text);
  fs.renameSync(tmp, f);
  fs.writeFileSync(file, JSON.stringify({ ...review, applied: { at: new Date().toISOString() } }, null, 1) + '\n');
  return { already: false, ...r };
}
