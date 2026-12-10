---
name: deck-intake
description: 덱 착수 — 무엇을 어떻게 만들지 입력 화면(deck intake) 또는 선택 창 1~2회로 받아 brief.md를 채우고, 더 받으면 좋은 자료를 한 번에 알린다. 1단계 착수 때, 「발표 자료 만들어야 해」「IR 덱 준비」「제안서 PPT」처럼 새 덱 이야기가 나올 때
effort: high
---

# 착수

> 배포판 경로 — 이 문서와 references에 나오는 이름은 아래로 읽는다
> - 엔진 명령 `deck …` = `node "${CLAUDE_PLUGIN_ROOT}/engine/src/cli.js" …` (Bash 작업 폴더 = 사용자 프로젝트, 덱은 그 아래 `decks/`)
> - `DESIGN.md` = 프로젝트 맨 위 `deck-design.md`가 있으면 그것, 없으면 `${CLAUDE_PLUGIN_ROOT}/DESIGN.md` · `templates/` = `${CLAUDE_PLUGIN_ROOT}/templates/`
> - 다른 스킬의 references = `${CLAUDE_PLUGIN_ROOT}/skills/<스킬>/references/`

칸 · 선택지 · 기본값의 정본은 `templates/intake.schema.json`이다. 입력 화면과 선택 창은 같은 칸을 묻는다.

## 질문 원칙

- **모든 질문은 `AskUserQuestion`** — 글 목록으로 묻거나 「~할까요?」로 끝내지 않는다. 한 번에 4문항까지, 권장안을 첫 선택지로(「(권장)」), 판단 재료(고르면 무엇이 바뀌는지)를 선택지 설명에 넣는다
- 자유 입력이 필요한 것(제목 · 개요 · hex · 금지어)은 선택지에 추론안을 두고 나머지는 「Other」로 받는다
- 사용자가 이미 준 것(설명 · 파일 · 링크 · 이전 덱)에서 채울 수 있는 칸은 묻지 않는다 — 추론해서 채우고 사후에 한 줄로 알린다

## 입력 방식 고르기

- **입력 화면** — 개요 · 자료를 거의 주지 않았거나 사용자가 화면을 원하면 `deck init <slug>` 뒤 `deck intake`를 **백그라운드로**(Bash `run_in_background`) 실행한다. 브라우저가 열리고, 사용자가 제출하면 명령이 끝나며 알림이 온다(기다리는 동안 폴링하지 않는다). 제출되면 brief.md 앞머리 · 「개요」 · 「받은 자료」와 intake.json · 00_inbox가 채워져 있다 → 「brief.md 다듬기」로
  - 브라우저를 열 수 없는 환경(원격 · SSH)이거나 「제출 없이 끝났습니다」가 나오면 선택 창으로 대신한다
  - 리서치가 none이 아닌데 검색 금지어가 비어 있으면 `AskUserQuestion` 「검색 금지어」로 한 번 확인한다(입력 화면에서는 빈칸으로 넘어갈 수 있어서)
- **선택 창** — 그 밖에는 아래 두 번의 질문으로

## 선택 창 질문(schema의 round)

1. **1차(round 1)** — 용도(발표형/읽기형) · 분량 · 사이즈(16:9/4:3/A4 가로) · 리서치(받은 자료만/보강/전면). 분량은 발표 시간 · 자료 양에서 추론한 값을 권장안으로(`references/brief-guide.md` 「분량」)
2. **2차(round 2)** — 포인트 컬러(주제에 맞는 Tailwind 600 후보 3개 + 무채색, 브랜드 색은 Other로 hex) · 청중과 원하는 결정(개요에서 추론하지 못했을 때만) · 검색 금지어(리서치를 골랐을 때만, **추론하지 않고 반드시 묻는다**) · 마감
- 2차에서 물을 것이 없으면 묻지 않는다

## brief.md 다듬기

- 앞머리 칸은 `deck done 1`이 검사한다. 본문은 개요 · 청중이 아는 것 · 꼭 들어갈 것 · 뺄 것 · 받은 자료와 더 받으면 좋은 자료
- 저장하면 hook-lint가 형식을 본다(mode · size · research 값 · accent hex · 금지어 목록)
- 유형(type)은 개요에서 추론한다. 유형별로 더 받으면 좋은 자료는 `references/requests-by-type.md`에서 골라 한 번에 말한다 — 공개 자료로 구할 수 있는 것(시장 규모 · 통계)은 요청하지 않는다(리서치 몫). 기다리지 않는다
- 포인트 컬러 기준 · 모드 · 제목 서체: `references/brief-guide.md`
- 추론한 칸은 「결정 기록」에 「[가정] …」으로
