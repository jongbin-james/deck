// 창(Claude Code 세션)별 덱 — decks/.sessions/<세션 id>.json { slug, pid, at }.
// 창 하나에 덱 하나. 세션마다 파일이 따로라 잠그지 않는다. decks/.current는 「마지막에 연 덱」으로 남는다(세션 id가 없는 터미널용).
// 훅(scripts/)도 import한다 — Node 표준 모듈만 쓴다.
import fs from 'node:fs';
import path from 'node:path';

/** 이 프로세스가 도는 Claude 세션 — 훅은 입력의 session_id, 명령은 환경 변수 */
export const sessionId = (env = process.env) => String(env.DECK_SESSION_ID || env.CLAUDE_CODE_SESSION_ID || '');
export const claudePid = (env = process.env) => Number(env.CLAUDE_PID) || null;
const SAFE = /^[A-Za-z0-9._-]{1,128}$/;
const folder = (decksDir) => path.join(decksDir, '.sessions');

export function alivePid(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

const isDeck = (decksDir, slug) => !!slug && !/[/\\]/.test(slug) && !slug.startsWith('.') && fs.existsSync(path.join(decksDir, slug, 'progress.json'));

/** 이 세션이 고른 덱 — 없거나 덱 폴더가 사라졌으면 null */
export function readBinding(decksDir, sid) {
  if (!SAFE.test(String(sid || ''))) return null;
  try {
    const b = JSON.parse(fs.readFileSync(path.join(folder(decksDir), `${sid}.json`), 'utf8'));
    return isDeck(decksDir, b.slug) ? { sid, slug: b.slug, pid: Number(b.pid) || null, at: b.at } : null;
  } catch {
    return null;
  }
}

/** 이 세션의 덱을 정한다. 세션 id가 없으면 아무것도 하지 않는다 */
export function bindSession(decksDir, sid, slug, pid = null) {
  if (!SAFE.test(String(sid || '')) || !isDeck(decksDir, slug)) return false;
  fs.mkdirSync(folder(decksDir), { recursive: true });
  const f = path.join(folder(decksDir), `${sid}.json`);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ slug, pid: Number(pid) || null, at: new Date().toISOString() }) + '\n');
  fs.renameSync(tmp, f);
  return true;
}

export function bindings(decksDir) {
  let names = [];
  try {
    names = fs.readdirSync(folder(decksDir)).filter((n) => n.endsWith('.json'));
  } catch {}
  return names.map((n) => readBinding(decksDir, n.slice(0, -5))).filter(Boolean);
}

/**
 * 이 덱을 지금 만들고 있는 다른 세션 — 살아 있는 Claude 프로세스(pid)가 쥔 묶음만 센다.
 * pid가 없는 묶음은 주인으로 보지 않는다(창을 닫고 새로 열었을 때 자기 덱이 막히지 않게).
 */
export function holderOf(decksDir, slug, { except = [] } = {}) {
  const skip = new Set([except].flat().filter(Boolean));
  return bindings(decksDir).find((b) => b.slug === slug && !skip.has(b.sid) && alivePid(b.pid)) || null;
}

/** 오래된 묶음 정리 — Claude가 끝났고 7일이 지난 것 */
export function pruneBindings(decksDir, { days = 7 } = {}) {
  const old = Date.now() - days * 86400000;
  for (const b of bindings(decksDir)) {
    if (!alivePid(b.pid) && Date.parse(b.at || 0) < old) fs.rmSync(path.join(folder(decksDir), `${b.sid}.json`), { force: true });
  }
}
