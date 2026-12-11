---
name: deck-setup
description: deck 플러그인 환경 점검 — Node · 의존성 · Pretendard 서체 · PowerPoint 연동 · 선택 도구를 확인하고, 빠진 것을 사람 말로 알려 준다. 처음 설치했을 때, 「PDF가 안 만들어져」「서체가 이상해」「환경 점검」 때
argument-hint: "[--live]"
---

# 환경 점검

> 배포판 경로 — 이 문서와 references에 나오는 이름은 아래로 읽는다
> - 엔진 명령 `deck …` = `node "${CLAUDE_PLUGIN_ROOT}/engine/src/cli.js" …` (Bash 작업 폴더 = 사용자 프로젝트, 덱은 그 아래 `decks/`). 한 번에 하나씩, `cd` · `&&` · `|` 없이 실행하고 덱 파일은 Write · Edit 도구로 쓴다 — 그래야 사용자에게 허용을 묻지 않는다
> - `DESIGN.md` = `${CLAUDE_PLUGIN_ROOT}/DESIGN.md`(값은 엔진이 `design/base.yaml`에서 읽는다) · `templates/` = `${CLAUDE_PLUGIN_ROOT}/templates/`
> - 다른 스킬의 references = `${CLAUDE_PLUGIN_ROOT}/skills/<스킬>/references/`

- 입력: $ARGUMENTS
- 정본: `deck doctor` 출력 — 이 문서는 읽는 법과 해결 안내만 적는다

## 절차

1. `deck doctor`를 실행한다. 입력에 `--live`가 있거나 사용자가 PDF가 안 만들어진다고 했으면 `deck doctor --live`(PowerPoint가 잠깐 열린다 — 실행 전에 한 줄로 알린다)
2. FAIL · WARN 줄만 골라 아래 표로 사람 말로 알린다. PASS는 「나머지는 정상」 한 줄로
3. 사용자가 해야 하는 일(서체 설치 · 권한 허용)은 단계별로 짧게 적는다. 설치 명령을 대신 실행하지 않는다 — 사용자 PC의 앱 · 서체 설치는 사용자가 한다

| doctor 줄 | 뜻 | 해결 |
|---|---|---|
| `node`를 찾을 수 없음 · Node … FAIL | Node가 없거나 20 미만 | nodejs.org에서 LTS 설치 → Claude 앱을 완전히 껐다 켬 → 아래 줄의 update |
| 「부품(npm 패키지)이 설치되지 않았습니다」 · pptxgenjs · Lucide FAIL | Node보다 플러그인을 먼저 설치했거나 네트워크가 끊겨 부품이 빠짐 | 사용자에게 알리고 `claude plugin update deck@jongbin-james-deck` 실행(같은 버전이어도 빠진 부품을 채운다. `claude`가 없으면 `"$CLAUDE_CODE_EXECPATH" plugin update …`) → 새 세션 |
| 서체 Pretendard … 설치 안 됨(WARN) | 덱은 만들어지고 글자 폭도 맞게 재지만, PowerPoint가 다른 서체로 바꿔 보여 준다 | 플러그인에 함께 든 서체 파일 4개를 설치(더블클릭 → 「설치」) → PowerPoint 다시 시작. 폴더는 doctor 줄에 적힌 경로이고, 작업 화면 위쪽 안내의 「서체 폴더 열기」로도 열린다 |
| 그 밖의 서체 … 설치 안 됨(FAIL) | 회사 디자인이나 덱에서 고른 제목 서체가 없음 — 함께 들어 있지 않아 글자 폭을 잴 수 없다 | 그 서체를 설치하거나 다른 서체로 바꿈 |
| 같은 이름 파일 N개 | 같은 서체가 여러 번 설치됨 | 서체 관리자에서 하나만 남김 |
| PowerPoint 연동 없음(none) | PowerPoint가 없거나, Windows이거나, 꺼 둠 — PPTX까지 만들고 시안은 미리보기 그림으로 보여 준다. PDF · 실제 줄바꿈 검사는 건너뜀 | 그대로 써도 된다. PDF는 PPTX를 PowerPoint에서 열어 직접 저장. Mac이면 PowerPoint를 설치하면 자동으로 이어진다 |
| PowerPoint 자동화 권한 FAIL | macOS가 터미널의 PowerPoint 제어를 막음 | 시스템 설정 → 개인정보 보호 및 보안 → 자동화 → 쓰는 터미널(또는 Claude) 아래 Microsoft PowerPoint 켜기 |
| PowerPoint 폴더 접근 WARN | macOS가 PowerPoint 폴더 접근을 묻는 중이거나 거절됨 — 첫 시안에서 멈춘다 | 떠 있는 허용 창에서 「허용」. 거절했으면 시스템 설정 → 개인정보 보호 및 보안에서 쓰는 앱(Claude 또는 터미널)의 다른 앱 데이터 접근 켜기 |
| pdftoppm · pdffonts WARN | 선택 도구가 없음 — Mac은 장 그림을 macOS 기능으로 대신 그리고, PDF 서체 검사만 건너뜀 | 그대로 써도 된다. 원하면 `brew install poppler` |
| 작업 화면 WARN | 작업 화면 파일이 없음 | 플러그인 다시 설치. 그동안은 터미널 선택 창으로 진행한다 |

## 권한 확인 줄이기(선택)

`/start`로 작업 화면을 연 세션에서는 덱 작업(현재 덱 폴더 쓰기 · 엔진 명령 · 조사를 고른 덱의 웹 검색과 페이지 열기)이 묻지 않고 진행되고, 나머지는 작업 화면에 「허용 · 거절」로 뜬다. 화면 없이 쓰는데 확인 창이 번거롭다고 하면, 확인 창에서 「이 명령 항상 허용」을 고르면 된다고 알린다. 설정 파일을 대신 고치지 않는다.

## 회사 디자인으로 바꾸기(선택)

사용자 프로젝트 맨 위의 `deck-design.yaml`에 바꿀 값만 적으면 기본 디자인 위에 덮어쓴다(0.5.0까지의 `deck-design.md` 앞머리 방식도 읽는다). 칸 이름과 뜻은 `${CLAUDE_PLUGIN_ROOT}/design/base.yaml`. 형식이 틀리면 `deck doctor`의 「디자인 값」 줄이 FAIL로 알려 준다. 사용자가 바꿀 것을 말로 주면 이 파일을 대신 쓰고 무엇을 바꿨는지 알린다.
