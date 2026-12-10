---
name: make-deck
description: 새 발표 자료(PPT 덱)를 만든다 — 개요 · 파일 · 데이터를 받아 몇 가지만 묻고 목차 → 시안 → 수정 · 마무리까지 이어서, 네이티브 차트가 살아 있는 PPTX와 PDF를 만든다. 「발표 자료 만들어줘」「IR 덱 준비」「제안서 PPT」「보고서 슬라이드」처럼 새 덱 이야기가 나올 때
argument-hint: "[덱 이름(영문 slug)] [개요]"
---

# 덱 만들기 — 5단계

> 배포판 경로 — 이 문서와 references에 나오는 이름은 아래로 읽는다
> - 엔진 명령 `deck …` = `node "${CLAUDE_PLUGIN_ROOT}/engine/src/cli.js" …` (Bash 작업 폴더 = 사용자 프로젝트, 덱은 그 아래 `decks/`)
> - `DESIGN.md` = 프로젝트 맨 위 `deck-design.md`가 있으면 그것, 없으면 `${CLAUDE_PLUGIN_ROOT}/DESIGN.md` · `templates/` = `${CLAUDE_PLUGIN_ROOT}/templates/`
> - 다른 스킬의 references = `${CLAUDE_PLUGIN_ROOT}/skills/<스킬>/references/`

- 입력: $ARGUMENTS
- 단계 · 완료 조건의 정본: `deck progress --stages`
- 단계별 절차: `references/stages.md` 「N단계」 — 이 문서는 흐름과 말하기만 적는다

## 시작

1. 덱 이름(영문 소문자 slug, 예: `q3-ir`)을 정한다 — 입력에 없으면 개요에서 짓고 보고에 한 줄로 알린다
2. `deck init <slug> [--type ir|proposal|report|strategy|training|product]` — 유형을 모르면 비우고 착수에서 정한다. 덱은 사용자 프로젝트의 `decks/<yyyy-mm>-<slug>/`에 생긴다
3. `references/stages.md` 「1단계」부터 **다음 사용자 확인 지점(목차 확인)까지** 이어서 진행한다
- 처음 쓰는 PC면(서체 · PowerPoint 연동이 아직이면) 먼저 `deck doctor`를 돌려 FAIL만 알리고 진행한다 — 자세한 점검은 `/deck:deck-setup`

## 단계

| 단계 | 담당 | 따를 것 | 사용자 확인 |
|---|---|---|---|
| 1 착수 | 메인 | 「1단계」 · Skill `deck:deck-intake` · 입력 화면 `deck intake` | 착수 답 |
| 2 리서치 | 메인 · `deck:researcher` ×N(보강 · 전면일 때) | 「2단계」 · Skill `deck:deck-research` | — |
| 3 목차 | 메인 | 「3단계」 · Skill `deck:deck-storyline` | **목차 확인** |
| 4 시안 | `deck:slide-composer` → `render` → `snapshot` | 「4단계」 · Skill `deck:deck-compose` | **시안 확인** |
| 5 수정 · 마무리 | 메인 | 「5단계」 · Skill `deck:deck-revise` | 최종본 확인 |

- 이어서 하기 `/deck:deck-next` · 상태 `deck progress` · 모든 덱 `deck progress --all`

## 착수 기본값(설치 때 정한 값)

- 포인트 컬러 권장안: `${user_config.default_accent}` — 비어 있으면 무채색을 권장안으로
- 크기 권장안: `${user_config.default_size}`
- 선택 창에서는 이 값을 첫 선택지(「(권장)」)로 둔다. 개요 · 브랜드 자료에서 더 맞는 값이 보이면 그것을 권장안으로
- 용도 권장안은 설치 값이 아니라 착수 schema의 `recommend`로 정한다(유형 → 사이즈 → 기본, 읽기형인데 본문 31장 이상이면 조밀 읽기형). 크기가 A4면 읽기형이 권장안이다
- 출처 표기 · 로고도 착수에서 묻는다(Skill `deck:deck-intake`) — 받은 자료에서 로고 파일 · 주 색을 찾아 권장안으로

## 사용자에게 말하기

- **짧게, 결론 먼저.** 첫 줄에 결과와 파일 경로. 작업 경과는 `deck note`와 파일에 남기고 보고에 넣지 않는다
- **안쪽 말을 쓰지 않는다.** 규칙 ID(DS-41 · AT-24 · SL-02) · 단계 번호 · 실행자 이름 대신 무슨 뜻인지 쉬운 말로(「아래가 비어 보이는 장」 「출처 표가 9장 이어짐」)
- **질문은 모두 `AskUserQuestion`으로.** 착수 · 자료 · 목차 · 시안 · 피드백 범위 · 덱 고르기까지 사용자가 고르거나 확인할 것은 예외 없이 선택 창으로 묻는다. 글로 묻거나 답 끝을 「~할까요?」로 끝내지 않는다
  - 한 번에 4개 이내로 묶고, 판단 재료(무엇이 왜 문제인지 · 고르면 무엇이 바뀌는지)를 질문 안에 넣고, 권장안을 첫 선택지로(「(권장)」)
  - 제목 · 개요 · hex · 파일 경로처럼 자유 입력이 필요한 것은 추론안을 선택지로 두고 나머지는 「Other」로 받는다
  - 질문 창만 보고 정할 수 있게 쓴다 — 앞서 쓴 글이 화면에 안 보일 수 있다
- 설계 판단(패턴 · 문안 · 차트 유형)은 묻지 않고 정한 뒤 보고에 한 줄로
- 진행 알림은 한두 마디

## 조율 규칙

- **확인 지점 사이는 멈추지 않는다** — 착수 답을 받으면 리서치 · 목차까지, 목차 승인을 받으면 시안까지 이어서
- **판은 보여 줄 때만** — `deck render`는 작업본(`04_out/work`)에 덮어쓰고, `deck snapshot`은 시안 · 수정본을 사용자에게 보여 줄 때만 판(vN)을 고정한다
- 서로 의존하지 않는 위임(`deck:researcher` ×N)은 한 메시지에 동시에. 실행자 반환은 그대로 넘기지 않고 사용자가 정할 것만 추린다
- `deck:slide-composer` 위임문은 덱 폴더 · 회차 · 맡은 장 범위 · 쓰지 않을 그림 · 이미 정한 사용자 결정만 담는다 — 「단순하게」 「메모를 노트로」 같은 디자인 방향을 덧붙이지 않는다(장이 비고 띠만 남는다). 본문 30장을 넘으면 25장 안팎 묶음으로 나눠 차례로 맡긴다(「4단계」)
- 완료는 `deck done N [--confirm "사유"]`가 조건을 검사한다. 거부되면 미충족 조건을 처리하고 다시. progress.json을 직접 고치지 않는다(훅이 막음)
- 도중에 끊길 것 같으면 `deck note "어디까지 했는지"`

## 지킬 것

- 숫자는 `01_research/facts.yaml`의 사실 ID로만 쓴다. 출처 없는 숫자, 그럴듯한 둥근 숫자 금지
- 디자인 값은 디자인 정본(플러그인의 DESIGN.md, 프로젝트에 `deck-design.md`가 있으면 그것)에서만 온다
- 덱 내용은 `03_spec/deck.yaml`로만 바꾼다. `04_out`의 PPTX를 손으로 고치지 않는다
- 사용자가 준 자료(`00_inbox`)는 원본 그대로 둔다. brief의 `confidential_terms`(검색 금지어)는 웹 검색에 넣지 않는다(훅이 막음)
- PowerPoint를 강제 종료하지 않는다 — 사용자가 열어 둔 문서가 있을 수 있다. `deck pdf`가 실패하면 보고만 한다

## 확인 지점마다 보고

```
{무엇이 나왔는지 한 줄} — {파일 경로}
정한 것: {설계 판단 한 줄씩 — 없으면 생략}
```
그다음 `AskUserQuestion`으로 확인받는다.

## 산출물 안내(최종본 때 한 번)

- PDF가 외부 배포 기본이다. Mac에서 만든 PDF는 링크가 사라지므로 출처 장에 URL을 글자로 적는다
- PPTX는 편집용이다. 차트는 「데이터 편집」으로 값을 고칠 수 있다. 받는 PC에 Pretendard가 없으면 서체가 바뀐다
