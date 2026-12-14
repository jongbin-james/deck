---
title: ""
type: ""                 # ir | proposal | report | strategy | training | product — 비우면 개요에서 추론
purpose: ""              # 이 덱으로 이루려는 것 한 문장
audience: ""             # 누가 보나 — 직급·사전 지식·관심사. 비우면 개요에서 추론
decision: ""             # 다 보고 나서 청중이 내릴 결정이나 행동. 비우면 개요에서 추론
mode: ""                 # present(화면 띄워 발표) | read(보내서 읽힘). 착수의 「조밀 읽기형」은 read + density: dense
size: ""                 # 16x9 | 4x3 | a4(A4 가로)
density: ""              # 비우면 standard. dense = 조밀 읽기형(read에서만, DESIGN.md §4.2) — 장당 정보량이 많은 서면 자료
length: ""               # 본문 장 수 「내외」(대략값, 숫자) — 표지·목차·간지·출처 장 제외. 목차는 이 값 ±20% 안에서 내용에 맞춘다(SL-09)
research: ""             # none(받은 자료만) | augment(받은 자료 + 공개 자료로 보강) | full(전면 조사)
citations: ""            # chapter(뒷장에 모아서 — 번호 + 출처 표, 기본) | footer(장 아래에) | none(표기 안 함 — 화면에만 안 보이고 사실 연결은 그대로 검사)
effort: ""               # 작업 깊이 — high(높음, 기본) | medium(중간: 조사 · 구성 · 검토를 한 단계 가볍게) | low(낮음: 두 단계 가볍게, 빠른 초안)
flow: ""                 # 확인 — standard(목차와 시안, 기본) | quick(시안에서 한 번에 — 본문 15장 이하, 사용자가 고른 경우만)
look: ""                 # 모습 — base(기본: 연회색 바탕 + 흰 카드) | paper(백지형: 흰 바탕 + 가는 선) | block(색면형: 포인트 컬러 면). 비우면 base
deadline: ""             # YYYY-MM-DD, 없으면 비움
language: ko
brand:
  accent: ""             # 포인트 컬러 6자리 hex. 브랜드 색 → 없으면 Tailwind 팔레트(v3) 600 계열 → 비우면 무채색(잉크) 강조
  display_font: ""       # 제목 서체(DESIGN.md §3.4). 비우면 Pretendard
  logo: ""               # 00_inbox/ 안 로고 파일 경로(PNG · JPG) — 표지 · 맺음 장에 들어간다(deck.logo)
  template: ""           # 회사 양식(brand/template.yaml — bin/deck template이 만든다). 적으면 그 양식의 마스터 · 레이아웃 위에 만든다(deck.template)
confidential_terms: []   # 웹 검색에 넣으면 안 되는 말 — 미공개 회사·제품·고객 이름, 내부 수치. 리서치를 고르면 반드시 확인
---

# 브리프

<!-- 1단계 착수에서 채운다 — 작업 화면의 새 덱 입력(deck studio) 또는 선택 창. 칸 정의의 정본은 templates/intake.schema.json, 검사는 `deck done 1`. -->

## 개요
<!-- 사용자가 준 설명 그대로 + 왜 지금 이 덱이 필요한가 -->

## 청중이 이미 아는 것 · 모르는 것

## 꼭 들어갈 것

## 빼야 할 것 · 피할 표현

## 받은 자료 · 더 받으면 좋은 자료
<!-- 받은 자료는 00_inbox/ 파일 이름으로. 더 받으면 좋은 자료는 착수 때 한 번에 말하고, 기다리지 않는다(필요하면 deck wait) -->

## 결정 기록
| 날짜 | 결정 | 이유 |
|---|---|---|
