// 작업 화면(deck studio) 훅 — 화면을 연 창(세션)에서만 동작하고, 화면이 없으면 아무것도 하지 않는다(터미널 그대로).
//   ask        PreToolUse · AskUserQuestion — 질문을 화면에 띄우고 답을 기다려 돌려준다. 기다리는 사이 대화가 오면 질문을 끊고 대화를 전한다
//   permission PermissionRequest — 덱 작업은 자동 허용, 나머지는 화면의 「허용 · 거절」
//   stop       Stop · StopFailure · SessionEnd — 화면에 멈춤과 턴의 마지막 말을 알린다. 대화가 와 있으면 멈추지 않고 전한다
//   pull       PostToolBatch · UserPromptSubmit — 하던 일 사이에 대화를 전한다(작업자 안에서는 하지 않는다). 확인을 기다리는 동안 Claude 창에 친 말이면 그 확인을 접어 말이 먼저 닿게 한다
//   wait       Stop(asyncRewake) — 쉬는 동안 대화를 기다렸다가 오면 깨운다(stderr + exit 2)
//   hands      PreToolUse · 브라우저 도구 — 작업 화면 주소를 열려 하면 막고, 누르는 동안은 서버가 화면의 답을 받지 않게 한다
//   interrupt  Interrupt(Esc) — 화면에 「터미널에서 멈춤」을 알린다
// 판정은 서버(engine/src/studio/server.js)가 한다. 여기서는 전하고 기다리기만 한다. 서버가 응답하지 않으면 손을 뗀다(exit 0).
// 받은 대화는 /hook/ack로 받았다고 알린 뒤에 Claude에게 넘긴다 — 알리지 못하면 서버가 다른 길로 다시 보낸다(번호로 중복을 거른다).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aimsAtStudio, isDeckCommand, pressesPage } from '../engine/src/studio/allow.js';
import { callStudio, inboxFile, readConn } from '../engine/src/studio/conn.js';
import { ROOT, readPayload } from './_deckutil.mjs';

const kind = process.argv[2];
const payload = readPayload();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (o) => process.stdout.write(JSON.stringify(o));
const claude_pid = process.env.CLAUDE_PID || null;

/** 이 프로젝트(또는 상위 폴더)의 작업 화면 접속 정보 */
function findConn() {
  for (let d = ROOT; ; d = path.dirname(d)) {
    let c = null;
    try {
      c = readConn(d);
    } catch {}
    if (c) return c.stopped ? null : { ...c, project: c.project || d };
    if (path.dirname(d) === d) return null;
  }
}
const conn = payload && findConn();
const ack = (ids) => (ids?.length ? callStudio(conn, '/hook/ack', { ids }, { timeoutMs: 1500 }) : null);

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
  const r = await callStudio(conn, '/hook/ask', { id, session_id: payload.session_id, claude_pid, transcript_path: payload.transcript_path, questions });
  if (!r || r.pass) return;
  const say = (o) => out({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...o } });
  if (r.deny) return say({ permissionDecision: 'deny', permissionDecisionReason: r.deny });
  const a = await waitFor('/hook/poll', id);
  // 기다리는 사이 대화창(또는 Claude 창)에 말이 왔다 — 질문을 접고 그 말을 먼저 전한다(Claude가 처리한 뒤 다시 묻는다)
  if (a?.status === 'chat') {
    await ack(a.ids);
    return say({ permissionDecision: 'deny', permissionDecisionReason: a.reason });
  }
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
  const r = await callStudio(conn, '/hook/permission', { id, session_id: payload.session_id, claude_pid, transcript_path: payload.transcript_path, agent_id: payload.agent_id, cwd: payload.cwd, tool, input });
  if (!r || r.pass) return;
  const say = (decision) => out({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
  if (r.allow) return say({ behavior: 'allow' });
  if (r.deny) return say({ behavior: 'deny', message: r.deny });
  const a = await waitFor('/hook/poll-permission', id);
  if (a?.status === 'allow') say({ behavior: 'allow' });
  if (a?.status === 'deny') say({ behavior: 'deny', message: '사용자가 작업 화면에서 거절했습니다. 같은 일을 다시 시도하지 말고 다른 방법으로 하거나, 꼭 필요하면 이유를 AskUserQuestion으로 알리세요.' });
}

async function stop() {
  const { session_id, transcript_path, hook_event_name: event, stop_hook_active, background_tasks, reason, error, last_assistant_message } = payload;
  const r = await callStudio(conn, '/hook/stop', { session_id, claude_pid, transcript_path, event, stop_hook_active, background_tasks, reason, error, last_assistant_message }, { timeoutMs: 1500 });
  if (!r?.block) return;
  await ack(r.ids);
  out({ decision: 'block', reason: r.block });
}

/** 하던 일 사이 — 대화 표시 파일에 이 세션이 없으면 서버를 부르지 않는다(작업 묶음마다 뜨므로) */
async function pull() {
  const event = payload.hook_event_name;
  let flag = {};
  try {
    flag = JSON.parse(fs.readFileSync(inboxFile(conn.project), 'utf8'));
  } catch {}
  const me = [payload.session_id, claude_pid && `pid:${claude_pid}`].filter(Boolean);
  const hit = (xs) => Array.isArray(xs) && xs.some((x) => me.includes(x));
  if (hit(flag.hands)) await callStudio(conn, '/hook/hands', { session_id: payload.session_id, off: true }, { timeoutMs: 800 });
  if (payload.agent_id) return; // 작업자(서브에이전트) 안 — 본 대화에만 전한다
  if (event !== 'UserPromptSubmit' && !hit(flag.pull) && !hit(flag.need)) return;
  const r = await callStudio(conn, '/hook/pull', { session_id: payload.session_id, claude_pid, transcript_path: payload.transcript_path, agent_id: payload.agent_id, event, ...(event === 'UserPromptSubmit' ? { prompt: payload.prompt } : {}) }, { timeoutMs: 1500 });
  if (!r?.context) return;
  await ack(r.ids);
  out({ hookSpecificOutput: { hookEventName: event, additionalContext: r.context } });
}

/** 쉬는 동안 기다리기 — 대화가 오면 그 말을 stderr로 내고 exit 2(Claude가 깨어나 받는다). 새 대기자가 서거나 창이 끝나면 조용히 끝낸다 */
async function wait() {
  // 작업자 안 · 사람이 지켜보지 않는 실행(-p 등)에서는 기다리지 않는다 — 기다리는 동안 프로세스가 끝나지 않는다
  if (payload.agent_id || process.env.CLAUDE_CODE_SESSION_ATTENDED === '0' || /^sdk/.test(process.env.CLAUDE_CODE_ENTRYPOINT || '')) return;
  const parent = process.ppid;
  const watch = setInterval(() => process.ppid !== parent && process.exit(0), 1000);
  const body = { session_id: payload.session_id, claude_pid, transcript_path: payload.transcript_path, token: crypto.randomUUID() };
  let first = true;
  let missed = 0;
  for (;;) {
    const r = await callStudio(conn, '/hook/wait', { ...body, first }, { timeoutMs: 25000 });
    if (!r) {
      if (first || ++missed > 15) break; // 처음부터 안 받으면 화면이 없거나 예전 서버다
      await sleep(2000);
      continue;
    }
    first = false;
    missed = 0;
    if (r.status === 'wake') {
      await ack(r.ids);
      process.stderr.write(r.text);
      process.exitCode = 2;
      break;
    }
    if (r.status !== 'pending') break; // superseded · gone
  }
  clearInterval(watch);
}

/** 브라우저 도구 — 작업 화면은 사용자가 답하는 자리다 */
async function hands() {
  const { tool_name: tool, tool_input: input } = payload;
  if (aimsAtStudio(tool, input, conn.port)) {
    return out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: '작업 화면은 사용자가 답하는 자리라 브라우저 도구로 열거나 누르지 않습니다. 물을 것은 AskUserQuestion으로, 화면에 무엇이 보이는지는 사용자에게 물으세요.' } });
  }
  if (pressesPage(tool, input)) await callStudio(conn, '/hook/hands', { session_id: payload.session_id }, { timeoutMs: 1500 });
}

async function interrupt() {
  await callStudio(conn, '/hook/interrupt', { session_id: payload.session_id, claude_pid }, { timeoutMs: 1200 });
}

if (conn || (payload && kind === 'permission')) await { ask, permission, stop, pull, wait, hands, interrupt }[kind]?.();
