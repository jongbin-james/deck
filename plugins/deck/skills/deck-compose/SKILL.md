---
name: deck-compose
description: 승인된 스토리라인을 장마다 패턴·차트·도식·표·문안으로 단순화·도식화해 03_spec/deck.yaml을 쓰고 렌더까지 잇는다. 4단계 시안 구성·렌더, 피드백의 spec 수정, 「장 구성해줘」「도식으로 바꿔줘」「차트로 보여줘」 때
effort: high
---

# 구성 — 단순화·도식화 → deck.yaml

> 배포판 경로 — 이 문서와 references에 나오는 이름은 아래로 읽는다
> - 엔진 명령 `deck …` = `node "${CLAUDE_PLUGIN_ROOT}/engine/src/cli.js" …` (Bash 작업 폴더 = 사용자 프로젝트, 덱은 그 아래 `decks/`). 한 번에 하나씩, `cd` · `&&` · `|` 없이 실행하고 덱 파일은 Write · Edit 도구로 쓴다 — 그래야 사용자에게 허용을 묻지 않는다
> - `DESIGN.md` = 프로젝트 맨 위 `deck-design.md`가 있으면 그것, 없으면 `${CLAUDE_PLUGIN_ROOT}/DESIGN.md` · `templates/` = `${CLAUDE_PLUGIN_ROOT}/templates/`
> - 다른 스킬의 references = `${CLAUDE_PLUGIN_ROOT}/skills/<스킬>/references/`

입력: `02_story/storyline.md`(승인본) · `01_research/facts.yaml` · brief.md · DESIGN.md · `deck patterns`(패턴 칸과 문안 예산의 정본).

## 장마다 정하는 순서

1. **이 장이 묻는 것** — 제목의 주장이 무엇으로 증명되는가
2. **시각 중심** — 그 증명을 화면에서 무엇으로 크게 보여 줄지 먼저 정한다(DESIGN.md §4.1 · DS-40). 스토리라인 문장 속 숫자 가운데 제목을 증명하는 1–4개를 꺼낸다. 글만 있는 장 · 표만 있는 장은 만들지 않는다(AT-25)
3. **근거의 모양 → 패턴**

| 근거의 모양 | 패턴 | 세부 기준 |
|---|---|---|
| 핵심 숫자 1–4개 · 같은 층위 항목 2–4개 | `cards` | 숫자는 value + unit, 제목이 짚는 주인공 카드가 있을 때만 `highlight`(나열이면 비움 — DS-01) |
| 지금과 바꾼 뒤 · A안과 B안(같은 지표로) | `compare` | 바꾼 쪽 칸 `highlight: true` |
| 여러 곳이 하나로(통합 · 집중 · 이전) | `merge` | 결과 카드에 숫자 |
| 날짜 위에 놓이는 일정 | `timeline` | 기간은 `spans` |
| 기간 막대가 겹치는 일정(준비 · 이관 · 오픈) | `gantt` | 막대 start–end · 이정표 at · 묶음 group, 강조 행 하나 |
| 한 장에 근거 2–6가지(차트 + 표 + 흐름, 기둥 5개, 사진 + 숫자) | `panels` | 칸마다 제목 + 구성 요소 하나. 시각 중심 칸(차트 · 표 · 흐름 · 카드 · 그림 · 큰 숫자)이 하나는 있어야 함 |
| 목차 | `agenda` | 챕터마다 번호 · 이름 · 절 목록, 지금 챕터 강조(선택) |
| 숫자의 비교 · 추이 · 구성 · 관계 · 흐름 | `chart` | DESIGN.md §5 표 · DV-01–09 · DV-14–15. 유형마다 쓰지 않을 때: `references/chart-catalog.md`. 핵심 값은 `aside`로 꺼냄 |
| 날짜 없는 차례 · 순환 · 두 기준 위치 · 위계 · 허브 · 층 · 계단 · 네 칸 분석 | `flow` · `cycle` · `matrix` · `hierarchy` · `hub` · `stack` · `steps` · `swot` | DESIGN.md §6 표 · DV-10–13 · `references/chart-catalog.md` |
| 항목 5개 이상 × 속성 3개 이상 | `table` | DV-20–24. 강조 행 · 강조 열 · `aside` · `takeaway` 가운데 하나 필수(DS-40) |
| 한 문장 주장 · 전환 | `statement` · `section` | 틀 장 — 머리꼬리(출처 줄)가 없으니 숫자를 싣지 않음(DS-32) |
| 사람 | `team` | 실제 사진만 |
| 시작 · 끝 | `cover` · `closing` · `sources`(자동) | |

4. **위 · 아래 칸** — 제목을 증명하는 숫자가 여럿이면 본문 위 숫자 띠 `kpis`(2–6개, 강조 하나 — `aside`와 함께 못 씀). 주인공 아래가 비면(DS-41) 먼저 정보를 더한다 — 차트 · 표 · 칸 배치 · 숫자 띠 · 메모. 조건 · 약속 2–4개가 있으면 `points`, 결론 · 요청 한 문장이 있으면 `takeaway` — 빈칸을 메우려고 띠를 붙이지 않는다(AT-26)
5. **문안** — 예산 안에서(`slide-copy-ko`). 메모는 2문단까지(DS-42), 넘치는 설명은 발표형이면 발표자 노트(notes)로, 읽기형이면 장을 나눈다. 넘치면 `references/simplify.md` 「줄이는 순서」 — 글자 크기·좌표는 바꾸지 않는다
6. **강조는 주인공 한 곳** — 강조색은 `highlight` 하나(주인공 카드 · 칸 · 노드), 다른 숫자는 잉크, 맥락 숫자는 `quiet: true`. 차트 강조도 한 곳으로 센다 — 주인공 카드와 같은 숫자일 때만 함께 쓰고, 아니면 차트는 `highlight: none`. 받치는 묶음은 옅은 강조 면(강조 행 · 열 · 비교 칸 · 띠). 숫자 크기는 역할로 정해진다(DS-01 · DS-18 · DV-02)
7. **아이콘(선택)** — 카드·도식 항목을 알아보는 데 도움이 될 때 Lucide로(준수: DESIGN.md §8 · DV-13). 이름 찾기 `deck icons 낱말`, 형식은 `references/spec-guide.md`

- 맞는 패턴이 없으면(마인드맵 · 네트워크 · 지도 등) 비슷한 패턴에 억지로 넣지 않는다 — `references/chart-catalog.md` 「보류한 유형」의 대신 쓸 것부터 보고, 그래도 없으면 반환 「패턴 필요」 → 메인이 그 관계를 가장 잘 보여 주는 기존 패턴으로 바꾸게 하고 시안 보고에 한 줄로 알린다
- 같은 패턴이 4장 이상(3장 초과) 이어지면 린트가 알린다(AT-24) — 근거의 모양이 정말 같은지 다시 본다

## 조밀 읽기형(브리프 `density: dense`)

서면 제출용으로 한 장에 근거를 많이 싣는 모드다(DESIGN.md §4.2 — 한도 값은 앞머리 `density.dense` · `deck patterns`). 칸 배치 · 숫자 띠 · 간트 · 목차 · 그림 · 챕터 번호 출처 쓰는 법은 `references/spec-guide.md` 「조밀 읽기형 · 칸 배치」.

- 정보가 많아도 장마다 주인공은 하나다 — 숫자 띠의 강조 하나 또는 칸 하나(`highlight`)가 제목의 숫자를 받친다
- 글 · 목록 칸만 있는 장, 표만 있는 장은 만들지 않는다(DS-40). 표 장은 숫자 띠 · 강조 행 · 강조 열로 핵심 값을 끌어낸다
- 같은 칸 배치가 3장 이어지면 AT-24 — 근거의 모양이 다르면 배치도 달라야 한다

## 쓰고 검사하기

1. deck.yaml 형식과 패턴별 예: `references/spec-guide.md`
2. 저장 → hook-lint가 그 파일을 검사. `deck lint 03_spec/deck.yaml` 오류 0 · DS-40 주의 0까지
3. `deck build` — 오류 0 · DS-41 주의 0, 나머지 주의는 하나씩 판단
4. (메인) `deck render`(작업본에 덮어씀) → `05_qa/work/auto-report.md` PASS → 접촉 시트 눈 검사 → `deck snapshot`(보여 줄 때만 판 고정) → `AskUserQuestion` 「시안 확인」 → `deck done 4 --confirm`

## 단순화 · 도식화

- 목록을 구조로 바꾸는 표, 장을 나누는 기준, 줄이는 순서: `references/simplify.md`
