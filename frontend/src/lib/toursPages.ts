import type { TourStep } from './tours';

const T = (x: string) => `[data-tour="${x}"]`;

export const TEACHER_HOME: TourStep[] = [
  {
    target: T('pg-th-today'),
    title: 'Hôm nay',
    text: 'Các bài tập có hạn nộp trong ngày, tiến độ đã nộp và số bài chờ chấm. Bấm vào bài để mở chi tiết.',
  },
  {
    target: T('pg-th-upcoming'),
    title: 'Sắp đến hạn',
    text: 'Các bài tập có hạn từ ngày mai trở đi kèm số học sinh đã nộp. Bấm vào bài để xem chi tiết.',
  },
  {
    target: T('pg-th-classes'),
    title: 'Lớp học',
    text: 'Danh sách lớp đang dạy cùng sĩ số, điểm trung bình tháng và số bài chờ chấm. Bấm để vào lớp.',
  },
  {
    target: T('pg-th-courses'),
    title: 'Khóa học của tôi',
    text: 'Các khóa học của bạn kèm nút Tạo khóa học. Bấm vào từng khóa để xem và quản lý lớp bên trong.',
  },
];

export const QUICK_DETAIL: TourStep[] = [
  {
    target: T('pg-qd-tabs'),
    title: 'Các mục xem kết quả',
    text: 'Chuyển giữa Tất cả, Cần xem lại, Chưa chấm, Nhận xét và Thống kê của đợt chấm này.',
  },
  {
    press: T('pg-qd-tab-all'),
    target: T('pg-qd-table'),
    title: 'Bảng điểm học sinh',
    text: 'Hiển thị từng học sinh với trạng thái chấm, file bài làm, điểm số và nhận xét.',
  },
  {
    press: T('pg-qd-tab-all'),
    target: '.quick-table tbody tr:first-child',
    title: 'Xem và sửa từng bài',
    text: 'Bấm Xem bài chấm hoặc Bài gốc để mở ảnh bài; dùng Sửa điểm, Chấm lại hay đổi tên ngay trên dòng.',
  },
  {
    target: T('pg-qd-tab-feedback'),
    title: 'Nhận xét',
    text: 'Xem bảng tổng hợp điểm và nhận xét cho từng học sinh, có thể tải file PDF.',
  },
  {
    target: T('pg-qd-tab-stats'),
    title: 'Thống kê',
    text: 'Xem phổ điểm, tỉ lệ đạt điểm theo từng câu và các lỗi sai thường gặp.',
  },
  {
    target: T('pg-qd-all-pdf'),
    title: 'Xem tất cả bài',
    text: 'Mở file PDF gộp toàn bộ bài làm của đợt chấm để xem liền mạch hoặc tải về.',
  },
  {
    target: T('pg-qd-excel'),
    title: 'Xuất Excel',
    text: 'Tải bảng điểm gồm họ tên, lớp, điểm và nhận xét của cả đợt về máy.',
  },
];

export const STUDENT_COURSE: TourStep[] = [
  {
    target: T('pg-sc-header'),
    title: 'Thông tin khóa học',
    text: 'Hiển thị tên khóa học, mô tả và số lớp em đang tham gia trong khóa này.',
  },
  {
    target: T('pg-sc-class'),
    title: 'Lớp học của em',
    text: 'Xem tên lớp, giáo viên phụ trách, thứ hạng, điểm trung bình và tiến độ nộp bài của em.',
  },
  {
    target: T('pg-sc-enter'),
    title: 'Vào lớp học',
    text: 'Bấm Vào lớp học để mở bài giảng, bài tập cần làm và bảng xếp hạng của lớp.',
  },
];

export const COURSE_PUBLIC: TourStep[] = [
  {
    target: T('pg-cp-info'),
    title: 'Thông tin khóa học',
    text: 'Hiển thị hình thức học (online hoặc trực tiếp), tên khóa, mô tả và mức học phí.',
  },
  {
    target: T('pg-cp-action'),
    title: 'Đăng ký hoặc liên hệ',
    text: 'Các nút của khóa này: gửi đăng ký học hoặc liên hệ trung tâm để được tư vấn.',
  },
  {
    target: T('pg-cp-class'),
    title: 'Lớp và nội dung học',
    text: 'Liệt kê từng lớp trong khóa, giáo viên phụ trách và danh sách các chương học.',
  },
];

export const NEWS_LIST: TourStep[] = [
  {
    target: '.news-featured',
    title: 'Tin mới nổi bật',
    text: 'Bài viết mới nhất của trung tâm. Bấm tiêu đề hoặc Đọc tiếp để mở bài; bài có video có thể phát ngay.',
  },
  {
    target: '.news-side',
    title: 'Các tin mới khác',
    text: 'Danh sách các bài viết tiếp theo. Bấm vào tiêu đề để đọc chi tiết.',
  },
  {
    target: '.news-card',
    title: 'Danh sách bài viết',
    text: 'Các tin tức và hoạt động cũ hơn xếp theo lưới. Bấm vào từng thẻ để xem bài.',
  },
];

export const NEWS_DETAIL: TourStep[] = [
  {
    target: '.article-title',
    title: 'Nội dung bài viết',
    text: 'Tiêu đề, ngày đăng, thời gian đọc ước tính và toàn bộ nội dung bài viết ở bên dưới.',
  },
  {
    target: T('pg-nd-copy'),
    title: 'Chép link',
    text: 'Bấm Chép link để sao chép đường dẫn bài viết này và gửi cho người khác.',
  },
  {
    target: T('pg-nd-related'),
    title: 'Tin khác',
    text: 'Các bài viết khác của trung tâm. Bấm vào thẻ bài để chuyển sang đọc.',
  },
];

export const PRIVACY: TourStep[] = [
  {
    target: T('pg-priv-title'),
    title: 'Chính sách bảo mật',
    text: 'Trình bày dữ liệu được thu thập, quyền ứng dụng, cách AI xử lý bài làm và thời gian lưu trữ.',
  },
  {
    target: '#xoa-du-lieu',
    title: 'Xóa tài khoản và dữ liệu',
    text: 'Hướng dẫn cách tự xóa tài khoản khách hoặc liên hệ trung tâm để xem, sửa và xóa dữ liệu.',
  },
];

export const TRIAL_TABS: Record<string, TourStep[]> = {
  'de-cham': [
    {
      target: T('pg-td-form'),
      title: 'Tạo đề chấm',
      text: 'Nhập tên đề, thang điểm và tải lên đủ File đề cùng File đáp án / barem để bắt đầu.',
    },
    {
      target: T('pg-td-command'),
      title: 'Câu lệnh cho AI',
      text: 'Dặn AI cách chấm, trừ điểm hoặc nhận xét; có thể áp dụng cho đề này hoặc mọi bài về sau.',
    },
    {
      target: T('pg-td-submit'),
      title: 'Tạo đề',
      text: 'Bấm Tạo đề để lưu đề vào danh sách, sau đó sang tab Chấm bút đỏ để tải bài làm.',
    },
    {
      target: T('pg-td-list'),
      title: 'Đề đã tạo',
      text: 'Xem các đề đã tải lên, số bài đã nộp, số bài đã chấm, mở lại file đề/đáp án hoặc xóa đề.',
    },
  ],
  'but-do': [
    {
      target: T('pg-tb-students'),
      title: 'Danh sách học sinh',
      text: 'Thêm tên học sinh từng người, dán nhiều dòng hoặc nhập từ Excel để thử chấm bài.',
    },
    {
      target: T('pg-tb-select'),
      title: 'Chọn đề chấm',
      text: 'Chọn một đề đã tạo ở tab Đề chấm để tải bài làm và chấm cho học sinh.',
    },
    {
      target: T('pg-tb-row'),
      title: 'Bài làm của học sinh',
      text: 'Mỗi dòng hiển thị trạng thái nộp, điểm số và các nút thao tác cho từng học sinh.',
    },
    {
      target: T('pg-tb-upload'),
      title: 'Tải bài làm',
      text: 'Chọn ảnh chụp hoặc file PDF bài làm của học sinh này (hoặc bấm Đổi bài để tải lại).',
    },
    {
      target: T('pg-tb-grade'),
      title: 'AI chấm',
      text: 'Bấm để AI chấm điểm, vẽ bút đỏ lên ảnh bài làm và viết nhận xét. Chấm xong bấm Xem bài chấm.',
    },
  ],
  'nhan-xet': [
    {
      target: T('pg-tf-select'),
      title: 'Chọn đề',
      text: 'Chọn đề muốn xem bảng nhận xét tổng hợp gửi phụ huynh.',
    },
    {
      target: '[data-tour="pg-tf-wrap"] > .card:nth-child(2)',
      title: 'Bảng nhận xét gửi phụ huynh',
      text: 'Hiển thị thống kê điểm, phổ điểm và nhận xét chi tiết theo từng học sinh của đề.',
    },
    {
      target: '[data-tour="pg-tf-wrap"] button[title*="PDF"]',
      title: 'Tải PDF',
      text: 'Xuất bảng nhận xét cả đề thành file PDF A4 để gửi phụ huynh.',
    },
  ],
  'bt-ca-nhan-hoa': [
    {
      target: T('pg-ts-select'),
      title: 'Chọn đề',
      text: 'Chọn đề đã có bài chấm để xem bài tập cá nhân hóa AI soạn cho từng học sinh.',
    },
    {
      target: T('pg-ts-student'),
      title: 'Bài tập theo học sinh',
      text: 'Mỗi thẻ hiển thị điểm và các câu luyện thêm ghép riêng theo những câu em làm sai.',
    },
    {
      target: '.supp-item',
      title: 'Câu hỏi và đáp án',
      text: 'Mỗi câu sai có bài luyện lại kèm mức độ; bấm Xem đáp án để xem đáp án và lời giải.',
    },
  ],
};
