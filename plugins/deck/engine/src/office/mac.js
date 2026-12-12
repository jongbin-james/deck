// PowerPoint for Mac 세션(office 연동 mac) — PDF 내보내기 + 실제 줄바꿈 조회 + 재저장 사본
// 고르는 일은 office/index.js. 반환 계약은 index.js 머리 주석
//
// PowerPoint는 샌드박스 앱이라 임의 경로에 저장하면 권한 대화상자가 뜨거나 실패한다.
// 그래서 기본은 PowerPoint 컨테이너 폴더에 복사해 처리한 뒤 결과를 꺼내 온다(staging: 'container').
// 시간 초과 시 osascript만 끝낸다. PowerPoint는 절대 강제 종료하지 않는다(사용자 문서 보호).
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./applescript/session.applescript', import.meta.url));
export const CONTAINER = path.join(os.homedir(), 'Library/Containers/com.microsoft.Powerpoint/Data/Documents');

export function runOsascript(args, timeoutMs = 180000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn('osascript', [SCRIPT, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr: stderr.trim(), timedOut, ms: Date.now() - started });
    });
  });
}

const num = (s) => Number(String(s).replace(',', '.'));

/** 마지막으로 잠에서 깬 시각(ms) — `sysctl -n kern.waketime` 「{ sec = 1797029443, usec = … } …」. 못 읽으면 0 */
export function lastWake(read = () => spawnSync('sysctl', ['-n', 'kern.waketime'], { encoding: 'utf8' }).stdout || '') {
  const m = String(read()).match(/sec\s*=\s*(\d+)/);
  return m ? Number(m[1]) * 1000 : 0;
}

/** since(ms) 뒤에 깨어났으면 그 시각, 아니면 0. Node 타이머 · hrtime은 잠든 시간도 세므로 벽시계로는 못 가른다 */
export function wokeSince(since, read) {
  const w = lastWake(read);
  return w > since ? w : 0;
}

/** session.applescript 출력 → { openBefore, slideCount, shapes: [{ slide, name, lines, height, width, top, left }] } */
export function parseSessionOutput(text) {
  const result = { openBefore: null, slideCount: null, shapes: [], cells: [] };
  let cur = null;
  for (const raw of text.split(/\n/)) {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith('META\t')) {
      const [, before, slides] = line.split('\t');
      result.openBefore = num(before);
      result.slideCount = num(slides);
    } else if (line.startsWith('S\t')) {
      const [, slide, name, n, h, w, top, left] = line.split('\t');
      cur = { slide: num(slide), name, lineCount: num(n), height: num(h), width: num(w), top: num(top), left: num(left), lines: [] };
      result.shapes.push(cur);
    } else if (line.startsWith('C\t')) {
      // 표 칸 — row · col은 1부터(머리 행 = 1)
      const [, slide, name, row, col, n, h] = line.split('\t');
      cur = { slide: num(slide), name, row: num(row), col: num(col), lineCount: num(n), height: num(h), lines: [] };
      result.cells.push(cur);
    } else if (line.startsWith('L\t') && cur) {
      cur.lines.push(line.slice(2));
    } else if (cur && cur.lines.length && line !== '') {
      // 줄 내용 안의 \r이 줄바꿈으로 갈라진 경우 — 앞 줄에 붙인다
      cur.lines[cur.lines.length - 1] += '\n' + line;
    }
  }
  return result;
}

// ── PowerPoint 폴더 접근 ──────────────────────────────
// 이 폴더에 처음 쓰는 앱(Claude · 터미널)에는 macOS가 허용 창을 띄우고, 답할 때까지 폴더 만들기가 멈춘다(시간 제한 없음).
// 우리 프로세스에서 바로 만들면 까닭도 말하지 못한 채 함께 멈추므로 따로 띄운 프로세스로 먼저 해 본다.
// 기다리다 먼저 끝낼 때도 그 프로세스는 죽이지 않는다 — 원래 요청이 살아 있어야 허용 창에 답할 수 있다.
const PROBE = 'd="$0"; [ -d "$d" ] || exit 0; t="$d/deck-engine/probe-$$"; mkdir -p "$t" && rmdir "$t"';

/** 명령 하나를 떼어 띄운다 → 끝나면 { ok }, waitMs를 넘기면 { ok: false, waiting: true, pid }(프로세스는 남김) */
export function tryFolder([cmd, ...args], waitMs = 20000) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.unref();
    const timer = waitMs ? setTimeout(() => resolve({ ok: false, waiting: true, pid: child.pid }), waitMs) : null;
    const end = (ok) => (clearTimeout(timer), resolve({ ok, waiting: false }));
    child.on('error', () => end(false));
    child.on('exit', (code) => end(code === 0));
  });
}
/** PowerPoint 폴더에 쓸 수 있는지 — PowerPoint를 한 번도 안 켠 컴퓨터(폴더 없음)에서는 아무것도 만들지 않고 ok. waitMs 0이면 끝날 때까지 */
export const probeFolder = (waitMs) => tryFolder(['/bin/sh', '-c', PROBE, CONTAINER], waitMs);

export const FOLDER_WAITING = 'macOS가 PowerPoint 폴더 접근을 허용할지 묻는 창을 띄워 두고 답을 기다리는 것으로 보입니다. 화면에서 「허용」을 누른 뒤 같은 명령을 다시 실행하세요';
export const FOLDER_DENIED = 'PowerPoint 폴더에 쓸 수 없습니다. 시스템 설정 > 개인정보 보호 및 보안에서 지금 쓰는 앱(Claude 또는 터미널)의 다른 앱 데이터 접근을 허용한 뒤 다시 실행하세요';

/**
 * PowerPoint로 pptx를 열어 PDF를 저장하고, 원하면 줄 조회·재저장 사본을 만든다.
 * opts = { pptx, pdf, roundtrip?, query = true, timeoutMs = 180000, staging = 'container' | 'direct' }
 * 반환: { ok, error?, ms, layout?, staging }
 */
export function available() {
  return process.platform === 'darwin' && fs.existsSync('/Applications/Microsoft PowerPoint.app');
}

export async function powerpointSession(opts) {
  const { pptx, pdf, roundtrip = '', query = true, timeoutMs = 180000, staging = 'container' } = opts;
  // 옮겨 여는 사본은 고유 이름 — PowerPoint가 문서를 이름으로 찾으므로, 사용자가 연 같은 이름의 문서(deck.pptx)와 겹치지 않게
  const tag = crypto.randomBytes(4).toString('hex');
  const base = staging === 'container' ? path.basename(pptx).replace(/(\.pptx)?$/i, `-${tag}.pptx`) : path.basename(pptx);
  let inPath = path.resolve(pptx);
  let pdfOut = path.resolve(pdf);
  let rtOut = roundtrip ? path.resolve(roundtrip) : '';
  let work = null;
  if (staging === 'container') {
    work = path.join(CONTAINER, 'deck-engine', `${Date.now()}-${tag}`);
    const t0 = Date.now();
    const folder = await tryFolder(opts.mkdir || ['/bin/mkdir', '-p', work], opts.folderWaitMs);
    if (!folder.ok) return { ok: false, ms: Date.now() - t0, staging, error: folder.waiting ? FOLDER_WAITING : FOLDER_DENIED };
    inPath = path.join(work, base);
    fs.copyFileSync(path.resolve(pptx), inPath);
    pdfOut = path.join(work, base.replace(/\.pptx$/i, '.pdf'));
    rtOut = roundtrip ? path.join(work, base.replace(/\.pptx$/i, '.roundtrip.pptx')) : '';
  }
  const r = await runOsascript([inPath, pdfOut, rtOut, query ? '1' : '0', base], timeoutMs);
  const res = { ok: false, ms: r.ms, staging };
  if (r.timedOut) {
    // 노트북 덮개를 닫아 잠든 시간도 타이머가 센다 — 세션 도중에 깨어났으면 PowerPoint 탓이 아니다(backlog #91)
    const woke = wokeSince(Date.now() - r.ms, opts.waketime);
    res.error = woke
      ? `작업 중에 컴퓨터가 잠들었다 깨어나(${new Date(woke).toLocaleTimeString('ko-KR')}) PowerPoint 세션이 시간을 넘겼습니다. 다시 실행하면 됩니다(PowerPoint는 강제 종료하지 않았습니다).`
      : `PowerPoint가 ${Math.round(timeoutMs / 1000)}초 안에 끝내지 못했습니다. 복구·권한 대화상자가 떠 있는지 확인하세요(PowerPoint는 강제 종료하지 않았습니다).`;
    if (woke) res.slept = true;
  } else if (r.code !== 0) {
    res.error = `PowerPoint 세션 실패: ${r.stderr || `exit ${r.code}`}`;
  } else {
    res.ok = true;
    res.layout = parseSessionOutput(r.stdout);
  }
  if (work) {
    try {
      if (res.ok) {
        fs.mkdirSync(path.dirname(path.resolve(pdf)), { recursive: true });
        fs.copyFileSync(pdfOut, path.resolve(pdf));
        if (roundtrip) fs.copyFileSync(rtOut, path.resolve(roundtrip));
      }
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }
  return res;
}
