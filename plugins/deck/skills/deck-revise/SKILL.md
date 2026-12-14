---
name: deck-revise
description: 덱 피드백을 기록하고 종류별 복귀점으로 돌아가 반영 · 재검사한 뒤 새 판으로 보여 주고 닫는다. 「피드백 반영해줘」「3번 장 고쳐줘」「제목 바꿔줘」「이 숫자 틀렸어」「색이 너무 진해」「순서 바꾸자」처럼 만든 덱에 대한 지적이 오면, 「PowerPoint에서 고쳤어」처럼 고친 PPTX를 돌려주면, 시안 확인 · 마무리 때 수정 요청이 오면
effort: high
---

# 피드백 — 기록 → 복귀점 → 반영 → 새 판 → 닫기

> 배포판 경로 — 이 문서와 references에 나오는 이름은 아래로 읽는다
> - 엔진 명령 `deck …` = `node "${CLAUDE_PLUGIN_ROOT}/engine/src/cli.js" …` (Bash 작업 폴더 = 사용자 프로젝트, 덱은 그 아래 `decks/`). 한 번에 하나씩, `cd` · `&&` · `|` 없이 실행하고 덱 파일은 Write · Edit 도구로 쓴다 — 그래야 사용자에게 허용을 묻지 않는다
> - `DESIGN.md` = `${CLAUDE_PLUGIN_ROOT}/DESIGN.md`(값은 엔진이 `design/base.yaml`에서 읽는다) · `templates/` = `${CLAUDE_PLUGIN_ROOT}/templates/`
> - 다른 스킬의 references = `${CLAUDE_PLUGIN_ROOT}/skills/<스킬>/references/`

원장 `05_qa/feedback.jsonl`(추가만)과 보기 파일 `feedback.md`는 `deck feedback`이 관리한다. 직접 고치지 않는다.
덱을 고치고 새 판으로 보여 준 뒤 닫는 데서 끝난다.

사용자에게 고르거나 확인받을 것(지적 범위가 애매함 · 반영하면 다른 규칙과 부딪힘)은 모두 `AskUserQuestion`으로 묻는다.

## 1. 기록

- 지적을 하나씩 나눠 종류를 정한다. 사용자 말의 요지를 바꾸지 않는다
- **작업 화면에서 온 의견**은 파일(`05_qa/review/*.json`)로 온다 → `deck feedback import <파일>`로 목록을 보고, 차례대로 종류를 정해 `--types copy,design,…`로 한 번에 기록한다. 하나씩 `feedback add` 하지 않는다. 그림에서 누른 자리의 요소 ID가 함께 온다
  - 크게 보기의 핀(`pin-N.json`)은 의견 하나짜리로 대화창 말과 함께 바로 온다 — 받는 대로 import해 반영한다(시안 확인을 기다리지 않음). 작업본 그림에 단 핀은 render로 확인하게 두고 판을 새로 고정하지 않는다
- **대화창에서 온 말**(「사용자가 작업 화면 대화창에 쓴 말」)이 덱을 고치라는 것이면 `deck feedback add`로 기록하고 같은 차례로 반영한다

| 종류 | 무엇 | 복귀점 |
|---|---|---|
| copy | 문구 · 제목 · 라벨 · 표기 | 4단계 시안 |
| design | 배치 · 강조 · 차트·도식 유형 · 색 | 4단계 시안 |
| logic | 순서 · 장 추가·삭제 · 주장 바꾸기 | 3단계 목차 |
| fact | 숫자 · 출처 · 사실 관계 | 2단계 리서치(그 사실만) |

- `deck feedback add "{요지}" --type {종류} --slide sNN` → FB-ID
- 장 전체 인상(「너무 밋밋해」)처럼 종류가 애매하면 design으로 기록하고, 무엇을 바꿀지 안 2–3개를 `AskUserQuestion`으로 확인받는다
- 칭찬(「이 장 좋다」)은 피드백이 아니다.

## 2. 복귀

- 현재 단계가 복귀점보다 뒤면 `deck reopen {복귀점} --reason "FB-xx"` — 뒤 단계는 「다시 확인 필요」가 되고 승인이 지워진다
- 현재 단계가 복귀점과 같거나 앞이면 다시 열지 않고 그 단계 안에서 반영

## 3. 반영 — 바뀐 것만

- copy · design: deck.yaml의 해당 장만(`deck:slide-composer` 수정 회차 또는 메인) → `deck render`(작업본) → 눈 검사
- logic: 먼저 `deck-storyline` `references/flow.md` 「어색한 흐름 10가지」에서 원인을 고르고 줄거리 · 목표 · 잇기부터 고친다(제목만 바꾸지 않는다) → storyline.md → 목차 재확인 → 시안부터
- fact: 그 사실만 다시 정리(리서치를 고른 덱이면 그 질문만 `deck:researcher`) → `facts merge` → 핵심 수치표 갱신 → 목차 재확인 → 시안부터
- 받은 지적을 **모두** 반영한 뒤 `deck snapshot` 한 번 → 그 의견들을 닫고(「닫기」) → `AskUserQuestion` 「시안 확인」
- 반영할 수 없거나 반영하면 다른 규칙과 부딪히면(예: 강조색 두 개) 이유와 대안을 말하고 사용자가 정하게 한다

## 4. 닫기

- 반영한 판이 나오면 `deck feedback close FB-xx --note "{무엇을 어떻게}"`. 이 글이 다음 「시안 확인」 화면의 「지난 의견」과 크게 보기의 핀 옆에 그대로 보인다 — 사용자에게 하는 존댓말 한 문장으로, 안쪽 말 없이.
- 반영하지 않기로 사용자와 정했으면 `deck feedback reject FB-xx --note "{이유}"`

## 5. 마무리(5단계)

- 열린 피드백 0 → `deck finalize`(마지막 판)
- `AskUserQuestion` 「최종본 확인」 → `deck done 5 --confirm` → 「다음 작업」(start 스킬 「5단계」)

## PowerPoint에서 고친 파일

사용자가 받은 PPTX를 PowerPoint에서 고쳐 돌려주면(화면에 올림 · 파일 경로 · 「PowerPoint에서 고쳤어」) 손으로 옮겨 적지 않는다.

1. `deck import <고친.pptx>` — 어느 판을 고친 파일인지 찾아 바뀐 것을 셋으로 나눠 보여 주고 기록(`05_qa/review/import-N.json`)을 남긴다. 화면에서 올렸으면 기록이 이미 있다
2. `deck import apply <기록>` — 바로 옮길 수 있는 것(글 · 표 칸 · 차트 이름 · 발표자 노트 · 그림 · 장 순서 · 뺀 장)을 deck.yaml과 목차에 옮긴다(승인한 시안이면 먼저 `reopen 4`). 고친 글은 사용자 것이라 바꾸지 않는다. 확인이 필요한 것(출처가 있는 숫자 → fact, 나눈 문단 · 그사이 바뀐 글 → copy)은 피드백으로 적히니 위 2–5절대로 반영한다
3. 덱 틀에 옮길 자리가 없는 것(자리 · 크기 · 서식 · 새 개체)이 남으면 `AskUserQuestion` — 무엇을 고쳤는지 쉬운 말로 적고 「틀에 맞게 다시 반영 (권장)」(`deck import rest <기록> feedback` → design 피드백) · 「고친 파일을 그대로 최종본으로」(`deck finalize --adopt <파일>` — 덱 원본에는 없는 손질이라 덱을 다시 만들면 사라진다고 알린다) · 「반영하지 않음」(`deck import rest <기록> drop`)
4. `render` → `snapshot` → 「시안 확인」

- `render` · `finalize`가 「최종본이 만든 뒤에 바뀌었습니다」로 멈추면 1번부터 한다. 「사용자가 고친 파일을 그대로 쓴 것입니다」로 멈추면 `AskUserQuestion`으로 그 파일에서 이어 고칠지, 그 손질을 버리고 새로 만들지 묻는다. `--drop-final-edits`는 사용자가 버리기로 고른 뒤에만 쓴다
