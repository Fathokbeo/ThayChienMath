import { parsePartsConfig } from './homeworkParts';

// Cột "Nhận xét tự luận" trong file Excel bảng điểm (bổ sung cạnh cột "Nhận xét" cũ, không thay nó).
// Chuẩn form, ngắn gọn: làm đủ & đúng → "Có làm, trình bày đầy đủ."; còn lại chỉ nêu câu nào
// làm thiếu / sai, KHÔNG nêu chi tiết lỗi. Nhận xét chi tiết học sinh thấy trên web giữ nguyên.

export type Detail = { question?: string; status?: string; comment?: string; points?: number; max_points?: number };

const OBJECTIVE_RE = /^(trắc nghiệm|đúng\/sai|trả lời ngắn)\b/i;
export const NOT_DONE_RE = /không làm|chưa làm|bỏ trống|để trống|bỏ qua|không có (bài|lời giải)|không thấy (bài|lời giải)|không trình bày/i;
const WRONG_RE = /\bsai\b|nhầm|không đúng|không chính xác/i;

export function parseDetails(raw: any): Detail[] {
  if (!raw) return [];
  try { const a = typeof raw === 'string' ? JSON.parse(raw) : raw; return Array.isArray(a) ? a : []; } catch { return []; }
}

// "Tự luận câu 2a" → "2a"; không có số câu → giữ tên câu (bỏ chữ "Tự luận")
export function questionLabel(q: string): string {
  const m = q.match(/câu\s*((?:[0-9]+|[IVX]+)[a-zđ]?(?:\s*[.,]\s*[0-9a-z]+)*)/i);
  if (m) return m[1].replace(/\s+/g, '');
  return q.replace(/tự\s*luận/i, '').replace(/[:\-–]/g, ' ').trim() || q;
}

const joinLabels = (labels: string[]) => [...new Set(labels)].join(', ');

type HwLike = { parts_config?: any; exam_type?: string };

// Bài có phần tự luận không (HSA không có; bài cũ không cấu hình phần = toàn bộ là tự luận)
export function homeworkHasEssay(hw: HwLike): boolean {
  if (hw.exam_type === 'hsa') return false;
  const cfg = parsePartsConfig(hw.parts_config);
  return cfg ? cfg.essay.enabled : true;
}

export function summarizeEssayFeedback(s: any, hw: HwLike): string {
  if (!s.submission_id) return 'Không nộp bài.';
  if (!homeworkHasEssay(hw)) return '';
  const cfg = parsePartsConfig(hw.parts_config);

  const score = s.score ?? s.best_score;
  const all = parseDetails(s.grading_details);
  const essay = all.filter((d) => {
    const q = String(d.question || '');
    return cfg ? /tự\s*luận/i.test(q) : !OBJECTIVE_RE.test(q);
  });

  if (essay.length === 0) {
    const hasFiles = !!(s.files || s.file_path);
    if (!hasFiles) return 'Không nộp bài làm tự luận.';
    return score === null || score === undefined ? 'Chưa chấm.' : 'Có làm.';
  }

  const missing: string[] = [];
  const wrong: string[] = [];
  essay.forEach((d) => {
    if (d.status === 'correct') return;
    const label = questionLabel(String(d.question || ''));
    const comment = String(d.comment || '');
    if (NOT_DONE_RE.test(comment)) missing.push(label);
    else if (d.status === 'wrong' || WRONG_RE.test(comment)) wrong.push(label);
    else missing.push(label); // đúng một phần, trình bày chưa đủ
  });

  if (missing.length === 0 && wrong.length === 0) return 'Có làm, trình bày đầy đủ.';
  const parts: string[] = [];
  if (missing.length) parts.push(`làm thiếu câu ${joinLabels(missing)}`);
  if (wrong.length) parts.push(`sai câu ${joinLabels(wrong)}`);
  const text = parts.join('; ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

// ── Nhận xét từng học sinh gửi phụ huynh (khối "Nhận xét" ở trang chi tiết bài tập) ──────────────
// Mỗi em đúng 3 ý: LÀM TỐT – CẦN SỬA – GỢI Ý, mỗi ý không quá 2 câu, kèm nhãn lỗi
// TT/KT/LL/YC/ĐK/BT. Không so sánh với bạn khác, không dùng từ chê bai.

export type ErrorTag = 'TT' | 'KT' | 'LL' | 'YC' | 'DK' | 'BT';

export const ERROR_TAGS: { key: ErrorTag; short: string; label: string }[] = [
  { key: 'TT', short: 'TT', label: 'tính toán' },
  { key: 'KT', short: 'KT', label: 'kiến thức' },
  { key: 'LL', short: 'LL', label: 'lập luận, trình bày' },
  { key: 'YC', short: 'YC', label: 'yêu cầu đề' },
  { key: 'DK', short: 'ĐK', label: 'điều kiện' },
  { key: 'BT', short: 'BT', label: 'bỏ trống' },
];

// Thứ tự dò: loại cụ thể trước, "lập luận, trình bày" (hay đi kèm mọi lỗi) sau cùng.
// BT (bỏ trống) nhận ra riêng bằng NOT_DONE_RE.
const TAG_RULES: { key: ErrorTag; re: RegExp; phrase: string; tip: string }[] = [
  { key: 'DK', re: /điều kiện|đkxđ|đk\b|đối chiếu|loại nghiệm|xác định/i, phrase: 'chưa đặt hoặc chưa đối chiếu điều kiện ở câu', tip: 'Luôn đặt điều kiện trước khi giải và đối chiếu kết quả với điều kiện.' },
  { key: 'YC', re: /đọc đề|hiểu sai đề|hiểu nhầm đề|nhầm đề|sai yêu cầu|không đúng yêu cầu|sót|kết luận|chưa trả lời/i, phrase: 'chưa làm đúng, đủ yêu cầu đề ở câu', tip: 'Đọc kĩ đề, gạch chân yêu cầu và trả lời đúng câu hỏi ở cuối bài.' },
  { key: 'KT', re: /kiến thức|định lý|định lí|công thức|tính chất|áp dụng sai|sai bản chất|khái niệm/i, phrase: 'dùng chưa đúng kiến thức ở câu', tip: 'Ôn lại công thức, định lí liên quan và làm thêm vài bài cùng dạng.' },
  { key: 'TT', re: /tính toán|tính sai|tính nhầm|sai số|sai dấu|nhầm dấu|biến đổi sai|sai phép|đáp số sai|kết quả sai/i, phrase: 'tính toán nhầm ở câu', tip: 'Tính chậm lại từng bước và thử lại kết quả trước khi ghi đáp số.' },
  { key: 'LL', re: /trình bày|lập luận|thiếu bước|thiếu lời giải|lời giải|hình vẽ|thiếu hình|chặt chẽ|căn cứ|sơ sài|giải thích|kí hiệu|ký hiệu|đơn vị/i, phrase: 'lập luận, trình bày chưa đủ ở câu', tip: 'Viết đủ từng bước và nêu rõ căn cứ cho mỗi bước biến đổi.' },
];
const BT_TIP = 'Hoàn thành các câu còn bỏ trống, câu nào chưa hiểu thì hỏi lại thầy cô.';

// Loại lỗi (theo nhãn) đọc từ lời giải thích của 1 câu / 1 bước; không nhận ra → null
export function errorTagOf(comment: string): ErrorTag | null {
  return TAG_RULES.find((r) => r.re.test(comment))?.key ?? null;
}

export const NO_KEY_RE = /chưa có đáp án/i;
const OBJ_PARTS: { re: RegExp; label: string }[] = [
  { re: /^trắc nghiệm/i, label: 'trắc nghiệm' },
  { re: /^đúng\/sai/i, label: 'Đúng/Sai' },
  { re: /^trả lời ngắn/i, label: 'trả lời ngắn' },
];

// Mức theo tỉ lệ điểm (thang 10: Tốt 8–10, Khá 6,5–7,75, Đạt 5–6,25, Chưa đạt dưới 5)
export const LEVELS = [
  { key: 'good', label: 'Tốt', min: 0.8 },
  { key: 'fair', label: 'Khá', min: 0.65 },
  { key: 'pass', label: 'Đạt', min: 0.5 },
  { key: 'low', label: 'Chưa đạt', min: 0 },
] as const;
export type Level = (typeof LEVELS)[number];
export const levelOf = (ratio: number): Level => LEVELS.find((l) => ratio >= l.min)!;

export type StudentReview =
  | { kind: 'missing' | 'pending'; text: string; tags: ErrorTag[] }
  | { kind: 'graded'; score: number; good: string; fix: string; tip: string; tags: ErrorTag[]; customFeedback?: string };

// Bỏ phần từ "Cần GV xem lại" trở đi (ghi chú nội bộ của giáo viên) khỏi nhận xét gửi phụ huynh
export function cleanCustomFeedback(raw: unknown): string {
  const text = String(raw || '');
  if (!text.trim()) return '';
  const idx = text.search(/cần\s+gv\s+xem\s+lại/i);
  const stripped = idx >= 0 ? text.slice(0, idx).replace(/[\s\-–—(]+$/, '') : text;
  return stripped.trim();
}

const cap = (t: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
const sentence = (t: string) => { const x = cap(t.trim()); return /[.!?…]$/.test(x) ? x : `${x}.`; };
// Tối đa 2 câu cho mỗi ý
const twoSentences = (t: string) => t.trim().split(/(?<=[.!?…])\s+/).slice(0, 2).join(' ');
// Liệt kê số câu, dài quá thì rút gọn
const listLabels = (labels: string[], limit = 8) => {
  const u = [...new Set(labels)];
  return u.length > limit ? `${u.slice(0, limit).join(', ')}…` : u.join(', ');
};

const GOOD_BY_LEVEL: Record<Level['key'], string> = {
  good: 'Làm bài tốt, nắm vững kiến thức của bài.',
  fair: 'Làm được phần lớn bài, nắm được kiến thức chính.',
  pass: 'Làm được các ý cơ bản của bài.',
  low: 'Đã nộp bài và có cố gắng làm bài.',
};
const TIP_BY_LEVEL: Record<Level['key'], string> = {
  good: 'Giữ phong độ và thử sức thêm các bài nâng cao.',
  fair: 'Xem lại các chỗ sai và làm thêm bài cùng dạng để chắc điểm hơn.',
  pass: 'Ôn lại kiến thức cơ bản của bài và làm lại các câu sai vào vở.',
  low: 'Ôn lại lí thuyết của bài, câu nào chưa hiểu thì hỏi lại thầy cô.',
};

export function buildStudentReview(s: any, hw: HwLike & { max_score?: number }): StudentReview {
  if (!s.submission_id) return { kind: 'missing', text: 'Thiếu bài', tags: [] };
  const score = s.score ?? s.best_score;
  if (score === null || score === undefined) return { kind: 'pending', text: 'Chưa chấm', tags: [] };

  const max = (hw.max_score ?? 0) > 0 ? hw.max_score! : 10;
  const level = levelOf(score / max);
  const customFeedback = s.feedback_custom === 1 ? cleanCustomFeedback(s.feedback) : '';
  const teacherNote = twoSentences(String(s.feedback || ''));
  const all = parseDetails(s.grading_details).filter((d) => !NO_KEY_RE.test(String(d.comment || '')));

  // Không có chi tiết từng câu (giáo viên chấm tay) → nhận xét theo mức + lời phê của giáo viên
  if (all.length === 0) {
    return {
      kind: 'graded', score, tags: [],
      good: GOOD_BY_LEVEL[level.key],
      fix: level.key === 'good' && score >= max ? 'Không có lỗi cần sửa.' : 'Xem lại các chỗ thầy cô đã sửa trên bài làm.',
      tip: teacherNote ? sentence(teacherNote) : TIP_BY_LEVEL[level.key],
      ...(customFeedback ? { customFeedback } : {}),
    };
  }

  const isHsa = hw.exam_type === 'hsa';
  const okEssay: string[] = [];
  const partEssay: string[] = [];
  const objTotal = new Map<string, number>();
  const objOk = new Map<string, number>();
  let hsaOk = 0;

  const byTag = new Map<ErrorTag, string[]>();
  const wrongPlain: string[] = [];
  const objWrong = new Map<string, string[]>();
  const hsaWrong: string[] = [];

  all.forEach((d) => {
    const q = String(d.question || '');
    const comment = String(d.comment || '');
    const label = questionLabel(q);
    const ok = d.status === 'correct';
    if (isHsa) { if (ok) hsaOk++; else hsaWrong.push(label); return; }
    const obj = OBJ_PARTS.find((p) => p.re.test(q));
    if (obj) {
      objTotal.set(obj.label, (objTotal.get(obj.label) || 0) + 1);
      if (ok) objOk.set(obj.label, (objOk.get(obj.label) || 0) + 1);
      else objWrong.set(obj.label, [...(objWrong.get(obj.label) || []), label]);
      return;
    }
    if (ok) { okEssay.push(label); return; }
    if (NOT_DONE_RE.test(comment)) { byTag.set('BT', [...(byTag.get('BT') || []), label]); return; }
    if (d.status === 'partial' || (d.points ?? 0) > 0) partEssay.push(label);
    const rule = TAG_RULES.find((r) => r.re.test(comment));
    if (rule) { byTag.set(rule.key, [...(byTag.get(rule.key) || []), label]); return; }
    if (d.status === 'partial') byTag.set('LL', [...(byTag.get('LL') || []), label]);
    else wrongPlain.push(label);
  });

  const noError = byTag.size === 0 && !wrongPlain.length && !objWrong.size && !hsaWrong.length;

  // LÀM TỐT
  let good: string;
  if (noError) good = 'Làm đúng toàn bộ bài, trình bày đầy đủ.';
  else {
    const g: string[] = [];
    if (isHsa && hsaOk) g.push(`làm đúng ${hsaOk}/${all.length} câu`);
    objTotal.forEach((n, part) => { const k = objOk.get(part) || 0; if (k) g.push(k === n ? `phần ${part} đúng hết` : `phần ${part} đúng ${k}/${n} câu`); });
    const essayTotal = all.length - [...objTotal.values()].reduce((a, b) => a + b, 0);
    if (okEssay.length > 5) g.push(`làm đúng ${okEssay.length}/${essayTotal} câu`);
    else if (okEssay.length) g.push(`làm đúng câu ${listLabels(okEssay)}`);
    if (partEssay.length) g.push(`có hướng làm đúng ở câu ${listLabels(partEssay, 4)}`);
    good = g.length ? sentence(g.join('; ')) : GOOD_BY_LEVEL[level.key];
  }

  // CẦN SỬA
  const clauses: string[] = [];
  const tags: ErrorTag[] = [];
  (['TT', 'KT', 'LL', 'YC', 'DK'] as ErrorTag[]).forEach((k) => {
    const labels = byTag.get(k);
    if (!labels) return;
    clauses.push(`${TAG_RULES.find((r) => r.key === k)!.phrase} ${listLabels(labels)}`);
    tags.push(k);
  });
  if (wrongPlain.length) clauses.push(`chưa làm đúng câu ${listLabels(wrongPlain)}`);
  objWrong.forEach((labels, part) => clauses.push(`chọn chưa đúng ${part} câu ${listLabels(labels)}`));
  if (hsaWrong.length) clauses.push(`chưa làm đúng câu ${listLabels(hsaWrong, 12)}`);
  if (byTag.has('BT')) { clauses.push(`còn bỏ trống câu ${listLabels(byTag.get('BT')!)}`); tags.push('BT'); }
  const fix = clauses.length ? sentence(clauses.join('; ')) : 'Không có lỗi cần sửa.';

  // GỢI Ý: theo lỗi gặp nhiều nhất (lời nhận xét chung đã ghi thường lặp lại CẦN SỬA nên không dùng ở đây)
  let tip: string;
  if (noError) tip = TIP_BY_LEVEL.good;
  else {
    const main = [...byTag.entries()].sort((a, b) => b[1].length - a[1].length)[0]?.[0];
    tip = main === 'BT' ? BT_TIP : main ? TAG_RULES.find((r) => r.key === main)!.tip : 'Xem lại các câu làm sai theo đáp án và làm lại vào vở.';
  }

  return { kind: 'graded', score, good, fix, tip, tags, ...(customFeedback ? { customFeedback } : {}) };
}
