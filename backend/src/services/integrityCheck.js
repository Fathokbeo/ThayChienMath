// Kiểm tra NỀN ảnh bài làm học sinh tự nộp: phát hiện dấu hiệu ảnh AI tạo hoặc chụp màn hình lời giải.
// Chỉ đánh dấu để giáo viên xem xét — KHÔNG trừ điểm, KHÔNG từ chối bài, KHÔNG ảnh hưởng chấm điểm.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { getDb } = require('../db/database');
const { filenamesOf } = require('./submissionPdf');
const { claudeReady, generate, text, parseError, runInBatchScope } = require('./claudeClient');

const SUB_DIR = path.join(__dirname, '../../uploads/submissions');
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.gif']);
const isImageName = (name) => IMAGE_EXT.has(path.extname(String(name || '')).toLowerCase());

// Độ phân giải màn hình điện thoại phổ biến (cả 2 chiều xoay đều khớp)
const PHONE_RES = new Set([
  // iPhone
  '750x1334', '828x1792', '1125x2436', '1170x2532', '1179x2556',
  '1206x2622', '1242x2688', '1284x2778', '1290x2796', '1320x2868',
  // Android
  '720x1520', '720x1600', '1080x1920', '1080x2160', '1080x2280',
  '1080x2340', '1080x2400', '1080x2412', '1440x2960', '1440x3040',
  '1440x3088', '1440x3120', '1440x3200',
]);

// Không có 'c2pa': điện thoại đời mới (Pixel, Galaxy) gắn chứng chỉ C2PA cho cả ảnh chụp THẬT; ảnh AI trong C2PA/IPTC
// ghi digitalSourceType = trainedAlgorithmicMedia.
const AI_META_RE = /\b(trainedAlgorithmicMedia|OpenAI|DALL[-·]E|ChatGPT|Midjourney|Stable\s*Diffusion|Firefly|Imagen|Gemini|SynthID|Leonardo|Ideogram|Flux|NovelAI|ComfyUI)\b/i;
const AI_PNG_PARAM_RE = /(Steps:|Sampler|seed)/i;
const SCREENSHOT_NAME_RE = /screenshot|screen ?shot|chụp màn hình|screencap|capture/i;
const AI_NAME_RE = /chatgpt image|dall.?e|midjourney|gemini_generated|firefly|leonardo|ideogram|grok/i;

const matchesPhoneRes = (w, h) => PHONE_RES.has(`${w}x${h}`) || PHONE_RES.has(`${h}x${w}`);

// ── Đọc EXIF TIFF tối giản (không thêm dependency) ──────────────────────────────────────────────
// Đọc IFD0: 0x010F Make, 0x0110 Model, 0x0131 Software, 0x010E ImageDescription; ExifIFD: 0x9286 UserComment.
function parseExifBuffer(buf) {
  const out = { make: '', model: '', software: '', imageDescription: '', userComment: '' };
  if (!Buffer.isBuffer(buf) || buf.length < 8) return out;
  let base = 0;
  if (buf.length >= 14 && buf.toString('ascii', 0, 6) === 'Exif\0\0') base = 6;
  const endian = buf.toString('ascii', base, base + 2);
  if (endian !== 'II' && endian !== 'MM') return out;
  const le = endian === 'II';
  const u16 = (o) => (o + 2 <= buf.length ? (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o)) : 0);
  const u32 = (o) => (o + 4 <= buf.length ? (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o)) : 0);
  if (u16(base + 2) !== 42) return out;

  const readString = (type, count, valOffPos) => {
    if (!count || count > 65536) return '';
    const rawPos = count <= 4 ? valOffPos : base + u32(valOffPos);
    if (rawPos < 0 || rawPos + count > buf.length) return '';
    let slice = buf.subarray(rawPos, rawPos + count);
    // EXIF UserComment (type 7 UNDEFINED) có 8 byte đầu ghi bảng mã
    if (type === 7 && slice.length >= 8) {
      const prefix = slice.toString('ascii', 0, 8);
      if (prefix.startsWith('ASCII') || prefix.startsWith('JIS') || prefix === '\0\0\0\0\0\0\0\0') {
        slice = slice.subarray(8);
      } else if (prefix.startsWith('UNICODE')) {
        const body = slice.subarray(8);
        if (le) return body.toString('utf16le').replace(/\0/g, '').trim();
        // UTF-16BE → đổi byte sang UTF-16LE để đọc
        const swapped = Buffer.from(body);
        for (let i = 0; i + 1 < swapped.length; i += 2) { const t = swapped[i]; swapped[i] = swapped[i + 1]; swapped[i + 1] = t; }
        return swapped.toString('utf16le').replace(/\0/g, '').trim();
      }
    }
    return slice.toString('utf8').replace(/\0/g, '').trim();
  };

  const readIfd = (relOff) => {
    const pos = base + relOff;
    if (relOff <= 0 || pos + 2 > buf.length) return null;
    const n = u16(pos);
    const entries = new Map();
    for (let i = 0; i < n; i++) {
      const ep = pos + 2 + i * 12;
      if (ep + 12 > buf.length) break;
      const tag = u16(ep);
      const type = u16(ep + 2);
      const count = u32(ep + 4);
      entries.set(tag, { type, count, valOffPos: ep + 8 });
    }
    return entries;
  };

  const ifd0 = readIfd(u32(base + 4));
  if (!ifd0) return out;
  const getStr = (ifd, tag) => {
    const e = ifd.get(tag);
    return e ? readString(e.type, e.count, e.valOffPos) : '';
  };
  out.make = getStr(ifd0, 0x010F);
  out.model = getStr(ifd0, 0x0110);
  out.software = getStr(ifd0, 0x0131);
  out.imageDescription = getStr(ifd0, 0x010E);

  const exifPtr = ifd0.get(0x8769);
  if (exifPtr) {
    const exifIfd = readIfd(u32(exifPtr.valOffPos));
    if (exifIfd) out.userComment = getStr(exifIfd, 0x9286);
  }
  return out;
}

// Đọc nhanh các chunk tEXt / iTXt trong file PNG (chứa parameters/prompt của Stable Diffusion, ComfyUI…)
function readPngTextChunks(filePath) {
  const out = [];
  try {
    const buf = fs.readFileSync(filePath);
    if (buf.length < 8 || buf[0] !== 0x89 || buf.toString('ascii', 1, 4) !== 'PNG') return out;
    let off = 8;
    while (off + 12 <= buf.length) {
      const len = buf.readUInt32BE(off);
      const type = buf.toString('ascii', off + 4, off + 8);
      if (off + 12 + len > buf.length) break;
      if (type === 'tEXt' || type === 'iTXt') {
        const data = buf.subarray(off + 8, off + 8 + len);
        const nul = data.indexOf(0);
        if (nul > 0) {
          const keyword = data.toString('latin1', 0, nul);
          const textVal = data.toString('utf8', nul + 1).replace(/\0/g, ' ');
          out.push({ keyword, text: textVal });
        }
      } else if (type === 'IEND') {
        break;
      }
      off += 12 + len;
    }
  } catch { /* bỏ qua */ }
  return out;
}

// Kiểm tra dải trên cùng (~4% chiều cao) có phẳng 1 màu (≥ 70%) kèm biểu tượng/chữ khác màu không
async function hasStatusBarStrip(filePath) {
  const { data, info } = await sharp(filePath, { failOn: 'none' })
    .rotate()
    .resize({ width: 400, kernel: 'nearest', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  const ch = info.channels;
  if (W < 20 || H < 50 || ch < 3) return false;
  const stripH = Math.max(4, Math.round(H * 0.04));
  const total = W * stripH;
  const counts = new Map();
  let maxCount = 0;
  for (let i = 0; i < total; i++) {
    const p = i * ch;
    const key = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
    const c = (counts.get(key) || 0) + 1;
    counts.set(key, c);
    if (c > maxCount) maxCount = c;
  }
  const ratio = maxCount / total;
  return ratio >= 0.7 && maxCount < total;
}

// ── 2a. Dấu hiệu RẺ (sharp metadata + pixel, không gọi AI) ──────────────────────────────────────
async function analyzeImageCheap(filePath, originalName = '') {
  const empty = { kind: null, confidence: 0, strong: false, signals: [], camera: false, width: 0, height: 0 };
  if (!filePath || !fs.existsSync(filePath)) return empty;

  let meta;
  try {
    meta = await sharp(filePath, { failOn: 'none' }).metadata();
  } catch {
    return empty;
  }

  const width = meta.width || 0;
  const height = meta.height || 0;
  const exif = parseExifBuffer(meta.exif);
  const camera = Boolean(exif.make || exif.model);
  const xmpStr = Buffer.isBuffer(meta.xmp) ? meta.xmp.toString('utf8') : (typeof meta.xmp === 'string' ? meta.xmp : '');

  const comments = Array.isArray(meta.comments) ? [...meta.comments] : [];
  if (meta.format === 'png') {
    for (const c of readPngTextChunks(filePath)) comments.push(c);
  }

  const signals = [];
  let bestKind = null;
  let bestConf = 0;
  let strong = false;

  const setStrong = (kind, conf, signal) => {
    signals.push(signal);
    if (!strong || conf > bestConf) {
      bestKind = kind;
      bestConf = conf;
      strong = true;
    }
  };

  // 1. Dấu hiệu AI tạo trong siêu dữ liệu (strong, conf ≥ 0.9)
  const metaBlob = [xmpStr, exif.software, exif.imageDescription, exif.userComment, ...comments.map((c) => `${c.keyword || ''} ${c.text || ''}`)].join('\n');
  const aiMatch = metaBlob.match(AI_META_RE);
  if (aiMatch) {
    setStrong('ai_generated', 0.95, `siêu dữ liệu ảnh chứa dấu hiệu AI (${aiMatch[1]})`);
  }
  const sdParam = comments.find((c) => /^(parameters|prompt)$/i.test(String(c.keyword || '').trim()) && AI_PNG_PARAM_RE.test(String(c.text || '')));
  if (sdParam) {
    setStrong('ai_generated', 0.95, 'siêu dữ liệu PNG chứa tham số sinh ảnh AI');
  }

  // 2. Dấu hiệu chụp màn hình trong EXIF/XMP (strong, conf 0.9)
  const isExifScreenshot = /^screenshot$/i.test(exif.userComment)
    || /screenshot/i.test(exif.software)
    || /UserComment[^>]*>[^<]*Screenshot/i.test(xmpStr);
  if (isExifScreenshot) {
    setStrong('screenshot', 0.9, 'siêu dữ liệu ảnh ghi nhận là ảnh chụp màn hình');
  }

  // 3. Tên file gốc (strong)
  const orig = String(originalName || '');
  if (orig && AI_NAME_RE.test(orig)) {
    setStrong('ai_generated', 0.85, 'tên file gốc có từ khóa công cụ tạo ảnh AI');
  }
  if (orig && SCREENSHOT_NAME_RE.test(orig)) {
    setStrong('screenshot', 0.8, 'tên file gốc có từ khóa chụp màn hình');
  }

  // 4. Tín hiệu yếu về chụp màn hình (bỏ qua nếu có EXIF máy ảnh)
  if (!strong && !camera) {
    let weakConf = 0;
    if (width && height && matchesPhoneRes(width, height)) {
      weakConf = 0.6;
      signals.push(`kích thước trùng màn hình điện thoại (${width}×${height})`);
    }
    try {
      if (await hasStatusBarStrip(filePath)) {
        signals.push('dải trên giống thanh trạng thái');
        weakConf = weakConf > 0 ? Math.min(0.75, Math.max(0.65, weakConf + 0.1)) : 0.65;
      }
    } catch { /* bỏ qua lỗi đọc pixel */ }

    if (weakConf > 0) {
      bestKind = 'screenshot';
      bestConf = Math.min(0.75, weakConf);
    }
  }

  return { kind: bestKind, confidence: bestConf, strong, signals, camera, width, height };
}

// ── 2b. AI thị giác (chỉ cho ảnh chưa có kết luận strong) ───────────────────────────────────────
function parseAiIntegrity(raw) {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw parseError('AI không trả về JSON hợp lệ');
  let obj;
  try { obj = JSON.parse(raw.slice(start, end + 1)); } catch { throw parseError('JSON từ AI bị hỏng'); }
  if (!obj || !Array.isArray(obj.images)) throw parseError('Thiếu mảng images trong kết quả AI');
  const validKinds = new Set(['none', 'ai_generated', 'screenshot']);
  return obj.images.map((it) => {
    const kind = validKinds.has(it?.kind) ? it.kind : 'none';
    const rawConf = Number(it?.confidence);
    const confidence = Number.isFinite(rawConf) ? Math.max(0, Math.min(1, rawConf)) : 0;
    const reason = String(it?.reason || '').trim().slice(0, 200);
    return { index: Number(it?.index), kind, confidence, reason };
  });
}

async function analyzeWithAi(subId, items) {
  if (!items.length) return { status: 'not_needed', results: new Map() };
  if (!claudeReady()) return { status: 'skipped', results: new Map() };

  // Thu nhỏ ảnh (đỡ token); ảnh không đọc được (vd HEIC) thì bỏ qua ảnh đó, không làm hỏng cả lượt
  const selected = [];
  const bufs = [];
  for (const item of items) {
    if (selected.length >= 4) break;
    try {
      bufs.push(await sharp(item.filePath, { failOn: 'none' })
        .rotate()
        .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 75 })
        .toBuffer());
      selected.push(item);
    } catch (err) {
      console.warn(`[integrity] #${subId} bỏ qua ${item.file}: ${err.message}`);
    }
  }
  if (!selected.length) return { status: 'error', results: new Map() };
  const content = [];
  for (let i = 0; i < selected.length; i++) {
    const item = selected[i];
    const idx = i + 1;
    const buf = bufs[i];
    const hint = item.cheap.signals.length ? ` (tín hiệu kỹ thuật: ${item.cheap.signals.join('; ')})` : '';
    content.push(text(`Ảnh ${idx}${hint}:`));
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: buf.toString('base64') } });
  }

  content.push(text(`Kiểm tra ${selected.length} ảnh bài làm học sinh ở trên (đánh số 1..${selected.length}) xem có dấu hiệu gian lận không:
- "none": ảnh chụp giấy viết tay thật, ảnh scan bằng app (CamScanner…), hoặc chụp màn hình lại chính ảnh bài viết tay của mình (vd mở trong Zalo rồi chụp màn hình) KHÔNG phải gian lận → trả "none".
- "screenshot": CHỈ khi thấy giao diện web/app/kết quả tìm kiếm/app giải toán (Photomath, Gauth, Qanda, Google Lens, ChatGPT…) hoặc lời giải đánh máy lấy từ mạng.
- "ai_generated": chữ viết tay quá đều/giả, nét lặp, giấy/ánh sáng phi thực, chữ vô nghĩa, dấu hiệu ảnh sinh bằng AI.
- Không chắc → đặt confidence thấp.

Trả về DUY NHẤT JSON thuần (không markdown, không giải thích):
{"images":[{"index":1,"kind":"none"|"ai_generated"|"screenshot","confidence":0..1,"reason":"≤ 25 từ tiếng Việt"}]}`));

  try {
    const { out } = await runInBatchScope(
      () => generate('integrity', content, parseAiIntegrity, `integrity #${subId}`, { maxTokens: 1500 }),
      { cache: 'off' },
    );
    const results = new Map();
    for (const r of out) {
      if (Number.isInteger(r.index) && r.index >= 1 && r.index <= selected.length) {
        results.set(selected[r.index - 1].page, r);
      }
    }
    return { status: 'ok', results };
  } catch (err) {
    if (err.code === 'AI_OFF') return { status: 'skipped', results: new Map() };
    console.warn(`[integrity] #${subId} AI lỗi: ${String(err.message).slice(0, 180)}`);
    return { status: 'error', results: new Map() };
  }
}

// ── 2c. Kiểm tra 1 bài nộp + gộp kết quả ────────────────────────────────────────────────────────
async function checkSubmission(subId, originalNames = {}) {
  const db = getDb();
  const sub = db.prepare('SELECT id, file_path, files, submitted_at FROM submissions WHERE id=?').get(subId);
  if (!sub) return null;

  const initialSubmittedAt = sub.submitted_at;
  const allFiles = filenamesOf(sub);
  const imageItems = [];
  allFiles.forEach((file, idx) => {
    if (!isImageName(file)) return;
    imageItems.push({
      page: idx + 1,
      file,
      filePath: path.join(SUB_DIR, file),
      originalName: originalNames?.[file] || '',
    });
  });

  // Không có file ảnh → status NULL
  if (!imageItems.length) {
    const cur = db.prepare('SELECT submitted_at FROM submissions WHERE id=?').get(subId);
    if (cur && cur.submitted_at === initialSubmittedAt) {
      db.prepare(`UPDATE submissions SET
        integrity_status=NULL, integrity_kind=NULL, integrity_confidence=NULL,
        integrity_reason=NULL, integrity_details=NULL, integrity_checked_at=NULL
        WHERE id=?`).run(subId);
    }
    return { status: null, details: [] };
  }

  // Bước 1: phân tích rẻ từng ảnh
  for (const item of imageItems) {
    item.cheap = await analyzeImageCheap(item.filePath, item.originalName);
  }

  // Bước 2: AI thị giác cho ảnh chưa có kết luận strong
  const needAi = imageItems.filter((it) => !it.cheap.strong && fs.existsSync(it.filePath));
  const aiRes = await analyzeWithAi(subId, needAi);

  // Bước 3: gộp kết quả theo từng ảnh
  const details = imageItems.map((item) => {
    const c = item.cheap;
    let kind = null;
    let confidence = 0;
    let reason = '';
    let source = 'metadata';
    let aiTag = null;

    if (c.strong) {
      kind = c.kind;
      confidence = c.confidence;
      reason = c.signals[0] || '';
      source = 'metadata';
    } else if (aiRes.status === 'ok' && aiRes.results.has(item.page)) {
      const a = aiRes.results.get(item.page);
      if (a.kind === 'none') {
        // Tín hiệu yếu (kích thước màn hình, dải trên phẳng) không phân biệt được chụp màn hình lời giải với chụp
        // màn hình lại chính ảnh bài viết tay → AI đã xem nội dung và thấy bình thường thì bỏ nghi vấn.
        kind = null;
        confidence = 0;
        reason = a.reason;
        source = 'ai';
      } else {
        kind = a.kind;
        confidence = a.confidence;
        reason = a.reason;
        source = 'ai';
      }
    } else {
      // AI không chạy / lỗi / vượt quá 4 ảnh đầu → giữ kết quả rẻ yếu
      kind = c.kind;
      confidence = c.confidence;
      reason = c.signals.join('; ');
      source = 'metadata';
      if (aiRes.status === 'skipped' || aiRes.status === 'error') aiTag = aiRes.status;
    }

    const row = { page: item.page, file: item.file, kind: kind || null, confidence, reason, source, signals: c.signals };
    if (aiTag) row.ai = aiTag;
    return row;
  });

  const flaggedPages = details.filter((d) => d.kind != null && d.confidence >= 0.5);
  let status = 'clean';
  let topKind = null;
  let topConf = null;
  let summaryReason = null;

  if (flaggedPages.length) {
    status = 'flagged';
    const sorted = [...flaggedPages].sort((a, b) => b.confidence - a.confidence || a.page - b.page);
    topKind = sorted[0].kind;
    topConf = sorted[0].confidence;
    summaryReason = sorted
      .slice(0, 2)
      .map((d) => `Trang ${d.page}: ${d.reason || (d.kind === 'ai_generated' ? 'nghi ảnh AI tạo' : 'nghi chụp màn hình')}`)
      .join('; ')
      .slice(0, 300);
  }

  // Trước khi ghi: kiểm tra bài chưa bị nộp lại trong lúc đang phân tích
  const latest = db.prepare('SELECT submitted_at FROM submissions WHERE id=?').get(subId);
  if (!latest || latest.submitted_at !== initialSubmittedAt) return null;

  const checkedAt = new Date().toISOString();
  db.prepare(`UPDATE submissions SET
    integrity_status=?, integrity_kind=?, integrity_confidence=?,
    integrity_reason=?, integrity_details=?, integrity_checked_at=?
    WHERE id=?`).run(status, topKind, topConf, summaryReason, JSON.stringify(details), checkedAt, subId);

  return { status, kind: topKind, confidence: topConf, reason: summaryReason, details, checked_at: checkedAt };
}

// Lên lịch kiểm tra nền ngay sau khi học sinh tự nộp bài (không chặn request)
function scheduleIntegrityCheck(subId, originalNames = {}) {
  const db = getDb();
  const sub = db.prepare('SELECT id, file_path, files FROM submissions WHERE id=?').get(subId);
  if (!sub) return;
  const hasImage = filenamesOf(sub).some(isImageName);
  if (!hasImage) return;

  db.prepare("UPDATE submissions SET integrity_status='checking' WHERE id=?").run(subId);
  setTimeout(() => {
    checkSubmission(subId, originalNames).catch((err) => {
      console.warn(`[integrity] #${subId}: ${err.message}`);
      try {
        db.prepare(`UPDATE submissions SET
          integrity_status='clean', integrity_kind=NULL, integrity_confidence=NULL,
          integrity_reason=NULL, integrity_details=?, integrity_checked_at=?
          WHERE id=? AND integrity_status='checking'`)
          .run(JSON.stringify([{ error: String(err.message || 'lỗi không xác định').slice(0, 200) }]), new Date().toISOString(), subId);
      } catch { /* bỏ qua */ }
    });
  }, 1500);
}

// Phục hồi các bài đang 'checking' khi server khởi động lại
function resumeIntegrityChecks() {
  try {
    const rows = getDb().prepare("SELECT id FROM submissions WHERE integrity_status='checking'").all();
    rows.forEach((r) => scheduleIntegrityCheck(r.id));
    if (rows.length) console.log(`[integrity] lên lịch kiểm tra lại ${rows.length} bài đang chờ`);
  } catch (err) {
    console.warn(`[integrity] resume lỗi: ${err.message}`);
  }
}

// Xoá mọi trường integrity_* trước khi gửi dữ liệu cho học sinh / phụ huynh
function stripIntegrity(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!k.startsWith('integrity_')) out[k] = v;
  }
  return out;
}

module.exports = {
  scheduleIntegrityCheck,
  checkSubmission,
  resumeIntegrityChecks,
  analyzeImageCheap,
  stripIntegrity,
};
