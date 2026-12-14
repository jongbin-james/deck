// 단위 시험 실행 — `npm test`(engine) · `deck selftest`가 같이 쓴다.
// 시험마다 만드는 임시 폴더(os.tmpdir())를 한 폴더(deck-test-XXXXXX) 아래로 모으고, 끝나면 통째로 지운다 —
// 시험 파일마다 지우는 코드를 두지 않아도 시스템 임시 폴더에 찌꺼기가 쌓이지 않는다(2026-12-14 정리 때 2만여 개가 쌓여 있었음).
//   node src/testrun.js [test/a.test.js …]   파일을 빼면 test/*.test.js 전부
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ENGINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 시험을 돌리고 종료 코드를 돌려준다. files는 engine 기준 경로 */
export function runUnitTests(files = []) {
  const dir = path.join(ENGINE, 'test');
  if (!fs.existsSync(dir)) {
    console.log('단위 시험 파일이 없습니다(engine/test) — 개발용 폴더에서만 돕니다');
    return 1;
  }
  const list = files.length ? files : fs.readdirSync(dir).filter((f) => f.endsWith('.test.js')).sort().map((f) => path.join('test', f));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-test-'));
  try {
    const r = spawnSync(process.execPath, ['--test', ...list], { stdio: 'inherit', cwd: ENGINE, env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp } });
    return r.status ?? 1;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(runUnitTests(process.argv.slice(2)));
