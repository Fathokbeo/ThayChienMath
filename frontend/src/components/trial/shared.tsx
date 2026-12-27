import { fileUrl } from '../../lib/api';
import { toast } from '../Toast';
import type { SuppItem } from '../SupplementPanel';

// Kiểu dữ liệu & tiện ích dùng chung cho trang "Chấm bài AI — Dùng thử" (/cham-thu) — theo .delegate/trial-contract.md

export type TrialStatus = { linked: boolean; vip: boolean; is_admin: boolean; quota: number | null; used: number; remaining: number | null; ai_ready: boolean };

export type TrialAssignment = {
  id: number; title: string; max_score: number; note: string | null;
  pdf_file: string; pdf_name: string | null; answer_file: string; answer_name: string | null;
  created_at: string; submission_count: number; graded_count: number;
  supplement_status: 'none' | 'generating' | 'ready' | 'failed'; supplement_error: string | null;
};

export type TrialStudent = { id: number; full_name: string; sort_order: number };

export type TrialSubmission = {
  id: number; assignment_id: number; student_id: number; student_name: string; files: string[];
  score: number | null; feedback: string | null; feedback_custom?: 0 | 1 | null; grading_details: string | null;
  // 'grading' kéo dài tới khi AI chấm XONG và vẽ bút đỏ xong; vẽ lỗi → 'done' nhưng marked_files rỗng
  grading_status: 'grading' | 'done' | 'failed' | null; grading_error: string | null; graded_at: string | null;
  // Ảnh JPEG bài làm đã được AI sửa bút đỏ (mỗi trang 1 file) — ghép URL bằng trialFile()
  marked_files: string[];
};

export type TrialFeedback = {
  id: number; assignment_id: number; assignment_title: string; max_score: number; student_id: number; student_name: string;
  score: number | null; feedback: string | null; feedback_custom?: 0 | 1 | null; grading_details: string | null; graded_at: string | null; marked_files: string[];
};

// BT cá nhân hóa: AI tự soạn khi chấm bài đầu tiên của đề (miễn phí, dạng trộn, mỗi câu 3 câu)
export type TrialSuppItem = SuppItem & { source?: { question: string; status: string } };
export type TrialSupplementData = {
  supplement_status: TrialAssignment['supplement_status'] | null; supplement_error: string | null;
  supplement: { format: string; items: SuppItem[] } | null;
  students: { submission_id: number; student_name: string; score: number | null; max_score: number; items: TrialSuppItem[] }[];
};

// Ghép đường dẫn file đã tải lên của phần dùng thử
export const trialFile = (name: string) => fileUrl(`/uploads/trial/${name}`);

type ApiErr = { response?: { status?: number; data?: { message?: string; code?: string } } };
export const errData = (e: unknown) => (e as ApiErr)?.response?.data || {};
export const errMsg = (e: unknown, fallback = 'Có lỗi xảy ra, thử lại sau') => errData(e).message || fallback;

// Báo lỗi dễ hiểu theo mã lỗi của API dùng thử
export function toastTrialError(e: unknown, fallback?: string) {
  const { code, message } = errData(e);
  if (code === 'QUOTA_EXCEEDED') toast.error('Bạn đã dùng hết lượt chấm thử. Liên hệ trung tâm (hoặc nâng cấp VIP) để có thêm lượt.');
  else if (code === 'AI_OFF') toast.error('AI chấm bài đang tạm tắt — lượt của bạn không bị trừ. Vui lòng thử lại sau.');
  else if (code === 'GOOGLE_REQUIRED') toast.error('Cần liên kết tài khoản Google để dùng thử tính năng này.');
  else toast.error(message || fallback || 'Có lỗi xảy ra, thử lại sau');
  return code;
}

export const fmtScore = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('vi-VN', { maximumFractionDigits: 2 }));

export const ACCEPT_FILES = 'application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp';
export const ACCEPT_DOCS = `${ACCEPT_FILES},application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,.doc,.docx,.ppt,.pptx`;

export type TabProps = { status: TrialStatus; onStatus: (s: TrialStatus) => void };
