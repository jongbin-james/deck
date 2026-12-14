# 차트 · 도식 고르기

묻는 것(관계)에 맞는 유형을 고르고, 「쓰지 않을 때」에 걸리면 대신 쓸 것으로 바꾼다. 칸 형식과 예는 `deck patterns <이름>`, 색 · 강조 · 한도는 DESIGN.md §5 · §6.

## 차트 — 묻는 것 → 유형

`pattern: chart`의 `chart.type`. \*는 PowerPoint에 유형이 없어 도형으로 그리는 차트(DV-14), 나머지는 「데이터 편집」이 되는 네이티브.

| chart.type | 묻는 것 | 쓰지 않을 때 → 대신 |
|---|---|---|
| bar · bar-h | 무엇이 더 큰가 · 계열 하나의 추이(점 6개 이하). 이름이 길면 bar-h | 항목 2–4개이고 숫자 자체가 요점 → cards |
| line | 어떻게 변했나(점 7개 이상 또는 계열 둘 이상) | 점 두 개 → slope(항목 여럿) · bar · cards(지표 하나) |
| stacked · stacked-h | 무엇으로 이뤄졌나. 항목끼리 구성을 견주면 stacked-h | 계열 5개 이상 → 「기타」로 묶거나 table |
| stacked-100 | 비중만 견줌 | 절대량이 요점 → stacked |
| area | 구성이 시간에 따라 어떻게 바뀌나 | 계열끼리 앞서고 뒤처짐이 요점 → line |
| doughnut | 조각 2–3개의 비중 | 조각 4개 → stacked-100 · 5개 이상 → treemap |
| waterfall | 처음에서 끝까지 무엇이 늘고 줄었나 | 증감 항목이 많아 막대가 가늘어짐 → 작은 항목을 「기타」로 |
| combo | 단위가 다른 두 지표가 함께 어떻게 움직이나(꼭 필요할 때만) | 단위가 같음 → line 두 계열 · 관계가 요점 → scatter |
| scatter | 두 지표의 관계 · 항목의 수치 자리 | 축이 수치가 아닌 평가(높다 · 낮다) → matrix |
| bubble | 두 지표 + 크기 | 크기가 수십 배 벌어짐 → scatter + aside |
| funnel | 단계마다 얼마나 남나 \* | 다음 단계가 더 클 수 있음 → bar |
| progress | 목표 대비 어디까지 왔나 \* | 목표가 없음 → bar-h |
| slope | 두 시점 사이 항목마다 어떻게 바뀌었나 \* | 시점이 셋 이상 → line |
| treemap | 한 시점의 구성인데 조각이 5개 이상 \* | 조각 2–3개 → doughnut · 4개 → stacked-100 |
| sankey | 양이 어디서 어디로 흐르나 \* | 갈래 없이 줄기만 함 → funnel · 노드 7개 초과 → 묶음 |
| venn | 2–3 집합이 얼마나 겹치나 \* | 겹친 양을 크기로 견줘야 함 → stacked-h · table |

## 도식 — 관계 → 도식

| 패턴 | 관계 | 쓰지 않을 때 → 대신 |
|---|---|---|
| flow | 차례로 일어난다 | 날짜가 붙음 → timeline · 처음으로 돌아옴 → cycle · 높아지는 것이 요점 → steps |
| cycle | 돌고 돈다 | 끝이 있는 차례 → flow |
| matrix | 두 기준으로 자리를 잡는다 | 두 축이 수치 → scatter · bubble |
| hierarchy | 위아래가 있다(조직 · 분해) | 나란함 → cards · 노드 7개 초과 → 묶거나 장을 나눔 |
| hub | 가운데를 둘러싼다 | 항목끼리 이어짐 → 관계 두셋만 남겨 flow · merge |
| stack(layers) | 아래 층이 위 층의 바탕이다 | 층이 서로 기대지 않음 → cards |
| stack(pyramid) | 바탕 위로 갈수록 좁아진다 | 크기 · 순서만 다름 → layers · bar-h |
| steps | 단계를 밟아 올라간다 | 높낮이가 없음 → flow · 날짜가 붙음 → timeline |
| swot | 안의 강점 · 약점, 밖의 기회 · 위협 | 비는 칸이 있음 → compare · cards |
| timeline | 시간 위에 놓인다 | 날짜 없는 차례 → flow · 시점마다 숫자가 요점 → line · bar · 일정 7개 초과 → 분기로 묶음 |
| merge | 여러 곳이 하나로 모인다 | 출발이 하나 → flow · 하나가 여럿으로 → hierarchy · 갈래마다 양이 요점 → sankey |
| compare | 앞뒤 · 두 안을 견준다 | 값이 「가능 · 불가」뿐 → table · 지표 하나 → cards · 항목 여럿의 두 시점 → slope · 칸 4개 이상이나 지표 6개 이상 → table |
| cards | 같은 층위 항목이 나란하다 | 항목 5개 이상 → table · 순서나 인과 → flow · steps · 크기를 견줌 → bar |
| panels | 한 주장에 근거가 2–6가지 | 하나가 주인공이고 나머지는 덧붙임 → 그 패턴 + aside · kpis · 칸 6개 초과 → 장을 나눔 |
| gantt | 기간 막대가 겹치는 일정 | 날짜 점만 있거나 일정 3개 이하 → timeline · 행 14개 초과 → 묶거나 나눔 |
| agenda | 챕터와 절 목록 | 챕터 하나 → section · 목차가 아닌 나열 → cards · panels(list) |
| showcase | 그림 한 장이 주인공이다 | 근거 여럿 중 하나 · 볼 곳을 짚음 → panels(image) · 사람 → team |

## 보류한 유형

맞는 패턴이 없다고 비슷한 패턴에 억지로 넣지 않는다. 아래는 일부러 만들지 않은 유형이다 — 대신 쓸 것으로 바꾸고, 그래도 필요하면 반환 「패턴 필요」.

| 유형 | 대신 |
|---|---|
| 파이 | doughnut(조각 2–3개) · stacked-100 |
| 방사형 | bar-h(지표별) · table — 축마다 눈금이 달라 면적이 과장됨 |
| 히스토그램 · 상자 그림 · 바이올린 | bar(구간별 건수) · cards(요약 수치) |
| 게이지 · 리퀴드 | cards(큰 숫자) · progress |
| 워드 클라우드 | bar-h(상위 낱말) |
| 지도 | bar-h(지역별) · table |
| 마인드맵 · 피시본 · 네트워크 | hierarchy · hub · 장 나누기 — 노드가 많고 선이 얽힘 |
| 조직도 · 듀얼 축 · 세로 막대(column) | 이미 있음 — hierarchy · combo · bar |

분류는 AntV(Ant Group, MIT)의 차트 · 인포그래픽 분류를 참고했다 — https://github.com/antvis/chart-visualization-skills · https://github.com/antvis/Infographic. 차트 데이터를 밖으로 보내고 출력이 그림이라 그 스킬 · 라이브러리는 쓰지 않는다.
