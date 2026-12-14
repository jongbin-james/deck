// 세션 출력 형식 — mac(session.applescript) · win(session.ps1)이 같은 줄을 낸다.
//   META<탭>열려 있던 문서 수<탭>장 수
//   S<탭>장<탭>개체 이름<탭>줄 수<탭>글 높이<탭>글 폭<탭>글 위<탭>글 왼쪽      — 글 상자마다, 아래에 L 줄들
//   C<탭>장<탭>표 이름<탭>행<탭>열<탭>줄 수<탭>글 높이                      — 표 칸마다(행 · 열은 1부터), 아래에 L 줄들
//   L<탭>그 줄의 글
// 단위는 pt. 소수점이 쉼표인 지역 설정도 받는다.
const num = (s) => Number(String(s).replace(',', '.'));

/** 세션 출력 → { openBefore, slideCount, shapes: [{ slide, name, lines, height, width, top, left }] } */
export function parseSessionOutput(text) {
  const result = { openBefore: null, slideCount: null, shapes: [], cells: [] };
  let cur = null;
  for (const raw of text.split(/\n/)) {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith('META\t')) {
      const [, before, slides] = line.split('\t');
      result.openBefore = num(before);
      result.slideCount = num(slides);
    } else if (line.startsWith('S\t')) {
      const [, slide, name, n, h, w, top, left] = line.split('\t');
      cur = { slide: num(slide), name, lineCount: num(n), height: num(h), width: num(w), top: num(top), left: num(left), lines: [] };
      result.shapes.push(cur);
    } else if (line.startsWith('C\t')) {
      // 표 칸 — row · col은 1부터(머리 행 = 1)
      const [, slide, name, row, col, n, h] = line.split('\t');
      cur = { slide: num(slide), name, row: num(row), col: num(col), lineCount: num(n), height: num(h), lines: [] };
      result.cells.push(cur);
    } else if (line.startsWith('L\t') && cur) {
      cur.lines.push(line.slice(2));
    } else if (cur && cur.lines.length && line !== '') {
      // 줄 내용 안의 \r이 줄바꿈으로 갈라진 경우 — 앞 줄에 붙인다
      cur.lines[cur.lines.length - 1] += '\n' + line;
    }
  }
  return result;
}
