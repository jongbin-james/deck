# deck — 한국어 발표 자료를 만드는 Claude Code 플러그인

개요와 자료를 넣으면 목차와 시안을 차례로 확인받아 **차트를 그대로 고칠 수 있는 PPTX**와 **PDF**를 만듭니다.
브라우저 작업 화면 하나에서 입력부터 다운로드까지 끝납니다.

## 설치

Claude 앱의 Code 탭에서 로컬 세션을 열고 아래 글을 그대로 붙여 넣으세요. 끝나면 새 세션에서 `/deck:start`를 입력합니다.

> deck 플러그인을 설치해 줘. 먼저 `node --version`이 20 이상인지 보고, 없거나 낮으면 nodejs.org에서 LTS를 설치하라고 알려 주고 멈춰 줘. 괜찮으면 `claude plugin marketplace add jongbin-james/deck`과 `claude plugin install deck@jongbin-james-deck`을 차례로 실행해 줘. `claude` 명령을 찾을 수 없으면 `claude` 자리에 `"$CLAUDE_CODE_EXECPATH"`를 써 줘.

터미널의 Claude Code에서는 이렇게 합니다.

```
/plugin marketplace add jongbin-james/deck
/plugin install deck@jongbin-james-deck
```

준비물은 Node 20 이상입니다. PowerPoint for Mac이 있으면 PDF까지 만들고, 없으면 PPTX까지 만듭니다. 자세한 설명과 문제가 생겼을 때: [plugins/deck/README.md](plugins/deck/README.md)

## 만든 장

가상 빵집의 자료로 만든 덱입니다. 차트는 PowerPoint 기본 차트라 「데이터 편집」으로 값을 고칠 수 있습니다.

| | |
|---|---|
| ![요약 장 — 큰 숫자 카드 넷과 설명 카드](images/slide-summary.png) | ![막대 차트 장 — 강조색 막대 하나와 숫자 카드](images/slide-chart.png) |
| ![도식 장 — 여러 곳의 일을 한곳으로 모으는 흐름](images/slide-flow.png) | ![계획 장 — 숫자 카드와 비용 표](images/slide-plan.png) |

## 작업 화면

목차를 화면에서 바로 고치고 승인합니다.

![목차 확인 화면](images/screen-story.png)

시안은 장 그림을 눌러 그 자리에 의견을 남깁니다.

![시안 확인 화면](images/screen-draft.png)

## 바뀐 것

[plugins/deck/CHANGELOG.md](plugins/deck/CHANGELOG.md) · [Releases](https://github.com/jongbin-james/deck/releases)

MIT License
