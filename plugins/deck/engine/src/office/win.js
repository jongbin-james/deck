// PowerPoint for Windows 세션(office 연동 win) — PowerShell COM(powershell/session.ps1)으로 PDF · 실제 줄 조회 · 재저장 사본 · 장 그림.
// 고르는 일은 office/index.js. 반환 계약은 index.js 머리 주석, 세션 출력 형식은 wire.js(mac과 같음).
//
// **시험 중** — Windows 실기에서 확인하지 못했다(2026-12-13: 가짜 세션 출력으로 한 모의 시험만. 미검증 목록은 library/tech-notes.md 「Windows PowerPoint 연동」).
// 그래서 auto는 아직 이 연동을 고르지 않는다. 켜려면 deck.config.yaml `office: win` 또는 DECK_OFFICE=win.
// 세션이 실패하면 index.js가 연동 없음(none)으로 이어 간다 — PPTX · 미리 보기는 계속 된다.
//
// 사용자 문서 보호: 사본을 임시 폴더에 고유 이름으로 두고 읽기 전용 · 창 없이 연다(같은 이름의 사용자 문서와 겹치지 않게).
// 시간 초과 때는 powershell만 끝낸다. PowerPoint는 절대 강제 종료하지 않는다.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSessionOutput } from './wire.js';

const SCRIPT = fileURLToPath(new URL('./powershell/session.ps1', import.meta.url));
// Windows PowerShell 5.1 — Windows 10 · 11에 들어 있다(pwsh 7은 없을 수 있다)
export const POWERSHELL = 'powershell.exe';

/** 사무 프로그램에 딸린 서체 폴더 — 여기서는 없다(Windows는 시스템 서체 폴더에 설치된다) */
export const fontDirs = () => [];

let installed = null;
/** 이 PC에 PowerPoint가 설치돼 있나(COM 등록) — Windows에서만 */
export function available({ platform = process.platform, run = spawnSync } = {}) {
  if (platform !== 'win32') return false;
  if (installed === null || run !== spawnSync) {
    let ok = false;
    try {
      ok = run('reg', ['query', 'HKCR\\PowerPoint.Application\\CLSID', '/ve'], { stdio: 'ignore', windowsHide: true }).status === 0;
    } catch {}
    if (run !== spawnSync) return ok;
    installed = ok;
  }
  return installed;
}

/** powershell.exe 인자 — 빈 값은 넘기지 않는다(빈 인자는 -File 뒤에서 사라져 다음 이름이 값으로 읽힌다) */
export function sessionArgs({ script = SCRIPT, input, pdf, roundtrip = '', query = true, png = '' }) {
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-In', input, '-Pdf', pdf, ...(roundtrip ? ['-Roundtrip', roundtrip] : []), '-Query', query ? '1' : '0', ...(png ? ['-Png', png] : [])];
}

/** 임시 폴더 안 작업 경로 — p는 경로 규칙(시험에서 path.win32) */
export function stagePaths(pptx, { tmp = os.tmpdir(), tag, now = Date.now(), roundtrip = false, png = false, p = path } = {}) {
  const base = p.basename(pptx).replace(/(\.pptx)?$/i, `-${tag}.pptx`);
  const work = p.join(tmp, 'deck-engine', `${now}-${tag}`);
  return {
    work, base,
    input: p.join(work, base),
    pdf: p.join(work, base.replace(/\.pptx$/i, '.pdf')),
    roundtrip: roundtrip ? p.join(work, base.replace(/\.pptx$/i, '.roundtrip.pptx')) : '',
    png: png ? p.join(work, 'png') : '',
  };
}

export function runPowershell(args, timeoutMs = 180000) {
  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(POWERSHELL, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      return resolve({ code: -1, stdout, stderr: e.message, timedOut, ms: 0 });
    }
    child.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill(); // powershell만 — PowerPoint는 그대로 둔다
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: e.code === 'ENOENT' ? 'powershell.exe를 찾지 못했습니다' : e.message, timedOut, ms: Date.now() - started });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr: stderr.trim(), timedOut, ms: Date.now() - started });
    });
  });
}

// PowerShell 오류 글에서 첫 줄만(위치 · 범주 줄은 뺀다)
const firstLine = (s) => String(s || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';

/**
 * PowerPoint로 pptx를 열어 PDF를 저장하고, 원하면 줄 조회 · 재저장 사본 · 장 그림을 만든다.
 * opts = { pptx, pdf, roundtrip?, query = true, png?(장 그림을 둘 폴더), timeoutMs = 180000, run?(시험용 실행기), tmp? }
 * 반환: { ok, error?, ms, layout?, pngs?: [{ n, file }], staging: 'temp' }
 */
export async function powerpointSession(opts) {
  const { pptx, pdf, roundtrip = '', query = true, png = '', timeoutMs = 180000 } = opts;
  const tag = crypto.randomBytes(4).toString('hex');
  const st = stagePaths(path.resolve(pptx), { tag, roundtrip: !!roundtrip, png: !!png, tmp: opts.tmp });
  const t0 = Date.now();
  const res = { ok: false, ms: 0, staging: 'temp' };
  try {
    fs.mkdirSync(st.work, { recursive: true });
    fs.copyFileSync(path.resolve(pptx), st.input);
    const r = await (opts.run || runPowershell)(sessionArgs({ input: st.input, pdf: st.pdf, roundtrip: st.roundtrip, query, png: st.png }), timeoutMs);
    res.ms = r.ms ?? Date.now() - t0;
    const layout = !r.timedOut && r.code === 0 ? parseSessionOutput(r.stdout) : null;
    if (r.timedOut) res.error = `PowerPoint가 ${Math.round(timeoutMs / 1000)}초 안에 끝내지 못했습니다. 복구·권한 대화상자가 떠 있는지 확인하세요(PowerPoint는 강제 종료하지 않았습니다).`;
    else if (r.code !== 0) res.error = `PowerPoint 세션 실패: ${firstLine(r.stderr) || `exit ${r.code}`}`;
    else if (layout.slideCount == null || Number.isNaN(layout.slideCount)) res.error = 'PowerPoint 세션 실패: 세션 출력을 읽지 못했습니다';
    else if (!fs.existsSync(st.pdf)) res.error = 'PowerPoint 세션 실패: PDF가 만들어지지 않았습니다';
    else {
      fs.mkdirSync(path.dirname(path.resolve(pdf)), { recursive: true });
      fs.copyFileSync(st.pdf, path.resolve(pdf));
      if (roundtrip && fs.existsSync(st.roundtrip)) fs.copyFileSync(st.roundtrip, path.resolve(roundtrip));
      if (png && fs.existsSync(st.png)) {
        const out = path.resolve(png);
        fs.mkdirSync(out, { recursive: true });
        for (const f of fs.readdirSync(out)) if (/^slide-\d+\.png$/.test(f)) fs.rmSync(path.join(out, f));
        res.pngs = fs.readdirSync(st.png).filter((f) => /^slide-\d+\.png$/.test(f)).sort().map((f) => {
          fs.copyFileSync(path.join(st.png, f), path.join(out, f));
          return { n: Number(f.match(/\d+/)[0]), file: path.join(out, f) };
        });
      }
      res.ok = true;
      res.layout = layout;
    }
  } catch (e) {
    res.ms = res.ms || Date.now() - t0;
    res.error = `PowerPoint 세션 실패: ${e.message}`;
  } finally {
    // 시간 초과로 PowerPoint가 사본을 쥐고 있으면 지워지지 않는다 — 임시 폴더라 그대로 둔다
    try {
      fs.rmSync(st.work, { recursive: true, force: true });
    } catch {}
  }
  return res;
}
