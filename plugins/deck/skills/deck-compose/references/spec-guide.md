# deck.yaml 작성법

패턴의 칸 · 문안 예산 · 예는 `deck patterns <이름>`이 보여 준다. 여기는 패턴 밖의 것 — 머리 · 공통 칸 · 크기 · 조밀 읽기형 · 칸 배치 · 그림 · 출처.

## 머리

브리프 값을 그대로 옮긴다. 다르면 린트가 알리고, 바꾸려면 브리프부터 고친다.

```yaml
deck:
  title: 2027 사업 계획            # 문서 속성 · 테마 이름
  type: report
  mode: read                       # present | read
  density: dense                   # 조밀 읽기형일 때만(read에서만)
  size: 16x9                       # 16x9 | 4x3 | a4
  look: paper                      # base | paper | block — 브리프 look. 비었으면 기본
  accent: "2563EB"                 # 비었으면 이 칸을 빼서 잉크. 옅은 면(accentSoft)은 브랜드가 정한 색이 있을 때만 적는다
  template: brand/template.yaml    # brand.template이 있을 때만 — 회사 양식 위에 만든다
  fonts: { display: Pretendard }   # 브리프 brand.display_font가 있을 때만
  citations: chapter               # chapter | footer | none
  logo: 00_inbox/logo.png          # brand.logo — 표지 · 맺음 장에 엔진이 놓는다
  logo-dark: 00_inbox/logo-white.png   # 선택: 어두운 맺음 · 간지 장용
  company: 예시 주식회사
slides:
  - …
```

`titles: sentence`는 새 제목 체계 전에 만든 덱에만 있다. 새 덱은 비운다.

## 모든 장 공통

| 칸 | 쓰는 법 |
|---|---|
| id · title · lead | storyline의 장 ID · 제목 · 부제 그대로. 줄바꿈은 엔진이 정한다 |
| section | 제목 위 글자 라벨. 섹션이 바뀌는 장부터 같은 이름을 이어 쓴다 |
| kpis | 본문 위 숫자 띠 `[{ value, unit, label, desc?, highlight?, quiet? }]` — `aside`와 함께 못 쓴다 |
| points | 주인공 아래 요점 상자 2–4개 `[{ label, desc, icon? }]` |
| takeaway | 본문 맨 아래 띠 한 문장 |
| footnotes | 글 · 도식에서 쓴 사실 ID 목록 |
| notes | 발표자 노트 — 화면에 안 나온다 |

- **출처** — 문장 안은 어구 끝에 `…수작업에 기댑니다[^F-03]`. 숫자 · 단위 · 조사에 붙이지 않는다(DS-35). 차트는 `series[].fact`, 표는 `table.facts`
- **강조** — `highlight`는 제목이 짚는 하나에만(DS-01). 맥락 숫자는 `quiet: true`. 차트는 비워도 기본 자리(마지막 막대 · 첫 계열)가 강조되니 주인공이 따로 있으면 `highlight: none`
- **글 속 강조** — `**3,200억 원**`은 굵고 짙게. 제목 안은 핵심 구절 하나만 강조색이 된다
- **숫자** — `value: "1,280"` `unit: 건`처럼 짧게 나눈다. 표의 숫자 칸은 쉼표까지 문자열로
- **아이콘** — `icon`에 Lucide 이름(kebab). 쓰면 그 묶음 모두에, 항목마다 다르게(DV-13)
- **쉼표가 든 글은 큰따옴표** — `{ … }` · `[ … ]` 안에서 `desc: 6월에는 4,100만 원`은 「6월에는 4」에서 잘린다. `desc: "6월에는 4,100만 원"`

## 슬라이드 크기

글자 크기 · 색은 크기와 상관없이 같다.

- **4x3** — 폭이 16:9의 4분의 3이다. 나란한 칸 · 카드는 하나 적게, 라벨은 짧게
- **a4** — 세로가 길어 아래가 비기 쉽다. 주인공을 키우거나 근거를 더한다

## 조밀 읽기형 · 칸 배치

조밀 읽기형에서 늘어나는 한도는 `deck patterns` 끝줄 「개수 한도」에 「4(조밀 6)」꼴로 나온다. 정보가 많아도 장마다 주인공은 하나다 — 숫자 띠 강조 하나, 칸 `highlight` 하나, 차트 강조 가운데 한 곳이 제목의 숫자를 받친다.

`panels`는 본문을 칸 2–6개(2행 이하)로 나눈다. 칸 = 제목(선택) + 구성 요소 **하나**.

| 칸 | 쓰는 법 |
|---|---|
| layout | `"3"` 한 줄 3칸 · `"2+3"` 위 2 아래 3 · `L` 첫 칸이 왼쪽 두 줄 높이 · `R` 마지막 칸이 오른쪽 두 줄 높이. 기본: 2→`"2"` 3→`"3"` 4→`"2+2"` 5→`"5"` 6→`"3+3"` |
| heights · split | `[위, 아래]` 줄 높이 비율 · L과 R의 `[왼, 오]` 폭 비율 |
| cells[].span | 같은 줄 안 폭 비율(기본 1) |
| cells[].title · icon · caption | 제목 1–2줄 · 아이콘(쓰면 모든 칸에) · 내용 바로 아래 설명 한두 줄 |
| cells[].highlight | `true` — 강조 칸 하나 |

| 구성 요소 | 칸 |
|---|---|
| table · chart · hierarchy · cycle · gantt | 같은 이름 패턴과 같은 칸. 좁은 칸일수록 표 열을 줄인다 |
| list | `items: [글 \| {label, desc} \| {date, text}]` · `role: caption`(좁은 기둥) |
| text | 문단 1–3개 |
| cards | 작은 카드 1–4 `items[{value, unit, label, desc, icon, quiet}]` · `highlight`(번호) · `columns`(1이면 세로) |
| kpi | 큰 숫자 하나 `{ value, unit, label, desc, highlight, quiet }` |
| flow | `steps[{label, desc, icon}]` 2–9 · `highlight` · `direction: row\|column` |
| image | `{ src, fit: cover\|contain, crop: top\|bottom\|left\|right, marks }` |
| logos | `items[{src} \| {name}]` · `columns` |

- 칸이 넘치면(DS-40) 항목을 줄이거나 `heights` · `span`을 고친다
- 칸 아래가 비면(DS-41) 행 · 항목을 더하거나 배치를 바꾼다 — 3~4행 표와 차트를 좌우로 두면 표 아래가 늘 빈다. 위아래 `"1+1"`로

## 그림

- `src`는 덱 폴더 기준 경로. `cover`(기본)는 칸을 채우고 넘치는 쪽을 자르며 `crop`으로 남길 쪽을 정한다. `contain`은 다 보이게 놓는다
- 팀 사진 `photo`는 정사각으로 자른다
- 로고가 바탕에 묻힌다는 주의(DS-37)가 나면 `deck logo ink 00_inbox/<로고>.png`로 잉크색 가공본을 만들어 `deck.logo`에, 어두운 장용은 `--color FFFFFF`로 만들어 `logo-dark`에 적는다

## 출처 — `deck.citations`

어느 방식이든 숫자는 사실 ID로 잇는다. 방식은 화면에 보이는 모양만 바꾼다(DV-09).

- **chapter** — 숫자 옆에 「2-3」(챕터-순번), 맨 뒤 `sources` 장 하나(`files: hide`)에 표로 모은다. 챕터는 `section` 앞 숫자(「2.2 물량 분석」→ 2)에서 오고 `chapter` 칸으로 바꿀 수 있다(요약 장은 `chapter: 0`). 차트 · 표는 `unit`을 쓰면 「단위: …」 줄에 번호가 붙는다
- **footer** — 장마다 아래 한 줄 「출처: 1) …」. 출처 장은 선택
- **none** — 위첨자 · 출처 줄 · 출처 장을 그리지 않는다. 출처 장을 두지 않는다
