#!/usr/bin/env node
// SessionStart — 진행 중인 덱·열린 단계·대기·최근 기록을 세션 맥락에 넣는다.
// 창 하나에 덱 하나: /clear로 세션 id가 바뀌면 같은 Claude 창(pid)이 쥐던 덱을 새 세션으로 이어받고, 다른 창이 만들고 있는 덱은 표시한다.
import fs from 'node:fs';
import path from 'node:path';
import { DECKS, currentDeck, deckDirs, loadProgress, openStage, readPayload } from './_deckutil.mjs';
import { bindSession, bindings, claudePid, holderOf, pruneBindings, readBinding } from '../engine/src/sessions.js';

const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
};
// --plugin: 배포판(플러그인)에서 부를 때 — 명령 이름이 /deck:… 이고, 덱이 없는 프로젝트에서는 아무 말도 하지 않는다
const PLUGIN = process.argv.includes('--plugin');
const START = PLUGIN ? '/deck:start' : '/start';
const decks = deckDirs();
if (!decks.length) {
  if (!PLUGIN) console.log(`[deck] 진행 중인 덱이 없습니다. 새 덱은 ${START}.`);
} else {
  const sid = String(readPayload()?.session_id || process.env.CLAUDE_CODE_SESSION_ID || '');
  const pid = claudePid();
  try {
    if (sid && pid && !readBinding(DECKS, sid)) {
      const prev = bindings(DECKS).filter((b) => b.pid === pid).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
      if (prev) bindSession(DECKS, sid, prev.slug, pid);
    }
    pruneBindings(DECKS);
  } catch {}
  const mine = readBinding(DECKS, sid);
  const cur = currentDeck(sid);
  const lines = [`[deck] 진행 상태 — 정본은 \`deck progress\`. 이어서 하려면 ${START}.`];
  for (const d of decks) {
    const data = loadProgress(d);
    if (!data) continue;
    const st = openStage(data);
    const name = path.basename(d);
    const other = holderOf(DECKS, name, { except: [sid] });
    const mark = cur && real(cur) === real(d) ? (mine ? ' (이 창의 덱)' : ' (현재)') : other && other.pid !== pid ? ' (다른 창에서 작업 중)' : '';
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
