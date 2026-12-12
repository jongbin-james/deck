// 착수 입력 — 칸 검사와 brief.md 쓰기. 화면은 작업 화면(deck studio, engine/src/studio/server.js)이 띄우고 업로드 보안도 거기서 본다.
// 칸 검사의 정본은 templates/intake.schema.json(화면 · 선택 창과 같은 파일).
// 파일 이름은 경로 · 제어 문자를 지우고(safeName), 있는 파일은 덮어쓰지 않는다(uniquePath).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './tokens.js';
import { briefMode, isOffered } from './intake-rules.js';

export const SCHEMA_PATH = path.join(ROOT, 'templates', 'intake.schema.json');
export const MAX_BYTES = 200 * 1024 * 1024;

const loadSchema = () => JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));

/** brief 칸의 허용 값 — schema 선택지가 정본. mode는 화면 값 dense가 brief에서 read + density로 풀리므로 뺀다 */
export function briefChoices(key) {
  const vals = (loadSchema().fields.find((f) => f.key === key)?.options || []).map((o) => (typeof o === 'object' ? o.value : o));
  return key === 'mode' ? vals.filter((v) => v !== 'dense') : vals;
}

/** 빠른 모드(목차 확인 건너뛰기)를 고를 수 있는 본문 장 수 — schema의 flow 칸 only_if */
export const quickMax = () => loadSchema().fields.find((f) => f.key === 'flow').only_if.length.max;

/** 파일 이름 정리 — 폴더 · 제어 문자 · 금지 문자를 지우고 120자로. 비면 file */
export function safeName(name) {
  let n = String(name ?? '').normalize('NFC').split(/[/\\]/).pop();
  n = n.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/^[.\s]+/, '').trim();
  if (n.length > 120) {
    const ext = path.extname(n).slice(0, 12);
    n = n.slice(0, 120 - ext.length) + ext;
  }
  return n || 'file';
}

export function uniquePath(dir, name) {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${stem} (${i})${ext}`);
  return p;
}

/** 제출값 검사 → { values, errors } — 선택지 · 숫자 범위 · hex · 날짜 · 필수 칸 */
export function validateFields(raw, schema = loadSchema()) {
  const values = {};
  const errors = [];
  for (const f of schema.fields) {
    if (f.type === 'files' || f.type === 'file') continue; // 파일은 업로드 때 저장하고 경로를 넣는다(로고 → brand.logo)
    let v = raw?.[f.key];
    if (v == null || v === '') v = f.default ?? '';
    if (f.type === 'choice') {
      if (!f.options.some((o) => o.value === v)) errors.push(`${f.label}: ${f.options.map((o) => o.value).join(' | ')} 가운데 하나`);
    } else if (f.type === 'number') {
      v = Number(v);
      if (!Number.isInteger(v) || v < (f.min ?? -Infinity) || v > (f.max ?? Infinity)) errors.push(`${f.label}: ${f.min}–${f.max} 사이 정수`);
    } else if (f.type === 'color') {
      v = String(v).trim();
      if (v && !/^#?[0-9A-Fa-f]{6}$/.test(v)) errors.push(`${f.label}: 6자리 hex`);
      if (v) v = `#${v.replace('#', '').toUpperCase()}`;
    } else if (f.type === 'date') {
      v = String(v).trim();
      if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) errors.push(`${f.label}: YYYY-MM-DD`);
    } else if (f.type === 'tags') {
      v = [...new Set((Array.isArray(v) ? v : String(v).split(/[,，、\n]/)).map((x) => String(x).trim()).filter(Boolean))];
    } else {
      v = String(v).trim();
    }
    if (f.required && (v === '' || (Array.isArray(v) && !v.length))) errors.push(`${f.label}: 필수`);
    values[f.key] = v;
  }
  for (const f of schema.fields) if (!isOffered(f, values)) values[f.key] = f.default;
  return { values, errors };
}

const yamlValue = (v) => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : typeof v === 'number' ? String(v) : JSON.stringify(String(v)));

/** 앞머리 한 칸만 바꾼다 — 주석과 나머지 칸은 그대로. brand.accent처럼 점은 한 단계 들여쓴 칸 */
export function setFrontmatter(text, key, value) {
  const [parent, child] = key.includes('.') ? key.split('.') : [null, key];
  const indent = parent ? '  ' : '';
  // 값은 따옴표 문자열(안에 # 가능) · 그 밖 글자, 뒤 주석(공백 + #)은 남긴다
  const val = String.raw`(?:"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|[^\n#"'])*?`;
  const re = new RegExp(`^(${indent}${child}:)${val}(\\s+#[^\\n]*)?$`, 'm');
  const m = text.match(/^---\r?\n[\s\S]*?\r?\n---/);
  if (!m) throw new Error('brief.md 앞머리가 없습니다');
  let fm = m[0];
  if (parent && !new RegExp(`^${parent}:`, 'm').test(fm)) fm = fm.replace(/\r?\n---$/, `\n${parent}:\n---`);
  if (re.test(fm)) fm = fm.replace(re, (_, k, comment = '') => `${k} ${yamlValue(value)}${comment}`);
  else if (parent) fm = fm.replace(new RegExp(`^(${parent}:[^\\n]*)$`, 'm'), `$1\n  ${child}: ${yamlValue(value)}`);
  else fm = fm.replace(/\r?\n---$/, `\n${child}: ${yamlValue(value)}\n---`);
  return fm + text.slice(m[0].length);
}

/** 화면 값 → 브리프 앞머리 칸. 용도 dense(조밀 읽기형)는 mode: read + density: dense로 */
export function briefFields(values) {
  const out = {};
  for (const [k, v] of Object.entries(values)) {
    if (k === 'overview') continue;
    if (k === 'mode') Object.assign(out, briefMode(v));
    else out[k] = v;
  }
  return out;
}

/** 로고 파일 검사 — 확장자가 스키마 accept 안이면 null, 아니면 오류 문장 */
export function logoProblem(name, schema = loadSchema()) {
  const f = schema.fields.find((x) => x.key === 'brand.logo');
  const ok = (f?.accept || []).map((e) => e.toLowerCase());
  return ok.includes(path.extname(String(name)).toLowerCase()) ? null : `${f?.label || '로고'}: ${ok.join(' · ')} 파일만`;
}

/** 검사한 값 · 저장한 파일을 brief.md에 쓴다 — 앞머리 칸 + 「개요」 · 「받은 자료」 절 */
export function applyIntake(deckDir, values, saved = []) {
  const file = path.join(deckDir, 'brief.md');
  let text = fs.readFileSync(file, 'utf8');
  for (const [k, v] of Object.entries(briefFields(values))) text = setFrontmatter(text, k, v);
  const section = (title, body) => {
    const re = new RegExp(`(^## ${title}[^\\n]*\\n)(<!--[\\s\\S]*?-->\\n)?`, 'm');
    text = re.test(text) ? text.replace(re, (_, h) => `${h}${body}\n`) : `${text.trimEnd()}\n\n## ${title}\n${body}\n`;
  };
  if (values.overview) section('개요', values.overview);
  if (saved.length) section('받은 자료 · 더 받으면 좋은 자료', saved.map((s) => `- ${s}${s === values['brand.logo'] ? ' — 로고' : ''}`).join('\n'));
  fs.writeFileSync(file, text);
  return file;
}

/** 브라우저 열기 — mac open · win start · 그 밖 xdg-open. 실패해도 주소는 출력돼 있다 */
export function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
    return true;
  } catch {
    return false;
  }
}
