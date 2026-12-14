// 회사 양식 이식 — 우리가 만든 PPTX의 마스터 · 레이아웃 · 테마를 회사 것으로 바꿔 끼우고, 장마다 역할에 맞는 회사 레이아웃을 가리키게 한다.
// 배경 · 로고 · 머리띠 · 바닥글 · 쪽번호는 회사 레이아웃이 그리고(장에는 넣지 않는다), 본문은 엔진이 안전 영역 안에 그려 둔 그대로다.
//
// 하는 일
//  1. 우리 slideMaster · slideLayout · theme1을 지우고, 회사 마스터 하나와 그 레이아웃 전부 · 테마 · 딸린 그림을 옮긴다(이름은 tpl- 머리로 겹치지 않게)
//  2. 장마다 레이아웃 관계를 역할(표지 · 간지 · 본문 · 맺음)의 회사 레이아웃으로 바꾼다
//  3. 제목 자리를 회사 제목 자리에 잇는다(같은 type · idx, 자리는 레이아웃에서 물려받게 xfrm을 뺀다) — 「레이아웃 다시 설정」을 해도 제자리
//     제목 자리가 없는 양식(글 상자로 제목을 그린 회사 덱)은 자리를 그대로 적어 둔다
//  4. 쪽번호 · 바닥글은 회사 레이아웃의 자리를 물려받는 빈 자리로 바꾼다
// 색은 hex 그대로 둔다(테마 색 잇기 post/theme.js는 양식 덱에서 건너뛴다 — 회사 테마의 색 자리는 우리 것과 뜻이 다르다).
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const px = path.posix;
const attr = (tag, name) => (tag.match(new RegExp(`\\b${name}="([^"]*)"`)) || [])[1] || '';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const relsOf = (part) => px.join(px.dirname(part), '_rels', `${px.basename(part)}.rels`);
const resolve = (part, target) => (target.startsWith('/') ? target.slice(1) : px.normalize(px.join(px.dirname(part), target)));
const parseRels = (xml) => [...(xml || '').matchAll(/<Relationship\b[^>]*>/g)].map((m) => ({ id: attr(m[0], 'Id'), type: attr(m[0], 'Type'), target: attr(m[0], 'Target'), mode: attr(m[0], 'TargetMode') }));
const relsXml = (list) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${esc(r.target)}"${r.mode ? ` TargetMode="${r.mode}"` : ''}/>`).join('')}</Relationships>`;
const kind = (r) => r.type.split('/').pop();

/** 마스터 이름(build.js가 장마다 고른 것) → 양식 역할 */
export const MASTER_ROLE = { CONTENT: 'content', TPL_COVER: 'cover', TPL_SECTION: 'section', TPL_CLOSING: 'closing' };

/**
 * file(PPTX)을 그 자리에서 고친다. template = loadTemplate() 결과({ pptx, master, roles }), roles = 장 차례대로 역할 이름.
 * 반환 { layouts: 옮긴 레이아웃 수, media: 옮긴 그 밖의 파트 수 }
 */
export async function applyTemplate(file, template, roles) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const tz = await JSZip.loadAsync(fs.readFileSync(template.pptx));
  const read = async (z, name) => (z.file(name) ? z.file(name).async('string') : '');
  const put = (name, data) => zip.file(name, data, { createFolders: false }); // 폴더 항목 없이 — 폴더 항목이 든 PPTX는 클라우드에서 안 열린 적이 있다(공식 검증의 주의)
  let ct = await read(zip, '[Content_Types].xml');
  const tct = await read(tz, '[Content_Types].xml');

  // 1. 우리 마스터 · 레이아웃 · 테마를 뺀다
  for (const n of Object.keys(zip.files)) {
    if (/^ppt\/(slideMasters|slideLayouts)\//.test(n) || /^ppt\/theme\/(_rels\/)?theme1\.xml(\.rels)?$/.test(n)) zip.remove(n);
  }
  ct = ct.replace(/<Override\b[^>]*PartName="\/ppt\/(?:slideMasters|slideLayouts)\/[^"]*"[^>]*\/>/g, '');

  // 2. 회사 마스터 하나 → 새 이름 지도(마스터 · 레이아웃 · 테마는 우리 이름 자리에, 나머지는 tpl- 머리)
  const master = template.master;
  if (!tz.file(master)) throw new Error(`양식 사본에 마스터가 없습니다(${master}) — bin/deck template으로 다시 만듭니다`);
  const map = new Map([[master, 'ppt/slideMasters/slideMaster1.xml']]);
  const mrels = parseRels(await read(tz, relsOf(master)));
  let n = 0;
  for (const r of mrels.filter((x) => kind(x) === 'slideLayout')) map.set(resolve(master, r.target), `ppt/slideLayouts/slideLayout${++n}.xml`);
  const themeRel = mrels.find((x) => kind(x) === 'theme');
  if (themeRel) map.set(resolve(master, themeRel.target), 'ppt/theme/theme1.xml');

  const done = new Set();
  let extra = 0;
  const defaults = new Set([...ct.matchAll(/<Default\b[^>]*Extension="([^"]*)"/g)].map((m) => m[1].toLowerCase()));
  const adds = [];
  const typeOf = (src, dest) => {
    const ov = (tct.match(new RegExp(`<Override\\b[^>]*PartName="/${src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`)) || [])[0];
    if (ov) {
      // 같은 파트의 종류 줄이 둘이면 PowerPoint가 파일을 손상으로 보고 「복구」한다 — 있던 줄(우리 테마)은 빼고 넣는다
      ct = ct.replace(new RegExp(`<Override\\b[^>]*PartName="/${dest.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*/>`, 'g'), '');
      adds.push(`<Override PartName="/${dest}" ContentType="${attr(ov, 'ContentType')}"/>`);
      return;
    }
    const ext = px.extname(src).slice(1).toLowerCase();
    if (defaults.has(ext)) return;
    const df = (tct.match(new RegExp(`<Default\\b[^>]*Extension="${ext}"[^>]*>`, 'i')) || [])[0];
    if (df) {
      adds.push(`<Default Extension="${ext}" ContentType="${attr(df, 'ContentType')}"/>`);
      defaults.add(ext);
    }
  };
  /** 양식 파트 하나와 그 파트가 가리키는 것들을 옮긴다. 반환: 새 경로(없으면 null) */
  const copy = async (src) => {
    if (!map.has(src)) {
      let dest = px.join(px.dirname(src), `tpl-${px.basename(src)}`);
      for (let i = 2; zip.file(dest); i++) dest = px.join(px.dirname(src), `tpl${i}-${px.basename(src)}`);
      map.set(src, dest);
      extra += 1;
    }
    const dest = map.get(src);
    if (done.has(src)) return dest;
    done.add(src);
    const f = tz.file(src);
    if (!f) return null;
    const rf = tz.file(relsOf(src));
    if (rf) {
      const out = [];
      for (const r of parseRels(await rf.async('string'))) {
        if (r.mode === 'External') {
          out.push(r);
          continue;
        }
        const t = resolve(src, r.target);
        let to = null;
        if (['slideMaster', 'slideLayout', 'theme'].includes(kind(r))) to = map.has(t) ? await copy(t) : null; // 다른 마스터의 것은 가져오지 않는다
        else if (!['slide', 'notesSlide', 'notesMaster', 'handoutMaster'].includes(kind(r))) to = await copy(t);
        if (to) out.push({ ...r, target: px.relative(px.dirname(dest), to) });
      }
      put(relsOf(dest), relsXml(out));
    }
    let data = await f.async('nodebuffer');
    if (src === master) {
      // 레이아웃 id는 덱 안에서 하나뿐이어야 한다(마스터 id 2147483648 다음부터 차례로)
      let id = 2147483648;
      data = Buffer.from(data.toString('utf8').replace(/(<p:sldLayoutId\b[^>]*?\bid=")\d+(")/g, (_, a, b) => `${a}${++id}${b}`), 'utf8');
    }
    put(dest, data);
    typeOf(src, dest);
    return dest;
  };
  await copy(master);
  ct = ct.replace('</Types>', `${adds.join('')}</Types>`);
  put('[Content_Types].xml', ct);

  // 슬라이드 크기는 회사 파일의 값 그대로(pt → 인치 → EMU로 돌아오며 생긴 끝자리 차이를 없앤다)
  const sz = ((await read(tz, 'ppt/presentation.xml')).match(/<p:sldSz\b[^>]*\/>/) || [])[0];
  if (sz) put('ppt/presentation.xml', (await read(zip, 'ppt/presentation.xml')).replace(/<p:sldSz\b[^>]*\/>/, sz));

  // 3. 장마다: 레이아웃 관계 · 제목 자리 · 쪽번호 · 바닥글
  for (const [i, roleName] of roles.entries()) {
    const role = template.roles[roleName] || template.roles.content;
    const part = `ppt/slides/slide${i + 1}.xml`;
    const layout = map.get(role.part);
    if (!zip.file(part) || !layout) throw new Error(`양식을 끼우지 못했습니다 — ${i + 1}번째 장(${roleName})의 레이아웃 「${role.layout}」을 찾지 못했습니다`);
    const rels = parseRels(await read(zip, relsOf(part))).map((r) => (kind(r) === 'slideLayout' ? { ...r, target: px.relative(px.dirname(part), layout) } : r));
    put(relsOf(part), relsXml(rels));
    let xml = await read(zip, part);
    xml = xml.replace(/<p:bg>[\s\S]*?<\/p:bg>/, ''); // 바탕은 레이아웃 것
    xml = eachShape(xml, (sp) => {
      if (/<p:ph\b[^>]*type="title"/.test(sp)) return titleShape(sp, role.title);
      if (/<p:ph\b[^>]*type="sldNum"/.test(sp)) return role.number?.from === 'layout' ? numberShape(sp, role.number) : sp;
      return sp;
    });
    if (role.footer?.text) {
      const id = Math.max(1, ...[...xml.matchAll(/<p:cNvPr\b[^>]*\bid="(\d+)"/g)].map((m) => Number(m[1]))) + 1;
      xml = xml.replace('</p:spTree>', `${footerShape(id, role.footer)}</p:spTree>`);
    }
    put(part, xml);
  }
  fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } }));
  return { layouts: n, media: extra };
}

/** 장 XML의 맨 위 <p:sp>마다 fn(조각) — 돌려준 글로 바꾼다 */
function eachShape(xml, fn) {
  return xml.replace(/<p:sp>[\s\S]*?<\/p:sp>/g, fn);
}

const phTag = (type, idx, more = '') => `<p:ph type="${type}"${more}${idx ? ` idx="${idx}"` : ''}/>`;

/** 제목: 회사 제목 자리와 같은 type · idx. 자리(xfrm)는 레이아웃에서 물려받는다 — 제목 자리가 없는 양식(inferred)은 적어 둔 자리 그대로 */
function titleShape(sp, title) {
  let out = sp.replace(/<p:ph\b[^>]*\/>/, phTag(title.inferred ? 'title' : title.type, title.inferred ? '' : title.idx));
  if (!title.inferred) out = out.replace(/<a:xfrm>[\s\S]*?<\/a:xfrm>/, '');
  return out;
}

/** 쪽번호: 회사 레이아웃의 쪽번호 자리를 그대로 물려받는다(자리 · 글 모양 모두) */
function numberShape(sp, number) {
  const id = attr((sp.match(/<p:cNvPr\b[^>]*>/) || [''])[0], 'id') || '9999';
  const fld = (sp.match(/<a:fld\b[^>]*\bid="([^"]*)"/) || [])[1] || '{F7021451-1387-4CA6-816F-3879F97B5CBC}';
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Slide Number Placeholder ${id}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${phTag('sldNum', number.idx, ' sz="quarter"')}</p:nvPr></p:nvSpPr><p:spPr/>`
    + `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="${fld}" type="slidenum"><a:rPr lang="ko-KR" altLang="en-US"/><a:t>‹#›</a:t></a:fld><a:endParaRPr lang="ko-KR"/></a:p></p:txBody></p:sp>`;
}

/** 바닥글: 회사 레이아웃이 바닥글 자리에 적어 둔 글을 장에 보이게 한다(자리 표시자의 글은 장에 자리가 있어야 보인다) */
function footerShape(id, footer) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Footer Placeholder ${id}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${phTag('ftr', footer.idx, ' sz="quarter"')}</p:nvPr></p:nvSpPr><p:spPr/>`
    + `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ko-KR" altLang="en-US"/><a:t>${esc(footer.text)}</a:t></a:r></a:p></p:txBody></p:sp>`;
}

/**
 * 회사 양식 덱 검사(check.js) — 만든 PPTX가 정말 회사 양식 위에 있는가. zip = JSZip, layout = layout.json.
 * 보는 것: 마스터 하나 · 우리 레이아웃 잔재 없음 · 테마가 회사 것 · 장마다 역할의 회사 레이아웃 · 제목 자리가 레이아웃과 이어짐 ·
 * 관계 대상과 파트 종류가 빠짐없음 · 본문 요소가 안전 영역 안. 반환: 문제 글 목록(없으면 빈 배열)
 */
export async function templateProblems(zip, template, layout) {
  const out = [];
  const read = async (name) => (zip.file(name) ? zip.file(name).async('string') : '');
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  const masters = names.filter((n) => /^ppt\/slideMasters\/[^/]+\.xml$/.test(n));
  if (masters.length !== 1) out.push(`슬라이드 마스터가 ${masters.length}개입니다(회사 마스터 하나여야 합니다)`);
  const tz = await JSZip.loadAsync(fs.readFileSync(template.pptx));
  const tTheme = tz.file(template.theme) ? await tz.file(template.theme).async('string') : '';
  if (tTheme && (await read('ppt/theme/theme1.xml')) !== tTheme) out.push('테마가 회사 양식의 것이 아닙니다');
  const nameOf = async (part) => attr(((await read(part)).match(/<p:cSld\b[^>]*>/) || [''])[0], 'name');
  const layouts = names.filter((n) => /^ppt\/slideLayouts\/[^/]+\.xml$/.test(n));
  for (const l of layouts) if (/^(CONTENT|FRAME|FRAME_DARK|TPL_[A-Z]+)$/.test(await nameOf(l))) out.push(`엔진의 레이아웃이 남아 있습니다(${await nameOf(l)})`);
  // 파트 종류 · 관계 대상
  const ct = await read('[Content_Types].xml');
  const defaults = new Set([...ct.matchAll(/<Default\b[^>]*Extension="([^"]*)"/g)].map((m) => m[1].toLowerCase()));
  const overrides = new Set();
  for (const m of ct.matchAll(/<Override\b[^>]*PartName="([^"]*)"/g)) {
    if (overrides.has(m[1])) out.push(`종류가 두 번 적힌 파트: ${m[1].slice(1)} (PowerPoint가 파일을 복구하며 엽니다)`);
    overrides.add(m[1]);
  }
  for (const n of names) {
    if (n === '[Content_Types].xml') continue;
    if (!overrides.has(`/${n}`) && !defaults.has(n.split('.').pop().toLowerCase())) out.push(`종류가 적히지 않은 파트: ${n}`);
    if (!n.endsWith('.rels')) continue;
    const owner = px.join(px.dirname(px.dirname(n)), px.basename(n, '.rels'));
    for (const r of parseRels(await read(n))) {
      if (r.mode !== 'External' && !zip.file(resolve(owner, r.target))) out.push(`가리키는 파트가 없습니다: ${n} → ${r.target}`);
    }
  }
  // 장마다 레이아웃 · 제목 자리 · 안전 영역
  const c = template.roles.content;
  const safe = { l: c.safe[0], r: c.safe[0] + c.safe[2], b: c.safe[1] + c.safe[3] };
  for (const [i, s] of (layout.slides || []).entries()) {
    const role = template.roles[MASTER_ROLE[s.master]] || c;
    const part = `ppt/slides/slide${i + 1}.xml`;
    const rel = parseRels(await read(relsOf(part))).find((r) => kind(r) === 'slideLayout');
    const lay = rel ? resolve(part, rel.target) : '';
    if (!lay || (await nameOf(lay)) !== role.layout) out.push(`${s.id}: 회사 레이아웃 「${role.layout}」이 아닙니다`);
    const xml = await read(part);
    const ph = (xml.match(/<p:ph\b[^>]*type="(?:title|ctrTitle)"[^>]*\/>/) || [''])[0];
    if (!role.title.inferred && ph && (attr(ph, 'type') !== role.title.type || (attr(ph, 'idx') || '') !== (role.title.idx || ''))) out.push(`${s.id}: 제목 자리가 회사 레이아웃의 제목 자리와 이어지지 않습니다`);
    if (MASTER_ROLE[s.master] !== 'content') continue;
    for (const el of s.elements || []) {
      if (el.decor || el.placeholder || !el.box || /\.(section|title)$/.test(el.id)) continue;
      const [x, y, w, h] = el.box;
      if (x < safe.l - 1 || x + w > safe.r + 1 || y + h > safe.b + 1 || y < c.title.box[1] + c.title.box[3] - 1) out.push(`${s.id}: ${el.id}가 회사 양식의 본문 자리 밖으로 나갑니다`);
    }
  }
  return out;
}
