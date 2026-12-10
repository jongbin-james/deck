#!/usr/bin/env node
// SessionStart — 진행 중인 덱·열린 단계·대기·최근 기록을 세션 맥락에 넣는다.
import fs from 'node:fs';
import path from 'node:path';
import { currentDeck, deckDirs, loadProgress, openStage } from './_deckutil.mjs';

const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
};
// --plugin: 배포판(플러그인)에서 부를 때 — 명령 이름이 /deck:… 이고, 덱이 없는 프로젝트에서는 아무 말도 하지 않는다
const PLUGIN = process.argv.includes('--plugin');
const NEW = PLUGIN ? '/deck:make-deck' : '/deck-new <slug>';
const NEXT = PLUGIN ? '/deck:deck-next' : '/deck-next';
const decks = deckDirs();
if (!decks.length) {
  if (!PLUGIN) console.log(`[deck] 진행 중인 덱이 없습니다. 새 덱은 ${NEW}.`);
} else {
  const cur = currentDeck();
  const lines = [`[deck] 진행 상태 — 정본은 \`deck progress\`. 이어서 하려면 ${NEXT}.`];
  for (const d of decks) {
    const data = loadProgress(d);
    if (!data) continue;
    const st = openStage(data);
    const mark = cur && real(cur) === real(d) ? ' (현재)' : '';
    const name = path.basename(d);
    if (!st) {
      lines.push(`- ${name}${mark}: 모든 단계 완료`);
      continue;
    }
    lines.push(`- ${name}${mark}: ${st.id}단계 ${st.name}${st.status === 'recheck' ? ' (다시 확인 필요)' : ''}`);
    const waits = (data.waits || []).filter((w) => !w.received).map((w) => w.what);
    if (waits.length) lines.push(`  대기: ${waits.slice(0, 5).join(' / ')}`);
    for (const log of (data.log || []).slice(-3)) lines.push(`  ${log.at || ''} [${log.stage || ''}] ${log.note || ''}`);
  }
  console.log(lines.join('\n'));
}
