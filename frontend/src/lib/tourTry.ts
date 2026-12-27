import type { TourStep } from './tours';

// "Bấm thử" trong hướng dẫn: đang giới thiệu ô nào thì bấm được luôn ô đó, web mở thật cho xem, rồi quay về trang cũ hướng dẫn tiếp.
// Khóa = ô được chỉ (target đầu tiên của bước). {} = bấm chính ô đó; in: phần tử bên trong ô; click: phần tử ở bất kỳ đâu; go: mở thẳng trang;
// toggle: nút bật/tắt (quay lại thì bấm lần nữa). Bước không có ở đây = không cho bấm thử.
// KHÔNG thêm: nút lưu/gửi/xóa, nút gọi AI chấm (tốn tiền), nút nộp bài (bài tính giờ sẽ bắt đầu đếm), nút tải file.
type TryAct = { in?: string; click?: string; go?: string; toggle?: boolean };

const LINK = { in: 'a[href]' };
const OTHER_TAB = { in: 'button:not(.active):not([aria-selected="true"]):not([aria-pressed="true"])' };
const BY_TOUR: Record<string, TryAct> = {
  // Giáo viên
  'pg-th-today': LINK, 'pg-th-upcoming': LINK, 'pg-th-classes': LINK, 'pg-th-courses': { in: 'a[href^="/teacher/courses/"]' },
  'th-classes': { in: '.hw-side-item:not(.active)' }, 'th-create': {}, 'th-chapter-add': {}, 'th-open-class': {},
  'course-create': {}, 'course-card': LINK, 'class-create': {},
  'class-tabs': OTHER_TAB, 'cs-add': {}, 'cs-excel': {}, 'cs-password': { toggle: true }, 'cs-parent': {},
  'cc-chapter': {}, 'cc-lesson': {}, 'cc-homework': {}, 'cc-group': { toggle: true }, 'cc-plus-lesson': {}, 'cc-plus-homework': {}, 'class-tab:ranking': {},
  'hd-tab:all': {}, 'hd-tab:submitted': {}, 'hd-tab:missing': {}, 'hd-tab:flagged': {}, 'hd-tab:review': {}, 'hd-tab:stats': {}, 'hd-tab:supplement': {},
  'hd-proxy': {}, 'hd-classpdf': {}, 'ts-add': {},
  'pg-qd-tabs': OTHER_TAB, 'pg-qd-add': {}, 'pg-qd-tab-feedback': {}, 'pg-qd-tab-stats': {}, 'pg-qd-all-pdf': {},
  // Học sinh, phụ huynh
  'stu-courses': LINK, 'ph-attention': LINK, 'ph-scores': { in: 'button', toggle: true }, 'ph-news': { in: '.list a[href]' }, 'ph-hw-comments': { in: '.list a[href]' },
  'stu-results': { in: '.list a[href]' }, 'stu-classes': { in: '.list a[href], .card a[href], a.card' },
  'sl-class': {}, 'pg-sc-enter': {}, 'sc-tabs': OTHER_TAB, 'sc-tab:ranking': {}, 'sc-group': { toggle: true },
  'ph-upcoming': LINK, 'ph-classes': LINK, 'pn-day': LINK, 'pc-filter': { in: 'button:nth-child(3)' }, 'pc-hw': { in: 'button', toggle: true },
  // Quản trị
  search: {}, 'ad-dash-newreg': {}, 'ad-dash-stats': LINK, 'ad-dash-shortcuts': LINK, 'ad-reg-tabs': OTHER_TAB, 'ad-reg-slot-add': {},
  'ad-course-create': {}, 'ad-course-classes': {}, 'ad-course-edit': {}, 'ad-class-add': {}, 'ad-class-first': LINK,
  'ad-exam-structure': { in: 'button', toggle: true }, 'exam-create': {}, 'ad-news-new': {}, 'ad-news-first': LINK,
  'ad-ads-place': OTHER_TAB, 'ad-ads-add': {}, 'ad-user-create': {}, 'ad-user-showpw': { toggle: true },
  // Trang chủ, tài khoản
  'exam-grading': { go: '/cham-thu/cham-nhanh' }, 'pub-login': {}, 'login-register': {}, 'pub-account': { go: '/tai-khoan' }, account: { go: '/tai-khoan' },
  'acc-enter': {}, 'acc-upgrade': { in: 'button' }, 'acc-pw-now': { in: 'button', toggle: true }, 'pg-nd-related': LINK,
};
const BY_SELECTOR: Record<string, TryAct> = {
  '[data-tour="cc-lesson-list"] > :first-child .btn-secondary': {}, '[data-tour="cc-homework-list"] > :first-child .btn-secondary': {},
  '[data-tour="cc-homework-list"] > :first-child [aria-label="Sửa bài tập"]': {}, '[data-tour="sc-lesson-list"] > :first-child button': {},
  '[data-tour="sc-homework-list"] > :first-child [data-tour="sc-actions"]': { in: '.btn-ghost' },
  '[data-tour="class-card"] a': {}, '[data-tour="ts-row"] button': {}, '.hd-files button': {}, '.hd-c6 .btn-secondary': {},
  '.hw-row': {}, '.quick-batches-section': { in: '.quick-batch-row' }, '.quick-search-bar': OTHER_TAB, '.quick-tabs': OTHER_TAB, '.quick-table .hd-files button': {},
  '.pub-account': { go: '/tai-khoan' }, '.exam-menu-bar': { go: '/de-thi' }, '#tin-tuc': LINK, '.exam-list > :first-child': LINK,
  '#khoa-hoc': { click: '#khoa-hoc a[href^="/courses/"]' }, '#khoa-hoc h2': { click: '#khoa-hoc a[href^="/courses/"]' },
  '.news-featured': LINK, '.news-side': LINK, '.news-card': LINK,
};

export type Try = { go?: string; el?: HTMLElement; toggle?: boolean };
const shown = (e: Element) => e.getClientRects().length > 0;

// Bước này bấm thử được không; el = ô đang được làm sáng trên trang
export function tryFor(step: TourStep | undefined, el: HTMLElement | null, pathname: string): Try | null {
  if (!step?.target || step.form || !el || document.querySelector('.gf-savebar')) return null; // đang có chữ chưa lưu → không rời trang
  const key = [step.target].flat()[0];
  const id = key.match(/^\[data-tour="([^"]+)"\]$/)?.[1];
  const act = id?.startsWith('nav:') ? { go: id.slice(4) } : id ? BY_TOUR[id] : BY_SELECTOR[key];
  if (!act) return null;
  if (act.go) return act.go === pathname ? null : { go: act.go };
  const sel = act.in || act.click;
  const found = sel ? [...(act.in ? el : document).querySelectorAll<HTMLElement>(sel)].find(shown) || (act.in && !act.toggle && el.matches('a[href]') ? el : null) : el;
  if (!found || found.matches('select, :disabled, [target="_blank"], [href^="tel:"], .active, [aria-selected="true"], [aria-pressed="true"]')) return null;
  return { el: found, toggle: act.toggle };
}
