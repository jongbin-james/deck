# 단계별 절차

각 단계의 완료 조건은 `deck progress --stages`가 정본이다. 여기는 순서와 판단만 적는다.
**사용자 확인 지점은 넷**이다: 착수 답 · 목차 · 시안 · 최종본. 그 사이는 멈추지 않고 이어서 진행한다.
**질문은 모두 `AskUserQuestion`**(`make-deck` 스킬 「사용자에게 말하기」). 글로 「~할까요?」 하고 끝내지 않는다.

## 1단계 착수

무엇을 어떻게 만들지 한 번에 받는다. 자료 요청도 여기서 끝낸다.

1. 사용자가 이미 준 것(설명 · 파일 · 링크 · 이전 덱)을 먼저 읽는다. 받은 파일은 `00_inbox/`에 둔다
2. 입력 방식
   - 사용자가 처음부터 개요 · 자료를 거의 주지 않았거나 「화면으로」를 원하면 `deck intake <slug>`를 **백그라운드로** 실행해 입력 화면을 띄운다. 제출 알림이 오면 brief.md를 읽고 3으로
   - 그 밖에는 Skill 도구로 `deck:deck-intake`를 불러 「착수 질문」대로 선택 창 1~2회(칸 정의 `templates/intake.schema.json`)
3. 개요 · 파일에서 추론한 칸(청중 · 결정 · 유형 · 포인트 컬러 후보)은 brief 「결정 기록」에 「[가정] …」으로 남기고 보고 끝에 한 줄로 알린다
4. 더 받으면 좋은 자료가 있으면 brief 「받은 자료 · 더 받으면 좋은 자료」에 적고 한 번에 말한다. **기다리지 않는다** — 꼭 필요한 것만 `deck wait "{자료}"`
5. `deck lint brief.md` 오류 0 → `deck done 1`
- 브리프 승인은 따로 받지 않는다 — 착수 답이 곧 승인이다

## 2단계 리서치

brief.research가 정한다.

- **none(받은 자료만)** — 메인이 00_inbox 자료에서 덱에 쓸 숫자만 `01_research/facts.yaml` · `sources.yaml`로 정리한다(출처 = 파일 + 쪽 · 시트 · 열, 형식은 `deck-research` 「facts·sources 형식」). 숫자가 없으면 빈 목록 `[]`
- **augment · full** — Skill 도구로 `deck:deck-research`를 불러 「질문 설계」대로 `01_research/questions.md`(augment는 빈 곳만 1–3개, full은 3–8개) → 질문마다 `deck:researcher` 위임을 **한 메시지에 동시에** → 빈 곳만 한 번 더(최대 1회)
- `deck facts merge`(질문별 파일이 있을 때) → `deck facts check` 오류 0 → `deck done 2`
- 늦게 온 자료: `deck received "{자료}"` → 그 자료가 답하는 사실만 다시 정리

## 3단계 목차 — 사용자 확인

1. Skill 도구로 `deck:deck-storyline`을 불러 그 절차로 `02_story/storyline.md`(한 줄 메시지 · 장별 제목과 근거 · 핵심 수치표) → `deck lint 02_story/storyline.md` 오류 0
2. 메인 자기 점검 — `deck story`로 제목만 이어 읽어 결론 먼저 · 장마다 한 주장 · 마지막 장이 brief.decision으로 이어지는지(SL 원자)
3. **목차 확인** — `AskUserQuestion` 「목차 확인」. 질문 안에 한 줄 메시지 · 제목 목록(`deck story` 출력) · 핵심 수치 요약. 선택지: 이대로 진행(권장) / 고칠 곳 있음
4. `deck done 3 --confirm "목차 승인: {요지}"`

## 4단계 시안 — 사용자 확인

1. Skill 도구로 `deck:deck-compose`를 불러 둔 뒤 `deck:slide-composer` 위임(회차: 처음) → 반환의 「바꾼 제목」 「패턴 필요」를 읽고 판단
   - 바꾼 제목이 뜻을 바꿨으면 되돌리게 함. 패턴 필요는 그 관계를 가장 잘 보여 주는 기존 패턴으로 바꾸게 하고, 시안 보고 「정한 것」에 한 줄로 알린다
2. `deck render` — 작업본(`04_out/work`)에 **덮어쓴다**. 판은 늘지 않는다
3. FAIL이면 원인별로: 문안 넘침·겹침 → `deck:slide-composer` 수정 회차, 엔진 문제 → 그 장을 다른 패턴으로 바꾸고 시안 보고에 한 줄로 알림 → 다시 render
4. **메인 눈 검사** — `05_qa/work/sheet.png`와 장 PNG를 직접 본다. 글만 있는 장 · 표만 있는 장 · 아래가 빈 장 · 핵심 숫자가 문장에 묻힌 장(DESIGN.md §4.1 · DS-40–42 · AT-25), 글이 겹치거나 붙은 곳(DS-35)이 있으면 고치고 다시 render. 「PPT 디자이너가 만든 완성본인가, 초안인가」로 판단
5. 판정 PASS · lint 오류 0 → `deck snapshot` — **사용자에게 보여 줄 때만** 판(v1)을 고정한다
6. **시안 확인** — `AskUserQuestion` 「시안 확인」. 질문 안에 판 번호 · 접촉 시트 경로 · PDF 경로 · 자동 검사에서 남은 주의. 선택지: 승인(권장) / 고칠 곳 있음(→ 5단계 피드백)
7. `deck done 4 --confirm "시안 승인: vN, {요지}"`

## 5단계 수정·마무리

1. 사용자 피드백은 Skill 도구로 `deck:deck-revise`을 불러 그 절차로(기록 → 복귀 → 반영 → render → snapshot → 닫기)
2. 고친 판은 한 번에 모아 snapshot한다 — 지적마다 판을 만들지 않는다
3. 피드백이 모두 닫히면 `deck finalize`(마지막 판, 다른 판이면 `--version vN`)
4. `AskUserQuestion` 「최종본 확인」 — final/ 경로 두 개. 확인 → `deck done 5 --confirm "최종본 확인: vN"`
