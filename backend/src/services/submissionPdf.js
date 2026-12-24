// Gộp bài làm (ảnh chụp / PDF) của học sinh thành 1 FILE PDF để tải về:
//  1. Ảnh bị xoay ngang → xoay lại cho đúng chiều; các trang sắp đúng thứ tự.
//     - Có AI (Claude): gửi ảnh thu nhỏ của các trang, AI cho biết mỗi trang cần xoay bao nhiêu độ và thứ tự trang đúng
//       (theo số trang ghi trên giấy, số câu/bài tăng dần, nội dung nối tiếp). Rẻ: model "việc nhỏ", ảnh nhỏ.
//     - Không có AI / AI lỗi: đoán bằng ảnh — ảnh nằm ngang mà các dòng chữ chạy dọc → xoay 90°, chiều xoay đoán theo
//       lề trái (đầu dòng thẳng hàng, cuối dòng lởm chởm). Thứ tự giữ như lúc nộp.
//     Kết quả lưu ở submissions.page_layout = { files, order, rot, by } (by: 'ai' | 'auto' | 'manual' | 'legacy').
//     Tính sẵn ngay sau khi nộp bài (chạy nền) → lúc tải PDF / mở màn chấm không phải chờ.
//  2. Bài thầy cô đã chấm trên ảnh (marked_files, bút đỏ) → dùng luôn các trang đó (đã xoay + sắp khi chấm).
//  3. Ghép thành PDF (mỗi trang 1 ảnh JPEG, khổ rộng A4) — tự viết, không cần thư viện PDF.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { getDb } = require('../db/database');
const { claudeReady, generate, text } = require('./claudeClient');

const SUB_DIR = path.join(__dirname, '../../uploads/submissions');
const isPdfName = (n) => /\.pdf$/i.test(n);
const ROTS = [0, 90, 180, 270];

function filenamesOf(sub) {
  if (sub && sub.files) {
    try { const a = JSON.parse(sub.files); if (Array.isArray(a) && a.length) return a; } catch { /* ignore */ }
  }
  return sub && sub.file_path ? [sub.file_path] : [];
}
function jsonList(raw) {
  try { const a = JSON.parse(raw || 'null'); return Array.isArray(a) ? a : []; } catch { return []; }
}
const identity = (files, by) => ({ files, order: files.map((_, i) => i), rot: files.map(() => 0), by });

// Bố cục đã lưu còn đúng với danh sách file hiện tại không (nộp lại → file đổi → tính lại)
function parseLayout(raw, files) {
  let l = null;
  try { l = JSON.parse(raw || 'null'); } catch { l = null; }
  if (!l || !Array.isArray(l.files) || l.files.join('|') !== files.join('|')) return null;
  const n = files.length;
  const order = Array.isArray(l.order) ? l.order.map(Number) : [];
  if (order.length !== n || new Set(order).size !== n || order.some((i) => !(i >= 0 && i < n))) return null;
  const rot = files.map((_, i) => (ROTS.includes(Number(l.rot?.[i])) ? Number(l.rot[i]) : 0));
  return { files, order, rot, by: l.by || 'auto' };
}

// Bố cục giáo viên tự chỉnh trong màn chấm (xoay trang) — kiểm tra hợp lệ rồi trả chuỗi JSON để lưu, hoặc null
function sanitizeLayout(raw, sub) {
  const files = filenamesOf(sub);
  let obj = raw;
  if (typeof raw === 'string') { try { obj = JSON.parse(raw); } catch { return null; } }
  if (!obj) return null;
  const l = parseLayout(JSON.stringify({ ...obj, files }), files);
  return l ? JSON.stringify({ ...l, by: 'manual' }) : null;
}

// ── Đoán bằng ảnh (không AI) ────────────────────────────────────────────────────────────────────
// Trả về số độ cần xoay theo chiều kim đồng hồ: 0 / 90 / 270.
async function guessRotation(buf) {
  const { data, info } = await sharp(buf).greyscale().resize({ width: 420, height: 420, fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  const W = info.width; const H = info.height;
  if (W <= H * 1.1) return 0; // ảnh đứng → coi như đúng chiều
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  const cut = (sum / data.length) * 0.72; // điểm tối hơn nền rõ rệt = mực
  const mx = Math.round(W * 0.04); const my = Math.round(H * 0.04); // bỏ viền (bóng tay, mép giấy)
  const rows = new Float64Array(H); const cols = new Float64Array(W);
  const ink = (x, y) => data[y * W + x] < cut;
  for (let y = my; y < H - my; y++) for (let x = mx; x < W - mx; x++) if (ink(x, y)) { rows[y]++; cols[x]++; }
  // Dòng chữ (và dòng kẻ vở) nằm ngang → profile theo HÀNG lên xuống mạnh; nằm dọc → profile theo CỘT lên xuống mạnh
  const chop = (p, a, b) => {
    let d = 0; let m = 0;
    for (let i = a + 1; i < b; i++) { d += Math.abs(p[i] - p[i - 1]); m += p[i]; }
    return m > 0 ? d / m : 0;
  };
  const rowScore = chop(rows, my, H - my); const colScore = chop(cols, mx, W - mx);
  if (!(colScore > rowScore * 1.15)) return 0;
  // Dòng chạy dọc: đầu dòng (lề trái của trang) thẳng hàng hơn cuối dòng. Đầu dòng ở phía TRÊN ảnh → trang bị xoay
  // 90° theo chiều kim đồng hồ → cần xoay 270°; ở phía DƯỚI → cần xoay 90°.
  const tops = []; const bottoms = [];
  for (let x = mx; x < W - mx; x++) {
    if (cols[x] < (H - 2 * my) * 0.05) continue;
    let t = my; while (t < H - my && !ink(x, t)) t++;
    let b = H - my - 1; while (b > my && !ink(x, b)) b--;
    tops.push(t); bottoms.push(H - 1 - b);
  }
  if (tops.length < 8) return 0;
  const spread = (a) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length * 0.8)] - s[Math.floor(s.length * 0.2)]; };
  return spread(tops) <= spread(bottoms) ? 270 : 90;
}

// Ảnh đã tự xoay theo EXIF (ảnh điện thoại) — mọi bước sau làm trên ảnh này
async function orientedImage(file, maxSide) {
  let img = sharp(file, { failOn: 'none' }).rotate();
  if (maxSide) img = img.resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true });
  return img.jpeg({ quality: 80 }).toBuffer();
}

// ── Nhờ AI xoay + sắp trang ──────────────────────────────────────────────────────────────────────
async function aiLayout(thumbs) {
  const n = thumbs.length;
  const content = [];
  thumbs.forEach((b, i) => {
    content.push(text(`Ảnh ${i + 1}:`));
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b.toString('base64') } });
  });
  content.push(text(`Trên đây là ${n} ảnh chụp các trang bài làm viết tay của MỘT học sinh (môn Toán), đánh số 1..${n} theo thứ tự học sinh tải lên.
Một số ảnh có thể bị chụp nằm ngang hoặc lộn ngược, và thứ tự tải lên có thể sai.
NHIỆM VỤ:
1. Với mỗi ảnh: cần XOAY bao nhiêu độ THEO CHIỀU KIM ĐỒNG HỒ để chữ đứng thẳng, đọc được bình thường (0, 90, 180 hoặc 270).
2. Sắp lại THỨ TỰ TRANG đúng: theo số trang ghi trên giấy nếu có; nếu không thì theo số câu/bài tăng dần, nội dung nối tiếp nhau. Không chắc thì giữ thứ tự tải lên.
Chỉ trả về JSON THUẦN (không giải thích, không markdown): {"pages":[{"image":<số ảnh>,"rotate":<độ>}, ...]} — liệt kê ĐỦ ${n} ảnh, mỗi ảnh đúng 1 lần, theo thứ tự trang đúng.`));
  const { out } = await generate('overview', content, (raw) => {
    const s = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
    const pages = JSON.parse(s).pages;
    if (!Array.isArray(pages) || pages.length !== n) throw new Error('AI trả thiếu trang');
    const order = pages.map((p) => Number(p.image) - 1);
    if (new Set(order).size !== n || order.some((i) => !(i >= 0 && i < n))) throw new Error('AI trả thứ tự trang không hợp lệ');
    const rot = new Array(n).fill(0);
    pages.forEach((p) => { const r = ((Math.round(Number(p.rotate) / 90) * 90) % 360 + 360) % 360; rot[Number(p.image) - 1] = ROTS.includes(r) ? r : 0; });
    return { order, rot };
  }, 'page-layout', { maxTokens: 3000, forceRealtime: true });
  return out;
}

const inflight = new Map();

// Bố cục trang của 1 bài nộp: dùng bản đã lưu (nếu còn đúng file), không thì tính rồi lưu.
// allowAi=false (tải PDF cả lớp) → chỉ đoán bằng ảnh, để không chờ AI lâu; bản 'auto' sẽ được AI làm lại lần sau.
async function getLayout(subId, { allowAi = true } = {}) {
  const db = getDb();
  const sub = db.prepare('SELECT id,files,file_path,marks,page_layout FROM submissions WHERE id=?').get(subId);
  if (!sub) return null;
  const files = filenamesOf(sub);
  const saved = parseLayout(sub.page_layout, files);
  if (saved && (saved.by !== 'auto' || !allowAi || !claudeReady())) return saved;
  // Bài đã chấm trên ảnh từ trước khi có tính năng này: nét chấm gắn với trang theo thứ tự cũ → giữ nguyên
  if (!saved && sub.marks) {
    const l = identity(files, 'legacy');
    db.prepare('UPDATE submissions SET page_layout=? WHERE id=?').run(JSON.stringify(l), subId);
    return l;
  }
  const key = `${subId}:${allowAi}`;
  if (inflight.has(key)) return inflight.get(key);
  const job = (async () => {
    const imgIdx = files.map((n, i) => (isPdfName(n) ? -1 : i)).filter((i) => i >= 0);
    const l = identity(files, 'auto');
    if (imgIdx.length) {
      const thumbs = [];
      for (const i of imgIdx) {
        const p = path.join(SUB_DIR, files[i]);
        thumbs.push(fs.existsSync(p) ? await orientedImage(p, 900).catch(() => null) : null);
      }
      let done = false;
      if (allowAi && claudeReady() && thumbs.every(Boolean)) {
        try {
          const r = await aiLayout(thumbs);
          imgIdx.forEach((fi, k) => { l.rot[fi] = r.rot[k]; });
          // Có file PDF xen giữa → chỉ xoay ảnh, giữ thứ tự nộp
          if (imgIdx.length === files.length) l.order = r.order.map((k) => imgIdx[k]);
          l.by = 'ai';
          done = true;
        } catch (e) {
          console.warn(`[page-layout] #${subId} AI lỗi → đoán bằng ảnh: ${String(e.message).slice(0, 150)}`);
        }
      }
      if (!done) {
        for (let k = 0; k < imgIdx.length; k++) {
          if (thumbs[k]) l.rot[imgIdx[k]] = await guessRotation(thumbs[k]).catch(() => 0);
        }
      }
    }
    // Trong lúc tính, học sinh có thể đã nộp lại → chỉ lưu khi danh sách file vẫn y nguyên
    const now = db.prepare('SELECT files,file_path FROM submissions WHERE id=?').get(subId);
    if (now && filenamesOf(now).join('|') === files.join('|')) {
      db.prepare('UPDATE submissions SET page_layout=? WHERE id=?').run(JSON.stringify(l), subId);
    }
    return l;
  })().finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

// Chạy nền ngay sau khi nộp bài (không chặn request). Lỗi chỉ ghi log.
function schedulePageLayout(subId) {
  setTimeout(() => getLayout(subId).catch((e) => console.warn(`[page-layout] #${subId}: ${e.message}`)), 1500);
}

// ── Trang ảnh (JPEG) để ghép PDF ─────────────────────────────────────────────────────────────────
const OUT_W = 1400;
async function jpegPage(input, rot = 0) {
  let buf = await sharp(input, { failOn: 'none' }).rotate().toBuffer(); // xoay theo EXIF trước
  if (rot) buf = await sharp(buf).rotate(rot).toBuffer();
  const out = await sharp(buf).flatten({ background: '#ffffff' })
    .resize({ width: OUT_W, height: OUT_W * 2, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 72 }).toBuffer({ resolveWithObject: true });
  return { data: out.data, w: out.info.width, h: out.info.height };
}

// Dán dải chữ (tên, điểm học sinh) lên ĐẦU trang, không che bài làm. Phông như bút đỏ (aiMarks) nên đủ dấu tiếng Việt
const xmlEsc = (s) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
async function withHeader(page, left, right = '') {
  const H = Math.max(28, Math.round(page.w * 0.042));
  const font = `font-family="'Times New Roman', 'DejaVu Serif', serif" font-size="${Math.round(H * 0.56)}" font-weight="bold"`;
  const y = Math.round(H * 0.7); const pad = Math.round(H * 0.4);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${page.w}" height="${H}"><rect width="100%" height="100%" fill="#E4EFF1"/>`
    + `<text x="${pad}" y="${y}" ${font} fill="#1F5C68">${xmlEsc(left)}</text>`
    + `<text x="${page.w - pad}" y="${y}" ${font} fill="#C0281F" text-anchor="end">${xmlEsc(right)}</text></svg>`;
  const out = await sharp({ create: { width: page.w, height: page.h + H, channels: 3, background: '#ffffff' } })
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }, { input: page.data, top: H, left: 0 }])
    .jpeg({ quality: 76 }).toBuffer();
  return { data: out, w: page.w, h: page.h + H };
}

// maxPages: chỉ dựng tối đa ngần này trang đầu (chặn PDF hàng nghìn trang làm nghẽn máy chủ)
async function pdfFilePages(file, maxPages = 0) {
  const { PDFParse } = require('pdf-parse');
  const parser = new PDFParse({ data: fs.readFileSync(file) });
  try {
    const r = await parser.getScreenshot({ desiredWidth: OUT_W, imageDataUrl: false, imageBuffer: true, ...(maxPages > 0 ? { first: maxPages } : {}) });
    const out = [];
    for (const p of r.pages) out.push(await jpegPage(Buffer.from(p.data)));
    return out;
  } finally {
    await parser.destroy().catch(() => {});
  }
}

// Các trang của 1 bài nộp: ưu tiên bài thầy cô đã chấm trên ảnh (nếu preferMarked), không thì bài gốc đã xoay + sắp.
async function submissionPages(sub, { preferMarked = true, allowAi = true } = {}) {
  const marked = jsonList(sub.marked_files);
  if (preferMarked && marked.length) {
    const out = [];
    for (const n of marked) {
      const p = path.join(SUB_DIR, n);
      if (fs.existsSync(p)) out.push(await jpegPage(p));
    }
    if (out.length) return { pages: out, marked: true };
  }
  const layout = await getLayout(sub.id, { allowAi });
  const out = [];
  if (!layout) return { pages: out, marked: false };
  for (const i of layout.order) {
    const p = path.join(SUB_DIR, layout.files[i]);
    if (!fs.existsSync(p)) continue;
    try {
      if (isPdfName(p)) out.push(...await pdfFilePages(p));
      else out.push(await jpegPage(p, layout.rot[i]));
    } catch (e) {
      console.warn(`[submission-pdf] bỏ qua file lỗi ${layout.files[i]}: ${e.message}`);
    }
  }
  return { pages: out, marked: false };
}

// ── Viết file PDF: mỗi trang 1 ảnh JPEG phủ kín trang (rộng 595pt = A4), kèm mục lục (bookmark) nếu có ──
function pdfString(s) {
  // Chuỗi Unicode trong PDF: UTF-16BE có BOM, ghi dạng hex
  const b = Buffer.from('﻿' + s, 'utf16le');
  for (let i = 0; i + 1 < b.length; i += 2) { const t = b[i]; b[i] = b[i + 1]; b[i + 1] = t; }
  return `<${b.toString('hex')}>`;
}

// pages: [{ data, w, h }]; outline: [{ title, page }] (page = chỉ số trang bắt đầu)
function buildPdf(pages, { title = '', outline = [] } = {}) {
  const chunks = []; const offsets = []; let size = 0;
  const push = (x) => { const b = Buffer.isBuffer(x) ? x : Buffer.from(x, 'latin1'); chunks.push(b); size += b.length; };
  const n = pages.length;
  // Số hiệu đối tượng: 1 Catalog, 2 Pages, 3 Info, 4 Outlines, rồi mỗi trang 3 đối tượng (Page, Content, Image), rồi các mục lục
  const pageObj = (i) => 5 + i * 3;
  const firstOutline = 5 + n * 3;
  const items = outline.filter((o) => o.page >= 0 && o.page < n);
  const total = firstOutline + items.length - 1;
  const obj = (id, body) => { offsets[id] = size; push(`${id} 0 obj\n`); push(body); push('\nendobj\n'); };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, `<< /Type /Catalog /Pages 2 0 R${items.length ? ' /Outlines 4 0 R /PageMode /UseOutlines' : ''} >>`);
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>`);
  obj(3, `<< /Producer (EduGrade) /Title ${pdfString(title)} >>`);
  obj(4, items.length ? `<< /Type /Outlines /First ${firstOutline} 0 R /Last ${total} 0 R /Count ${items.length} >>` : '<< /Type /Outlines /Count 0 >>');
  pages.forEach((p, i) => {
    const W = 595.28; const H = Math.round((595.28 * p.h / p.w) * 100) / 100;
    const id = pageObj(i);
    obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    const cs = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(id + 1, `<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`);
    offsets[id + 2] = size;
    push(`${id + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.data.length} >>\nstream\n`);
    push(p.data);
    push('\nendstream\nendobj\n');
  });
  items.forEach((o, k) => {
    const id = firstOutline + k;
    obj(id, `<< /Title ${pdfString(o.title)} /Parent 4 0 R${k > 0 ? ` /Prev ${id - 1} 0 R` : ''}${k < items.length - 1 ? ` /Next ${id + 1} 0 R` : ''} /Dest [${pageObj(o.page)} 0 R /XYZ null null null] >>`);
  });
  const xref = size;
  let x = `xref\n0 ${total + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= total; i++) x += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  push(x);
  push(`trailer\n<< /Size ${total + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

// Tên file tải về: bỏ dấu tiếng Việt + ký tự cấm
function asciiName(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^\w .()-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'bai-lam';
}
function sendPdf(res, buf, filename) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${asciiName(filename)}.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}.pdf`);
  res.setHeader('Cache-Control', 'no-store');
  res.end(buf);
}

module.exports = { getLayout, schedulePageLayout, sanitizeLayout, submissionPages, buildPdf, sendPdf, guessRotation, filenamesOf, jpegPage, pdfFilePages, withHeader };
