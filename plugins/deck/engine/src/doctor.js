// deck doctor(환경 점검) · deck selftest(전체 시험)
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IS_PLUGIN, ROOT, loadTokens, venvPython } from './tokens.js';
import { BUNDLED_FONTS, bundledFontFile, installedFontFile, loadFont } from './fonts.js';

const VENV_PY = venvPython();
const run = (cmd, args, opts = {}) => {
  try {
    return { ok: true, out: execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim() };
  } catch (e) {
    return { ok: false, out: String(e.stderr || e.message).trim() };
  }
};

// OS/2 fsType — fontkit은 비트 필드를 { noEmbedding, viewOnly, editable, noSubsetting, bitmapOnly } 객체로 준다
function fsTypeFlags(v) {
  if (v == null) return null;
  if (typeof v === 'number') return { noEmbedding: !!(v & 2), viewOnly: !!(v & 4), editable: !!(v & 8), noSubsetting: !!(v & 0x100), bitmapOnly: !!(v & 0x200) };
  return v;
}
function fsTypeText(v) {
  const f = fsTypeFlags(v);
  if (!f) return '임베딩 허용 알 수 없음';
  if (f.noEmbedding) return '임베딩 금지';
  if (f.bitmapOnly) return '비트맵만 임베딩';
  if (f.viewOnly) return '미리보기·인쇄 임베딩';
  if (f.editable) return '편집 가능 임베딩';
  return '임베딩 자유(설치 가능)';
}

export async function doctor({ live = false } = {}) {
  const rows = [];
  const add = (status, what, detail = '') => rows.push({ status, what, detail });

  const { profile } = await import('./progress.js');
  const lab = profile() === 'lab';
  // 선택 의존(.venv · poppler · PowerPoint) — 없으면 그 검사만 건너뛴다. lab은 평가자가 쓰므로 필수
  const optional = (ok) => (ok ? 'PASS' : lab ? 'FAIL' : 'WARN');
  add('INFO', `profile ${profile()}`, 'deck.config.yaml');
  const [major] = process.versions.node.split('.').map(Number);
  add(major >= 20 ? 'PASS' : 'FAIL', `Node ${process.versions.node}`, major >= 20 ? '' : '20 이상 필요');

  // 의존성 버전 — 실제로 불러오는 경로로 찾는다(개발용은 engine/node_modules, 플러그인은 플러그인 루트 node_modules)
  const req = createRequire(import.meta.url);
  const verOf = (name) => {
    try {
      // exports가 package.json을 막는 패키지(pptxgenjs)도 있어 진입 파일에서 위로 찾는다
      for (let d = path.dirname(req.resolve(name)); path.dirname(d) !== d; d = path.dirname(d)) {
        const f = path.join(d, 'package.json');
        if (fs.existsSync(f)) {
          const j = JSON.parse(fs.readFileSync(f, 'utf8'));
          if (j.name === name) return j.version;
        }
      }
    } catch {}
    return null;
  };
  const wanted = JSON.parse(fs.readFileSync(path.join(ROOT, 'engine', 'package.json'), 'utf8')).dependencies;
  const fix = IS_PLUGIN ? '플러그인을 다시 설치하세요(/plugin)' : 'cd engine && npm ci';
  const pv = verOf('pptxgenjs');
  add(pv === wanted.pptxgenjs ? 'PASS' : 'FAIL', `pptxgenjs ${pv || '없음'}`, pv === wanted.pptxgenjs ? '' : `${fix} (${wanted.pptxgenjs} 고정)`);
  const lv = verOf('lucide');
  add(lv && lv === wanted.lucide ? 'PASS' : 'FAIL', `Lucide 아이콘 ${lv || '없음'}`, lv === wanted.lucide ? 'ISC · 네이티브 선 도형으로 그림' : `${fix} (${wanted.lucide} 고정)`);

  if (fs.existsSync(VENV_PY)) {
    const r = run(VENV_PY, ['-c', 'import sys, defusedxml, lxml, PIL, pptx; print("%d.%d" % sys.version_info[:2])']);
    const ok = r.ok && Number(r.out.split('.')[1]) >= 10 && r.out.startsWith('3.');
    add(optional(ok), `.venv 파이썬 ${r.ok ? r.out : ''}`, ok ? 'defusedxml·lxml·Pillow·python-pptx' : r.out.slice(0, 160));
  } else if (!IS_PLUGIN) add(optional(false), '.venv 없음(선택)', '없으면 공식 OOXML 검증 · 접촉 시트를 건너뜁니다. 설치: python3 -m venv .venv → .venv/bin/pip install defusedxml lxml pillow python-pptx openpyxl');

  if (lab) {
    const py3 = run('python3', ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])']);
    add(py3.ok ? 'PASS' : 'FAIL', `회고용 python3 ${py3.ok ? py3.out : '없음'}`, 'scripts/session-metrics.py(표준 라이브러리, 3.9 이상)');
  }

  // 학습 고리: 교훈 원장의 guards가 실제 원자 · 린트 규칙 · 파일을 가리키는지
  if (lab) {
    const { checkLessons } = await import('./lessons.js');
    const { RULES } = await import('./lint.js');
    const r = checkLessons(RULES.map((x) => x.id));
    add(r.errors.length ? 'FAIL' : 'PASS', `교훈 원장 ${r.lessons}개`, r.errors.length ? `${r.errors[0]} — bin/deck lessons check` : 'library/lessons.yaml');
  }

  if (process.env.CLAUDE_CODE_EFFORT_LEVEL) add('WARN', `CLAUDE_CODE_EFFORT_LEVEL=${process.env.CLAUDE_CODE_EFFORT_LEVEL}`, '이 환경변수가 실행자 · 스킬의 effort 자동 설정을 모두 덮습니다 — 자동 설정을 쓰려면 지우세요');

  // 서체: 디자인 값(design/base.yaml)에 등록한 굵기마다 설치 파일 · 임베딩 허용 · 중복 설치
  try {
    const t = loadTokens({});
    for (const [id, fam] of Object.entries(t.fm.fonts.families)) {
      for (const [w, e] of Object.entries(fam.weights)) {
        const file = installedFontFile(e.ps);
        if (!file) {
          const bundled = bundledFontFile(e.ps);
          add(!bundled && id === t.fm.fonts.text ? 'FAIL' : 'WARN', `서체 ${fam.label} ${w}(${e.ps})`, bundled ? `설치 안 됨 — 글자 폭은 함께 든 서체로 잽니다. PowerPoint에 이 서체로 보이려면 설치: ${path.join(BUNDLED_FONTS, path.basename(bundled))}` : '설치 안 됨');
          continue;
        }
        const fc = run('fc-list', [`:postscriptname=${e.ps}`, 'file']);
        const dup = fc.ok ? fc.out.split('\n').filter(Boolean) : [file];
        let fsType = null;
        try {
          fsType = loadFont(e.ps)['OS/2']?.fsType;
        } catch {}
        const st = dup.length > 1 || fsTypeFlags(fsType)?.noEmbedding ? 'WARN' : 'PASS';
        add(st, `서체 ${fam.label} ${w} → ${e.ooxml}`, `${path.basename(file)} · ${fsTypeText(fsType)}${dup.length > 1 ? ` · 같은 이름 파일 ${dup.length}개(충돌 위험)` : ''}`);
      }
    }
  } catch (e) {
    add('FAIL', '디자인 값', e.message);
  }

  {
    const { STUDIO_HTML } = await import('./studio/server.js');
    const ok = fs.existsSync(STUDIO_HTML);
    add(ok ? 'PASS' : 'WARN', '작업 화면', ok ? path.relative(ROOT, STUDIO_HTML) : `${STUDIO_HTML} 없음 — 터미널 선택 창으로 진행합니다${IS_PLUGIN ? '' : '(만들기: cd studio-ui && npm install && npm run build)'}`);
  }
  const { officeBackend } = await import('./office/index.js');
  const office = officeBackend();
  const app = '/Applications/Microsoft PowerPoint.app';
  if (office === 'mac') {
    const v = run('defaults', ['read', path.join(app, 'Contents', 'Info.plist'), 'CFBundleShortVersionString']);
    add('PASS', `PowerPoint 연동 mac ${v.ok ? v.out : ''}`, 'PDF · 실제 줄바꿈 조회 · 재저장 검사에 씀');
  } else if (office === 'win') add('WARN', 'PowerPoint 연동 win(시험 중)', 'Windows 실기 확인 전입니다 — PDF · 실제 줄바꿈 조회 · 장 그림을 PowerPoint로 만들고, 실패하면 PowerPoint 없이 이어 갑니다. 끄려면 deck.config.yaml office: none');
  else {
    add(optional(false), 'PowerPoint 연동 없음(none)', 'PPTX까지 만들고 시안은 미리보기 그림으로 보여 줍니다. PDF · 실제 줄바꿈 검사는 건너뜁니다(PDF는 PowerPoint에서 직접 저장)');
    const { BACKENDS } = await import('./office/index.js');
    if (BACKENDS.win.available()) add('INFO', 'Windows PowerPoint 연동 — 시험 중', '이 PC에 PowerPoint가 있습니다. 켜려면 deck.config.yaml에 office: win(실패하면 PowerPoint 없이 이어 갑니다)');
  }
  if (office === 'mac') {
    const { probeFolder, FOLDER_WAITING, FOLDER_DENIED } = await import('./office/mac.js');
    const f = await probeFolder(5000);
    add(f.ok ? 'PASS' : 'WARN', 'PowerPoint 폴더 접근', f.ok ? '' : f.waiting ? FOLDER_WAITING : FOLDER_DENIED);
  }
  for (const bin of ['pdftoppm', 'pdffonts']) {
    const r = run(bin, ['-v']);
    const ok = r.ok || /version/i.test(r.out);
    add(optional(ok), `${bin}(선택)`, ok ? 'poppler' : `${bin === 'pdffonts' ? 'PDF 서체 검사를 건너뜁니다' : process.platform === 'darwin' ? '장 그림은 macOS 기능으로 대신 그립니다' : '장 그림을 건너뜁니다'}. 설치: brew install poppler`);
  }
  if (lab) {
    const settings = path.join(ROOT, '.claude', 'settings.json');
    let hooks = 0;
    try {
      hooks = Object.values(JSON.parse(fs.readFileSync(settings, 'utf8')).hooks || {}).flat().length;
    } catch {}
    add(hooks ? 'PASS' : 'WARN', `훅 ${hooks}개 등록`, '.claude/settings.json');
  }
  if (live && office === 'mac') {
    const r = run('osascript', ['-e', 'tell application id "com.microsoft.Powerpoint" to get version'], { timeout: 60000 });
    add(r.ok ? 'PASS' : 'FAIL', 'PowerPoint 자동화 권한', r.ok ? `응답 ${r.out}` : `${r.out.slice(0, 160)} — 시스템 설정 > 개인정보 보호 및 보안 > 자동화에서 허용`);
  } else if (office === 'mac') add('INFO', 'PowerPoint 자동화 권한', '확인하려면 deck doctor --live(PowerPoint가 열립니다)');

  for (const r of rows) console.log(`${r.status.padEnd(4)} ${r.what}${r.detail ? ` — ${r.detail}` : ''}`);
  const fail = rows.filter((r) => r.status === 'FAIL').length;
  console.log(`\n판정: ${fail ? `FAIL ${fail}건` : 'PASS'}`);
  return fail ? 1 : 0;
}

export async function selftest({ live = false } = {}) {
  console.log('1) 단위 시험(node --test)');
  const { runUnitTests } = await import('./testrun.js');
  if (runUnitTests() !== 0) {
    console.log('단위 시험 실패');
    return 1;
  }
  if (!live) {
    console.log('\n판정: PASS (PowerPoint 렌더까지 보려면 deck selftest --live)');
    return 0;
  }
  // 시험 덱 둘: all-patterns(패턴 전부 · 기본 밀도) · dense(조밀 읽기형 · 칸 배치 · 챕터 번호 출처) — 하나씩 차례로(PowerPoint 세션은 하나)
  const { main } = await import('./cli.js');
  let code = 0;
  const dirs = [];
  // 결과 덱은 들여다보라고 남기되 마지막 실행 것만 — 지난 실행의 시험 덱은 지운다(쌓이지 않게)
  for (const n of fs.readdirSync(os.tmpdir())) if (/^deck-selftest-(all-patterns|dense)-[A-Za-z0-9]{6}$/.test(n)) fs.rmSync(path.join(os.tmpdir(), n), { recursive: true, force: true });
  for (const [i, name] of ['all-patterns', 'dense'].entries()) {
    console.log(`\n${i + 2}) 시험 덱 ${name} 렌더(PowerPoint)`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `deck-selftest-${name}-`));
    fs.cpSync(path.join(ROOT, 'engine', 'test', 'fixtures', name), tmp, { recursive: true, filter: (src) => !/04_out|05_qa/.test(src) });
    const c = await main(['render', tmp]);
    dirs.push(`${name}: ${c === 0 ? 'PASS' : 'FAIL'} ${tmp}`);
    if (c !== 0) code = c;
  }
  console.log(`\n판정: ${code === 0 ? 'PASS' : 'FAIL'}\n${dirs.join('\n')}`);
  return code;
}
