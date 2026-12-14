// 글자 폭 측정과 한글 줄바꿈(어절 단위 = keep-all)
//
// PowerPoint와 같은 규칙을 흉내 낸다.
// - 줄은 공백에서만 끊는다(eaLnBrk="0"). 한 어절이 상자보다 길 때만 글자 단위로 자른다.
// - 줄 끝 공백은 폭에 넣지 않는다.
// - 커닝은 재지 않는다 — 기본 스타일은 kern="1200"이지만 실측에서 커닝 넣은 측정이 실제보다 좁았다(아래 textWidth). 넓은 쪽으로 재야 글이 붙지 않는다.
// - 합자·문맥 대체는 끈다(PowerPoint는 적용하지 않음 [가정 — 스파이크 S5로 확인]).
// 최종 판정은 PowerPoint 세션의 실제 줄 조회가 한다. 여기 값은 빠른 반복용 예측이다.
import { loadFont } from './fonts.js';

const NO_LINE_START = new Set([...')]}」』〉》】〕”’,.:;!?%·…、。']);
// 앞말에 기대는 꾸밈말: 줄 머리에 오면 의미 덩어리가 갈라진다(「자율 경영을 / 위한」)
const DEPENDENT = /^(위한|위해|대한|대해|통한|통해|따른|따라|관한|같은|의한|향한|있는|없는|및|등|중|간|뿐)/;
// 조사·어미로 흔히 끝나는 글자. 첫 줄 끝 어절이 이 글자로 끝나지 않는 한글이면 맨 명사로 보고
// 복합 명사(「자율 경영」「2027년 27%」)가 갈라지지 않게 감점한다.
const ENDING = new Set([...'의을를은는이가에서로와과도만고며면게지한된할인적던운른든난까요다죠니해여어아데']);
const HANGUL = /[가-힣]/;
const widthFactor = 1.0; // 폭 보정값(실측 결과 1.0 — library/tech-notes.md)
// 출처 위첨자 자리 표시(사용자 영역 글자 — 원문에 나오지 않음). 줄 예측에 위첨자 폭을 넣으려고 layoutText가 끼워 넣고,
// textWidth가 opts.sup = [첫 번호 폭(앞 글과의 간격 포함), 이어 붙는 번호 폭(쉼표 포함)]으로 잰다. 돌려주는 줄에서는 지운다
export const SUP_FIRST = '\uE000';
export const SUP_NEXT = '\uE001';
export const SUP_MARKS = /[\uE000\uE001]/g;

/** 텍스트 한 줄의 폭(pt). tracking은 em 단위(−0.01 = −1%). */
export function textWidth(text, { ps, size, tracking = 0, sup = null }) {
  if (!text) return 0;
  let extra = 0;
  if (sup && (text.includes(SUP_FIRST) || text.includes(SUP_NEXT))) {
    for (const ch of text) extra += ch === SUP_FIRST ? sup[0] : ch === SUP_NEXT ? sup[1] : 0;
    text = text.replace(SUP_MARKS, '');
    if (!text) return extra;
  }
  const [em, chars] = advance(ps, text);
  return (em * size + tracking * size * chars) * widthFactor + extra;
}

// 같은 글을 같은 서체로 다시 재는 일이 많다(균형 줄바꿈 · 작업 화면의 미리 보기는 덱 전체를 거듭 짓는다) — 크기와 무관한 값(em 폭 · 글자 수)만 기억한다
const ADVANCES = new Map();
const ADVANCES_MAX = 60000;
function advance(ps, text) {
  const key = `${ps}\u0000${text}`;
  let hit = ADVANCES.get(key);
  if (!hit) {
    const font = loadFont(ps);
    // 커닝은 재지 않는다(DS-35 · tech-notes). 자간이 있으면 pptxgenjs가 kern="0"을 써서 커닝이 없고, 자간이 없을 때(기본 kern="1200")도
    // 실측 24pt 「n,nnn.n」 꼴 숫자가 84.1pt — 커닝 넣은 측정 82.3(좁음) · 뺀 측정 85.1. 좁게 재면 큰 숫자와 단위가 붙으므로 넓은 쪽으로 잰다
    const run = font.layout(text, { liga: false, calt: false, kern: false });
    let adv = 0;
    for (const p of run.positions) adv += p.xAdvance;
    hit = [adv / font.unitsPerEm, [...text].length];
    if (ADVANCES.size >= ADVANCES_MAX) ADVANCES.clear();
    ADVANCES.set(key, hit);
  }
  return hit;
}

function splitLongWord(word, opts) {
  // 상자보다 긴 어절: 글자 단위로 나눈다(PowerPoint도 이때는 자른다).
  const pieces = [];
  let cur = '';
  for (const ch of word) {
    if (cur && textWidth(cur + ch, opts) > opts.maxWidth) {
      pieces.push(cur);
      cur = ch;
    } else {
      cur += ch;
    }
  }
  if (cur) pieces.push(cur);
  return pieces;
}

/**
 * 어절 단위 탐욕 줄바꿈. '\n'은 강제 줄바꿈(새 단락).
 * opts = { ps, size, tracking, maxWidth }
 * 반환: 줄 문자열 배열
 */
export function breakLines(text, opts) {
  const lines = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/ +/).filter((w) => w.length > 0);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let cur = '';
    for (const w of words) {
      const cand = cur ? `${cur} ${w}` : w;
      const fits = textWidth(cand, opts) <= opts.maxWidth;
      const startsBad = NO_LINE_START.has([...w][0]);
      if (!cur) {
        if (textWidth(w, opts) > opts.maxWidth) {
          const pieces = splitLongWord(w, opts);
          lines.push(...pieces.slice(0, -1));
          cur = pieces[pieces.length - 1];
        } else {
          cur = w;
        }
      } else if (fits || startsBad) {
        cur = cand;
      } else {
        lines.push(cur);
        if (textWidth(w, opts) > opts.maxWidth) {
          const pieces = splitLongWord(w, opts);
          lines.push(...pieces.slice(0, -1));
          cur = pieces[pieces.length - 1];
        } else {
          cur = w;
        }
      }
    }
    lines.push(cur);
  }
  return lines;
}

/**
 * 제목용 균형 줄바꿈. 한 줄에 들어가면 한 줄, 아니면 두 줄을 비슷한 폭으로 나눈다.
 * 둘째 줄에 어절 하나만 남는 경우(외톨이)는 피한다. 첫 줄이 조금 긴 쪽을 선호한다.
 * maxLines보다 많이 필요하면 탐욕 결과를 그대로 돌려준다(호출 쪽에서 넘침 처리).
 */
export function balanceLines(text, opts, maxLines = 2) {
  const greedy = breakLines(text, opts);
  if (greedy.length <= 1 || greedy.length > maxLines || maxLines < 2 || String(text).includes('\n')) {
    return greedy;
  }
  const words = String(text).split(/ +/).filter(Boolean);
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const wa = textWidth(a, opts);
    const wb = textWidth(b, opts);
    if (wa > opts.maxWidth || wb > opts.maxWidth) continue;
    const next = words[i].replace(SUP_MARKS, '');
    if (NO_LINE_START.has([...next][0])) continue;
    const orphan = words.length - i === 1 ? opts.maxWidth * 0.5 : 0;
    const dependent = DEPENDENT.test(next) ? opts.maxWidth * 0.3 : 0;
    const lastCh = [...words[i - 1].replace(SUP_MARKS, '')].pop();
    const bare = HANGUL.test(lastCh) && !ENDING.has(lastCh) ? opts.maxWidth * 0.25 : 0;
    const longerSecond = wb > wa ? (wb - wa) * 0.25 : 0;
    const score = Math.abs(wa - wb) + orphan + longerSecond + dependent + bare;
    if (!best || score < best.score) best = { score, lines: [a, b] };
  }
  return best ? best.lines : greedy;
}

/**
 * 상자 안에 들어가는지 판단한다.
 * opts = { ps, size, tracking, maxWidth, lineHeight(pt), maxLines?, balance? }
 * 반환: { lines, height, overflow }
 */
export function fitText(text, opts) {
  const lines = opts.balance ? balanceLines(text, opts, opts.maxLines ?? 2) : breakLines(text, opts);
  const height = lines.length * opts.lineHeight;
  const overLines = opts.maxLines != null && lines.length > opts.maxLines;
  const overHeight = opts.maxHeight != null && height > opts.maxHeight + 0.5;
  return { lines, height, overflow: overLines || overHeight };
}

const isHangul = (c) => !!c && /[가-힣]/u.test(c);

/**
 * 실제 줄(PowerPoint 조회 결과)을 원문에 맞춰 보고, 한글 어절 중간에서 끊긴 곳을 찾는다.
 * 줄 내용 끝의 \r(단락)·\u000b(소프트 줄바꿈)는 원문의 '\n'에 대응한다.
 * 반환: [{ line, before, after }]
 */
export function midWordBreaks(original, lines) {
  const src = String(original).replace(/\r\n?/g, '\n');
  const found = [];
  let pos = 0;
  for (let i = 0; i < lines.length - 1; i++) {
    const content = String(lines[i]).replace(/[\r\u000b\n]/g, '');
    // 글자를 원문과 맞춰 가며 위치를 옮긴다. 각주 위첨자 번호(「1」「1,2」)는 렌더 때 붙어 원문에 없으므로
    // 원문과 다른 숫자 · 쉼표 · 하이픈(챕터 번호 「3-4」, U+2011)은 건너뛴다(글자 수로만 세면 번호 수만큼 밀려 어절 잘림을 잘못 잡는다)
    // 줄 끝 공백이 잘린 줄(예측 줄)도 있으므로 원문 쪽 공백은 먼저 건너뛰고 맞춘다
    for (let k = 0; k < content.length; k++) {
      const ch = content[k];
      if (ch !== ' ') while (src[pos] === ' ') pos += 1;
      if (src[pos] === ch) pos += 1;
      else if (!/[0-9,\-\u2011 ]/.test(ch)) pos += 1; // 원문 공백을 이미 건너뛴 뒤의 줄 쪽 공백(위첨자 번호 뒤 띄어쓰기)은 그냥 넘긴다
    }
    if (src[pos] === '\n') {
      pos += 1; // 명시적 줄바꿈 — 정상
      continue;
    }
    const before = src[pos - 1];
    const after = src[pos];
    // 어절 안 끊김 — 한글 사이뿐 아니라 한글 어절 안의 기호 · 숫자 옆(「화~ / 금」 「1,357 / 박스」, backlog #47). 영문 · URL끼리는 보지 않는다
    if (before != null && after != null && !/\s/.test(before) && !/\s/.test(after) && (isHangul(before) || isHangul(after))) {
      found.push({ line: i, before, after });
    }
  }
  return found;
}
