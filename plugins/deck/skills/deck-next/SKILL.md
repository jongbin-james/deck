---
name: deck-next
description: 진행 상태(progress.json)를 읽고 다음 사용자 확인 지점(목차 · 시안 · 최종본)까지 이어서 진행한 뒤 멈춘다
argument-hint: "[덱 폴더 또는 slug]"
disable-model-invocation: true
---

# 이어서 진행

> 배포판 경로 — 이 문서와 references에 나오는 이름은 아래로 읽는다
> - 엔진 명령 `deck …` = `node "${CLAUDE_PLUGIN_ROOT}/engine/src/cli.js" …` (Bash 작업 폴더 = 사용자 프로젝트, 덱은 그 아래 `decks/`)
> - `DESIGN.md` = 프로젝트 맨 위 `deck-design.md`가 있으면 그것, 없으면 `${CLAUDE_PLUGIN_ROOT}/DESIGN.md` · `templates/` = `${CLAUDE_PLUGIN_ROOT}/templates/`
> - 다른 스킬의 references = `${CLAUDE_PLUGIN_ROOT}/skills/<스킬>/references/`

- 입력: $ARGUMENTS
- 순서 — 상태 읽기 → 열린 단계부터 다음 사용자 확인 지점까지 → 확인받고 멈춤

1. 덱을 모르면 `deck progress --all`을 보여 주고 `AskUserQuestion`으로 고르게 함 → `deck use <덱>`. 「이전 방식」 덱은 읽기만 된다
2. 상태 읽기: `deck progress` — 현재 단계 · 남은 조건 · 대기 · 최근 기록. brief.md 「결정 기록」
3. 대기 중인 자료가 왔는지 먼저 묻지 않음 — 사용자가 주면 그때 `received` 후 해당 사실만 다시 정리
4. 열린 단계부터 `make-deck/references/stages.md`대로. 최근 기록에 중간 메모가 있으면 거기서부터
5. 「다시 확인 필요」 단계(reopen 뒤)는 산출물이 남아 있음 — 바뀐 앞 단계와 어긋나는 곳만 고침
6. 단계마다 `deck done N [--confirm]` → 통과하면 다음 단계로 **이어서**. 사용자 확인 지점(목차 · 시안 · 최종본)에 닿으면 `make-deck` 「확인 지점마다 보고」대로 보고하고 `AskUserQuestion`으로 묻고 멈춤

- 완료 조건을 못 채웠는데 완료 보고 금지 — 거부 사유를 처리하고 다시
