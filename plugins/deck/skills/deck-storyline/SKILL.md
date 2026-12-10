---
name: deck-storyline
description: 덱 스토리라인 — 한 줄 메시지, 결론 먼저의 흐름, 장마다 액션 타이틀과 근거 사실, 핵심 수치표를 storyline.md로 쓴다. SL 원자(가로·세로 논리)의 정본. 3단계 목차, 논리 피드백 반영, 「목차 잡아줘」「흐름 짜줘」「스토리라인」 때
effort: xhigh
---

# 스토리라인

> 배포판 경로 — 이 문서와 references에 나오는 이름은 아래로 읽는다
> - 엔진 명령 `deck …` = `node "${CLAUDE_PLUGIN_ROOT}/engine/src/cli.js" …` (Bash 작업 폴더 = 사용자 프로젝트, 덱은 그 아래 `decks/`)
> - `DESIGN.md` = 프로젝트 맨 위 `deck-design.md`가 있으면 그것, 없으면 `${CLAUDE_PLUGIN_ROOT}/DESIGN.md` · `templates/` = `${CLAUDE_PLUGIN_ROOT}/templates/`
> - 다른 스킬의 references = `${CLAUDE_PLUGIN_ROOT}/skills/<스킬>/references/`

입력: brief.md · `01_research/facts.yaml` · questions.md · notes/. 형식: `references/format.md`.

## 절차

1. **한 줄 메시지** — 청중이 덱을 덮고 기억할 문장 하나. brief.decision으로 이어져야 한다
2. **뼈대** — 유형별 뼈대(`references/skeletons.md`)에서 시작해 이 덱에 필요 없는 칸은 지우고, 리서치가 강하게 받치는 칸은 키운다
3. **흐름** — 결론 먼저(피라미드 · SCQA, `references/frameworks.md`). 섹션은 겹치지 않게
4. **장마다** — 액션 타이틀 · 부제 · 근거 사실 ID · 장 유형 · 메모. 먼저 제목만 전부 쓰고(고스트 덱) 근거를 붙인다
5. **점검** — `deck story`로 제목만 위에서 아래로 읽는다(가로 논리). 장마다 근거가 제목을 받치는지(세로 논리)
6. **핵심 수치표** — 덱에 나오는 숫자 전부. 목차 확인에서 사용자가 이 표로 숫자를 확인한다
7. `deck lint 02_story/storyline.md` 오류 0 → 메인 자기 점검(`deck story`) → `AskUserQuestion` 「목차 확인」(`make-deck/references/stages.md` 「3단계」)

## SL 원자

- **SL-01 한 장 한 메시지.** 장 하나는 주장 하나. 근거가 두 주장을 받치면 장을 나눈다
- **SL-02 액션 타이틀.** 제목은 주어와 서술어가 있는 주장 문장. 주제 라벨(「시장 현황」 「경쟁 분석」) 금지. 문장 규칙은 CP-01
- **SL-03 가로 논리.** 제목만 이어 읽어도 이야기가 된다. 앞 장의 제목이 다음 장의 이유나 질문이 된다
- **SL-04 세로 논리.** 장 안의 근거(차트 · 표 · 도식)가 제목의 주장을 직접 받친다. 본문 장은 근거 사실 1개 이상
- **SL-05 겹치지 않고 빠짐없이.** 같은 수준의 섹션 · 항목은 서로 겹치지 않고, 청중이 물을 빈칸이 없다(MECE)
- **SL-06 결론 먼저.** 한 줄 메시지와 핵심 요청이 앞 3장 안에 나온다. 근거는 그 뒤
- **SL-07 결정으로 끝낸다.** 마지막 본문 장은 brief.decision으로 이어지는 요청 · 다음 단계
- **SL-08 숫자는 사실 ID와 함께.** 스토리라인의 모든 숫자에 근거 F-ID. 추정(estimate)은 「추정」 「계획」이라 쓴다. 자료 집계(derived)는 확정 사실로 쓰고 근거 칸에 원자료 범위(기간 · 대상)를 적는다
- **SL-09 분량.** 본문 장 수는 brief.length의 ±20% 안(린트가 봄)

## 하지 않는 것

- 디자인(패턴 · 색 · 배치)을 정하지 않는다 — 「장 유형」은 후보일 뿐, 4단계 시안에서 slide-composer가 정한다
- 리서치에 없는 숫자를 만들지 않는다. 필요하면 2단계 리서치로 돌아가 사실을 더한다(받은 자료만이면 사용자에게 `AskUserQuestion`으로 그 숫자의 출처를 묻는다)
