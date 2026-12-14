// 연동 없음(office none) — PowerPoint 없이 PPTX만 만든다. PDF · 실제 줄바꿈 · 재저장 검사는 건너뛰고,
// 넘침 판정은 엔진의 fontkit 줄 예측(measure.js)만 쓴다. check는 해당 항목을 SKIP으로 적고 판정을 막지 않는다.
/** 사무 프로그램에 딸린 서체 폴더 — 여기서는 없다(Windows는 시스템 서체 폴더에 설치된다) */
export const fontDirs = () => [];

export function available() {
  return true;
}

export async function powerpointSession() {
  return { ok: true, ms: 0, skipped: true, layout: { openBefore: null, slideCount: null, shapes: [] } };
}
