// 사무 프로그램 연동 고르기 — mac(PowerPoint for Mac · AppleScript) · win(PowerPoint for Windows · COM, 준비 중) · none(연동 없음)
//
// 고르는 순서: 환경변수 DECK_OFFICE → 프로젝트 deck.config.yaml의 office → auto(이 PC에서 쓸 수 있는 것, 없으면 none)
// 세션 반환 계약: { ok, error?, ms, skipped?, layout?: { openBefore, slideCount, shapes: [{ slide, name, lines, … }] } }
//   skipped: true면 PDF를 만들지 않았다(none) — 뒤 단계(shots · check)는 PDF 없이 건너뛴다
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { PROJECT } from '../tokens.js';
import { withLock } from '../lock.js';
import * as mac from './mac.js';
import * as win from './win.js';
import * as none from './none.js';

export const BACKENDS = { mac, win, none };
const CHOICES = ['auto', 'mac', 'win', 'none'];

function configured() {
  const env = process.env.DECK_OFFICE;
  if (CHOICES.includes(env)) return env;
  try {
    const c = yaml.load(fs.readFileSync(path.join(PROJECT, 'deck.config.yaml'), 'utf8')) || {};
    if (CHOICES.includes(c.office)) return c.office;
  } catch {}
  return 'auto';
}

/** 쓸 연동 이름 — 'mac' | 'win' | 'none' */
export function officeBackend() {
  const want = configured();
  if (want !== 'auto') return want;
  if (process.platform === 'darwin' && mac.available()) return 'mac';
  if (process.platform === 'win32' && win.available()) return 'win';
  return 'none';
}

/**
 * PowerPoint로 PDF 저장 · 줄 조회 · 재저장 사본 — 연동이 없으면 skipped.
 * PowerPoint는 하나라 창(Claude 세션) 여럿이 동시에 부르면 차례로 쓴다(사용자 단위 잠금). opts.what — 기다리는 쪽에 보일 이름, opts.onWait(owner)
 */
export async function officeSession(opts) {
  const name = officeBackend();
  if (name === 'none') return { ...(await BACKENDS.none.powerpointSession(opts)), backend: name };
  const ttl = (opts.timeoutMs || 180000) + 5 * 60000;
  const r = await withLock('powerpoint', () => BACKENDS[name].powerpointSession(opts), { ttl, wait: 30 * 60000, what: opts.what || 'PowerPoint 세션', onWait: opts.onWait });
  return { ...r, backend: name };
}

export { parseSessionOutput } from './mac.js';
