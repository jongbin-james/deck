// deck.yaml 읽기와 스키마 검사. 패턴마다 필요한 칸은 패턴 등록부에서 만든다(정본은 패턴 코드).
import fs from 'node:fs';
import * as yaml from 'js-yaml';
import Ajv2019 from 'ajv/dist/2019.js';
import { LOOKS, SIZES, GENRES } from './tokens.js';
import { briefChoices } from './intake.js';
import { PATTERNS, COMMON_FIELDS } from './patterns/index.js';

export function deckSchema() {
  // 모르는 칸은 패턴마다 then 안에서 additionalProperties로 막는다(공통 칸 + 그 패턴 칸).
  // unevaluatedProperties는 ajv가 장 사이에 평가 결과를 흘려 앞 장 패턴의 칸을 뒤 장에서 통과시켰다(backlog #93)
  const slide = {
    type: 'object',
    required: ['id', 'pattern'],
    properties: { ...COMMON_FIELDS },
    allOf: Object.values(PATTERNS).map((p) => ({
      if: { properties: { pattern: { const: p.name } }, required: ['pattern'] },
      then: {
        required: [...(p.auto ? [] : ['title']), ...(p.schema.required || [])],
        properties: { ...COMMON_FIELDS, ...(p.schema.properties || {}) },
        additionalProperties: false,
      },
    })),
  };
  return {
    type: 'object',
    required: ['deck', 'slides'],
    additionalProperties: false,
    properties: {
      deck: {
        type: 'object',
        required: ['title', 'mode'],
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          type: { type: 'string' },
          genre: { enum: GENRES }, // 장르(design/genres) — 비우면 type에서(ir · product → pitch, training → training, 그 밖 report)
          mode: { enum: briefChoices('mode') },
          accent: { type: 'string', pattern: '^#?[0-9A-Fa-f]{6}$' },
          accentSoft: { type: 'string', pattern: '^#?[0-9A-Fa-f]{6}$' },
          look: { enum: LOOKS }, // 모습(design/looks) — 브리프 look을 따른다. 비우면 base
          fonts: { type: 'object' },
          company: { type: 'string' },
          author: { type: 'string' },
          language: { type: 'string' },
          density: { enum: ['standard', 'dense'] },
          head: { enum: ['auto', 'fixed'] }, // 본문 시작선 — auto(기본) = 본문 장 머리가 모두 짧으면 grid.content-lift만큼 올림, fixed = 늘 같은 자리(DS-30)
          size: { enum: SIZES }, // 슬라이드 크기(design/base.yaml sizes) — 브리프 size를 따른다 // dense = 조밀 읽기형(DESIGN.md §4.2) — read 모드에서만
          citations: { enum: briefChoices('citations') }, // chapter = 「챕터-순번」 위첨자 + 출처 표 · footer = 장 아래 출처 줄 · none = 화면에 표기 안 함(사실 연결은 그대로 검사)
          logo: { type: 'string' }, // 표지 · 맺음 장 로고(DS-37) — 브리프 brand.logo 경로
          'logo-dark': { type: 'string' }, // 어두운 맺음 · 간지 장용 밝은 로고(선택)
          template: { type: 'string' }, // 회사 양식(bin/deck template이 만든 brand/template.yaml) — 그 마스터 · 레이아웃 위에 만든다
          titles: { enum: ['phrase', 'sentence'] }, // 제목 체계(CP-01) — 비우면 phrase(핵심구 제목 + 주장 부제). sentence = 새 체계 전 덱(주장 문장 제목)
        },
      },
      slides: { type: 'array', minItems: 1, items: slide },
    },
  };
}

let validator = null;
function getValidator() {
  if (!validator) {
    const ajv = new Ajv2019({ allErrors: true, strict: false });
    validator = ajv.compile(deckSchema());
  }
  return validator;
}

function korean(err, spec) {
  const m = err.instancePath.match(/^\/slides\/(\d+)/);
  const where = m ? `${Number(m[1]) + 1}번 장(${spec.slides?.[m[1]]?.id || '?'})` : 'deck';
  const at = err.instancePath.replace(/^\/slides\/\d+/, '') || '/';
  const p = err.params || {};
  switch (err.keyword) {
    case 'required': return `${where} ${at}: 필수 칸 없음 — ${p.missingProperty}`;
    case 'unevaluatedProperties':
    case 'additionalProperties': return `${where} ${at}: 모르는 칸 — ${p.unevaluatedProperty || p.additionalProperty}(오타이거나 이 패턴에 없는 칸)`;
    case 'enum': return `${where} ${at}: 허용 값이 아님 — ${(p.allowedValues || []).join(' | ')}`;
    case 'type': return `${where} ${at}: 형식이 다름 — ${p.type} 이어야 함`;
    case 'minItems': return `${where} ${at}: 항목이 ${p.limit}개 이상이어야 함`;
    case 'maxItems': return `${where} ${at}: 항목이 ${p.limit}개 이하여야 함`;
    case 'pattern': return `${where} ${at}: 형식이 다름 — ${p.pattern}`;
    case 'minimum':
    case 'maximum': return `${where} ${at}: 범위 밖 — ${err.message}`;
    case 'if': return null; // 하위 오류가 따로 나온다
    default: return `${where} ${at}: ${err.message}`;
  }
}

/**
 * 따옴표 없는 쉼표로 잘린 글 — `{ desc: 6월에는 4,100만 원 }`을 YAML은 「6월에는 4」와 빈 칸 「100만 원」으로 읽고 알리지 않는다.
 * 흐름 표기 안에서만 본다: 중괄호 속 「이름: 값」이 아닌 조각 · 대괄호 속 천 단위 쉼표. 줄 표기에서 일부러 비운 칸(`반품 시간:`)은 건드리지 않는다.
 * → 문장[]
 */
export function commaSplits(text) {
  const out = [];
  let id = '';
  let open = []; // 열린 괄호마다 { c: 괄호, prev: 앞 조각, buf: 지금 조각 }
  const end = (f) => {
    const now = f.buf.trim();
    if (f.prev && now) {
      const cut = f.c === '{' ? !/:(\s|$)/.test(now) : /\d$/.test(f.prev) && /^\d{3}\s?[가-힣%]/.test(now) && !/^\s/.test(f.buf);
      if (cut) {
        const before = f.prev.replace(/^[\w-]+:\s*/, '');
        out.push(`${id ? `${id}: ` : ''}쉼표에서 글이 잘립니다 — 「${before}${/^\s/.test(f.buf) ? ', ' : ','}${now}」처럼 쉼표가 든 글은 큰따옴표로 감싸세요`);
      }
    }
    f.prev = now || f.prev;
    f.buf = '';
  };
  for (const line of text.split('\n')) {
    id = line.match(/^\s*-\s*(?:\{\s*)?id:\s*["']?([\w-]+)/)?.[1] || id;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      const f = open.at(-1);
      const fresh = f ? /(?:^|:)\s*$/.test(f.buf) : /(?:^|:\s|-\s)\s*$/.test(line.slice(0, i)); // 값이 시작하는 자리
      if ((c === '"' || c === "'") && fresh) {
        const m = /^"(?:[^"\\]|\\.)*"|^'(?:[^']|'')*'/.exec(line.slice(i));
        if (!m) break; // 여러 줄 따옴표 — 이 줄은 여기까지
        if (f) f.buf += m[0];
        i += m[0].length - 1;
      } else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) break;
      else if ((c === '{' || c === '[') && fresh) open.push({ c, prev: '', buf: '' });
      else if (f && c === ',') end(f);
      else if (f && c === (f.c === '{' ? '}' : ']')) {
        end(f);
        open.pop();
        if (open.length) open.at(-1).buf += '…'; // 안쪽 묶음은 값 하나로 친다
      } else if (f) f.buf += c;
    }
    const f = open.at(-1);
    if (f) f.buf += ' ';
  }
  return out;
}

/** deck.yaml → { spec, errors[] } */
export function loadSpec(file) {
  const text = fs.readFileSync(file, 'utf8');
  return checkSpec(yaml.load(text), commaSplits(text));
}

/** 이미 읽은 spec 검사 → { spec, errors[] } */
export function checkSpec(spec, errors = []) {
  const validate = getValidator();
  if (!validate(spec)) {
    for (const e of validate.errors) {
      const msg = korean(e, spec);
      if (msg && !errors.includes(msg)) errors.push(msg);
    }
  }
  const seen = new Set();
  for (const s of spec?.slides || []) {
    if (seen.has(s.id)) errors.push(`장 ID 중복: ${s.id}`);
    seen.add(s.id);
  }
  return { spec, errors };
}
