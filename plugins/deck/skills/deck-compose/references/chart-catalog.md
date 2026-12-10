# 차트 · 도식 고르기 — 쓰지 않을 때와 보류한 유형

- 묻는 것 → 유형: DESIGN.md §5(차트) · §6(도식) 표. 칸 형식 · 문안 예산: `deck patterns`. 색 · 강조 · 라벨: DV-01–14. 표와 어긋나는 유형의 빌드 주의: DV-15
- 이 문서는 그 표에 없는 것만 적는다 — 유형마다 **쓰지 않을 때(→ 대신 쓸 것)**, 그리고 **보류한 유형**
- 종류: 네이티브 = PowerPoint 차트(「데이터 편집」으로 값 수정) · 도형 = PowerPoint에 유형이 없어 도형으로 그린 차트(DV-14, 값은 deck check가 스펙과 대조) · 도식 = 숫자 없는 관계 패턴

## 차트 — `pattern: chart`의 `chart.type`

| chart.type | 종류 | 쓰지 않을 때 → 대신 |
|---|---|---|
| bar · bar-h | 네이티브 | 항목이 2–4개이고 숫자 자체가 요점 → cards(큰 숫자) |
| line | 네이티브 | 두 시점만 견줌 → slope(항목이 여럿) · bar · cards(지표 하나) · 계열 하나에 점 6개 이하 → bar. 둘 다 빌드 주의(DV-15) |
| stacked · stacked-h | 네이티브 | 계열이 5개 이상 → 작은 계열을 「기타」로 묶거나 table(DV-06) |
| stacked-100 | 네이티브 | 비중이 아니라 절대량이 요점 → stacked |
| area | 네이티브 | 계열끼리 앞서고 뒤처지는 것이 요점 → line(누적 면적은 계열이 교차하지 않음) |
| doughnut | 네이티브 | 조각이 4개 → stacked-100 · 5개 이상 → treemap. 빌드 주의(DV-15) |
| waterfall | 네이티브 | 증감 항목이 많아 막대가 가늘어짐 → 작은 항목을 「기타」로 |
| combo | 네이티브 | 두 지표의 단위가 같음 → line 두 계열 · 두 지표의 관계가 요점 → scatter |
| scatter | 네이티브 | 축이 수치가 아니라 평가(높다 · 낮다) → matrix(도식) |
| bubble | 네이티브 | 크기 값이 수십 배 넘게 벌어져 작은 원이 점이 됨 → scatter + aside |
| funnel | 도형 | 다음 단계가 앞 단계보다 클 수 있음(단계가 아닌 범주) → bar |
| progress | 도형 | 목표가 없음 → bar-h |
| slope | 도형 | 시점이 셋 이상 → line |
| treemap | 도형 | 조각이 2–3개 → doughnut · 4개 → stacked-100 |
| sankey | 도형 | 갈래 없이 단계마다 줄기만 함 → funnel · 노드가 7개를 넘음 → 묶음(DV-10) |
| venn | 도형 | 겹친 양을 크기로 견줘야 함(원 크기는 같음) → stacked-h · table |

## 도식

| 패턴 | 쓰지 않을 때 → 대신 |
|---|---|
| flow | 날짜가 붙음 → timeline · 끝에서 처음으로 돌아옴 → cycle · 단계가 높아지는 것이 요점 → steps |
| cycle | 끝이 있는 차례 → flow |
| matrix | 두 축이 수치 → scatter · bubble |
| hierarchy | 위아래 없이 나란함 → cards · 노드가 7개를 넘음 → 묶거나 장을 나눔(DV-10) |
| hub | 가운데 없이 항목끼리 이어짐 → (보류) 네트워크 — 관계 두셋만 남겨 flow · merge |
| stack(layers) | 층이 서로 기대지 않고 나란함 → cards |
| stack(pyramid) | 아래 층이 위 층의 바탕이 아님(크기 · 순서만 다름) → layers · bar-h |
| steps | 단계 사이에 높낮이(성숙도 · 등급)가 없음 → flow · 날짜가 붙음 → timeline |
| swot | 네 칸 가운데 비는 칸이 있음 → compare · cards. 결론은 takeaway로 |
| timeline | 날짜가 없는 차례 → flow · 시점마다 숫자가 요점 → line · bar · 일정이 7개를 넘음 → 분기 · 단계로 묶음(DV-10) |
| merge | 출발이 하나 → flow · 하나가 여럿으로 나뉨 → hierarchy(분해) · 갈래마다 양(얼마가 어디로)이 요점 → sankey |
| compare | 견주는 지표가 하나 → cards(큰 숫자) · 항목 여럿의 두 시점 수치 변화 → slope · 칸이 4개 이상이거나 지표가 6개 이상 → table |
| cards | 항목이 5개 이상 → table · 항목 사이에 순서나 인과가 있음 → flow · steps · 숫자끼리 크기를 견주는 것이 요점 → bar |
| panels | 칸 하나가 주인공이고 나머지가 덧붙임 → 그 패턴 하나(chart · table + aside · takeaway) · 칸이 6개를 넘음 → 장을 나눔 · 같은 칸 배치가 3장 이어짐 → layout · 구성 요소를 바꿈(AT-24) · 글 · 목록 칸만 → kpis 띠나 표 · 흐름 칸을 넣음(DS-40) |
| gantt | 기간 없이 날짜 점만 → timeline · 일정이 3개 이하 → timeline · 행이 14개를 넘음 → 묶음(group)으로 줄이거나 장을 나눔 |
| agenda | 챕터가 하나 → section(간지) · 챕터에 절이 12개를 넘음 → 절을 묶음 · 목차가 아닌 나열 → cards · panels(list) |

## 보류한 유형

맞는 패턴이 없다고 비슷한 패턴에 억지로 넣지 않는다. 아래는 일부러 만들지 않은 유형이다 — 대신 쓸 것으로 바꾸고, 그래도 필요하면 반환 「패턴 필요」.

| 유형 | 보류한 까닭 | 대신 |
|---|---|---|
| 파이(pie) | 도넛과 같은 정보이고 각도 비교가 어려움 | doughnut(조각 2–3개) · stacked-100 |
| 방사형(radar) | 축마다 눈금이 달라 읽기 어렵고 면적이 과장됨 | bar-h(지표별) · table |
| 분포(히스토그램 · 상자 그림 · 바이올린) | 발표 장에서 통계 읽기를 요구함 | bar(구간별 건수) · cards(요약 수치) |
| 게이지 · 리퀴드 | 숫자 하나를 크게 그리는 장식 | cards(큰 숫자) · progress |
| 워드 클라우드 | 글자 크기와 빈도가 정확히 대응하지 않음 | bar-h(상위 낱말) |
| 지도(지역 채색 · 점 지도) | 지도 자료 · 투영이 필요하고 엔진에 없음 | bar-h(지역별) · table |
| 마인드맵 · 피시본 · 네트워크 | 노드가 7개를 넘기 쉽고 선이 얽힘(DV-10) | hierarchy · hub · 장 나누기 |
| 전용 조직도 · 듀얼 축 · 세로 막대(column) | 이미 있는 유형과 같음 | hierarchy · combo · bar |

분류는 AntV(Ant Group, MIT)의 차트 · 인포그래픽 분류를 참고해 이 하네스 규칙(네이티브 우선 · DV-14)에 맞게 다시 정했다 — https://github.com/antvis/chart-visualization-skills · https://github.com/antvis/Infographic. AntV 스킬 · 라이브러리는 쓰지 않는다(차트 데이터를 외부 서버로 보내고, 출력이 그림 · 웹이라 네이티브 편집 · 사실 대조를 우회한다).
