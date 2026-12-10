#!/usr/bin/env node
// PreToolUse(WebSearch|WebFetch) — 진행 중인 덱 brief의 confidential_terms가 검색어·URL·프롬프트에 있으면 막는다.
// 미공개 회사명·제품명·수치가 검색 서비스로 나가면 되돌릴 수 없다. 서브에이전트의 호출에도 적용된다.
import fs from 'node:fs';
import path from 'node:path';
import { deckDirs, deny, frontmatterList, loadProgress, nfc, openStage, readPayload } from './_deckutil.mjs';

function terms() {
  const out = [];
  for (const d of deckDirs()) {
    const data = loadProgress(d);
    if (data && !openStage(data)) continue; // 끝난 덱은 제외
    let text = '';
    try {
      text = fs.readFileSync(path.join(d, 'brief.md'), 'utf8');
    } catch {
      continue;
    }
    for (const t of frontmatterList(text, 'confidential_terms')) if (t.trim().length >= 2) out.push({ low: nfc(t).toLowerCase(), orig: t, deck: path.basename(d) });
  }
  return out;
}

function* strings(v) {
  if (typeof v === 'string') yield v;
  else if (Array.isArray(v)) for (const x of v) yield* strings(x);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) yield* strings(x);
}

const payload = readPayload();
if (payload) {
  const hay = nfc([...strings(payload.tool_input || {})].join(' ')).toLowerCase();
  const hit = terms().find((t) => hay.includes(t.low));
  if (hit) deny(`검색 금지어 「${hit.orig}」가 들어 있습니다(덱 ${hit.deck}의 brief.confidential_terms). 미공개 정보는 웹 검색·조회로 보내지 않습니다. 일반 용어(업종·지역·규모)로 바꿔 다시 하세요.`);
}
