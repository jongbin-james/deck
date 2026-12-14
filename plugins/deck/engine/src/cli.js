#!/usr/bin/env node
// deck CLI — 엔진 명령. bin/deck이 이 파일을 부른다.
// 덱 폴더를 주지 않으면 이 창(Claude 세션)의 덱(decks/.sessions/), 없으면 decks/.current(마지막으로 연 덱)를 쓴다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { bindSession, claudePid, holderOf, readBinding, sessionId } from './sessions.js';

// Node 없이 플러그인을 깔면 npm 패키지가 빠진 채 「설치 성공」으로 끝난다(2026-12-11 실측) — 영어 오류 대신 푸는 법을 알린다
try {
  import.meta.resolve('js-yaml');
} catch {
  console.error('엔진에 필요한 부품(npm 패키지)이 설치되지 않았습니다 — Node 없이 플러그인을 설치하면 이렇게 됩니다.');
  console.error('Node가 있는 지금 `claude plugin update deck@jongbin-james-deck`을 실행하면 부품이 채워집니다(개발용은 cd engine && npm install). 끝나면 새 세션을 여세요.');
  process.exit(1);
}
const { IS_PLUGIN, PROJECT, ROOT, venvPython } = await import('./tokens.js');

const DECKS = path.join(PROJECT, 'decks');
const CURRENT = path.join(DECKS, '.current');
const DECK_TYPES = ['ir', 'proposal', 'report', 'strategy', 'training', 'product'];

/** progress 모듈에 lint를 꽂아 5단계 완료 조건에 「deck lint 오류 0」을 넣는다 */
async function withLinter() {
  const P = await import('./progress.js');
  const L = await import('./lint.js');
  P.setLinter(L.lintDeck);
  return P;
}

export function resolveDeck(arg) {
  if (arg) {
    const p = path.isAbsolute(arg) ? arg : fs.existsSync(path.resolve(arg)) ? path.resolve(arg) : path.join(DECKS, arg);
    if (!fs.existsSync(p)) throw new Error(`덱 폴더가 없습니다: ${arg}`);
    return p;
  }
  const sid = sessionId();
  const mine = readBinding(DECKS, sid);
  if (mine) return path.join(DECKS, mine.slug);
  // 이 창이 고른 덱이 없다 — 마지막에 연 덱, 덱이 하나뿐이면 그 덱. 다른 Claude 창이 만들고 있는 덱이면 쓰지 않는다
  const free = (slug) => {
    const other = holderOf(DECKS, slug, { except: [sid] });
    if (other && other.pid !== claudePid()) throw new Error(`${slug}는 다른 Claude 창이 만들고 있는 덱입니다. 이 창의 덱을 \`deck use <slug>\`로 정하거나 덱 폴더를 인자로 주세요.`);
    return path.join(DECKS, slug);
  };
  if (fs.existsSync(CURRENT)) {
    const slug = fs.readFileSync(CURRENT, 'utf8').trim();
    if (slug && fs.existsSync(path.join(DECKS, slug))) return free(slug);
  }
  const list = fs.existsSync(DECKS) ? fs.readdirSync(DECKS).filter((d) => fs.existsSync(path.join(DECKS, d, 'progress.json'))) : [];
  if (list.length === 1) return free(list[0]);
  throw new Error('어느 덱인지 모릅니다. 덱 폴더를 인자로 주거나 `deck use <slug>`로 정하세요.');
}

/** 이 창의 덱으로 정한다 — .current(마지막에 연 덱)와 세션 묶음. 다른 창이 만들고 있는 덱이면 거절 */
function choose(deckDir) {
  const slug = path.basename(deckDir);
  const sid = sessionId();
  const other = holderOf(DECKS, slug, { except: [sid] });
  if (other && other.pid !== claudePid()) throw new Error(`${slug}는 다른 Claude 창이 만들고 있는 덱입니다. 그 창에서 이어 가거나, 그 창을 닫은 뒤 다시 하세요.`);
  fs.mkdirSync(DECKS, { recursive: true });
  fs.writeFileSync(CURRENT, slug);
  return bindSession(DECKS, sid, slug, claudePid());
}

function versions(deckDir) {
  const out = path.join(deckDir, '04_out');
  if (!fs.existsSync(out)) return [];
  return fs.readdirSync(out).filter((d) => /^v\d+$/.test(d)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

/**
 * 판 폴더 — 작업본(04_out/work, render가 덮어씀)과 고정한 판(04_out/vN, snapshot이 만듦).
 * version: 'work' · 'vN' · 'N' · 'latest'(마지막 고정 판). 기본은 작업본.
 */
export function versionDir(deckDir, { version = 'work', next = false } = {}) {
  const vs = versions(deckDir);
  const out = path.join(deckDir, '04_out');
  if (next) return path.join(out, `v${vs.length ? Number(vs[vs.length - 1].slice(1)) + 1 : 1}`);
  if (version === true || version === 'work') return path.join(out, 'work');
  if (version === 'latest') {
    if (!vs.length) throw new Error('고정한 판이 없습니다. deck snapshot으로 작업본을 판으로 고정하세요.');
    return path.join(out, vs[vs.length - 1]);
  }
  return path.join(out, String(version).startsWith('v') ? String(version) : `v${version}`);
}
const qaDirOf = (deckDir, dir) => path.join(deckDir, '05_qa', path.basename(dir));

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      flags[k] = v;
    } else pos.push(a);
  }
  return { pos, flags };
}

function printIssues(issues) {
  const order = { error: 0, warn: 1 };
  for (const i of [...issues].sort((a, b) => order[a.level] - order[b.level])) {
    console.log(`  ${i.level === 'error' ? '오류' : '주의'} ${i.slide} ${i.id} ${i.rule ? `[${i.rule}]` : ''} ${i.msg}`);
  }
}

/** PowerPoint 세션 시간 예상(초) — 글 상자마다 줄 조회가 대부분. 제한 = 예상의 1.5배를 30초 단위로 올림, 최소 240 */
export function sessionEstimate(layoutFile, query = true) {
  let text = 0;
  let cells = 0;
  let other = 0;
  try {
    const l = JSON.parse(fs.readFileSync(layoutFile, 'utf8'));
    // 표 칸도 하나씩 조회한다 — 실측(3PL 사본 2026-12-12): 칸 1,400개에 약 120초
    for (const sl of l.slides || []) for (const el of sl.elements || []) (el.kind === 'text' ? (text += 1) : el.kind === 'table' && el.table ? (cells += el.table.rows * el.table.cols) : (other += 1));
  } catch {
    /* layout.json이 없으면 기본값 */
  }
  const seconds = Math.round(query ? 20 + 0.2 * text + 0.15 * cells + 0.05 * other : 20 + 0.02 * (text + cells + other));
  return { text, cells, other, seconds, timeout: Math.max(240, Math.ceil((1.5 * seconds) / 30) * 30) };
}

/** 화면에서 직접 고친 것을 덱에 옮기고 무엇이 됐는지 · 안 됐는지 알린다 */
async function applyEdits(pos, kind) {
  const P = await import('./progress.js');
  const { applyEditReview } = await import('./edit.js');
  const deck = resolveDeck(pos[2]);
  const { file, review } = P.loadReview(deck, pos[1]);
  if (review.kind !== kind) throw new Error(`${kind === 'draft' ? '시안 의견' : '직접 고친 내용이 든'} 파일이 아닙니다: ${pos[1]}`);
  const r = applyEditReview(deck, review, file);
  if (r.already) {
    console.log(`이미 옮긴 파일입니다(${r.at})`);
    return 0;
  }
  console.log(`deck.yaml에 옮김: ${r.summary || '바뀐 것 없음'}${r.carried ? ' · 목차 승인은 그대로 이어집니다' : ''}`);
  const st = r.story;
  if (st.edited.length || st.moved.length || st.removed.length) console.log(`  목차에도 옮김: 글 ${st.edited.length}장 · 자리 ${st.moved.length}장 · 뺀 장 ${st.removed.length}개`);
  for (const f of r.failed) console.log(`  옮기지 못함 — ${f.op.slide || ''} ${f.op.path || f.op.op}: ${f.reason}`);
  if (r.failed.length) console.log('  옮기지 못한 것은 사용자에게 쉬운 말로 알리고, 출처가 있는 숫자면 사실 피드백으로 다룹니다');
  if (r.logged) console.log(`  원장에 기록: ${r.logged}(사용자가 직접 고침 — 닫힘)`);
  console.log('  이제 deck render로 다시 그려 넘치는 장이 없는지 봅니다');
  return 0;
}

/** final/의 PPTX를 사용자가 PowerPoint에서 고쳤는데 아직 되읽지 않았으면 멈춘다 — 다시 만들면 그 손질이 사라진다 */
async function stopOnFinalDrift(deckDir, flags, { finalizing = false } = {}) {
  if (flags['drop-final-edits']) return;
  const { finalDrift } = await import('./pptx-import.js');
  const d = finalDrift(deckDir);
  // 사용자가 고친 파일을 그대로 최종본으로 쓰는 중이면(finalize --adopt), 새 최종본이 그 손질(자리 · 서식 · 새 개체)을 덮어쓴다
  if (!d && finalizing) {
    let adopted = '';
    try {
      adopted = /^adopted: (.+)$/m.exec(fs.readFileSync(path.join(deckDir, 'final', 'VERSION'), 'utf8'))?.[1] || '';
    } catch {}
    if (adopted) throw new Error(`지금 최종본은 사용자가 PowerPoint에서 고친 파일(${adopted})을 그대로 쓴 것입니다 — 새로 만들면 덱 원본에 없는 손질(자리 · 서식 · 새 개체)이 사라집니다.\n  AskUserQuestion으로 사용자에게 묻습니다: 고친 파일에서 이어 고칠지, 그 손질을 버리고 새로 만들지. 버리기로 정했으면 --drop-final-edits`);
  }
  if (d) throw new Error(`최종본(${d.rel})이 만든 뒤에 바뀌었습니다 — 사용자가 PowerPoint에서 고친 것으로 보입니다.\n  먼저 bin/deck import ${d.rel} 로 고친 것을 덱에 되읽으세요(그대로 다시 만들면 그 손질이 사라집니다).\n  그 손질을 버리기로 사용자가 정했으면 --drop-final-edits`);
}

const COMMANDS = {
  /**
   * import <고친.pptx> [덱] [--base vN] — PowerPoint에서 고친 파일을 읽어 바뀐 것을 나눠 보여 주고 기록(05_qa/review/import-N.json)
   * import apply <기록> [덱] — 바로 옮길 수 있는 것은 deck.yaml · 목차에, 확인이 필요한 것은 피드백으로
   * import rest <기록> <feedback|drop> [덱] — 원본에 옮길 칸이 없는 것(자리 · 서식 · 새 개체)의 처리. 그 파일을 최종본으로 쓰려면 finalize --adopt
   */
  async import(pos, flags) {
    const I = await import('./pptx-import.js');
    const P = await import('./progress.js');
    if (pos[0] === 'apply' || pos[0] === 'rest') {
      const deck = resolveDeck(pos[0] === 'rest' ? pos[3] : pos[2]);
      const { file, review } = P.loadReview(deck, pos[1] || '');
      if (pos[0] === 'rest') {
        const r = I.restImport(deck, review, file, pos[2]);
        console.log(r.already ? `이미 처리한 기록입니다(${r.rest})` : r.rest === 'feedback' ? `옮길 칸이 없는 것 ${r.count}건을 피드백 ${r.added.join(' · ')}로 적었습니다 — deck-feedback 차례로 틀에 맞게 반영합니다` : `옮길 칸이 없는 것 ${r.count}건은 반영하지 않습니다(${r.rest})`);
        return 0;
      }
      const r = await I.applyImport(deck, review, file);
      if (r.already) {
        console.log(`이미 옮긴 기록입니다(${r.at})`);
        return 0;
      }
      console.log(`deck.yaml에 옮김: ${r.summary || '바로 옮길 것 없음'}${r.carried ? ' · 목차 승인은 그대로 이어집니다' : ''}`);
      const st = r.story;
      if (st.edited.length || st.moved.length || st.removed.length) console.log(`  목차에도 옮김: 글 ${st.edited.length}장 · 자리 ${st.moved.length}장 · 뺀 장 ${st.removed.length}개`);
      if (r.asked.length) console.log(`  확인이 필요한 것 ${r.asked.length}건은 피드백 ${r.asked.join(' · ')}로 적었습니다 — deck-feedback 차례로 반영합니다(출처가 있는 숫자는 사실 피드백)`);
      if (r.manual.length) console.log(`  원본에 옮길 칸이 없는 것 ${r.manual.length}건(자리 · 서식 · 새 개체)이 남았습니다 — AskUserQuestion으로 묻습니다: 「틀에 맞게 다시 반영」(import rest <기록> feedback) · 「고친 파일을 그대로 최종본으로」(finalize --adopt <파일>) · 「반영하지 않음」(import rest <기록> drop)`);
      console.log('  이제 deck render로 다시 그려 넘치는 장이 없는지 봅니다');
      return 0;
    }
    const deck = resolveDeck(pos[1]);
    // 경로는 지금 폴더 기준, 없으면 덱 폴더 기준(final/이름.pptx · 00_inbox/이름.pptx)
    const given = [pos[0] && path.resolve(pos[0]), pos[0] && path.join(deck, pos[0])].find((f) => f && fs.existsSync(f) && fs.statSync(f).isFile());
    if (!given) throw new Error('고친 PPTX 파일 경로가 필요합니다: deck import <고친.pptx> [덱] [--base vN]');
    const plan = await I.planImport(deck, given, { base: typeof flags.base === 'string' ? flags.base : '' });
    console.log(plan.text);
    if (!plan.changes.length) return 0;
    const w = I.writeImport(deck, plan);
    console.log(`\n기록: ${w.rel}\n  옮기려면 bin/deck import apply ${w.rel}`);
    return 0;
  },

  async build(pos, flags) {
    const { build } = await import('./build.js');
    const deckDir = resolveDeck(pos[0]);
    // 작업본은 매번 비우고 다시 만든다(지난 실행의 PDF · 검사 결과가 남아 섞이지 않게)
    const outDir = versionDir(deckDir);
    for (const d of [outDir, qaDirOf(deckDir, outDir)]) fs.rmSync(d, { recursive: true, force: true });
    const r = await build({ deckDir, outDir });
    if (r.errors.length) {
      console.log('deck.yaml 스키마 오류:');
      for (const e of r.errors) console.log(`  ${e}`);
      return 1;
    }
    console.log(`빌드: ${path.relative(PROJECT, r.pptx)}`);
    if (r.issues.length) printIssues(r.issues);
    else console.log('  문제 없음');
    return r.ok ? 0 : 1;
  },

  // 빌드한 장의 배치를 글로 — 그림 없이 줄바꿈 · 빈 자리를 볼 때. 장 ID를 주면 그 장만
  async layout(pos, flags) {
    const { layoutView } = await import('./layoutview.js');
    const ids = pos.filter((p) => /^s\d+[a-z]*$/.test(p));
    const deckDir = resolveDeck(pos.find((p) => !ids.includes(p)));
    const file = path.join(versionDir(deckDir, { version: flags.version || 'work' }), 'layout.json');
    if (!fs.existsSync(file)) throw new Error('배치 자료가 없습니다 — deck build를 먼저 실행하세요');
    console.log(layoutView(JSON.parse(fs.readFileSync(file, 'utf8')), ids));
    return 0;
  },

  async pdf(pos, flags) {
    const { officeSession, officeBackend, fellBackNote } = await import('./office/index.js');
    const deckDir = resolveDeck(pos[0]);
    const dir = versionDir(deckDir, { version: flags.version || 'work' });
    const query = !flags['no-query'];
    const est = sessionEstimate(path.join(dir, 'layout.json'), query);
    const timeoutS = flags.timeout ? Number(flags.timeout) : est.timeout;
    if (officeBackend() !== 'none') console.log(`PowerPoint 세션: 글 상자 ${est.text}개${est.cells ? ` · 표 칸 ${est.cells}개` : ''} · 그 밖 ${est.other}개 → 예상 ${est.seconds}초, 제한 ${timeoutS}초${query ? '' : ' (줄 조회 생략)'}`);
    const r = await officeSession({
      pptx: path.join(dir, 'deck.pptx'),
      pdf: path.join(dir, 'deck.pdf'),
      roundtrip: path.join(dir, 'deck.roundtrip.pptx'),
      png: path.join(qaDirOf(deckDir, dir), 'png'), // 장 그림까지 내는 연동(win)만 쓴다 — 그 밖에는 shots가 PDF에서 그린다
      query,
      timeoutMs: timeoutS * 1000,
      what: `${path.basename(deckDir)} ${path.basename(dir)} PDF`,
      onWait: (o) => console.log(`PowerPoint 차례를 기다리는 중 — 다른 창이 쓰고 있습니다(${o?.what || '알 수 없음'}). 끝나면 이어서 합니다`),
    });
    if (!r.ok) {
      console.log(`PowerPoint 세션 실패: ${r.error}`);
      return 1;
    }
    if (fellBackNote(r)) console.log(fellBackNote(r));
    if (r.skipped) {
      fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ backend: r.backend, skipped: true, queried: false, shapes: [] }, null, 1));
      console.log('PowerPoint 연동 없음 — PPTX만 만들었습니다. PDF · 실제 줄바꿈 검사는 건너뛰고 엔진 줄 예측으로만 판정합니다(PDF는 PowerPoint에서 직접 저장)');
      return 0;
    }
    fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ backend: r.backend, ms: r.ms, queried: query, ...(r.pngs?.length ? { pngs: r.pngs.length } : {}), ...r.layout }, null, 1));
    console.log(`PDF: ${path.relative(PROJECT, path.join(dir, 'deck.pdf'))} (${(r.ms / 1000).toFixed(1)}초, ${query ? `도형 ${r.layout.shapes.length}개 조회` : '줄 조회 생략'})`);
    return 0;
  },

  async shots(pos, flags) {
    const { pdfToPngs, contactSheet, readyPngs } = await import('./shots.js');
    const deckDir = resolveDeck(pos[0]);
    const dir = versionDir(deckDir, { version: flags.version || 'work' });
    const qa = qaDirOf(deckDir, dir);
    const pdf = path.join(dir, 'deck.pdf');
    // 장 그림은 선택 기능 — PDF(PowerPoint 연동) · pdftoppm(poppler)이 없으면 건너뛴다. 눈 검사는 PDF를 직접 읽어도 된다
    if (!fs.existsSync(pdf)) {
      console.log('장 그림 건너뜀 — PDF 없음(PowerPoint 연동 없음)');
      return 0;
    }
    // 세션이 장 그림까지 냈으면(Windows) 그것을 쓴다 — PDF보다 새것일 때만
    let pngs = readyPngs(path.join(qa, 'png'), pdf);
    try {
      if (!pngs.length) pngs = pdfToPngs(pdf, path.join(qa, 'png'));
    } catch (e) {
      console.log(`장 그림 건너뜀 — pdftoppm 없음(선택: brew install poppler). 눈 검사는 ${path.relative(PROJECT, pdf)}를 직접 읽습니다`);
      return 0;
    }
    const sheet = contactSheet(pngs, path.join(qa, 'sheet.png'), { cols: 4, thumbW: 480 });
    // lab: design-critic이 읽을 추출 텍스트(공식 pptx 스킬의 slide_text.py) — .venv가 있을 때만
    const py = venvPython();
    let st = null;
    if (fs.existsSync(py)) {
      st = spawnSync(py, [path.join(ROOT, 'engine', 'vendor', 'anthropic-pptx', 'slide_text.py'), path.join(dir, 'deck.pptx')], { encoding: 'utf8' });
      if (st.status === 0) fs.writeFileSync(path.join(qa, 'text.md'), st.stdout);
      else console.log(`  주의 텍스트 추출 실패: ${(st.stderr || '').trim().split('\n').pop()}`);
    }
    console.log(`PNG ${pngs.length}장${sheet ? ` · 접촉 시트: ${path.relative(PROJECT, sheet)}` : (IS_PLUGIN ? '' : ' (접촉 시트 건너뜀 — .venv 없음)')}${st?.status === 0 ? ' · text.md' : ''}`);
    return 0;
  },

  // PowerPoint 없이 장 그림 — 시안 화면이 쓴다. 실제와 조금 다를 수 있어 판정에는 쓰지 않는다
  async preview(pos) {
    const { compose } = await import('./build.js');
    const { writePreviews } = await import('./preview/svg.js');
    const deckDir = resolveDeck(pos[0]);
    const scene = compose({ deckDir });
    if (scene.errors.length) throw new Error(`deck.yaml 스키마 오류: ${scene.errors[0]}`);
    const dir = path.join(qaDirOf(deckDir, versionDir(deckDir)), 'preview');
    const files = writePreviews(scene, dir);
    console.log(`미리보기 ${files.length}장: ${path.relative(PROJECT, dir)} — 차트 축 · 여백은 어림이라 PowerPoint와 조금 다를 수 있습니다`);
    return 0;
  },

  async check(pos, flags) {
    const { check } = await import('./check.js');
    const deckDir = resolveDeck(pos[0]);
    const dir = versionDir(deckDir, { version: flags.version || 'work' });
    const qa = qaDirOf(deckDir, dir);
    const r = await check({ deckDir, outDir: dir, qaDir: qa });
    for (const x of r.results) {
      console.log(`  ${x.status.padEnd(4)} ${x.title}`);
      if (x.status === 'FAIL' || x.status === 'WARN') for (const d of x.details.slice(0, 6)) console.log(`       - ${d}`);
    }
    console.log(`판정: ${r.ok ? 'PASS' : 'FAIL'} · 보고서 ${path.relative(PROJECT, path.join(qa, 'auto-report.md'))}`);
    return r.ok ? 0 : 1;
  },

  /** build → pdf → shots(PowerPoint가 없으면 preview) → check 한 번에 */
  async render(pos, flags) {
    await stopOnFinalDrift(resolveDeck(pos[0]), flags);
    const b = await COMMANDS.build(pos, flags);
    if (b !== 0 && !flags.force) {
      console.log('빌드 오류가 있어 멈춥니다(--force로 계속).');
      return b;
    }
    const pass = { timeout: flags.timeout, 'no-query': flags['no-query'] };
    if ((await COMMANDS.pdf(pos, pass)) !== 0) return 1;
    await COMMANDS.shots(pos, pass);
    // PowerPoint 그림이 없으면 미리보기라도 — 시안 화면에서 글만 보고 고르지 않게
    const deckDir = resolveDeck(pos[0]);
    const png = path.join(qaDirOf(deckDir, versionDir(deckDir)), 'png'); // 그리다 실패해도 빈 폴더는 남는다
    if (!fs.existsSync(png) || !fs.readdirSync(png).length) await COMMANDS.preview(pos, pass);
    return COMMANDS.check(pos, pass);
  },

  /** 작업본을 사용자에게 보여 줄 판(vN)으로 고정 — 시안 확인 · 수정본 확인 때만 */
  async snapshot(pos, flags) {
    const deckDir = resolveDeck(pos[0]);
    const work = versionDir(deckDir);
    const qaWork = qaDirOf(deckDir, work);
    if (!fs.existsSync(path.join(work, 'deck.pptx'))) throw new Error('작업본이 없습니다 — deck render 먼저');
    const spec = path.join(deckDir, '03_spec', 'deck.yaml');
    if (fs.existsSync(spec) && fs.statSync(spec).mtimeMs > fs.statSync(path.join(work, 'deck.pptx')).mtimeMs) throw new Error('deck.yaml이 작업본보다 새것입니다 — deck render 먼저');
    let auto = null;
    try {
      auto = JSON.parse(fs.readFileSync(path.join(qaWork, 'auto-report.json'), 'utf8'));
    } catch {}
    if (!auto?.ok && !flags.force) throw new Error('작업본 deck check가 PASS가 아닙니다 — 고치고 다시 render(정말 고정하려면 --force)');
    const last = versions(deckDir).at(-1);
    if (last && !flags.force) {
      const same = (a, b) => fs.existsSync(a) && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));
      if (same(path.join(deckDir, '04_out', last, 'deck.pptx'), path.join(work, 'deck.pptx'))) {
        console.log(`작업본이 ${last}과 같습니다 — 새 판을 만들지 않습니다`);
        return 0;
      }
    }
    const dest = versionDir(deckDir, { next: true });
    fs.cpSync(work, dest, { recursive: true });
    if (fs.existsSync(qaWork)) fs.cpSync(qaWork, qaDirOf(deckDir, dest), { recursive: true });
    console.log(`판 고정: ${path.relative(PROJECT, dest)}${auto?.ok ? '' : ' (check FAIL인 채 --force)'}`);
    return 0;
  },

  // 인자 없으면 이름과 쓰임 한 줄씩 · 이름을 주면 그 패턴의 칸 · 문안 예산 · 예 · --all은 전부(예 빼고)
  async patterns(pos, flags) {
    const { catalog, commonBudget, patternExamples } = await import('./patterns/index.js');
    const list = catalog();
    if (flags.json) {
      console.log(JSON.stringify(list, null, 1));
      return 0;
    }
    // 「chart:waterfall」 — 차트 유형의 예. 그냥 chart면 막대 예 하나만
    const types = pos.filter((n) => n.startsWith('chart:')).map((n) => n.slice(6));
    const names = [...new Set(pos.map((n) => n.split(':')[0]))];
    const unknown = names.filter((n) => !list.some((p) => p.name === n));
    if (unknown.length) {
      console.error(`없는 패턴: ${unknown.join(', ')} — 있는 것: ${list.map((p) => p.name).join(' · ')}`);
      return 1;
    }
    const picked = flags.all ? list : list.filter((p) => names.includes(p.name));
    if (!picked.length) {
      for (const p of list) console.log(`- ${p.name}: ${p.summary}`);
      console.log('');
      for (const line of commonBudget()) console.log(line);
      console.log('\n칸 · 문안 예산 · 예는 쓸 패턴 이름으로 본다: `deck patterns chart cards table`(전부는 --all)');
      return 0;
    }
    const examples = flags.all ? {} : patternExamples();
    const typeOf = (b) => /^ {4}type: (\S+)/m.exec(b)?.[1];
    if (examples.chart) {
      const all = examples.chart;
      const have = all.map(typeOf);
      const want = types.filter((t) => have.includes(t));
      examples.chart = all.filter((b) => (want.length ? want : [have[0]]).includes(typeOf(b)));
      examples.chartMore = have.slice(1).map((t) => `chart:${t}`);
    }
    for (const p of picked) {
      console.log(`\n## ${p.name}${p.chrome ? '' : ' (틀 장 — 머리꼬리 없음)'}`);
      console.log(p.summary);
      if (p.required.length) console.log(`필수: ${p.required.join(', ')}`);
      if (p.fields.length) console.log(`칸: ${p.fields.join(', ')}`);
      for (const b of p.budget) console.log(`- ${b}`);
      if (examples[p.name]) console.log(`\n\`\`\`yaml\n${examples[p.name].join('\n\n')}\n\`\`\``);
      if (p.name === 'chart' && examples.chartMore) console.log(`형식이 다른 유형의 예: deck patterns ${examples.chartMore.join(' ')}`);
    }
    if (flags.all) {
      console.log('');
      for (const line of commonBudget()) console.log(line);
    }
    return 0;
  },

  // Lucide 아이콘 이름 찾기(DESIGN.md §8 · DV-13). 영어 낱말로 찾는다: deck icons chart bar
  async icons(pos, flags) {
    const { searchIcons, resolveIcon, suggestIcons, lucideVersion } = await import('./icons.js');
    const q = pos.join(' ').trim();
    const limit = Number(flags.limit) || 60;
    const r = searchIcons(q, limit);
    if (flags.json) {
      console.log(JSON.stringify({ lucide: lucideVersion(), query: q, ...r }, null, 1));
      return 0;
    }
    console.log(`Lucide ${lucideVersion()} — ${q ? `「${q}」 ` : ''}${r.total}개${r.total > r.names.length ? ` 중 ${r.names.length}개(--limit N)` : ''}`);
    const exact = q && resolveIcon(q.replace(/\s+/g, '-'));
    if (exact?.alias) console.log(`「${exact.name}」은 옛 이름(별칭)입니다 — 지금 이름 ${exact.canonical}으로 씁니다`);
    if (r.names.length) console.log(r.names.join('  '));
    else if (!exact) {
      const near = suggestIcons(q, 8);
      console.log(`없음${near.length ? ` — 비슷한 이름: ${near.join('  ')}` : ''}`);
    }
    console.log('\n모양 확인: https://lucide.dev/icons/<이름> · deck.yaml에는 이름만(예: icon: truck)');
    return 0;
  },

  // ── 하네스: 덱 만들기 · 진행 상태 ─────────────────────
  /** 작업 화면 — 시작부터 다운로드까지 브라우저에서. 서버는 따로 떠 있고 이 명령은 바로 끝난다 */
  async studio(pos, flags) {
    const S = await import('./studio/launch.js');
    if (flags.serve) {
      await S.serve(PROJECT);
      return new Promise(() => {}); // 서버가 스스로 끝낸다
    }
    if (flags.stop) {
      console.log((await S.stop(PROJECT)) ? '작업 화면을 닫았습니다' : '켜진 작업 화면이 없습니다');
      return 0;
    }
    const text = (k) => (typeof flags[k] === 'string' ? flags[k] : '');
    const r = await S.launch(PROJECT, { open: !flags['no-open'], defaults: { title: text('title'), overview: text('overview'), accent: text('accent'), size: text('size') } });
    if (!r.ok) {
      console.log(`작업 화면을 쓰지 않습니다 — ${r.reason === 'ssh' ? '원격(SSH) 접속이라 이 컴퓨터의 브라우저를 열 수 없습니다' : r.reason}`);
      console.log('  같은 질문을 터미널 선택 창으로 묻고 진행합니다(start 스킬 「화면 없이」)');
      return 1;
    }
    console.log(`작업 화면: ${r.url} (한 번만 열리는 주소)`);
    console.log(`  ${flags['no-open'] ? '위 주소를 브라우저에서 여세요' : r.reused ? '켜져 있던 화면을 이어받아 새 탭으로 열었습니다' : '브라우저에 열었습니다'}. 이제부터 AskUserQuestion 질문은 이 화면에 뜨고 답도 거기서 옵니다`);
    console.log('  다음: header 「시작」으로 한 번 묻습니다');
    return 0;
  },

  async init(pos, flags) {
    const P = await import('./progress.js');
    const slug = pos[0];
    if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error('slug는 영문 소문자·숫자·하이픈으로 씁니다(예: ir-2027)');
    const type = typeof flags.type === 'string' ? flags.type : '';
    if (type && !DECK_TYPES.includes(type)) throw new Error(`--type은 ${DECK_TYPES.join('|')}`);
    const dir = path.join(DECKS, `${new Date().toISOString().slice(0, 7)}-${slug}`);
    P.init(dir, { title: typeof flags.title === 'string' ? flags.title : '', type });
    const bound = choose(dir);
    console.log(`덱 생성: ${path.relative(PROJECT, dir)} (${bound ? '이 창의 덱으로 지정' : '현재 덱으로 지정'})`);
    return 0;
  },

  async progress(pos, flags) {
    const P = await withLinter();
    if (flags.stages) {
      console.log(P.stagesTable());
      return 0;
    }
    if (flags.all) {
      const list = fs.existsSync(DECKS) ? fs.readdirSync(DECKS).filter((d) => fs.existsSync(path.join(DECKS, d, 'progress.json'))) : [];
      if (!list.length) console.log('덱이 없습니다. deck init <slug>');
      for (const d of list) {
        const data = P.load(path.join(DECKS, d));
        const n = P.openStage(data);
        console.log(`${d}: ${n ? `${n}단계 ${data.stages.find((s) => s.id === n).name}` : '완료'}${P.isLegacy(data) ? ' (이전 방식)' : ''}`);
      }
      return 0;
    }
    console.log(P.show(resolveDeck(pos[0])));
    return 0;
  },

  async done(pos, flags) {
    const P = await withLinter();
    const n = Number(pos[0]);
    if (!Number.isInteger(n)) throw new Error('사용: deck done N [덱] [--confirm "사유"]');
    const deck = resolveDeck(pos[1]);
    const r = P.done(deck, n, { confirm: typeof flags.confirm === 'string' ? flags.confirm : undefined });
    for (const m of r.msg) console.log(m);
    if (r.ok) console.log(r.next ? `다음: ${r.next}` : '모든 단계를 마쳤습니다');
    return r.ok ? 0 : 1;
  },

  async reopen(pos, flags) {
    const P = await import('./progress.js');
    console.log(P.reopen(resolveDeck(pos[1]), Number(pos[0]), typeof flags.reason === 'string' ? flags.reason : ''));
    return 0;
  },

  async wait(pos) {
    const P = await import('./progress.js');
    if (!pos[0]) throw new Error('사용: deck wait "무엇을 기다리는지"');
    P.addWait(resolveDeck(pos[1]), pos[0]);
    console.log(`대기 등록: ${pos[0]}`);
    return 0;
  },

  async received(pos) {
    const P = await import('./progress.js');
    console.log(`받음: ${P.received(resolveDeck(pos[1]), pos[0] || '')}`);
    return 0;
  },

  async note(pos) {
    const P = await import('./progress.js');
    if (!pos[0]) throw new Error('사용: deck note "어디까지 했는지"');
    P.note(resolveDeck(pos[1]), pos[0]);
    console.log('기록했습니다');
    return 0;
  },

  // ── 검사 ─────────────────────────────────────────────
  async lint(pos, flags) {
    const L = await import('./lint.js');
    if (flags.rules) {
      console.log(L.rulesTable());
      return 0;
    }
    const t = pos[0];
    // 파일은 지금 폴더 기준, 없으면 현재 덱 기준(`deck lint 02_story/storyline.md`)
    const isFile = (f) => fs.existsSync(f) && fs.statSync(f).isFile();
    const inDeck = () => path.join(resolveDeck(), t);
    const single = t && (isFile(path.resolve(t)) ? path.resolve(t) : /\.(md|ya?ml)$/.test(t) && isFile(inDeck()) ? inDeck() : '');
    const results = single ? [L.lintFile(single)] : L.lintDeck(resolveDeck(t)).results;
    const errors = results.reduce((a, r) => a + r.errors, 0);
    if (flags.json) {
      console.log(JSON.stringify(single ? results[0] : results, null, 1));
      return errors ? 1 : 0;
    }
    for (const r of results) {
      if (!r.kind) {
        console.log(`${path.relative(PROJECT, r.file)}: 린트 대상이 아닙니다`);
        continue;
      }
      console.log(`${path.relative(PROJECT, r.file)}: 오류 ${r.errors} · 주의 ${r.warns}`);
      for (const i of r.items) console.log(`  ${i.level === 'error' ? '오류' : '주의'} [${i.rule}] ${i.where} ${i.msg}`);
    }
    return errors ? 1 : 0;
  },

  /** draft apply <의견 파일> — 사용자가 시안 화면에서 직접 고친 것(글 · 숫자 · 강조 · 그림 · 장 순서)을 deck.yaml과 목차에 그대로 옮김 */
  async draft(pos) {
    if (pos[0] !== 'apply' || !pos[1]) throw new Error('사용: deck draft apply <05_qa/review/draft-N.json> [덱]');
    return applyEdits(pos, 'draft');
  },
  /** edit apply <의견 파일> — 확인 질문 밖에서(작업 중 · 완성본 보기) 화면으로 직접 고친 것을 옮김 */
  async edit(pos) {
    if (pos[0] !== 'apply' || !pos[1]) throw new Error('사용: deck edit apply <05_qa/review/edit-N.json> [덱]');
    return applyEdits(pos, 'edit');
  },

  /** 흐름 보기 — 줄거리 → 장마다 [관계어] 제목 — 부제 · 목표(--titles 제목만 · --spec 구성본과 대조). apply: 화면에서 고친 목차를 그대로 옮김 */
  async story(pos, flags = {}) {
    if (pos[0] === 'apply') {
      const P = await import('./progress.js');
      const { applyStoryReview } = await import('./story-apply.js');
      if (!pos[1]) throw new Error('사용: deck story apply <05_qa/review/story-N.json> [덱]');
      const deck = resolveDeck(pos[2]);
      const { file, review } = P.loadReview(deck, pos[1]);
      const r = applyStoryReview(deck, review, file, P.gateHash(deck, '목차'));
      if (r.already) {
        console.log(`이미 옮긴 파일입니다(${r.at})`);
        return 0;
      }
      console.log(`목차에 옮김: 글 ${r.changed.edited.length}장${r.changed.edited.length ? `(${r.changed.edited.join(', ')})` : ''} · 자리 ${r.changed.moved.length}장${r.changed.moved.length ? `(${r.changed.moved.join(', ')})` : ''} · 뺀 장 ${r.changed.removed.length}개${r.changed.removed.length ? `(${r.changed.removed.join(', ')})` : ''}`);
      if (r.changed.edited.length) console.log('  사용자가 고친 제목 · 부제는 「- 고정:」 줄로 표시했습니다 — 뒤 단계에서도 그대로 씁니다');
      if (r.staleNumbers.length) console.log(`  뺀 장에만 쓰던 핵심 수치 ${r.staleNumbers.length}줄이 남았습니다 — 표에서 지우세요:\n${r.staleNumbers.map((l) => `    ${l}`).join('\n')}`);
      return 0;
    }
    const { flowText, specFlow } = await import('./story.js');
    const deck = resolveDeck(pos[0]);
    if (flags.spec) {
      const r = specFlow(deck);
      console.log(r.text);
      if (r.changed.length) console.log(`\n목차와 다른 장 ${r.changed.length}개(${r.changed.join(', ')}) — 바뀐 제목 · 부제가 그 장의 목표와 앞뒤 잇기를 그대로 지키는지 읽습니다. 뜻이 바뀌었으면 되돌리거나 목차를 다시 확인받습니다`);
      return 0;
    }
    const f = path.join(deck, '02_story', 'storyline.md');
    if (!fs.existsSync(f)) throw new Error('02_story/storyline.md가 없습니다');
    console.log(flowText(fs.readFileSync(f, 'utf8'), { titles: !!flags.titles }));
    return 0;
  },

  async facts(pos, flags) {
    const P = await import('./progress.js');
    const sub = pos[0];
    const deck = resolveDeck(pos[1]);
    if (sub === 'merge') {
      const update = flags.update == null ? [] : String(flags.update).split(',').map((x) => x.trim());
      if (update.some((x) => !/^[FS]-\d+$/.test(x))) throw new Error('바꿀 번호를 적어 주세요: deck facts merge --update F-101,S-101 [덱]');
      const a = P.factsMerge(deck, { update });
      console.log(`합침: 사실 ${a.facts}개 · 출처 ${a.sources}개 추가${a.updated.length ? ` · 바꿈 ${a.updated.join(', ')}` : ''} → 01_research/facts.yaml · sources.yaml`);
      if (a.facts + a.updated.length && P.load(deck).stages.find((s) => s.id === 3)?.status === 'done') console.log('  주의: 승인받은 목차의 근거가 바뀌었습니다 — deck reopen 3 뒤 「목차 확인」을 다시 묻습니다');
    } else if (sub !== 'check') throw new Error('사용: deck facts check|merge [덱]');
    const r = P.factsCheck(deck);
    console.log(`facts check: 사실 ${r.facts}개 · 출처 ${r.sources}개 · 오류 ${r.errors.length} · 주의 ${r.warns.length}`);
    for (const e of r.errors) console.log(`  오류 ${e}`);
    for (const w of r.warns) console.log(`  주의 ${w}`);
    return r.errors.length ? 1 : 0;
  },

  // ── 피드백 원장(추가만) ─────────────────────────────────
  async feedback(pos, flags) {
    const P = await import('./progress.js');
    const sub = pos[0];
    if (sub === 'add') {
      const deck = resolveDeck(pos[2]);
      const r = P.feedbackAdd(deck, { text: pos[1] || '', slide: typeof flags.slide === 'string' ? flags.slide : '', type: flags.type });
      console.log(`${r.id} 기록 · 복귀점 ${r.back}단계 — deck reopen ${r.back} --reason "${r.id}"`);
      return 0;
    }
    if (sub === 'import') {
      const deck = resolveDeck(pos[2]);
      if (!pos[1]) throw new Error('사용: deck feedback import <05_qa/review/파일.json> --types copy,design,… [덱]');
      if (typeof flags.types !== 'string') {
        const items = P.reviewItems(deck, P.loadReview(deck, pos[1]).review);
        items.forEach((i, k) => console.log(`${k + 1}. ${i.no != null ? `${i.no}장 ` : ''}${i.slide || '덱 전체'}${i.target ? ` [${i.target.id}]` : ''} — ${i.text}`));
        console.log(`의견 ${items.length}개 — 차례대로 종류를 정해 --types copy|design|logic|fact(쉼표로) 로 다시 실행하세요`);
        return 0;
      }
      const r = P.feedbackImport(deck, pos[1], flags.types.split(',').map((x) => x.trim()).filter(Boolean));
      if (r.already) console.log('이미 기록한 의견 파일입니다 — 지난 번호:');
      for (const x of r.rows) console.log(`${x.id} ${x.slide || '-'} ${x.type} — ${x.text}`);
      const back = Math.min(...r.rows.map((x) => x.back));
      console.log(`복귀점 ${back}단계(가장 앞) — 그 단계가 끝나 있으면 deck reopen ${back} --reason "${r.rows.map((x) => x.id).join(', ')}"`);
      return 0;
    }
    if (sub === 'close' || sub === 'reject') {
      const L = await import('./lessons.js');
      const str = (k) => (typeof flags[k] === 'string' ? flags[k] : '');
      P.feedbackClose(resolveDeck(pos[2]), pos[1], str('note'), sub, { lesson: str('lesson'), once: str('once'), lessonIds: L.loadLessons().map((l) => l.id) });
      console.log(`${pos[1]} ${sub === 'close' ? `닫음 · ${str('lesson') || `일회성 — ${str('once')}`}` : '반려'}`);
      return 0;
    }
    if (sub === 'list' || !sub) {
      const items = P.renderFeedback(resolveDeck(pos[1]));
      if (!items.length) console.log('피드백이 없습니다');
      for (const i of items) console.log(`${i.id} [${i.status}] ${i.slide || '-'} ${i.type} — ${i.text}`);
      return 0;
    }
    throw new Error('사용: deck feedback add "내용" --type copy|design|logic|fact [--slide s03] · import <의견 파일> --types … · close FB-01 --note "…" --lesson L-01|--once "사유" · reject FB-01 --note "…" · list');
  },

  // ── 교훈 원장(학습 고리) ─────────────────────
  async lessons(pos, flags) {
    const L = await import('./lessons.js');
    const sub = pos[0];
    if (sub === 'check') {
      const { RULES } = await import('./lint.js');
      const r = L.checkLessons(RULES.map((x) => x.id));
      console.log(`lessons check: 교훈 ${r.lessons}개 · 오류 ${r.errors.length} · 주의 ${r.warns.length}`);
      for (const e of r.errors) console.log(`  오류 ${e}`);
      for (const w of r.warns) console.log(`  주의 ${w}`);
      return r.errors.length ? 1 : 0;
    }
    if (sub === 'find') {
      const hits = L.findLessons(pos.slice(1).join(' '));
      if (!hits.length) console.log('비슷한 교훈 없음 — 새 교훈 후보');
      for (const l of hits) console.log(`${l.id} [${l.type} · ${l.status} · 재발 ${(l.recur || []).length}] ${l.pattern}\n  보강: ${(l.guards || []).join(' · ')} (가장 센 층: ${l.level})`);
      return 0;
    }
    if (sub === 'layers') {
      L.LAYERS.forEach((y, i) => console.log(`${i + 1}. ${y} — ${L.LAYER_NAME[y]}`));
      return 0;
    }
    if (flags.checklist || !sub) {
      const types = typeof flags.type === 'string' ? flags.type.split(',') : L.TYPES;
      console.log(L.checklist({ types }));
      return 0;
    }
    throw new Error('사용: deck lessons [--checklist] [--type design,copy] · lessons check · lessons find 낱말… · lessons layers');
  },

  /** 쌓인 중간 판의 장 그림 · PDF · 왕복 사본 지우기 — 기본은 미리 보기, --yes가 있어야 지운다 */
  async prune(pos, flags) {
    const R = await import('./prune.js');
    const deck = resolveDeck(pos[0]);
    const plan = flags.yes ? R.prune(deck) : R.prunePlan(deck);
    const kept = [...plan.keep].map(([v, why]) => `${v}(${[...new Set(why)].join(' · ')})`).join(' · ');
    console.log(`판 ${plan.versions.length}개 — 남기는 판: ${kept || '없음'}`);
    if (!plan.items.length) {
      console.log('지울 것 없음');
      return 0;
    }
    const byV = new Map();
    for (const it of plan.items) byV.set(it.version, (byV.get(it.version) || 0) + it.bytes);
    console.log(`${flags.yes ? '지움' : '지울 것'}: 판 ${byV.size}개(${[...byV.keys()].join(' · ')})의 장 그림 · PDF · 왕복 사본 ${plan.items.length}개 · ${R.mb(plan.bytes)} — deck.pptx · layout · 기록은 남김`);
    if (!flags.yes) console.log('지우려면 deck prune --yes');
    return 0;
  },

  /** 승인한 판을 final/로 */
  async finalize(pos, flags) {
    const deck = resolveDeck(pos[0]);
    const { fileSha } = await import('./pptx-import.js');
    const fin0 = path.join(deck, 'final');
    const name0 = path.basename(deck).replace(/^\d{4}-\d{2}-/, '');
    // --adopt <고친.pptx> — 사용자가 PowerPoint에서 고친 파일을 그대로 최종본으로 쓴다(틀에 옮길 수 없는 손질을 살릴 때, 사용자가 고른 뒤에만).
    // 덱 원본(deck.yaml)에는 그 손질이 없으므로 다음에 다시 만들면 사라진다 — VERSION에 adopted로 남긴다
    if (flags.adopt) {
      const given = typeof flags.adopt === 'string' ? [path.resolve(flags.adopt), path.join(deck, flags.adopt)].find((f) => fs.existsSync(f) && fs.statSync(f).isFile()) : null;
      if (!given) throw new Error('최종본으로 쓸 PPTX 경로가 필요합니다: deck finalize --adopt <고친.pptx> [덱]');
      const { readDeck } = await import('./pptx-read.js');
      const { findBase } = await import('./pptx-import.js');
      const from = given;
      const got = await readDeck(from, { charts: false });
      const base = findBase(deck, got.props) || versions(deck).at(-1) || 'v1';
      fs.mkdirSync(fin0, { recursive: true });
      const to = path.join(fin0, `${name0}.pptx`);
      if (from !== to) fs.copyFileSync(from, to);
      const pdf = path.join(fin0, `${name0}.pdf`);
      fs.rmSync(pdf, { force: true }); // 앞 판의 PDF는 고친 파일과 다르다
      const { officeSession, fellBackNote } = await import('./office/index.js');
      const r = await officeSession({ pptx: to, pdf, query: false, timeoutMs: 180000, what: `${path.basename(deck)} 최종본 PDF`, onWait: (o) => console.log(`PowerPoint 차례를 기다리는 중 — 다른 창이 쓰고 있습니다(${o?.what || '알 수 없음'}). 끝나면 이어서 합니다`) });
      if (fellBackNote(r)) console.log(fellBackNote(r));
      const hasPdf = r.ok && !r.skipped && fs.existsSync(pdf);
      fs.writeFileSync(path.join(fin0, 'VERSION'), `${base}\n${new Date().toISOString()}\n${hasPdf ? '' : 'pdf: none\n'}adopted: ${path.basename(from)}\npptx-sha: ${fileSha(to)}\n`);
      console.log(`최종본: ${path.relative(PROJECT, fin0)}/${name0}.pptx${hasPdf ? ' · .pdf' : ' (PDF 없음 — PowerPoint에서 PDF로 저장하세요)'} — 사용자가 고친 파일을 그대로 씀(${base} 판에서 나온 파일)`);
      console.log('  이 손질은 덱 원본에 없습니다 — 덱을 다시 만들면 사라지니, 더 고칠 때는 이 파일에서 이어 고치도록 사용자에게 알립니다');
      return 0;
    }
    await stopOnFinalDrift(deck, flags, { finalizing: true });
    const dir = versionDir(deck, { version: typeof flags.version === 'string' ? flags.version : 'latest' });
    const v = path.basename(dir);
    if (v === 'work') throw new Error('최종본은 고정한 판(vN)에서만 만듭니다 — deck snapshot 먼저');
    let auto = null;
    try {
      auto = JSON.parse(fs.readFileSync(path.join(deck, '05_qa', v, 'auto-report.json'), 'utf8'));
    } catch {}
    if (!auto?.ok) throw new Error(`${v}의 deck check가 PASS가 아닙니다 — 고쳐서 render → snapshot 먼저`);
    const fin = path.join(deck, 'final');
    fs.mkdirSync(fin, { recursive: true });
    const name = path.basename(deck).replace(/^\d{4}-\d{2}-/, '');
    // PowerPoint 연동 없이 만든 판(session.skipped)은 PDF 없이 마무리한다 — VERSION에 「pdf: none」
    let noPdf = false;
    try {
      noPdf = JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')).skipped === true;
    } catch {}
    const { scrubPaths } = await import('./post/index.js');
    let scrubbed = 0;
    for (const ext of noPdf ? ['pptx'] : ['pptx', 'pdf']) {
      const src = path.join(dir, `deck.${ext}`);
      if (!fs.existsSync(src)) throw new Error(`${v}/deck.${ext}가 없습니다 — deck pdf 먼저`);
      if (ext === 'pptx') scrubbed = await scrubPaths(src, path.join(fin, `${name}.${ext}`));
      else fs.copyFileSync(src, path.join(fin, `${name}.${ext}`));
    }
    // pptx-sha — 다음에 이 값과 다르면 사용자가 PowerPoint에서 고친 것으로 보고 되읽기부터 하게 한다(pptx-import.js finalDrift)
    fs.writeFileSync(path.join(fin, 'VERSION'), `${v}\n${new Date().toISOString()}\n${noPdf ? 'pdf: none\n' : ''}${scrubbed ? `paths-removed: ${scrubbed}\n` : ''}pptx-sha: ${fileSha(path.join(fin, `${name}.pptx`))}\n`);
    console.log(`최종본: ${path.relative(PROJECT, fin)}/${name}.pptx${noPdf ? ' (PDF 없음 — PowerPoint 연동 없이 만든 판. PowerPoint에서 PDF로 저장하세요)' : ' · .pdf'} (${v})`);
    if (scrubbed) console.log(`  그림 설명에 남아 있던 작업 폴더 경로 ${scrubbed}곳을 지웠습니다 — 그래서 ${v}/deck.pptx와 파일 내용이 다릅니다(보이는 것은 같음)`);
    return 0;
  },

  async doctor(pos, flags) {
    const { doctor } = await import('./doctor.js');
    return doctor({ live: !!flags.live });
  },

  async selftest(pos, flags) {
    const { selftest } = await import('./doctor.js');
    return selftest({ live: !!flags.live });
  },

  /** brand <회사 PPTX> [--out 폴더] — 색 · 제목 서체 · 사이즈를 보여 주고 로고 후보를 폴더에 저장(원본은 읽기만) */
  async brand(pos, flags) {
    const file = pos[0] && path.resolve(pos[0]);
    if (!file || !fs.existsSync(file)) {
      console.log('사용: deck brand <회사 PPTX> [--out 로고를 저장할 폴더]');
      return 1;
    }
    const { extractBrand } = await import('./brand.js');
    const { titleFont } = await import('./fonts.js');
    const b = await extractBrand(file);
    console.log(`사이즈 ${b.size} · ${b.slides}장`);
    console.log(`색: ${b.colors.map((c) => `#${c.hex}${c.from === 'theme' ? '(테마에만 있음)' : ''}`).join(' · ') || '두드러진 색 없음'}`);
    const f = b.font && titleFont(b.font);
    console.log(`제목 서체: ${f ? `${f.name} — ${/^pretendard$/i.test(f.name) ? '기본 서체와 같음' : f.ok ? '쓸 수 있음(brief brand.display_font)' : f.why}` : '따로 정한 서체 없음'}`);
    if (flags.out && b.logos.length) fs.mkdirSync(path.resolve(String(flags.out)), { recursive: true });
    for (const [i, l] of b.logos.entries()) {
      const to = flags.out && path.join(path.resolve(String(flags.out)), `logo-${i + 1}${path.extname(l.name).toLowerCase()}`);
      if (to && fs.existsSync(to)) throw new Error(`이미 있습니다: ${to}`);
      if (to) fs.writeFileSync(to, l.data);
      console.log(`로고 후보 ${i + 1}: ${l.width}×${l.height}px${l.isLight ? ' · 밝은 로고(어두운 바탕용)' : ''}${to ? ` → ${path.relative(process.cwd(), to)}` : ''}`);
    }
    if (!b.logos.length) console.log('로고 후보: 없음');
    return 0;
  },

  /**
   * template <회사 PPTX> [덱] — 회사 양식을 분석해 덱 폴더 brand/에 둔다(template.pptx 사본 · template.yaml). 덱 없이 부르면 분석만 보여 준다.
   * 그대로 쓸 수 없는 양식(어두운 본문 · 지원 밖 크기)이면 사유를 알리고 1을 돌려준다 — 그때는 색 · 서체 · 로고만(deck brand)
   */
  async template(pos, flags) {
    const file = pos[0] && path.resolve(pos[0]);
    if (!file || !fs.existsSync(file)) {
      console.log('사용: deck template <회사 PPTX> [덱]  — 덱을 주면 brand/template.yaml을 만들고, deck.yaml의 deck.template에 그 경로를 적어 씁니다');
      return 1;
    }
    const { analyzeTemplate, templateSummary, writeTemplate, TEMPLATE_YAML } = await import('./template.js');
    const { titleFont } = await import('./fonts.js');
    const a = await analyzeTemplate(file);
    console.log(templateSummary(a));
    const f = a.fonts.title && titleFont(a.fonts.title);
    if (f && !/^pretendard/i.test(f.name)) console.log(`  제목 서체 ${f.name}: ${f.ok ? '이 PC에 있어 쓸 수 있습니다(brief brand.display_font)' : `${f.why} — Pretendard로 씁니다`}`);
    if (!a.ok) return 1;
    if (!pos[1] && !flags.deck) return 0;
    const deckDir = resolveDeck(pos[1] || flags.deck);
    await writeTemplate(deckDir, file);
    console.log(`→ ${path.relative(process.cwd(), path.join(deckDir, TEMPLATE_YAML))} · 03_spec/deck.yaml의 deck에 template: ${TEMPLATE_YAML} 을 적으면 이 양식 위에 만듭니다`);
    return 0;
  },

  /** logo ink <파일> [--color hex|토큰] [덱] — 보이는 픽셀을 한 색으로 칠한 가공본을 같은 폴더에 새 파일로(원본은 그대로, DS-37) */
  async logo(pos, flags) {
    const [sub, file] = pos;
    if (sub !== 'ink' || !file) {
      console.log('사용: deck logo ink <PNG 파일> [--color 1D1D1F|FFFFFF|토큰]  — 밝은 바탕에는 잉크색(기본), 어두운 면에는 --color FFFFFF');
      return 1;
    }
    const { tintPNG } = await import('./png.js');
    const { loadTokens } = await import('./tokens.js');
    // 파일은 지금 폴더 기준, 없으면 현재 덱 기준(`deck logo ink 00_inbox/logo.png`)
    let src = path.resolve(file);
    if (!fs.existsSync(src) && !path.isAbsolute(file)) {
      try {
        src = path.join(resolveDeck(pos[2]), file);
      } catch {
        /* 현재 덱이 없으면 아래에서 없다고 알린다 */
      }
    }
    if (!fs.existsSync(src)) throw new Error(`파일이 없습니다: ${file} — 지금 폴더와 현재 덱에서 찾았습니다`);
    if (!/\.png$/i.test(src)) throw new Error(`PNG 파일이 아닙니다: ${file}`);
    const tk = loadTokens({ deck: {} });
    const color = tk.color(flags.color || 'ink');
    const out = tintPNG(fs.readFileSync(src), color);
    if (!out) throw new Error('읽지 못하는 PNG 형식입니다(8비트 · 비인터레이스만) — 그림 프로그램에서 PNG-24로 다시 저장합니다');
    const dest = src.replace(/\.png$/i, color === 'FFFFFF' ? '-white.png' : '-ink.png');
    if (fs.existsSync(dest)) throw new Error(`이미 있습니다: ${path.relative(process.cwd(), dest)} — 지우거나 이름을 바꾼 뒤 다시`);
    fs.writeFileSync(dest, out);
    console.log(`가공본: ${path.relative(process.cwd(), dest)} (#${color}) — deck.yaml의 ${color === 'FFFFFF' ? 'logo-dark' : 'logo'}에 적습니다`);
    return 0;
  },
  async use(pos) {
    const deckDir = resolveDeck(pos[0]);
    const bound = choose(deckDir);
    console.log(`${bound ? '이 창의 덱' : '현재 덱'}: ${path.basename(deckDir)}`);
    return 0;
  },
};

const HELP = `사용: deck <명령> [인자] [덱] [옵션]   (덱을 빼면 이 창의 덱, 없으면 decks/.current)

덱·진행
  init <slug> [--type ir|proposal|report|strategy|training|product] [--title "…"]
  studio [--title "…"] [--overview "…"] [--accent hex] [--size 16x9|4x3|a4] [--no-open] [--stop]
                          작업 화면(브라우저)을 띄움 — 입력 · 질문 · 목차와 시안 확인 · 다운로드가 모두 여기서. 준 값은 새 덱 화면에 미리 채움
  use <덱> · progress [--stages|--all] · done N [--confirm "사유"] · reopen N --reason "…"
  wait "무엇" · received "무엇" · note "한 줄"
리서치·검사
  facts check|merge · story [--titles | --spec] · story apply <의견 파일>(화면에서 고친 목차를 옮김) · draft apply · edit apply <의견 파일>(화면에서 직접 고친 글 · 숫자 · 강조 · 그림 · 장 순서를 옮김) · import <고친.pptx> [--base vN] → import apply <기록> → import rest <기록> feedback|drop(PowerPoint에서 고친 파일을 덱에 되읽음) · lint [파일] [--rules] [--json] · patterns [이름 … | --all | --json](이름을 주면 칸 · 예산 · 예) · icons [영어 낱말] [--limit N]
  brand <회사 PPTX> [--out 폴더]                    색 · 제목 서체 · 로고 후보 뽑기(원본은 읽기만)
  template <회사 PPTX> [덱]                         회사 양식 분석 — 덱을 주면 brand/template.yaml(그 마스터 · 레이아웃 위에 만든다)
  logo ink <PNG> [--color FFFFFF]                  로고 가공본(잉크색 · 흰색)을 같은 폴더에 새 파일로 — 바탕에 묻히는 로고(DS-37)
만들기
  render [--force] [--timeout 초] [--no-query]   작업본(04_out/work)에 덮어씀 = build → pdf → shots(PowerPoint가 없으면 preview) → check
  snapshot [--force]                              작업본을 보여 줄 판(vN)으로 고정 — 시안 · 수정본 확인 때만
  finalize [--version vN]                         마지막 판(또는 지정 판)을 final/로
  finalize --adopt <고친.pptx>                    사용자가 PowerPoint에서 고친 파일을 그대로 최종본으로(사용자가 고른 뒤에만)
  prune [--yes]                                   중간 판의 장 그림 · PDF 정리(마지막 두 판 · 승인 판 · 최종본 판은 남김) — 기본은 미리 보기
  build · pdf · shots · check [--version work|vN]  render를 나눠서
  preview                                         PowerPoint 없이 장 그림(작업본) — 보기용, 판정에는 안 씀
  layout [sNN …] [--version work|vN]              빌드한 장의 배치를 글로(줄바꿈 · 빈 자리)
피드백
  feedback add "내용" --type copy|design|logic|fact [--slide sNN] · feedback list
  feedback import <05_qa/review/파일> --types …   화면에서 남긴 의견을 한 번에 기록(--types 없이 부르면 목록만)
  feedback close FB-01 --note "…"${IS_PLUGIN ? '' : ' --lesson L-01|--once "사유"'} · feedback reject FB-01 --note "…"
${IS_PLUGIN ? '' : `학습(재발 방지)
  lessons [--checklist] [--type design,copy] · lessons check · lessons find 낱말… · lessons layers
`}환경
  doctor [--live]${IS_PLUGIN ? '' : ' · selftest [--live]'}`;

export async function main(argv) {
  const [cmd, ...rest] = argv;
  const { pos, flags } = parseArgs(rest);
  const wantsHelp = !cmd || ['help', '--help', '-h'].includes(cmd);
  if (wantsHelp || !Object.hasOwn(COMMANDS, cmd)) {
    console.log(HELP);
    return wantsHelp ? 0 : 1;
  }
  // 명령 뒤에 --help가 붙으면 도움말만 — 예전에는 무시하고 명령을 그대로 실행해 원치 않는 판이 생겼다
  if (flags.help) {
    console.log(HELP);
    return 0;
  }
  try {
    return await COMMANDS[cmd](pos, flags);
  } catch (e) {
    console.error(`오류: ${e.message}`);
    if (process.env.DECK_DEBUG) console.error(e.stack);
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
