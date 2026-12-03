// AI SỬA BÚT ĐỎ lên ảnh bài làm — chạy ngay sau khi AI chấm xong (bài tập thật của lớp + trang \"Chấm bài\" dùng thử).
//  1. Gửi Claude ảnh từng trang (đúng thứ tự + chiều xoay như màn chấm), file đáp án và KẾT QUẢ CHẤM (details).
//     AI đóng vai giáo viên chấm giấy: ✓ cạnh câu/ý đúng, ✗ cạnh chỗ sai, gạch chân chỗ sai, lời sửa ngắn ở khoảng
//     trống, điểm từng câu ở lề. Toạ độ AI trả theo thang 0..1000 của chính ảnh trang.
//  2. Đổi sang nét chấm vector y như màn chấm của giáo viên (MarkSubmissionEditor.tsx: toạ độ chuẩn hoá theo CHIỀU
//     RỘNG trang, x: 0..1, y: 0..cao/rộng) → giáo viên mở màn chấm vẫn sửa tiếp được. marks = { v:1, by:'ai', pages }.
//  3. Vẽ nét lên ảnh (SVG + sharp, giống drawItem) → lưu marked_files như ảnh chấm giáo viên tải lên.
// Không ghi đè bài giáo viên đã chấm tay; nét do AI vẽ (by:'ai', giáo viên chưa lưu lại) thì chấm lại sẽ vẽ lại.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { getDb } = require('../db/database');
const { claudeReady, fileBlock, text, generate, parseError, runInBatchScope } = require('./claudeClient');
const { jpegPage, pdfFilePages, submissionPages, filenamesOf } = require('./submissionPdf');
const { redactSecrets } = require('./security');

const SUB_DIR = path.join(__dirname, '../../uploads/submissions'); // ảnh chấm bài thật (như uploadMarked)
const RED = '#E0241B';
const MAX_MARKS_PER_PAGE = 80;
const OUT_MAX_W = 1600; // như màn chấm: chiều rộng tối đa ảnh trang đã chấm
const isPdfName = (n) => /\.pdf$/i.test(n);
const isPageFile = (n) => /\.(pdf|jpe?g|png|webp|gif)$/i.test(n);
const round2 = (x) => Math.round(x * 100) / 100;
const r4 = (v) => Math.round(v * 10000) / 10000;
// Số kiểu Việt Nam: 7.5 → "7,5"
const fmt = (x) => String(round2(Number(x) || 0)).replace('.', ',');

function jsonList(raw) {
  try { const a = JSON.parse(raw || 'null'); return Array.isArray(a) ? a.filter((n) => typeof n === 'string' && n) : []; } catch { return []; }
}
// Nét chấm do AI vẽ và giáo viên chưa lưu đè (màn chấm lưu lại sẽ không còn by:'ai')
function isAiMarks(raw) {
  try { return JSON.parse(raw || 'null')?.by === 'ai'; } catch { return false; }
}
// Giáo viên đã chấm tay trên ảnh → không đụng tới
const hasHandMarks = (row) => (row.marks ? !isAiMarks(row.marks) : jsonList(row.marked_files).length > 0);

// ── 1. Nhờ AI đặt nét chấm ───────────────────────────────────────────────────────────────────────────
// Chi tiết chấm gọn cho prompt
function compactDetails(details) {
  return (Array.isArray(details) ? details : []).filter((d) => d && d.question).map((d) => {
    const o = { cau: String(d.question).slice(0, 80), ket_qua: d.status };
    if (d.points != null) o.diem = d.points;
    if (d.max_points != null) o.toi_da = d.max_points;
    if (d.comment) o.nhan_xet = String(d.comment).slice(0, 300);
    return o;
  });
}

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const inBox = (v) => v !== null && v >= 0 && v <= 1000;
const cutText = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 60);

// Kết quả AI ({ pages:[{ page, marks:[...] }] }) → MarkItem[][] (mỗi trang 1 mảng), toạ độ theo chiều rộng trang
function toMarkPages(aiOut, pages, { score, maxScore } = {}) {
  const out = pages.map(() => []);
  (Array.isArray(aiOut?.pages) ? aiOut.pages : []).forEach((pg) => {
    const k = parseInt(pg?.page) - 1;
    if (!(k >= 0 && k < pages.length)) return;
    const { w, h } = pages[k];
    const ratio = h / w;
    const X = (x) => r4(x / 1000);
    const Y = (y) => r4((y / 1000) * ratio);
    (Array.isArray(pg.marks) ? pg.marks : []).forEach((m) => {
      if (out[k].length >= MAX_MARKS_PER_PAGE || !m) return;
      const x = num(m.x); const y = num(m.y);
      if (!inBox(x) || !inBox(y)) return;
      const t = String(m.type || '').toLowerCase();
      if (t === 'tick' || t === 'cross') {
        out[k].push({ t, c: RED, s: 0.035, x: X(x), y: Y(y) });
      } else if (t === 'line') {
        const x2 = num(m.x2); const y2 = num(m.y2);
        if (!inBox(x2) || !inBox(y2)) return;
        out[k].push({ t: 'pen', c: RED, w: 0.0042, p: [X(x), Y(y), X(x2), Y(y2)] });
      } else if (t === 'text' || t === 'score') {
        const s = cutText(m.text);
        if (!s) return;
        out[k].push(t === 'score'
          ? { t: 'text', c: RED, s: 0.03, b: 1, x: X(x), y: Y(y), text: s }
          : { t: 'text', c: RED, s: 0.026, x: X(x), y: Y(y), text: s });
      }
    });
  });
  // Tổng điểm ở góc trên phải trang 1
  if (out.length && score !== null && score !== undefined && Number.isFinite(Number(score))) {
    const total = maxScore !== null && maxScore !== undefined && Number.isFinite(Number(maxScore)) ? `${fmt(score)}/${fmt(maxScore)}` : fmt(score);
    out[0].push({ t: 'text', c: RED, s: 0.042, b: 1, x: 0.78, y: 0.02, text: total });
  }
  return out;
}

// pages: [{ data: JPEG, w, h }] đúng thứ tự trang như màn chấm → { v:1, by:'ai', pages: MarkItem[][] }
async function annotatePages(pages, { details, maxScore, score, answerPath } = {}) {
  if (!pages || !pages.length) throw new Error('Không có trang bài làm để chấm bút đỏ');
  const n = pages.length;
  const content = [];
  pages.forEach((p, i) => {
    content.push(text(`TRANG ${i + 1} (rộng ${p.w}, cao ${p.h}):`));
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.data.toString('base64') } });
  });
  if (answerPath && fs.existsSync(answerPath)) {
    content.push(text('FILE ĐÁP ÁN / BAREM CỦA ĐỀ:'), await fileBlock(answerPath));
  }
  const det = compactDetails(details);
  content.push(text(`Trên đây là ${n} trang bài làm viết tay môn Toán của MỘT học sinh (đúng thứ tự trang), đã được chấm xong.
KẾT QUẢ CHẤM (JSON, mỗi mục là 1 câu/ý: ket_qua = correct đúng | wrong sai | partial đúng một phần):
${JSON.stringify(det)}
Tổng điểm: ${fmt(score)}${maxScore != null ? `/${fmt(maxScore)}` : ''}.

NHIỆM VỤ: bạn là giáo viên Toán chấm bài bằng BÚT ĐỎ ngay trên giấy của học sinh. Với MỖI câu/ý trong kết quả chấm, tìm ĐÚNG chỗ học sinh làm câu/ý đó trên ảnh rồi:
- Câu/ý ĐÚNG: đặt dấu "tick" ngay cạnh (bên phải hoặc lề) câu/ý đó.
- Câu/ý SAI hoặc đúng một phần: đặt dấu "cross" cạnh chỗ sai; "line" gạch chân ĐÚNG đoạn/biểu thức sai (vẽ ngay dưới dòng chữ đó, từ đầu đến cuối đoạn sai); viết "text" lời sửa NGẮN (tối đa 8 từ, vd "sai dấu, phải là −2") ở KHOẢNG TRỐNG gần đó — KHÔNG đè lên chữ của học sinh.
- Ghi điểm từng câu bằng "score" (vd "0,5đ", dấu phẩy thập phân) ở lề cạnh câu đó.
- Câu học sinh không làm thì bỏ qua, không vẽ gì. Không tìm thấy câu trên ảnh thì bỏ qua câu đó.
- Viết công thức bằng ký hiệu Unicode (x², √, −, ≤…), không dùng LaTeX.

TOẠ ĐỘ: số nguyên 0..1000 tính theo CHIỀU RỘNG (x, 0 = mép trái, 1000 = mép phải) và CHIỀU CAO (y, 0 = mép trên, 1000 = mép dưới) của CHÍNH ảnh trang đó.
- tick/cross: x,y là TÂM dấu. line: từ (x,y) đến (x2,y2). text/score: x,y là GÓC TRÊN TRÁI của chữ.
- Tổng điểm cả bài sẽ được ghi tự động ở góc trên bên phải trang 1 — để trống vùng đó (x > 750, y < 50 của trang 1).

Chỉ trả về JSON THUẦN (không markdown, không giải thích):
{"pages":[{"page":1,"marks":[{"type":"tick|cross|line|text|score","x":0,"y":0,"x2":0,"y2":0,"text":"..."}]}]}
— "page" từ 1 đến ${n}; chỉ ghi x2,y2 cho line, text cho text/score.`));

  const parse = (raw) => {
    const { parseJsonLoose } = require('./aiGrading');
    const obj = parseJsonLoose(raw);
    if (!obj || !Array.isArray(obj.pages)) throw parseError('AI không trả về danh sách trang');
    const markPages = toMarkPages(obj, pages, {});
    if (det.length && markPages.every((p) => p.length === 0)) throw parseError('AI không đặt được nét chấm nào');
    return obj;
  };
  // Luôn gọi trực tiếp (kể cả khi được gọi từ hàng đợi chấm nền đang ở chế độ lô): realtime:true trong scope
  const { out } = await runInBatchScope(
    () => generate('annotate', content, parse, 'ai-marks', { maxTokens: 12000, forceRealtime: true }),
    { realtime: true },
  );
  return { v: 1, by: 'ai', pages: toMarkPages(out, pages, { score, maxScore }) };
}

// ── 2. Vẽ nét chấm lên ảnh (giống drawItem của màn chấm) ────────────────────────────────────────────
const escXml = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]))
  // bỏ ký tự điều khiển không hợp lệ trong XML
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''); // eslint-disable-line no-control-regex
const f2 = (v) => (Math.round(v * 100) / 100).toString();
const okNum = (v) => typeof v === 'number' && Number.isFinite(v);
const colorOf = (c) => (/^#[0-9a-fA-F]{3,8}$/.test(String(c || '')) ? c : RED);

// 1 nét → phần tử SVG, k = chiều rộng ảnh (điểm ảnh)
function svgItem(it, k) {
  if (!it || typeof it !== 'object') return '';
  const c = colorOf(it.c);
  if (it.t === 'pen') {
    const p = Array.isArray(it.p) ? it.p.map(Number) : [];
    if (p.length < 2 || p.some((v) => !Number.isFinite(v))) return '';
    let d = `M${f2(p[0] * k)} ${f2(p[1] * k)}`;
    if (p.length <= 2) d += ` L${f2(p[0] * k + 0.1)} ${f2(p[1] * k + 0.1)}`; // chấm 1 điểm
    // Làm mượt: cong qua trung điểm các đoạn
    for (let i = 2; i < p.length - 2; i += 2) {
      d += ` Q${f2(p[i] * k)} ${f2(p[i + 1] * k)} ${f2(((p[i] + p[i + 2]) / 2) * k)} ${f2(((p[i + 1] + p[i + 3]) / 2) * k)}`;
    }
    if (p.length >= 4) d += ` L${f2(p[p.length - 2] * k)} ${f2(p[p.length - 1] * k)}`;
    const lw = Math.max(1, (Number(it.w) || 0.0042) * k);
    return `<path d="${d}" fill="none" stroke="${c}" stroke-width="${f2(lw)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  if (it.t === 'text') {
    if (!okNum(it.x) || !okNum(it.y) || !okNum(it.s) || !it.text) return '';
    const fs_ = it.s * k;
    return String(it.text).split('\n').map((line, i) => (line ? `<text x="${f2(it.x * k)}" y="${f2((it.y + i * it.s * 1.2) * k)}" fill="${c}"`
      + ` font-family="'Times New Roman', 'DejaVu Serif', serif" font-size="${f2(fs_)}"${it.b ? ' font-weight="bold"' : ''}`
      + ` dominant-baseline="hanging" xml:space="preserve">${escXml(line)}</text>` : '')).join('');
  }
  if (it.t === 'tick' || it.t === 'cross') {
    if (!okNum(it.x) || !okNum(it.y) || !okNum(it.s)) return '';
    const { x, y, s } = it;
    const P = (dx, dy) => `${f2((x + dx * s) * k)} ${f2((y + dy * s) * k)}`;
    const d = it.t === 'tick'
      ? `M${P(-0.45, 0.02)} L${P(-0.12, 0.38)} L${P(0.5, -0.45)}`
      : `M${P(-0.36, -0.36)} L${P(0.36, 0.36)} M${P(0.36, -0.36)} L${P(-0.36, 0.36)}`;
    return `<path d="${d}" fill="none" stroke="${c}" stroke-width="${f2(Math.max(1.5, s * 0.13 * k))}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  return '';
}

// pages: [{ data, w, h }], marks: { pages: MarkItem[][] } → Buffer[] JPEG (ảnh gốc + nét chấm)
async function renderMarkedPages(pages, marks) {
  const all = Array.isArray(marks?.pages) ? marks.pages : [];
  const out = [];
  for (let i = 0; i < pages.length; i++) {
    const base = await sharp(pages[i].data, { failOn: 'none' }).flatten({ background: '#ffffff' })
      .resize({ width: OUT_MAX_W, withoutEnlargement: true }).toBuffer({ resolveWithObject: true });
    const W = base.info.width; const H = base.info.height;
    const items = Array.isArray(all[i]) ? all[i] : [];
    const body = items.map((it) => svgItem(it, W)).join('');
    let img = sharp(base.data);
    if (body) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg>`;
      img = img.composite([{ input: Buffer.from(svg), top: 0, left: 0 }]);
    }
    out.push(await img.jpeg({ quality: 85 }).toBuffer());
  }
  return out;
}

// ── 3. Trang từ danh sách file (dùng cho bài dùng thử) ───────────────────────────────────────────────
// layout { order, rot } hoặc null (= thứ tự gốc, không xoay). PDF → mỗi trang PDF 1 ảnh.
async function pagesFromFiles(dir, files, layout) {
  const n = files.length;
  const order = layout && Array.isArray(layout.order) && layout.order.length === n ? layout.order : files.map((_, i) => i);
  const out = [];
  for (const i of order) {
    const name = files[i];
    if (!name) continue;
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) continue;
    try {
      if (isPdfName(name)) out.push(...await pdfFilePages(p));
      else out.push(await jpegPage(p, Number(layout?.rot?.[i]) || 0));
    } catch (e) {
      console.warn(`[ai-marks] bỏ qua file lỗi ${name}: ${e.message}`);
    }
  }
  return out;
}

// ── 4. Chấm bút đỏ cho 1 bài (best-effort, không ném lỗi) ────────────────────────────────────────────
// Tên file như ảnh chấm giáo viên tải lên (multer: <uuid>.jpg)
const newName = () => `${crypto.randomUUID()}.jpg`;
function rmIn(dir, names) {
  (names || []).forEach((n) => {
    if (!n || typeof n !== 'string' || n.includes('/') || n.includes('\\') || n.includes('..')) return;
    const f = path.join(dir, n);
    if (fs.existsSync(f)) { try { fs.unlinkSync(f); } catch { /* bỏ qua */ } }
  });
}
function parseDetails(raw) {
  try { const d = JSON.parse(raw || 'null'); return Array.isArray(d) ? d : null; } catch { return null; }
}
// Bố cục trang bài dùng thử (giáo viên xoay/sắp trong màn chấm) — còn đúng với danh sách file mới dùng
function trialLayout(row, files) {
  let l = null;
  try { l = JSON.parse(row.page_layout || 'null'); } catch { l = null; }
  if (!l || !Array.isArray(l.files) || l.files.join('|') !== files.join('|')) return null;
  return { order: l.order, rot: l.rot };
}

// Bài thật chấm theo lô → kết quả về dồn dập: chỉ vẽ tối đa MAX_PARALLEL bài cùng lúc (bài dùng thử không phải chờ)
const MAX_PARALLEL = 2;
let running = 0;
const waiting = [];
async function aiMarkSubmission(job) {
  if (job?.kind !== 'homework') return markOne(job);
  while (running >= MAX_PARALLEL) await new Promise((r) => waiting.push(r));
  running++;
  try { return await markOne(job); } finally { running--; waiting.shift()?.(); }
}

async function markOne({ kind, id }) {
  const tag = `[ai-marks] ${kind} #${id}`;
  let written = []; let dir = null;
  try {
    if (!claudeReady()) return;
    const db = getDb();
    let row; let pages; let answerPath; let maxScore; let table;
    if (kind === 'homework') {
      table = 'submissions'; dir = SUB_DIR;
      row = db.prepare(`SELECT s.id,s.files,s.file_path,s.marks,s.marked_files,s.score,s.grading_details,h.max_score,h.answer_file
        FROM submissions s JOIN homework h ON h.id=s.homework_id WHERE s.id=?`).get(id);
      if (!row || hasHandMarks(row)) return;
      if (!filenamesOf(row).some(isPageFile)) return;
      if (row.score === null || row.score === undefined || !parseDetails(row.grading_details)?.length) return;
      answerPath = row.answer_file ? path.join(__dirname, '../../uploads/homework', row.answer_file) : null;
      maxScore = row.max_score;
      ({ pages } = await submissionPages({ ...row, marked_files: null }, { preferMarked: false }));
    } else if (kind === 'trial') {
      const { TRIAL_DIR } = require('./trialGrading');
      table = 'trial_submissions'; dir = TRIAL_DIR;
      row = db.prepare(`SELECT s.id,s.files,s.marks,s.marked_files,s.score,s.grading_details,s.page_layout,a.max_score,a.answer_file
        FROM trial_submissions s JOIN trial_assignments a ON a.id=s.assignment_id WHERE s.id=?`).get(id);
      if (!row || hasHandMarks(row)) return;
      const files = jsonList(row.files);
      if (!files.some(isPageFile)) return;
      if (row.score === null || row.score === undefined || !parseDetails(row.grading_details)?.length) return;
      answerPath = row.answer_file ? path.join(TRIAL_DIR, row.answer_file) : null;
      maxScore = row.max_score ?? 10;
      pages = await pagesFromFiles(TRIAL_DIR, files, trialLayout(row, files));
    } else {
      return;
    }
    if (!pages || !pages.length) return;

    const marks = await annotatePages(pages, { details: parseDetails(row.grading_details), maxScore, score: row.score, answerPath });
    const bufs = await renderMarkedPages(pages, marks);
    written = bufs.map(() => newName());
    bufs.forEach((b, i) => fs.writeFileSync(path.join(dir, written[i]), b));

    // Chỉ ghi khi trong lúc AI vẽ giáo viên chưa tự chấm và học sinh chưa nộp lại (so với giá trị đọc lúc đầu)
    const r = kind === 'homework'
      ? db.prepare('UPDATE submissions SET marked_files=?,marks=? WHERE id=? AND marks IS ? AND marked_files IS ? AND files IS ? AND file_path IS ?')
        .run(JSON.stringify(written), JSON.stringify(marks), id, row.marks, row.marked_files, row.files, row.file_path)
      : db.prepare(`UPDATE ${table} SET marked_files=?,marks=? WHERE id=? AND marks IS ? AND marked_files IS ? AND files IS ?`)
        .run(JSON.stringify(written), JSON.stringify(marks), id, row.marks, row.marked_files, row.files);
    if (r.changes === 0) {
      rmIn(dir, written);
      console.log(`${tag}: bài đã đổi trong lúc AI vẽ → bỏ kết quả`);
      return;
    }
    written = [];
    rmIn(dir, jsonList(row.marked_files)); // ảnh AI vẽ lần trước (nếu có)
    console.log(`${tag}: ✅ đã chấm bút đỏ ${pages.length} trang (${marks.pages.reduce((s, p) => s + p.length, 0)} nét)`);
  } catch (err) {
    if (written.length && dir) rmIn(dir, written);
    console.warn(`${tag}: chấm bút đỏ lỗi: ${redactSecrets(String(err?.message || err)).slice(0, 300)}`);
  }
}

module.exports = { annotatePages, renderMarkedPages, pagesFromFiles, aiMarkSubmission, toMarkPages };
