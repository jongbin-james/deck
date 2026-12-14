// 사무 프로그램 연동 고르기 — mac(PowerPoint for Mac · AppleScript) · win(PowerPoint for Windows · PowerShell COM, 시험 중) · none(연동 없음)
//
// 고르는 순서: 환경변수 DECK_OFFICE → 프로젝트 deck.config.yaml의 office → auto(이 PC에서 쓸 수 있는 것, 없으면 none)
//   win은 Windows 실기에서 확인하기 전이라 auto가 고르지 않는다 — 직접 적어야 켜진다(win.js 머리 주석)
// 세션 반환 계약: { ok, error?, ms, skipped?, layout?: { openBefore, slideCount, shapes: [{ slide, name, lines, … }], cells }, pngs?, fellBack? }
//   skipped: true면 PDF를 만들지 않았다(none) — 뒤 단계(shots · check)는 PDF 없이 건너뛴다
//   pngs: 세션이 장 그림까지 냈을 때(win — opts.png 폴더에 slide-NN.png). 없으면 shots가 PDF에서 그린다
//   fellBack: { from, error } — 시험 중인 연동(win)이 실패해 연동 없음으로 이어 갔다. 부른 쪽이 한 줄로 알린다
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
  return 'none';
}

/** 사무 프로그램에 딸린 서체 폴더(없으면 빈 배열) — 서체 이름을 알아볼 때만 읽는다 */
export const officeFontDirs = () => BACKENDS[officeBackend()].fontDirs();

/**
 * PowerPoint로 PDF 저장 · 줄 조회 · 재저장 사본 — 연동이 없으면 skipped.
 * PowerPoint는 하나라 창(Claude 세션) 여럿이 동시에 부르면 차례로 쓴다(사용자 단위 잠금). opts.what — 기다리는 쪽에 보일 이름, opts.onWait(owner)
 */
export async function officeSession(opts) {
  const name = officeBackend();
  if (name === 'none') return { ...(await BACKENDS.none.powerpointSession(opts)), backend: name };
  const ttl = (opts.timeoutMs || 180000) + 5 * 60000;
  const r = await withLock('powerpoint', () => BACKENDS[name].powerpointSession(opts), { ttl, wait: 30 * 60000, what: opts.what || 'PowerPoint 세션', onWait: opts.onWait });
  // 시험 중인 연동은 실패해도 덱 만들기를 막지 않는다 — PowerPoint 없이 이어 간다
  if (name === 'win' && !r.ok) return { ...(await BACKENDS.none.powerpointSession(opts)), backend: 'none', fellBack: { from: name, error: r.error || '알 수 없는 오류' } };
  return { ...r, backend: name };
}

/** 연동 없음으로 이어 갔을 때 사용자에게 보일 한 줄('' = 그런 일 없음) */
export const fellBackNote = (r) => (r?.fellBack ? `Windows PowerPoint 연동(시험 중)이 실패해 PowerPoint 없이 이어 갑니다 — ${r.fellBack.error}` : '');

