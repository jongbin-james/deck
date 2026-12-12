// 판 정리 — 쌓인 중간 판의 큰 파생 파일을 지운다(판 하나가 수십 MB — 장 그림 · PDF · PowerPoint 왕복 사본).
// 남기는 판: 마지막 둘(작업 화면이 지금 판과 앞 판 그림을 견준다) · final/VERSION이 가리키는 판 · 시안 승인 때의 판.
// 남기는 파일: 모든 판의 deck.pptx · layout.json · issues · session · text · critique · auto-report — 기록과 다시 만들 재료.
// 지우는 것: 그 밖 판의 05_qa/vN/{png, preview, sheet.png} · 04_out/vN/{deck.pdf, deck.roundtrip.pptx}. 다시 필요하면 그 판의 pptx로 다시 만든다.
import fs from 'node:fs';
import path from 'node:path';
import { snapshots } from './progress.js';

const OUT_FILES = ['deck.pdf', 'deck.roundtrip.pptx'];
const QA_ITEMS = ['png', 'preview', 'sheet.png'];

function sizeOf(p) {
  const st = fs.statSync(p);
  if (!st.isDirectory()) return st.size;
  return fs.readdirSync(p).reduce((n, f) => n + sizeOf(path.join(p, f)), 0);
}
const versionIn = (rel) => /(?:^|[/\\])(v\d+)(?:[/\\]|$)/.exec(String(rel || ''))?.[1];

/** 남길 판과 그 까닭 */
export function keptVersions(deck) {
  const vs = snapshots(deck);
  const keep = new Map();
  const add = (v, why) => v && vs.includes(v) && keep.set(v, [...(keep.get(v) || []), why]);
  for (const v of vs.slice(-2)) add(v, '마지막 판');
  try {
    add(fs.readFileSync(path.join(deck, 'final', 'VERSION'), 'utf8').split('\n')[0].trim(), '최종본');
  } catch {}
  try {
    const data = JSON.parse(fs.readFileSync(path.join(deck, 'progress.json'), 'utf8'));
    for (const s of data.stages || []) for (const f of s.approval?.files || []) add(versionIn(f), `${s.approval.gate} 승인`);
  } catch {}
  return keep;
}

/** 지울 것 목록(지우지 않음) */
export function prunePlan(deck) {
  const vs = snapshots(deck);
  const keep = keptVersions(deck);
  const items = [];
  for (const v of vs.filter((x) => !keep.has(x))) {
    const cands = [...OUT_FILES.map((f) => path.join(deck, '04_out', v, f)), ...QA_ITEMS.map((f) => path.join(deck, '05_qa', v, f))];
    for (const p of cands) if (fs.existsSync(p)) items.push({ version: v, path: p, bytes: sizeOf(p) });
  }
  return { versions: vs, keep, items, bytes: items.reduce((n, x) => n + x.bytes, 0) };
}

/** 목록대로 지운다 — 덱 폴더 밖이나 남길 파일은 건드리지 않는다 */
export function prune(deck) {
  const plan = prunePlan(deck);
  const root = path.resolve(deck) + path.sep;
  for (const it of plan.items) {
    if (!path.resolve(it.path).startsWith(root)) throw new Error(`덱 폴더 밖 경로: ${it.path}`);
    fs.rmSync(it.path, { recursive: true, force: true });
  }
  return plan;
}

export const mb = (n) => `${(n / 1048576).toFixed(n >= 104857600 ? 0 : 1)}MB`;
