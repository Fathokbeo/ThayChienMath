import { ADMIN_PAGES } from './toursAdmin';
import { COURSE_PUBLIC, GRADED_VIEW, NEWS_DETAIL, NEWS_LIST, ONLINE_STUDY, PRIVACY, QUICK_DETAIL, STUDENT_COURSE, TEACHER_HOME, TRIAL_TABS } from './toursPages';
import { navItemsFor } from './navigation';
import type { HomeTitles } from './publicSite';

// Nội dung hướng dẫn dùng web (xem components/guide/TourOverlay.tsx) — mỗi bước làm sáng một ô/nút.
// MỖI TRANG MỘT HƯỚNG DẪN: đang ở trang nào thì nút Hướng dẫn chỉ mở phần của trang đó. Riêng trang Tổng quan (và trang chủ)
// nút này mở danh sách đúng theo thanh menu, mục nào có nhiều trang con thì bung ra các trang con (guideMenu).
// target: CSS selector; mảng = thử lần lượt, lấy phần tử đang HIỂN THỊ đầu tiên. Không có target = hộp giữa màn hình.
// to: trang phải mở trước khi hiện bước (chỉ dùng khi xem từ danh sách). ":class", ":course", ":hw" = lớp / khóa / bài đầu tiên của tài khoản.
// press: nút tab phải bấm trước (đang mở sẵn thì thôi).
// form: nút mở hộp thoại; các bước liền nhau cùng `form` thì hộp thoại mở sẵn, sang bước khác thì tự đóng (không lưu gì).
export type TourStep = { target?: string | string[]; to?: string; title: string; text: string; press?: string; form?: string; open?: string[]; need?: string };
// open: các phần đang gập phải mở ra trước (theo thứ tự) thì mới thấy ô cần chỉ; hướng dẫn xong tự gập lại
// need: chỉ có ở loại trang này (vd khóa chia lớp / không chia lớp), không thấy phần tử thì bỏ bước ngay
// id: mã trang, dùng để nhớ "đã xem" theo tài khoản; form: mã hộp thoại mà hướng dẫn này đã chỉ luôn các ô (xem rồi thì mở hộp không tự hiện nữa)
// ready: chỉ tự hiện khi đã có phần tử này (vd trang kết quả chấm: chờ có điểm mới hướng dẫn)
export type Tour = { id: string; label: string; steps: TourStep[]; form?: string; ready?: string };
export type TourIds = { course?: number | string; class?: number | string; hw?: number | string };

// Hướng dẫn nào được TỰ HIỆN ở lần đầu: giáo viên, học sinh, phụ huynh: mọi trang trong khu của mình;
// khách và người chưa đăng nhập: chỉ phần Chấm bài và khi mở bài đã chấm; admin: không tự hiện.
export const canAuto = (role: string | undefined, id: string) =>
  role === 'teacher' || role === 'student' || role === 'parent' || (role !== 'admin' && /^(trial|form:graded$)/.test(id));
export const inAutoArea = (role: string | undefined, pathname: string) => pathname.startsWith('/cham-thu/')
  || (!!role && role !== 'guest' && (pathname === `/${role}` || pathname.startsWith(`/${role}/`) || pathname === '/tai-khoan'));

const T = (x: string) => `[data-tour="${x}"]`;

const ONLINE = '[data-course-kind="online"]';
const OFFLINE = '[data-course-kind="offline"]';
const closed = (x: string) => `${T(x)}[data-open="false"]`; // phần đang gập
const DOCK: TourStep = {
  target: T('guide-dock'),
  title: 'Cần xem lại hoặc cần hỗ trợ?',
  text: 'Bấm Hướng dẫn để xem cách dùng trang đang mở, hoặc bấm số điện thoại để gọi trung tâm.',
};
// Ở trang Tổng quan, trang chủ: nút Hướng dẫn mở danh sách theo thanh menu
const DOCK_LIST: TourStep = { ...DOCK, text: 'Ở trang này, bấm Hướng dẫn để chọn mục muốn xem. Vào trang khác thì nút này chỉ hướng dẫn đúng trang đó.' };

// Chấm nhanh (trang giáo viên và trang chấm thử dùng chung khung tải lên)
const QUICK: TourStep[] = [
  { target: T('quick-answer'), title: 'Tải đáp án', text: 'Chọn file PDF, Word, PowerPoint hoặc ảnh chụp đáp án. Đề bài có thì thêm, không có vẫn chấm được.' },
  { target: T('quick-pages'), title: 'Tải bài làm của cả lớp', text: 'Chọn nhiều ảnh hoặc 1 file PDF chung cả lớp. AI đọc tên trên bài và tự chia theo từng học sinh.' },
  { target: T('quick-command'), title: 'Câu lệnh cho AI', text: 'Dặn AI cách trừ điểm, cách sửa bút đỏ hay giọng văn nhận xét. Dùng cho bài này hoặc cho mọi bài về sau.' },
  { target: '.quick-options-row', title: 'Tên đợt và thang điểm', text: 'Để trống tên thì web tự đặt theo ngày. Thang điểm mặc định là 10.' },
  { target: T('quick-submit'), title: 'Bắt đầu chấm', text: 'Chấm xong sẽ có điểm từng em, bài đã sửa bút đỏ, lời nhận xét và bảng thống kê để thầy cô xem lại, sửa và tải về.' },
  { target: '.quick-batches-section', title: 'Các đợt đã chấm', text: 'Mọi đợt chấm trước đều lưu ở đây. Bấm vào một đợt để xem lại điểm và bài đã chấm.' },
];

// ── Trang Tổng quan của từng vai trò: các mục trên thanh menu có gì bên trong, rồi tới nội dung của trang ──
const TEACHER: TourStep[] = [
  { title: 'Chào mừng thầy cô!', text: 'Đây là trang Tổng quan. Xem nhanh từng mục trên thanh menu có gì, rồi tới các ô trong trang.' },
  { target: T('nav:/teacher/homework'), title: 'Chấm bài', text: 'Gồm Theo lớp (bài đã giao cho lớp), Chấm nhanh (chỉ cần đáp án và bài làm) và trang xem điểm từng bài tập.' },
  { target: T('nav:/teacher/courses'), title: 'Khóa học', text: 'Gồm các khóa học, lớp trong từng khóa, và trong mỗi lớp có học sinh, bài giảng, bài tập, xếp hạng.' },
  { target: [T('nav:/teacher/students'), T('more')], title: 'Học sinh', text: 'Danh sách học sinh các lớp đang dạy: tìm, thêm em mới, chỉ định hoặc chuyển lớp.' },
  { target: [T('nav:/teacher/exams'), T('more')], title: 'Đề thi', text: 'Đăng đề PDF, Word, PowerPoint và chọn ai được tải.' },
  ...TEACHER_HOME,
  DOCK_LIST,
];

const STUDENT: TourStep[] = [
  { title: 'Chào mừng em!', text: 'Đây là trang Tổng quan. Xem nhanh các mục để biết chỗ làm bài và xem điểm nhé.' },
  { target: T('nav:/student/classes'), title: 'Lớp học của tôi', text: 'Gồm các lớp em đang học. Trong mỗi lớp có bài giảng, bài cần làm và bảng xếp hạng.' },
  { target: T('stu-stats'), title: 'Số liệu của em', text: 'Điểm trung bình tháng này, số bài đã nộp, đã chấm và số lớp đang học.' },
  { target: T('stu-todo'), title: 'Việc cần làm', text: 'Bài chưa nộp nằm ở đây, bài gần hết hạn đứng trên cùng. Bấm vào bài để làm và nộp.' },
  { target: T('stu-results'), title: 'Kết quả mới', text: 'Bài vừa chấm xong hiện ở đây. Bấm vào để xem điểm, lỗi sai và lời nhận xét.' },
  { target: T('stu-classes'), title: 'Lớp của em', text: 'Bấm Vào học để xem bài giảng, bài tập và xếp hạng trong lớp.' },
  { target: T('stu-courses'), title: 'Khóa học', text: 'Khóa em đang theo học. Bấm vào để xem các lớp của em trong khóa đó.' },
  { target: [T('account'), T('more')], title: 'Tài khoản', text: 'Đổi mật khẩu hoặc liên kết Google để lần sau đăng nhập nhanh hơn.' },
  DOCK_LIST,
];

const PARENT: TourStep[] = [
  { title: 'Chào mừng anh/chị!', text: 'Đây là trang Tổng quan. Xem nhanh các mục để biết kết quả học tập của con ở đâu.' },
  { target: T('nav:/parent/thong-bao'), title: 'Thông báo', text: 'Bài mới giao, bài con đã nộp và điểm mới đều được ghi lại ở đây.' },
  { target: '.ph-hero', title: 'Kết quả tháng này', text: 'Điểm trung bình, thứ hạng trong lớp và số bài con đã nộp.' },
  { target: T('ph-attention'), title: 'Cần chú ý', text: 'Bài con không nộp hoặc điểm thấp. Bấm vào để xem đúng bài đó.' },
  { target: T('ph-comments'), title: 'Nhận xét về con', text: 'Lời nhận xét của thầy cô và phần tổng hợp từ các bài con đã làm.' },
  { target: T('ph-upcoming'), title: 'Bài sắp đến hạn', text: 'Các bài con chưa nộp và thời gian còn lại, để anh/chị tiện nhắc con.' },
  { target: T('ph-scores'), title: 'Điểm số gần đây', text: 'So điểm của con với trung bình cả lớp qua từng bài. Bấm Xem dạng bảng nếu thích xem số.' },
  { target: T('ph-news'), title: 'Thông báo mới', text: 'Bài mới giao, bài con vừa nộp và điểm mới. Bấm Tất cả để xem đầy đủ.' },
  { target: T('ph-hw-comments'), title: 'Nhận xét từng bài', text: 'Lời nhận xét ở các bài vừa chấm: con làm tốt gì, còn sai ở đâu.' },
  { target: T('ph-classes'), title: 'Lớp học của con', text: 'Bấm vào lớp để xem từng bài, điểm và nhận xét chi tiết.' },
  DOCK_LIST,
];

const adminSteps = (path: string) => ADMIN_PAGES.find((p) => p.path === path)?.steps || [];
const ADMIN: TourStep[] = [
  { target: T('nav:/admin/registrations'), title: 'Đăng ký & Thanh toán', text: 'Gồm Đăng ký học (đơn, ca thi thử, biểu mẫu) và Thanh toán & VIP (tài khoản nhận tiền, gói, đơn).' },
  { target: T('nav:/admin/courses'), title: 'Khóa học', text: 'Gồm các khóa học và lớp trong từng khóa: học phí, giáo viên phụ trách, ẩn hoặc hiện ở trang chủ.' },
  { target: T('nav:/admin/exams'), title: 'Trang web', text: 'Gồm Đề thi, Tin tức, Ảnh quảng cáo và Thông tin trang (tên, liên hệ, số điện thoại hỗ trợ).' },
  { target: [T('nav:/admin/users'), T('more')], title: 'Tài khoản', text: 'Tạo, sửa, khóa tài khoản giáo viên, học sinh và phụ huynh.' },
  { target: T('search'), title: 'Tìm nhanh', text: 'Gõ tên trang hoặc tên người để mở ngay.' },
  ...adminSteps('/admin'),
  { target: T('guide-help'), title: 'Hướng dẫn từng trang', text: 'Ở trang này, nút tròn mở danh sách theo thanh menu. Vào trang khác thì chỉ hướng dẫn đúng trang đó.' },
];

// ── Giáo viên: từng phần ──
const COURSE_NEW: TourStep[] = [
  { target: T('course-create'), title: 'Tạo khóa học', text: 'Khóa offline chia thành nhiều lớp, khóa online chỉ có chương và bài học. Bấm nút này để mở ô điền, xem các ô ở bước sau.' },
  { form: T('course-create'), target: T('cf-title'), title: 'Tên khóa học', text: 'Bắt buộc. Ví dụ: Toán lớp 7.' },
  { form: T('course-create'), target: T('cf-type'), title: 'Loại khóa học', text: 'Offline: chia lớp, có bài giảng và bài tập. Online: không chia lớp, chỉ có chương và bài học, mỗi bài thêm được nhiều file và một video.' },
  { form: T('course-create'), target: T('cf-home'), title: 'Hiện ở trang chủ', text: 'Tích để khách thấy khóa này ở trang chủ. Đổi lại lúc nào cũng được bằng nút hình ngôi nhà trên thẻ khóa.' },
  { form: T('course-create'), target: T('cf-desc'), title: 'Mô tả', text: 'Vài dòng giới thiệu khóa. Để trống cũng được.' },
  { form: T('course-create'), target: T('cf-image'), title: 'Ảnh đại diện', text: 'Bấm vào khung để chọn ảnh. Để trống thì web dùng hình mặc định.' },
  { form: T('course-create'), target: '.modal-footer .btn-primary', title: 'Bấm Tạo', text: 'Khóa học mới hiện ngay trong danh sách.' },
  { target: T('course-card'), title: 'Mở khóa học', text: 'Bấm vào thẻ để mở khóa: khóa offline có các lớp, khóa online có chương và bài học. Bút chì để sửa, thùng rác để xóa.' },
  { target: T('course-home'), title: 'Hiện ở trang chủ', text: 'Bấm nút hình ngôi nhà để bật hoặc tắt việc hiện khóa này ở trang chủ.' },
];
const CLASS_NEW: TourStep[] = [
  { target: T('class-create'), title: 'Thêm lớp', text: 'Bấm nút này và đặt tên lớp. Ô cần điền ở bước sau.' },
  { form: T('class-create'), target: T('lf-title'), title: 'Tên lớp học', text: 'Bắt buộc. Ví dụ: Lớp Toán 7A. Điền xong bấm Tạo lớp.' },
  { target: `${T('class-card')} a`, title: 'Nút Quản lý', text: 'Vào lớp để thêm học sinh, bài giảng và bài tập. Bút chì để sửa tên lớp, thùng rác để xóa.' },
];
// Hộp bài học của khóa online (mã 'online-lesson'), mở bằng nút Thêm bài học
const ONLINE_LESSON: TourStep[] = [
  { form: T('oc-lesson'), target: T('ol-title'), title: 'Tên bài học', text: 'Bắt buộc. Học sinh thấy tên này trong chương.' },
  { form: T('oc-lesson'), target: T('ol-files'), title: 'File bài học', text: 'Chọn nhiều file cùng lúc: PDF, Word, PowerPoint, Excel, ảnh. Chọn thêm lần nữa vẫn được.' },
  { form: T('oc-lesson'), target: T('ol-video'), title: 'Video', text: 'Dán link YouTube hoặc tải video từ máy lên. Mỗi bài học có một video.' },
];
// Trang lớp và trang nội dung khóa online dùng chung đường dẫn: bước nào không có trên màn hình thì hướng dẫn tự bỏ qua
const CLASS: TourStep[] = [
  { target: T('class-tabs'), title: 'Các mục chính', text: 'Bấm để chuyển giữa danh sách học sinh và nội dung học. Khóa chia lớp có thêm Xếp hạng theo tháng.' },
  { need: ONLINE, target: T('oc-chapter'), title: 'Thêm chương', text: 'Tạo chương trước, rồi thêm bài học vào từng chương.' },
  { need: ONLINE, target: T('oc-group'), title: 'Từng chương', text: 'Bấm vào tên chương để mở các bài học bên trong.' },
  { need: ONLINE, target: T('oc-lesson'), title: 'Thêm bài học', text: 'Mỗi bài học thêm được nhiều file và một video. Xem từng ô ở bước sau.' },
  ...ONLINE_LESSON.map((s) => ({ ...s, need: ONLINE })),
  { press: T('class-tab:students'), target: T('cs-add'), title: 'Thêm học sinh', text: 'Tạo tài khoản mới cho từng em, hoặc chọn em đã có tài khoản.' },
  { press: T('class-tab:students'), target: T('cs-excel'), title: 'Nhập Excel', text: 'Tạo tài khoản cho cả lớp một lượt từ file Excel.' },
  { press: T('class-tab:students'), target: T('cs-search'), title: 'Tìm học sinh', text: 'Gõ tên đệm hoặc tên riêng, có dấu hay không dấu đều được.' },
  { press: T('class-tab:students'), target: T('cs-password'), title: 'Xem mật khẩu', text: 'Hiện mật khẩu của các em để gửi cho học sinh đăng nhập.' },
  { press: T('class-tab:students'), target: T('cs-row'), title: 'Một học sinh', text: 'Tích ô để chọn nhiều em cùng lúc. Nút cuối hàng để gỡ em khỏi lớp.' },
  { press: T('class-tab:students'), target: T('cs-parent'), title: 'Tài khoản phụ huynh', text: 'Lấy tài khoản để gửi phụ huynh, và viết nhận xét chung về học sinh.' },
  { need: OFFLINE, press: T('class-tab:content'), target: T('cc-chapter'), title: 'Thêm chương', text: 'Tạo chương trước để bài giảng và bài tập được xếp gọn theo từng phần.' },
  { need: OFFLINE, press: T('class-tab:content'), target: T('cc-lesson'), title: 'Thêm bài giảng', text: 'Đăng video, tài liệu và đáp án bài tập trên lớp cho học sinh xem.' },
  { need: OFFLINE, press: T('class-tab:content'), target: T('cc-homework'), title: 'Thêm bài tập', text: 'Giao bài về nhà cho cả lớp. Mở hộp này lên sẽ có hướng dẫn từng ô.' },
  { need: OFFLINE, press: T('class-tab:content'), target: T('cc-group'), title: 'Chi tiết từng chương', text: 'Bấm vào tên chương để mở các bài giảng và bài tập bên trong.' },
  { need: OFFLINE, press: T('class-tab:content'), open: [closed('cc-group')], target: T('cc-plus-lesson'), title: 'Dấu + thêm nhanh bài giảng', text: 'Tạo bài giảng ngay trong chương này, không phải chọn lại chương.' },
  { need: OFFLINE, press: T('class-tab:content'), open: [closed('cc-group')], target: T('cc-plus-homework'), title: 'Dấu + thêm nhanh bài tập', text: 'Giao bài tập ngay trong chương này, không phải chọn lại chương.' },
  { need: OFFLINE, press: T('class-tab:content'), open: [closed('cc-group'), closed('cc-lessons')], target: `${T('cc-lesson-list')} > :first-child .btn-secondary`, title: 'Nút Xem bài giảng', text: 'Mở bài giảng để xem video và tài liệu, giống như học sinh nhìn thấy.' },
  { need: OFFLINE, press: T('class-tab:content'), open: [closed('cc-group'), closed('cc-lessons')], target: `${T('cc-lesson-list')} > :first-child > :last-child`, title: 'Sửa, xóa bài giảng', text: 'Cây bút để sửa nội dung, thùng rác để xóa.' },
  { need: OFFLINE, press: T('class-tab:content'), open: [closed('cc-group'), closed('cc-homeworks')], target: `${T('cc-homework-list')} > :first-child`, title: 'Từng bài tập', text: 'Thang điểm, hạn nộp, và bài đã có đề, đáp án hay chưa.' },
  { need: OFFLINE, press: T('class-tab:content'), open: [closed('cc-group'), closed('cc-homeworks')], target: `${T('cc-homework-list')} > :first-child .btn-secondary`, title: 'Nút Xem bài', text: 'Mở bài tập này: ai đã nộp, bài làm, điểm, nhận xét và thống kê của cả lớp.' },
  { need: OFFLINE, press: T('class-tab:content'), open: [closed('cc-group'), closed('cc-homeworks')], target: `${T('cc-homework-list')} > :first-child [aria-label="Sửa bài tập"]`, title: 'Sửa bài tập', text: 'Đổi đề, đáp án, hạn nộp hoặc thang điểm. Thùng rác bên cạnh để xóa bài.' },
  { need: OFFLINE, target: T('class-tab:ranking'), title: 'Xếp hạng', text: 'Bảng xếp hạng cả lớp theo điểm trung bình từng tháng.' },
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
  { press: T('class-tab:content'), target: T('cc-homework'), title: 'Tạo bài tập', text: 'Trong lớp, mở mục Nội dung rồi bấm Thêm bài tập. Các bước sau chỉ từng ô cần điền.' },
  ...HW_FORM.map((s) => ({ ...s, form: T('cc-homework') })),
];
const HW_DETAIL: TourStep[] = [
  { target: T('hd-files'), title: 'Đề bài và đáp án', text: 'Mở nhanh file đề và file đáp án của bài tập này.' },
  { target: T('hd-stats'), title: 'Tình hình nộp bài', text: 'Số em đã nộp, chưa nộp, đã chấm và điểm trung bình của bài này.' },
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
  { press: T('hd-tab:all'), target: T('hd-row'), title: 'Một học sinh', text: 'Mỗi hàng một em: giờ nộp, số lần nộp, bài làm, điểm và người chấm.' },
  { press: T('hd-tab:all'), target: '.hd-files button', title: 'Nút Xem bài', text: 'Mở bài làm của em. Đã chấm thì có Xem bài chấm (nét bút đỏ) và Bài gốc.' },
  { press: T('hd-tab:all'), target: '.hd-c6 .btn-secondary', title: 'Chấm, sửa điểm', text: 'Nhập điểm, nhận xét hoặc chấm bút đỏ thẳng lên ảnh. Nút AI bên cạnh để AI chấm lại.' },
];
const HOMEWORK: TourStep[] = [
  { target: '.quick-tabs', title: 'Hai cách chấm', text: 'Theo lớp: bài đã giao trên web. Chấm nhanh: chỉ cần đáp án và bài làm, không phải tạo lớp.' },
  { to: '/teacher/homework', target: T('th-classes'), title: 'Chọn lớp', text: 'Bấm tên lớp để chỉ xem bài tập của lớp đó. Bước sau chọn thử một lớp cho thầy cô xem.' },
  { to: '/teacher/homework?lop=:class', target: T('th-create'), title: 'Giao bài trực tiếp', text: 'Chọn lớp xong là có nút Giao BTVN, giao bài cho lớp ngay tại đây, không phải vào Khóa học.' },
  { to: '/teacher/homework?lop=:class', target: T('th-chapter-add'), title: 'Giao bài vào từng chương', text: 'Bấm + BTVN ở chương nào thì bài mới nằm luôn trong chương đó.' },
  { to: '/teacher/homework?lop=:class', target: T('th-open-class'), title: 'Mở lớp', text: 'Sang trang của lớp để thêm học sinh, bài giảng hoặc xem xếp hạng.' },
  { to: '/teacher/homework', target: T('th-search'), title: 'Tìm bài tập', text: 'Gõ tên bài hoặc tên chương để tìm nhanh.' },
  { to: '/teacher/homework', target: T('th-status'), title: 'Lọc bài tập', text: 'Chỉ xem các bài còn hạn, đã hết hạn hoặc đang chờ chấm.' },
  { to: '/teacher/homework', target: '.hw-row', title: 'Mở bài tập', text: 'Mỗi hàng ghi số em đã nộp và số bài chờ chấm. Bấm vào để xem bài làm và điểm.' },
];
const TEACHER_STUDENTS: TourStep[] = [
  { target: T('ts-add'), title: 'Thêm học sinh', text: 'Tạo tài khoản mới cho học sinh.' },
  { target: T('ts-search'), title: 'Tìm học sinh', text: 'Gõ tên hoặc tên đăng nhập để tìm nhanh.' },
  { target: T('ts-row'), title: 'Một học sinh', text: 'Tên đăng nhập, lớp đang học và số điện thoại phụ huynh.' },
  { target: `${T('ts-row')} button`, title: 'Nút đổi lớp', text: 'Chuyển em sang lớp khác, hoặc chỉ định lớp nếu em chưa có lớp nào.' },
];
const EXAMS_TEACHER = adminSteps('/admin/exams');

// ── Học sinh ──
const STUDENT_CLASS: TourStep[] = [
  { need: OFFLINE, target: T('sc-score'), title: 'Điểm và xếp hạng', text: 'Điểm trung bình và thứ hạng của em trong tháng này. Sang tháng mới sẽ tính lại từ đầu.' },
  { need: OFFLINE, target: T('sc-tabs'), title: 'Ba mục của lớp', text: 'Nội dung bài học, bài tập cần làm và bảng xếp hạng.' },
  ...ONLINE_STUDY.map((s) => ({ ...s, need: s.need || ONLINE })),
  { need: OFFLINE, press: T('sc-tab:content'), target: T('sc-group'), title: 'Chương học', text: 'Bấm vào tên chương để mở các bài giảng và bài tập bên trong.' },
  { need: OFFLINE, press: T('sc-tab:content'), open: [closed('sc-group'), closed('sc-lessons')], target: `${T('sc-lesson-list')} > :first-child button`, title: 'Nút Xem bài', text: 'Bấm Xem bài để xem video và tài liệu thầy cô đăng.' },
  { need: OFFLINE, press: T('sc-tab:content'), open: [closed('sc-group'), closed('sc-homeworks')], target: `${T('sc-homework-list')} > :first-child`, title: 'Xem từng bài tập', text: 'Tên bài, hạn nộp, điểm và lời nhận xét sau khi chấm.' },
  { need: OFFLINE, press: T('sc-tab:content'), open: [closed('sc-group'), closed('sc-homeworks')], target: `${T('sc-homework-list')} > :first-child ${T('sc-actions')}`, title: 'Các nút của bài', text: 'Xem đề, xem lại bài đã nộp, bài thầy chấm và đáp án. Bài còn hạn thì có nút Nộp bài.' },
  { need: OFFLINE, press: T('sc-tab:todo'), target: T('sc-hw'), title: 'Bài cần làm', text: 'Ghi rõ hạn nộp và các phần phải làm. Quá hạn mà chưa nộp thì tính 0 điểm.' },
  { need: OFFLINE, press: T('sc-tab:todo'), target: T('sc-submit'), title: 'Nộp bài', text: 'Điền đáp án, chụp ảnh hoặc chọn file bài làm rồi nộp. AI chấm và trả điểm sau ít phút.' },
  { need: OFFLINE, target: T('sc-tab:ranking'), title: 'Xếp hạng', text: 'Xem thứ hạng của cả lớp theo từng tháng.' },
];
const STUDENT_CLASSES: TourStep[] = [
  { target: T('sl-class'), title: 'Vào lớp', text: 'Bấm vào lớp để xem bài giảng, làm bài tập và xem điểm.' },
];

// ── Phụ huynh ──
const PARENT_CLASS: TourStep[] = [
  { target: '.ph-hero', title: 'Kết quả trong lớp', text: 'Điểm trung bình tháng của con so với cả lớp, thứ hạng và số bài đã nộp.' },
  { target: T('pc-comment'), title: 'Nhận xét của thầy cô', text: 'Lời nhận xét chung thầy cô gửi cho gia đình.' },
  { target: T('pc-filter'), title: 'Lọc bài tập', text: 'Xem riêng bài chưa nộp, bài đã có điểm hoặc bài không nộp.' },
  { target: T('pc-hw'), title: 'Từng bài tập', text: 'Bấm vào bài để xem đề, bài làm của con, bài đã chấm và lời nhận xét.' },
  { target: T('pc-history'), title: 'Kết quả các tháng', text: 'So sánh điểm và thứ hạng của con qua từng tháng.' },
  { target: T('pc-contact'), title: 'Liên hệ', text: 'Bấm để gọi khi cần hỏi về việc học của con.' },
];
const PARENT_NEWS: TourStep[] = [
  { target: T('pn-children'), title: 'Chọn con', text: 'Gia đình có nhiều con học ở đây thì bấm tên để đổi.' },
  { target: T('pn-day'), title: 'Hoạt động theo ngày', text: 'Bài mới được giao, bài con đã nộp, điểm mới. Bấm vào để mở đúng bài đó.' },
];

// ── Trang công khai (mọi người xem được) ──
const CONTACT: TourStep = { target: [T('contact-cards'), '#contact'], title: 'Liên hệ', text: 'Địa chỉ, số điện thoại và giờ học của trung tâm. Bấm vào số để gọi.' };
const isStaff = (role: string | undefined) => role === 'teacher' || role === 'admin'; // menu của giáo viên, admin không có mục Liên hệ
function homeSteps(role: string | undefined): TourStep[] {
  const steps: TourStep[] = [
    { target: ['.xs-bar', '.xs-icon-btn'], title: 'Tìm đề', text: 'Gõ tên đề, lớp hoặc chủ đề để tìm nhanh trong kho đề.' },
    { target: '.exam-menu-bar', title: 'Kho đề theo lớp', text: 'Chọn lớp rồi chọn loại đề để xem và tải về.' },
    { target: T('exam-grading'), title: 'Chấm thử bằng AI', text: 'Tải đáp án và bài làm lên, AI chấm điểm, sửa bút đỏ và viết nhận xét.' },
    { target: '#tin-tuc', title: 'Tin mới', text: 'Thông báo và bài viết của trung tâm. Bấm vào tiêu đề để đọc.' },
    { target: '#khoa-hoc h2', title: 'Khóa học', text: 'Xem các khóa đang mở, mua khóa hoặc gửi đăng ký học.' },
    ...(isStaff(role) ? [] : [CONTACT]),
  ];
  if (!role) steps.push({ target: T('pub-login'), title: 'Đăng nhập', text: 'Học sinh, phụ huynh và giáo viên dùng tài khoản trung tâm cấp. Khách có thể đăng ký miễn phí.' });
  else if (isStaff(role)) steps.push({ target: '.pub-account', title: 'Tài khoản của bạn', text: 'Đổi mật khẩu, họ tên và liên kết Google.' });
  else steps.push({ target: T('pub-account'), title: 'Tài khoản của bạn', text: 'Xem đề đã tải, đổi mật khẩu và thông tin cá nhân.' });
  return [...steps, DOCK_LIST];
}

// at: trang mà hướng dẫn này thuộc về; menu: mục trên thanh menu chứa nó (có thì hiện trong danh sách ở trang Tổng quan);
// open: đường dẫn mở khi chọn từ danh sách
type Page = Tour & { at: (p: string) => boolean; menu?: string; open?: string };
const is = (...paths: string[]) => (p: string) => paths.includes(p);
const never = () => false;
const LOGIN: TourStep[] = [
  { target: T('login-form'), title: 'Đăng nhập', text: 'Nhập tên đăng nhập và mật khẩu trung tâm cấp. Phụ huynh dùng tên đăng nhập của con kèm mật khẩu phụ huynh.' },
  { target: T('login-register'), title: 'Chưa có tài khoản?', text: 'Đăng ký miễn phí để lưu đề, tải đề và chấm thử bài bằng AI.' },
  DOCK,
];
const REGISTER: TourStep[] = [
  { target: 'form', title: 'Tạo tài khoản miễn phí', text: 'Điền họ tên, email và mật khẩu từ 6 ký tự. Email chính là tên đăng nhập.' },
  DOCK,
];
// Trang Tài khoản dùng chung cho mọi vai trò; ô nào vai trò đó không có (VIP, file, khóa học, xóa tài khoản…) thì tự bỏ qua
const ACCOUNT: TourStep[] = [
  { target: '.acc-hero', title: 'Tài khoản của bạn', text: 'Tên, vai trò và tên đăng nhập của tài khoản đang dùng.' },
  { target: T('acc-upgrade'), title: 'Nâng cấp VIP', text: 'Bấm để xem từng gói: giá, số ngày dùng và quyền lợi đi kèm.' },
  { target: T('acc-enter'), title: 'Vào khu làm việc', text: 'Bấm để về trang Tổng quan của tài khoản này.' },
  { target: T('acc-name'), title: 'Đổi họ tên', text: 'Sửa lại họ tên rồi bấm Lưu. Tên mới hiện ngay ở mọi trang.' },
  { target: T('acc-info'), title: 'Thông tin đăng nhập', text: 'Email, tên đăng nhập và vai trò của tài khoản này.' },
  { target: T('acc-pw-now'), title: 'Mật khẩu hiện tại', text: 'Bấm Xem để hiện mật khẩu đang dùng, phòng khi quên.' },
  { target: T('acc-pw-new'), title: 'Đặt mật khẩu mới', text: 'Nhập mật khẩu mới hai lần giống nhau, từ 6 ký tự, rồi bấm Đặt mật khẩu mới.' },
  { target: T('acc-google'), title: 'Liên kết Google', text: 'Liên kết một lần, lần sau bấm nút Google là vào, không phải nhớ mật khẩu.' },
  { target: T('acc-vip'), title: 'Gói VIP', text: 'Xem hạn dùng và số lượt còn lại của tài khoản.' },
  { target: T('acc-files'), title: 'File của bạn', text: 'Các đề đã mở khóa. Bấm vào đề để mở và tải lại bất cứ lúc nào.' },
  { target: T('acc-courses'), title: 'Khóa học đang học', text: 'Các lớp đang tham gia. Bấm vào để mở lớp.' },
  { target: T('acc-orders'), title: 'Lịch sử thanh toán', text: 'Mã đơn, số tiền và trạng thái từng lần thanh toán.' },
  { target: T('acc-delete'), title: 'Xóa tài khoản', text: 'Xóa vĩnh viễn tài khoản và dữ liệu. Web hỏi lại một lần nữa trước khi xóa.' },
  { target: T('acc-logout'), title: 'Đăng xuất', text: 'Nên đăng xuất khi dùng chung máy với người khác.' },
];
const EXAM_LIST: TourStep[] = [
  { target: '.exam-menu-bar', title: 'Chọn lớp và loại đề', text: 'Bấm vào lớp để mở danh sách loại đề, ví dụ đề giữa kỳ, cuối kỳ.' },
  { target: T('el-search'), title: 'Tìm đề', text: 'Gõ tên đề, tên trường hoặc kỳ thi.' },
  { target: '.exam-list > :first-child', title: 'Một đề', text: 'Bấm vào đề để xem ngay trên web và tải về.' },
];
const EXAM: TourStep[] = [
  { target: T('ed-download'), title: 'Tải đề', text: 'Các bản tải về của đề này và ai được tải.' },
  { target: '.zoom-pill-btn', title: 'Phóng to đề', text: 'Phóng to, thu nhỏ hoặc xem toàn màn hình.' },
];
const QUOTA: TourStep = { target: T('trial-quota'), title: 'Lượt chấm còn lại', text: 'Mỗi học sinh tính 1 lượt AI chấm bài. Xem ở đây trước khi chấm cả lớp.' };
const TRIAL_GATE: TourStep = { target: T('trial-gate'), title: 'Mở khóa phần chấm thử', text: 'Đăng nhập và liên kết Google xong thì mục này tự mở ra để dùng.' };
const TRIAL: [slug: string, label: string, text: string][] = [
  ['cham-nhanh', 'Chấm nhanh', 'Tải đáp án và bài làm của cả lớp một lượt, AI tự chia bài theo từng em rồi chấm.'],
  ['de-cham', 'Đề chấm', 'Lưu đề và đáp án ở đây trước, để chấm bài từng học sinh ở mục Chấm bút đỏ.'],
  ['but-do', 'Chấm bút đỏ', 'Tải bài làm của từng em. AI chấm điểm và sửa bút đỏ ngay trên ảnh bài.'],
  ['nhan-xet', 'Nhận xét', 'Bảng điểm và lời nhận xét từng em của một đề, để gửi phụ huynh.'],
  ['bt-ca-nhan-hoa', 'BT cá nhân hóa', 'Bài luyện thêm riêng cho từng em, soạn theo những câu em làm sai.'],
];

const PUBLIC_PAGES: Page[] = [
  { id: 'login', label: 'Đăng nhập', at: is('/login'), steps: LOGIN, menu: 'login', open: '/login' },
  { id: 'register', label: 'Tạo tài khoản', at: is('/dang-ky'), steps: REGISTER, menu: 'login', open: '/dang-ky' },
  { id: 'account', label: 'Tài khoản', at: is('/tai-khoan'), steps: ACCOUNT, menu: 'account', open: '/tai-khoan' },
  { id: 'exam-list', label: 'Kho đề', at: is('/de-thi'), steps: EXAM_LIST, menu: 'exams', open: '/de-thi' },
  { id: 'exam', label: 'Xem đề', at: (p) => /^\/de-thi\/\d+$/.test(p), steps: EXAM },
  { id: 'trial-detail', label: 'Kết quả chấm nhanh', at: (p) => p.startsWith('/cham-thu/cham-nhanh/'), steps: [TRIAL_GATE, QUOTA, ...QUICK_DETAIL], ready: '.quick-score-pill, ' + T('trial-gate') },
  ...TRIAL.map(([slug, label, text]): Page => ({
    id: 'trial:' + slug, label, at: is('/cham-thu/' + slug), menu: 'trial', open: '/cham-thu/' + slug,
    steps: [{ target: '.trial-tabs .active', title: label, text }, TRIAL_GATE, QUOTA, ...(slug === 'cham-nhanh' ? QUICK : TRIAL_TABS[slug] || [])],
  })),
  { id: 'news-list', label: 'Tin tức', at: is('/tin-tuc'), steps: NEWS_LIST, menu: 'news', open: '/tin-tuc' },
  { id: 'news', label: 'Đọc tin', at: (p) => p.startsWith('/tin-tuc/'), steps: NEWS_DETAIL },
  { id: 'home-courses', label: 'Khóa học', at: never, menu: 'courses', open: '/', steps: [
    { target: '#khoa-hoc', title: 'Khóa học', text: 'Các khóa đang mở. Bấm vào khóa để xem nội dung, học phí, rồi mua khóa hoặc gửi đăng ký.' },
  ] },
  { id: 'course-public', label: 'Xem khóa học', at: (p) => p.startsWith('/courses/'), steps: COURSE_PUBLIC },
  { id: 'home-contact', label: 'Liên hệ', at: never, steps: [CONTACT], menu: 'contact', open: '/' },
  { id: 'privacy', label: 'Chính sách bảo mật', at: is('/chinh-sach-bao-mat'), steps: PRIVACY },
];

const TEACHER_PAGES: Page[] = [
  { id: 'home', label: 'Tổng quan', at: is('/teacher'), steps: TEACHER, menu: '/teacher', open: '/teacher' },
  { id: 'homework', label: 'Chấm bài theo lớp', at: is('/teacher/homework'), steps: HOMEWORK, menu: '/teacher/homework', open: '/teacher/homework' },
  { id: 'hw-detail', label: 'Trong một bài tập', at: (p) => /^\/teacher\/homework\/\d+$/.test(p), steps: HW_DETAIL, menu: '/teacher/homework', open: '/teacher/homework/:hw' },
  { id: 'quick', label: 'Chấm nhanh', at: is('/teacher/homework/cham-nhanh'), steps: [{ target: '.quick-tabs', title: 'Hai cách chấm', text: 'Đang ở Chấm nhanh. Bấm Theo lớp để về các bài đã giao cho lớp.' }, ...QUICK], menu: '/teacher/homework', open: '/teacher/homework/cham-nhanh' },
  { id: 'quick-detail', label: 'Kết quả chấm nhanh', at: (p) => p.startsWith('/teacher/homework/cham-nhanh/'), steps: QUICK_DETAIL, ready: '.quick-score-pill' },
  { id: 'courses', label: 'Tạo khóa học', at: is('/teacher/courses'), steps: COURSE_NEW, form: 'course-new', menu: '/teacher/courses', open: '/teacher/courses' },
  { id: 'course', label: 'Thêm lớp trong khóa học', at: (p) => p.startsWith('/teacher/courses/'), steps: CLASS_NEW, form: 'class-new', menu: '/teacher/courses', open: '/teacher/courses/:course' },
  { id: 'class', label: 'Trong một lớp', at: (p) => p.startsWith('/teacher/classes/'), steps: CLASS, form: 'online-lesson', menu: '/teacher/courses', open: '/teacher/classes/:class' },
  { id: 'hw-new', label: 'Tạo bài tập', at: never, steps: HW_NEW, form: 'hw-new', menu: '/teacher/courses', open: '/teacher/classes/:class' },
  { id: 'students', label: 'Học sinh', at: is('/teacher/students'), steps: TEACHER_STUDENTS, menu: '/teacher/students', open: '/teacher/students' },
  { id: 'exams', label: 'Đề thi', at: is('/teacher/exams'), steps: EXAMS_TEACHER, form: '/admin/exams', menu: '/teacher/exams', open: '/teacher/exams' },
];
const STUDENT_PAGES: Page[] = [
  { id: 'home', label: 'Tổng quan', at: is('/student'), steps: STUDENT, menu: '/student', open: '/student' },
  { id: 'classes', label: 'Danh sách lớp', at: is('/student/classes'), steps: STUDENT_CLASSES, menu: '/student/classes', open: '/student/classes' },
  { id: 'class', label: 'Học và nộp bài trong lớp', at: (p) => p.startsWith('/student/classes/'), steps: STUDENT_CLASS, menu: '/student/classes', open: '/student/classes/:class' },
  { id: 'course', label: 'Khóa học', at: (p) => p.startsWith('/student/courses/'), steps: STUDENT_COURSE },
];
const PARENT_PAGES: Page[] = [
  { id: 'home', label: 'Trang Tổng quan', at: is('/parent'), steps: PARENT, menu: '/parent', open: '/parent' },
  { id: 'class', label: 'Kết quả trong một lớp', at: (p) => p.startsWith('/parent/lop/'), steps: PARENT_CLASS, menu: '/parent', open: '/parent/lop/:class' },
  { id: 'news', label: 'Thông báo', at: is('/parent/thong-bao'), steps: PARENT_NEWS, menu: '/parent/thong-bao', open: '/parent/thong-bao' },
];
// Trang quản trị nào nằm trong mục nào của thanh menu
const ADMIN_MENU: Record<string, string> = {
  '/admin/payments': '/admin/registrations', '/admin/courses/:id': '/admin/courses',
  '/admin/content': '/admin/exams', '/admin/news/:id': '/admin/exams', '/admin/ads': '/admin/exams', '/admin/info': '/admin/exams',
};
const ADMIN_PAGE_TOURS: Page[] = ADMIN_PAGES.map(({ path, label, steps }) => {
  const re = new RegExp('^' + path.replace(/:\w+/g, '[^/]+') + '$');
  return {
    id: path, label, steps: path === '/admin' ? ADMIN : steps, at: (p) => re.test(p), menu: ADMIN_MENU[path] || path,
    open: path === '/admin/courses/:id' ? '/admin/courses/:course' : path === '/admin/news/:id' ? '/admin/news/new' : path,
  };
});

const homePage = (role: string | undefined): Page => ({ id: 'site', label: 'Trang chủ', at: is('/'), steps: homeSteps(role), menu: 'home', open: '/' });

function pagesFor(role: string | undefined): Page[] {
  const own = role === 'admin' ? [...ADMIN_PAGE_TOURS, ...TEACHER_PAGES] // admin mở được cả khu giáo viên
    : role === 'teacher' ? TEACHER_PAGES : role === 'student' ? STUDENT_PAGES : role === 'parent' ? PARENT_PAGES : [];
  return [homePage(role), ...PUBLIC_PAGES, ...own];
}

// Hướng dẫn của đúng trang đang mở (không rời trang). Trang chưa có phần riêng → chỉ giới thiệu nút hỗ trợ.
// Phần Chấm bài còn khóa (chưa đăng nhập / chưa liên kết Google) thì tính là hướng dẫn khác, để mở khóa xong vẫn được xem phần thật.
export function pageTour(role: string | undefined, pathname: string): Tour {
  const page = pagesFor(role).find((t) => t.at(pathname));
  if (page?.id.startsWith('trial') && document.querySelector(T('trial-gate'))) return { ...page, id: 'trial-gate' };
  return page || { id: 'other', label: '', steps: [DOCK] };
}

export type GuideMenuItem = { label: string; tours: Tour[] }; // 1 hướng dẫn: bấm là xem luôn; nhiều: bung ra các trang con
// Danh sách ở trang Tổng quan / trang chủ: đúng các mục trên thanh menu, thêm trang Tài khoản. Trang khác → null (bấm là xem luôn trang đó).
export function guideMenu(role: string | undefined, pathname: string, titles: HomeTitles): GuideMenuItem[] | null {
  const pages = pagesFor(role);
  const under = (menu: string): Tour[] => pages.filter((t) => t.menu === menu)
    .map(({ id, label, form, steps, open }) => ({ id, label, form, steps: steps.map((s, i) => (i ? s : { ...s, to: open })) }));
  let items: [label: string, menu: string][];
  if (pathname === '/') {
    items = [['Trang chủ', 'home'], [titles.exams, 'exams'], ['Chấm bài', 'trial'], [titles.news, 'news'], [titles.courses, 'courses'], ...(isStaff(role) ? [] : [['Liên hệ', 'contact'] as [string, string]]),
      role ? ['Tài khoản', 'account'] : ['Đăng nhập', 'login']];
  } else if (role && pathname === `/${role}`) {
    items = [...navItemsFor(role).map((n): [string, string] => [n.label, n.to]), ['Tài khoản của tôi', 'account']];
  } else return null;
  return items.map(([label, menu]) => ({ label, tours: under(menu) })).filter((m) => m.tours.length);
}

// Hướng dẫn mở từ trong hộp thoại đang điền: chỉ các ô của hộp đó, không mở/đóng/chuyển trang (giữ nguyên chữ đang gõ)
export function formTour(id: string): Tour | null {
  if (id === 'graded') return { id: 'form:graded', label: '', steps: GRADED_VIEW };
  const steps = id === 'course-new' ? COURSE_NEW : id === 'class-new' ? CLASS_NEW : id === 'hw-new' ? HW_NEW : id === 'online-lesson' ? ONLINE_LESSON
    : adminSteps(id); // hộp thoại ở trang quản trị: mã = đường dẫn trang
  const inside = steps.filter((s) => s.form).map(({ target, title, text }) => ({ target, title, text }));
  return inside.length ? { id: `form:${id}`, label: '', steps: inside } : null;
}

// Điền lớp / khóa / bài thật vào đường dẫn; tài khoản chưa có lớp hoặc bài tập → null
export const needsIds = (t: Tour) => t.steps.some((s) => /:(course|class|hw)\b/.test(s.to || ''));
// Bước cần ví dụ một lớp ("?lop=:class") mà tài khoản chưa có lớp → bỏ riêng bước đó
export function withIds(tour: Tour, ids: TourIds): Tour | null {
  const t = { ...tour, steps: tour.steps.filter((s) => ids.class != null || !s.to?.includes('?lop=:class')) };
  let ok = true;
  const steps = t.steps.map((s) => (s.to ? { ...s, to: s.to.replace(/:(course|class|hw)\b/g, (_, k: keyof TourIds) => { if (ids[k] == null) ok = false; return String(ids[k]); }) } : s));
  return ok ? { ...t, steps } : null;
}
