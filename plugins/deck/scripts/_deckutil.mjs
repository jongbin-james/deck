// 훅 공용 — Node 표준 모듈만(Node 20 이상). 파이썬 없이 Mac · Windows에서 같은 명령(node)으로 돈다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBinding } from '../engine/src/sessions.js';

/** 덱이 있는 사용자 프로젝트 — Claude Code가 넘기는 CLAUDE_PROJECT_DIR, 없으면 이 스크립트의 상위 폴더 */
export const ROOT = process.env.CLAUDE_PROJECT_DIR || path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const DECKS = path.join(ROOT, 'decks');

export const nfc = (s) => String(s).normalize('NFC');

/** 표준 입력의 훅 페이로드(JSON). 읽지 못하면 null */
export function readPayload() {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    return null;
  }
}

/** 막기 — 사유를 stderr로, exit 2. process.exit는 쓰지 않는다(파이프 출력이 잘릴 수 있어서) */
export function deny(msg) {
  process.stderr.write(`${msg}\n`);
  process.exitCode = 2;
}

/** progress.json이 있는 덱 폴더 목록(decks/ 아래) */
export function deckDirs() {
  if (!fs.existsSync(DECKS)) return [];
  return fs
    .readdirSync(DECKS)
    .sort()
    .map((d) => path.join(DECKS, d))
    .filter((p) => fs.existsSync(path.join(p, 'progress.json')));
}

export function loadProgress(deck) {
  try {
    return JSON.parse(fs.readFileSync(path.join(deck, 'progress.json'), 'utf8'));
  } catch {
    return null;
  }
}

export const openStage = (data) => (data?.stages || []).find((s) => s.status !== 'done') || null;

/** 이 창(세션)의 덱 — 세션 묶음(decks/.sessions/), 없으면 마지막에 연 덱(.current) */
export function currentDeck(sid = '') {
  const mine = readBinding(DECKS, sid);
  if (mine) return path.join(DECKS, mine.slug);
  try {
    const slug = fs.readFileSync(path.join(DECKS, '.current'), 'utf8').trim();
    const p = path.join(DECKS, slug);
    return slug && fs.statSync(p).isDirectory() ? p : null;
  } catch {
    return null;
  }
}

/** 앞머리에서 `key: [a, b]` 또는 블록 목록(`- a`)을 읽는다. YAML 전체를 해석하지 않는다 */
export function frontmatterList(text, key) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return [];
  const lines = m[1].split('\n');
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const strip = (x) => x.replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '');
  for (let i = 0; i < lines.length; i++) {
    const mm = new RegExp(`^${esc}\\s*:\\s*(.*)$`).exec(lines[i]);
    if (!mm) continue;
    const rest = mm[1].replace(/\s+#.*$/, '').trim();
    if (rest.startsWith('[')) return rest.replace(/^\[|\]$/g, '').split(',').map(strip).filter(Boolean);
    const items = [];
    for (const nxt of lines.slice(i + 1)) {
      const b = /^\s+-\s+(.*)$/.exec(nxt);
      if (!b) break;
      items.push(strip(b[1]));
    }
    return items.filter(Boolean);
  }
  return [];
}
