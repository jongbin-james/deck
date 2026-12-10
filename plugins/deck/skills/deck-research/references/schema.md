# facts · sources 형식

질문별 파일(`01_research/facts/Q3.yaml` · `sources/Q3.yaml`)도 합본(`facts.yaml` · `sources.yaml`)과 같은 형식 — 목록.

## facts

| 칸 | 필수 | 내용 |
|---|---|---|
| id | ○ | `F-301`(질문 Q3 대역). 충돌 기록은 `F-301a` · `F-301b` |
| claim | ○ | 무엇에 대한 사실인지 한 줄(문안 아님) |
| value | 숫자면 | 숫자 · 숫자 목록(차트 값과 같은 순서) · `{범주: 값}` |
| unit | value가 있으면 | 「억 원」 「%」 「조 달러」 |
| as_of | 숫자면 | 기준 시점 `2025` · `2025-06` |
| source | ○ | `S-301` |
| quote | fact면 quote·locator 중 하나 | 원문 그대로 |
| locator | | 「12쪽 표 3」 「Exhibit 2」 |
| type | ○ | `fact`(출처가 말함) · `derived`(받은 원자료 전수 집계, RS-11) · `estimate`(가정이 든 계산 · 전망 · 계획) · `internal`(회사 내부 자료, 외부 검증 불가) |
| calc | estimate · derived면 | 식과 가정: 「(1.80/1.20)^(1/6)-1 = 7.0%」 · derived는 범위 · 필터 · 식: 「B2B 출고상세 14,033행 출고수량(E열) 합」 |
| confidence | ○ | `high`(1차 · 원문 확인) · `medium`(2차 또는 일부 확인) · `low`(요약만 · 오래됨) |
| qid | ○ | `Q3` |
| note | | 충돌 · 정의 차이 · 주의 |

```yaml
- id: F-301
  claim: 국내 중고 거래 시장 규모(2024)
  value: 98.4
  unit: 조 원
  as_of: 2024
  source: S-301
  locator: 15쪽 표 2-1
  type: fact
  confidence: high
  qid: Q3
- id: F-302
  claim: 시장 연평균 성장률(2019–2024, 계산)
  value: 3.1
  unit: "%"
  source: S-301
  type: estimate
  calc: (98.4/84.3)^(1/5)-1 — F-301과 같은 표의 2019년 값 84.3 사용
  confidence: high
  qid: Q3
```
(수치는 형식 예시용 가상값)

## sources

| 칸 | 필수 | 내용 |
|---|---|---|
| id | ○ | `S-301` |
| title | ○(publisher와 둘 중 하나) | 보고서 · 기사 · 표 이름(원문 언어) |
| publisher | | 발행 기관 |
| date | ○ | 발행 `2025-03` |
| url · file | 둘 중 하나 | 공개 URL, 받은 자료면 `00_inbox/…` 경로 |
| tier | ○ | 1 · 2 · 3(`source-tiers.md`) |
| accessed | url이면 | 조회일 `2026-12-04` |

- 출처 장에는 「발행처, 「제목」, 날짜. URL」로, 꼬리 출처 줄에는 「발행처(날짜)」로 엔진이 적는다
