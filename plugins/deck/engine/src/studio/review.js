// 화면의 답 → Claude에게 전할 말. 의견은 덱 폴더(05_qa/review/*.json)에 먼저 적고, 여기서는 무엇을 이어서 할지만 전한다.
// answers는 선택 창 답과 같은 모양({ 질문: 답 }), context는 함께 붙는 안내.
import fs from 'node:fs';
import path from 'node:path';
import { reviewItems } from '../progress.js';

const cut = (s, n) => (s.length > n ? `${s.slice(0, n)} …(나머지는 파일에)` : s);

/** 05_qa/review/<종류>-<번호>.json — 번호는 이어서, 있는 파일은 덮어쓰지 않는다 */
export function writeReview(dir, review) {
  const base = path.join(dir, '05_qa', 'review');
  fs.mkdirSync(base, { recursive: true });
  for (let i = 1; ; i++) {
    const f = path.join(base, `${review.kind}-${i}.json`);
    try {
      fs.writeFileSync(f, JSON.stringify({ ...review, at: new Date().toISOString() }, null, 1) + '\n', { flag: 'wx' });
      return { file: f, rel: path.relative(dir, f).split(path.sep).join('/') };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
}

const editsText = (b) => [b.edits.length && `글 ${b.edits.length}장`, b.order && '순서', b.removed.length && `뺀 장 ${b.removed.length}개`].filter(Boolean).join(', ');
const commentLines = (dir, review) =>
  cut(reviewItems(dir, review).map((i, k) => `${k + 1}. ${i.no != null ? `${i.no}장` : ''}${i.slide ? ` ${i.slide}` : ''}${i.no == null && !i.slide ? '덱 전체' : ''}${i.target ? ` [누른 곳: ${i.target.id}${i.target.text ? ` 「${i.target.text}」` : ''}]` : ''} — ${i.text}`).join('\n'), 6000);
const importHint = (rel, n) => `먼저 deck feedback import ${rel} --types <의견 ${n}개의 종류를 차례대로: copy|design|logic|fact, 쉼표로> 로 한 번에 기록하고(따로 feedback add 하지 않음) deck-feedback 스킬 차례로 반영합니다.`;

export function storyAnswer(dir, review, rel, counts) {
  const edited = review.edits.length || review.order || review.removed.length;
  const n = review.comments.length + (review.overall ? 1 : 0);
  const apply = edited ? `사용자가 화면에서 목차를 직접 고쳤습니다(${editsText(review)}). 먼저 deck story apply ${rel} 로 그대로 옮깁니다. 사용자가 고친 제목 · 부제(「- 고정:」 줄)는 뒤 단계에서도 바꾸지 않습니다 — 검사에 걸리면 고치지 말고 질문으로 알립니다.` : '';
  if (review.action === 'comments') {
    return {
      answer: `의견 ${n}개를 남겼습니다${edited ? '(직접 고친 곳도 있음)' : ''}`,
      context: [apply, `목차 의견 ${n}개(${rel}):\n${commentLines(dir, review)}`, importHint(rel, n), '반영한 뒤 「목차 확인」을 다시 묻습니다.'].filter(Boolean).join('\n\n'),
    };
  }
  return {
    answer: edited ? '고친 대로 시안을 만들어 주세요' : '이대로 시안을 만들어 주세요',
    context: [apply, `목차를 승인했습니다(본문 ${counts.body}장, 요청 약 ${counts.requested}장). 같은 목차를 다시 묻지 말고 deck done 3 --confirm "…" 으로 승인을 남긴 뒤 시안으로 이어 갑니다.`].filter(Boolean).join('\n\n'),
  };
}

export function draftAnswer(dir, review, rel) {
  const n = review.comments.length + (review.overall ? 1 : 0);
  const k = review.edits?.length || 0;
  const apply = k ? `사용자가 시안 화면에서 제목 · 부제를 직접 고쳤습니다(${k}장). 먼저 deck draft apply ${rel} 로 목차와 deck.yaml에 그대로 옮깁니다(손으로 옮기지 않음). 그 문구는 사용자 것이라 바꾸지 않습니다.` : '';
  if (k && review.action !== 'comments') {
    return {
      answer: `제목 · 부제 ${k}장을 고쳤습니다. 고친 대로 마무리해 주세요`,
      context: [apply, '옮긴 뒤 deck render로 다시 그립니다. 넘치거나 겹치는 장이 없으면 deck snapshot으로 새 판을 고정하고, 같은 시안을 다시 묻지 말고 승인을 남긴 뒤(deck done 4 --confirm "사용자가 제목을 고쳐 승인", 이미 5단계면 deck reopen 4 뒤에) deck finalize까지 이어서 한 다음 「최종본 확인」을 묻습니다.', '넘치는 장이 있으면 문구를 고치지 말고 줄인 안을 AskUserQuestion으로 보여 줍니다.'].join('\n\n'),
    };
  }
  if (review.action === 'comments') return { answer: `의견 ${n}개를 남겼습니다${k ? '(직접 고친 제목도 있음)' : ''}`, context: [...(apply ? [apply] : []), `${review.version} 시안 의견 ${n}개(${rel}):\n${commentLines(dir, review)}`, importHint(rel, n), '모두 반영해 새 판을 고정한 뒤 「시안 확인」을 다시 묻습니다.'].join('\n\n') };
  return { answer: '승인합니다. 마무리해 주세요', context: `${review.version} 시안을 승인했습니다. 승인을 남기고(deck done 4 --confirm "…", 이미 5단계면 생략) deck finalize까지 이어서 한 뒤 「최종본 확인」을 묻습니다.` };
}

export function finalAnswer(dir, review, rel) {
  return { answer: '고칠 곳이 있습니다', context: [`덱 decks/${path.basename(dir)}(현재 덱으로 지정됨)의 완성본(${review.version})에 남긴 의견(${rel}):\n${commentLines(dir, review)}`, importHint(rel, 1), '지금 파일은 그대로 두고 새 판을 만들어 「시안 확인」을 묻습니다.'].join('\n\n') };
}

/** 크게 보기 핀 하나 → Claude에게 바로 전할 말. 확인 질문을 기다리지 않고 지금 반영한다 */
export function pinMessage(dir, review, rel) {
  const [i] = reviewItems(dir, review);
  const where = `${i.no}장${i.slide ? ` ${i.slide}` : ''}${i.target ? ` · 누른 곳 ${i.target.id}${i.target.text ? ` 「${i.target.text}」` : ''}` : ''}`;
  return [
    `덱 decks/${path.basename(dir)}의 ${review.version === 'work' ? '작업본' : review.version} 그림을 크게 보고 한 자리에 핀으로 단 의견입니다(${rel}, ${where}): 「${cut(i.text, 1500)}」`,
    `바로 반영합니다 — deck feedback import ${rel} --types <copy|design|logic|fact 중 하나> 로 기록하고 deck-feedback 차례로 고친 뒤 작업본을 다시 그리고(deck render) 원장을 닫습니다. 닫을 때 쓴 말(--note)이 사용자 화면의 핀에 답으로 보이니 쉬운 말로 씁니다. 반영하지 않을 것이면 reject로 이유를 남깁니다.`,
  ].join('\n');
}
