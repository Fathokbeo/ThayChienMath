// Kiểu dữ liệu + tiện ích dùng chung cho thanh toán QR, VIP và quyền tải file đề.

export const VIP_CHANGED = 'vip-changed'; // phát khi vừa thanh toán xong → nút mời nâng cấp VIP tự ẩn

export type AccessFlag = 'guest' | 'account' | 'student' | 'vip' | 'buy';
export type FileAccess = {
  has_file: boolean; allowed: boolean; via: string | null; flags: AccessFlag[]; price: number | null;
  base_price?: number | null; vip_price?: number | null;
  need_login?: boolean; vip_out_of_quota?: boolean; quota_left?: number;
};
export type VipPlan = { id: string; name: string; price: number; days: number; word_quota: number; grade_quota: number };
export type VipStatus = { vip: boolean; vip_until: string | null; word_quota: number; grade_left?: number | null };
export type PaymentOrder = {
  code: string; kind: 'vip' | 'file' | 'course'; title: string; amount: number; status: 'pending' | 'paid' | 'cancelled';
  exam_id?: number | null; file_kind?: 'pdf' | 'docx' | null; course_id?: number | null; class_id?: number | null;
  created_at: string; paid_at?: string | null;
  bank: { name: string; bin: string; account: string; account_name: string }; qr: string | null;
};
export type CourseOrderRequest = {
  kind: 'course';
  course_id: number;
  class_id?: number; // khóa chia lớp: lớp người mua chọn
};
export type OrderRequest =
  | { kind: 'vip'; plan_id: string }
  | { kind: 'file'; exam_id: number; file_kind: 'pdf' | 'docx' }
  | CourseOrderRequest;

export const ACCESS_OPTIONS: { value: AccessFlag; label: string; hint: string }[] = [
  { value: 'guest', label: 'Khách chưa đăng nhập', hint: 'Ai vào web cũng tải miễn phí, không cần tài khoản' },
  { value: 'account', label: 'Mọi tài khoản', hint: 'Ai đã đăng nhập (kể cả tài khoản khách) đều tải miễn phí' },
  { value: 'student', label: 'Học sinh trung tâm', hint: 'Tài khoản học sinh tải miễn phí' },
  { value: 'vip', label: 'Tài khoản VIP', hint: 'Tải khi đã mua gói VIP (file Word, PowerPoint trừ lượt tải của gói)' },
  { value: 'buy', label: 'Mua lẻ file này', hint: 'Ai muốn tải thì trả tiền riêng cho file này' },
];

// Học phí là ô chữ tự do ("299 000", "1 000 000 đ", "Liên hệ"…): toàn số thì viết thống nhất kiểu 299.000đ, còn lại giữ nguyên
export const priceDigits = (s: string | null | undefined) => (s && /^[\d.,\s]+(đ|d|vnđ|vnd)?$/i.test(s.trim()) ? Number(s.replace(/\D/g, '')) || null : null);
export const coursePrice = (s: string | null | undefined) => { const n = priceDigits(s); return n && n >= 1000 ? vnd(n) : (s || ''); };
export const vnd = (n: number | null | undefined) => (n == null ? '' : `${n.toLocaleString('vi-VN')}đ`);
export const parseFlags = (s?: string | null): AccessFlag[] => String(s || '').split(',').map((x) => x.trim()).filter(Boolean) as AccessFlag[];
export const fmtDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
