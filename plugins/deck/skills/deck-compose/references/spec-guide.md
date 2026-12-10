# deck.yaml 작성법

패턴 칸 · 필수 여부 · 문안 예산의 정본은 `deck patterns`(기계용 `--json`). 여기는 쓰는 요령과 예시다.

## 머리

```yaml
deck:
  title: 2027 사업 계획            # 문서 속성 · 테마 이름
  type: report                     # brief.type
  mode: read                       # brief.mode — present | read
  accent: "1D1D1F"                 # brief.brand.accent 그대로(비었으면 이 칸을 빼서 잉크)
  accentSoft: "EFF6FF"             # 선택: 옅은 강조 면 — 강조색과 같은 Tailwind 계열 50–100 단계(비우면 엔진이 섞어 만듦)
  fonts: { display: Pretendard }   # brief.brand.display_font(비었으면 빼기)
  citations: chapter               # brief.citations 그대로 — chapter | footer | none
  logo: 00_inbox/logo.png          # brief.brand.logo 그대로 — 표지(제목 위 왼쪽) · 맺음 장(아래 오른쪽)에 엔진이 놓는다(DS-37)
  logo-dark: 00_inbox/logo-white.png   # 선택: 어두운 맺음 · 간지 장용 밝은 로고
  company: 예시 주식회사
slides:
  - …
```

- accent · fonts · citations는 브리프와 달라지면 린트가 알린다(AT-04 · AT-22 · DV-09). 바꾸려면 브리프부터

## 모든 장 공통

| 칸 | 쓰는 법 |
|---|---|
| id | storyline의 장 ID 그대로(`s03`) |
| pattern | `deck patterns`의 이름 |
| section | 제목 바로 위 글자 라벨(엔진이 caption · 강조색으로 그림). 섹션이 바뀌는 장부터 같은 이름을 이어 씀 |
| title | storyline의 제목 — 본문 장은 판단이 담긴 핵심구 1줄(CP-01). 틀 장은 cover 크기, 본문 장은 title 크기로 엔진이 균형 줄바꿈(2줄은 주의). 핵심 구절 강조는 AT-05 |
| lead | 부제 — 제목을 받치는 주장 문장(CP-02). 본문 장은 기본으로 쓴다. 엔진이 body 크기 · ink-2로 제목 바로 아래 그림. 제목이 1줄이면 2줄까지(균형 줄바꿈), 2줄이면 1줄(DS-12) |
| footnotes | 차트·표 밖에서 쓴 사실 ID 목록 — 출처 줄에 들어감 |
| notes | 발표자 노트(present면 말할 것). 화면에는 안 나옴 |
| takeaway | 본문 맨 아래 옅은 강조 면 띠 한 문장(결론 · 요청 · 조건) |
| points | 주인공 아래 요점 상자 2–4개 `[{ label, desc, icon? }]` |

- 문장 안 각주: `…수작업에 기댑니다[^F-03]` → 위첨자 번호 + 출처 줄. 숫자 · 부호 · % 바로 뒤, 숫자 · 한 글자 단위 바로 앞, 낱말과 조사 사이, 숫자 + 단위 뒤 문장 가운데에는 달지 않는다 — `6.7[^F-03]` · `A+[^F-03]` · `18%[^F-03]` · `도급사[^F-03] 일 투입` · `PLT[^F-03]는` · `9일[^F-03] 만에`는 다른 숫자 · 낱말로 읽힌다(「6.7³」 「3일」). 어구 · 문장 끝으로, 숫자로 끝나는 라벨은 낱말로 끝나게 고쳐 쓴다(DS-35 린트 주의, 표 칸 제외)
- 강조 `**…**`: 본문·메모 안은 굵기 600 + 짙은 색(DS-16) `**3,200억 원**`. 제목 안은 핵심 구절 하나만 강조색(AT-05)

## 패턴별 예

```yaml
- id: s04
  pattern: chart
  section: 시장
  title: 4년 만에 두 배로 커진 중고 거래 시장
  lead: 2021년 이후 해마다 20% 넘게 늘었고, 늘어난 거래액의 70%가 모바일 앱에서 나왔습니다[^F-08]
  chart:
    type: bar                      # 유형 목록 · 유형별 형식은 `deck patterns`(chart) — waterfall · scatter · bubble · sankey · venn은 형식이 다름(아래 예)
    unit: 조 원
    categories: [2021, 2022, 2023, 2024, 2025]
    series: [{ name: 거래액, values: [20, 24, 30, 36, 41], fact: F-07 }]
    highlight: 2025                # 범주(단일 계열) 또는 계열 이름(여러 계열)
  note: ["2025년 거래액은 **41조 원**으로 2021년의 2배입니다."]

- id: s05
  pattern: table
  title: …
  table:
    unit: 억 원
    columns: [{ label: 사업, width: 2 }, { label: 매출, width: 1.4 }]
    rows:
      - [유통, "1,200"]
      - { cells: [합계, "1,900"], strong: true }
    facts: [F-11]

- id: s06
  pattern: matrix
  title: …
  matrix:
    x: { low: 범용, high: 특화 }
    y: { low: 정보, high: 결정 }
    items: [{ name: 우리, x: 0.85, y: 0.85, highlight: true }, { name: A사, x: 0.3, y: 0.7 }]

- id: s07
  pattern: cycle             # flow도 같은 모양: steps[{label, desc, icon}] · highlight(번호, 0부터)
  title: …
  cycle:
    highlight: 1
    center: 플라이휠
    steps: [{ label: 거래 증가, desc: 견적과 주문이 쌓입니다, icon: shopping-cart }, { label: 데이터 축적, desc: …, icon: database }, …]

- id: s08
  pattern: cards                   # 큰 숫자 카드 2–4개
  title: …
  cards:
    highlight: 1                   # 주인공 카드(강조색 면) — 제목이 말하는 값
    items:
      - { value: "0.4", unit: 일, label: 거래 1건당 처리 시간, desc: 2019년 3.2일에서 줄었습니다 }
      - { value: 95, unit: 억 원, label: 2025년 운영비, desc: 2024년보다 21% 적습니다 }
      - { value: 4, unit: 곳, label: 요구 기준, status: 실사에서 확인, tone: muted }   # status = 상태 라벨(tone: accent일 때만 강조색)
  takeaway: 처리 시간 단축분의 절반은 자동 견적에서 나왔습니다
  footnotes: [F-03, F-11]

- id: s09
  pattern: compare
  title: …
  compare:
    rows: [견적 소요, 거래 1건당 처리]
    columns:
      - { label: 도입 전, values: [2일, 3.2일] }
      - { label: 도입 후, values: [10분, 0.4일], highlight: true }
  points: [{ label: 견적, desc: 공급사를 자동으로 찾습니다 }, { label: 검수, desc: 예외만 사람이 봅니다 }]

- id: s10
  pattern: timeline
  title: …
  timeline:
    highlight: 1
    items: [{ date: 4월, label: 준비, desc: 화면과 결제 점검 }, { date: 5월 3일, label: 시범 운영 시작 }, { date: 7월, label: 전 지역 확대 }]
    spans: [{ from: 1, to: 2, label: 시범 운영 2개월 }]   # to는 포함

- id: s11
  pattern: merge
  title: …
  merge:
    sources: [{ label: 북부 창고, desc: 유통 재고 }, { label: 남부 창고, desc: 플랫폼 재고 }]
    target: { label: 통합 센터, desc: 한 재고로 관리합니다 }
    results: [{ value: 0, unit: 회, label: 창고 간 이동, desc: 지금은 매달 옮깁니다 }]

- id: s12
  pattern: chart                   # table도 같음: aside = 오른쪽 4단 숫자 카드, note는 그 아래
  title: …
  chart: { type: waterfall, … }
  aside: [{ value: 25, unit: 억 원, label: 연간 운영비 감소, desc: 2024년보다 21% 적습니다 }]

- id: s13
  pattern: chart                   # scatter: categories = 점 이름, series = [x, y] — 계열 이름이 축 이름. bubble은 셋째 계열 = 크기
  title: …
  chart:
    type: scatter
    categories: [서울, 부산, 대구]
    series:
      - { name: 처리 시간(시간), values: [5.2, 7.8, 8.4], fact: F-22 }
      - { name: 반품률(%), values: [2.1, 3.4, 3.9], fact: F-23 }
    highlight: 서울

- id: s14
  pattern: chart                   # sankey: series 대신 links — 링크마다 fact
  title: …
  chart:
    type: sankey
    unit: 만 명
    links: [{ from: 검색, to: 가입, value: 30, fact: F-32 }, { from: 가입, to: 첫 등록, value: 18, fact: F-35 }]
    highlight: 검색

- id: s15
  pattern: chart                   # venn: sets 2–3개 + overlap — 원 크기는 같고 값은 라벨
  title: …
  chart:
    type: venn
    unit: 곳
    sets: [{ name: 검수 대행, value: 12, fact: F-37 }, { name: 물류 대행, value: 9, fact: F-38 }]
    overlap: { label: 둘 다, value: 4, fact: F-40 }

- id: s16
  pattern: hierarchy               # highlight = 노드 이름. hub도 비슷: center + items, highlight 비우면 가운데
  title: …
  hierarchy:
    root: { label: 운영 총괄, desc: 거래 전체를 책임집니다 }
    highlight: 검수 본부
    children:
      - { label: 검수 본부, desc: 상품 상태를 확인합니다, children: [{ label: 입고 검수 }, { label: 품질 등급 }] }
      - { label: 물류 본부, desc: 보관과 배송을 맡습니다 }

- id: s17
  pattern: stack                   # 위 → 아래 순서. shape: pyramid면 위로 갈수록 좁아지고 설명은 오른쪽 칸
  title: …
  stack:
    shape: pyramid
    highlight: 0
    layers: [{ label: 재거래, desc: 같은 판매자에게 다시 삽니다 }, { label: 첫 거래, desc: 검수 결과를 보고 삽니다 }, { label: 검수, desc: 모든 상품을 확인합니다 }]

- id: s18
  pattern: swot                    # steps도 같은 칸 모양: items[{label, desc, icon}] · highlight(번호, 0부터, 보통 목표 단계)
  title: …
  swot:
    highlight: strengths           # strengths | weaknesses | opportunities | threats
    strengths: [모든 상품을 직접 검수합니다]
    weaknesses: [물류 비용이 경쟁사보다 높습니다]
    opportunities: [중고 가전 거래가 늘고 있습니다]
    threats: [대형 플랫폼이 검수를 시작했습니다]
  takeaway: 검수 역량으로 대형 플랫폼의 추격을 막습니다
```
(수치는 형식 예시용 가상값)

- 카드 숫자: value는 짧게(「17」「0.06」「1,250」), 단위는 unit으로(「%」「시」「만 원」). 크기는 역할로 정해진다(DS-18) — 숫자가 주인공인 cards 장(카드 3개 이하 · kpis 없음)만 한 단계 크고, 그 밖은 title 크기. 카드 폭을 넘으면 한 단계 작게, 그래도 넘치면 오류
- 강약(DS-01): 강조색은 `highlight` 한 곳뿐 — 다른 값은 잉크로 그려진다. 교체 전 값 · 비교 기준 · 참고 값처럼 맥락인 숫자는 `quiet: true`(크기는 그대로, 옅은 회색 · 500). 차트의 강조도 한 곳으로 센다. 차트는 `highlight`를 비워도 기본 자리(마지막 막대 · 첫 계열)가 강조되므로, 주인공 카드와 같은 숫자를 가리키게 맞추거나 `highlight: none`(모두 회색)으로 둔다. 계열이 둘 이상인 막대 · 선은 끄면 계열 구분이 안 되므로 차트 강조를 남기고 카드 강조를 뺀다. 제목과 부제가 다른 숫자를 말하면 제목 쪽을 강조한다. 빌드 주의 「강조색이 서로 다른 N곳」은 강조 칸 · 노드 · 상태 라벨 · 차트 강조를 하나로 줄여 없앤다
- 여러 막대가 함께 주인공이면(「매출이 몰린 세 지역」) `highlight`에 하나만 넣지 말고 계열 둘로 나눈 `stacked` · `stacked-h`로 그린다 — 주인공 범주의 값은 「묶음」 계열에, 나머지 범주의 값은 「그 밖」 계열에 두고 빈 자리는 0, 두 계열에 같은 `fact`, `highlight`는 묶음 계열 이름. 0은 라벨이 나오지 않는다
- 표 강조: 강조 행 `{ cells: […], strong: true }`(옅은 강조 면), 강조 열 `columns[].highlight: true`(600 + 옅은 강조 면, 글자는 잉크) — 각각 하나

- 차트 값은 사실의 value와 같은 순서·같은 값(린트 RS-02). 사실이 범주별 객체면 categories 순서로 풀어 씀
- 콤보(막대 + 선)는 단위가 둘 — `unit`을 비우고 계열 이름에 단위를 붙인다(`거래 건수(만 건)`). 선 계열에 `axis: secondary`
- 표의 숫자 칸은 문자열로 쉼표까지(`"1,200"`) — 엔진이 숫자 칸을 오른쪽 정렬
- 사진: `team.people[].photo: 00_inbox/team/p1.jpg`(덱 폴더 기준 경로)
- 아이콘: 단계·카드·요점 상자의 `icon`에 Lucide 이름(kebab). 이름은 `deck icons 영어 낱말`로 찾고 모양은 lucide.dev에서 본다. 쓰면 그 묶음의 모든 항목에, 항목마다 다른 아이콘(린트 DV-13). 항목을 알아보는 표지로 쓴다(DESIGN.md §8)

## 슬라이드 크기

브리프 `size`를 머리 `deck.size`에 그대로 적는다(`16x9` · `4x3` · `a4`, 브리프와 다르면 린트 SIZE). 크기별 격자 · 칸 최소 폭은 DESIGN.md 앞머리 `sizes`가 정본이다. 글자 크기 · 색 · 서체는 크기와 상관없이 같다.

- **4x3** — 폭이 16:9의 4분의 3(본문 648pt). 나란한 칸 · 카드 · 기둥은 16:9보다 하나 적게 잡는다(칸 5개는 최소 폭 오류). 긴 라벨은 줄바꿈이 늘어 넘치기 쉽다 — 짧게
- **a4** — 폭은 조금 좁고(본문 744pt) 세로가 55pt 길다. 본문 아래가 비기 쉬우니(DS-41) 주인공을 키우거나 정보(숫자 띠 · 차트 · 표 · 칸)를 더한다. 카드 면은 글 높이의 `card.stretch-max`배까지만 늘어난다(DS-46)

```yaml
deck: { title: …, type: report, mode: read, size: a4 }
```

## 조밀 읽기형 · 칸 배치(서면 제출 덱)

브리프 `density: dense`(read 모드에서만)면 머리에 `density: dense`를 적는다(브리프와 다르면 린트 DS-34). 바뀌는 한도 — 본문 영역 · 표 행 · 열과 셀 글자 · 카드와 숫자 띠 수 · 도식 노드 수 · 장당 차트 수 · panels 칸 수와 간격 · 간트 행 수 — 의 값은 DESIGN.md 앞머리 `density.dense`가 정본이고, 기본과 조밀의 개수 한도는 `deck patterns` 끝줄 「개수 한도」에 「4(조밀 6)」꼴로 나온다. 글자 크기 · 색 · 서체는 그대로다(DS-10).

```yaml
deck: { title: …, type: proposal, mode: read, density: dense, citations: chapter, accent: "#0F766E" }
```

### 숫자 띠 `kpis`(모든 본문 장 공통 칸)

본문 위에 숫자 카드를 한 줄로(개수 한도는 `deck patterns` 끝줄 「본문 장 공통 칸」). 값은 title 크기 · 잉크, 단위 · 이름은 body. 강조(`highlight: true`)는 하나(강조색 면), 맥락 숫자는 `quiet: true`, `aside`와 함께 못 씀. 값은 짧게(「1,280」 unit 「건」) — 칸을 넘으면 DS-12.

```yaml
kpis:
  - { value: "1,280", unit: 건, label: "주문 수[^F-205]", highlight: true }
  - { value: "96", unit: SKU, label: "출고 품목[^F-204]" }
```

출처는 label 안 `[^F-xx]`(띠에는 fact 칸이 없다).

### panels — 칸 배치

본문을 칸 2–6개(2행 이하)로 나눈다. 칸 = 제목(선택, body 600 + 아래 선) + 구성 요소 **하나**. 장마다 시각 중심이 하나 있어야 하므로 글 · 목록 칸만으로 채우지 않는다(린트 DS-40) — 숫자 띠 · 차트 · 표 · 흐름 · 작은 카드 · 그림 칸 가운데 하나를 넣는다.

| 칸 | 쓰는 법 |
|---|---|
| layout | `"3"` 한 줄 3칸 · `"2+3"` 위 2 · 아래 3 · `L` 첫 칸이 왼쪽 두 줄 높이(나머지는 오른쪽에 위 ⌊k/2⌋ · 아래 나머지) · `R` 마지막 칸이 오른쪽 두 줄 높이. 기본: 2→`"2"` 3→`"3"` 4→`"2+2"` 5→`"5"`(기둥) 6→`"3+3"` |
| heights | `[위, 아래]` 줄 높이 비율(기본 같게) — 칸 줄이 비면 빌드가 DS-41로 알린다 |
| split | `[왼, 오]` L · R의 폭 비율 |
| cells[].span | 같은 줄 안 폭 비율(기본 1). 칸 폭이 `panel.min-width`보다 좁으면 오류(한 줄 6칸은 안 됨) |
| cells[].title · icon | 제목 1–2줄. icon은 쓰면 제목 있는 모든 칸에, 칸마다 다르게(DV-13) |
| cells[].highlight | `true` — 강조 칸 하나(옅은 강조 면 + 강조색 선) |
| cells[].caption | 내용 바로 아래 설명 한두 줄(caption) — 그림 설명 · 표 주석. 같은 줄 설명은 엔진이 시작선을 맞춘다. 옆 칸보다 일찍 끝나 아래가 크게 비면 빌드 주의 DS-41 — 행 · 항목을 더하거나 배치를 바꾼다(3~4행 표 + 차트를 좌우로 두면 표 아래가 거의 늘 빈다 → 위아래 `1+1`) |

구성 요소(칸마다 하나):

| 키 | 모양 | 칸 |
|---|---|---|
| table | 네이티브 표(table 패턴과 같은 칸) | 열 수 상한 = 칸 폭 ÷ `panel.table-col-min`(넘으면 빌드 DV-24) — 좁은 칸일수록 열이 적다 |
| chart | 네이티브 · 도형 차트(chart 패턴과 같은 칸) | 칸을 채움. 장당 수는 DV-01 |
| list | 글머리 점 목록 · 날짜 목록 | `items: [글 \| {label, desc} \| {date, text}]` · `role: caption`(조밀 기둥) |
| text | 문단 1–3개 | 문자열 또는 배열 |
| cards | 작은 카드 1–4(값 title 크기 · 이름 · 설명 caption) | `items[{value, unit, label, desc, icon, quiet}]` · `highlight`(번호) · `columns`(1이면 세로로 쌓음) |
| kpi | 큰 숫자 하나(칸 면) | `{ value, unit, label, desc, highlight, quiet }` — 값은 title 크기(칸이 넓어도 키우지 않음, DS-18) |
| flow | 흐름 노드(가로, 좁으면 세로) | `steps[{label, desc, icon}]` 2–9 · `highlight` · `direction: row\|column` |
| hierarchy | 위계(조직도) | hierarchy 패턴과 같은 칸 |
| image | 사진 · 화면(비율 유지) | `{ src, fit: cover(기본, 채우고 잘라 냄) \| contain, crop: top \| bottom \| left \| right }` — 덱 폴더 기준 경로. crop은 cover에서 남길 쪽(기본 가운데) |
| logos | 같은 크기 칸에 로고(contain) | `items[{src} \| {name}]` · `columns` — src 없으면 이름 글자 |
| gantt | 간트(아래 gantt 패턴과 같은 칸) | |

```yaml
- id: s16
  pattern: panels
  section: 2.2 물량 분석
  title: 출고의 75%를 차지하는 상위 15개 품목
  lead: A등급 품목을 출고장 가까이 두면 피킹 동선이 가장 크게 줄어듭니다
  kpis:
    - { value: "75.0", unit: "%", label: "A등급 출고 비중[^F-22]", highlight: true }   # 제목의 값 — 아래 차트 강조(A 75.0)와 같은 숫자라 함께 강조
    - { value: "15", unit: SKU, label: "A등급 품목[^F-21]" }
  panels:
    layout: L
    split: [3, 2]
    heights: [3, 2]              # 오른쪽 위(표) · 아래(목록) 높이 비율
    cells:
      - title: 등급별 출고 비중
        chart: { type: bar, unit: "%", categories: [A, B, C], series: [{ name: 비중, values: [75.0, 18.0, 7.0], fact: F-22 }], highlight: A }
      - title: 등급 기준
        table:
          columns: [{ label: 등급 }, { label: SKU }, { label: 비중 }]
          rows: [[A, "15", "75.0%"], [B, "40", "18.0%"], [C, "95", "7.0%"]]
          facts: [F-21]
      - title: 보관 원칙
        list: { items: [A등급은 출고장 옆에 둡니다, C등급은 상단 랙에 둡니다] }
```
(수치는 형식 예시용)

- 칸 안 숫자의 출처: 차트는 `series[].fact`, 표는 `table.facts` 또는 셀 `[^F-xx]`, 나머지는 글 안 `[^F-xx]`
- 같은 칸 배치(layout + 칸 구성 요소)가 3장 이어지면 린트 AT-24 — 배치나 구성 요소를 바꾼다
- 넘침은 빌드가 칸 단위로 알린다(DS-40 「칸 n(…)의 내용이 칸 아래로 …」) — 항목을 줄이거나 `heights` · `span`을 고친다. 글자 크기는 못 바꾼다
- YAML 흐름 표기 `{ … }` 안 값에 쉼표가 있으면 따옴표로 싼다(`desc: "수량과 라벨, 파손"`)

### gantt — 일정 막대

```yaml
- id: s75
  pattern: gantt
  section: 5.2 일정
  title: 8주 준비로 맞추는 6월 1일 정식 출시
  lead: 4월 5일에 시작해 개발, 시범 운영, 회원 이전을 차례로 마치고 6월 첫 주는 문의 대응에 집중합니다
  kpis: [{ value: "8", unit: 주, label: 준비 기간 }, { value: "6/1", label: 정식 출시, highlight: true }]
  gantt:
    start: "2027-04-05"          # 따옴표 — 날짜 글자
    end: "2027-06-06"            # 비우면 가장 늦은 날짜
    scale: week                  # week(기본, start부터 7일 눈금) | day
    highlight: 정식 출시         # 강조 행 이름 하나
    rows:
      - { label: 시범 운영, start: "2027-04-19", end: "2027-05-07", group: 준비 }
      - { label: 회원 정보 이전, start: "2027-05-17", end: "2027-05-28", group: 이전, note: 12일 }
      - { label: 정식 출시, at: "2027-06-01" }   # 이정표(마름모)
  footnotes: [F-30]
```

- 묶음(group)이 바뀌면 묶음 이름 줄이 생긴다(행 수 한도에는 안 셈). 이름은 한 줄

### agenda — 목차

```yaml
- id: s02
  pattern: agenda
  title: 목차
  agenda:
    chapters:
      - { number: "01", title: 제안사 소개, sections: [1.1 회사 소개, 1.2 서비스 범위] }
      - { number: "02", title: 현황 분석, sections: [2.1 배경, 2.2 물량 분석, 2.3 요약] }
    highlight: 1                 # 선택: 지금 챕터(옅은 강조 면)
```

- 절이 한 줄에 안 들어가면 절 글자가 caption으로 한 단계 작아진다(챕터 · 절 수 한도는 `deck patterns`)

### 그림

- 칸 그림 `image: { src: 03_spec/assets/site-1.jpg, fit: cover }` — cover는 칸을 채우고 넘치는 쪽을 가운데 기준으로 잘라 내고, contain은 다 보이게 놓는다. 어느 쪽이든 늘이지 않는다. 간판 · 지도 표기처럼 그림 속 글자가 가장자리에서 잘리면 `crop: top`(위를 남김)처럼 남길 쪽을 정한다(DS-35). 원본부터 글자가 잘렸으면 crop으로 못 푼다 — 글자를 뺀 가공본을 만든다
- 놓인 크기에서 해상도가 낮으면 빌드 주의 DS-50 — 더 큰 원본을 쓰거나 칸을 줄인다
- 표지 · 맺음 장 로고는 `deck.logo`(장마다 `logo`로 바꿀 수 있음, contain) · 팀 `photo`(정사각, cover)도 비율을 지킨다
- 로고가 바탕에 묻힌다는 빌드 주의(DS-37)가 나면 `deck logo ink 00_inbox/<로고>.png`로 잉크색 가공본을 만들어 `deck.logo`에, 어두운 장용은 `--color FFFFFF`로 만들어 `logo-dark`에 적는다(원본은 그대로)

### 출처 — `deck.citations`(브리프 citations 그대로)

어느 방식이든 숫자는 사실 ID로 잇는다(`[^F-xx]` · `fact` · `footnotes` — RS-01 · AT-16). 방식은 화면에 어떻게 보이는지만 바꾼다(DV-09).

**chapter(뒷장에 모아서)**
- 숫자 옆 위첨자는 「챕터-순번」(예: 2-3). 챕터는 `chapter` 칸, 비우면 `section` 앞 숫자(「2.2 물동량 분석」→ 2). 챕터 0(요약)은 본문 번호를 다시 쓴다. 번호 매긴 섹션이 하나도 없는 덱은 1 · 2 · 3
- 장 아래 출처 줄은 위첨자를 달 자리가 없는 숫자(단위 줄 없는 차트 · 표, footnotes)만 「출처 2-1」로 남는다
- 위첨자 자리: 문장 · 라벨 · 셀 안 `[^F-xx]`, 차트 · 표는 `unit`을 쓰면 「단위: … ²⁻¹」로
- 마지막 출처 표: `pattern: sources`, `files: hide`(받은 자료 파일 이름 숨김) 장 **하나만** 둔다 — 행이 많으면 엔진이 행 높이대로 장을 나눈다(s80 → s80 · s80b · s80c …). 손으로 나누려면 `range: [1, 12]` · `range: [13, 24]`(모든 번호를 빠짐없이 한 번씩, 빌드 DV-09)

**footer(장 아래에)** — 장마다 아래 한 줄 「출처: 1) … 2) …」. 출처 장은 선택(두면 처음 나온 순서 목록)

**none(표기 안 함)** — 위첨자 · 출처 줄 · 출처 장을 그리지 않는다. 출처 장을 두면 빌드 주의
