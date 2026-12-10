// 작업 화면 접속 정보 — ~/.deck-studio/<프로젝트 해시>.json(폴더 700 · 파일 600). 토큰이 사용자 저장소에 커밋되지 않게 홈에 둔다.
// 훅(scripts/hook-studio.mjs)도 이 파일을 읽는다 — 칸 이름을 바꾸면 같이 바꾼다: port · hookToken · session.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const studioHome = () => process.env.DECK_STUDIO_HOME || path.join(os.homedir(), '.deck-studio');
export const connFile = (project) => path.join(studioHome(), `${crypto.createHash('sha256').update(fs.realpathSync(project)).digest('hex').slice(0, 12)}.json`);

export function readConn(project) {
  try {
    return JSON.parse(fs.readFileSync(connFile(project), 'utf8'));
  } catch {
    return null;
  }
}
export function writeConn(project, data) {
  fs.mkdirSync(studioHome(), { recursive: true, mode: 0o700 });
  const f = connFile(project);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, f);
  return f;
}

/** 서버에 훅 자격으로 묻는다 — 꺼져 있으면 null */
export async function callStudio(conn, pathname, body, { timeoutMs = 3000 } = {}) {
  if (!conn?.port) return null;
  try {
    const r = await fetch(`http://127.0.0.1:${conn.port}${pathname}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-deck-hook': conn.hookToken, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
