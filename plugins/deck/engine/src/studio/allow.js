// 권한 판정 — 덱 작업은 묻지 않고 허용하고, 나머지는 화면에 「허용 · 거절」 카드로 낸다(사용자 결정 2026-12-10).
// 자동 허용은 셋뿐이다: 현재 덱 폴더 안 쓰기 · 덱 엔진 명령 하나 · 조사를 고른 덱의 웹 검색과 페이지 열기.
// (읽기는 도구든 셸의 보기 명령 하나든 덱 폴더와 이 플러그인 자신의 안내 문서만 — 절차 문서를 볼 때마다 묻지 않게)
// 애매하면 카드로 보낸다 — 여기서 거절하지는 않는다(막는 것은 hook-guard · hook-secret의 몫).
import fs from 'node:fs';
import path from 'node:path';

const SUB = new Set(['init', 'use', 'progress', 'done', 'reopen', 'wait', 'received', 'note', 'lint', 'facts', 'story', 'draft', 'edit', 'import', 'brand', 'template', 'patterns', 'icons', 'logo', 'build', 'pdf', 'shots', 'preview', 'layout', 'check', 'render', 'snapshot', 'finalize', 'feedback', 'lessons', 'prune', 'doctor', 'studio', 'help']);
const PROTECTED = /(^|[/\\])(progress\.json|feedback\.jsonl|feedback\.md|auto-report\.json|chat\.jsonl)$|[/\\](04_out|00_inbox|05_qa[/\\]review)([/\\]|$)/;

/**
 * 셸 한 줄을 낱말로 — 따옴표만 푼다. 명령을 잇거나 바꿔 넣을 수 있는 글자(; | & $ 백틱 · 줄바꿈 · 괄호 · 리다이렉트 · 역슬래시)가
 * 따옴표 밖에 있으면, 또는 큰따옴표 안에 $ · 백틱 · ! · 이것들을 푸는 역슬래시가 있으면 null.
 */
export function shellWords(cmd) {
  const s = String(cmd);
  if (/[\r\n\0]/.test(s)) return null;
  const words = [];
  let cur = null;
  let q = '';
  const chars = [...s.trim()];
  for (const [i, ch] of chars.entries()) {
    if (q) {
      if (ch === q) q = '';
      // 큰따옴표 안의 역슬래시는 $ ` " \ 앞에서만 뜻이 있다 — 그 밖(grep "a\|b")은 글자 그대로. $도 바로 뒤가 닫는 따옴표나 |면(grep "a$") 글자다
      else if (q === '"' && (/[`!]/.test(ch) || (ch === '$' && !/["|]/.test(chars[i + 1] || 'x')) || (ch === '\\' && /[$`"\\!]/.test(chars[i + 1] || '\\')))) return null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      q = ch;
      cur ??= '';
    } else if (/\s/.test(ch)) {
      if (cur !== null) words.push(cur);
      cur = null;
    } else if (/[;|&$`\\<>(){}[\]*?~!#]/.test(ch)) return null;
    else cur = (cur ?? '') + ch;
  }
  if (q) return null;
  if (cur !== null) words.push(cur);
  return words;
}

/** Windows의 Git Bash는 드라이브를 /c/Users/…로 적는다 — Node가 아는 꼴(C:\Users\…)로. 다른 운영체제 · 다른 꼴은 그대로 */
export function fromShellPath(word, platform = process.platform) {
  const m = platform === 'win32' ? /^\/([A-Za-z])(\/.*)?$/.exec(String(word)) : null;
  return m ? `${m[1].toUpperCase()}:${(m[2] || '/').replace(/\//g, '\\')}` : word;
}
// Windows는 경로의 대소문자를 가리지 않는다
const same = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

/** 실제 경로(심볼릭 링크를 푼 것) — 아직 없는 파일은 있는 상위 폴더까지만 풀어 이어 붙인다 */
export function realOf(file) {
  let dir = path.resolve(file);
  const rest = [];
  while (!fs.existsSync(dir)) {
    rest.unshift(path.basename(dir));
    if (path.dirname(dir) === dir) break;
    dir = path.dirname(dir);
  }
  return path.join(fs.realpathSync(dir), ...rest);
}
export const inside = (dir, file) => {
  const d = same(realOf(dir));
  const f = same(realOf(file));
  return f === d || f.startsWith(d + path.sep);
};

/** 엔진을 부르는 두 꼴 — 개발용 `bin/deck …`, 배포판 `node <플러그인>/engine/src/cli.js …`. 실제 경로가 이 엔진일 때만(이름만 같은 다른 프로그램은 아님) */
function engineArgs(w, root, cwd) {
  const is = (word, ...parts) => {
    const [a, b] = [path.resolve(cwd, fromShellPath(word)), path.join(root, ...parts)];
    return /[/\\]/.test(word) && fs.existsSync(a) && fs.existsSync(b) && same(fs.realpathSync(a)) === same(fs.realpathSync(b));
  };
  if (is(w[0], 'bin', 'deck')) return w.slice(1);
  if (w[0] === 'node' && w.length > 1 && is(w[1], 'engine', 'src', 'cli.js')) return w.slice(2);
  return null;
}

/** 덱 엔진 명령 하나인가 — 정확한 엔진 경로 · 정해 둔 하위 명령 · 경로 인자는 decks/ 안. 아니면 '' , 맞으면 하위 명령 이름 */
export function isDeckCommand(cmd, { root, decksDir, deck, cwd }) {
  const w = shellWords(cmd);
  const [sub, ...args] = (w?.length && engineArgs(w, root, cwd)) || [];
  if (!SUB.has(sub)) return '';
  if (sub === 'prune' && args.includes('--yes')) return ''; // 판 그림을 실제로 지우는 것은 화면의 허용 카드로(미리 보기만 자동)
  // 사유 · 메모처럼 글이 들어가는 인자는 경로로 보지 않는다
  const TEXT = new Set(['--confirm', '--reason', '--note', '--once', '--why', '--title', '--overview']);
  const ok = args.every((a, i) => {
    if (TEXT.has(args[i - 1]) || a.startsWith('--')) return true;
    if (['note', 'wait', 'received'].includes(sub) && i === 0) return true;
    if (sub === 'feedback' && args[0] === 'add' && i === 1) return true;
    if (!/[/\\]|^\.\.?$/.test(a)) return true;
    return [path.resolve(cwd, fromShellPath(a)), deck && path.resolve(deck, fromShellPath(a))].filter(Boolean).some((f) => inside(decksDir, f));
  });
  return ok ? sub : '';
}

/** 보기만 하는 셸 명령 하나인가 — 보는 곳이 모두 정해 둔 폴더 안일 때만 */
export function isReadCommand(cmd, dirs, cwd) {
  const w = shellWords(String(cmd).replace(/\s+2>\s?\/dev\/null\s*$/, ''));
  if (!w) return false;
  if (w[0] === 'find') {
    // 찾아서 보여 주기만 하는 꼴 — 앞은 폴더, 뒤는 거르는 조건만(-exec · -delete · -fprint처럼 실행하거나 쓰는 것은 여기 없으므로 묻는다)
    const at = w.findIndex((a, i) => i > 0 && a.startsWith('-'));
    const from = w.slice(1, at < 0 ? undefined : at);
    const cond = at < 0 ? [] : w.slice(at);
    // 앞에서부터 차례로 — 값 자리를 건너뛰며 읽어야 「-name -type -delete」의 -delete가 값으로 보이지 않는다
    for (let i = 0; i < cond.length; i++) {
      if (/^-(type|name|iname|path|ipath|maxdepth|mindepth|size|mtime|mmin)$/.test(cond[i])) i += 1;
      else if (!/^-(print|not|o|or|a|and|empty)$/.test(cond[i])) return false;
    }
    return from.length > 0 && from.every((a) => dirs.some((d) => inside(d, path.resolve(cwd, a))));
  }
  if (!['ls', 'cat', 'head', 'tail', 'wc', 'grep'].includes(w[0])) return false;
  const grep = w[0] === 'grep';
  // 다음 낱말이 값인 옵션은 줄 수뿐(grep -A 3 · head -n 40). grep의 -f(파일에서 낱말 읽기) · -e는 자리 계산이 달라져 묻는다
  const takesNumber = grep ? /^-[A-Za-z]*[ABCm]$/ : /^(head|tail)$/.test(w[0]) ? /^-[nc]$/ : /^$/;
  const opt = (a) => (/^-[A-Za-z]*\d*$/.test(a) && a !== '-' && !(grep && /[ef]/.test(a))) || (grep && /^--(include|exclude|exclude-dir)=/.test(a));
  const rest = w.slice(1).filter((a, i, all) => !opt(a) && !(/^\d+$/.test(a) && takesNumber.test(all[i - 1] || '-')));
  const paths = grep ? rest.slice(1) : rest;
  return paths.length > 0 && paths.every((a) => !a.startsWith('-') && dirs.some((d) => inside(d, path.resolve(cwd, a))));
}

const publicUrl = (u) => {
  try {
    const x = new URL(u);
    const h = x.hostname.toLowerCase();
    return /^https?:$/.test(x.protocol) && !x.username && !x.password && h.includes('.') && !/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) && !/\.(local|internal|localhost)$/.test(h);
  } catch {
    return false;
  }
};

/** 자동으로 허용해도 되는가 */
export function autoAllow(tool, input = {}, ctx) {
  const { deck, research } = ctx;
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const f = input.file_path || input.notebook_path;
    if (!f || !deck) return false;
    const abs = path.resolve(ctx.cwd, f);
    // 00_inbox에 새 파일을 더하는 것은 된다(있는 원본은 hook-guard가 막는다)
    const newInbox = tool === 'Write' && !fs.existsSync(abs) && inside(path.join(deck, '00_inbox'), abs);
    return inside(deck, abs) && (newInbox || !PROTECTED.test(realOf(abs)));
  }
  const readable = [ctx.root, ctx.decksDir];
  if (['Read', 'Glob', 'Grep'].includes(tool)) {
    const f = input.file_path || input.path;
    return !!f && readable.some((d) => inside(d, path.resolve(ctx.cwd, f)));
  }
  if (tool === 'Bash') return !!isDeckCommand(input.command || '', ctx) || isReadCommand(input.command || '', readable, ctx.cwd);
  if (tool === 'WebSearch') return !!deck && ['augment', 'full'].includes(research);
  if (tool === 'WebFetch') return !!deck && ['augment', 'full'].includes(research) && publicUrl(input.url);
  return false;
}

/**
 * 다른 방법으로 하면 묻지 않아도 되는 셸 명령인가 — 웹 받기(curl), 파일 쓰기(heredoc · 리다이렉트 · sed -i), 즉석 스크립트, 엔진 명령을 다른 명령과 이어 붙인 것.
 * 맞으면 Claude에게 돌려줄 말. 서버가 같은 명령에 한 번만 돌려주고, 그대로 다시 오면 사용자에게 묻는다.
 */
export function splitHint(tool, input = {}, { research = 'none' } = {}) {
  if (tool !== 'Bash') return '';
  const cmd = String(input.command || '');
  const again = '꼭 이 명령이어야 하면 똑같이 다시 실행하세요(그때 사용자에게 허용을 묻습니다).';
  if (/\b(curl|wget)\b/.test(cmd)) return research === 'none' ? '' : `웹 페이지와 파일은 WebFetch로 열면 사용자에게 묻지 않고 진행됩니다. WebFetch로 안 열리는 곳은 다른 출처를 찾으세요. ${again}`;
  if (/\b(python[\d.]*|node|perl|ruby)\b[^|;&]*\s(-c|-e|--eval)\b/.test(cmd)) return `즉석 스크립트 없이 하면 사용자에게 묻지 않고 진행됩니다 — 파일을 고치는 것은 Edit · Write 도구로, 간단한 계산은 식을 적어 직접 하세요. ${again}`;
  const bare = cmd.replace(/2>&1|[12&]?>\s*\/dev\/null/g, '');
  if (!/<<|(^|[^<=-])>|\bsed\s+-i|\btee\b/.test(bare) && !/bin\/deck\b|engine\/src\/cli\.js/.test(cmd)) return '';
  return '나눠서 하면 사용자에게 묻지 않고 진행됩니다 — 덱 파일을 만들거나 고치는 것은 Write · Edit 도구로, 엔진 명령은 cd · && · | 없이 하나씩 실행하세요. ' + again;
}

/** 카드에 적을 말 — 무엇을 하려는지 한 문장 + 원문 */
export function describe(tool, input = {}, project = '') {
  const rel = (f) => (f ? path.relative(project, path.resolve(project, f)) || f : '');
  const cut = (s, n = 4000) => (s.length > n ? `${s.slice(0, n)} …` : s);
  const said = String(input.description || '').trim().replace(/[.。]$/, '');
  const d = /[가-힣]/.test(said) ? said : ''; // 작업자는 설명을 영어로 쓰기도 한다 — 사용자에게는 한국어만 보인다(원문 명령은 아래 그대로)
  if (tool === 'Bash' || tool === 'PowerShell') return { title: d ? `컴퓨터에서 명령을 실행하려고 합니다. ${d}` : '컴퓨터에서 명령을 실행하려고 합니다', detail: cut(String(input.command || '')) };
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) return { title: '이 덱 폴더 밖의 파일을 쓰려고 합니다', detail: rel(input.file_path || input.notebook_path) };
  if (tool === 'Read') return { title: '작업 폴더 밖의 파일을 읽으려고 합니다', detail: String(input.file_path || '') };
  if (tool === 'WebSearch') return { title: '웹에서 검색하려고 합니다', detail: String(input.query || '') };
  if (tool === 'WebFetch') return { title: '웹 페이지를 열려고 합니다', detail: String(input.url || '') };
  return { title: `다른 도구를 쓰려고 합니다(${tool})`, detail: cut(JSON.stringify(input, null, 1), 1500) };
}

// ── 브라우저 도구 — Claude가 작업 화면을 사용자 대신 누르지 못하게 ──
const BROWSER_TOOL = /^mcp__.*(?:browser|chrome|playwright|puppeteer)/i;
const LOOKS = /(?:^|_)(?:screenshot|snapshot|read|get|find|list|context|console|network|navigate|preview|tabs|wait|close|resize|select_browser|switch_browser)[a-z_]*$/i;
const LOOK_ACTIONS = /^(?:screenshot|zoom|scroll|scroll_to|wait|hover)$/;
/** 브라우저 도구가 화면을 누르거나 쓰는가 — 모르는 도구는 누르는 것으로 본다 */
export const pressesPage = (tool, input = {}) => BROWSER_TOOL.test(tool || '') && !(input.action ? LOOK_ACTIONS.test(input.action) : LOOKS.test(String(tool).split('__').pop()));
/** 도구 입력에 이 작업 화면의 주소가 들어 있는가 */
export const aimsAtStudio = (tool, input, port) => BROWSER_TOOL.test(tool || '') && new RegExp(`(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):${Number(port)}(?!\\d)`, 'i').test(JSON.stringify(input || {}));
