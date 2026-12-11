// deck studio — 작업 화면을 띄우거나(없을 때) 이어받는다(있을 때). 서버는 터미널 세션과 따로 살아 있는 프로세스다:
// Bash 명령이 끝나도, 세션이 죽어도 남아서 만든 파일을 받을 수 있고, 보는 탭도 세션도 없으면 10분, 켜 두기만 하고 쓰지 않으면 4시간 뒤 스스로 끝난다.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { callStudio, connFile, readConn, studioHome, writeConn } from './conn.js';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 24 * 60 * 60 * 1000;

/** 서버 프로세스 본체(--serve). 지난 포트와 쿠키 값을 그대로 쓰면 열려 있던 탭이 새로 고침 없이 다시 붙는다 */
export async function serve(project) {
  const { startStudio } = await import('./server.js');
  const prev = readConn(project);
  const keep = prev && Date.now() - Date.parse(prev.startedAt || 0) < DAY ? { port: prev.port, token: prev.token, hookToken: prev.hookToken } : {};
  const end = () => {
    const c = readConn(project);
    if (c?.pid === process.pid) writeConn(project, { ...c, stopped: true });
    setTimeout(() => process.exit(0), 200);
  };
  // PowerPoint 폴더 허용 창은 사용자가 화면 앞에 있는 지금 띄운다 — 첫 렌더에서 뜨면 자리를 비운 사이 멈춘다
  const { officeBackend } = await import('../office/index.js');
  const { probeFolder } = await import('../office/mac.js');
  const probe = () => (officeBackend() === 'mac' ? probeFolder(0) : Promise.resolve({ ok: true }));
  const { loadTokens } = await import('../tokens.js');
  const { BUNDLED_FONTS, missingFonts, recheckFonts } = await import('../fonts.js');
  const fonts = { folder: BUNDLED_FONTS, missing: () => (recheckFonts(), missingFonts(loadTokens({}).fonts)) };
  const opts = { project, onExit: end, probe, fonts, ...(process.env.DECK_STUDIO_NO_OPEN ? { open: null } : {}) };
  let s;
  try {
    s = await startStudio({ ...opts, ...keep });
  } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e;
    s = await startStudio(opts);
  }
  writeConn(project, { project, port: s.port, token: s.token, hookToken: s.hookToken, pid: process.pid, stamp: s.stamp, startedAt: new Date().toISOString() });
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => (s.close(), end()));
  return s;
}

/** 실행 중인 서버에 묻는다 — 꺼졌거나 다른 프로그램이 그 자리를 쓰면 null */
export async function ping(project) {
  const conn = readConn(project);
  if (!conn || conn.stopped) return null;
  const r = await callStudio(conn, '/hook/ping', {});
  return r?.ok && r.project === fs.realpathSync(project) ? { ...r, conn } : null;
}

/** 띄우기 · 이어받기. 반환: { ok, url, reused } | { ok: false, reason } */
export async function launch(project, { open = true, env = process.env, defaults = {} } = {}) {
  if (env.DECK_STUDIO_NO_OPEN) open = false; // 시험용 — 브라우저를 열지 않는다
  if ((env.SSH_CONNECTION || env.SSH_TTY) && open) return { ok: false, reason: 'ssh' };
  const { buildStamp, STUDIO_HTML } = await import('./server.js');
  if (!fs.existsSync(STUDIO_HTML)) return { ok: false, reason: `화면 파일이 없습니다: ${STUDIO_HTML}` };
  let live = await ping(project);
  const reused = !!live && live.stamp === buildStamp();
  if (live && !reused) {
    await callStudio(live.conn, '/hook/shutdown', {});
    for (let i = 0; i < 30 && (await ping(project)); i++) await sleep(100);
    live = null;
  }
  if (!live) {
    fs.mkdirSync(studioHome(), { recursive: true, mode: 0o700 });
    const logFile = `${connFile(project).slice(0, -5)}.log`;
    const log = fs.openSync(logFile, 'w', 0o600);
    const child = spawn(process.execPath, [CLI, 'studio', '--serve'], { cwd: project, detached: true, stdio: ['ignore', log, log], env: { ...env, DECK_PROJECT: project, ...(open ? {} : { DECK_STUDIO_NO_OPEN: '1' }) }, windowsHide: true });
    child.unref();
    fs.closeSync(log);
    for (let i = 0; i < 80 && !live; i++) {
      await sleep(100);
      const c = readConn(project);
      if (c?.pid === child.pid) live = await ping(project);
      if (child.exitCode != null) break;
    }
    if (!live) return { ok: false, reason: fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(0, 3).join(' ') || '서버가 8초 안에 켜지지 않았습니다' };
  }
  const r = await callStudio(live.conn, '/hook/attach', { session: env.CLAUDE_CODE_SESSION_ID || null, claudePid: env.CLAUDE_PID || null, defaults });
  if (!r?.ok) return { ok: false, reason: '서버가 응답하지 않습니다' };
  if (open) {
    const { openBrowser } = await import('../intake.js');
    openBrowser(r.url);
  }
  return { ok: true, url: r.link, reused };
}

export async function stop(project) {
  const live = await ping(project);
  if (live) await callStudio(live.conn, '/hook/shutdown', {});
  return !!live;
}
