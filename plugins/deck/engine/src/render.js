// 요소 목록(pt 좌표) → pptxgenjs 호출. 패턴은 요소만 돌려주고, 그리는 일은 여기서만 한다.
import PptxGenJS from 'pptxgenjs';
import { inch } from './grid.js';
import { frameRole } from './tokens.js';
import { toRuns } from './text.js';
import { chartArgs } from './charts.js';
import { iconPoints, pathPoints } from './icons.js';
import { storedView } from './images.js';

// pptxgenjs는 문서 속성(제목·회사)을 이스케이프하지 않는다 → 직접 이스케이프
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 덱 만들기: 슬라이드 크기(design/base.yaml sizes) · 테마 서체 · 마스터 3종(CONTENT · FRAME · FRAME_DARK) */
export function createPresentation(tokens, grid, deck) {
  const pptx = new PptxGenJS();
  if (tokens.layout) pptx.layout = tokens.layout;
  else {
    // 내장 크기가 없는 것(A4 가로 등)은 canvas(pt)로 정의한다
    const name = `DECK_${tokens.size || 'CUSTOM'}`.toUpperCase();
    pptx.defineLayout({ name, width: inch(grid.W), height: inch(grid.H) });
    pptx.layout = name;
  }
  pptx.title = esc(deck.title);
  if (deck.company) pptx.company = esc(deck.company);
  if (deck.author) pptx.author = esc(deck.author);
  const tf = tokens.themeFonts();
  pptx.theme = { headFontFace: tf.major, bodyFontFace: tf.minor };

  const title = tokens.style('title');
  const src = tokens.style('source');
  // 회사 양식(grid.titleBox · grid.frames): 제목 자리는 양식 것 — 여기서 만든 마스터는 빌드 뒤 양식의 마스터 · 레이아웃으로 바뀐다(post/template.js)
  const at = (tb, st) => (tb
    ? { x: inch(tb.x), y: inch(tb.y), w: inch(tb.w), h: inch(tb.h), margin: tb.inset, valign: tb.valign, align: tb.align }
    : { x: inch(grid.mx), y: inch(grid.titleY), w: inch(grid.titleW), h: inch(st.lineSpacing * 2), margin: 0, valign: 'top', align: 'left' });
  pptx.defineSlideMaster({
    title: 'CONTENT',
    background: { color: tokens.color('bg') },
    objects: [
      {
        placeholder: {
          options: {
            name: 'title', type: 'title',
            ...at(grid.titleBox, title),
            fontFace: title.face, fontSize: title.size, color: title.color, lineSpacing: title.lineSpacing,
          },
          text: '',
        },
      },
    ],
    slideNumber: {
      x: inch(grid.right - 64), y: inch(grid.footerY + grid.footerH - src.lineSpacing), w: inch(64), h: inch(src.lineSpacing),
      fontFace: src.face, fontSize: src.size, color: src.color, align: 'right', margin: 0,
    },
  });
  // 틀 장(표지·간지·진술·마무리): 제목 placeholder 하나. 시작선은 patterns/common.js frameTitleY와 같다.
  const cover = tokens.style('cover');
  const fy = grid.snap(grid.H * 0.36);
  for (const [name, bg, ink] of [['FRAME', 'bg', 'ink'], ['FRAME_DARK', 'dark-bg', 'dark-ink']]) {
    pptx.defineSlideMaster({
      title: name,
      background: { color: tokens.color(bg) },
      objects: [
        {
          placeholder: {
            options: {
              name: 'title', type: 'title',
              x: inch(grid.mx), y: inch(fy), w: inch(grid.contentW), h: inch(cover.lineSpacing * 2),
              fontFace: cover.face, fontSize: cover.size, color: tokens.color(ink), margin: 0, valign: 'top', align: 'left', lineSpacing: cover.lineSpacing,
            },
            text: '',
          },
        },
      ],
    });
  }
  for (const [role, f] of Object.entries(grid.frames || {})) {
    const st = tokens.style(frameRole(role));
    pptx.defineSlideMaster({
      title: `TPL_${role.toUpperCase()}`,
      background: { color: f.bg || tokens.color(f.dark ? 'dark-bg' : 'bg') },
      objects: [{ placeholder: { options: { name: 'title', type: 'title', ...at(f.title, st), fontFace: st.face, fontSize: st.size, color: st.color, lineSpacing: st.lineSpacing }, text: '' } }],
    });
  }
  return pptx;
}

/**
 * 둥근 사각형(prstGeom roundRect)의 글 영역은 모서리 때문에 사방 r·(1 − 1/√2)만큼 안쪽에서 시작하고, bodyPr 여백은 그 안에서 다시 더해진다.
 * 설계 여백(inset) 그대로 적으면 글 폭이 예측보다 좁아 줄이 하나 더 나온다(r 8pt면 4.7pt) → 모서리 몫을 빼고 적어 화면 여백 = 설계 여백
 */
export function roundRectInset(el) {
  const r = Math.min(el.shape.radius, el.w / 2, el.h / 2);
  const il = r * (1 - Math.SQRT1_2);
  const inset = Array.isArray(el.inset) ? el.inset : Array(4).fill(el.inset || 0);
  return inset.map((v) => Math.max(0, v - il));
}

function lineArgs(el) {
  const x = Math.min(el.x1, el.x2);
  const y = Math.min(el.y1, el.y2);
  return {
    x: inch(x), y: inch(y), w: inch(Math.max(Math.abs(el.x2 - el.x1), 0.01)), h: inch(Math.max(Math.abs(el.y2 - el.y1), 0.01)),
    flipH: el.x2 < el.x1, flipV: el.y2 < el.y1,
  };
}

/**
 * 요소 그리기. ctx = { tokens, footnote(factId) → 번호|null }
 * 반환: 차트 라벨 계획 [{ objectName, plan }] — 후처리가 계열별 라벨을 고친다.
 */
export function renderElements(pptx, slide, els, ctx) {
  const { tokens } = ctx;
  const plans = [];
  for (const el of els) {
    switch (el.kind) {
      case 'text': {
        const runs = toRuns(tokens, el.layout, { align: el.align, balance: el.balance, footnote: ctx.footnote });
        if (el.placeholder) {
          slide.addText(runs, { placeholder: el.placeholder, objectName: el.id });
          break;
        }
        const o = {
          x: inch(el.x), y: inch(el.y), w: inch(el.w), h: inch(el.h),
          margin: el.inset ? el.inset : 0, valign: el.valign || 'top', align: el.align || 'left',
          fit: 'none', wrap: !el.nowrap, objectName: el.id,
        };
        if (el.shape) {
          o.shape = el.shape.radius ? pptx.ShapeType.roundRect : pptx.ShapeType.rect;
          o.fill = { color: tokens.color(el.shape.fill) };
          if (el.shape.radius) {
            o.rectRadius = inch(el.shape.radius);
            o.margin = roundRectInset(el);
          }
          o.line = el.shape.line ? { color: tokens.color(el.shape.line.color), width: el.shape.line.width } : { type: 'none' };
        } else {
          o.isTextBox = true;
        }
        slide.addText(runs, o);
        break;
      }
      case 'rect':
      case 'ellipse': {
        const type = el.kind === 'ellipse' ? pptx.ShapeType.ellipse : el.radius ? pptx.ShapeType.roundRect : pptx.ShapeType.rect;
        const o = { x: inch(el.x), y: inch(el.y), w: inch(el.w), h: inch(el.h), objectName: el.id };
        if (el.fill) o.fill = { color: tokens.color(el.fill), ...(el.alpha != null ? { transparency: 100 - el.alpha } : {}) }; // 없으면 pptxgenjs가 <a:noFill/> · alpha(%)는 덮는 정도(사진 위 어두운 막)
        o.line = el.line ? { color: tokens.color(el.line.color), width: el.line.width } : { type: 'none' };
        if (el.radius && el.kind === 'rect') o.rectRadius = inch(el.radius);
        slide.addShape(type, o);
        break;
      }
      case 'line': {
        const line = { color: tokens.color(el.color), width: el.width };
        if (el.head) line.beginArrowType = el.head;
        if (el.tail) line.endArrowType = el.tail;
        if (el.dash) line.dashType = el.dash;
        slide.addShape(pptx.ShapeType.line, { ...lineArgs(el), line, objectName: el.id });
        break;
      }
      case 'arc': {
        const line = { color: tokens.color(el.color), width: el.width };
        if (el.tail) line.endArrowType = el.tail;
        if (el.head) line.beginArrowType = el.head;
        slide.addShape(pptx.ShapeType.arc, {
          x: inch(el.x), y: inch(el.y), w: inch(el.w), h: inch(el.h),
          angleRange: [el.start, el.end], line, objectName: el.id,
        });
        break;
      }
      case 'chart': {
        const a = el.args || chartArgs(tokens, el.chart);
        const box = { x: inch(el.x), y: inch(el.y), w: inch(el.w), h: inch(el.h), objectName: el.id };
        if (Array.isArray(a.type)) slide.addChart(a.type, { ...a.options, ...box });
        else slide.addChart(a.type, a.data, { ...a.options, ...box });
        plans.push({ objectName: el.id, plan: a.labelPlan, chart: a.chartPlan });
        break;
      }
      case 'table': {
        slide.addTable(el.args.rows, el.args.options);
        break;
      }
      case 'icon': {
        // Lucide 아이콘 = 사용자 도형 하나(채움 없음, 윤곽선만). 둥근 선 끝·꺾임은 후처리가 넣는다
        slide.addShape(pptx.ShapeType.custGeom, {
          x: inch(el.x), y: inch(el.y), w: inch(el.w), h: inch(el.h),
          points: iconPoints(el.name, inch(el.w)),
          line: { color: tokens.color(el.color), width: el.stroke },
          objectName: el.id, // fill을 주지 않아야 <a:noFill/>이 적힌다(type:'none'은 아무것도 안 적음)
          altText: `Lucide: ${el.name}`,
        });
        break;
      }
      case 'path': {
        // 도형 차트의 면(깔때기 띠 · 생키 띠 · 벤 겹침 · 피라미드 층) = 사용자 도형 하나.
        // d는 요소 상자 왼쪽 위 기준 pt 좌표의 SVG 경로 — 인치로 바꿔 넣는다
        const o = {
          x: inch(el.x), y: inch(el.y), w: inch(el.w), h: inch(el.h),
          points: pathPoints(el.d, 1 / 72, el.id),
          objectName: el.id,
        };
        if (el.fill) o.fill = { color: tokens.color(el.fill) };
        o.line = el.line ? { color: tokens.color(el.line.color), width: el.line.width } : { type: 'none' };
        slide.addShape(pptx.ShapeType.custGeom, o);
        break;
      }
      case 'image': {
        // 비율은 images.js가 정한다: crop이 없으면 상자 = 그림 비율(늘이지 않음), crop이 있으면(cover) 그림 전체 크기로 놓고 창만 남긴다.
        // pptxgenjs sizing은 요소 크기를 그림 크기로 착각하므로 crop만, 그것도 전체 크기를 w·h로 줘서 쓴다(tech-notes)
        // 회전 정보가 있는 사진은 저장 모양의 틀을 돌려 놓는다(images.js storedView — PowerPoint는 EXIF 회전을 무시한다)
        const v = storedView(el);
        const rot = v.rotate ? { rotate: v.rotate } : {};
        if (v.crop) {
          const fw = v.w / (1 - v.crop.l - v.crop.r);
          const fh = v.h / (1 - v.crop.t - v.crop.b);
          slide.addImage({
            path: el.path, x: inch(v.x), y: inch(v.y), w: inch(fw), h: inch(fh), objectName: el.id, ...rot,
            sizing: { type: 'crop', x: inch(fw * v.crop.l), y: inch(fh * v.crop.t), w: inch(v.w), h: inch(v.h) },
          });
        } else {
          slide.addImage({ path: el.path, x: inch(v.x), y: inch(v.y), w: inch(v.w), h: inch(v.h), objectName: el.id, ...rot });
        }
        break;
      }
      default:
        throw new Error(`알 수 없는 요소 종류: ${el.kind}`);
    }
  }
  return plans;
}
