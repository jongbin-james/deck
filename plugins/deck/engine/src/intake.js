// deck intake — 착수 입력 화면(intake-ui/dist/intake.html 한 파일)을 로컬 서버로 띄우고, 제출을 받아 brief.md · intake.json · 00_inbox를 쓴다.
//
// 보안: 127.0.0.1에만 열고(외부 접속 불가), 일회용 토큰(?t=)이 맞아야 응답한다. Host가 127.0.0.1/localhost:포트가 아니면 거절(DNS 재바인딩 방어),
// 제출은 Origin이 같을 때만. 업로드는 한 번에 maxBytes까지(스트림으로 세어 넘으면 끊음). 파일 이름은 경로 · 제어 문자를 지우고, 있는 파일은 덮어쓰지 않는다.
// 칸 검사의 정본은 templates/intake.schema.json(화면 · 채팅 선택 창과 같은 파일).
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable, Transform } from 'node:stream';
import { ROOT, readFrontmatter } from './tokens.js';
import { briefMode } from './intake-rules.js';

export const SCHEMA_PATH = path.join(ROOT, 'templates', 'intake.schema.json');
/** 화면 파일 — 배포판은 DECK_INTAKE_HTML로 플러그인 안 경로를 준다 */
export const INTAKE_HTML = process.env.DECK_INTAKE_HTML || path.join(ROOT, 'intake-ui', 'dist', 'intake.html');
export const MAX_BYTES = 200 * 1024 * 1024;

const loadSchema = () => JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));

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

function uniquePath(dir, name) {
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

/**
 * 입력 화면 서버 — 제출 한 번을 받으면 닫힌다.
 * 반환: { url, port, token, done: Promise<{ submitted, values?, files?, reason? }>, close() }
 */
export function startIntake({ deckDir, htmlPath = INTAKE_HTML, port = 0, maxBytes = MAX_BYTES, timeoutMs = 60 * 60 * 1000 } = {}) {
  if (!fs.existsSync(htmlPath)) throw new Error(`입력 화면 파일이 없습니다: ${htmlPath} — intake-ui에서 npm run build`);
  const html = fs.readFileSync(htmlPath);
  const token = crypto.randomBytes(16).toString('hex');
  const slug = path.basename(deckDir);
  let finish;
  const done = new Promise((r) => (finish = r));
  let busy = false;

  const send = (res, code, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };

  const server = http.createServer(async (req, res) => {
    const addr = server.address();
    const hostOk = [`127.0.0.1:${addr.port}`, `localhost:${addr.port}`].includes(req.headers.host);
    const url = new URL(req.url, `http://127.0.0.1:${addr.port}`);
    const tokenOk = url.searchParams.get('t') === token;
    if (!hostOk) return send(res, 421, { error: '이 주소로는 받지 않습니다' });
    if (!tokenOk) return send(res, 403, { error: '토큰이 맞지 않습니다 — 터미널에 나온 주소로 여세요' });
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'; frame-ancestors 'none'",
      });
      return res.end(html);
    }
    if (req.method === 'GET' && url.pathname === '/api/ping') {
      // 화면이 용도 권장에 쓰는 유형(deck init <slug> <유형>으로 정했으면)
      let type = '';
      try {
        type = String(readFrontmatter(fs.readFileSync(path.join(deckDir, 'brief.md'), 'utf8'))?.type || '');
      } catch {}
      return send(res, 200, { ok: true, slug, maxBytes, type });
    }
    if (req.method === 'POST' && url.pathname === '/api/submit') {
      const origin = req.headers.origin;
      if (origin && ![`http://127.0.0.1:${addr.port}`, `http://localhost:${addr.port}`].includes(origin)) return send(res, 403, { error: '다른 곳에서 온 제출은 받지 않습니다' });
      if (busy) return send(res, 409, { error: '이미 제출을 받는 중입니다' });
      const len = Number(req.headers['content-length']);
      if (Number.isFinite(len) && len > maxBytes + 1024 * 1024) return send(res, 413, { error: `한 번에 ${Math.round(maxBytes / 1024 / 1024)}MB까지 받습니다` });
      busy = true;
      try {
        let seen = 0;
        const limit = new Transform({
          transform(chunk, _e, cb) {
            seen += chunk.length;
            if (seen > maxBytes + 1024 * 1024) cb(Object.assign(new Error('too large'), { code: 413 }));
            else cb(null, chunk);
          },
        });
        const body = Readable.toWeb(req.pipe(limit));
        const form = await new Request('http://127.0.0.1/', { method: 'POST', headers: { 'content-type': req.headers['content-type'] || '' }, body, duplex: 'half' }).formData();
        let raw = {};
        try {
          raw = JSON.parse(String(form.get('fields') || '{}'));
        } catch {
          busy = false;
          return send(res, 400, { error: '칸 값을 읽지 못했습니다' });
        }
        const { values, errors } = validateFields(raw);
        const logo = form.get('logo');
        if (logo && typeof logo !== 'string') {
          const bad = logoProblem(logo.name);
          if (bad) errors.push(bad);
        }
        if (errors.length) {
          busy = false;
          return send(res, 400, { error: errors.join(' · ') });
        }
        const inbox = path.join(deckDir, '00_inbox');
        fs.mkdirSync(inbox, { recursive: true });
        const saved = [];
        for (const f of form.getAll('files')) {
          if (typeof f === 'string') continue;
          const to = uniquePath(inbox, safeName(f.name));
          fs.writeFileSync(to, Buffer.from(await f.arrayBuffer()));
          saved.push(`00_inbox/${path.basename(to)}`);
        }
        if (logo && typeof logo !== 'string') {
          const to = uniquePath(inbox, safeName(logo.name));
          fs.writeFileSync(to, Buffer.from(await logo.arrayBuffer()));
          values['brand.logo'] = `00_inbox/${path.basename(to)}`;
          saved.push(values['brand.logo']);
        }
        applyIntake(deckDir, values, saved);
        fs.writeFileSync(path.join(deckDir, 'intake.json'), JSON.stringify({ at: new Date().toISOString(), source: 'intake-ui', values, files: saved }, null, 1));
        send(res, 200, { ok: true, slug, files: saved });
        res.on('finish', () => {
          clearTimeout(timer);
          server.close();
          finish({ submitted: true, values, files: saved });
        });
      } catch (e) {
        busy = false;
        const big = e?.code === 413 || e?.cause?.code === 413;
        return send(res, big ? 413 : 400, { error: big ? `한 번에 ${Math.round(maxBytes / 1024 / 1024)}MB까지 받습니다` : `제출을 읽지 못했습니다: ${e.message}` });
      }
      return;
    }
    return send(res, 404, { error: '없는 주소' });
  });

  const timer = setTimeout(() => {
    server.close();
    finish({ submitted: false, reason: 'timeout' });
  }, timeoutMs);
  timer.unref?.();

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const p = server.address().port;
      resolve({
        url: `http://127.0.0.1:${p}/?t=${token}`,
        port: p,
        token,
        done,
        close: () => {
          clearTimeout(timer);
          server.close();
          finish({ submitted: false, reason: 'closed' });
        },
      });
    });
  });
}
