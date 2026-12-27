// Nội dung hướng dẫn dùng web (xem components/guide/TourOverlay.tsx) — mỗi bước làm sáng một ô/nút.
// target: CSS selector; mảng = thử lần lượt, lấy phần tử đang HIỂN THỊ đầu tiên. Không có target = hộp giữa màn hình.
// to: trang phải mở trước khi hiện bước (không có = giữ trang hiện tại).
export type TourStep = { target?: string | string[]; to?: string; title: string; text: string };
export type Tour = { steps: TourStep[]; remember: boolean }; // remember: hướng dẫn chính của vai trò → đóng lại thì ghi nhớ

// Vai trò tự mở hướng dẫn ở lần vào đầu tiên
export const AUTO_ROLES = ['teacher', 'student', 'parent'];

const T = (x: string) => `[data-tour="${x}"]`;

const DOCK: TourStep = {
  target: T('guide-dock'),
  title: 'Cần xem lại hoặc cần hỗ trợ?',
  text: 'Bấm Hướng dẫn để xem lại từ đầu, hoặc bấm số điện thoại để gọi trung tâm.',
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
  { to: '/teacher/courses', target: T('course-create'), title: 'Khóa học và lớp', text: 'Tạo khóa học, rồi thêm lớp, học sinh, bài giảng và bài tập vào trong.' },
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

// Admin: chỉ đưa về /admin khi đang ở ngoài khu quản trị — trong khu quản trị thì giữ nguyên trang (để không mất bài đang soạn)
function adminSteps(pathname: string): TourStep[] {
  const steps: TourStep[] = [
    { target: T('nav:/admin/registrations'), title: 'Đăng ký & Thanh toán', text: 'Đơn đăng ký học, ca thi thử, đơn mua và gói VIP.' },
    { target: T('nav:/admin/courses'), title: 'Khóa học', text: 'Tạo khóa học, lớp học và phân công giáo viên.' },
    { target: T('nav:/admin/exams'), title: 'Trang web', text: 'Đề thi, tin tức, ảnh quảng cáo và thông tin liên hệ. Số điện thoại hỗ trợ sửa ở mục Thông tin trang.' },
    { target: [T('nav:/admin/users'), T('more')], title: 'Tài khoản', text: 'Tạo, sửa, khóa tài khoản giáo viên, học sinh và phụ huynh.' },
    { target: T('search'), title: 'Tìm nhanh', text: 'Gõ tên trang hoặc tên người để mở ngay.' },
    { target: T('guide-help'), title: 'Xem lại hướng dẫn', text: 'Bấm nút này bất cứ lúc nào để xem lại.' },
  ];
  if (!pathname.startsWith('/admin')) steps[0] = { ...steps[0], to: '/admin' };
  return steps;
}

// Khách (đã đăng ký) và người chưa đăng nhập: mọi bước ở trang chủ
function publicSteps(role: string | undefined): TourStep[] {
  const steps: TourStep[] = [
    { target: ['.xs-bar', '.xs-icon-btn'], title: 'Tìm đề', text: 'Gõ tên đề, lớp hoặc chủ đề để tìm nhanh trong kho đề.' },
    { target: '.exam-menu-bar', title: 'Kho đề theo lớp', text: 'Chọn lớp rồi chọn loại đề để xem và tải về.' },
    { target: T('exam-grading'), title: 'Chấm thử bằng AI', text: 'Tải đáp án và bài làm lên, AI chấm điểm, sửa bút đỏ và viết nhận xét.' },
    { target: '#khoa-hoc h2', title: 'Khóa học', text: 'Xem các khóa đang mở và gửi đăng ký học.' },
  ];
  if (!role) steps.push({ target: T('pub-login'), title: 'Đăng nhập', text: 'Học sinh, phụ huynh và giáo viên dùng tài khoản trung tâm cấp. Khách có thể đăng ký miễn phí.' });
  else steps.push({ target: T('pub-account'), title: 'Tài khoản của bạn', text: 'Xem đề đã tải, đổi mật khẩu và thông tin cá nhân.' });
  return [...steps.map((s) => ({ ...s, to: '/' })), DOCK];
}

// Chọn hướng dẫn theo trang đang mở (các trang có ô nhập/tải file: không chuyển trang) rồi theo vai trò
export function tourFor(role: string | undefined, pathname: string): Tour {
  if (pathname === '/login') return { remember: false, steps: [
    { target: T('login-form'), title: 'Đăng nhập', text: 'Nhập tên đăng nhập và mật khẩu trung tâm cấp. Phụ huynh dùng tên đăng nhập của con kèm mật khẩu phụ huynh.' },
    { target: T('login-register'), title: 'Chưa có tài khoản?', text: 'Đăng ký miễn phí để lưu đề, tải đề và chấm thử bài bằng AI.' },
    DOCK,
  ] };
  if (pathname === '/dang-ky') return { remember: false, steps: [
    { target: 'form', title: 'Tạo tài khoản miễn phí', text: 'Điền họ tên, email và mật khẩu từ 6 ký tự. Email chính là tên đăng nhập.' },
    DOCK,
  ] };
  if (pathname.startsWith('/cham-thu')) return { remember: false, steps: [
    { target: '.trial-tabs', title: 'Các mục chấm thử', text: 'Chấm nhanh cả lớp, chấm từng đề, sửa bút đỏ, viết nhận xét và soạn bài tập riêng cho từng em.' },
    ...QUICK,
    DOCK,
  ] };
  if (pathname === '/teacher/homework/cham-nhanh') return { remember: false, steps: [...QUICK, DOCK] };

  const remember = !!role && AUTO_ROLES.includes(role);
  switch (role) {
    case 'teacher': return { remember, steps: TEACHER };
    case 'student': return { remember, steps: STUDENT };
    case 'parent': return { remember, steps: PARENT };
    case 'admin': return { remember, steps: adminSteps(pathname) };
    default: return { remember, steps: publicSteps(role) };
  }
}
