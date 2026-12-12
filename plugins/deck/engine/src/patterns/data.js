// 데이터 장: 차트 · 표. 메모(note)가 있으면 본문 8단 + 오른쪽 4단 메모.
import { text, NOTE_BUDGET } from './common.js';
import { asideCards, ASIDE_SCHEMA } from './blocks.js';
import { chartArgs, chartFacts, CHART_TYPES, isShapeChart } from '../charts.js';
import { drawPlot, plotNames } from './plots.js';
import { tableArgs } from '../tables.js';
import { missingGlyphs, lineWidth } from '../text.js';

function noteBlock(ctx, s, y, bottom) {
  const nb = ctx.grid.span(8, 4);
  return text(ctx, `${s.id}.note`, 'body', { x: nb.x, y, w: nb.w, h: bottom - y }, s.note, { paraGap: ctx.tokens.card().listGap });
}

/** 오른쪽 4단: 옆 숫자(aside) 카드 → 그 아래 메모. 반환 요소 배열 */
function sideColumn(ctx, s, y, bottom) {
  const els = [];
  let top = y;
  if (s.aside) {
    const nb = ctx.grid.span(8, 4);
    const r = asideCards(ctx, s, { x: nb.x, y, w: nb.w }, bottom);
    els.push(...r.els);
    top = r.bottom + ctx.tokens.card().sectionGap;
  }
  if (s.note) els.push(noteBlock(ctx, s, top, bottom));
  return els;
}

const noteSchema = { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3 };

export const chart = {
  name: 'chart',
  chrome: true,
  summary: '차트 하나(+ 오른쪽 메모 선택). 회색 맥락 + 강조 하나, 직접 라벨. 유형 고르기: deck-compose references/chart-catalog.md',
  budget: [
    'chart.type 네이티브(데이터 편집): bar | bar-h | stacked | stacked-h | stacked-100 | line | area | combo | doughnut | waterfall | scatter | bubble',
    'chart.type 도형(DV-14, PowerPoint에 유형 없음): funnel | progress | slope | treemap | sankey | venn',
    'waterfall: categories = [처음, 항목…, 끝] · series = [합계 [처음, 끝], 증감 [항목…](감소는 음수)] — 사실 값 그대로',
    'stacked-100: 범주마다 합이 100인 비중 값 · area: 누적 면적, 라벨은 마지막 점에만',
    'scatter · bubble: categories = 점 이름 · series = [x, y(, 크기)] — 계열 이름이 축 이름(단위 포함), highlight = 점 이름',
    'funnel: series 하나(단계 값, 줄어드는 순) · conversion: false로 전환율 끔 · 기본 강조 = 마지막 단계',
    'progress: series = [실적, 목표(선택)] · max: 선택(예: 100 — 없으면 목표가 있을 때 가장 큰 값이 막대 끝) · 목표는 눈금 + 오른쪽 「계열 이름 값」',
    'slope: series = [앞 시점, 뒤 시점](계열 이름 = 시점) · 항목 2–7개',
    'treemap: series 하나 · 항목 12개 이하, 작은 항목은 「기타」로',
    'sankey: links [{ from, to, value, fact }] · 노드 7개 이하 · highlight = 노드 이름',
    'venn: sets 2–3개 [{ name, value?, fact?, desc? }] · overlap { label, value?, fact? } — 원 크기는 같고 값은 라벨',
    '범주 12개 · 계열 4개 이하(DV-06)',
    'progress: 목표 계열이 있을 때. 없으면 bar-h · cards(DV-15)',
    'line: 계열 하나면 점 7개 이상(6개 이하는 bar) · 점 2개뿐이면 slope(항목 여럿) 또는 bar · cards(지표 하나) · doughnut: 조각 2–3개 — 어긋나면 빌드 주의(DV-15)',
    'highlight: 제목이 말하는 값(범주 또는 계열 이름) · 주인공 카드가 다른 값이면 none(강조 없음, DS-01) · 폭포만 같은 방향 막대 여러 개를 배열로([인건비, 폐기])',
    `${NOTE_BUDGET}, 문단마다 3줄 이내(4단 폭)`,
    'series[].fact 또는 footnotes로 출처 연결(DV-09) · 막대 하나를 여러 계열로 쌓은 구성(계열마다 값 하나)은 chart.fact 하나로 — 계열 차례 = 사실 목록 차례',
    'aside: 선택 1–3개 { value, unit, label, desc } — 오른쪽 4단 숫자 카드(차트에서 끌어낸 핵심 값). note는 그 아래',
  ],
  schema: {
    required: ['chart'],
    properties: {
      chart: {
        type: 'object',
        required: ['type'],
        properties: {
          type: { enum: CHART_TYPES },
          unit: { type: 'string' },
          categories: { type: 'array', minItems: 1 },
          series: {
            type: 'array', minItems: 1,
            items: {
              type: 'object', required: ['name', 'values'],
              properties: { name: { type: 'string' }, values: { type: 'array', items: { type: 'number' } }, fact: { type: 'string' }, axis: { enum: ['primary', 'secondary'] }, kind: { enum: ['bar', 'line'] }, format: { type: 'string' } },
            },
          },
          fact: { type: 'string' }, // 계열마다 값이 하나인 구성 차트: 계열 차례 = 사실 목록 차례(계열 fact가 우선)
          highlight: { anyOf: [{ type: ['string', 'number'] }, { type: 'array', minItems: 1, items: { type: ['string', 'number'] } }] }, // 배열 = 폭포 차트의 같은 방향 막대 묶음(DV-02 예외)
          format: { type: 'string' },
          labels: { type: 'boolean' },
          max: { type: 'number', exclusiveMinimum: 0 },
          conversion: { type: 'boolean' },
          links: {
            type: 'array', minItems: 1,
            items: { type: 'object', required: ['from', 'to', 'value'], additionalProperties: false, properties: { from: { type: 'string' }, to: { type: 'string' }, value: { type: 'number' }, fact: { type: 'string' } } },
          },
          sets: {
            type: 'array', minItems: 2, maxItems: 3,
            items: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string' }, value: { type: 'number' }, fact: { type: 'string' }, desc: { type: 'string' } } },
          },
          overlap: { type: 'object', required: ['label'], additionalProperties: false, properties: { label: { type: 'string' }, value: { type: 'number' }, fact: { type: 'string' } } },
        },
        allOf: [
          { if: { required: ['type'], properties: { type: { const: 'sankey' } } }, then: { required: ['links'] } },
          { if: { required: ['type'], properties: { type: { const: 'venn' } } }, then: { required: ['sets'] } },
          { if: { required: ['type'], properties: { type: { not: { enum: ['sankey', 'venn'] } } } }, then: { required: ['categories', 'series'] } },
        ],
      },
      note: noteSchema,
      aside: ASIDE_SCHEMA,
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const els = [];
    const box = s.note || s.aside ? ctx.grid.span(0, 8) : { x: a.x, w: a.w };
    let y = a.y;
    const cap = ctx.tokens.style('caption');
    const shape = isShapeChart(s.chart.type);
    const cf = chartFacts(s.chart);
    // 머리 줄: 「단위: …」 + 계열 범례(직접 그림 — 차트 기본 범례는 위 가운데라 쓰지 않음)
    let lx = box.x;
    if (s.chart.unit) {
      // 차트의 출처 표시는 단위 뒤 위첨자로(장에 출처가 둘 이상일 때만 번호가 보임 — facts.js footnoteTracker)
      const unit = `단위: ${s.chart.unit}`;
      const facts = [...new Set(cf.map((x) => x.fact).filter(Boolean))];
      const unitText = unit + facts.map((f) => `[^${f}]`).join('');
      // 폭 = 글 + 위첨자 번호(lineWidth가 잼) + 여유 1em
      const uw = Math.min(box.w, lineWidth(ctx.tokens, 'caption', unitText) + cap.size);
      els.push(text(ctx, `${s.id}.unit`, 'caption', { x: box.x, y, w: uw }, [unitText], { maxLines: 1 }));
      lx = box.x + uw + 16;
    }
    const legendOf = (args) => {
      if (!args.legend?.length) return;
      const key = 8;
      args.legend.forEach((g, i) => {
        const ky = y + (cap.lineSpacing - key) / 2;
        if (g.kind === 'line') els.push({ kind: 'line', id: `${s.id}.key${i + 1}`, x1: lx, y1: y + cap.lineSpacing / 2, x2: lx + 12, y2: y + cap.lineSpacing / 2, color: g.color, width: ctx.tokens.fm.stroke.data });
        else els.push({ kind: 'rect', id: `${s.id}.key${i + 1}`, x: lx, y: ky, w: key, h: key, fill: g.color });
        const tx = lx + (g.kind === 'line' ? 12 : key) + 6;
        const tw = lineWidth(ctx.tokens, 'caption', g.name) + cap.size;
        els.push(text(ctx, `${s.id}.legend${i + 1}`, 'caption', { x: tx, y, w: tw }, [g.name], { maxLines: 1 }));
        lx = tx + tw + 12;
      });
      if (lx > box.x + box.w + 0.5) ctx.issue('warn', `${s.id}.legend`, '범례가 차트 폭을 넘습니다 — 계열 이름을 줄이세요', 'DV-03');
    };
    // 범례가 없는 유형: 도넛(이름에 비중) · 폭포 · 산점 · 버블(점 이름 직접 라벨) · 선(끝에 계열 이름 — backlog #10) · 도형 차트(직접 라벨)
    const noLegend = shape || ['doughnut', 'waterfall', 'scatter', 'bubble', 'line'].includes(s.chart.type);
    const headRow = !!s.chart.unit || (!noLegend && s.chart.series.length > 1);
    const headH = headRow ? cap.lineSpacing + 8 : 0;
    for (const x of cf) if (x.fact) ctx.foot.use(x.fact);
    const labelPs = ctx.tokens.style('caption').ps;
    const signs = s.chart.type === 'waterfall' ? ['−', '+'] : [];
    const names = shape ? plotNames(s.chart) : [...s.chart.categories, ...s.chart.series.map((x) => x.name)];
    const miss = missingGlyphs([...names, ...signs].join(' '), labelPs);
    if (miss.length) ctx.issue('error', `${s.id}.chart`, `차트 라벨에 글꼴에 없는 글자 ${miss.join(' ')}`, 'AT-22');
    if (shape && Array.isArray(s.chart.highlight)) {
      ctx.issue('error', `${s.id}.chart`, 'highlight 여러 개는 폭포 차트(waterfall)에서만 받습니다 — 같은 방향 막대 묶음(DV-02)', 'DV-02');
      return els;
    }
    if (shape) {
      // 도형 차트(DV-14): 머리 줄 아래 영역에 네이티브 도형으로 — 값 검사는 plots.js
      els.push(...drawPlot(ctx, s, { x: box.x, y: y + headH, w: box.w, h: a.bottom - (y + headH) }));
      els.push(...sideColumn(ctx, s, a.y + headH, a.bottom));
      return els;
    }
    // waterfall의 값 수는 chartArgs(waterfallSeries)가 검사한다
    if (s.chart.type !== 'waterfall') for (const se of s.chart.series) if (se.values.length !== s.chart.categories.length) ctx.issue('error', `${s.id}.chart`, `계열 ${se.name}의 값 ${se.values.length}개 ≠ 범주 ${s.chart.categories.length}개`, 'DV');
    // 산점 · 버블: 축 이름(계열 이름)을 축 끝에 가로로 — 세로축 이름은 차트 위 왼쪽, 가로축 이름은 차트 아래 오른쪽(DV-05)
    const xy = ['scatter', 'bubble'].includes(s.chart.type);
    const axisH = xy ? cap.lineSpacing + 4 : 0;
    let args;
    try {
      args = chartArgs(ctx.tokens, s.chart, { w: box.w, h: a.bottom - (y + headH) - 2 * axisH });
    } catch (e) {
      ctx.issue('error', `${s.id}.chart`, e.message, 'DV');
      return els;
    }
    // 주의의 원자는 메시지 끝 「(DV-nn)」 · 「(DS-nn)」을 따른다 — 없으면 DV-06(범주 · 계열 한도)
    for (const w of args.warnings) ctx.issue('warn', `${s.id}.chart`, w, w.match(/\(((?:DV|DS)-\d{2})\)$/)?.[1] || 'DV-06');
    legendOf(args);
    y += headH;
    if (xy) {
      const [xs, ys, sz] = s.chart.series;
      els.push(text(ctx, `${s.id}.y-name`, 'caption', { x: box.x, y, w: box.w / 2 }, [ys.name], { maxLines: 1 }));
      y += axisH;
      const chartH = a.bottom - y - axisH;
      els.push({ kind: 'chart', id: `${s.id}.chart`, x: box.x, y, w: box.w, h: chartH, chart: s.chart, args });
      const half = box.w / 2;
      if (sz) els.push(text(ctx, `${s.id}.size-name`, 'caption', { x: box.x + args.plot.left, y: y + chartH, w: half - args.plot.left }, [`원 크기: ${sz.name}`], { maxLines: 1 }));
      els.push(text(ctx, `${s.id}.x-name`, 'caption', { x: box.x + half, y: y + chartH, w: half - args.plot.right }, [xs.name], { maxLines: 1, align: 'right' }));
    } else {
      els.push({ kind: 'chart', id: `${s.id}.chart`, x: box.x, y, w: box.w, h: a.bottom - y, chart: s.chart, args });
    }
    els.push(...sideColumn(ctx, s, a.y + headH, a.bottom));
    return els;
  },
};

export const table = {
  name: 'table',
  chrome: true,
  summary: '네이티브 표(+ 오른쪽 메모 선택). 머리 행 아래 선 하나, 행 사이 머리카락 선, 숫자 오른쪽',
  budget: [
    '8행 × 6열 이하(DV-24)', '셀은 1–2줄',
    '강조 행: rows의 { cells, strong: true } — 600 + 옅은 강조 면 · 강조 열: columns[].highlight: true — 600 + 옅은 강조 면(각각 하나, 글자는 잉크 · DV-23)',
    '표만 두지 않는다 — 강조 행·강조 열·aside·takeaway 가운데 하나로 핵심 값을 끌어낸다(DS-40)',
    `aside: 선택 1–3개 숫자 카드(오른쪽 4단) · ${NOTE_BUDGET}(DS-42)`,
  ],
  schema: {
    required: ['table'],
    properties: {
      table: {
        type: 'object',
        required: ['columns', 'rows'],
        properties: {
          unit: { type: 'string' },
          columns: {
            type: 'array', minItems: 1,
            items: { type: 'object', required: ['label'], properties: { label: { type: 'string' }, align: { enum: ['left', 'right', 'center'] }, width: { type: 'number' }, highlight: { type: 'boolean' } } },
          },
          rows: { type: 'array', minItems: 1 },
          facts: { type: 'array', items: { type: 'string' } },
        },
      },
      note: noteSchema,
      aside: ASIDE_SCHEMA,
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const els = [];
    const box = s.note || s.aside ? ctx.grid.span(0, 8) : { x: a.x, w: a.w };
    let y = a.y;
    const cap = ctx.tokens.style('caption');
    const unitH = s.table.unit ? cap.lineSpacing + 4 : 0;
    const args = tableArgs(ctx.tokens, s.table, { x: box.x, y: y + unitH, w: box.w }, `${s.id}.table`);
    for (const m of args.issues) ctx.issue(m.includes('AT-22') ? 'error' : 'warn', `${s.id}.table`, m, m.includes('AT-22') ? 'AT-22' : 'DV-24');
    const tfacts = [...new Set([...(s.table.facts || []), ...args.refs])];
    // 표의 출처 표시도 단위 뒤 위첨자로(셀 안 [^F-xx]는 셀에 그리지 않고 여기로 모은다)
    if (s.table.unit) els.push(text(ctx, `${s.id}.unit`, 'caption', { x: box.x, y, w: box.w }, [`단위: ${s.table.unit}${tfacts.map((f) => `[^${f}]`).join('')}`], { maxLines: 1 }));
    y += unitH;
    for (const f of tfacts) ctx.foot.use(f);
    if (y + args.height > a.bottom + 0.5) ctx.issue('error', `${s.id}.table`, `표 높이 ${args.height.toFixed(0)}pt가 본문 영역을 넘습니다(남은 ${(a.bottom - y).toFixed(0)}pt)`, 'DV-24');
    els.push({ kind: 'table', id: `${s.id}.table`, x: box.x, y, w: box.w, h: args.height, args });
    els.push(...sideColumn(ctx, s, a.y + (s.table.unit ? cap.lineSpacing + 4 : 0), a.bottom));
    return els;
  },
};
