// AI SỬA BÚT ĐỎ lên ảnh bài làm (kiểu APLUS) — chạy ngay sau khi AI chấm xong (bài tập thật + bài dùng thử).
//  1. Gửi Claude ảnh từng trang (đúng thứ tự + chiều xoay như màn chấm), file đáp án và KẾT QUẢ CHẤM (details).
//     AI chỉ ĐỊNH VỊ (ô Điểm, ô Nhận xét, chỗ đặt ghi chú/gạch sóng/gạch chéo/tổng từng bài theo toạ độ điểm ảnh của ảnh gửi AI).
//  2. Tự dựng nét chấm vector từ kết quả chấm thật (MarkSubmissionEditor.tsx: toạ độ chuẩn hoá theo CHIỀU RỘNG trang,
//     x: 0..1, y: 0..cao/rộng) → giáo viên mở màn chấm vẫn sửa tiếp được. marks = { v:1, by:'ai', pages }.
//  3. Vẽ nét lên ảnh (SVG + sharp, giống drawItem) → lưu marked_files như ảnh chấm giáo viên tải lên.
// Không ghi đè bài giáo viên đã chấm tay; nét do AI vẽ (by:'ai', giáo viên chưa lưu lại) thì chấm lại sẽ vẽ lại.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { getDb } = require('../db/database');
const { claudeReady, fileBlock, text, cached, generate, parseError, runInBatchScope } = require('./claudeClient');
const { jpegPage, pdfFilePages, submissionPages, filenamesOf } = require('./submissionPdf');
const { redactSecrets } = require('./security');
const { DEFAULTS, readCommand } = require('./aiCommand');

const SUB_DIR = path.join(__dirname, '../../uploads/submissions'); // ảnh chấm bài thật (như uploadMarked)
const RED = '#E8001C';
const PEN_W = 0.003;
const MAX_MARKS_PER_PAGE = 80;
const INK_LUM = 200; // ô ảnh thu nhỏ tối hơn mức này = có mực
const OUT_MAX_W = 1600; // như màn chấm: chiều rộng tối đa ảnh trang đã chấm
const isPdfName = (n) => /\.pdf$/i.test(n);
const isPageFile = (n) => /\.(pdf|jpe?g|png|webp|gif)$/i.test(n);
const round2 = (x) => Math.round(x * 100) / 100;
const r4 = (v) => Math.round(v * 10000) / 10000;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// Điểm kiểu Việt Nam: 0 → "0"; khác 0 → 1–2 chữ số thập phân, dấu phẩy (1→"1,0", 0.5→"0,5", 8.25→"8,25")
const fmt = (x) => {
  const v = round2(Number(x) || 0);
  return v === 0 ? '0' : v.toFixed(2).replace(/0$/, '').replace('.', ',');
};
// Điểm tổng to ở ô Điểm: nguyên không thập phân ("10"), lẻ giữ thập phân ("7,25")
const fmtTotal = (x) => {
  const v = round2(Number(x) || 0);
  return Number.isInteger(v) ? String(v) : fmt(v);
};

// Số La Mã → số Ả Rập (I→1, II→2, …)
function romanToInt(s) {
  const map = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  const up = String(s || '').toUpperCase();
  let total = 0;
  for (let i = 0; i < up.length; i++) {
    const v = map[up[i]];
    if (!v) return null;
    const next = map[up[i + 1]] || 0;
    total += v < next ? -v : v;
  }
  return total > 0 ? total : null;
}

// Gom tên ý về nhóm phần ("TN câu 1"→"TN", "Tự luận câu I.2"→"B1", khác→trước dấu "." đầu tiên)
function groupKeyOf(question) {
  const q = String(question || '').trim();
  if (/^TN(?:\s|$)/i.test(q)) return 'TN';
  const m = q.match(/^Tự\s+luận\s+câu\s+([IVXLC]+|\d+)(?:\b|\.)/i);
  if (m) {
    const n = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : romanToInt(m[1]);
    if (n) return `B${n}`;
  }
  return q.split('.')[0].trim() || q;
}

// Tính tổng điểm theo từng nhóm (giữ thứ tự xuất hiện, bỏ dòng không có points)
function groupTotals(details) {
  const map = new Map();
  let total = 0;
  for (const d of (Array.isArray(details) ? details : [])) {
    if (!d || !d.question || d.points === null || d.points === undefined || d.points === '') continue;
    const pts = Number(d.points);
    if (!Number.isFinite(pts)) continue;
    const key = groupKeyOf(d.question);
    map.set(key, round2((map.get(key) || 0) + pts));
    total = round2(total + pts);
  }
  return { map, total };
}

// Dòng tóm tắt điểm từng phần: "TN: 0,25 + B1: 1,5 + B2: 0 + B3: 0,75 = 2,5"
function groupSummary(details) {
  const { map, total } = groupTotals(details);
  if (!map.size) return '';
  return `${Array.from(map.entries()).map(([k, v]) => `${k}: ${fmt(v)}`).join(' + ')} = ${fmt(total)}`;
}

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
const cutText = (s, max = 60) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);
const normQ = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');

// Elip khép kín (>= 16 điểm) khoanh quanh chữ, kẹp trong [0,1] x [0,ratio]
function ellipsePoints(cx, cy, rx, ry, ratio, steps = 20) {
  const p = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    p.push(r4(clamp(cx + rx * Math.cos(a), 0, 1)), r4(clamp(cy + ry * Math.sin(a), 0, ratio)));
  }
  return p;
}

// Gạch chân lượn sóng (>= 6 điểm) từ x1 tới x2 tại cao độ y
function wavePoints(x1, x2, y, ratio, amp = 0.004) {
  const a = Math.min(x1, x2); const b = Math.max(x1, x2);
  const steps = Math.max(6, Math.min(28, Math.round(Math.max(0.01, b - a) / 0.015)));
  const p = [];
  for (let i = 0; i <= steps; i++) {
    const px = a + ((b - a) * i) / steps;
    const dy = (i === 0 || i === steps) ? 0 : (i % 2 ? amp : -amp);
    p.push(r4(clamp(px, 0, 1)), r4(clamp(y + dy, 0, ratio)));
  }
  return p;
}

// Ngắt dòng ước lượng rộng <= maxW (mỗi ký tự ~ 0.5*s)
function wrapText(str, maxW, s) {
  const maxChars = Math.max(12, Math.floor(maxW / (0.5 * s)));
  const words = String(str || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += ` ${w}`;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines.join('\n');
}

// Lọc lời phê: bỏ dòng "Cần GV xem lại", giữ tối đa n câu (mặc định 2)
function cleanFeedback(feedback, n = 2) {
  const body = String(feedback || '')
    .split(/Cần\s+GV\s+xem\s+lại/i)[0] // AI hay viết "Cần GV xem lại …" cùng dòng → cắt từ đó
    .replace(/\s+/g, ' ')
    .trim();
  if (!body) return '';
  return body.split(/(?<=[.!?…])\s+/).slice(0, n).join(' ').trim();
}

// Kết quả định vị AI → MarkItem[][] (mỗi trang 1 mảng), toạ độ chuẩn hoá theo chiều rộng trang
// style: kiểu bút theo câu lệnh của giáo viên (services/aiCommand.js) — không có câu lệnh thì y như mặc định
function toMarkPages(aiOut, pages, { details, score, maxScore, feedback, ink: inkIn, dims, style = DEFAULTS.pen } = {}) {
  const COLOR = style.color || RED;
  const ink = Array.isArray(inkIn) ? inkIn : [];
  const out = pages.map(() => []);
  if (!pages.length) return out;

  const ratioOf = (k) => (pages[k].h || 1) / (pages[k].w || 1);
  // dims[k] = {w,h} điểm ảnh của ảnh trang ĐÃ GỬI AI (AI trả toạ độ điểm ảnh) → x/w, y/w; không có → thang 0..1000
  const dimOf = (k) => (Array.isArray(dims) && dims[k]?.w > 0 ? dims[k] : null);
  const X = (x, k) => { const d = dimOf(k); return r4(clamp(d ? x / d.w : x / 1000, 0, 1)); };
  const Y = (k, y) => { const d = dimOf(k); return r4(clamp(d ? y / d.w : (y / 1000) * ratioOf(k), 0, ratioOf(k))); };
  const ptOf = (k, obj) => {
    if (!obj || typeof obj !== 'object') return null;
    const x = num(obj.x); const y = num(obj.y);
    return x !== null && y !== null ? { x: X(x, k), y: Y(k, y) } : null;
  };
  // Chữ luôn nằm gọn trong trang (ước lượng rộng 0,5·s mỗi ký tự)
  const estW = (str, s) => Math.max(...String(str).split('\n').map((l) => l.length)) * s * 0.5;
  const estH = (str, s) => String(str).split('\n').length * s * 1.2;
  const boxes = pages.map(() => []); // vùng chữ đỏ đã đặt (tránh chồng nhau)
  const addText = (k, x, y, str, s, b = 0) => {
    if (out[k].length >= MAX_MARKS_PER_PAGE || !str) return;
    const fx = clamp(x, 0.005, Math.max(0.005, 0.99 - estW(str, s)));
    const fy = clamp(y, 0, Math.max(0, ratioOf(k) - estH(str, s)));
    const item = { t: 'text', c: COLOR, s, i: 1, x: r4(fx), y: r4(fy), text: str };
    if (b) item.b = 1;
    out[k].push(item);
    boxes[k].push({ x: fx, y: fy, w: estW(str, s), h: estH(str, s) });
  };
  // Tỉ lệ mực (chữ/hình học sinh) trong 1 khung — từ bản đồ mực của ảnh trang (ink[k]); không có ảnh → 0
  const inkFrac = (k, x, y, w, h) => {
    const m = ink[k];
    if (!m) return 0;
    const pad = 0.004;
    const x1 = clamp(Math.floor((x - pad) * m.W), 0, m.W); const x2 = clamp(Math.ceil((x + w + pad) * m.W), 0, m.W);
    const y1 = clamp(Math.floor((y - pad) * m.W), 0, m.H); const y2 = clamp(Math.ceil((y + h + pad) * m.W), 0, m.H);
    const area = (x2 - x1) * (y2 - y1);
    if (area <= 0) return 1;
    const W1 = m.W + 1; const I = m.I;
    return (I[y2 * W1 + x2] - I[y1 * W1 + x2] - I[y2 * W1 + x1] + I[y1 * W1 + x1]) / area;
  };
  // chừa khe 0,006 quanh chữ đỏ đã đặt (chữ nghiêng thực tế rộng hơn ước lượng)
  const G = 0.006;
  const redHit = (k, x, y, w, h) => boxes[k].some((b) => x < b.x + b.w + G && x + w > b.x - G && y < b.y + b.h + G && y + h > b.y - G);
  // Tìm chỗ TRỐNG gần (x, y) nhất cho khung w×h trong bán kính rx, ry: phạt mực học sinh + chồng chữ đỏ + xa chỗ AI chọn
  // Số ô khung in trong 1 khung chữ
  const frameCells = (k, x, y, w, h) => {
    const m = ink[k];
    if (!m || !m.L) return 0;
    const x1 = clamp(Math.floor(x * m.W), 0, m.W); const x2 = clamp(Math.ceil((x + w) * m.W), 0, m.W);
    const y1 = clamp(Math.floor(y * m.W), 0, m.H); const y2 = clamp(Math.ceil((y + h) * m.W), 0, m.H);
    if (x2 <= x1 || y2 <= y1) return 0;
    const W1 = m.W + 1; const L = m.L;
    return L[y2 * W1 + x2] - L[y1 * W1 + x2] - L[y2 * W1 + x1] + L[y1 * W1 + x1];
  };
  const findSpot = (k, x, y, w, h, rx, ry, { inkW = 4, frameW = 0.3 } = {}) => {
    const r = ratioOf(k);
    const st = Math.max(0.008, Math.max(rx, ry) / 40);
    // chừa dải 3,5% cuối trang (dấu "Được quét bằng CamScanner", mép giấy)
    const fit = (xx, yy) => [clamp(xx, 0.005, Math.max(0.005, 0.99 - w)), clamp(yy, 0.003, Math.max(0.003, r * 0.965 - h))];
    let best = null;
    for (let dy = -ry; dy <= ry + 1e-9; dy += st) {
      for (let dx = -rx; dx <= rx + 1e-9; dx += st) {
        const [cx, cy] = fit(x + dx, y + dy);
        const f = inkFrac(k, cx, cy, w, h);
        const hit = redHit(k, cx, cy, w, h);
        const fr = frameCells(k, cx, cy, w, h);
        const cost = Math.hypot(cx - x, (cy - y) * 1.5) + inkW * f + frameW * Math.min(3, fr / 2) + (hit ? 10 : 0);
        if (!best || cost < best.cost) best = { x: cx, y: cy, cost, ink: f, hit, frame: fr };
      }
    }
    return best;
  };
  // Đặt chữ vào chỗ trống gần (x, y)
  const placeText = (k, x, y, str, s0, rx = 0.12, ry = 0.04, b = 0) => {
    if (!str) return null;
    const s = s0 * style.scale;
    const w = estW(str, s); const h = estH(str, s);
    const p = findSpot(k, x, y, w, h, rx, ry);
    addText(k, p.x, p.y, str, s, b);
    return { x: p.x, y: p.y, w, h };
  };
  const addPen = (k, pts, w = PEN_W) => {
    if (out[k].length >= MAX_MARKS_PER_PAGE || !pts || pts.length < 4) return;
    out[k].push({ t: 'pen', c: COLOR, w, p: pts });
  };
  // Dấu ✓ / ✗ ở chỗ trống gần (x, y)
  const placeSign = (k, t, x, y, rx = 0.12, ry = 0.04) => {
    if (out[k].length >= MAX_MARKS_PER_PAGE) return;
    const s = 0.034 * style.scale;
    const p = findSpot(k, x, y, s, s, rx, ry);
    out[k].push({ t, c: COLOR, s: r4(s), x: r4(p.x + s / 2), y: r4(p.y + s / 2) });
    boxes[k].push({ x: p.x, y: p.y, w: s, h: s });
  };

  // Bản đồ ý chấm theo tên chuẩn hoá & tổng điểm từng phần
  const detMap = new Map();
  for (const d of (Array.isArray(details) ? details : [])) {
    if (d && d.question) detMap.set(normQ(d.question), d);
  }
  const { map: grpMap } = groupTotals(details);
  const grpByNorm = new Map(Array.from(grpMap.entries()).map(([k, v]) => [normQ(k), { key: k, total: v }]));

  // ── Trang 1: điểm tổng + elip khoanh + dòng điểm từng phần + lời phê ──
  const r0 = ratioOf(0);
  const hasScore = score !== null && score !== undefined && score !== '' && Number.isFinite(Number(score));
  const sb = aiOut?.score_box && (aiOut.score_box.page == null || parseInt(aiOut.score_box.page, 10) === 1)
    ? ptOf(0, aiOut.score_box) : null;
  if (hasScore && style.total) {
    const sTot = 0.07 * style.scale;
    const txt = fmtTotal(score) + (style.outOf && Number(maxScore) > 0 ? `/${fmtTotal(maxScore)}` : '');
    const tw = txt.length * sTot * 0.52;
    const th = sTot * 1.05;
    const rxE = Math.max(tw * 0.68, sTot * 0.72); const ryE = sTot * 0.72;
    const cx0 = sb ? sb.x : 0.80 + tw / 2;
    const cy0 = sb ? sb.y : 0.03 + th / 2;
    // Con số phải nằm ở chỗ trống gần chỗ AI chọn (vòng khoanh được phép cắt nét in của ô Điểm)
    const p = findSpot(0, cx0 - tw / 2, cy0 - th / 2, tw, th, 0.15, 0.1, { inkW: 8, frameW: 1 });
    const cx = p.x + tw / 2; const cy = p.y + th / 2;
    addText(0, cx - tw / 2, cy - th / 2, txt, sTot, 1);
    boxes[0].push({ x: cx - rxE, y: cy - ryE, w: 2 * rxE, h: 2 * ryE });
    addPen(0, ellipsePoints(cx, cy, rxE, ryE, r0, 20));
  }

  const cb = aiOut?.comment_box && (aiOut.comment_box.page == null || parseInt(aiOut.comment_box.page, 10) === 1)
    ? ptOf(0, aiOut.comment_box) : null;
  const bx = cb ? cb.x : 0.55;
  const by0 = cb ? cb.y : 0.135;
  const rawSum = style.summary ? groupSummary(details) : '';
  const sumLine = rawSum && hasScore ? rawSum.replace(/=\s*[^=]+$/, `= ${fmt(score)}`) : rawSum;
  const fb = style.feedback && style.feedbackSentences > 0 ? cleanFeedback(feedback, style.feedbackSentences) : '';
  const VARIANTS = [[0.55, 1], [0.45, 1], [0.7, 0.9], [0.4, 0.85], [0.55, 0.75], [0.35, 0.72], [0.3, 0.65], [0.45, 0.62]];
  const clean = (p) => p.ink < 0.004 && !p.frame && !p.hit;
  // Đặt 1 khối chữ (text đã ngắt dòng theo bề rộng mw, cỡ s·sc) vào chỗ TRỐNG SẠCH trên trang k, gần (ax, ay):
  // không đè chữ học sinh / chữ in / khung in. Trả { s, text, p } của phương án tốt nhất (p.clean cho biết có sạch không).
  const fitBlock = (k, str, s0, ax, ay) => {
    let pick = null;
    for (const [mw, sc] of VARIANTS) {
      const sz = s0 * sc * style.scale; const t = wrapText(str, mw, sz);
      const p = findSpot(k, ax, ay, estW(t, sz), estH(t, sz), 1, ratioOf(k), { inkW: 25, frameW: 2 });
      const cand = { s: sz, text: t, p, clean: clean(p) };
      if (!pick || p.cost < pick.p.cost) pick = cand;
      if (cand.clean) return cand;
    }
    return pick;
  };
  // Dòng điểm từng phần: luôn ở trang 1 (gần điểm tổng)
  if (sumLine) {
    const b = fitBlock(0, sumLine, 0.024, bx, by0);
    addText(0, b.p.x, b.p.y, b.text, b.s);
  }
  // Lời phê: trang 1 nếu có chỗ sạch; không thì để SAU (cuối hàm) — tìm chỗ trống ở cuối bài (trang cuối → trang đầu)
  let fbDeferred = null;
  if (fb) {
    const str = `Lời phê: ${fb}`;
    const b = fitBlock(0, str, 0.022, bx, by0 + 0.06);
    if (b.clean || pages.length === 1) addText(0, b.p.x, b.p.y, b.text, b.s);
    else fbDeferred = { str, page1: b };
  }

  // Số ô mực trong khung (toạ độ chuẩn hoá) — 0 khi không có bản đồ mực
  const inkCells = (k, x1, y1, x2, y2) => {
    const m = ink[k];
    if (!m) return 0;
    const cx1 = clamp(Math.floor(x1 * m.W), 0, m.W); const cx2 = clamp(Math.ceil(x2 * m.W), 0, m.W);
    const cy1 = clamp(Math.floor(y1 * m.W), 0, m.H); const cy2 = clamp(Math.ceil(y2 * m.W), 0, m.H);
    if (cx2 <= cx1 || cy2 <= cy1) return 0;
    const W1 = m.W + 1; const I = m.I;
    return I[cy2 * W1 + cx2] - I[cy1 * W1 + cx2] - I[cy2 * W1 + cx1] + I[cy1 * W1 + cx1];
  };
  // Chỗ ghi điểm 1 ý: AI khoanh vùng bài làm (area) → tìm DÒNG CUỐI có mực trong vùng và đầu mút phải của dòng đó,
  // ghi ngay sau cuối dòng. AI không khoanh / vùng trống (AI nhầm) → null (dùng note dự phòng).
  const notePos = (k, it) => {
    const a = it.area;
    if (!ink[k] || !a || typeof a !== 'object') return null;
    const v = [a.x, a.y, a.x2, a.y2].map(num);
    if (v.some((t) => t === null)) return null;
    let x1 = X(Math.min(v[0], v[2]), k); let x2 = X(Math.max(v[0], v[2]), k);
    let y1 = Y(k, Math.min(v[1], v[3])); let y2 = Y(k, Math.max(v[1], v[3]));
    // nới khung một chút (AI hay khoanh hụt)
    x1 = Math.max(0, x1 - 0.01); x2 = Math.min(1, x2 + 0.02); y1 = Math.max(0, y1 - 0.01); y2 = Math.min(ratioOf(k), y2 + 0.015);
    if (x2 - x1 < 0.02 || y2 - y1 < 0.01) return null;
    const area = (x2 - x1) * (y2 - y1) * ink[k].W * ink[k].W;
    if (inkCells(k, x1, y1, x2, y2) < Math.max(3, area * 0.004)) return null; // khung trống → AI khoanh sai chỗ
    const step = 1 / ink[k].W;
    // dòng cuối: quét từ dưới lên tìm hàng có mực
    let yl = null;
    for (let y = y2 - step; y >= y1; y -= step) {
      if (inkCells(k, x1, y, x2, y + step) >= 2) { yl = y; break; }
    }
    if (yl === null) return null;
    const band = [Math.max(y1, yl - 0.022), yl + step];
    // đầu mút phải của dòng cuối
    let xr = null;
    for (let x = x2 - step; x >= x1; x -= step) {
      if (inkCells(k, x, band[0], x + step, band[1]) >= 1) { xr = x + step; break; }
    }
    if (xr === null) return null;
    return { x: Math.min(0.95, xr + 0.02), y: Math.max(0, band[1] - 0.03), anchored: true };
  };

  // ── Ghi chú từng ý chấm ──
  // Nhiều ý ĐÚNG cùng 1 vùng bài làm (vd các bước của 1 hình vẽ) → gộp thành 1 chữ "đ <tổng điểm>" để khỏi chồng chữ
  const okGroups = new Map(); // khoá vùng → ý đầu tiên
  const items = [];
  for (const it of (Array.isArray(aiOut?.items) ? aiOut.items : [])) {
    if (!it || typeof it !== 'object') continue;
    const det = detMap.get(normQ(it.q));
    const a = it.area;
    if (det && String(it.kind || '').toLowerCase() === 'ok' && a && typeof a === 'object' && [a.x, a.y, a.x2, a.y2].every((t) => num(t) !== null)) {
      const key = `${it.page}|${[a.x, a.y, a.x2, a.y2].map((t) => Math.round(num(t) / 25)).join(',')}`;
      const first = okGroups.get(key);
      if (first) { first._sum = round2((first._sum ?? Number(detMap.get(normQ(first.q)).points || 0)) + Number(det.points || 0)); continue; }
      okGroups.set(key, it);
    }
    items.push(it);
  }
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    const k = parseInt(it.page, 10) - 1;
    if (!(k >= 0 && k < pages.length)) continue;
    const det = detMap.get(normQ(it.q));
    if (!det) continue;

    const r = ratioOf(k);
    const kind = String(it.kind || '').toLowerCase();
    const isTN = /^TN(?:\s|$)/i.test(String(det.question || '').trim());
    const note = notePos(k, it) || ptOf(k, it.note);

    if (kind === 'ok') {
      if (isTN) continue; // TN đúng không ghi gì
      if (!note) continue;
      const rx = note.anchored ? 0.2 : 0.12; const ry = note.anchored ? 0.02 : 0.04;
      if (style.okMark === 'tich') placeSign(k, 'tick', note.x, note.y, rx, ry);
      const label = [style.okMark === 'd' ? 'đ' : '', style.points ? fmt(it._sum ?? det.points) : ''].filter(Boolean).join(' ');
      placeText(k, note.x, note.y, label, 0.03, rx, ry);
    } else if (kind === 'wrong') {
      let lineY = null; let lineX = null;
      if (it.line && typeof it.line === 'object') {
        const lx1 = num(it.line.x); const ly = num(it.line.y); const lx2 = num(it.line.x2);
        if (lx1 !== null && ly !== null && lx2 !== null) {
          lineX = Math.min(X(lx1, k), X(lx2, k));
          lineY = Y(k, ly);
          if (style.underline !== 'none') addPen(k, wavePoints(X(lx1, k), X(lx2, k), lineY, r, style.underline === 'line' ? 0 : 0.004));
          boxes[k].push({ x: lineX, y: lineY - 0.008, w: Math.abs(X(lx2, k) - X(lx1, k)), h: 0.016 }); // chữ không đè nét lượn
        }
      }
      const fix = style.fix ? cutText(it.fix, style.fixLen).replace(/^→\s*/, '') : '';
      if (fix) {
        const at = ptOf(k, it.fix_at) || (lineX !== null ? { x: lineX, y: Math.max(0, lineY - 0.026) } : note);
        const line = `→ ${fix}`; // lời sửa dài (theo câu lệnh) thì xuống dòng cho khỏi tràn trang
        if (at) placeText(k, at.x, at.y, line.length > 47 || style.scale > 1 ? wrapText(line, 0.52, 0.022 * style.scale) : line, 0.022, 0.1, 0.035);
      }
      if (note && style.wrongMark === 'cross') placeSign(k, 'cross', note.x, note.y);
      if (note && style.points) placeText(k, note.x, note.y, fmt(det.points), 0.03);
    } else if (kind === 'blank') {
      if (it.box && typeof it.box === 'object') {
        const x1 = num(it.box.x); const y1 = num(it.box.y); const x2 = num(it.box.x2); const y2 = num(it.box.y2);
        if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
          addPen(k, [X(x1, k), Y(k, y1), X(x2, k), Y(k, y2)]);
        }
      }
      if (note && style.points) placeText(k, note.x, note.y, '0', 0.03);
    } else if (kind === 'mc_wrong') {
      if (it.box && typeof it.box === 'object') {
        const x1 = num(it.box.x); const y1 = num(it.box.y); const x2 = num(it.box.x2); const y2 = num(it.box.y2);
        if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
          const midY = Y(k, (y1 + y2) / 2);
          addPen(k, [X(x1, k), midY, X(x2, k), midY]);
        }
      }
      const corr = cutText(it.correct, 10);
      if (corr && note) placeText(k, note.x, note.y, corr, 0.028, 0.08, 0.02);
    } else if (kind === 'review') {
      if (note) {
        const lbl = style.points && Number(det.points) > 0 ? `? GV xem lại — ${fmt(det.points)}` : '? GV xem lại';
        placeText(k, note.x, note.y, lbl, 0.024);
      }
    }
  }

  // ── Tổng điểm cuối mỗi bài (khoanh tròn) ──
  for (const sec of (style.sections && Array.isArray(aiOut?.sections) ? aiOut.sections : [])) {
    if (!sec || typeof sec !== 'object') continue;
    const k = parseInt(sec.page, 10) - 1;
    if (!(k >= 0 && k < pages.length)) continue;
    const g = grpByNorm.get(normQ(sec.key));
    if (!g) continue;
    const pt = ptOf(k, sec);
    if (!pt) continue;
    const s = 0.03 * style.scale;
    const label = `${g.key}: ${fmt(g.total)}`;
    const tw = label.length * s * 0.5;
    const th = s * 1.1;
    // Cả vòng khoanh ở chỗ trống, không chồng chữ đỏ khác
    const ex = tw * 0.12; const ey = th * 0.3;
    const p = findSpot(k, pt.x - ex, pt.y - ey, tw + 2 * ex, th + 2 * ey, 0.12, 0.08);
    const x = p.x + ex; const y = p.y + ey;
    addText(k, x, y, label, s);
    boxes[k].push({ x: p.x, y: p.y, w: tw + 2 * ex, h: th + 2 * ey });
    addPen(k, ellipsePoints(x + tw / 2, y + th / 2, tw * 0.62, th * 0.75, ratioOf(k), 20));
  }

  // Lời phê chưa có chỗ sạch ở trang 1 → chỗ trống ở cuối bài (ưu tiên trang cuối, phần dưới trang)
  if (fbDeferred) {
    let done = false;
    for (let k = pages.length - 1; k >= 1 && !done; k--) {
      const b = fitBlock(k, fbDeferred.str, 0.022, 0.08, ratioOf(k) * 0.85);
      if (b.clean) { addText(k, b.p.x, b.p.y, b.text, b.s); done = true; }
    }
    if (!done) { const b = fbDeferred.page1; addText(0, b.p.x, b.p.y, b.text, b.s); }
  }

  return out;
}

// Cỡ ảnh trang gửi AI = đúng cỡ AI nhìn thấy (API tự thu nhỏ ảnh quá ~1,15 megapixel / cạnh dài > 1568) → toạ độ điểm
// ảnh AI trả về khớp ảnh này.
function sentDims(p) {
  const s = Math.min(1, 1568 / Math.max(p.w, p.h), Math.sqrt(1.1e6 / (p.w * p.h)));
  return { w: Math.round(p.w * s), h: Math.round(p.h * s) };
}
// Thu ảnh về cỡ gửi AI + phủ lưới toạ độ ĐIỂM ẢNH (vạch đậm có số mỗi 100, vạch mờ mỗi 50) lên BẢN SAO ảnh → AI đọc
// vị trí chính xác hơn. Ảnh lưu / ảnh vẽ bút đỏ vẫn là ảnh gốc.
async function withGrid(p, { w: W, h: H } = sentDims(p)) {
  const fsz = Math.max(11, Math.round(W / 75));
  let g = '';
  for (let v = 50; v < Math.max(W, H); v += 50) {
    const x = v; const y = v; const major = v % 100 === 0;
    const st = major ? 'stroke="#00A0E0" stroke-opacity="0.45" stroke-width="1.5"' : 'stroke="#00A0E0" stroke-opacity="0.2" stroke-width="1"';
    if (x < W) g += `<line x1="${f2(x)}" y1="0" x2="${f2(x)}" y2="${H}" ${st}/>`;
    if (y < H) g += `<line x1="0" y1="${f2(y)}" x2="${W}" y2="${f2(y)}" ${st}/>`;
    if (major) {
      if (x < W) g += `<text x="${f2(x + 2)}" y="${fsz}" font-size="${fsz}" fill="#0070C0" font-family="sans-serif">${v}</text>`;
      if (y < H) g += `<text x="2" y="${f2(y - 2)}" font-size="${fsz}" fill="#0070C0" font-family="sans-serif">${v}</text>`;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${g}</svg>`;
  const base = await sharp(p.data).resize({ width: W, height: H, fit: 'fill' }).toBuffer();
  return sharp(base).composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).jpeg({ quality: 80 }).toBuffer();
}

// Bản đồ mực của 1 trang (ảnh thu nhỏ rộng 250, điểm tối = chữ/hình học sinh, dòng kẻ vở mờ không tính) — ảnh tích phân
// để đếm nhanh số ô có mực trong 1 khung. Toạ độ ô = toạ độ chuẩn hoá theo chiều rộng × W.
async function inkMapOf(p) {
  const W = 250; const H = Math.max(1, Math.round((W * p.h) / p.w));
  const { data, info } = await sharp(p.data).resize({ width: W, height: H, fit: 'fill' }).greyscale().raw()
    .toBuffer({ resolveWithObject: true });
  const ch = info.channels; const W1 = W + 1;
  const bin = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) bin[i] = data[i * ch] < INK_LUM ? 1 : 0;
  // Bỏ dòng kẻ vở / khung in (vệt ngang dài ≥ 14% rộng, vệt dọc dài ≥ 40% cao): viết đè lên dòng kẻ vẫn là chỗ trống
  const keep = Uint8Array.from(bin);
  const frame = new Uint8Array(W * H); // khung / đường kẻ của mẫu giấy in (ô Điểm, ô Nhận xét…) — chữ đỏ không được cắt qua
  const minH = Math.round(W * 0.14); const minV = Math.round(H * 0.4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W;) {
      if (!bin[y * W + x]) { x++; continue; }
      let e = x; while (e < W && (bin[y * W + e] || (e + 1 < W && bin[y * W + e + 1]))) e++;
      if (e - x >= minH) for (let t = x; t < e; t++) { keep[y * W + t] = 0; if (e - x < W * 0.7) frame[y * W + t] = 1; }
      x = e + 1;
    }
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H;) {
      if (!bin[y * W + x]) { y++; continue; }
      let e = y; while (e < H && (bin[e * W + x] || (e + 1 < H && bin[(e + 1) * W + x]))) e++;
      if (e - y >= minV) for (let t = y; t < e; t++) { keep[t * W + x] = 0; frame[t * W + x] = 1; }
      y = e + 1;
    }
  }
  const minV2 = Math.round(H * 0.04);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H;) {
      if (!bin[y * W + x]) { y++; continue; }
      let e = y; while (e < H && bin[e * W + x]) e++;
      // chỉ nét dọc mảnh (1–2 ô) mới là cạnh khung; chữ viết tay dày/ngắn hơn
      const thin = (yy) => !(x > 1 && bin[yy * W + x - 2]) || !(x + 2 < W && bin[yy * W + x + 2]);
      if (e - y >= minV2 && thin(Math.floor((y + e) / 2))) for (let t = y; t < e; t++) frame[t * W + x] = 1;
      y = e + 1;
    }
  }
  const integ = (a) => {
    const I = new Uint32Array(W1 * (H + 1));
    for (let y = 0; y < H; y++) {
      let row = 0;
      for (let x = 0; x < W; x++) {
        row += a[y * W + x];
        I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row;
      }
    }
    return I;
  };
  return { W, H, I: integ(keep), L: integ(frame) };
}
const inkMaps = (pages) => Promise.all(pages.map((p) => (p?.data ? inkMapOf(p).catch(() => null) : null)));

// pages: [{ data: JPEG, w, h }] đúng thứ tự trang như màn chấm → { v:1, by:'ai', pages: MarkItem[][] }
async function annotatePages(pages, { details, maxScore, score, answerPath, feedback, style = DEFAULTS.pen } = {}) {
  if (!pages || !pages.length) throw new Error('Không có trang bài làm để chấm bút đỏ');
  const n = pages.length;
  const content = [];
  const dims = [];
  for (const [i, p] of pages.entries()) {
    const d = sentDims(p); dims.push(d);
    content.push(text(`TRANG ${i + 1} (ảnh rộng ${d.w} × cao ${d.h} điểm ảnh):`));
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: (await withGrid(p, d)).toString('base64') } });
  }
  // File đáp án đặt ĐẦU TIÊN, đúng y các khối lượt chấm vừa gửi (kể cả khi chỉ trích vài trang) → đọc lại cache của lượt
  // chấm, phần này chỉ còn 5% giá. Đổi thứ tự hoặc chèn gì phía trước là mất cache.
  const hasAnswer = !!answerPath && fs.existsSync(answerPath);
  if (hasAnswer) {
    const blocks = require('./answerKeyPages').recentAnswerBlocks(answerPath) || [await fileBlock(answerPath)];
    content.unshift(...blocks.slice(0, -1), cached(blocks[blocks.length - 1]),
      text(`(Hết FILE ĐÁP ÁN / BAREM CỦA ĐỀ.) Từ đây là ${pages.length} trang BÀI LÀM CỦA HỌC SINH:`));
  }
  const det = compactDetails(details);
  content.push(text(`Trên đây là ${hasAnswer ? 'file đáp án, rồi đến ' : ''}${n} trang bài làm viết tay môn Toán của MỘT học sinh (đúng thứ tự trang), đã được chấm xong.
KẾT QUẢ CHẤM (JSON, mỗi mục là 1 câu/ý: ket_qua = correct đúng | wrong sai | partial đúng một phần):
${JSON.stringify(det)}

NHIỆM VỤ: bạn CHỈ ĐỊNH VỊ các vị trí để hệ thống tự viết bút đỏ — KHÔNG tự tính hay viết điểm.
Toạ độ là số nguyên tính bằng ĐIỂM ẢNH của CHÍNH ảnh trang đó (x: 0 mép trái → rộng; y: 0 mép trên → cao; cỡ ảnh ghi ở dòng "TRANG n"); "page" đánh số từ 1 đến ${n}.
Mỗi ảnh có LƯỚI TOẠ ĐỘ xanh nhạt theo điểm ảnh (vạch đậm mỗi 100 điểm ảnh, số ghi ở mép trên và mép trái; vạch mờ mỗi 50) — ĐỌC TOẠ ĐỘ THEO LƯỚI, không ước lượng. Lưới chỉ để định vị, không phải nội dung bài.
Trước khi chọn một chỗ để ghi chữ đỏ, kiểm tra theo lưới rằng chỗ đó TRỐNG (không có chữ/hình của học sinh, không có chữ in của đề).

Quy tắc định vị:
- score_box: TÂM phần trống của ô ghi điểm in sẵn trên trang 1 (ô "Điểm", "Điểm bài thi", "Ghi bằng số"…). Không có ô in sẵn → TÂM một chỗ TRỐNG rộng (≈ 1/7 rộng × 1/15 cao ảnh) ở phần đầu trang 1. Luôn trả về, không null.
- comment_box: góc trên trái phần TRỐNG của ô "Nhận xét của thầy/cô" (hoặc ô "Lời phê") trên trang 1. Không có → góc trên trái một vùng TRỐNG rộng (≈ 1/2 rộng × 1/10 cao ảnh) ở phần đầu trang 1, không trùng score_box. Luôn trả về, không null.
- items: mỗi ý tìm thấy trên bài làm (q phải KHỚP ĐÚNG tên "cau" trong KẾT QUẢ CHẤM):
  + area: {x,y,x2,y2} khung bao QUANH TOÀN BỘ phần bài làm của ý đó (mọi dòng học sinh viết cho ý, từ dòng đầu đến dòng cuối; bài chia 2 cột thì chỉ cột của ý đó). Hệ thống tự tìm cuối dòng cuối trong khung để ghi điểm — khung phải ôm sát chữ, không lấn sang ý khác.
  + note: (dự phòng) chỗ trống ngay bên phải dòng cuối của ý.
  + kind="ok": ý tự luận đúng. Câu trắc nghiệm ("TN …") đúng KHÔNG cần liệt kê.
  + kind="wrong": ý tự luận sai hoặc đúng một phần (có làm):
    • line: ngay dưới dòng sai đầu tiên (x → x2 phủ đoạn sai, cùng cao độ y).
    • fix: lời sửa ngắn ≤ ${style.fixLen - 5} ký tự (vd "x−4=±1 → x=5; x=3" hoặc "thiếu: …"), dùng Unicode (x², √, −, ≤…), KHÔNG LaTeX.
    • fix_at: chỗ trống ngay trên hoặc cạnh dòng sai (không đè chữ học sinh).
  + kind="blank": câu/ý học sinh bỏ trống: box = {x,y,x2,y2} phủ vùng trống đó.
  + kind="mc_wrong": câu trắc nghiệm sai: box = {x,y,x2,y2} đúng chỗ đáp án HS chọn; correct = chữ cái đáp án đúng (vd "C").
  + kind="review": câu có nhận xét bắt đầu "? GV xem lại".
- sections: chỗ trống ở lề phải ngay sau ý cuối của mỗi bài/phần (key "TN" cho trắc nghiệm, "B1", "B2"… theo số bài).
${style.note ? `\nCÂU LỆNH CỦA GIÁO VIÊN về cách viết trên bài — ưu tiên hơn các quy tắc trên khi chọn chỗ và viết "fix" (không đổi định dạng JSON, không đổi điểm):\n"""${style.note}"""\n` : ''}
Chỉ trả về JSON THUẦN (không markdown, không giải thích):
{"score_box":{"page":1,"x":0,"y":0}|null,"comment_box":{"page":1,"x":0,"y":0}|null,"items":[{"q":"<đúng tên câu>","page":1,"kind":"ok|wrong|blank|mc_wrong|review","area":{"x":0,"y":0,"x2":0,"y2":0},"note":{"x":0,"y":0},"line":{"x":0,"y":0,"x2":0},"fix":"...","fix_at":{"x":0,"y":0},"box":{"x":0,"y":0,"x2":0,"y2":0},"correct":"A"}],"sections":[{"key":"B1","page":1,"x":0,"y":0}]}`));

  const parse = (raw) => {
    const { parseJsonLoose } = require('./aiGrading');
    const obj = parseJsonLoose(raw);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw parseError('AI không trả về JSON hợp lệ');
    if (obj.items !== undefined && !Array.isArray(obj.items)) throw parseError('Trường items không phải mảng');
    if (!Array.isArray(obj.items)) obj.items = [];
    return obj;
  };
  let out = null;
  try {
    // Luôn gọi trực tiếp (kể cả khi được gọi từ hàng đợi chấm nền đang ở chế độ lô): realtime:true trong scope
    ({ out } = await runInBatchScope(
      () => generate('annotate', content, parse, 'ai-marks', { maxTokens: 16000, forceRealtime: true, autoCache: true }),
      { realtime: true },
    ));
  } catch (err) {
    if (err?.code === 'AI_OFF') throw err;
    console.warn(`[ai-marks] AI định vị lỗi, chỉ ghi phần trang 1: ${redactSecrets(String(err?.message || err)).slice(0, 200)}`);
    out = null;
  }
  if (process.env.AI_MARKS_DUMP && out) {
    try { fs.writeFileSync(path.join(process.env.AI_MARKS_DUMP, `ai-marks-${Date.now()}.json`), JSON.stringify(out, null, 1)); } catch { /* bỏ qua */ }
  }
  const ink = await inkMaps(pages);
  return { v: 1, by: 'ai', pages: toMarkPages(out, pages, { details, score, maxScore, feedback, ink, dims, style }) };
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
      + ` font-family="'Times New Roman', 'DejaVu Serif', serif" font-size="${f2(fs_)}"${it.b ? ' font-weight="bold"' : ''}${it.i ? ' font-style="italic"' : ''}`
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

// Bài trong lớp: xoay trang nằm ở page_layout (không đụng file gốc của học sinh) → đổi góc xoay theo câu lệnh của giáo viên.
// Gọi ngay trước khi vẽ lại bút đỏ nên nét chấm luôn khớp bố cục mới. Giáo viên tự xoay ('manual') thì giữ nguyên.
async function commandLayout(row) {
  const mode = (await readCommand(row.note)).rotate;
  const db = getDb();
  let cur = null;
  try { cur = JSON.parse(row.page_layout || 'null'); } catch { cur = null; }
  if (mode === 'auto') {
    if (cur?.cmd && cur.by !== 'manual') db.prepare('UPDATE submissions SET page_layout=NULL WHERE id=?').run(row.id); // bỏ lệnh xoay cũ → AI xoay lại
    return;
  }
  const l = await require('./submissionPdf').getLayout(row.id);
  if (!l || !['ai', 'auto'].includes(l.by)) return;
  const next = { ...l, by: 'ai', cmd: mode, rot: l.files.map((n) => (mode === 'off' || isPdfName(n) ? 0 : mode)) };
  db.prepare('UPDATE submissions SET page_layout=? WHERE id=?').run(JSON.stringify(next), row.id);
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
      row = db.prepare(`SELECT s.id,s.files,s.file_path,s.marks,s.marked_files,s.score,s.feedback,s.grading_details,s.page_layout,h.max_score,h.answer_file,h.grading_note note
        FROM submissions s JOIN homework h ON h.id=s.homework_id WHERE s.id=?`).get(id);
      if (!row || hasHandMarks(row)) return;
      if (!filenamesOf(row).some(isPageFile)) return;
      if (row.score === null || row.score === undefined || !parseDetails(row.grading_details)?.length) return;
      answerPath = row.answer_file ? path.join(__dirname, '../../uploads/homework', row.answer_file) : null;
      maxScore = row.max_score;
      await commandLayout(row);
      ({ pages } = await submissionPages({ ...row, marked_files: null }, { preferMarked: false }));
    } else if (kind === 'trial') {
      const { TRIAL_DIR } = require('./trialGrading');
      table = 'trial_submissions'; dir = TRIAL_DIR;
      row = db.prepare(`SELECT s.id,s.files,s.marks,s.marked_files,s.score,s.feedback,s.grading_details,s.page_layout,a.max_score,a.answer_file,a.note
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

    const style = (await readCommand(row.note)).pen;
    if (!style.on) { // giáo viên ra lệnh không viết bút đỏ → bỏ cả bản AI đã vẽ lần chấm trước
      const old = jsonList(row.marked_files);
      if (old.length && db.prepare(`UPDATE ${table} SET marked_files=NULL,marks=NULL WHERE id=? AND marks IS ? AND marked_files IS ?`).run(id, row.marks, row.marked_files).changes) rmIn(dir, old);
      return;
    }
    const marks = await annotatePages(pages, { details: parseDetails(row.grading_details), maxScore, score: row.score, answerPath, feedback: row.feedback, style });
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

module.exports = { inkMapOf, annotatePages, renderMarkedPages, pagesFromFiles, trialLayout, aiMarkSubmission, toMarkPages, groupSummary, hasHandMarks };
