// PowerPoint for Mac 세션(office 연동 mac) — PDF 내보내기 + 실제 줄바꿈 조회 + 재저장 사본
// 고르는 일은 office/index.js. 반환 계약은 index.js 머리 주석
//
// PowerPoint는 샌드박스 앱이라 임의 경로에 저장하면 권한 대화상자가 뜨거나 실패한다.
// 그래서 기본은 PowerPoint 컨테이너 폴더에 복사해 처리한 뒤 결과를 꺼내 온다(staging: 'container').
// 시간 초과 시 osascript만 끝낸다. PowerPoint는 절대 강제 종료하지 않는다(사용자 문서 보호).
import { spawn } from 'node:child_process';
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

/** session.applescript 출력 → { openBefore, slideCount, shapes: [{ slide, name, lines, height, width, top, left }] } */
export function parseSessionOutput(text) {
  const result = { openBefore: null, slideCount: null, shapes: [] };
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
    } else if (line.startsWith('L\t') && cur) {
      cur.lines.push(line.slice(2));
    } else if (cur && cur.lines.length && line !== '') {
      // 줄 내용 안의 \r이 줄바꿈으로 갈라진 경우 — 앞 줄에 붙인다
      cur.lines[cur.lines.length - 1] += '\n' + line;
    }
  }
  return result;
}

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
  const base = path.basename(pptx);
  let inPath = path.resolve(pptx);
  let pdfOut = path.resolve(pdf);
  let rtOut = roundtrip ? path.resolve(roundtrip) : '';
  let work = null;
  if (staging === 'container') {
    work = path.join(CONTAINER, 'deck-engine', `${Date.now()}`);
    fs.mkdirSync(work, { recursive: true });
    inPath = path.join(work, base);
    fs.copyFileSync(path.resolve(pptx), inPath);
    pdfOut = path.join(work, base.replace(/\.pptx$/i, '.pdf'));
    rtOut = roundtrip ? path.join(work, base.replace(/\.pptx$/i, '.roundtrip.pptx')) : '';
  }
  const r = await runOsascript([inPath, pdfOut, rtOut, query ? '1' : '0', base], timeoutMs);
  const res = { ok: false, ms: r.ms, staging };
  if (r.timedOut) {
    res.error = `PowerPoint가 ${Math.round(timeoutMs / 1000)}초 안에 끝내지 못했습니다. 복구·권한 대화상자가 떠 있는지 확인하세요(PowerPoint는 강제 종료하지 않았습니다).`;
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
