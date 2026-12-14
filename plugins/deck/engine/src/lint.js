// deck lint — 저장한 파일 하나 또는 덱 전체를 규칙으로 검사한다.
// 규칙 ID는 정본 원자를 그대로 쓴다: AT·DS(DESIGN.md) · CP(slide-copy-ko) · SL(deck-storyline) · RS(deck-research).
// 문장의 좋고 나쁨은 비평(story-critic·design-critic)이 보고, 여기서는 기계로 확실히 잡을 수 있는 것만 본다.
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { LOOKS, SIZES, loadTokens, readFrontmatter, genreOf } from './tokens.js';
import { loadTemplate } from './template.js';
import { makeGrid } from './grid.js';
import { commaSplits, loadSpec } from './spec.js';
import { layoutText, factRefs, plainText } from './text.js';
import { PATTERNS, slideCharts, slideTables } from './patterns/index.js';
import { panelSignature, panelsTextOnly } from './patterns/panels.js';
import { leadLines } from './patterns/common.js';
import { factsCheck, FACT_TYPES } from './progress.js';
import { briefChoices, quickMax } from './intake.js';
import { checkStepIcons } from './icons.js';
import { chartFacts, matchChartFacts } from './charts.js';
import { parseStoryline, parseLink, isBody, flowGaps, NOT_BODY, RELATIONS, SPINE_MIN_BODY } from './story.js';

export { parseStoryline };

// ── 규칙 표(정본: `deck lint --rules`) ───────────────────
export const RULES = [
  { id: 'SPEC', on: 'deck.yaml', level: 'error', what: 'deck.yaml 스키마(패턴별 필수 칸·허용 칸) · 따옴표 없는 쉼표에서 잘린 글' },
  { id: 'CP-01', on: 'deck.yaml · storyline', level: 'error', what: '제목: 마침표 없음 · 2줄 이내(엔진 측정, 오류). 핵심구 체계(기본): 2줄이면 주의 · 종결 어미(~니다 · ~다)로 끝나면 주의. deck.titles: sentence: 부제가 있는데 2줄이면 주의 · 덱 안 종결 어미 섞임은 주의' },
  { id: 'CP-02', on: 'deck.yaml · storyline', level: 'error', what: '부제가 제목을 되풀이(어절 40% 넘게 겹침, 오류 — AT-17과 같은 검사) · 핵심구 체계에서 본문 장 부제 없음(주의)' },
  { id: 'CP-03', on: 'deck.yaml · storyline', level: 'error', what: '숫자 표기: 「74 %」처럼 %·배 앞 띄움(오류), 「3200억원」처럼 쉼표·「억 원」 띄어쓰기 빠짐(주의)' },
  { id: 'CP-05', on: 'deck.yaml · storyline', level: 'error', what: '「X가 아니라 Y」「단순한 X를 넘어」 구문' },
  { id: 'AT-05', on: 'deck.yaml · storyline', level: 'error', what: '제목 강조 남용: **…** 구절이 둘 이상 · 제목 글자의 3분의 1 초과 · 짝이 안 맞는 **' },
  { id: 'AT-06', on: 'deck.yaml', level: 'error', what: '대문자 눈썹 라벨(「MARKET SIZE」 같은 ALL-CAPS 여러 단어)' },
  { id: 'AT-13', on: 'deck.yaml', level: 'warn', what: '순서가 아닌 내용에 01/02/03 번호(flow·cycle 밖)' },
  { id: 'AT-14', on: 'deck.yaml · storyline', level: 'error', what: '이모지·장식 기호(✓★●▶ 등)' },
  { id: 'AT-15', on: 'deck.yaml · storyline', level: 'error', what: '상투어 · 대시(—, 띄운 -)' },
  { id: 'AT-16', on: 'deck.yaml', level: 'warn', what: '본문 장의 숫자인데 그 장에 사실 참조가 없음' },
  { id: 'AT-18', on: 'deck.yaml · storyline', level: 'error', what: '템플릿 기호: 「A · B · C」 메타 줄, 「→」' },
  { id: 'AT-24', on: 'deck.yaml', level: 'warn', what: '같은 패턴이 4장 이상 연속(3장 초과) · panels는 같은 배치 서명(layout + 칸 구성 요소)이 3장 연속' },
  { id: 'AT-26', on: 'deck.yaml', level: 'warn', what: '본문 장 8장 이상인 덱에서 같은 뼈대(패턴 · 숫자 띠 · 아래 칸)가 본문 장의 25% 초과 · 핵심 문장 띠(takeaway)가 본문 장의 30% 초과' },
  { id: 'DS-45', on: 'deck.yaml', level: 'warn', what: '숫자 띠(kpis)가 4장 이상 연속(패턴이 달라도) · 띠 값이 단계 수(단위 「단계」)나 연도(19xx · 20xx와 단위 「년」)' },
  { id: 'DV-13', on: 'deck.yaml', level: 'error', what: '카드·도식 아이콘: Lucide에 없는 이름 · 일부 항목에만 · 항목끼리 같은 아이콘' },
  { id: 'DS-01', on: 'deck.yaml', level: 'warn', what: '이유 없는 강조 — 카드 · 흐름 · 계단 · 타임라인 · 비교 · 칸 배치에서 강조한 항목을 제목(가리키지 않으면 부제)이 다른 항목보다 더 가리키지 않음(같은 층위 나열에 한 항목만 강조)' },
  { id: 'DS-40', on: 'deck.yaml', level: 'warn', what: '표만 있는 장(강조 행·강조 열·aside·takeaway 없음) · 글 · 목록 칸만 있는 panels(숫자 띠 없음) — 시각 중심 없음(AT-25)' },
  { id: 'DS-42', on: 'deck.yaml', level: 'warn', what: '글 문단(note)이 장당 상한 초과(기본 2 · 교육 장르 3) · 피치 장르의 요점 상자(points). 빌드: 피치 장르 카드 설명 2줄 이상' },
  { id: 'AT-04', on: 'deck.yaml', level: 'warn', what: 'deck.accent가 브리프의 강조색과 다름(강조색은 착수 때 정함)' },
  { id: 'AT-22', on: 'deck.yaml', level: 'error', what: '쓸 수 없는 제목 서체(이 PC에 없거나 600 굵기가 없음)' },
  { id: 'DS-30', on: 'deck.yaml · storyline', level: 'error', what: '부제 줄 수가 한도를 넘음(제목 1줄이면 2줄, 2줄이면 1줄 — DS-12) · 머리(라벨·제목·부제)가 본문 시작선을 침범(엔진 측정)' },
  { id: 'RS-01', on: 'deck.yaml · storyline · facts', level: 'error', what: 'facts.yaml에 없는 사실 ID를 참조 · 사실에 출처 없음' },
  { id: 'RS-11', on: 'facts', level: 'error', what: '자료 집계(derived) 사실에 calc 또는 locator가 없음' },
  { id: 'RS-02', on: 'deck.yaml', level: 'error', what: '차트 값 ≠ 연결한 사실의 값 — 사실 value가 목록이면 개수 · 순서 · 값이 모두 같아야 하고, 값 하나면 계열 안에 그 값이 있으면 된다. 단위도 사실 그대로(백만 원을 만 원으로 바꾸려면 사실부터)' },
  { id: 'SL-05', on: 'storyline', level: 'warn', what: '두 본문 장의 제목 + 부제 어절이 60% 넘게 겹침(같은 주장을 두 번 — 합칠 후보)' },
  { id: 'SL-10', on: 'storyline', level: 'warn', what: `본문 ${SPINE_MIN_BODY}장 이상인데 「## 줄거리」 없음 · 섹션이 2~6개 밖 · 섹션 주장이 비었거나 라벨 · 빈 요약(「현황」 「주요 …」 「세 가지 …로」) · 장의 섹션이 줄거리에 없음 · 쓰는 장이 없는 줄거리 섹션 · 한 섹션이 끊겼다 다시 나옴` },
  { id: 'SL-11', on: 'storyline', level: 'warn', what: '본문 장에 목표 없음 · 목표가 소개 · 설명 · 보여 줌으로 끝남 · 근거 사실 8개 초과 · 메모 300자 초과(사실 정합 판단은 02_story/decisions.md)' },
  { id: 'SL-12', on: 'storyline', level: 'warn', what: `본문 장(본문 첫 장 제외)에 잇기 없음 · 잇기 첫 낱말이 관계어(${RELATIONS.join(' · ')})가 아님` },
  { id: 'SL-09', on: 'storyline', level: 'warn', what: '본문 장 수(표지 · 목차 · 간지 · 진술 · 맺음 · 출처 장 제외)가 brief.length(「내외」)와 20% 넘게 다름' },
  { id: 'DS-34', on: 'deck.yaml', level: 'error', what: 'deck.density · deck.look · 장르(deck.type · genre) · 제목 서체 · 회사 양식(deck.template)이 브리프와 다름' },
  { id: 'DS-35', on: 'deck.yaml', level: 'warn', what: '출처 위첨자가 숫자 · 부호 · % 뒤, 숫자 · 한 글자 단위 앞, 낱말 가운데, 숫자 + 단위 뒤 문장 중간에 붙음(「6.7²⁻¹」 「18%⁵⁻²」 「PLT⁵⁻¹는」 「9일⁵⁻⁴ 만에」 — 표 칸 제외)' },
  { id: 'SIZE', on: 'deck.yaml', level: 'error', what: 'deck.size가 브리프 size와 다름(슬라이드 크기는 브리프를 따른다)' },
  { id: 'DS-36', on: 'brief.md', level: 'warn', what: 'size a4(출력 · 제출용)인데 mode present(발표형)' },
  { id: 'DS-37', on: 'deck.yaml', level: 'warn', what: '브리프에 로고(brand.logo)가 있는데 deck.logo가 비었음 · deck.logo · logo-dark 파일이 없음' },
  { id: 'DV-09', on: 'deck.yaml', level: 'warn', what: 'deck.citations가 브리프 citations(출처 표기)와 다름 — 비운 deck.citations는 footer로 본다' },
  { id: 'BRIEF', on: 'brief.md', level: 'error', what: '앞머리 형식(mode · size · research · citations · effort(작업 깊이) · look(모습) · flow(확인 방식) · brand.accent hex · brand.logo 파일(PNG · JPG, 있는 파일) · brand.template 파일 · confidential_terms 목록)' },
];

const SKELETON = { minBody: 8, maxShare: 0.25, maxBand: 0.3 }; // AT-26 기준 — DESIGN.md AT-26과 같다

// ── 문안 검사 재료 ──────────────────────────────────────
const EMOJI = /[\p{Extended_Pictographic}✀-➿⭐■-◿☀-⛿]/gu; // 화살표는 AT-18에서 따로 본다
const EMOJI_OK = new Set(['©', '®', '™']);
const ARROW = /[→⇒➔➜]/;
const CLICHE = [
  '혁신적', '획기적', '게임 체인저', '게임체인저', '패러다임', '새로운 지평', '한 차원 높은', '극대화', '원활한', '원활하게',
  '시너지', '원스톱', '퀀텀 점프', '무한한 가능성', '새로운 시대를 열', '미래를 여는', '미래를 선도', '최적의 솔루션', '토탈 솔루션',
];
const NOT_BUT = /(?:[이가]\s*아니라|단순한\s+\S+(?:을|를)?\s*넘어|뿐만\s*아니라\s*\S+까지도)/;
const META_DOTS = /\S\s·\s\S.*\s·\s\S/; // 띄운 가운뎃점이 두 번 이상: 메타 줄
const CAPS_EYEBROW = /^[A-Z][A-Z0-9&'’\-]+(?:\s+[A-Z0-9&'’\-]+)+$/;
const FAKE_NUM = /^0\d(?:[.)\s]|$)/;
const PARTICLE = /(?:으로|에서|에게|까지|부터|보다|처럼|이며|이고|이나|라는|하는|했다|합니다|입니다|습니다|ㅂ니다|은|는|이|가|을|를|의|에|로|와|과|도|만|다)$/;
const FIELD_SKIP = new Set(['id', 'pattern', 'photo', 'path', 'logo', 'fact', 'facts', 'footnotes', 'notes', 'highlight', 'type', 'align', 'format', 'mode', 'accent', 'width', 'dark', 'labels', 'fonts', 'number', 'icon', 'tone', 'shape', 'src', 'layout', 'fit', 'role', 'direction', 'scale', 'start', 'end', 'at']); // icon = Lucide 이름(문안 아님, DV-13이 따로 본다) · shape = stack 모양(layers · pyramid)
const POSITION = /^(left|right|top|bottom|center|auto|none)$/;

const stem = (w) => w.replace(/[.,!?'"“”‘’()[\]{}:;]/g, '').replace(PARTICLE, '');
function overlap(title, lead) {
  const T = new Set(plainText(title).split(/\s+/).map(stem).filter((w) => w.length > 0));
  const L = plainText(lead).split(/\s+/).map(stem).filter((w) => w.length > 0);
  if (!L.length) return 0;
  return L.filter((w) => T.has(w)).length / L.length;
}
/** 제목 강조(AT-05): **…** 한 구절만, 제목 글자(공백 제외)의 3분의 1 이하. 문제가 없으면 null */
function titleEmphasis(s) {
  const marks = (s.match(/\*\*/g) || []).length;
  if (!marks) return null;
  if (marks % 2) return '「**」 짝이 맞지 않습니다';
  const phrases = [...s.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]);
  if (phrases.length !== 1) return `강조 구절이 ${phrases.length}곳입니다 — 제목당 한 구절만`;
  const len = (x) => plainText(x).replace(/\s/g, '').length;
  const ratio = len(phrases[0]) / Math.max(1, len(s));
  if (ratio > 1 / 3) return `강조 구절이 제목의 ${Math.round(ratio * 100)}%입니다 — 3분의 1 이하, 주장의 핵심어(숫자·결론어)만`;
  return null;
}
function ending(title) {
  const t = plainText(title).trim();
  if (/(습니다|ㅂ니다|니다)$/.test(t)) return '합쇼체(~니다)';
  if (/다$/.test(t)) return '평서체(~다)';
  return '명사형';
}

// 규격 번호(ISO 14001 · IEC 62368-1 · ISO/IEC 27001:2022)는 수량이 아니라 이름이다 — 천 단위 쉼표 검사에서 뺀다.
// 이어 쓴 번호(「ISO 9001, 14001 인증」 「14001과 45001은」)도 뺀다. 「ISO 14001, 12000건」의 12000은 뒤가 단위라 계속 걸린다
const STANDARD_NO = /(?:ISO|IEC)(?:\/[A-Z]+)*[ -]?\d{4,5}(?::\d{4})?(?:\s?(?:,|·|와|과|및)\s?\d{4,5}(?::\d{4})?(?=[와과을를은는이가의로]|\s*(?:[,·)]|$|인증|규격)))*/g;

/** 문자열 하나에 문안 규칙 적용 */
function copyRules(str, where, add, { isTitle = false } = {}) {
  const s = String(str);
  const emo = (s.match(EMOJI) || []).filter((c) => !EMOJI_OK.has(c));
  if (emo.length) add('error', 'AT-14', where, `이모지·장식 기호: 「${emo[0]}」`);
  if (ARROW.test(s)) add('error', 'AT-18', where, '「→」 대신 문장으로 잇습니다');
  if (/—/.test(s) || /\s[–-]\s/.test(s)) add('error', 'AT-15', where, '대시로 잇지 않습니다 — 문장을 나누거나 쉼표·조사로');
  else if (/\d–\d/.test(s)) add('warn', 'CP-03', where, '범위는 물결표(~)로 씁니다(2027~2031년)');
  for (const c of CLICHE) if (s.includes(c)) add('error', 'AT-15', where, `상투어 「${c}」 — 구체적인 사실이나 동사로`);
  if (NOT_BUT.test(s)) add('error', 'CP-05', where, `「${s.match(NOT_BUT)[0]}」 구문 — 주장만 바로 씁니다`);
  if (META_DOTS.test(s)) add('error', 'AT-18', where, '띄운 가운뎃점으로 나열한 메타 줄 — 문장이나 표로');
  if (/\d\s+(%|배(?![가-힣]))/.test(s)) add('error', 'CP-03', where, '%·배는 숫자에 붙여 씁니다(74%, 2배)');
  if (/\d(?:억|조|만)원/.test(s)) add('warn', 'CP-03', where, '「억 원」처럼 원은 띄어 씁니다');
  if (/(?<![\d,.])\d{5,}(?![\d,])/.test(s.replace(/\[\^[^\]]+\]/g, '').replace(STANDARD_NO, ''))) add('warn', 'CP-03', where, '다섯 자리 이상 숫자는 천 단위 쉼표를 씁니다');
  if (isTitle) {
    const em = titleEmphasis(s);
    if (em) add('error', 'AT-05', where, `제목 강조: ${em}`);
    if (/[.。]\s*$/.test(plainText(s))) add('error', 'CP-01', where, '제목 끝에 마침표를 찍지 않습니다');
  }
}

const CITE = String.raw`\[\^F-[^\]]+\]`;
const CITE_GLUED = new RegExp(
  String.raw`[0-9+\-−%]` + CITE +
  '|' + CITE + String.raw`(?:[0-9]|,\s?[0-9]|[가-힣]|\s[일월년명개배곳회대건평](?=\s|$|[,.)]))` +
  '|' + String.raw`[0-9][0-9,.]*\s?[가-힣A-Za-z]{1,3}` + CITE + String.raw`(?=\s+[가-힣])`,
);

function walkStrings(obj, keyPath, fn) {
  if (obj == null) return;
  if (typeof obj === 'string') return fn(obj, keyPath);
  if (Array.isArray(obj)) return obj.forEach((v, i) => walkStrings(v, `${keyPath}[${i}]`, fn));
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (FIELD_SKIP.has(k)) continue;
      walkStrings(v, keyPath ? `${keyPath}.${k}` : k, fn);
    }
  }
}

function deckOf(file) {
  let d = path.dirname(path.resolve(file));
  for (let i = 0; i < 4; i++) {
    if (fs.existsSync(path.join(d, 'progress.json')) || fs.existsSync(path.join(d, 'brief.md')) || fs.existsSync(path.join(d, '03_spec'))) return d;
    d = path.dirname(d);
  }
  return null;
}
const readYaml = (f) => (fs.existsSync(f) ? yaml.load(fs.readFileSync(f, 'utf8')) || [] : []);
function factMap(deck) {
  const list = deck ? readYaml(path.join(deck, '01_research', 'facts.yaml')) : [];
  return new Map((Array.isArray(list) ? list : []).map((f) => [String(f.id), f]));
}
function briefOf(deck) {
  try {
    return readFrontmatter(fs.readFileSync(path.join(deck, 'brief.md'), 'utf8')) || {};
  } catch {
    return null;
  }
}

// ── 대상별 검사 ─────────────────────────────────────────
function lintSpec(file, add) {
  const { spec, errors } = loadSpec(file);
  for (const e of errors) add('error', 'SPEC', 'deck.yaml', e);
  if (!spec || errors.length) return;
  const deck = deckOf(file);
  let tokens;
  try {
    tokens = loadTokens({ deck: spec.deck, template: loadTemplate(deck, spec.deck.template) });
  } catch (e) {
    add('error', 'AT-22', 'deck', e.message);
    return;
  }
  const grid = makeGrid(tokens);
  const G = tokens.fm.genre; // 장르(design/genres) — 글 문단 상한 · 요점 상자
  const facts = factMap(deck);
  const brief = deck ? briefOf(deck) : null;
  const briefAccent = brief?.brand?.accent ? String(brief.brand.accent).replace('#', '').toUpperCase() : '';
  if (spec.deck.accent && String(spec.deck.accent).replace('#', '').toUpperCase() !== briefAccent) {
    add('warn', 'AT-04', 'deck.accent', `강조색 ${spec.deck.accent}이 브리프(${briefAccent || '비움 = 잉크'})와 다릅니다 — 브리프를 먼저 고칩니다`);
  }
  const briefDensity = brief?.density || 'standard';
  const deckDensity = spec.deck.density || 'standard';
  if (brief && briefDensity !== deckDensity) add('error', 'DS-34', 'deck.density', `deck.density ${deckDensity} ≠ 브리프 density ${briefDensity} — 브리프를 따릅니다`);
  const briefFont = String(brief?.brand?.display_font || '').trim();
  if (briefFont && !spec.deck.fonts?.display) add('warn', 'DS-34', 'deck.fonts', `브리프 제목 서체(${briefFont})가 deck.fonts.display에 없습니다 — fonts: { display: ${briefFont} }`);
  if (brief?.type && genreOf({ type: String(brief.type) }) !== genreOf(spec.deck)) add('error', 'DS-34', 'deck.type', `장르 ${genreOf(spec.deck)} ≠ 브리프 type ${brief.type}의 장르 ${genreOf({ type: String(brief.type) })} — deck.type을 브리프 type으로 옮깁니다`);
  if (brief && (brief.look || 'base') !== (spec.deck.look || 'base')) add('error', 'DS-34', 'deck.look', `deck.look ${spec.deck.look || 'base'} ≠ 브리프 look ${brief.look || 'base'} — 브리프를 따릅니다`);
  const briefTpl = String(brief?.brand?.template || '').trim();
  if (brief && briefTpl !== String(spec.deck.template || '').trim()) add('error', 'DS-34', 'deck.template', briefTpl ? `브리프의 회사 양식(${briefTpl})이 deck.template에 없습니다 — deck: { template: ${briefTpl} }` : `deck.template ${spec.deck.template}이 브리프에 없습니다 — 브리프 brand.template부터 적습니다(bin/deck template)`);
  // DS-37 로고: 브리프 로고는 deck.logo로(표지 · 맺음 장)
  if (brief?.brand?.logo && !spec.deck.logo && !briefTpl) add('warn', 'DS-37', 'deck.logo', `브리프 로고(${brief.brand.logo})가 있는데 deck.logo가 비었습니다 — 표지 · 맺음 장에 로고가 빠집니다`);
  for (const k of ['logo', 'logo-dark']) {
    const f = spec.deck[k];
    if (f && deck && !fs.existsSync(path.isAbsolute(f) ? f : path.join(deck, f))) add('warn', 'DS-37', `deck.${k}`, `로고 파일이 없습니다: ${f} — 덱 폴더 기준 경로(00_inbox/…)`);
  }
  if (brief?.citations) {
    const want = String(brief.citations);
    const got = spec.deck.citations || 'footer';
    if (want !== got) add('warn', 'DV-09', 'deck.citations', `deck.citations ${spec.deck.citations || '(비움 = footer)'} ≠ 브리프 citations ${want} — 브리프를 따릅니다`);
  }
  const briefSize = brief?.size || '16x9';
  const deckSize = spec.deck.size || '16x9';
  if (brief && briefSize !== deckSize) add('error', 'SIZE', 'deck.size', `deck.size ${deckSize} ≠ 브리프 size ${briefSize} — 브리프를 따릅니다`);
  const endings = new Map();
  const titles = spec.deck.titles || 'phrase'; // 제목 체계(CP-01): phrase = 핵심구 제목 + 주장 부제(기본) · sentence = 새 체계 전 덱
  let run = { pattern: null, n: 0, from: null };
  let band = { n: 0, from: null }; // 숫자 띠 연속(DS-45) — 패턴과 상관없이 장 위 같은 자리에 띠가 이어지는 수
  for (const s of spec.slides) {
    const pat = PATTERNS[s.pattern];
    const at = (k) => `${s.id}.${k}`;
    const addS = (level, rule, where, msg) => add(level, rule, where, msg);
    // 문안 전체
    walkStrings(s, '', (str, k) => {
      if (POSITION.test(str)) return;
      copyRules(str, at(k), addS, { isTitle: k === 'title' });
      if (FAKE_NUM.test(str.trim()) && !['flow', 'cycle'].includes(s.pattern)) add('warn', 'AT-13', at(k), '순서가 아닌 내용에 번호를 달지 않습니다');
      // DS-35 출처 위첨자가 앞뒤 글과 붙어 다른 숫자 · 낱말로 읽히는 꼴(표 칸은 위첨자를 안 그리고 단위 줄로 모으므로 뺀다):
      // 숫자 · 부호 · % 바로 뒤(「6.7²⁻¹」 「A+¹⁻³」 「18%⁵⁻²」), 숫자 바로 앞(「¹⁻¹2024」 「기간⁵⁻³, 2020.5」),
      // 낱말 가운데(「PLT⁵⁻¹는」), 한 글자 단위 낱말 바로 앞(「도급사³⁻⁹ 일 투입」), 숫자 + 단위 뒤에서 문장이 이어짐(「9일⁵⁻⁴ 만에」)
      const glued = /(^|\.)rows\[/.test(k) ? null : str.match(CITE_GLUED);
      if (glued) add('warn', 'DS-35', at(k), `출처 번호가 앞뒤 숫자 · 낱말과 붙어 다른 숫자로 읽힙니다(「${glued[0]}」) — 어구나 문장 끝으로 옮깁니다`);
    });
    if (s.section && CAPS_EYEBROW.test(s.section)) add('error', 'AT-06', at('section'), '섹션 이름을 대문자 눈썹으로 쓰지 않습니다');
    // 제목·부제 측정
    let titleLines = 1;
    const bodyHead = pat.chrome && !pat.auto && !['sources', 'agenda'].includes(s.pattern); // 핵심구 제목 + 주장 부제를 쓰는 본문 장
    if (s.title && !pat.auto) {
      const frame = !pat.chrome;
      const l = layoutText(tokens, { role: frame ? 'cover' : 'title', paras: [s.title], w: frame ? grid.span(0, 10).w : grid.titleW, balance: true, maxLines: 2 });
      titleLines = l.lines;
      if (l.overflow || l.lines > 2) add('error', 'CP-01', at('title'), `제목이 ${l.lines}줄입니다(2줄 이내) — 줄입니다`);
      else if (!frame && titles === 'phrase' && l.lines === 2) add('warn', 'CP-01', at('title'), '제목이 2줄입니다 — 판단만 남긴 핵심구 1줄로 줄이고 수단 · 근거는 부제로 내립니다');
      else if (!frame && titles === 'sentence' && s.lead && l.lines === 2) add('warn', 'CP-01', at('title'), '부제가 있는 장은 제목 1줄을 권합니다 — 주장을 줄이거나 부제를 뺍니다');
      if (bodyHead) {
        const e = ending(s.title);
        if (titles === 'sentence') endings.set(s.id, e);
        else if (e !== '명사형') add('warn', 'CP-01', at('title'), `제목이 문장(${e})으로 끝납니다 — 판단이 담긴 핵심구(명사형)로 줄이고 문장은 부제로 내립니다`);
      }
    }
    if (s.lead) {
      // 본문 장 부제는 body 크기 · ink-2(patterns/common.js header와 같은 역할 · 같은 줄 한도로 잰다)
      const max = leadLines(titleLines);
      const l = layoutText(tokens, { role: 'body', paras: [s.lead], w: grid.contentW, maxLines: max, balance: max > 1 });
      if (l.overflow || l.lines > max) add('error', 'DS-30', at('lead'), `부제가 ${l.lines}줄입니다(${max}줄까지 — 2줄은 제목이 1줄일 때만) — 줄입니다`);
      const ov = overlap(s.title || '', s.lead);
      if (ov > 0.4) add('error', 'CP-02', at('lead'), `부제가 제목과 어절 ${Math.round(ov * 100)}% 겹칩니다 — 제목에 없는 근거 · 수단 · 수치로`);
    } else if (titles === 'phrase' && bodyHead && s.pattern !== 'team') {
      add('warn', 'CP-02', at('lead'), '부제가 없습니다 — 제목(핵심구)을 받치는 주장 문장을 부제로 씁니다');
    }
    // 사실 참조
    const refs = new Set([...(s.footnotes || [])]);
    walkStrings(s, '', (str) => factRefs(str).forEach((r) => refs.add(r)));
    const cf = slideCharts(s).flatMap((c) => chartFacts(c.chart));
    for (const ser of cf) if (ser.fact) refs.add(ser.fact);
    for (const t of slideTables(s)) for (const f of t.table.facts || []) refs.add(f);
    for (const r of refs) if (!facts.has(String(r))) add('error', 'RS-01', s.id, `facts.yaml에 없는 사실 ${r}`);
    for (const c of slideCharts(s)) {
      for (const p of matchChartFacts(c.chart, { lookup: (id) => facts.get(String(id)) }).problems) {
        if (p.kind === 'mismatch') add('error', 'RS-02', at(`chart.${p.name}`), `차트 ${p.msg}`);
      }
    }
    if (pat.chrome && !pat.auto && !['team', 'agenda'].includes(s.pattern) && !refs.size) {
      let has = false;
      walkStrings(s, '', (str, k) => {
        if (k === 'section') return;
        if (/\d/.test(plainText(str).replace(/(19|20)\d{2}년?/g, '').replace(/\bs\d{2}\b/g, ''))) has = true;
      });
      if (has) add('warn', 'AT-16', s.id, '숫자가 있는데 이 장에 사실 참조(fact·footnotes·[^F-xx])가 없습니다');
    }
    // 도식 아이콘(DV-13) — 패턴 build와 같은 검사
    // 새 도식 패턴은 패턴이 자기 아이콘 묶음을 알려 준다(iconGroups) — 같은 목록을 두 곳에 적지 않게
    for (const [k, steps] of [['flow.steps', s.flow?.steps], ['cycle.steps', s.cycle?.steps], ['cards.items', s.cards?.items], ['points', s.points], ...(pat?.iconGroups?.(s) || [])]) {
      if (steps) for (const msg of checkStepIcons(steps).problems) add('error', 'DV-13', at(k), msg);
    }
    // 이유 없는 강조(DS-01) — 같은 층위를 늘어놓은 항목 가운데 하나만 강조했는데 제목 · 부제가 그 항목을 짚지 않음(2026-12-11 사용자 피드백)
    for (const r of reasonlessHighlights(s)) add('warn', 'DS-01', at(r.at), `강조한 항목 「${r.label}」 — 제목 · 부제가 다른 항목보다 더 가리키지 않습니다. 같은 층위를 나열한 장이면 강조를 빼고(highlight 지움), 하나를 짚을 이유가 있으면 제목이나 부제에 그 항목을 씁니다`);
    // 시각 중심(DS-40) · 글 문단 수(DS-42)
    if (s.pattern === 'table' && s.table) {
      const lifted = s.aside || s.takeaway || s.kpis || (s.table.columns || []).some((c) => c.highlight) || (s.table.rows || []).some((r) => r && !Array.isArray(r) && r.strong);
      if (!lifted) add('warn', 'DS-40', s.id, '표만 있는 장 — 강조 행(strong) · 강조 열(columns[].highlight) · 옆 숫자(aside) · 핵심 문장 띠(takeaway)로 핵심 값을 끌어냅니다');
    }
    if (s.pattern === 'panels' && s.panels && panelsTextOnly(s) && !s.kpis) add('warn', 'DS-40', s.id, '글 · 목록 칸만 있는 칸 배치 — 숫자 띠(kpis) · 표 · 차트 · 흐름 · 작은 카드 칸 가운데 하나로 시각 중심을 만듭니다');
    if (Array.isArray(s.note) && s.note.length > G['note-max']) add('warn', 'DS-42', at('note'), `글 문단 ${s.note.length}개 — ${G['note-max']}개까지. 숫자는 카드·차트로 꺼내고, 남는 설명은 발표형이면 notes로 · 읽기형이면 장을 나눕니다`);
    if (s.points && !G.points) add('warn', 'DS-42', at('points'), `${tokens.genre === 'pitch' ? '피치 덱은' : '이 장르는'} 한 장 한 메시지 — 요점 상자 대신 할 말은 발표자 노트(notes)로 옮깁니다`);
    // 숫자 띠(DS-45): 실적 · 비율 · 규모만 — 단계 수 · 연도는 띠 값이 아니다. 띠는 4장 이상 잇지 않는다
    if (Array.isArray(s.kpis)) {
      s.kpis.forEach((k, i) => {
        const v = String(k?.value ?? '').trim();
        const u = String(k?.unit ?? '').trim();
        if (u === '단계') add('warn', 'DS-45', at(`kpis[${i}]`), `숫자 띠 값 「${v}${u}」은 단계 수입니다 — 띠에는 실적 · 비율 · 규모를 두고 단계는 흐름 · 라벨로`);
        else if (/^(19|20)\d{2}$/.test(v) && (u === '년' || u === '')) add('warn', 'DS-45', at(`kpis[${i}]`), `숫자 띠 값 「${v}${u}」은 연도입니다 — 연도는 라벨에 쓰고 띠에는 그해의 실적을 둡니다`);
      });
      band = band.n ? { n: band.n + 1, from: band.from } : { n: 1, from: s.id };
      if (band.n === 4) add('warn', 'DS-45', band.from, `숫자 띠가 ${band.from}부터 4장째 이어집니다 — 숫자 근거가 핵심이 아닌 장은 띠를 빼고 카드 · 차트 강조로`);
    } else band = { n: 0, from: null };
    // 같은 패턴 연속
    // panels는 패턴 이름 대신 배치 서명(layout + 칸 구성 요소)으로 센다 — 같은 서명 3장째에 주의
    const key = s.pattern === 'panels' && s.panels ? `panels ${panelSignature(s)}` : s.pattern;
    const limit = s.pattern === 'panels' ? 3 : 4;
    if (key === run.pattern) run.n += 1;
    else run = { pattern: key, n: 1, from: s.id };
    if (run.n === limit) add('warn', 'AT-24', run.from, s.pattern === 'panels' ? `같은 칸 배치(${panelSignature(s)})가 ${run.from}부터 ${limit}장째 이어집니다 — 배치나 구성 요소를 바꿉니다` : `${s.pattern} 패턴이 ${run.from}부터 4장째 이어집니다 — 구성을 바꿉니다`);
  }
  // AT-26 덱 전체 뼈대 비율 — 연속(AT-24)이 아니어도 같은 뼈대 · 아래 띠가 덱을 덮으면 템플릿처럼 읽힌다(2026-12-10 사용자 피드백)
  const body = spec.slides.filter((s) => PATTERNS[s.pattern]?.chrome && !PATTERNS[s.pattern].auto && !PATTERNS[s.pattern].sparse);
  if (body.length >= SKELETON.minBody) {
    const sig = (s) => [
      s.pattern === 'panels' && s.panels ? `panels(${panelSignature(s)})` : s.pattern,
      s.kpis ? '숫자 띠' : '',
      s.takeaway ? '핵심 문장 띠' : s.points ? '요점 상자' : '',
    ].filter(Boolean).join(' + ');
    const count = new Map();
    for (const s of body) count.set(sig(s), [...(count.get(sig(s)) || []), s.id]);
    const [top, ids] = [...count].sort((p, q) => q[1].length - p[1].length)[0];
    if (ids.length / body.length > SKELETON.maxShare) add('warn', 'AT-26', ids[0], `같은 뼈대(${top})가 본문 ${body.length}장 중 ${ids.length}장(${Math.round((ids.length / body.length) * 100)}%) — ${Math.round(SKELETON.maxShare * 100)}% 이하로 패턴 · 칸 구성 · 아래 칸을 섞습니다(강조는 섞는 수단이 아닙니다 — DS-01)(${ids.slice(0, 6).join(', ')}${ids.length > 6 ? ' …' : ''})`);
    const band = body.filter((s) => s.takeaway);
    if (band.length / body.length > SKELETON.maxBand) add('warn', 'AT-26', band[0].id, `핵심 문장 띠가 본문 ${body.length}장 중 ${band.length}장(${Math.round((band.length / body.length) * 100)}%) — 결론 · 요청 · 조건이 있는 장에만, ${Math.round(SKELETON.maxBand * 100)}% 이하로. 빈칸은 정보로 채웁니다(DS-41)`);
  }
  const kinds = new Set(endings.values());
  if (kinds.size > 1) {
    const by = [...kinds].map((k) => `${k}: ${[...endings].filter(([, v]) => v === k).map(([id]) => id).join(',')}`);
    add('warn', 'CP-01', 'titles', `제목 종결이 섞였습니다 — ${by.join(' / ')}`);
  }
}

// ── 이유 없는 강조(DS-01) ──────────────────────────────
// 강조는 제목(가리키지 않으면 부제)이 그 항목 하나를 짚을 때만 — 단계 설명 · 기능 · 구성 요소 · 상태 종류 같은 나열은 같은 무게로 둔다.
// 항목 이름의 낱말이 제목에 얼마나 나오는지를 견주어, 강조 항목이 다른 항목보다 뚜렷이 짚이지 않으면 주의한다(차트 강조 · 숫자 띠 · 목차 현재 챕터는 따로 본다).
const HL_PARTICLE = /(으로|에서|과|와|의|을|를|은|는|이|가|로|에|도|만)$/;
const HL_MEASURE = /([가-힣])(율|률|액|량)$/; // 재는 말 꼬리 — 제목의 「노쇼 절반 감소」는 「노쇼율」을 짚은 것
const HL_NOTE = /\[\^[^\]]*\]/g; // 각주 표시
const HL_AFTER = /(후|뒤|이후|개선 후|도입 후|after|to-be|목표)\s*$/i; // 바꾼 뒤 · 목표 칸 — 전/후 짝에서 뒤쪽 강조는 이유가 있다
const HL_BEFORE = /(전|이전|기존|현재|before|as-is)\s*$/i;
const plainLabel = (v) => String(v ?? '').replace(HL_NOTE, '').replace(/\*\*/g, '').trim();
function words(label) {
  return plainLabel(label)
    .split(/[\s()（）「」『』\[\],·:/]+/)
    .map((w) => w.replace(/[.]$/, ''))
    .map((w) => (w.length > 2 && HL_PARTICLE.test(w) ? w.replace(HL_PARTICLE, '') : w))
    .map((w) => (w.length > 2 && HL_MEASURE.test(w) ? w.replace(HL_MEASURE, '$1') : w))
    .filter((w) => w.length >= 2 || /^[A-Za-z0-9]$/.test(w));
}
// 낱말이 글에 있나 — 한글은 붙어 나와도(조사) 맞고, 영문 · 숫자는 앞뒤가 다른 영문 · 숫자 · 기호로 이어지지 않을 때만(「A」가 「A+」에 맞지 않게)
function has(text, w) {
  const t = plainLabel(text).toLowerCase();
  const lw = w.toLowerCase();
  if (/[가-힣]/.test(lw) && !/^[0-9]/.test(lw)) return t.replace(/\s+/g, '').includes(lw);
  const esc = lw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9+%.,])${esc}(?![a-z0-9+])`).test(t);
}
const numberOf = (it) => {
  const m = String(it?.value ?? '').replace(/[−–-]/g, '').match(/[0-9][0-9,]*(\.[0-9]+)?/);
  return m ? m[0] : null;
};
// 항목이 글에서 짚였나: 그 항목의 숫자가 글에 있거나, 다른 항목에 없는 낱말이 다른 항목보다 많이 나오면
function pointedIn(text, items, h) {
  if (!text) return false;
  const n = numberOf(items[h]);
  if (n && new RegExp(`(^|[^0-9.,])${n.replace(/[.]/g, '\\.')}(?![0-9])`).test(plainLabel(text))) return true;
  const ws = items.map((it) => words(it.name));
  const own = (i) => ws[i].filter((w) => !ws.some((o, k) => k !== i && o.includes(w)));
  const sc = ws.map((_, i) => own(i).filter((w) => has(text, w)).length);
  return sc[h] > 0 && sc.every((v, i) => i === h || v < sc[h]);
}
export function reasonlessHighlights(s) {
  const groups = [];
  const idx = (h, list) => (typeof h === 'number' && list?.[h] ? h : null);
  const item = (it) => ({ value: it?.value, name: [it?.value != null ? `${it.value}${it.unit || ''}` : '', it?.date ?? it?.year ?? '', it?.label ?? it?.name ?? it?.title ?? ''].filter((x) => x !== '').join(' ') });
  const push = (at, list, h) => {
    if (Array.isArray(list) && list.length >= 2 && h != null) groups.push({ at, items: list.map(item), h });
  };
  push('cards', s.cards?.items, idx(s.cards?.highlight, s.cards?.items));
  push('flow', s.flow?.steps, idx(s.flow?.highlight, s.flow?.steps));
  push('steps', s.steps?.items, idx(s.steps?.highlight, s.steps?.items));
  push('timeline', s.timeline?.items, idx(s.timeline?.highlight, s.timeline?.items));
  if (Array.isArray(s.compare?.columns)) {
    const h = s.compare.columns.findIndex((c) => c?.highlight === true);
    push('compare', s.compare.columns, h >= 0 ? h : null);
  }
  const cells = s.panels?.cells;
  if (Array.isArray(cells)) {
    const titled = cells.filter((c) => c?.title); // 이름 없는 칸(그림 · 글만)은 견줄 항목이 아니다
    const h = titled.findIndex((c) => c.highlight === true);
    push('panels', titled.map((c) => ({ label: c.title })), h >= 0 ? h : null);
    cells.forEach((c, i) => {
      push(`panels.cells[${i}].cards`, c?.cards?.items, idx(c?.cards?.highlight, c?.cards?.items));
      push(`panels.cells[${i}].flow`, c?.flow?.steps, idx(c?.flow?.highlight, c?.flow?.steps));
    });
  }
  const out = [];
  for (const g of groups) {
    const names = g.items.map((it) => plainLabel(it.name));
    const after = HL_AFTER.test(names[g.h].split(/[,(]/)[0]) && names.some((n, i) => i !== g.h && HL_BEFORE.test(n.split(/[,(]/)[0]));
    if (after) continue;
    if (!pointedIn(s.title, g.items, g.h) && !pointedIn(s.lead ?? s.subtitle, g.items, g.h)) out.push({ at: g.at, label: names[g.h] });
  }
  return out;
}

/** 덱의 제목 체계 — deck.yaml의 deck.titles(없으면 phrase) */
function titlesOf(deck) {
  try {
    return yaml.load(fs.readFileSync(path.join(deck, '03_spec', 'deck.yaml'), 'utf8'))?.deck?.titles || 'phrase';
  } catch {
    return 'phrase';
  }
}

function lintStory(file, add) {
  const deck = deckOf(file);
  const facts = factMap(deck);
  const brief = deck ? briefOf(deck) : null;
  const titles = deck ? titlesOf(deck) : 'phrase';
  const text = fs.readFileSync(file, 'utf8');
  const slides = parseStoryline(text);
  let tokens = null;
  let grid = null;
  try {
    tokens = loadTokens({ deck: { mode: brief?.mode === 'present' ? 'present' : 'read', density: brief?.mode !== 'present' && brief?.density === 'dense' ? 'dense' : 'standard', size: ['16x9', '4x3', 'a4'].includes(brief?.size) ? brief.size : '16x9' } });
    grid = makeGrid(tokens);
  } catch {}
  for (const s of slides) {
    const t = s.fields['제목'];
    const lead = s.fields['부제'];
    const body = isBody(s);
    let titleLines = 1;
    if (t) {
      copyRules(t, `${s.id}.제목`, add, { isTitle: true });
      if (tokens) {
        const l = layoutText(tokens, { role: 'title', paras: [t], w: grid.titleW, balance: true, maxLines: 2 });
        titleLines = l.lines;
        if (l.overflow || l.lines > 2) add('error', 'CP-01', `${s.id}.제목`, `제목이 ${l.lines}줄입니다(2줄 이내)`);
        else if (body && titles === 'phrase' && l.lines === 2) add('warn', 'CP-01', `${s.id}.제목`, '제목이 2줄입니다 — 핵심구 1줄로 줄이고 수단 · 근거는 부제로');
        else if (body && titles === 'sentence' && lead && l.lines === 2) add('warn', 'CP-01', `${s.id}.제목`, '부제가 있으면 제목 1줄을 권합니다');
      }
      if (body && titles === 'phrase' && ending(t) !== '명사형') add('warn', 'CP-01', `${s.id}.제목`, `제목이 문장(${ending(t)})으로 끝납니다 — 핵심구(명사형)로 줄이고 문장은 부제로`);
    }
    if (lead) {
      copyRules(lead, `${s.id}.부제`, add);
      const ov = overlap(t || '', lead);
      if (ov > 0.4) add('error', 'CP-02', `${s.id}.부제`, `부제가 제목과 어절 ${Math.round(ov * 100)}% 겹칩니다`);
      if (tokens && body) {
        const max = leadLines(titleLines);
        const l = layoutText(tokens, { role: 'body', paras: [lead], w: grid.contentW, maxLines: max, balance: max > 1 });
        if (l.overflow || l.lines > max) add('error', 'DS-30', `${s.id}.부제`, `부제가 ${l.lines}줄입니다(${max}줄까지 — 2줄은 제목이 1줄일 때만)`);
      }
    } else if (body && titles === 'phrase' && t) {
      add('warn', 'CP-02', `${s.id}.부제`, '부제가 없습니다 — 제목(핵심구)을 받치는 주장 문장을 부제로');
    }
    for (const id of (s.fields['근거'] || '').match(/F-\d+[a-z]?/g) || []) {
      if (!facts.has(id)) add('error', 'RS-01', `${s.id}.근거`, `facts.yaml에 없는 사실 ${id}`);
    }
  }
  const want = Number(brief?.length);
  const body = slides.filter((s) => !NOT_BODY.test(s.fields['장 유형'] || '') && !NOT_BODY.test(s.fields['패턴'] || ''));
  if (want && body.length && Math.abs(body.length - want) / want > 0.2) add('warn', 'SL-09', 'storyline', `본문 ${body.length}장(틀 · 출처 장 ${slides.length - body.length}장 제외) — 브리프 분량 약 ${want}장 내외와 20% 넘게 다릅니다`);
  lintFlow(text, add);
}

// ── 흐름(SL-05 · SL-10~12, 형식: deck-storyline references/format.md) — 모두 주의.
// 목표 · 잇기를 하나도 쓰지 않은 옛 형식은 장마다가 아니라 한 줄로 알린다(저장할 때마다 수십 줄이 쌓이지 않게)
const EMPTY_CLAIM = /(?:현황|개요|검토|소개|요약|주요\s*\S+|(?:\d+|두|세|네|다섯|여섯)\s*가지)(?:입니다|합니다)?\.?$|(?:\d+|두|세|네|다섯|여섯)\s*가지\s*\S*(?:으로|로)\s/;
const SOFT_GOAL = /(?:소개|설명|정리|나열|요약)(?:한다|함|하다|합니다)?\.?$|보여\s?(?:준다|줌|주다|줍니다)\.?$|알(?:린다|림|리다|립니다)\.?$/;
const GOAL_FACTS_MAX = 8;
const MEMO_MAX = 300;
const SAME_CLAIM = 0.6; // 두 장의 제목 + 부제 어절 겹침(자카드)
const claimWords = (s) => new Set(plainText(s).split(/\s+/).map(stem).filter((w) => w.length > 0));

function lintFlow(text, add) {
  const { slides, body, spine, noGoal, noLink } = flowGaps(text);
  if (!body.length) return;
  // SL-10 줄거리 · 섹션
  if (!spine) {
    if (body.length >= SPINE_MIN_BODY) add('warn', 'SL-10', 'storyline', `본문 ${body.length}장인데 「## 줄거리」가 없습니다 — 청중이 물을 질문과 섹션마다 주장 문장을 먼저 씁니다`);
  } else {
    const n = spine.sections.length;
    if (n < 2 || n > 6) add('warn', 'SL-10', '줄거리', `섹션 ${n}개 — 2~6개로 묶습니다`);
    for (const sec of spine.sections) {
      const where = `줄거리.${sec.name}`;
      if (!sec.claim) add('warn', 'SL-10', where, '섹션 주장이 비었습니다 — 이 섹션의 장들이 함께 증명하는 결론 한 문장');
      else if (sec.claim === sec.name || plainText(sec.claim).replace(/\s/g, '').length < 8) add('warn', 'SL-10', where, `「${sec.claim}」은 라벨입니다 — 결론 문장으로`);
      else if (EMPTY_CLAIM.test(plainText(sec.claim))) add('warn', 'SL-10', where, `「${sec.claim}」은 빈 요약입니다 — 아래 장들의 공통점을 씁니다`);
    }
    const names = new Set(spine.sections.map((x) => x.name));
    const used = new Set(slides.map((s) => s.fields['섹션']).filter(Boolean));
    for (const u of used) if (!names.has(u)) add('warn', 'SL-10', 'storyline', `장의 섹션 「${u}」이 줄거리에 없습니다 — 섹션 이름을 같은 글자로`);
    for (const nm of names) if (!used.has(nm)) add('warn', 'SL-10', `줄거리.${nm}`, '이 섹션을 쓰는 장이 없습니다');
  }
  const seen = new Set();
  let cur = null;
  for (const s of slides) {
    const se = s.fields['섹션'];
    if (!se || se === cur) continue;
    if (seen.has(se)) add('warn', 'SL-10', `${s.id}.섹션`, `섹션 「${se}」이 끊겼다 다시 나옵니다 — 한 섹션의 장은 이어 둡니다`);
    seen.add(se);
    cur = se;
  }
  // SL-11 목표 · SL-12 잇기
  const allNoGoal = noGoal.length === body.length;
  const allNoLink = body.length > 1 && noLink.length === body.length - 1;
  if (allNoGoal) add('warn', 'SL-11', 'storyline', `본문 ${body.length}장 모두 「- 목표:」가 없습니다 — 장마다 청중이 믿거나 정하게 될 것을 씁니다`);
  if (allNoLink) add('warn', 'SL-12', 'storyline', `본문 장에 「- 잇기:」가 없습니다 — 앞 장과의 관계어(${RELATIONS.join(' · ')})와 앞 장이 남긴 질문`);
  body.forEach((s, i) => {
    const goal = s.fields['목표'];
    if (!goal && !allNoGoal) add('warn', 'SL-11', `${s.id}.목표`, '목표가 없습니다 — 이 장을 보고 청중이 믿거나 정하게 될 것');
    if (goal && SOFT_GOAL.test(goal.trim())) add('warn', 'SL-11', `${s.id}.목표`, '소개 · 설명은 목표가 아닙니다 — 청중에게 남길 생각으로(「~라고 믿게 한다」)');
    const ev = new Set((s.fields['근거'] || '').match(/F-\d+[a-z]?/g) || []);
    if (ev.size > GOAL_FACTS_MAX) add('warn', 'SL-11', `${s.id}.근거`, `근거 사실 ${ev.size}개 — 목표를 증명하는 것만 남기고 나머지는 「## 뺀 사실」로`);
    if (i === 0) return;
    const link = parseLink(s.fields['잇기']);
    if (!link && !allNoLink) add('warn', 'SL-12', `${s.id}.잇기`, '잇기가 없습니다 — 앞 장과의 관계어 하나와 앞 장이 남긴 질문');
    if (link && !link.known) add('warn', 'SL-12', `${s.id}.잇기`, `「${link.word}」 — 관계어는 ${RELATIONS.join(' · ')} 가운데 하나(맞는 말이 없으면 빠진 장이나 잘못된 순서)`);
  });
  for (const s of slides) {
    const memo = s.fields['메모'] || '';
    if (memo.length > MEMO_MAX) add('warn', 'SL-11', `${s.id}.메모`, `메모가 ${memo.length}자 — 구성에 필요한 것만 3줄 안팎, 사실 정합 판단은 02_story/decisions.md로`);
  }
  // SL-05 같은 주장 두 번
  const bag = body.map((s) => ({ id: s.id, w: claimWords(`${s.fields['제목'] || ''} ${s.fields['부제'] || ''}`) })).filter((x) => x.w.size >= 4);
  for (let a = 0; a < bag.length; a++) {
    for (let b = a + 1; b < bag.length; b++) {
      const inter = [...bag[a].w].filter((w) => bag[b].w.has(w)).length;
      const j = inter / (bag[a].w.size + bag[b].w.size - inter);
      if (j > SAME_CLAIM) add('warn', 'SL-05', `${bag[b].id}.제목`, `${bag[a].id}와 제목 + 부제 어절이 ${Math.round(j * 100)}% 겹칩니다 — 같은 주장이면 합칩니다`);
    }
  }
}

function lintBrief(file, add) {
  let b;
  try {
    b = readFrontmatter(fs.readFileSync(file, 'utf8')) || {};
  } catch (e) {
    add('error', 'BRIEF', 'brief.md', `앞머리를 읽을 수 없습니다: ${e.message}`);
    return;
  }
  if (b.mode && !briefChoices('mode').includes(b.mode)) add('error', 'BRIEF', 'brief.mode', 'present 또는 read');
  if (b.density && !['standard', 'dense'].includes(b.density)) add('error', 'BRIEF', 'brief.density', 'standard 또는 dense');
  if (b.look && !LOOKS.includes(b.look)) add('error', 'BRIEF', 'brief.look', LOOKS.join(' · '));
  if (b.flow && !briefChoices('flow').includes(b.flow)) add('error', 'BRIEF', 'brief.flow', 'standard 또는 quick');
  if (b.flow === 'quick' && !(Number(b.length) <= quickMax())) add('error', 'BRIEF', 'brief.flow', `빠른 모드(목차 확인 건너뛰기)는 본문 ${quickMax()}장 이하에서만 씁니다`);
  if (b.density === 'dense' && b.mode === 'present') add('error', 'BRIEF', 'brief.density', '조밀 모드는 read에서만(DESIGN.md §4.2)');
  const acc = b.brand?.accent;
  if (acc && !/^#?[0-9A-Fa-f]{6}$/.test(String(acc))) add('error', 'BRIEF', 'brief.brand.accent', `6자리 hex여야 합니다: ${acc}`);
  if (b.confidential_terms != null && !Array.isArray(b.confidential_terms)) add('error', 'BRIEF', 'brief.confidential_terms', '목록([])으로 씁니다');
  if (b.length && !/^\d+$/.test(String(b.length))) add('error', 'BRIEF', 'brief.length', '본문 장 수를 숫자로 씁니다');
  if (b.size && !SIZES.includes(String(b.size))) add('error', 'BRIEF', 'brief.size', '16x9 · 4x3 · a4 가운데 하나');
  if (b.research && !briefChoices('research').includes(String(b.research))) add('error', 'BRIEF', 'brief.research', 'none(받은 자료만) · augment(보강) · full(전면 조사) 가운데 하나');
  if (b.citations && !briefChoices('citations').includes(String(b.citations))) add('error', 'BRIEF', 'brief.citations', 'chapter(뒷장에 모아서) · footer(장 아래에) · none(표기 안 함) 가운데 하나');
  if (b.effort && !briefChoices('effort').includes(String(b.effort))) add('error', 'BRIEF', 'brief.effort', 'high(높음) · medium(중간) · low(낮음) 가운데 하나 — 작업 깊이');
  const logo = b.brand?.logo;
  if (logo) {
    if (!/\.(png|jpe?g)$/i.test(String(logo))) add('error', 'BRIEF', 'brief.brand.logo', `PNG · JPG 파일이어야 합니다: ${logo}`);
    else if (!fs.existsSync(path.resolve(path.dirname(file), String(logo)))) add('error', 'BRIEF', 'brief.brand.logo', `파일이 없습니다: ${logo} — 덱 폴더 기준 경로(00_inbox/…)`);
  }
  const tpl = b.brand?.template;
  if (tpl && !fs.existsSync(path.resolve(path.dirname(file), String(tpl)))) add('error', 'BRIEF', 'brief.brand.template', `파일이 없습니다: ${tpl} — bin/deck template <회사 PPTX> <덱>이 brand/template.yaml을 만듭니다`);
  if (String(b.size) === 'a4' && b.mode === 'present') add('warn', 'DS-36', 'brief.mode', 'A4 가로는 출력 · 제출용입니다 — 화면 발표가 아니면 read(읽기형)로. 발표형은 글이 적고 커서 종이에서 비어 보입니다');
}

function lintFactsFile(file, add) {
  const base = path.basename(file);
  const inSub = path.basename(path.dirname(file));
  if (base === 'facts.yaml' || base === 'sources.yaml') {
    const deck = deckOf(file);
    const r = factsCheck(deck);
    for (const e of commaSplits(fs.readFileSync(file, 'utf8'))) add('error', 'RS-01', path.relative(deck, file), e);
    for (const e of r.errors) add('error', 'RS-01', path.relative(deck, file), e);
    for (const w of r.warns) add('warn', 'RS-01', path.relative(deck, file), w);
    return;
  }
  // 01_research/facts/Q1.yaml · sources/Q1.yaml — 그 파일 안만
  let list;
  try {
    const text = fs.readFileSync(file, 'utf8');
    list = yaml.load(text) || [];
    for (const e of commaSplits(text)) add('error', 'RS-01', base, e);
  } catch (e) {
    add('error', 'RS-01', base, `YAML을 읽을 수 없습니다: ${e.message}`);
    return;
  }
  if (!Array.isArray(list)) return add('error', 'RS-01', base, '목록(- id: …)으로 씁니다');
  for (const f of list) {
    const id = String(f.id || '(없음)');
    if (inSub === 'facts') {
      if (!/^F-\d+[a-z]?$/.test(id)) add('error', 'RS-01', `${base}:${id}`, 'ID 형식 F-101');
      if (!f.claim) add('error', 'RS-01', `${base}:${id}`, 'claim 없음');
      if (!f.source) add('error', 'RS-01', `${base}:${id}`, 'source 없음');
      if (!FACT_TYPES.includes(f.type)) add('error', 'RS-01', `${base}:${id}`, `type은 ${FACT_TYPES.join('|')}`);
      if (f.type === 'derived' && (!f.calc || !f.locator)) add('error', 'RS-11', `${base}:${id}`, '자료 집계(derived)는 calc와 locator가 모두 필요');
    } else {
      if (!/^S-\d+$/.test(id)) add('error', 'RS-01', `${base}:${id}`, 'ID 형식 S-101');
      if (!f.url && !f.file) add('warn', 'RS-01', `${base}:${id}`, 'url·file 둘 다 없음');
    }
  }
}

/** 파일 종류 판정 */
export function kindOf(file) {
  const rel = file.split(path.sep).slice(-3).join('/');
  if (/03_spec\/[^/]+\.ya?ml$/.test(rel)) return 'spec';
  if (/02_story\/storyline\.md$/.test(rel)) return 'story';
  if (/(^|\/)brief\.md$/.test(rel)) return 'brief';
  if (/01_research\/(facts|sources)\.yaml$/.test(rel) || /01_research\/(facts|sources)\/[^/]+\.ya?ml$/.test(rel)) return 'facts';
  return null;
}

/** 파일 하나 검사 → { file, kind, items, errors, warns } */
export function lintFile(file) {
  const items = [];
  const add = (level, rule, where, msg) => items.push({ level, rule, where, msg });
  const kind = kindOf(file);
  if (kind && fs.existsSync(file)) {
    if (kind === 'spec') lintSpec(file, add);
    if (kind === 'story') lintStory(file, add);
    if (kind === 'brief') lintBrief(file, add);
    if (kind === 'facts') lintFactsFile(file, add);
  }
  return { file, kind, items, errors: items.filter((i) => i.level === 'error').length, warns: items.filter((i) => i.level === 'warn').length };
}

/** 덱 전체: brief · storyline · facts · deck.yaml 중 있는 것 */
export function lintDeck(deck) {
  const files = ['brief.md', '02_story/storyline.md', '01_research/facts.yaml', '03_spec/deck.yaml'].map((f) => path.join(deck, f)).filter((f) => fs.existsSync(f));
  const results = files.map(lintFile);
  return { results, errors: results.reduce((a, r) => a + r.errors, 0), warns: results.reduce((a, r) => a + r.warns, 0) };
}

export function rulesTable() {
  return ['| ID | 대상 | 수준 | 검사 |', '|---|---|---|---|', ...RULES.map((r) => `| ${r.id} | ${r.on} | ${r.level === 'error' ? '오류' : '주의'} | ${r.what} |`)].join('\n');
}
