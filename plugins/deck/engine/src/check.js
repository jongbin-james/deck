// 기계 검사(deck check) — 사람·비평 에이전트가 보지 않아도 되는 것을 모두 여기서 판정한다.
// ① 공식 validate.py ② 네이티브 차트(차트 XML·임베디드 xlsx·externalData, 값 = 스펙) · 도형 차트(그린 값 = 스펙, DV-14)
// ③ PowerPoint 재저장 사본과 차트·계열 수 비교 ④ PowerPoint 실제 줄: 넘침·한글 어절 잘림
// ⑤ PDF 서체 허용 목록 · XML에 b="1" 없음 ⑥ 차트 값 ↔ facts ⑦ 겹침·안전 영역
// ⑧ 파일 경로 · 계정 이름이 PPTX에 남지 않았는지
// 글자 대비 비율은 검사하지 않는다(DESIGN.md DS-02)
import { execFileSync } from 'node:child_process';
import { slideCharts } from './patterns/index.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { ROOT, loadTokens, venvPython } from './tokens.js';
import { loadTemplate } from './template.js';
import { templateProblems } from './post/template.js';
import { loadSpec } from './spec.js';
import { loadFacts } from './facts.js';
import { midWordBreaks } from './measure.js';
import { lineWidth } from './text.js';
import { familyNamesOf, missingFonts } from './fonts.js';
import { officeFontDirs } from './office/index.js';
import { pathDescrs } from './post/index.js';
import { waterfallSeries, isShapeChart, chartFacts, matchChartFacts } from './charts.js';
import { decodePNG, luminance, rgbOf } from './png.js';

const PY = venvPython();
const VALIDATE = path.join(ROOT, 'engine/vendor/anthropic-pptx/office/validate.py');

const item = (id, title) => ({ id, title, status: 'PASS', details: [] });
const fail = (r, msg) => {
  r.status = 'FAIL';
  r.details.push(msg);
};
const warn = (r, msg) => {
  if (r.status === 'PASS') r.status = 'WARN';
  r.details.push(msg);
};

async function zipOf(file) {
  return JSZip.loadAsync(fs.readFileSync(file));
}

function chartStats(zipFiles) {
  const charts = zipFiles.filter((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n));
  return charts;
}

async function countSeries(zip) {
  let charts = 0;
  let series = 0;
  for (const n of Object.keys(zip.files)) {
    if (!/^ppt\/charts\/chart\d+\.xml$/.test(n)) continue;
    charts += 1;
    const xml = await zip.file(n).async('string');
    series += (xml.match(/<c:ser>/g) || []).length;
  }
  return { charts, series };
}

const ptValues = (part) => [...String(part).matchAll(/<c:pt idx="(\d+)">\s*<c:v>([^<]*)<\/c:v>/g)].map((m) => Number(m[2]));
const between = (s, tag) => (s.split(`<c:${tag}>`)[1] || '').split(`</c:${tag}>`)[0];

/** 차트 파트 → 계열별 값. 산점 · 버블은 계열 하나에 x · y(· 크기)가 들어 있어 스펙 계열 순서로 푼다 */
function seriesValues(xml) {
  const out = [];
  for (const ser of xml.split('<c:ser>').slice(1)) {
    if (ser.includes('<c:xVal>')) {
      out.push(ptValues(between(ser, 'xVal')), ptValues(between(ser, 'yVal')));
      if (ser.includes('<c:bubbleSize>')) out.push(ptValues(between(ser, 'bubbleSize')));
      continue;
    }
    out.push(ptValues(between(ser, 'val')));
  }
  return out;
}

export async function check({ deckDir, outDir, specPath, qaDir }) {
  specPath = specPath || path.join(deckDir, '03_spec', 'deck.yaml');
  const pptx = path.join(outDir, 'deck.pptx');
  const pdf = path.join(outDir, 'deck.pdf');
  const rt = path.join(outDir, 'deck.roundtrip.pptx');
  const layout = JSON.parse(fs.readFileSync(path.join(outDir, 'layout.json'), 'utf8'));
  const sessionFile = path.join(outDir, 'session.json');
  const session = fs.existsSync(sessionFile) ? JSON.parse(fs.readFileSync(sessionFile, 'utf8')) : null;
  const { spec } = loadSpec(specPath);
  const template = loadTemplate(deckDir, spec.deck.template);
  const tokens = loadTokens({ deck: spec.deck, template });
  const store = loadFacts(deckDir);
  const zip = await zipOf(pptx);
  const names = Object.keys(zip.files);
  const results = [];

  // ① validate.py
  {
    const r = item('validate', '공식 OOXML 검증(validate.py)');
    if (!fs.existsSync(PY)) {
      r.status = 'SKIP';
      r.details.push('건너뜀 — 검증 도구(.venv)가 없습니다(선택)');
    } else try {
      const out = execFileSync(PY, [VALIDATE, pptx], { encoding: 'utf8' });
      if (!/PASSED/.test(out)) fail(r, out.trim());
      else if (/Note:/.test(out)) warn(r, out.trim().split('\n')[0]);
    } catch (e) {
      fail(r, `${e.stdout || ''}${e.stderr || ''}`.trim().slice(0, 2000));
    }
    results.push(r);
  }

  // ①-2 회사 양식(deck.template): 회사 마스터 · 레이아웃 위에 있고, 본문이 양식의 자리 안에 있는가
  if (template) {
    const r = item('template', `회사 양식(${template.source}) 위에 만들었는가`);
    const probs = await templateProblems(zip, template, layout);
    for (const p of probs.slice(0, 12)) fail(r, p);
    if (probs.length > 12) r.details.push(`… 외 ${probs.length - 12}건`);
    if (!probs.length) r.details.push(`장 ${layout.slides.length}장이 회사 레이아웃을 씁니다`);
    results.push(r);
  }

  // ② 네이티브 차트
  {
    const r = item('charts', '네이티브 차트(편집 가능)');
    const charts = chartStats(names);
    const specCharts = [];
    for (const s of spec.slides) for (const c of slideCharts(s)) if (!isShapeChart(c.chart.type)) specCharts.push(c);
    if (charts.length !== specCharts.length) fail(r, `차트 파트 ${charts.length}개 ≠ 스펙 차트 ${specCharts.length}개`);
    // 도형 이름 → 차트 파트
    const byName = new Map();
    for (const n of names) {
      const m = n.match(/^ppt\/slides\/(slide\d+)\.xml$/);
      if (!m) continue;
      const xml = await zip.file(n).async('string');
      const rels = (await zip.file(`ppt/slides/_rels/${m[1]}.xml.rels`)?.async('string')) || '';
      for (const f of xml.split('<p:graphicFrame>').slice(1)) {
        const nm = f.match(/<p:cNvPr[^>]*\bname="([^"]*)"/);
        const rid = f.match(/<c:chart[^>]*\br:id="([^"]+)"/);
        if (!nm || !rid) continue;
        const rel = rels.match(new RegExp(`Id="${rid[1]}"[^>]*Target="([^"]+)"`));
        if (rel) byName.set(nm[1], rel[1].replace(/^\//, '').replace(/^\.\.\//, 'ppt/'));
      }
    }
    for (const sc of specCharts) {
      const part = byName.get(sc.id);
      if (!part) {
        fail(r, `${sc.id}: graphicFrame/차트 파트 없음`);
        continue;
      }
      const xml = await zip.file(part).async('string');
      if (!/<c:externalData r:id=/.test(xml)) fail(r, `${sc.id}: externalData 없음(데이터 편집 불가)`);
      const crel = await zip.file(part.replace(/charts\/(chart\d+\.xml)$/, 'charts/_rels/$1.rels'))?.async('string');
      if (!crel || !/embeddings\/[^"]+\.xlsx/.test(crel)) fail(r, `${sc.id}: 임베디드 xlsx 없음`);
      const vals = seriesValues(xml);
      const want = sc.chart.series.map((s) => s.values);
      // combo는 막대 계열 다음 선 계열 순서로 기록된다
      // waterfall은 스펙(사실 값)을 풀어 그린다: 기준(투명) · 합계 · 감소 · 증가(있을 때만)
      const wf = sc.chart.type === 'waterfall' ? waterfallSeries(sc.chart) : null;
      const ordered = sc.chart.type === 'combo'
        ? [...sc.chart.series.filter((s) => !(s.axis === 'secondary' || s.kind === 'line')), ...sc.chart.series.filter((s) => s.axis === 'secondary' || s.kind === 'line')].map((s) => s.values)
        : wf ? [wf.base, wf.totals, wf.down, ...(wf.hasUp ? [wf.up] : [])] : want;
      if (JSON.stringify(vals) !== JSON.stringify(ordered)) fail(r, `${sc.id}: 차트 값이 스펙과 다름 ${JSON.stringify(vals)} ≠ ${JSON.stringify(ordered)}`);
    }
    if (!specCharts.length) r.status = 'SKIP';
    results.push(r);
  }

  // ②-2 도형 차트(DV-14): 그린 값(layout.json의 plot) = 스펙 값, 차트 파트가 생기지 않았는지
  {
    const r = item('plots', '도형 차트 값 = 스펙(DV-14)');
    const drawn = new Map();
    for (const sl of layout.slides) for (const e of sl.elements) if (e.plot) drawn.set(e.plot.of, e.plot);
    let n = 0;
    for (const s of spec.slides) for (const c of slideCharts(s)) {
      if (!isShapeChart(c.chart.type)) continue;
      n += 1;
      const got = drawn.get(c.id);
      const want = chartFacts(c.chart).map((x) => x.values);
      if (!got) fail(r, `${c.id}: 도형 차트를 그린 기록이 없음(layout.json plot)`);
      else if (got.type !== c.chart.type) fail(r, `${c.id}: 그린 유형 ${got.type} ≠ 스펙 ${c.chart.type}`);
      else if (JSON.stringify(got.values) !== JSON.stringify(want)) fail(r, `${c.id}: 그린 값 ${JSON.stringify(got.values)} ≠ 스펙 ${JSON.stringify(want)}`);
    }
    if (!n) r.status = 'SKIP';
    else if (r.status === 'PASS') r.details.push(`도형 차트 ${n}개 값 = 스펙`);
    results.push(r);
  }

  // ③ 재저장 비교
  {
    const r = item('roundtrip', 'PowerPoint 재저장 뒤 차트·계열 수');
    if (session?.skipped) {
      r.status = 'SKIP';
      r.details.push('PowerPoint 연동 없음 — 재저장 비교 건너뜀');
    } else if (!fs.existsSync(rt)) {
      r.status = 'SKIP';
      r.details.push('재저장 사본 없음 — deck pdf를 먼저 실행');
    } else {
      const a = await countSeries(zip);
      const b = await countSeries(await zipOf(rt));
      if (a.charts !== b.charts || a.series !== b.series) fail(r, `원본 차트 ${a.charts}·계열 ${a.series} ≠ 재저장 ${b.charts}·${b.series}(PowerPoint가 고치거나 버림)`);
      else r.details.push(`차트 ${a.charts} · 계열 ${a.series} 동일`);
    }
    results.push(r);
  }

  // ④ 실제 줄
  {
    const r = item('lines', 'PowerPoint 실제 줄바꿈(넘침·어절 잘림)');
    if (!session) {
      r.status = 'SKIP';
      r.details.push('session.json 없음 — deck pdf를 먼저 실행');
    } else if (session.skipped) {
      r.status = 'SKIP';
      r.details.push('PowerPoint 연동 없음 — 넘침은 빌드의 엔진 줄 예측으로만 판정(DS-12)');
    } else if (session.queried === false) {
      r.status = 'SKIP';
      r.details.push('줄 조회를 생략한 판(--no-query) — 최종 판정은 조회 세션으로 다시: deck pdf');
      r.noQuery = true;
    } else {
      const actual = new Map(session.shapes.map((s) => [`${s.slide}:${s.name}`, s]));
      let compared = 0;
      for (const sl of layout.slides) {
        for (const el of sl.elements) {
          if (el.kind !== 'text') continue;
          const a = actual.get(`${sl.n}:${el.id}`);
          if (!a) continue;
          compared += 1;
          const predicted = el.predicted.reduce((n, p) => n + p.length, 0);
          const original = el.text.join('\n');
          const breaks = midWordBreaks(original, a.lines);
          if (breaks.length) fail(r, `${el.id}: 한글 어절 중간 줄바꿈 ${breaks.map((b) => `「${b.before}|${b.after}」`).join(' ')}`);
          if (el.role === 'title' && a.lineCount > 2) fail(r, `${el.id}: 제목 ${a.lineCount}줄(최대 2줄)`);
          // 부제는 예측한 제목 줄 수 아래에 놓인다 — 실제 제목이 더 길면 둘째 줄이 부제를 덮는다(DS-30)
          if (el.role === 'title' && a.lineCount > predicted && sl.elements.some((e) => e.id === `${sl.id}.lead`)) fail(r, `${el.id}: 제목이 실제 ${a.lineCount}줄(예측 ${predicted}줄) — 부제를 덮습니다. 제목을 줄입니다`);
          if (a.lineCount > predicted) {
            const inset = el.inset ? el.inset[2] + el.inset[3] : 0;
            const boxH = el.box[3] - inset;
            if (a.height > boxH + 1) fail(r, `${el.id}: 실제 ${a.lineCount}줄·높이 ${a.height.toFixed(1)}pt > 상자 ${boxH.toFixed(1)}pt(예측 ${predicted}줄)`);
            else warn(r, `${el.id}: 실제 ${a.lineCount}줄 > 예측 ${predicted}줄(상자 안)`);
          }
        }
      }
      // 표 칸(backlog #45 · #47): 어절 끊김은 실패, 행의 실제 줄이 예측과 다르면 주의 — 예측이 많으면 그 행만 필요 이상 높고(들쭉날쭉),
      // 적으면 PowerPoint가 행을 늘려 표가 아래로 길어진다
      const cellsAt = new Map((session.cells || []).map((c) => [`${c.slide}:${c.name}:${c.row}:${c.col}`, c]));
      let cellsCompared = 0;
      for (const sl of layout.slides) {
        for (const el of sl.elements) {
          if (el.kind !== 'table' || !el.cells) continue;
          el.cells.forEach((row, ri) => {
            let pMax = 0;
            let aMax = 0;
            let seen = 0;
            row.forEach((cell, ci) => {
              if (!cell) return;
              const p = cell.predicted.reduce((n, x) => n + x.length, 0);
              pMax = Math.max(pMax, p);
              const a = cellsAt.get(`${sl.n}:${el.id}:${ri + 1}:${ci + 1}`);
              if (!a) return;
              seen += 1;
              cellsCompared += 1;
              aMax = Math.max(aMax, a.lineCount);
              const breaks = midWordBreaks(cell.text, a.lines);
              if (breaks.length) fail(r, `${el.id} ${ri ? `${ri}행` : '머리 행'} ${ci + 1}열: 한글 어절 중간 줄바꿈 ${breaks.map((b) => `「${b.before}|${b.after}」`).join(' ')} — 칸 글을 줄이거나 열 폭(width)을 바꿉니다`);
            });
            if (!seen || aMax === pMax) return;
            const where = `${el.id} ${ri ? `${ri}행` : '머리 행'}`;
            if (aMax < pMax) warn(r, `${where}: 실제 ${aMax}줄 < 예측 ${pMax}줄 — 이 행만 필요 이상 높아 행 높이가 들쭉날쭉합니다`);
            else warn(r, `${where}: 실제 ${aMax}줄 > 예측 ${pMax}줄 — PowerPoint가 행을 늘려 표가 아래로 길어집니다`);
          });
        }
      }
      r.details.unshift(`글상자 ${compared}개${cellsCompared ? ` · 표 칸 ${cellsCompared}개` : ''} 비교`);
    }
    results.push(r);
  }

  // ⑤ 서체
  {
    const r = item('fonts', 'PDF 서체 허용 목록 · 가짜 굵게 없음');
    const allowed = new Set();
    for (const fam of Object.values(tokens.fonts.families)) for (const w of Object.values(fam.weights)) allowed.add(w.ps);
    let out = null;
    if (fs.existsSync(pdf)) {
      try {
        out = execFileSync('pdffonts', [pdf], { encoding: 'utf8' });
      } catch {
        r.details.push('pdffonts 없음 — PDF 서체 검사 건너뜀(선택: brew install poppler)');
      }
    }
    const missing = session && !session.skipped ? missingFonts(tokens.fonts) : [];
    if (missing.length) warn(r, `${[...new Set(missing.map((m) => m.label))].join(' · ')} 서체가 이 PC에 설치돼 있지 않습니다 — PowerPoint가 다른 서체로 그려 줄바꿈과 글자 모양이 다릅니다. 글을 고치기 전에 서체부터 설치하세요(deck doctor)`);
    if (out != null) {
      const used = [...new Set(out.split('\n').slice(2).map((l) => l.split(/\s+/)[0]).filter(Boolean).map((n) => n.replace(/^[A-Z]{6}\+/, '')))];
      // 회사 양식의 글(쪽번호 · 바닥글 · 레이아웃에 적힌 글)은 양식이 정한 서체로 그려진다 — 그 서체는 허용
      const face = (v) => String(v || '').toLowerCase().replace(/[\s_-]/g, '');
      const tplFaces = template ? (template.fonts?.faces || [template.fonts?.title, template.fonts?.body]).filter(Boolean).map(face) : [];
      const fromTemplate = (n) => tplFaces.length > 0 && (tplFaces.some((f) => face(n).startsWith(f)) || familyNamesOf(n, officeFontDirs()).some((fam) => tplFaces.includes(face(fam))));
      const outside = used.filter((n) => !allowed.has(n));
      const tplUsed = outside.filter(fromTemplate);
      if (tplUsed.length) r.details.push(`회사 양식이 정한 서체(쪽번호 · 바닥글 · 양식에 적힌 글): ${tplUsed.join(', ')}`);
      const bad = outside.filter((n) => !tplUsed.includes(n));
      if (bad.length) fail(r, `허용 밖 서체: ${bad.join(', ')} — 글꼴에 없는 글자(한자 등)이거나 서체 지정 누락`);
      else r.details.push(`사용 서체: ${used.join(', ')}`);
    } else if (!fs.existsSync(pdf)) {
      if (session?.skipped) r.details.push('PowerPoint 연동 없음 — PDF 서체 검사 건너뜀');
      else warn(r, 'PDF 없음 — deck pdf를 먼저 실행');
    }
    for (const n of names) {
      if (!/^ppt\/(slides|charts)\/[^/]+\.xml$/.test(n)) continue;
      const xml = await zip.file(n).async('string');
      if (/<a:(rPr|defRPr)[^>]*\sb="1"/.test(xml)) fail(r, `${n}: 굵게(b="1") 속성 — 굵기는 서체 이름으로만(DS-11)`);
    }
    results.push(r);
  }

  // ⑥ 차트 값 ↔ facts
  {
    const r = item('facts', '차트 값 ↔ facts.yaml');
    let n = 0;
    for (const s of spec.slides) {
      for (const c of slideCharts(s)) {
        const m = matchChartFacts(c.chart, { lookup: (id) => store.fact(id), footnotes: s.footnotes || [] });
        n += m.linked;
        for (const p of m.problems) (p.level === 'error' ? fail : warn)(r, `${s.id}: ${p.msg}`);
      }
    }
    if (!n && r.status === 'PASS') r.status = 'SKIP';
    results.push(r);
  }

  // ⑦ 겹침·안전 영역
  {
    const r = item('layout', '글상자 겹침 · 안전 영역');
    const [W, H] = layout.canvas;
    const mx = tokens.fm.grid['margin-x'];
    const mr = tokens.fm.grid['margin-right'] ?? mx;
    for (const sl of layout.slides) {
      const texts = sl.elements.filter((e) => e.kind === 'text');
      // 회사 양식: 틀 장(표지 · 간지 · 맺음)은 글 자리를 양식이 정한다 — 슬라이드 안에만 있으면 된다
      const frame = template && /^TPL_/.test(sl.master || '');
      for (const e of sl.elements) {
        const [x, y, w, h] = e.box;
        // 강조 칸 면(decor)은 칸 바깥으로 gap의 절반만큼 넓혀 글 줄을 맞춘다 — 여백 안으로 그만큼은 허용
        const slack = e.decor ? (tokens.fm.panel?.gap ?? 0) / 2 : 0;
        // 회사 양식의 제목은 양식의 제목 자리에 놓인다(본문 여백과 다를 수 있다)
        const [l, rt] = frame || (template && e.placeholder) ? [0, W] : [mx - slack - 1, W - mr + slack + 1];
        if (e.bleed) continue; // 가장자리까지 가는 면 · 전면 사진(틀 장 색면 · 머리 띠 · photo)
        if (x < l || x + w > rt || y < 0 || y + h > H) warn(r, `${sl.id} ${e.id}: 안전 영역 밖 [${e.box.join(', ')}]`);
      }
      for (let i = 0; i < texts.length; i++) {
        for (let j = i + 1; j < texts.length; j++) {
          const [ax, ay, aw, ah] = texts[i].content || texts[i].box;
          const [bx, by, bw, bh] = texts[j].content || texts[j].box;
          const ox = Math.min(ax + aw, bx + bw) - Math.max(ax, bx);
          const oy = Math.min(ay + ah, by + bh) - Math.max(ay, by);
          if (ox > 1 && oy > 1) fail(r, `${sl.id}: ${texts[i].id} ↔ ${texts[j].id} 겹침 ${ox.toFixed(0)}×${oy.toFixed(0)}pt`);
        }
      }
      // 글 ↔ 표: 표 위에 걸친 글(출처 장 부제가 표 머리를 덮던 것 — backlog #94)
      for (const tb of sl.elements.filter((e) => e.kind === 'table')) {
        const [bx, by, bw, bh] = tb.box;
        for (const t of texts) {
          const [ax, ay, aw, ah] = t.content || t.box;
          const ox = Math.min(ax + aw, bx + bw) - Math.max(ax, bx);
          const oy = Math.min(ay + ah, by + bh) - Math.max(ay, by);
          if (ox > 1 && oy > 1) fail(r, `${sl.id}: ${t.id} ↔ ${tb.id}(표) 겹침 ${ox.toFixed(0)}×${oy.toFixed(0)}pt`);
        }
      }
    }
    results.push(r);
  }

  // ⑦-2 글 간격(DS-35) — 나란한 글이 grid.text-gap보다 가까우면 실패
  {
    const r = item('layout', `글 간격 ${tokens.fm.grid['text-gap'] ?? 0}pt 이상(DS-35)`);
    for (const g of textGaps(layout, tokens)) fail(r, `${g.slide}: ${g.a} ↔ ${g.b} ${g.gap < 0 ? `글자 겹침 ${-g.gap}` : `간격 ${g.gap}`}pt`);
    results.push(r);
  }

  // ⑦-3 전면 사진 위 글(DS-54) — PowerPoint가 그린 장 그림에서 잰다: 글 상자 안에서 글 색과 밝기 비가 모자란 화소의 몫
  // (어두운 막이 그려지지 않았거나 모습이 막을 옅게 바꿨을 때 드러난다. 미리보기 그림으로는 판정하지 않는다)
  {
    const r = item('photo', '전면 사진 위 글(DS-54)');
    const photos = layout.slides.filter((sl) => sl.elements.some((e) => e.kind === 'image' && e.bleed));
    const P = tokens.fm.photo;
    const inkL = luminance(...rgbOf(tokens.color('dark-ink')));
    const dimL = (inkL + 0.05) / P['min-contrast'] - 0.05; // 바탕이 이보다 밝으면 비가 모자란다
    let seen = 0;
    for (const sl of session?.skipped ? [] : photos) {
      const file = qaDir && path.join(qaDir, 'png', `slide-${String(sl.n).padStart(2, '0')}.png`);
      if (!file || !fs.existsSync(file)) continue;
      const img = decodePNG(fs.readFileSync(file));
      const k = img.width / layout.canvas[0];
      seen += 1;
      for (const e of sl.elements.filter((x) => x.kind === 'text')) {
        const [x, y, w, h] = (e.content || e.box).map((v) => Math.round(v * k));
        let dim = 0;
        let all = 0;
        for (let py = Math.max(0, y); py < Math.min(img.height, y + h); py += 2) {
          for (let px = Math.max(0, x); px < Math.min(img.width, x + w); px += 2) {
            const i = (py * img.width + px) * 4;
            all += 1;
            if (luminance(img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]) > dimL) dim += 1;
          }
        }
        if (all && dim / all > P['max-dim-share']) warn(r, `${sl.id} ${e.id}: 글 뒤가 밝아 읽기 어렵습니다(글 자리의 ${Math.round((dim / all) * 100)}%가 밝기 비 ${P['min-contrast']} 미만) — 사진을 바꾸거나 어두운 쪽으로 자릅니다`);
      }
    }
    if (!photos.length || !seen) r.status = 'SKIP';
    if (photos.length && !seen) r.details.push(session?.skipped ? 'PowerPoint 연동 없음 — 장 그림으로 재지 않음' : '장 그림 없음 — deck shots 뒤에 다시');
    else if (seen && r.status === 'PASS') r.details.push(`사진 장 ${seen}개`);
    results.push(r);
  }

  // ⑧ 받은 사람에게 보이면 안 되는 작업 폴더 경로. 고정한 옛 판은 주의 — 판을 고치면 승인이 깨지고, finalize가 사본에서 지운다
  {
    const r = item('paths', '파일 경로가 남지 않음');
    const flag = path.basename(outDir) === 'work' ? fail : warn;
    const home = os.homedir();
    let descr = 0;
    const others = [];
    for (const n of names) {
      if (!/\.(xml|rels)$/.test(n)) continue;
      const xml = await zip.file(n).async('string');
      const k = pathDescrs(xml);
      descr += k;
      if (!k && home.length > 1 && xml.includes(home)) others.push(n);
    }
    if (descr) flag(r, `그림 설명 ${descr}곳에 작업 폴더 경로 — ${flag === fail ? '다시 render' : 'deck finalize가 최종본에서 지웁니다'}`);
    if (others.length) flag(r, `홈 폴더 경로가 든 파트: ${others.join(', ')}`);
    results.push(r);
  }

  // 보고서
  const ok = !results.some((x) => x.status === 'FAIL' || x.noQuery); // 줄 조회 생략 판은 최종 PASS가 될 수 없다
  const md = [
    `# 자동 검사 보고서`,
    '',
    `- 덱: ${layout.deck} · ${layout.slides.length}장 · ${layout.mode === 'present' ? '발표형' : '읽기형'}`,
    `- 대상: ${path.relative(deckDir, outDir) || outDir}`,
    `- 판정: **${ok ? 'PASS' : 'FAIL'}**`,
    '',
    '| 검사 | 결과 | 내용 |',
    '|---|---|---|',
    ...results.map((x) => `| ${x.title} | ${x.status} | ${x.details.slice(0, 3).join('<br>').replace(/\|/g, '\\|') || '-'} |`),
    '',
    ...results.filter((x) => x.details.length > 3).flatMap((x) => [`## ${x.title}`, '', ...x.details.map((d) => `- ${d}`), '']),
  ].join('\n');
  if (qaDir) {
    fs.mkdirSync(qaDir, { recursive: true });
    fs.writeFileSync(path.join(qaDir, 'auto-report.md'), md);
    fs.writeFileSync(path.join(qaDir, 'auto-report.json'), JSON.stringify({ ok, results }, null, 1));
  }
  return { ok, results, md };
}

/**
 * DS-35 — 같은 줄에 나란한 글이 grid.text-gap보다 가까운 쌍(겹침 포함).
 * 상자가 아니라 글 범위(줄마다 잰 폭 · 정렬)로 본다 — 숫자 상자와 단위처럼 상자는 떨어져도 글자가 붙는 경우를 잡는다.
 * 반환 [{ slide, a, b, gap }] (gap < 0이면 글자가 겹침)
 */
export function textGaps(layout, tokens) {
  const min = tokens.fm.grid['text-gap'] ?? 0;
  const out = [];
  if (!min) return out;
  for (const sl of layout.slides) {
    const ext = [];
    for (const e of sl.elements) {
      if (e.kind !== 'text' || !e.predicted || !e.role) continue;
      const [x, y, w, h] = e.content || e.box;
      let tw = 0;
      for (const p of e.predicted) for (const ln of p) tw = Math.max(tw, lineWidth(tokens, e.role, String(ln)));
      tw = Math.min(tw, w);
      if (tw <= 0) continue;
      const x0 = e.align === 'center' ? x + (w - tw) / 2 : e.align === 'right' ? x + w - tw : x;
      ext.push({ id: e.id, x0, x1: x0 + tw, y0: y, y1: y + h });
    }
    for (let i = 0; i < ext.length; i++) {
      for (let j = i + 1; j < ext.length; j++) {
        const a = ext[i], b = ext[j];
        const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
        if (oy <= 1) continue;
        const gap = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
        if (gap < min - 0.05) out.push({ slide: sl.id, a: a.id, b: b.id, gap: Math.round(gap * 10) / 10 });
      }
    }
  }
  return out;
}
