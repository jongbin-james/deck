---
name: deck-compose
description: 승인된 스토리라인을 장마다 패턴·차트·도식·표·문안으로 단순화·도식화해 03_spec/deck.yaml을 쓰고 렌더까지 잇는다. 4단계 시안 구성·렌더, 피드백의 spec 수정, 「장 구성해줘」「도식으로 바꿔줘」「차트로 보여줘」 때
effort: high
---

# 구성 — 단순화·도식화 → deck.yaml

> 배포판 경로 — 이 문서와 references에 나오는 이름은 아래로 읽는다
> - 엔진 명령 `deck …` = `node "${CLAUDE_PLUGIN_ROOT}/engine/src/cli.js" …` (Bash 작업 폴더 = 사용자 프로젝트, 덱은 그 아래 `decks/`). 한 번에 하나씩, `cd` · `&&` · `|` 없이 실행하고 덱 파일은 Write · Edit 도구로 쓴다 — 그래야 사용자에게 허용을 묻지 않는다
> - `DESIGN.md` = `${CLAUDE_PLUGIN_ROOT}/DESIGN.md`(값은 엔진이 `design/base.yaml`에서 읽는다) · `templates/` = `${CLAUDE_PLUGIN_ROOT}/templates/`
> - 다른 스킬의 references = `${CLAUDE_PLUGIN_ROOT}/skills/<스킬>/references/`

입력: `02_story/storyline.md`(승인본) · `01_research/facts.yaml` · brief.md. 규칙은 DESIGN.md, 패턴 칸 · 문안 예산 · 예는 `deck patterns <이름>`.

## 장마다 정하는 순서

1. **목표** — storyline의 `목표` · `잇기`를 읽는다(지어내지 않음). 목표에 닿지 않는 메모 · 근거 사실은 조밀 모드여도 올리지 않는다
2. **시각 중심** — 목표의 증명을 무엇으로 크게 보여 줄지 먼저(DS-40). 그 숫자 1–4개를 꺼낸다
3. **패턴** — 아래 표. 차트 · 도식의 유형은 `references/chart-catalog.md`
4. **위 · 아래 칸** — 제목을 받치는 숫자가 여럿이면 숫자 띠(`kpis`), 조건 · 약속 2–4개면 요점 상자(`points`), 결론 · 요청 한 문장이면 띠(`takeaway`). 자리가 남으면 목표를 받치는 정보를 더한다(DESIGN.md §4.1)
5. **문안** — 패턴의 예산 안에서(`slide-copy-ko`). 넘치면 `references/simplify.md`
6. **강조** — 제목이 하나를 짚으면 그것만 `highlight`, 나열이면 비운다(DS-01)

## 근거의 모양 → 패턴

| 원문 · 근거의 모양 | 패턴 |
|---|---|
| 핵심 숫자 1–4개 · 같은 층위 항목 2–4개 · 요구 기준 · 사례 | `cards` |
| 「지금은 X, 바꾸면 Y」 · A안과 B안(같은 지표로) | `compare` |
| 「A와 B를 C로 합친다」 통합 · 집중 · 이전 | `merge` — 합친 뒤 생기는 일을 결과 카드 숫자로 |
| 날짜가 붙은 일정 | `timeline` — 기간은 spans. 기간 막대가 겹치면 `gantt` |
| 날짜 없는 「먼저 · 다음 · 마지막」 | `flow` |
| 「A가 B를 낳고 B가 다시 A를」 | `cycle` |
| 「우리는 X도 Y도 갖췄다」 위치 비교 | `matrix` |
| 「A 아래 B · C · D」 조직 · 분해 | `hierarchy` |
| 「X를 가운데 두고 A · B · C가 모인다」 | `hub` |
| 「바탕 위에 쌓인다」 | `stack` |
| 「1단계에서 4단계로 올라간다」 | `steps` |
| 강점 · 약점 · 기회 · 위협 | `swot` |
| 숫자 둘 이상의 비교 · 추이 · 구성 · 관계 · 흐름 | `chart` — 핵심 값은 `aside`로 꺼낸다 |
| 항목 5개 이상 × 속성 3개 이상 | `table` — 강조 행 · 강조 열 · `aside` · 숫자 띠 가운데 하나로 핵심 값을 꺼낸다 |
| 한 주장에 근거 2–6가지(차트 + 표 + 흐름, 사진 + 숫자) | `panels` — 글 · 목록 칸만으로 채우지 않는다 |
| 한 문장 주장 · 전환(간지 `lead` = 섹션 주장) · 목차 · 사람 | `statement` · `section` · `agenda` · `team` |
| 시작 · 끝 | `cover` · `closing` · `sources`(자동) |

맞는 패턴이 없으면 억지로 넣지 않는다 — chart-catalog.md 「보류한 유형」부터, 그래도 없으면 반환 「패턴 필요」 → 메인이 그 관계를 가장 잘 보여 주는 기존 패턴으로 바꾸게 하고 시안 보고에 한 줄로 알린다

## 쓰고 검사하기

1. 형식은 `references/spec-guide.md`(머리 · 공통 칸 · 조밀 읽기형 · 칸 배치 · 그림 · 출처)
2. 저장 → `deck lint 03_spec/deck.yaml` 오류 0 · DS-40 주의 0
3. `deck build` 오류 0 · DS-41 주의 0. 다른 주의는 고치거나 남기는 까닭을 적는다. 줄바꿈 · 빈 자리는 `deck layout [sNN …]`
4. (메인) render부터 사용자 확인까지는 `start` 스킬 references/stages.md 「4단계」
