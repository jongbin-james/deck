// PowerPoint for Windows 세션(office 연동 win) — PowerShell COM으로 PDF · 줄 조회 · 재저장 사본.
// 아직 구현 전(계획 P7). 그동안 Windows의 auto는 none으로 떨어진다(available() = false).
// 구현할 것: session.ps1이 mac의 session.applescript와 같은 출력(META · S · L 줄)을 내면 parseSessionOutput을 그대로 쓴다.
export function available() {
  return false;
}

export async function powerpointSession() {
  return { ok: false, ms: 0, error: 'Windows PowerPoint 연동은 아직 준비 중입니다. DECK_OFFICE=none(또는 deck.config.yaml office: none)이면 PPTX만 만들고 PDF · 실제 줄 검사는 건너뜁니다.' };
}
