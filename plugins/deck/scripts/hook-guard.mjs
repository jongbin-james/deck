#!/usr/bin/env node
// PreToolUse(Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell) — 도구로만 바꿔야 하는 파일을 막는다.
//
// - progress.json — `deck done · reopen · wait · received · note`로만. 직접 고치면 완료 조건·승인 해시 검사를 건너뛴다
// - 05_qa/feedback.jsonl — `deck feedback`으로만 더한다(원장은 추가만). feedback.md는 원장에서 만든 보기 파일
// - 05_qa/**/auto-report.json — `deck check` 결과, 05_qa/review/ — 사용자가 작업 화면에서 남긴 답, 05_qa/chat.jsonl — 작업 화면 대화 기록(서버만 씀). 고치면 검사와 확인을 건너뛰게 된다
// - 04_out/ — 엔진 산출물. 고칠 것은 03_spec/deck.yaml이고, 다시 `deck render`(작업본) · 보여 줄 때 `deck snapshot`(판)
// - engine/vendor/ — 공식 pptx 스킬 벤더 파일(수정 없이 사용, SOURCE.md)
// - 덱 폴더 brand/template.yaml · template.pptx — `deck template`이 회사 양식에서 만든 것. 손으로 고치면 양식의 실제 레이아웃과 어긋난다
// - 00_inbox/ — 사용자가 준 원본. 있는 파일은 고치지 않는다(새 파일 추가는 됨)
// - 셸 — 위 파일을 리다이렉트 · sed -i · tee · rm · mv · cp(PowerShell은 Remove-Item · Set-Content · Out-File)로 건드리는 명령, decks/를 지우는 명령
//   cp는 쓰는 쪽만 본다 — 대상이 보호 경로 · 보호 파일 이름이거나, 보호 파일(progress.json 등)을 복사하거나, 산출물 폴더를 덱 폴더로 복사할 때 막는다.
//   04_out 등에서 파일을 밖으로 꺼내 복사하는 것(읽기)은 통과(회고 12회차 — 원본 쪽 오탐이 압축 뒤 「복사 금지」로 남아 이름 쪼개기 우회를 불렀다)
// - 셸로 작업 화면에 들어가거나 답을 보내는 명령(/go/<코드> · /api/answer …) — 사용자가 답하는 자리다
// exit 2로 사유를 돌려보내면 그 호출은 실행되지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { deny, readPayload } from './_deckutil.mjs';

const GUARDED = String.raw`(?:progress\.json|feedback\.jsonl|feedback\.md|auto-report\.json|chat\.jsonl|[/\\]05_qa[/\\]review[/\\]|[/\\]04_out[/\\]|engine[/\\]vendor[/\\])`;
const WRITERS = String.raw`sed\s+-i|tee|rm|mv|cp|truncate|perl\s+-[a-z]*i|Remove-Item|Set-Content|Out-File`;
const REDIRECT_WRITE = new RegExp(String.raw`>{1,2}\s*["']?\S*` + GUARDED);
// 쓰기 낱말마다 그 셸 조각의 나머지를 본다(앞보기라 같은 조각의 뒤 낱말도 따로 걸린다)
const WRITER = new RegExp(String.raw`\b(` + WRITERS + String.raw`)\b(?=([^|;&\n]*))`, 'g');
const G = new RegExp(GUARDED);
// cp 대상 판정 — 끝 구분자 없이 끝나는 보호 폴더(…/04_out)와 덱 안 상대 경로(04_out/…)도 잡는다
const GUARDED_DIR = /(?:^|[/\\])(?:04_out|05_qa[/\\]review|engine[/\\]vendor)(?:[/\\]|$)/;
const GUARDED_NAME = /(?:^|[/\\])(?:progress\.json|feedback\.jsonl|feedback\.md|auto-report\.json|chat\.jsonl)$/;
const GUARDED_DIR_END = /(?:^|[/\\])(?:04_out|05_qa[/\\]review|engine[/\\]vendor)[/\\]?$/;
const DECKISH = /(?:^|[/\\])(?:decks|examples)[/\\]/;

/** 셸 낱말 나누기(따옴표 · 역슬래시만, 변수는 풀지 않음). `#`로 시작하는 낱말부터는 주석 */
function shellWords(s) {
  const out = [];
  let cur = '', q = null, has = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"' && i + 1 < s.length) cur += s[++i]; else cur += c; continue; }
    if (c === "'" || c === '"') { q = c; has = true; continue; }
    if (c === '\\' && i + 1 < s.length) { cur += s[++i]; has = true; continue; }
    if (/\s/.test(c)) { if (cur || has) out.push(cur); cur = ''; has = false; continue; }
    if (c === '#' && !cur && !has) break;
    cur += c;
  }
  if (cur || has) out.push(cur);
  return out;
}

/** cp의 대상과 원본 — 리다이렉트(`2>/dev/null` · `> x` · `&`에서 잘린 `2>`)와 옵션을 빼고, `-t` · `--target-directory`면 그것이 대상 */
function cpArgs(rest) {
  const w = shellWords(rest);
  const ops = [];
  let target = null;
  for (let i = 0; i < w.length; i++) {
    const t = w[i];
    if (/^(?:\d*>>?|&>>?|\d*<)$/.test(t)) { i++; continue; }
    if (/^(?:\d*>>?|&>>?|\d*<)\S/.test(t)) continue;
    if (t === '-t' || t === '--target-directory') { target = w[++i] ?? ''; continue; }
    if (t.startsWith('--target-directory=')) { target = t.slice('--target-directory='.length); continue; }
    if (t.startsWith('-')) continue;
    ops.push(t);
  }
  if (target == null) target = ops.pop() ?? '';
  return { target, sources: ops };
}

/** 보호 파일을 셸로 쓰는 자리 — 없으면 null, 있으면 { index, end }(걸린 부분 표시용) */
function shellWrite(cmd) {
  const r = cmd.match(REDIRECT_WRITE);
  if (r) return { index: r.index, end: r.index + r[0].length };
  for (const m of cmd.matchAll(WRITER)) {
    const [, word, rest] = m;
    const restAt = m.index + word.length;
    const g = rest.match(G);
    if (word !== 'cp') {
      if (g) return { index: m.index, end: restAt + g.index + g[0].length };
      continue;
    }
    const { target, sources } = cpArgs(rest);
    const intoGuarded = G.test(target) || GUARDED_DIR.test(target);
    const copiesGuardedFile = sources.some((s) => GUARDED_NAME.test(s));
    const outputIntoDeck = sources.some((s) => GUARDED_DIR_END.test(s)) && DECKISH.test(target);
    if (intoGuarded || copiesGuardedFile || outputIntoDeck) return { index: m.index, end: restAt + rest.length };
  }
  return null;
}
const DELETERS = ['r' + 'm', 'r' + 'mdir', 'Remove-Item'].join('|');
const SHELL_DELETE_DECKS = new RegExp(String.raw`\b(?:` + DELETERS + String.raw`)\b[^|;&\n]*(?:^|[\s"'/\\])decks(?:[/\\]|\b)`);

const SHELL_ANSWERS = /(?:127\.0\.0\.1|localhost|\[::1\]):\d+\/(?:go\/|api\/(?:answer|received|chat|pin|permission|new|edit|import)\b)/i;

function main() {
  const payload = readPayload();
  if (!payload) return;
  const tool = payload.tool_name;
  const ti = payload.tool_input || {};
  if (tool === 'Bash' || tool === 'PowerShell') {
    const cmd = ti.command || '';
    const hit = shellWrite(cmd);
    // 걸린 부분을 앞뒤 글자와 함께 보인다 — 주석 · 문자열 속 글자가 쓰기 꼴로 읽힌 오탐인지 바로 알게(회고 11회차 C1)
    if (hit) return deny(`진행 상태·피드백 원장·엔진 산출물·벤더 파일은 셸로 고치지 않습니다. deck done|reopen|wait|note|feedback, 또는 deck.yaml 수정 후 deck render를 쓰세요(산출물을 밖으로 꺼내 복사하는 cp는 막지 않습니다). 걸린 부분: «${cmd.slice(Math.max(0, hit.index - 20), hit.end + 20).replace(/\s+/g, ' ')}»`);
    if (SHELL_DELETE_DECKS.test(cmd)) return deny('decks/ 아래를 지우는 명령은 되돌릴 수 없어 막습니다. 사용자에게 무엇을 왜 지울지 확인받고, 사용자가 직접 실행하게 하세요.');
    if (SHELL_ANSWERS.test(cmd)) return deny('작업 화면은 사용자가 답하는 자리라 셸로 열거나 답을 보내지 않습니다. 물을 것은 AskUserQuestion으로 물으세요.');
    return;
  }
  const raw = ti.file_path || ti.notebook_path || '';
  if (!raw) return;
  const file = path.resolve(raw);
  const parts = file.split(/[/\\]/);
  const base = path.basename(file);
  const inDeck = parts.includes('decks') || parts.includes('examples');
  if (inDeck && base === 'progress.json') return deny('progress.json은 직접 고치지 않습니다. deck done N [--confirm] · reopen N --reason · wait · received · note를 쓰세요.');
  if (inDeck && base === 'feedback.jsonl') return deny('피드백 원장은 추가만 합니다. deck feedback add|close|reject를 쓰세요.');
  if (inDeck && base === 'feedback.md') return deny('feedback.md는 원장에서 만든 보기 파일입니다. deck feedback을 쓰세요.');
  if (inDeck && base === 'auto-report.json') return deny('auto-report.json은 deck check가 쓴 검사 결과입니다. 03_spec/deck.yaml을 고치고 deck render로 다시 검사하세요.');
  if (inDeck && base === 'chat.jsonl') return deny('05_qa/chat.jsonl은 작업 화면 대화 기록입니다(작업 화면 서버만 씁니다). 사용자에게 할 말은 그냥 쓰면 화면 대화창에 보입니다.');
  if (inDeck && parts.includes('05_qa') && parts.includes('review')) return deny('05_qa/review/는 사용자가 작업 화면에서 남긴 답입니다. 고치지 말고 deck story apply · draft apply · edit apply · import apply · feedback import로 옮기세요.');
  if (inDeck && parts.includes('00_inbox') && (['Edit', 'MultiEdit'].includes(tool) || (tool === 'Write' && fs.existsSync(file)))) {
    return deny(`00_inbox/의 받은 자료는 원본 그대로 둡니다(${base}). 가공한 것은 새 파일로(01_research/notes/ 등) 만드세요.`);
  }
  if (inDeck && parts.at(-2) === 'brand' && /^template\.(yaml|pptx)$/.test(base)) return deny('brand/template.*은 deck template이 회사 양식에서 만든 파일입니다. 양식을 바꾸려면 deck template <회사 PPTX> <덱>을 다시 돌리고, 덱 내용은 03_spec/deck.yaml에서 고치세요.');
  if (inDeck && parts.includes('04_out')) return deny(`04_out/은 엔진 산출물입니다(${base}). 03_spec/deck.yaml을 고치고 deck render(작업본에 덮어씀) → 보여 줄 때만 deck snapshot으로 판을 고정하세요.`);
  if (parts.includes('vendor') && parts.includes('engine')) return deny('engine/vendor/는 공식 pptx 스킬을 수정 없이 쓰는 벤더 폴더입니다(SOURCE.md). 필요한 동작은 engine/src/에 따로 만드세요.');
}

main();
