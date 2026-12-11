---
name: deck-setup
description: deck 플러그인 환경 점검 — Node · 의존성 · Pretendard 서체 · PowerPoint 연동 · 선택 도구를 확인하고, 빠진 것을 사람 말로 알려 준다. 처음 설치했을 때, 「PDF가 안 만들어져」「서체가 이상해」「환경 점검」 때
argument-hint: "[--live]"
---

# 환경 점검

> 배포판 경로 — 이 문서와 references에 나오는 이름은 아래로 읽는다
> - 엔진 명령 `deck …` = `node "${CLAUDE_PLUGIN_ROOT}/engine/src/cli.js" …` (Bash 작업 폴더 = 사용자 프로젝트, 덱은 그 아래 `decks/`). 한 번에 하나씩, `cd` · `&&` · `|` 없이 실행하고 덱 파일은 Write · Edit 도구로 쓴다 — 그래야 사용자에게 허용을 묻지 않는다
> - `DESIGN.md` = 프로젝트 맨 위 `deck-design.md`가 있으면 그것, 없으면 `${CLAUDE_PLUGIN_ROOT}/DESIGN.md` · `templates/` = `${CLAUDE_PLUGIN_ROOT}/templates/`
> - 다른 스킬의 references = `${CLAUDE_PLUGIN_ROOT}/skills/<스킬>/references/`

- 입력: $ARGUMENTS
- 정본: `deck doctor` 출력 — 이 문서는 읽는 법과 해결 안내만 적는다

## 절차

1. `deck doctor`를 실행한다. 입력에 `--live`가 있거나 사용자가 PDF가 안 만들어진다고 했으면 `deck doctor --live`(PowerPoint가 잠깐 열린다 — 실행 전에 한 줄로 알린다)
2. FAIL · WARN 줄만 골라 아래 표로 사람 말로 알린다. PASS는 「나머지는 정상」 한 줄로
3. 사용자가 해야 하는 일(서체 설치 · 권한 허용)은 단계별로 짧게 적는다. 설치 명령을 대신 실행하지 않는다 — 사용자 PC의 앱 · 서체 설치는 사용자가 한다

| doctor 줄 | 뜻 | 해결 |
|---|---|---|
| Node … FAIL | Node 20 미만 | nodejs.org에서 LTS 설치 |
| pptxgenjs · Lucide FAIL | 의존성 자동 설치가 안 됨(60초 넘음 · 네트워크) | `/plugin`에서 deck을 지웠다가 다시 설치 |
| 서체 Pretendard … 설치 안 됨 | 본문 서체가 없음 — 글자 폭 계산이 틀어지고 받는 PC에서도 서체가 바뀜 | github.com/orioncactus/pretendard 에서 받아 굵기 전부(적어도 Light · Regular · Medium · SemiBold) 설치 → PowerPoint 다시 시작 |
| 같은 이름 파일 N개 | 같은 서체가 여러 번 설치됨 | 서체 관리자에서 하나만 남김 |
| PowerPoint 연동 없음(none) | PowerPoint가 없거나 꺼 둠 — PPTX만 만들고 PDF · 실제 줄바꿈 검사는 건너뜀 | Mac용 PowerPoint 설치. 없으면 그대로 써도 되고, PDF는 PowerPoint에서 직접 저장 |
| PowerPoint 연동 win | Windows 연동은 준비 중 | 프로젝트에 `deck.config.yaml`을 만들고 `office: none` 한 줄 — PPTX만 만든다 |
| PowerPoint 자동화 권한 FAIL | macOS가 터미널의 PowerPoint 제어를 막음 | 시스템 설정 → 개인정보 보호 및 보안 → 자동화 → 쓰는 터미널(또는 Claude) 아래 Microsoft PowerPoint 켜기 |
| PowerPoint 폴더 접근 WARN | macOS가 PowerPoint 폴더 접근을 묻는 중이거나 거절됨 — 첫 시안에서 멈춘다 | 떠 있는 허용 창에서 「허용」. 거절했으면 시스템 설정 → 개인정보 보호 및 보안에서 쓰는 앱(Claude 또는 터미널)의 다른 앱 데이터 접근 켜기 |
| pdftoppm · pdffonts WARN | 장 그림 · PDF 서체 검사 도구가 없음(선택) | `brew install poppler` — 없어도 덱은 만들어진다 |
| .venv 없음 WARN | 공식 OOXML 검증 · 접촉 시트(선택) | 배포판에서는 건너뛰어도 된다 |
| 작업 화면 WARN | 작업 화면 파일이 없음 | 플러그인 다시 설치. 그동안은 터미널 선택 창으로 진행한다 |

## 권한 확인 줄이기(선택)

`/start`로 작업 화면을 연 세션에서는 덱 작업(현재 덱 폴더 쓰기 · 엔진 명령 · 조사를 고른 덱의 웹 검색과 페이지 열기)이 묻지 않고 진행되고, 나머지는 작업 화면에 「허용 · 거절」로 뜬다. 화면 없이 쓰는데 확인 창이 번거롭다고 하면, 확인 창에서 「이 명령 항상 허용」을 고르면 된다고 알린다. 설정 파일을 대신 고치지 않는다.

## 회사 디자인으로 바꾸기(선택)

사용자 프로젝트 맨 위에 `deck-design.md`를 두면 기본 디자인 대신 그것을 쓴다. 시작점은 플러그인의 `${CLAUDE_PLUGIN_ROOT}/DESIGN.md`를 복사해 앞머리(YAML)의 색 · 서체만 바꾸는 것. 앞머리 형식이 틀리면 `deck doctor`의 「DESIGN.md 토큰」 줄이 FAIL로 알려 준다.
