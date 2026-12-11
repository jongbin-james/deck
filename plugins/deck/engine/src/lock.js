// 사용자 단위 잠금 — 창(Claude 세션) 여럿이 동시에 덱을 만들 때 하나뿐인 자원을 차례로 쓴다(PowerPoint · 좋은 예시 번호).
// 잠금은 ~/.deck-studio/locks/<이름>.lock 폴더 — mkdir이 원자적이라 먼저 만든 쪽이 주인. 주인 정보 { pid, until, what }.
// 주인 프로세스가 죽었거나 기한이 지났으면 가져온다(이름을 바꿔 치운 뒤 다시 만든다 — 둘이 동시에 가져가지 않게).
// 강제 종료는 하지 않는다 — 기다리다 시간이 넘으면 무엇이 쓰고 있는지 알리고 멈춘다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { studioHome } from './studio/conn.js';
import { alivePid } from './sessions.js';

const lockPath = (name) => path.join(studioHome(), 'locks', `${name}.lock`);
const readOwner = (lock) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(lock, 'owner.json'), 'utf8'));
  } catch {
    return null;
  }
};
const age = (lock) => {
  try {
    return Date.now() - fs.statSync(lock).mtimeMs;
  } catch {
    return 0;
  }
};

/** 한 번 잡아 본다 — 잡으면 풀 함수, 못 잡으면 { owner } */
function tryLock(name, { ttl, what }) {
  const lock = lockPath(name);
  fs.mkdirSync(path.dirname(lock), { recursive: true, mode: 0o700 });
  const token = crypto.randomBytes(6).toString('hex');
  try {
    fs.mkdirSync(lock);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const owner = readOwner(lock);
    // 주인 정보를 쓰기 전 찰나일 수 있다 — 정보 없이 1분이 넘었을 때만 버려진 것으로 본다
    const stale = owner ? !alivePid(owner.pid) || owner.until < Date.now() : age(lock) > 60000;
    if (!stale) return { owner: owner || { what: '' } };
    const trash = `${lock}.stale-${token}`;
    try {
      fs.renameSync(lock, trash);
      fs.rmSync(trash, { recursive: true, force: true });
    } catch {}
    return tryLock(name, { ttl, what });
  }
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, token, until: Date.now() + ttl, what }));
  return {
    release() {
      if (readOwner(lock)?.token === token) fs.rmSync(lock, { recursive: true, force: true });
    },
  };
}

const waitError = (name, wait, owner, what) =>
  new Error(`${what || name} 차례를 ${Math.max(1, Math.round(wait / 60000))}분 기다렸지만 오지 않았습니다 — 다른 창의 작업(${owner?.what || '알 수 없음'})이 아직 쓰고 있습니다. 그 작업이 끝난 뒤 다시 실행하세요(강제로 끝내지 않았습니다).`);

/**
 * fn을 잠금 안에서 돌린다. opts: ttl(주인 기한) · wait(기다릴 상한) · poll · what(무엇을 하는지 — 기다리는 쪽에 보임) · onWait(owner)(처음 기다릴 때 한 번)
 */
export async function withLock(name, fn, { ttl = 15 * 60000, wait = 30 * 60000, poll = 500, what = '', onWait } = {}) {
  const start = Date.now();
  let told = false;
  for (;;) {
    const r = tryLock(name, { ttl, what });
    if (r.release) {
      try {
        return await fn();
      } finally {
        r.release();
      }
    }
    if (Date.now() - start > wait) throw waitError(name, wait, r.owner, what);
    if (!told) (told = true), onWait?.(r.owner);
    await new Promise((res) => setTimeout(res, poll));
  }
}

/** 짧은 일(번호 매기기 등)용 — 기다리는 동안 스레드를 재운다 */
export function withLockSync(name, fn, { ttl = 60000, wait = 30000, poll = 50, what = '' } = {}) {
  const start = Date.now();
  const nap = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    const r = tryLock(name, { ttl, what });
    if (r.release) {
      try {
        return fn();
      } finally {
        r.release();
      }
    }
    if (Date.now() - start > wait) throw waitError(name, wait, r.owner, what);
    Atomics.wait(nap, 0, 0, poll);
  }
}
