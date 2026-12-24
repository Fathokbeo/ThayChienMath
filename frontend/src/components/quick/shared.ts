import api from '../../lib/api';
import { ACCEPT_DOCS, ACCEPT_FILES, errData, errMsg, fmtScore, trialFile } from '../trial/shared';

export { ACCEPT_DOCS, ACCEPT_FILES, errData, errMsg, fmtScore, trialFile };

// Kiểu dữ liệu API /api/quick-grading (theo quick-contract.md)

export type SplitStatus = 'splitting' | 'done' | 'failed' | null;
export type GradingStatus = 'queued' | 'grading' | 'done' | 'failed' | 'quota' | null;

export type QuickQuota = {
  quota: number | null;
  used: number;
  remaining: number | null;
  vip: boolean;
};

export type QuickBatch = {
  id: number;
  title: string;
  max_score: number;
  note: string | null;
  pdf_file: string | null;
  pdf_name: string | null;
  answer_file: string;
  answer_name: string | null;
  created_at: string;
  pending_files: number;
  split_status: SplitStatus;
  split_error: string | null;
  split_done: number | null;
  split_total: number | null;
  student_count: number;
  graded_count: number;
  active_count: number;
  failed_count: number;
  locked_count?: number;
  avg_score: number | null;
};

export type QuickSubmission = {
  id: number;
  student_id: number;
  student_name: string;
  class_read: string | null;
  name_conf: number | null;
  name_uncertain: boolean;
  files: string[];
  score: number | null;
  feedback: string | null;
  feedback_custom?: 0 | 1 | null;
  grading_details: string | null;
  grading_status: GradingStatus;
  grading_error: string | null;
  graded_at: string | null;
  marked_files: string[];
};

export type QuickBatchDetail = QuickBatch & {
  submissions: QuickSubmission[];
  ai_ready: boolean;
  quota?: QuickQuota | null;
};

export const isQuotaError = (e: unknown) => errData(e).code === 'QUOTA_EXCEEDED';

// Bỏ dấu tiếng Việt để tìm kiếm không phân biệt dấu/hoa thường
export const foldText = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

export const isPdfName = (name: string) => name.split('?')[0].toLowerCase().endsWith('.pdf');

export const fmtDate = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

// Bài cần giáo viên xem lại: tên chưa chắc, chấm lỗi, hoặc nhận xét nhắc "GV xem lại"
export function needsReview(sub: QuickSubmission): boolean {
  if (sub.name_uncertain) return true;
  if (sub.grading_status === 'failed') return true;
  if (sub.feedback && foldText(sub.feedback).includes('gv xem lai')) return true;
  return false;
}

// Bài chưa có điểm và không đang trong hàng đợi chấm
export function isUngraded(sub: QuickSubmission): boolean {
  return sub.score == null && sub.grading_status !== 'queued' && sub.grading_status !== 'grading';
}

// ── Nén ảnh ở trình duyệt trước khi tải lên ──
const MAX_EDGE = 2200;
const COMPRESS_THRESHOLD = 1.2 * 1024 * 1024; // < 1.2MB giữ nguyên file gốc
const JPEG_QUALITY = 0.85;

export async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.size < COMPRESS_THRESHOLD) return file;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { width, height } = bitmap;
    const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name, { type: 'image/jpeg', lastModified: file.lastModified });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}

// Chia danh sách file thành từng gói ≤ 10 ảnh (đúng thứ tự chọn); PDF gửi riêng từng file
export function buildUploadBatches(files: File[], maxImagesPerBatch = 10): File[][] {
  const batches: File[][] = [];
  let cur: File[] = [];
  for (const f of files) {
    const isPdf = f.type === 'application/pdf' || isPdfName(f.name);
    if (isPdf) {
      if (cur.length > 0) { batches.push(cur); cur = []; }
      batches.push([f]);
    } else {
      cur.push(f);
      if (cur.length >= maxImagesPerBatch) {
        batches.push(cur);
        cur = [];
      }
    }
  }
  if (cur.length > 0) batches.push(cur);
  return batches;
}

export type UploadProgress = {
  doneFiles: number;
  totalFiles: number;
  batchIdx: number;
  totalBatches: number;
};

export class BatchUploadError extends Error {
  failedBatchIdx: number;
  causeErr: unknown;
  constructor(failedBatchIdx: number, causeErr: unknown) {
    super(errMsg(causeErr, 'Tải ảnh thất bại'));
    this.failedBatchIdx = failedBatchIdx;
    this.causeErr = causeErr;
  }
}

// Gửi tuần tự từng gói từ startBatchIdx; lỗi giữa chừng trả về vị trí gói lỗi để bấm "Tải tiếp"
export async function uploadQuickPages(
  batchId: number,
  batches: File[][],
  startBatchIdx: number,
  onProgress?: (p: UploadProgress) => void,
): Promise<void> {
  const totalFiles = batches.reduce((s, b) => s + b.length, 0);
  let doneFiles = batches.slice(0, startBatchIdx).reduce((s, b) => s + b.length, 0);
  onProgress?.({ doneFiles, totalFiles, batchIdx: startBatchIdx, totalBatches: batches.length });

  for (let i = startBatchIdx; i < batches.length; i++) {
    const group = batches[i];
    try {
      const fd = new FormData();
      for (const f of group) {
        const ready = await compressImage(f);
        fd.append('files', ready, ready.name);
      }
      await api.post(`/quick-grading/${batchId}/files`, fd);
      doneFiles += group.length;
      onProgress?.({ doneFiles, totalFiles, batchIdx: i + 1, totalBatches: batches.length });
    } catch (err) {
      throw new BatchUploadError(i, err);
    }
  }
}
