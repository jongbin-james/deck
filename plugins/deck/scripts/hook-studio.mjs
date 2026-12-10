// 작업 화면(deck studio) 훅 — 화면을 연 세션에서만 동작하고, 화면이 없으면 아무것도 하지 않는다(터미널 질문 그대로).
//   ask        PreToolUse · AskUserQuestion — 질문을 화면에 띄우고 답을 기다려 돌려준다
//   permission PermissionRequest — 덱 작업은 자동 허용, 나머지는 화면의 「허용 · 거절」
//   stop       Stop · StopFailure · SessionEnd — 화면에 멈춤을 알린다. 물을 것 없이 멈추면 한 번만 이어 가게 한다
// 판정은 서버(engine/src/studio/server.js)가 한다. 여기서는 전하고 기다리기만 한다. 서버가 응답하지 않으면 손을 뗀다(exit 0).
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeckCommand } from '../engine/src/studio/allow.js';
import { callStudio, readConn } from '../engine/src/studio/conn.js';
import { ROOT, readPayload } from './_deckutil.mjs';

const kind = process.argv[2];
const payload = readPayload();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (o) => process.stdout.write(JSON.stringify(o));

/** 이 프로젝트(또는 상위 폴더)의 작업 화면 접속 정보 */
function findConn() {
  for (let d = ROOT; ; d = path.dirname(d)) {
    let c = null;
    try {
      c = readConn(d);
    } catch {}
    if (c) return c.stopped ? null : c;
    if (path.dirname(d) === d) return null;
  }
}
const conn = payload && findConn();

/** 답이 올 때까지 되풀이해 묻는다. 세션이 끊기거나(부모 프로세스가 바뀜) 취소되면 서버에 알리고 끝낸다 */
async function waitFor(pathname, id) {
  const parent = process.ppid;
  let stop = false;
  const cancel = async () => {
    if (stop) return;
    stop = true;
    await callStudio(conn, '/hook/cancel', { id }, { timeoutMs: 800 });
    process.exit(0);
  };
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, cancel);
  const watch = setInterval(() => process.ppid !== parent && cancel(), 1000);
  let missed = 0;
  let r = null;
  while (!stop) {
    r = await callStudio(conn, pathname, { id }, { timeoutMs: 25000 });
    if (r && r.status !== 'pending') break;
    missed = r ? 0 : missed + 1;
    if (missed > 15) break;
    if (!r) await sleep(1000);
  }
  clearInterval(watch);
  if (stop) return new Promise(() => {}); // cancel이 끝낸다
  return r;
}

async function ask() {
  const id = payload.tool_use_id || crypto.randomUUID();
  const questions = payload.tool_input?.questions;
  if (!Array.isArray(questions) || !questions.length) return;
  const r = await callStudio(conn, '/hook/ask', { id, session_id: payload.session_id, transcript_path: payload.transcript_path, questions });
  if (!r || r.pass) return;
  const say = (o) => out({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...o } });
  if (r.deny) return say({ permissionDecision: 'deny', permissionDecisionReason: r.deny });
  const a = await waitFor('/hook/poll', id);
  if (a?.status !== 'answered') return; // 화면을 못 쓰게 됐다 — 터미널 질문으로
  say({ permissionDecision: 'allow', updatedInput: { ...payload.tool_input, questions, answers: a.answers }, ...(a.context ? { additionalContext: a.context } : {}) });
}

async function permission() {
  const tool = payload.tool_name;
  if (tool === 'AskUserQuestion') return;
  // 화면을 켜는 명령 — 서버가 아직 없어도 허용(/start 다음에 터미널 창이 뜨지 않게)
  const engine = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  if (tool === 'Bash' && isDeckCommand(payload.tool_input?.command || '', { root: engine, decksDir: path.join(ROOT, 'decks'), deck: null, cwd: payload.cwd || ROOT }) === 'studio') {
    return out({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  }
  if (!conn) return;
  const { content, new_string, old_string, edits, new_source, ...input } = payload.tool_input || {};
  const id = crypto.randomUUID();
  const r = await callStudio(conn, '/hook/permission', { id, session_id: payload.session_id, transcript_path: payload.transcript_path, agent_id: payload.agent_id, cwd: payload.cwd, tool, input });
  if (!r || r.pass) return;
  const say = (decision) => out({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
  if (r.allow) return say({ behavior: 'allow' });
  if (r.deny) return say({ behavior: 'deny', message: r.deny });
  const a = await waitFor('/hook/poll-permission', id);
  if (a?.status === 'allow') say({ behavior: 'allow' });
  if (a?.status === 'deny') say({ behavior: 'deny', message: '사용자가 작업 화면에서 거절했습니다. 같은 일을 다시 시도하지 말고 다른 방법으로 하거나, 꼭 필요하면 이유를 AskUserQuestion으로 알리세요.' });
}

async function stop() {
  const { session_id, transcript_path, hook_event_name: event, stop_hook_active, background_tasks, reason, error } = payload;
  const r = await callStudio(conn, '/hook/stop', { session_id, transcript_path, event, stop_hook_active, background_tasks, reason, error }, { timeoutMs: 1200 });
  if (r?.block) out({ decision: 'block', reason: r.block });
}

if (conn || (payload && kind === 'permission')) await { ask, permission, stop }[kind]?.();
