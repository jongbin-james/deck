// 착수 규칙 — 작업 화면(studio-ui, 브라우저)과 엔진(intake.js · cli)이 같이 쓰는 순수 함수. import 없음(화면 번들에 들어간다).
// 표 값의 정본은 templates/intake.schema.json(recommend · notes). 여기는 읽는 법만 둔다.

/** 제목 · 개요 낱말로 덱 유형 짐작 — 가장 많이 맞은 유형, 없으면 '' */
export function guessType(rec, text = '') {
  const t = String(text);
  let best = '';
  let hits = 0;
  for (const [type, words] of Object.entries(rec?.type_words || {})) {
    const n = words.filter((w) => t.includes(w)).length;
    if (n > hits) [best, hits] = [type, n];
  }
  return best;
}

/** 용도 권장: 유형 표 → 사이즈 표 → fallback. 발표형이 아니고 본문이 dense_from장 이상이면 조밀 읽기형 */
export function recommendMode(rec, { type = '', length = 0, size = '' } = {}) {
  if (!rec) return null;
  let mode = rec.type?.[type] || rec.size?.[size] || rec.fallback || null;
  if (mode && mode !== 'present' && rec.dense_from && Number(length) >= rec.dense_from) mode = 'dense';
  return mode;
}

/** 화면 용도(present · read · dense) → 브리프 칸(mode · density) */
export const briefMode = (v) => (v === 'dense' ? { mode: 'read', density: 'dense' } : { mode: v, density: 'standard' });

/** 브리프 칸 → 화면 용도 */
export const screenMode = (b = {}) => (b.mode === 'read' && b.density === 'dense' ? 'dense' : b.mode || '');

/** 고른 값 조합에 맞는 안내(notes) — when의 칸이 모두 같으면 */
export function intakeNotes(schema, values) {
  return (schema?.notes || []).filter((n) => Object.entries(n.when || {}).every(([k, v]) => String(values?.[k] ?? '') === String(v))).map((n) => n.text);
}

/** 지금 고른 값에서 이 칸을 보일지(only_if — 숫자 칸의 min · max). 안 보이는 칸은 기본값으로 돌아간다 */
export function isOffered(field, values) {
  return Object.entries(field?.only_if || {}).every(([k, r]) => Number(values?.[k]) >= (r.min ?? -Infinity) && Number(values?.[k]) <= (r.max ?? Infinity));
}
