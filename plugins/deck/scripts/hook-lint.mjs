#!/usr/bin/env node
// PostToolUse(Write|Edit|MultiEdit) — 저장한 파일 하나만 `deck lint`로 본다.
//
// - 대상: decks/·examples/ 안의 brief.md · 02_story/storyline.md · 03_spec/*.yaml · 01_research/facts|sources(.yaml|/*.yaml)
// - 직전 기준선(덱 폴더 .lint-baseline.json)에 없던 오류가 생기면 exit 2로 알린다 — 병렬 researcher가
//   서로의 미완성 파일 때문에 막히지 않도록 다른 파일은 보지 않는다
// - 이전부터 있던 오류·주의는 막지 않고 맥락으로만 알린다. 필수 칸이 다 찼는지는 `deck done`이 본다
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deny, readPayload } from './_deckutil.mjs';

// 엔진은 이 스크립트 옆 폴더에서 찾는다(CLAUDE_PROJECT_DIR와 무관하게)
const ENGINE_CLI = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'engine', 'src', 'cli.js');
const TARGET = /(?:^|\/)(?:decks|examples)\/.+\/(?:brief\.md|02_story\/storyline\.md|03_spec\/[^/]+\.ya?ml|01_research\/(?:facts|sources)(?:\.yaml|\/[^/]+\.ya?ml))$/;

function deckRoot(file) {
  let d = path.dirname(file);
  for (let i = 0; i < 4; i++) {
    if (['progress.json', 'brief.md', '03_spec'].some((x) => fs.existsSync(path.join(d, x)))) return d;
    d = path.dirname(d);
  }
  return path.dirname(file);
}

const context = (msg) => console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: msg } }));

function main() {
  const payload = readPayload();
  const raw = payload?.tool_input?.file_path;
  if (!raw) return;
  const file = path.resolve(raw);
  if (!TARGET.test(file.split(path.sep).join('/')) || !fs.existsSync(file)) return;
  let res;
  try {
    const r = spawnSync(process.execPath, [ENGINE_CLI, 'lint', file, '--json'], { encoding: 'utf8', timeout: 80000 });
    res = JSON.parse(r.stdout);
  } catch (e) {
    return context(`deck lint 실행 실패: ${e.message}`); // 린트 자체가 실패하면 막지 않는다
  }
  const items = res.items || [];
  const key = (i) => `${i.rule}|${i.where}|${i.msg}`;
  const root = deckRoot(file);
  const baseFile = path.join(root, '.lint-baseline.json');
  let baseline = {};
  try {
    baseline = JSON.parse(fs.readFileSync(baseFile, 'utf8'));
  } catch {}
  const rel = path.relative(root, file);
  const before = new Set(baseline[rel] || []);
  const errors = items.filter((i) => i.level === 'error');
  const fresh = errors.filter((i) => !before.has(key(i)));
  baseline[rel] = errors.map(key);
  try {
    fs.writeFileSync(baseFile, JSON.stringify(baseline, null, 1));
  } catch {}
  const fmt = (i) => `[${i.rule}] ${i.where} ${i.msg}`;
  if (fresh.length) {
    const lines = [`deck lint — ${rel}에 새 오류 ${fresh.length}건(규칙 정본: deck lint --rules):`, ...fresh.slice(0, 12).map((i) => `  ${fmt(i)}`)];
    if (fresh.length > 12) lines.push(`  … 외 ${fresh.length - 12}건 — deck lint ${rel}`);
    return deny(lines.join('\n'));
  }
  if (items.length) {
    const warns = items.filter((i) => i.level === 'warn');
    context(`deck lint — ${rel}: 이전부터 있던 오류 ${errors.length} · 주의 ${warns.length}. ${[...errors, ...warns].slice(0, 6).map(fmt).join(' / ')}`);
  }
}

main();
