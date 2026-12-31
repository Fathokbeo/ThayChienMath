import type { TourStep } from './tours';

const T = (x: string) => `[data-tour="${x}"]`;

export const ADMIN_PAGES: { path: string; label: string; steps: TourStep[] }[] = [
  {
    path: '/admin',
    label: 'Tổng quan',
    steps: [
      {
        target: T('ad-dash-newreg'),
        title: 'Đơn đăng ký mới',
        text: 'Có phụ huynh vừa đăng ký thì ô này hiện lên. Bấm vào để xem và gọi xác nhận.',
      },
      {
        target: T('ad-dash-stats'),
        title: 'Số liệu trung tâm',
        text: 'Tổng số học sinh, giáo viên, khóa học, lớp học, bài tập và bài nộp. Bấm vào thẻ có liên kết để mở danh sách.',
      },
      {
        target: T('ad-dash-shortcuts'),
        title: 'Quản trị nhanh',
        text: 'Lối tắt tới các mục hay dùng: Đăng ký & Thanh toán, Khóa học, Trang web và Tài khoản.',
      },
      {
        target: T('ad-dash-ai'),
        title: 'Chi phí AI chấm bài',
        text: 'Theo dõi tiền AI trong tháng, đổi trần ngân sách, cài khóa API Claude, chọn model và bật chấm theo lô.',
      },
      {
        target: T('ad-dash-trial'),
        title: 'Lượt AI chấm dùng thử',
        text: 'Đặt số lượt miễn phí cho tài khoản thường và mức tối thiểu của VIP, rồi bấm Lưu.',
      },
      {
        target: T('ad-dash-plans'),
        title: 'Sửa nhanh từng gói VIP',
        text: 'Đổi lượt AI chấm, lượt tải file Word và giá của từng gói, rồi bấm Lưu các gói. Giá mới hiện ngay cho khách.',
      },
      {
        target: T('ad-dash-trial-users'),
        title: 'Người đã dùng thử',
        text: 'Xem mỗi người đã dùng bao nhiêu lượt. Sửa số lượt hoặc đặt lại về 0 khi cần cho thêm.',
      },
      {
        target: T('pg-th-classes'),
        title: 'Các lớp học',
        text: 'Sĩ số, số bài tập, điểm trung bình tháng và hạn gần nhất của từng lớp. Bấm vào lớp để mở.',
      },
    ],
  },
  {
    path: '/admin/registrations',
    label: 'Đăng ký học',
    steps: [
      {
        target: T('ad-reg-tabs'),
        title: 'Ba mục quản lý đăng ký',
        text: 'Chuyển giữa Đơn đăng ký, Ca thi thử đầu vào và Biểu mẫu đăng ký khách điền ở trang chủ.',
      },
      {
        press: T('ad-reg-tab-regs'),
        target: T('ad-reg-filter'),
        title: 'Lọc theo trạng thái',
        text: 'Lọc đơn theo Tất cả, Mới, Đã liên hệ, Đã xếp lớp hoặc Hủy để theo dõi tiến độ xử lý.',
      },
      {
        press: T('ad-reg-tab-regs'),
        target: T('ad-reg-first'),
        title: 'Xử lý từng đơn',
        text: 'Xem thông tin học sinh, bấm số điện thoại để gọi, đổi trạng thái và ghi chú nội bộ ngay trên thẻ.',
      },
      {
        press: T('ad-reg-tab-regs'),
        target: T('ad-reg-status'),
        title: 'Xử lý đơn',
        text: 'Đổi trạng thái (Mới, Đã liên hệ, Đã xếp lớp, Hủy) và ghi chú nội bộ. Phụ huynh không thấy ghi chú này.',
      },
      {
        press: T('ad-reg-tab-slots'),
        target: T('ad-reg-slot-first'),
        title: 'Một ca thi thử',
        text: 'Xem số chỗ đã đăng ký. Ba nút bên phải để ẩn, sửa hoặc xóa ca này.',
      },
      {
        press: T('ad-reg-tab-slots'),
        target: T('ad-reg-slot-add'),
        title: 'Thêm ca thi thử',
        text: 'Mở khung tạo lịch thi thử đầu vào để phụ huynh chọn trực tiếp khi đăng ký học.',
      },
      {
        press: T('ad-reg-tab-slots'),
        form: T('ad-reg-slot-add'),
        target: T('ad-reg-slot-time'),
        title: 'Ngày giờ thi',
        text: 'Chọn ngày và giờ bắt đầu ca thi thử. Đây là mục bắt buộc khi tạo ca thi.',
      },
      {
        press: T('ad-reg-tab-slots'),
        form: T('ad-reg-slot-add'),
        target: T('ad-reg-slot-place'),
        title: 'Địa điểm thi',
        text: 'Nhập cơ sở hoặc phòng thi (không bắt buộc) để phụ huynh biết nơi đưa con đến.',
      },
      {
        press: T('ad-reg-tab-slots'),
        form: T('ad-reg-slot-add'),
        target: T('ad-reg-slot-cap'),
        title: 'Số chỗ tối đa',
        text: 'Giới hạn số học sinh đăng ký ca này. Để trống nếu không giới hạn số chỗ.',
      },
      {
        press: T('ad-reg-tab-form'),
        target: T('ad-reg-form'),
        title: 'Biểu mẫu đăng ký',
        text: 'Thêm, sửa, ẩn, kéo đổi thứ tự câu hỏi trên form đăng ký, bấm Xem trước rồi Lưu biểu mẫu.',
      },
    ],
  },
  {
    path: '/admin/payments',
    label: 'Thanh toán & VIP',
    steps: [
      {
        target: T('ad-pay-switch'),
        title: 'Bật hoặc tắt thanh toán',
        text: 'Bật khi đã nhập đủ thông tin tài khoản nhận tiền. Xem nhanh số đơn và tổng thu trong tháng.',
      },
      {
        target: T('ad-pay-bank'),
        title: 'Tài khoản nhận tiền',
        text: 'Chọn ngân hàng, nhập số tài khoản, tên chủ tài khoản viết hoa không dấu và quét mã QR thử trước khi lưu.',
      },
      {
        target: T('ad-pay-vip'),
        title: 'Cấu hình gói VIP',
        text: 'Thêm, sửa hoặc xóa gói VIP: đặt tên gói, giá, số ngày, lượt tải Word và lượt chấm bài.',
      },
      {
        target: T('ad-pay-webhook'),
        title: 'Tự xác nhận khi tiền về',
        text: 'Sao chép địa chỉ webhook và khóa bí mật dán vào dịch vụ ngân hàng (SePay, Casso) để hệ thống tự khớp đơn.',
      },
      {
        target: T('ad-pay-orders'),
        title: 'Đơn thanh toán',
        text: 'Lọc đơn theo trạng thái, bấm Xác nhận nếu đã thấy tiền về trong sao kê hoặc hủy đơn đang chờ.',
      },
    ],
  },
  {
    path: '/admin/courses',
    label: 'Khóa học',
    steps: [
      {
        target: T('ad-course-create'),
        title: 'Tạo khóa học',
        text: 'Bấm để mở hộp thoại tạo khóa học mới cho trung tâm.',
      },
      {
        form: T('ad-course-create'),
        target: T('ad-course-form-title'),
        title: 'Tiêu đề khóa học',
        text: 'Nhập tên khóa học (bắt buộc). Tên này hiện trên trang chủ và dùng để gợi ý theo lớp.',
      },
      {
        form: T('ad-course-create'),
        target: T('ad-course-form-type'),
        title: 'Loại khóa học',
        text: 'Offline: chia lớp, có bài giảng và bài tập. Online: không chia lớp, chỉ có chương và bài học, mỗi bài thêm được nhiều file và một video.',
      },
      {
        form: T('ad-course-create'),
        target: T('ad-course-form-price'),
        title: 'Học phí và hiển thị',
        text: 'Nhập học phí hiện ở trang chủ (để trống hiện Liên hệ), chọn nhận đăng ký và hiện ở trang chủ. Bật bán qua QR thì khách trả tiền xong tự vào khóa, khóa offline tự vào lớp.',
      },
      {
        form: T('ad-course-create'),
        target: T('ad-course-form-teacher'),
        title: 'Giáo viên phụ trách',
        text: 'Chọn giáo viên quản lý khóa học này hoặc để trống nếu admin tự quản lý.',
      },
      {
        form: T('ad-course-create'),
        target: T('ad-course-form-thumb'),
        title: 'Ảnh đại diện',
        text: 'Bấm vào khung để chọn ảnh bìa hiển thị trên thẻ khóa học.',
      },
      {
        target: T('ad-course-classes'),
        title: 'Mở danh sách lớp',
        text: 'Bấm Lớp học để vào trang quản lý các lớp học bên trong khóa này.',
      },
      {
        target: T('ad-course-home'),
        title: 'Ẩn hoặc hiện trang chủ',
        text: 'Bấm biểu tượng ngôi nhà để bật hoặc tắt nhanh việc hiển thị khóa học ở trang chủ.',
      },
      {
        target: T('ad-course-edit'),
        title: 'Sửa khóa học',
        text: 'Bấm biểu tượng bút để chỉnh sửa thông tin, học phí, giáo viên phụ trách hoặc ảnh đại diện.',
      },
    ],
  },
  {
    path: '/admin/courses/:id',
    label: 'Lớp trong khóa học',
    steps: [
      {
        target: T('ad-class-add'),
        title: 'Thêm lớp học',
        text: 'Bấm để tạo một lớp học mới thuộc khóa học hiện tại.',
      },
      {
        form: T('ad-class-add'),
        target: T('ad-class-form-title'),
        title: 'Tên lớp học',
        text: 'Nhập tên lớp (bắt buộc), ví dụ Lớp Toán 8A.',
      },
      {
        form: T('ad-class-add'),
        target: T('ad-class-form-schedule'),
        title: 'Lịch học',
        text: 'Ghi khung giờ học của lớp (không bắt buộc), ví dụ T3–T5 18h–19h30.',
      },
      {
        form: T('ad-class-add'),
        target: T('ad-class-form-cap'),
        title: 'Sĩ số và mua online',
        text: 'Đặt sĩ số tối đa (để trống là không giới hạn). Nhận mua online: lớp này nhận học sinh mua khóa qua QR.',
      },
      {
        form: T('ad-class-add'),
        target: T('ad-class-form-teacher'),
        title: 'Giáo viên phụ trách',
        text: 'Lớp mới tự động do giáo viên phụ trách khóa học này quản lý.',
      },
      {
        target: T('ad-class-first'),
        title: 'Thẻ lớp học',
        text: 'Xem sĩ số, số bài giảng, lịch học; bấm Chi tiết để vào lớp hoặc dùng nút sửa, xóa bên cạnh.',
      },
    ],
  },
  {
    path: '/admin/exams',
    label: 'Đề thi',
    steps: [
      {
        target: T('ad-exam-structure'),
        title: 'Cấu trúc kho đề',
        text: 'Bấm để mở rộng và chỉnh danh sách lớp, loại đề và các mục hiện trên thanh menu đề ở trang chủ.',
      },
      {
        target: T('exam-create'),
        title: 'Đăng đề mới',
        text: 'Bấm để mở hộp thoại đăng đề thi PDF, Word hoặc PowerPoint lên kho đề.',
      },
      {
        form: T('exam-create'),
        target: T('ad-exam-form-title'),
        title: 'Tên đề thi',
        text: 'Nhập tên đề (bắt buộc), nên ghi rõ môn, lớp, kỳ thi và năm học để dễ tìm.',
      },
      {
        form: T('exam-create'),
        target: T('ad-exam-form-grade'),
        title: 'Lớp, loại đề, ngày đăng',
        text: 'Chọn lớp, loại đề để phân loại vào đúng mục trên thanh menu và đặt ngày đăng.',
      },
      {
        form: T('exam-create'),
        target: T('ad-exam-form-files'),
        title: 'File PDF và Word/PPT',
        text: 'Tải ít nhất một file: bản PDF để xem trực tiếp trên web, bản Word hoặc PowerPoint để tải về.',
      },
      {
        form: T('exam-create'),
        target: T('ad-exam-form-access'),
        title: 'Quyền tải từng bản',
        text: 'Chọn ai được tải bản PDF và Word/PowerPoint: Chỉ xem, miễn phí, VIP hoặc bán lẻ kèm giá.',
      },
      {
        target: '.exam-menu',
        title: 'Lọc theo lớp và loại đề',
        text: 'Chọn lớp rồi loại đề để xem hoặc đăng đề đúng chỗ. Bấm Tất cả để bỏ lọc.',
      },
      {
        target: T('ad-exam-list'),
        title: 'Danh sách đề thi',
        text: 'Xem đề theo bộ lọc, bấm tên để mở xem trước, hoặc dùng nút ẩn/hiện, sửa và xóa ở bên phải.',
      },
    ],
  },
  {
    path: '/admin/content',
    label: 'Tin tức',
    steps: [
      {
        target: T('ad-news-new'),
        title: 'Viết bài mới',
        text: 'Mở trang soạn thảo để đăng tin tức mới lên trang chủ và mục Tin tức.',
      },
      {
        target: T('ad-news-first'),
        title: 'Quản lý bài viết',
        text: 'Bấm tiêu đề hoặc nút bút để sửa bài, nút con mắt để ẩn/hiện bài, nút thùng rác để xóa.',
      },
    ],
  },
  {
    path: '/admin/news/:id',
    label: 'Viết bài',
    steps: [
      {
        target: T('ad-news-title'),
        title: 'Tiêu đề bài viết',
        text: 'Nhập tiêu đề bài (bắt buộc). Ngay bên dưới có ô nhập tóm tắt hiện ở đầu bài và thẻ tin.',
      },
      {
        target: T('ad-news-cover'),
        title: 'Ảnh bìa đầu bài',
        text: 'Bấm vào khung để chọn hoặc đổi ảnh bìa hiện ở đầu bài và trên thẻ tin trang chủ.',
      },
      {
        target: T('ad-news-video'),
        title: 'Video đầu bài',
        text: 'Không bắt buộc. Dán link YouTube/Vimeo hoặc tải video từ máy để hiện thay ảnh bìa ở đầu bài.',
      },
      {
        target: '.rte',
        title: 'Khung soạn nội dung',
        text: 'Soạn nội dung bài, định dạng chữ, thêm tiêu đề phụ, danh sách, chèn ảnh hoặc video vào giữa bài.',
      },
      {
        target: T('ad-news-active'),
        title: 'Hiện hoặc ẩn bài',
        text: 'Bấm để ẩn bài khỏi trang ngoài khi chưa muốn cho xem, bấm lại để hiện.',
      },
      {
        target: T('ad-news-save'),
        title: 'Lưu hoặc đăng bài',
        text: 'Bấm để đăng bài mới hoặc lưu thay đổi. Có thể chọn ngày đăng và chế độ Đang hiện/Đang ẩn bên cạnh.',
      },
    ],
  },
  {
    path: '/admin/ads',
    label: 'Ảnh quảng cáo',
    steps: [
      {
        target: T('ad-ads-place'),
        title: 'Chọn vị trí hiển thị',
        text: 'Chuyển giữa ảnh quảng cáo Trang chủ (tỉ lệ 3:1) và ảnh trung tâm cột trái Trang đăng nhập.',
      },
      {
        target: T('ad-ads-add'),
        title: 'Thêm ảnh mới',
        text: 'Mở hộp thoại tải ảnh quảng cáo hoặc ảnh trung tâm cho vị trí đang chọn.',
      },
      {
        form: T('ad-ads-add'),
        target: T('ad-ads-form-image'),
        title: 'Chọn ảnh tải lên',
        text: 'Kéo thả hoặc bấm để chọn file ảnh (bắt buộc khi thêm mới) theo đúng kích thước gợi ý.',
      },
      {
        form: T('ad-ads-add'),
        target: T('ad-ads-form-title'),
        title: 'Tiêu đề và đường dẫn',
        text: 'Nhập tiêu đề hoặc chú thích hiện trên ảnh. Ở tab Trang chủ có thêm ô gắn link khi bấm vào.',
      },
      {
        form: T('ad-ads-add'),
        target: T('ad-ads-form-order'),
        title: 'Thứ tự hiển thị',
        text: 'Nhập số thứ tự để sắp xếp ảnh nào hiện trước khi trượt quảng cáo.',
      },
      {
        target: T('ad-ads-first'),
        title: 'Quản lý từng ảnh',
        text: 'Xem thứ tự hiển thị và dùng các nút bên dưới để ẩn/hiện, sửa thông tin hoặc xóa ảnh.',
      },
    ],
  },
  {
    path: '/admin/info',
    label: 'Thông tin trang',
    steps: [
      {
        target: T('ad-info-home'),
        title: 'Thông tin trang chủ',
        text: 'Sửa tên thương hiệu, tiêu đề trang chủ và khẩu hiệu hiển thị ở thanh trên cùng và trang đăng nhập.',
      },
      {
        target: T('ad-info-sections'),
        title: 'Tên các mục trang chủ',
        text: 'Đổi tên và dòng mô tả cho 3 mục trên trang chủ: Đề và chuyên môn, Tin tức, Các khóa học.',
      },
      {
        target: T('ad-info-contact'),
        title: 'Thông tin liên hệ',
        text: 'Điền địa chỉ, email, giờ học, Facebook và Điện thoại. Số Điện thoại ở đây hiện ở nút gọi hỗ trợ trên mọi trang.',
      },
      {
        target: T('ad-info-parent'),
        title: 'Liên hệ phụ huynh',
        text: 'Nhập SĐT liên hệ riêng cho trang lớp học của phụ huynh. Để trống sẽ dùng số Điện thoại ở trên.',
      },
      {
        target: T('ad-info-save'),
        title: 'Lưu thông tin',
        text: 'Bấm để lưu toàn bộ thay đổi và cập nhật ngay lên trang chủ cùng các trang khác.',
      },
    ],
  },
  {
    path: '/admin/users',
    label: 'Tài khoản',
    steps: [
      {
        target: T('ad-user-create'),
        title: 'Tạo tài khoản mới',
        text: 'Bấm để mở hộp thoại cấp tài khoản học sinh hoặc giáo viên mới.',
      },
      {
        form: T('ad-user-create'),
        target: T('ad-user-form-role'),
        title: 'Chọn vai trò',
        text: 'Chọn tạo tài khoản Học sinh hoặc Giáo viên.',
      },
      {
        form: T('ad-user-create'),
        target: T('ad-user-form-name'),
        title: 'Họ và tên',
        text: 'Nhập họ tên đầy đủ của người dùng (bắt buộc).',
      },
      {
        form: T('ad-user-create'),
        target: T('ad-user-form-username'),
        title: 'Tên đăng nhập',
        text: 'Nhập tên đăng nhập không dấu, không khoảng trắng (bắt buộc).',
      },
      {
        form: T('ad-user-create'),
        target: T('ad-user-form-password'),
        title: 'Mật khẩu và SĐT',
        text: 'Nhập mật khẩu ban đầu (bắt buộc). Ô bên dưới dùng để lưu số điện thoại liên hệ.',
      },
      {
        target: T('ad-user-filters'),
        title: 'Tìm kiếm và bộ lọc',
        text: 'Gõ tên hoặc tên đăng nhập để tìm nhanh, lọc theo vai trò hoặc lọc học sinh theo từng lớp.',
      },
      {
        target: T('ad-user-showpw'),
        title: 'Hiện hoặc ẩn mật khẩu',
        text: 'Bấm để hiện hoặc ẩn mật khẩu của tất cả tài khoản trong bảng cùng lúc.',
      },
      {
        target: T('ad-user-table'),
        title: 'Bảng tài khoản',
        text: 'Xem danh sách, tích chọn nhiều dòng để xóa hàng loạt, hoặc bấm sửa, vô hiệu hóa và xóa từng dòng.',
      },
    ],
  },
];
