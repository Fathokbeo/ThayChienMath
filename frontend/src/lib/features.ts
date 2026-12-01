// Cờ bật/tắt tính năng đang làm dở — dựng sẵn giao diện nhưng CHƯA hiện cho người dùng.
//  - Bật cho mọi người khi build: đặt biến môi trường VITE_FEATURE_<TÊN>=1 (vd trong .env.production).
//  - Bật riêng trên 1 máy để xem thử: mở Console trình duyệt, chạy localStorage.setItem('ff:bo-tro', '1') rồi tải lại trang.
const env = import.meta.env as Record<string, string | undefined>;
const localOn = (key: string) => { try { return localStorage.getItem(`ff:${key}`) === '1'; } catch { return false; } };

export const FEATURES = {
  // Phần "BT bổ trợ" phía học sinh: câu luyện thêm ứng với những câu làm sai, sau khi bài được chấm.
  studentSupplement: env.VITE_FEATURE_STUDENT_SUPPLEMENT === '1' || localOn('bo-tro'),
};
