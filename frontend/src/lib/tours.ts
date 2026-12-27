import { ADMIN_PAGES } from './toursAdmin';

// Nội dung hướng dẫn dùng web (xem components/guide/TourOverlay.tsx) — mỗi bước làm sáng một ô/nút.
// target: CSS selector; mảng = thử lần lượt, lấy phần tử đang HIỂN THỊ đầu tiên. Không có target = hộp giữa màn hình.
// to: trang phải mở trước khi hiện bước (không có = giữ trang hiện tại). ":class", ":course", ":hw" = lớp / khóa / bài đầu tiên của tài khoản.
// press: nút tab phải bấm trước (đang mở sẵn thì thôi).
// form: nút mở hộp thoại; các bước liền nhau cùng `form` thì hộp thoại mở sẵn, sang bước khác thì tự đóng (không lưu gì).
export type TourStep = { target?: string | string[]; to?: string; title: string; text: string; press?: string; form?: string };
export type Tour = { id: string; label: string; steps: TourStep[]; remember?: boolean }; // remember: hướng dẫn chính của vai trò → đóng lại thì ghi nhớ
export type TourIds = { course?: number | string; class?: number | string; hw?: number | string; con?: number | string };

// Vai trò tự mở hướng dẫn ở lần vào đầu tiên
export const AUTO_ROLES = ['teacher', 'student', 'parent'];

const T = (x: string) => `[data-tour="${x}"]`;

const DOCK: TourStep = {
  target: T('guide-dock'),
  title: 'Cần xem lại hoặc cần hỗ trợ?',
  text: 'Bấm Hướng dẫn để chọn phần muốn xem kỹ hơn, hoặc bấm số điện thoại để gọi trung tâm.',
};

// Chấm nhanh (trang giáo viên và trang chấm thử dùng chung khung tải lên)
const QUICK: TourStep[] = [
  { target: T('quick-answer'), title: 'Tải đáp án', text: 'Chọn file PDF, Word, PowerPoint hoặc ảnh chụp đáp án. Đề bài có thì thêm, không có vẫn chấm được.' },
  { target: T('quick-pages'), title: 'Tải bài làm của cả lớp', text: 'Chọn nhiều ảnh hoặc 1 file PDF chung cả lớp. AI đọc tên trên bài và tự chia theo từng học sinh.' },
  { target: T('quick-command'), title: 'Câu lệnh cho AI', text: 'Dặn AI cách trừ điểm, cách sửa bút đỏ hay giọng văn nhận xét. Dùng cho bài này hoặc cho mọi bài về sau.' },
  { target: T('quick-submit'), title: 'Bắt đầu chấm', text: 'Chấm xong sẽ có điểm từng em, bài đã sửa bút đỏ, lời nhận xét và bảng thống kê để thầy cô xem lại, sửa và tải về.' },
];

const TEACHER: TourStep[] = [
  { to: '/teacher', title: 'Chào mừng thầy cô!', text: 'Đi một vòng ngắn để biết mỗi nút dùng làm gì. Thầy cô có thể bỏ qua và mở lại bất cứ lúc nào.' },
  { to: '/teacher', target: T('nav:/teacher/homework'), title: 'Chấm bài', text: 'Nơi thầy cô dùng nhiều nhất: giao bài, xem bài nộp và để AI chấm.' },
  { to: '/teacher/homework', target: '.quick-tabs', title: 'Hai cách chấm', text: 'Theo lớp: bài đã giao cho lớp trên web. Chấm nhanh: chỉ cần đáp án và bài làm, không phải tạo lớp.' },
  ...QUICK.map((s) => ({ ...s, to: '/teacher/homework/cham-nhanh' })),
  { to: '/teacher/courses', target: T('course-create'), title: 'Khóa học và lớp', text: 'Tạo khóa học, rồi thêm lớp, học sinh, bài giảng và bài tập. Mục Hướng dẫn có phần chỉ từng bước.' },
  { to: '/teacher/courses', target: [T('nav:/teacher/students'), T('more')], title: 'Học sinh', text: 'Xem danh sách học sinh các lớp đang dạy và tài khoản của từng em.' },
  { to: '/teacher/exams', target: T('exam-create'), title: 'Đăng đề', text: 'Đăng đề bằng PDF, Word hoặc PowerPoint để học sinh và khách xem, tải về.' },
  DOCK,
];

const STUDENT: TourStep[] = [
  { to: '/student', title: 'Chào mừng em!', text: 'Đi một vòng ngắn để biết cách làm bài và xem điểm trên web nhé.' },
  { target: T('stu-todo'), title: 'Việc cần làm', text: 'Bài chưa nộp nằm ở đây, bài gần hết hạn đứng trên cùng. Bấm vào bài để làm và nộp.' },
  { target: T('stu-results'), title: 'Kết quả mới', text: 'Bài vừa chấm xong hiện ở đây. Bấm vào để xem điểm, lỗi sai và lời nhận xét.' },
  { target: T('stu-classes'), title: 'Lớp của em', text: 'Bấm Vào học để xem bài giảng, bài tập và xếp hạng trong lớp.' },
  { target: [T('account'), T('more')], title: 'Tài khoản', text: 'Đổi mật khẩu hoặc liên kết Google để lần sau đăng nhập nhanh hơn.' },
  DOCK,
];

const PARENT: TourStep[] = [
  { to: '/parent', title: 'Chào mừng anh/chị!', text: 'Đi một vòng ngắn để biết xem kết quả học tập của con ở đâu.' },
  { target: '.ph-hero', title: 'Kết quả tháng này', text: 'Điểm trung bình, thứ hạng trong lớp và số bài con đã nộp.' },
  { target: T('ph-comments'), title: 'Nhận xét về con', text: 'Lời nhận xét của thầy cô và phần tổng hợp từ các bài con đã làm.' },
  { target: T('ph-upcoming'), title: 'Bài sắp đến hạn', text: 'Các bài con chưa nộp và thời gian còn lại, để anh/chị tiện nhắc con.' },
  { target: T('ph-classes'), title: 'Lớp học của con', text: 'Bấm vào lớp để xem từng bài, điểm và nhận xét chi tiết.' },
  { target: T('nav:/parent/thong-bao'), title: 'Thông báo', text: 'Con nộp bài hay có điểm mới đều được ghi lại ở đây.' },
  DOCK,
];

const ADMIN: TourStep[] = [
  { to: '/admin', target: T('nav:/admin/registrations'), title: 'Đăng ký & Thanh toán', text: 'Đơn đăng ký học, ca thi thử, đơn mua và gói VIP.' },
  { target: T('nav:/admin/courses'), title: 'Khóa học', text: 'Tạo khóa học, lớp học và phân công giáo viên.' },
  { target: T('nav:/admin/exams'), title: 'Trang web', text: 'Đề thi, tin tức, ảnh quảng cáo và thông tin liên hệ. Số điện thoại hỗ trợ sửa ở mục Thông tin trang.' },
  { target: [T('nav:/admin/users'), T('more')], title: 'Tài khoản', text: 'Tạo, sửa, khóa tài khoản giáo viên, học sinh và phụ huynh.' },
  { target: T('search'), title: 'Tìm nhanh', text: 'Gõ tên trang hoặc tên người để mở ngay.' },
  { target: T('guide-help'), title: 'Hướng dẫn từng phần', text: 'Mỗi trang quản trị có hướng dẫn riêng. Bấm nút này rồi chọn phần muốn xem.' },
];

// ── Giáo viên: từng phần ──
const COURSE_NEW: TourStep[] = [
  { to: '/teacher/courses', target: T('course-create'), title: 'Bước 1: Tạo khóa học', text: 'Mỗi khóa học chứa nhiều lớp. Bấm nút này để mở ô điền, xem các ô ở bước sau.' },
  { form: T('course-create'), target: T('cf-title'), title: 'Tên khóa học', text: 'Bắt buộc. Ví dụ: Toán lớp 7.' },
  { form: T('course-create'), target: T('cf-desc'), title: 'Mô tả', text: 'Vài dòng giới thiệu khóa. Để trống cũng được.' },
  { form: T('course-create'), target: T('cf-image'), title: 'Ảnh đại diện', text: 'Bấm vào khung để chọn ảnh. Để trống thì web dùng hình mặc định.' },
  { form: T('course-create'), target: '.modal-footer .btn-primary', title: 'Bấm Tạo', text: 'Khóa học mới hiện ngay trong danh sách.' },
  { target: T('course-card'), title: 'Bước 2: Mở khóa học', text: 'Bấm vào thẻ khóa để xem các lớp bên trong. Bút chì để sửa, thùng rác để xóa.' },
];
const CLASS_NEW: TourStep[] = [
  { to: '/teacher/courses/:course', target: T('class-create'), title: 'Bước 3: Thêm lớp', text: 'Trong khóa học, bấm Thêm lớp và đặt tên lớp.' },
  { form: T('class-create'), target: T('lf-title'), title: 'Tên lớp học', text: 'Bắt buộc. Ví dụ: Lớp Toán 7A. Điền xong bấm Tạo lớp.' },
  { target: T('class-card'), title: 'Bước 4: Vào lớp', text: 'Bấm Quản lý để thêm học sinh, bài giảng và bài tập cho lớp này.' },
];
const CLASS: TourStep[] = [
  { to: '/teacher/classes/:class', target: T('class-tabs'), title: 'Ba mục của lớp', text: 'Học sinh, Nội dung (chương, bài giảng, bài tập) và Xếp hạng theo tháng.' },
  { press: T('class-tab:students'), target: T('cs-add'), title: 'Thêm học sinh', text: 'Tạo tài khoản mới cho từng em, hoặc chọn em đã có tài khoản.' },
  { press: T('class-tab:students'), target: T('cs-excel'), title: 'Nhập Excel', text: 'Tạo tài khoản cho cả lớp một lượt từ file Excel.' },
  { press: T('class-tab:students'), target: T('cs-password'), title: 'Xem mật khẩu', text: 'Hiện mật khẩu của các em để gửi cho học sinh đăng nhập.' },
  { press: T('class-tab:students'), target: T('cs-parent'), title: 'Tài khoản phụ huynh', text: 'Lấy tài khoản để gửi phụ huynh, và viết nhận xét chung về học sinh.' },
  { press: T('class-tab:content'), target: T('cc-chapter'), title: 'Thêm chương', text: 'Tạo chương trước để bài giảng và bài tập được xếp gọn theo từng phần.' },
  { press: T('class-tab:content'), target: T('cc-lesson'), title: 'Thêm bài giảng', text: 'Đăng video, tài liệu và đáp án bài tập trên lớp cho học sinh xem.' },
  { press: T('class-tab:content'), target: T('cc-homework'), title: 'Thêm bài tập', text: 'Giao bài về nhà cho cả lớp. Mục hướng dẫn Tạo bài tập chỉ rõ từng ô.' },
  { press: T('class-tab:content'), target: T('cc-group'), title: 'Một chương', text: 'Bấm vào chương để mở danh sách bài giảng và bài tập, rồi xem, sửa hoặc xóa từng bài.' },
  { target: T('class-tab:ranking'), title: 'Xếp hạng', text: 'Bảng xếp hạng cả lớp theo điểm trung bình từng tháng.' },
];
const HW_FORM: TourStep[] = [
  { target: T('hwf-title'), title: 'Tiêu đề', text: 'Tên bài tập học sinh sẽ thấy. Đây là ô bắt buộc.' },
  { target: T('hwf-chapter'), title: 'Chương và thứ tự', text: 'Chọn chương để bài nằm đúng chỗ. Thứ tự là vị trí của bài trong chương.' },
  { target: T('hwf-kind'), title: 'Kiểu bài', text: 'THPT: trắc nghiệm, đúng sai, trả lời ngắn, tự luận. HSA: mỗi câu 1 điểm, đặt được giờ làm bài.' },
  { target: T('hwf-parts'), title: 'Các phần của bài', text: 'Tích phần cần làm, nhập số câu và đáp án. Tích Tự luận sẽ có thêm ô Câu lệnh cho AI khi chấm.' },
  { target: T('hwf-score'), title: 'Thang điểm', text: 'Điểm các câu được quy đổi về thang này, thường là 10.' },
  { target: T('hwf-due'), title: 'Hạn nộp bài', text: 'Quá hạn mà chưa nộp thì bài tính 0 điểm. Để trống là không có hạn.' },
  { target: T('hwf-answer-time'), title: 'Thời gian xem đáp án', text: 'Đến giờ này học sinh mới thấy đáp án, lời nhận xét và chi tiết từng câu.' },
  { target: T('hwf-attempts'), title: 'Số lần nộp tối đa', text: 'Để trống thì học sinh được nộp lại nhiều lần.' },
  { target: T('hwf-video'), title: 'Video chữa bài', text: 'Dán link YouTube. Học sinh xem được cùng lúc với đáp án.' },
  { target: T('hwf-pdf'), title: 'File đề bài', text: 'Đề cho học sinh xem: PDF, Word hoặc PowerPoint.' },
  { target: T('hwf-answer'), title: 'File đáp án', text: 'AI dựa vào file này để chấm tự luận và những câu chưa điền đáp án.' },
  { target: '.modal-footer .btn-primary', title: 'Bấm Lưu', text: 'Bài tập được giao cho cả lớp ngay sau khi lưu.' },
];
const HW_NEW: TourStep[] = [
  { to: '/teacher/classes/:class', press: T('class-tab:content'), target: T('cc-homework'), title: 'Tạo bài tập', text: 'Vào lớp, mở mục Nội dung rồi bấm Thêm bài tập. Các bước sau chỉ từng ô cần điền.' },
  ...HW_FORM.map((s) => ({ ...s, form: T('cc-homework') })),
];
const HW_DETAIL: TourStep[] = [
  { to: '/teacher/homework/:hw', target: T('hd-files'), title: 'Đề bài và đáp án', text: 'Mở nhanh file đề và file đáp án của bài tập này.' },
  { target: T('hd-tab:all'), title: 'Tất cả', text: 'Danh sách cả lớp với trạng thái nộp, điểm và các nút thao tác từng em.' },
  { target: T('hd-tab:submitted'), title: 'Đã nộp', text: 'Chỉ hiện các em đã nộp bài.' },
  { target: T('hd-tab:missing'), title: 'Chưa nộp', text: 'Xem em nào còn thiếu bài để nhắc.' },
  { target: T('hd-tab:flagged'), title: 'Cần xem xét', text: 'Những bài AI thấy có dấu hiệu bất thường, thầy cô nên mở xem lại.' },
  { target: T('hd-tab:review'), title: 'Nhận xét', text: 'Tổng quan điểm, phổ điểm và nhận xét ngắn cho từng học sinh.' },
  { target: T('hd-tab:stats'), title: 'Thống kê', text: 'Tỉ lệ đạt điểm theo từng câu và các lỗi sai cả lớp hay gặp.' },
  { target: T('hd-tab:supplement'), title: 'Bổ trợ', text: 'Bài luyện thêm dựa trên những câu học sinh làm sai.' },
  { target: T('hd-proxy'), title: 'Nộp hộ', text: 'Thu bài trên lớp: chụp ảnh hoặc chọn file rồi nộp thay cho từng em.' },
  { target: T('hd-classpdf'), title: 'Nộp cả lớp (PDF)', text: 'Quét bài cả lớp thành 1 file PDF, AI đọc tên và chia cho từng em.' },
  { target: T('hd-pdf'), title: 'Tải PDF', text: 'Tải bài làm cả lớp về 1 file, bài đã chấm có sẵn nét bút đỏ.' },
  { target: T('hd-excel'), title: 'Xuất Excel', text: 'Tải bảng điểm của cả lớp.' },
  { press: T('hd-tab:all'), target: T('hd-row'), title: 'Một học sinh', text: 'Xem bài làm, sửa bút đỏ, sửa điểm hoặc cho AI chấm lại từng em ở hàng này.' },
];
const HOMEWORK: TourStep[] = [
  { to: '/teacher/homework', target: '.quick-tabs', title: 'Hai cách chấm', text: 'Theo lớp: bài đã giao trên web. Chấm nhanh: chỉ cần đáp án và bài làm, không phải tạo lớp.' },
  { target: T('th-classes'), title: 'Chọn lớp', text: 'Chọn một lớp để xem bài tập của lớp đó. Chọn lớp xong sẽ có nút Giao BTVN.' },
  { target: T('th-create'), title: 'Giao BTVN', text: 'Tạo bài tập mới cho lớp đang chọn.' },
  { target: T('th-status'), title: 'Lọc bài tập', text: 'Chỉ xem các bài theo trạng thái cần quan tâm.' },
  { target: '.hw-row', title: 'Mở bài tập', text: 'Mỗi hàng ghi số em đã nộp và số bài chờ chấm. Bấm vào để xem bài làm và điểm.' },
];
const TEACHER_STUDENTS: TourStep[] = [
  { to: '/teacher/students', target: T('ts-add'), title: 'Thêm học sinh', text: 'Tạo tài khoản mới cho học sinh.' },
  { target: T('ts-search'), title: 'Tìm học sinh', text: 'Gõ tên hoặc tên đăng nhập để tìm nhanh.' },
  { target: T('ts-row'), title: 'Một học sinh', text: 'Xem lớp đang học, số điện thoại, và chỉ định hoặc chuyển lớp cho em.' },
];
const EXAMS_TEACHER: TourStep[] = (ADMIN_PAGES.find((p) => p.path === '/admin/exams')?.steps || []).map((s, i) => (i ? s : { ...s, to: '/teacher/exams' }));

// ── Học sinh ──
const STUDENT_CLASS: TourStep[] = [
  { to: '/student/classes/:class', target: T('sc-score'), title: 'Điểm và xếp hạng', text: 'Điểm trung bình và thứ hạng của em trong tháng này. Sang tháng mới sẽ tính lại từ đầu.' },
  { target: T('sc-tabs'), title: 'Ba mục của lớp', text: 'Nội dung bài học, bài tập cần làm và bảng xếp hạng.' },
  { press: T('sc-tab:content'), target: T('sc-group'), title: 'Chương học', text: 'Bấm vào chương để xem bài giảng và bài tập, kể cả bài đã có điểm.' },
  { press: T('sc-tab:todo'), target: T('sc-hw'), title: 'Bài cần làm', text: 'Ghi rõ hạn nộp và các phần phải làm. Quá hạn mà chưa nộp thì tính 0 điểm.' },
  { press: T('sc-tab:todo'), target: T('sc-submit'), title: 'Nộp bài', text: 'Điền đáp án, chụp ảnh hoặc chọn file bài làm rồi nộp. AI chấm và trả điểm sau ít phút.' },
  { target: T('sc-tab:ranking'), title: 'Xếp hạng', text: 'Xem thứ hạng của cả lớp theo từng tháng.' },
];
const STUDENT_CLASSES: TourStep[] = [
  { to: '/student/classes', target: T('sl-class'), title: 'Vào lớp', text: 'Bấm vào lớp để xem bài giảng, làm bài tập và xem điểm.' },
];

// ── Phụ huynh ──
const PARENT_CLASS: TourStep[] = [
  { to: '/parent/lop/:class', target: '.ph-hero', title: 'Kết quả trong lớp', text: 'Điểm trung bình tháng của con so với cả lớp, thứ hạng và số bài đã nộp.' },
  { target: T('pc-comment'), title: 'Nhận xét của thầy cô', text: 'Lời nhận xét chung thầy cô gửi cho gia đình.' },
  { target: T('pc-filter'), title: 'Lọc bài tập', text: 'Xem riêng bài chưa nộp, bài đã có điểm hoặc bài không nộp.' },
  { target: T('pc-hw'), title: 'Từng bài tập', text: 'Bấm vào bài để xem đề, bài làm của con, bài đã chấm và lời nhận xét.' },
  { target: T('pc-history'), title: 'Kết quả các tháng', text: 'So sánh điểm và thứ hạng của con qua từng tháng.' },
  { target: T('pc-contact'), title: 'Liên hệ', text: 'Bấm để gọi khi cần hỏi về việc học của con.' },
];
const PARENT_NEWS: TourStep[] = [
  { to: '/parent/thong-bao', target: T('pn-children'), title: 'Chọn con', text: 'Gia đình có nhiều con học ở đây thì bấm tên để đổi.' },
  { target: T('pn-day'), title: 'Hoạt động theo ngày', text: 'Bài mới được giao, bài con đã nộp, điểm mới. Bấm vào để mở đúng bài đó.' },
];

// ── Trang công khai (mọi người xem được) ──
const CONTACT: TourStep = { target: [T('contact-cards'), '#contact'], title: 'Liên hệ', text: 'Địa chỉ, số điện thoại và giờ học của trung tâm. Bấm vào số để gọi.' };
function homeSteps(role: string | undefined): TourStep[] {
  const steps: TourStep[] = [
    { target: ['.xs-bar', '.xs-icon-btn'], title: 'Tìm đề', text: 'Gõ tên đề, lớp hoặc chủ đề để tìm nhanh trong kho đề.' },
    { target: '.exam-menu-bar', title: 'Kho đề theo lớp', text: 'Chọn lớp rồi chọn loại đề để xem và tải về.' },
    { target: T('exam-grading'), title: 'Chấm thử bằng AI', text: 'Tải đáp án và bài làm lên, AI chấm điểm, sửa bút đỏ và viết nhận xét.' },
    { target: '#khoa-hoc h2', title: 'Khóa học', text: 'Xem các khóa đang mở và gửi đăng ký học.' },
    CONTACT,
  ];
  if (!role) steps.push({ target: T('pub-login'), title: 'Đăng nhập', text: 'Học sinh, phụ huynh và giáo viên dùng tài khoản trung tâm cấp. Khách có thể đăng ký miễn phí.' });
  else steps.push({ target: T('pub-account'), title: 'Tài khoản của bạn', text: 'Xem đề đã tải, đổi mật khẩu và thông tin cá nhân.' });
  return [...steps.map((s) => ({ ...s, to: '/' })), DOCK];
}

type Page = Tour & { at: (p: string) => boolean; stay?: boolean }; // at: trang mà hướng dẫn này thuộc về; stay: trang có ô đang nhập/tải file → không rời trang
const is = (...paths: string[]) => (p: string) => paths.includes(p);

const PUBLIC_PAGES: Page[] = [
  { id: 'login', label: 'Đăng nhập', at: is('/login'), stay: true, steps: [
    { target: T('login-form'), title: 'Đăng nhập', text: 'Nhập tên đăng nhập và mật khẩu trung tâm cấp. Phụ huynh dùng tên đăng nhập của con kèm mật khẩu phụ huynh.' },
    { target: T('login-register'), title: 'Chưa có tài khoản?', text: 'Đăng ký miễn phí để lưu đề, tải đề và chấm thử bài bằng AI.' },
    DOCK,
  ] },
  { id: 'register', label: 'Đăng ký', at: is('/dang-ky'), stay: true, steps: [
    { target: 'form', title: 'Tạo tài khoản miễn phí', text: 'Điền họ tên, email và mật khẩu từ 6 ký tự. Email chính là tên đăng nhập.' },
    DOCK,
  ] },
  { id: 'trial', label: 'Chấm thử', at: (p) => p.startsWith('/cham-thu'), stay: true, steps: [
    { target: '.trial-tabs', title: 'Các mục chấm thử', text: 'Chấm nhanh cả lớp, chấm từng đề, sửa bút đỏ, viết nhận xét và soạn bài tập riêng cho từng em.' },
    ...QUICK,
    DOCK,
  ] },
  { id: 'account', label: 'Tài khoản của tôi', at: is('/tai-khoan'), stay: true, steps: [
    { target: '.acc-hero', title: 'Tài khoản', text: 'Thông tin tài khoản đang đăng nhập và nút đăng xuất.' },
    { target: '.acc-grid > :nth-child(1)', title: 'Thông tin tài khoản', text: 'Sửa họ tên rồi bấm Lưu.' },
    { target: '.acc-grid > :nth-child(2)', title: 'Mật khẩu', text: 'Đổi mật khẩu đăng nhập ở đây.' },
    { target: '.acc-grid > :nth-child(3)', title: 'Liên kết Google', text: 'Liên kết để lần sau đăng nhập bằng Google, không phải nhớ mật khẩu.' },
  ] },
  { id: 'exam-list', label: 'Kho đề', at: is('/de-thi'), steps: [
    { to: '/de-thi', target: '.exam-menu-bar', title: 'Chọn lớp và loại đề', text: 'Bấm vào lớp để mở danh sách loại đề, ví dụ đề giữa kỳ, cuối kỳ.' },
    { target: T('el-search'), title: 'Tìm đề', text: 'Gõ tên đề, tên trường hoặc kỳ thi.' },
    { target: '.exam-list > :first-child', title: 'Một đề', text: 'Bấm vào đề để xem ngay trên web và tải về.' },
  ] },
  { id: 'exam', label: 'Xem đề', at: (p) => /^\/de-thi\/\d+$/.test(p), steps: [
    { target: T('ed-download'), title: 'Tải đề', text: 'Các bản tải về của đề này và ai được tải.' },
    { target: '.zoom-pill-btn', title: 'Phóng to đề', text: 'Phóng to, thu nhỏ hoặc xem toàn màn hình.' },
    DOCK,
  ] },
];

const TEACHER_PAGES: Page[] = [
  { id: 'course-new', label: 'Tạo khóa học và lớp', at: (p) => p === '/teacher/courses' || p.startsWith('/teacher/courses/'), steps: [...COURSE_NEW, ...CLASS_NEW] },
  { id: 'class', label: 'Quản lý lớp học', at: (p) => p.startsWith('/teacher/classes/'), steps: CLASS },
  { id: 'hw-new', label: 'Tạo bài tập', at: () => false, steps: HW_NEW },
  { id: 'hw-detail', label: 'Các mục trong bài tập', at: (p) => /^\/teacher\/homework\/\d+$/.test(p), steps: HW_DETAIL },
  { id: 'homework', label: 'Chấm bài theo lớp', at: is('/teacher/homework'), steps: HOMEWORK },
  { id: 'quick', label: 'Chấm nhanh', at: is('/teacher/homework/cham-nhanh'), stay: true, steps: QUICK.map((s, i) => (i ? s : { ...s, to: '/teacher/homework/cham-nhanh' })) },
  { id: 'students', label: 'Danh sách học sinh', at: is('/teacher/students'), steps: TEACHER_STUDENTS },
  { id: 'exams', label: 'Đăng đề', at: is('/teacher/exams'), steps: EXAMS_TEACHER },
];
const STUDENT_PAGES: Page[] = [
  { id: 'stu-class', label: 'Học và nộp bài trong lớp', at: (p) => p.startsWith('/student/classes/'), steps: STUDENT_CLASS },
  { id: 'stu-classes', label: 'Lớp học của tôi', at: is('/student/classes'), steps: STUDENT_CLASSES },
];
const PARENT_PAGES: Page[] = [
  { id: 'ph-class', label: 'Kết quả từng lớp của con', at: (p) => p.startsWith('/parent/lop/'), steps: PARENT_CLASS },
  { id: 'ph-news', label: 'Thông báo', at: is('/parent/thong-bao'), steps: PARENT_NEWS },
];
// Trang quản trị có ô nhập ngay trên trang (chưa lưu) → không chuyển đi trang khác
const ADMIN_STAY = ['/admin/news/:id', '/admin/info', '/admin/payments'];
const ADMIN_TOURS: Page[] = ADMIN_PAGES.map(({ path, label, steps }) => {
  const dynamic = path.includes(':');
  const re = new RegExp('^' + path.replace(/:\w+/g, '[^/]+') + '$');
  return { id: 'admin:' + path, label, at: (p) => re.test(p), stay: ADMIN_STAY.includes(path),
    steps: dynamic ? steps : steps.map((s, i) => (i ? s : { ...s, to: path })) };
});

// Hướng dẫn chính (đi một vòng) của từng vai trò
function mainTour(role: string | undefined): Tour {
  const base = { id: 'main', label: 'Đi một vòng quanh trang', remember: !!role && AUTO_ROLES.includes(role) };
  switch (role) {
    case 'teacher': return { ...base, steps: TEACHER };
    case 'student': return { ...base, steps: STUDENT };
    case 'parent': return { ...base, steps: PARENT };
    case 'admin': return { ...base, steps: ADMIN };
    default: return { ...base, label: 'Trang chủ', steps: homeSteps(role) };
  }
}

// Điền lớp / khóa / bài thật vào đường dẫn; bước cần mà tài khoản chưa có thì bỏ (cùng các bước đi sau nó trên trang đó)
function fill(steps: TourStep[], ids: TourIds): TourStep[] {
  let ok = true;
  return steps.flatMap((s) => {
    if (!s.to) return ok ? [s] : [];
    ok = true;
    const to = s.to.replace(/:(course|class|hw)\b/g, (_, k: keyof TourIds) => { if (ids[k] == null) ok = false; return String(ids[k]); });
    return ok ? [{ ...s, to }] : [];
  });
}

// Các hướng dẫn xem được ở trang đang mở. here = của chính trang này; others = phần khác (rỗng ở trang có ô đang nhập).
export function toursFor(role: string | undefined, pathname: string): { here: Tour | null; others: Tour[] } {
  const main = mainTour(role);
  const own = role === 'admin' ? ADMIN_TOURS : role === 'teacher' ? TEACHER_PAGES : role === 'student' ? STUDENT_PAGES : role === 'parent' ? PARENT_PAGES : [];
  // Admin vào khu giáo viên vẫn xem được hướng dẫn của trang đó
  const page = [...PUBLIC_PAGES, ...own, ...(role === 'admin' ? TEACHER_PAGES : [])].find((t) => t.at(pathname));
  if (page?.stay) return { here: page, others: [] };
  const home: Tour | null = pathname === '/' ? { id: 'home', label: 'Trang chủ', steps: homeSteps(role) } : null;
  const here = page || home || (role && pathname === `/${role}` ? main : null);
  const isPublic = !role || role === 'guest';
  const rest: Tour[] = isPublic
    ? [main, ...PUBLIC_PAGES.filter((t) => t.id === 'exam-list')]
    : [main, ...own.filter((t) => t.id !== 'admin:/admin/courses/:id' && t.id !== 'admin:/admin/news/:id')];
  return { here, others: rest.filter((t) => t.id !== here?.id && !(home && t.label === home.label)) };
}

export const firstTour = (role: string) => mainTour(role);

// Hướng dẫn mở từ trong hộp thoại đang điền: chỉ các ô của hộp đó, không mở/đóng/chuyển trang (giữ nguyên chữ đang gõ)
export function formTour(id: string): Tour | null {
  const steps = id === 'course-new' ? COURSE_NEW : id === 'class-new' ? CLASS_NEW : id === 'hw-new' ? HW_NEW
    : ADMIN_PAGES.find((p) => p.path === id)?.steps || []; // hộp thoại ở trang quản trị: mã = đường dẫn trang
  const inside = steps.filter((s) => s.form).map(({ target, title, text }) => ({ target, title, text }));
  return inside.length ? { id: `form:${id}`, label: '', steps: inside } : null;
}

export const needsIds = (t: Tour) => t.steps.some((s) => /:(course|class|hw)\b/.test(s.to || ''));
export const withIds = (t: Tour, ids: TourIds): Tour => ({ ...t, steps: fill(t.steps, ids) });
