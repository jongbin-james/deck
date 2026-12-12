---
name: deck-research
description: 덱 리서치 — 가설 줄거리로 질문을 정하고 질문마다 researcher를 병렬로 보내 사실·출처를 facts.yaml·sources.yaml로 모은다. RS 원자(출처·인용·기준일·추정 표기)와 facts·sources 형식의 정본. 2단계 리서치(보강 · 전면이면 질문 설계와 researcher, 받은 자료만이면 메인이 형식만 따름), 사실 피드백 재조사, 「자료 조사해줘」「근거 찾아줘」「시장 규모 알아봐」 때
effort: high
---

# 리서치

> 배포판 경로 — 이 문서와 references에 나오는 이름은 아래로 읽는다
> - 엔진 명령 `deck …` = `node "${CLAUDE_PLUGIN_ROOT}/engine/src/cli.js" …` (Bash 작업 폴더 = 사용자 프로젝트, 덱은 그 아래 `decks/`). 한 번에 하나씩, `cd` · `&&` · `|` 없이 실행하고 덱 파일은 Write · Edit 도구로 쓴다 — 그래야 사용자에게 허용을 묻지 않는다
> - `DESIGN.md` = `${CLAUDE_PLUGIN_ROOT}/DESIGN.md`(값은 엔진이 `design/base.yaml`에서 읽는다) · `templates/` = `${CLAUDE_PLUGIN_ROOT}/templates/`
> - 다른 스킬의 references = `${CLAUDE_PLUGIN_ROOT}/skills/<스킬>/references/`

## 질문 설계(메인)

1. brief(목적 · 청중 · 원하는 결정)로 **가설 줄거리**를 먼저 쓴다 — 한 줄 메시지 · 청중이 물을 질문 · 섹션 주장 · 장 목표 초안(`templates/questions.md`, 짜는 법은 `deck-storyline` `references/flow.md`). 리서치가 뒤집으면 고친다. 받은 자료만(none)이어도 이것부터 쓰고, 자료에서 그 목표에 쓰는 숫자만 뽑는다 — 자료를 앞에서부터 옮기면 자료 순서가 목차가 된다(SL-13)
2. 장 목표마다 그것을 받치거나 뒤집을 사실을 묻는 질문을 만든다 → `01_research/questions.md`
   - 질문 3–8개, 하나 = researcher 하나. 서로 겹치지 않게(같은 수치를 두 질문이 찾지 않게)
   - 질문마다 사실 ID 대역: Qn → `F-n01`~ · `S-n01`~
   - 받은 자료로 답할 질문은 출처 후보 칸에 그 파일을 적는다
3. 질문마다 `deck:researcher`를 **한 메시지에 동시에** 보낸다 — 받는 것은 실행자 정의 「받는 것」

## 합치기(메인)

1. 반환의 「빈 곳」을 모아 정말 필요한 것만 한 번 더(최대 1회). 끝내 없으면 스토리라인에서 그 주장을 빼거나 「[미확인]」으로 남긴다
2. `deck facts merge` → `deck facts check` 오류 0. 주의(같은 출처 두 ID · url 없음)도 하나씩 정리. 합친 뒤 질문 파일이 바뀌었으면 명령이 칸마다 전 → 후를 보여 준다 — 질문 파일이 맞는 번호만 `--update F-…,S-…`로 덮는다(합본을 손으로 고치거나 지우지 않는다)
3. questions.md 상태 칸을 「답함 · 일부 · 못 찾음」으로

## RS 원자

- **RS-01 출처 없는 사실 없음.** 모든 사실의 `source`는 sources.yaml에 있는 ID. 덱의 모든 숫자는 사실 ID로 잇는다(린트가 봄)
- **RS-02 1차 출처 우선.** 원 발행처(공공 통계 · 공시 · 원 보고서) → 없을 때만 2차(보도 · 요약 · 재인용). 2차뿐이면 confidence는 medium 이하, note에 원 출처를 찾았는지
- **RS-03 원문 그대로.** `type: fact`는 `quote`(원문 언어 그대로, 번역 금지) 또는 `locator`(쪽 · 표 번호). 검색 결과 요약문만 보고 쓰지 않는다
- **RS-04 기준 시점.** 수치에는 `as_of`(무엇의 기준 연·월), 출처에는 `date`(발행)와 `accessed`(조회일)
- **RS-05 추정은 추정으로.** 가정이 든 값(CAGR · 전망 · 표본 확대 · 가정 단가 환산)과 회사 계획은 `type: estimate` + `calc`(식과 가정). 덱에는 「추정」으로 표시된다. 받은 원자료를 전부 센 값은 RS-11
- **RS-06 충돌은 둘 다.** 같은 대상에 값이 다르면 `F-301a` · `F-301b`로 둘 다 적고 note에 차이 이유(정의 · 범위 · 시점). 덱에는 1차 · 최신 쪽
- **RS-07 금지어는 검색에 넣지 않는다.** brief의 `confidential_terms` — hook-secret이 막는다. 받은 자료의 내용으로 검색하지 않는다
- **RS-08 접근 못 한 원문.** 유료 · 차단으로 요약만 봤으면 quote 앞에 「(요약문)」, confidence low
- **RS-09 같은 숫자는 한 ID.** 덱 안에서 같은 사실을 두 ID로 만들지 않는다
- **RS-11 전수 집계는 집계로.** 받은 원자료(엑셀 원본 행 등)를 빠짐없이 합 · 평균 · 개수 · 비중으로 계산한 값은 `type: derived` + `calc`(범위 · 필터 · 식) + `locator`(파일 · 시트 · 열 · 행 범위) — 둘 다 없으면 오류. 가정 · 표본이 끼면 estimate(RS-05). 덱에는 「추정」 없이 쓰고 출처에 「집계」로 표시된다
- **RS-10 환산은 근거와 함께.** 통화 · 단위 환산은 환율과 그 기준일 · 출처를 calc에

## 형식

- facts · sources 칸과 예: `references/schema.md`
- 출처 등급과 자주 쓰는 1차 출처: `references/source-tiers.md`
- researcher 노트 형식: `references/notes-format.md`
