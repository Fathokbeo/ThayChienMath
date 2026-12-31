// File đính kèm bài giảng: lưu ở cột lessons.attachments dạng JSON.
// kind: 'doc' — tài liệu bài giảng | 'answer' — đáp án bài tập trên lớp.

export type LessonAttachment = { file: string; name: string; kind: string };

/** JSON (hoặc mảng/null/hỏng) → mảng file đính kèm. */
export function parseAttachments(raw: unknown): LessonAttachment[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw as LessonAttachment[];
  if (typeof raw !== 'string') return [];
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a : []; } catch { return []; }
}

/** File xem trực tiếp (PDF, ảnh). */
export const isViewableFile = (f: string) => /\.(pdf|jpe?g|png|webp)$/i.test(f);

/** File PDF. */
export const isPdfFile = (f: string) => /\.pdf$/i.test(f);

/** File ảnh (jpg, png, webp). */
export const isImageFile = (f: string) => /\.(jpe?g|png|webp)$/i.test(f);

/** File Word/PowerPoint xem được qua bản PDF xem trước ở backend. */
export const isOfficePreviewFile = (f: string) => /\.(docx?|pptx?)$/i.test(f);
