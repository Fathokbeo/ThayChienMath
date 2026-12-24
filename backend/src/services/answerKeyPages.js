// Chỉ trích các trang ĐÁP ÁN / HƯỚNG DẪN CHẤM cần chấm của PDF dài thành khối nội dung gửi Claude.
// File ngắn, không đáng cắt hoặc lỗi → trả null để nơi gọi gửi nguyên file PDF.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MIN_TEXT_CHARS = 50; // Phân biệt PDF có lớp chữ với PDF scan
const MAX_PAGES = 8;
const CACHE_MAX = 8;
const MAX_EDGE = 1568;
const MAX_TOKENS = 1568;
const TARGET_TOKENS = 1480;

const sha1 = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');

// Chuẩn hoá chữ tiếng Việt để so nhãn câu không phân biệt dấu / hoa thường / khoảng trắng thừa
function normText(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Quyết định danh sách trang cuối cùng (1-based, tăng dần) hoặc null (= gửi cả file)
function decidePages({ total, picked, labels, pageTexts } = {}) {
  if (!Number.isInteger(total) || total < 4) return null;
  const base = [...new Set(
    (Array.isArray(picked) ? picked : []).map(Number).filter((p) => Number.isInteger(p) && p >= 1 && p <= total)
  )].sort((a, b) => a - b);
  if (!base.length) return null;

  const set = new Set(base);
  // Lấp khoảng trống đúng 1 trang và thêm 1 trang kế sau trang cuối
  for (let i = 0; i < base.length - 1; i++) if (base[i + 1] - base[i] === 2) set.add(base[i] + 1);
  if (base[base.length - 1] + 1 <= total) set.add(base[base.length - 1] + 1);

  const pages = [...set].sort((a, b) => a - b);
  if (pages.length > MAX_PAGES || pages.length * 10 >= total * 6) return null;

  // PDF có chữ: mọi nhãn câu phải xuất hiện trong chữ của ít nhất 1 trang đã chọn
  const texts = Array.isArray(pageTexts) ? pageTexts : [];
  const totalChars = texts.reduce((sum, t) => sum + String(t || '').replace(/\s+/g, '').length, 0);
  const cleanLabels = (Array.isArray(labels) ? labels : []).map(normText).filter(Boolean);
  if (totalChars >= MIN_TEXT_CHARS && cleanLabels.length > 0) {
    const selectedNorm = pages.map((p) => normText(texts[p - 1] || ''));
    for (const lbl of cleanLabels) {
      // Sau nhãn không phải chữ số/chữ cái để "Câu 1" không khớp nhầm "Câu 10"
      const re = new RegExp(lbl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'u');
      if (!selectedNorm.some((t) => re.test(t))) return null;
    }
  }
  return pages;
}

// Trích chữ từng trang (1-based). Lỗi → [].
async function pdfPageTexts(filePath) {
  let parser;
  try {
    const { PDFParse } = require('pdf-parse');
    parser = new PDFParse({ data: fs.readFileSync(filePath) });
    const res = await parser.getText();
    const list = Array.isArray(res && res.pages) ? res.pages : [];
    const maxNum = list.reduce((m, pg) => Math.max(m, Number(pg && pg.num) || 0), 0);
    if (!maxNum) return [];
    const out = Array(maxNum).fill('');
    for (const pg of list) {
      const idx = Number(pg && pg.num) - 1;
      if (idx >= 0 && idx < maxNum) out[idx] = String(pg.text || '');
    }
    return out;
  } catch {
    return [];
  } finally {
    if (parser) await parser.destroy().catch(() => {});
  }
}

// Vẽ các trang được chọn ra JPEG base64 vừa khung 1300..1568 token, cạnh dài ≤ 1568
async function renderPagesJpeg(filePath, pages) {
  const { PDFParse } = require('pdf-parse');
  const sharp = require('sharp');
  const parser = new PDFParse({ data: fs.readFileSync(filePath) });
  try {
    const r = await parser.getScreenshot({ partial: pages, scale: 2, imageDataUrl: false, imageBuffer: true });
    if (!r || !Array.isArray(r.pages) || r.pages.length !== pages.length) return null;
    const out = [];
    for (let i = 0; i < pages.length; i++) {
      const raw = Buffer.from(r.pages[i].data);
      const { width: w0 = 1190, height: h0 = 1684 } = await sharp(raw).metadata();
      let scale = Math.min(1, MAX_EDGE / Math.max(w0, h0), Math.sqrt((TARGET_TOKENS * 784) / (w0 * h0)));
      let w = Math.max(1, Math.round(w0 * scale));
      let h = Math.max(1, Math.round(h0 * scale));
      while (Math.ceil(w / 28) * Math.ceil(h / 28) > MAX_TOKENS) {
        scale *= 0.98;
        w = Math.max(1, Math.round(w0 * scale));
        h = Math.max(1, Math.round(h0 * scale));
      }
      const jpg = await sharp(raw).flatten({ background: '#ffffff' })
        .resize({ width: w, height: h, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 88 }).toBuffer();
      out.push({ page: pages[i], b64: jpg.toString('base64') });
    }
    return out;
  } finally {
    await parser.destroy().catch(() => {});
  }
}

// Bộ đệm LRU đơn giản trong RAM (tối đa CACHE_MAX mục)
function lruGet(map, key) {
  if (!map.has(key)) return null;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}

function lruSet(map, key, val) {
  if (map.has(key)) map.delete(key);
  else if (map.size >= CACHE_MAX) map.delete(map.keys().next().value);
  map.set(key, val);
}

const blocksCache = new Map(); // cacheKey + pages → blocks
const recentCache = new Map(); // absPath → { sig, blocks }
const inflight = new Map(); // cacheKey → Promise<{ blocks, pages, total } | null>

function parseStored(raw) {
  if (raw === undefined || raw === null) return { hit: false };
  let val = raw;
  if (typeof val === 'string') {
    try { val = JSON.parse(val); } catch { return { hit: false }; }
  }
  if (Array.isArray(val)) return { hit: true, pages: val.length ? val : null, total: null };
  if (val && typeof val === 'object' && 'pages' in val) {
    const pages = Array.isArray(val.pages) && val.pages.length ? val.pages : null;
    return { hit: true, pages, total: Number.isInteger(val.total) ? val.total : null };
  }
  return { hit: false };
}

// Tạo khối nội dung (chữ + ảnh JPEG) các trang đáp án cần chấm; không bao giờ ném lỗi
async function answerBlocks(filePath, { contextText = '', choose, store } = {}) {
  try {
    if (!filePath || path.extname(filePath).toLowerCase() !== '.pdf') return null;
    const st = fs.statSync(filePath);
    if (!st.isFile()) return null;

    const sig = `${st.size}:${st.mtimeMs}`;
    const absPath = path.resolve(filePath);
    const cacheKey = `pages:v1:${sha1(`${path.basename(filePath)}|${st.size}|${st.mtimeMs}|${String(contextText || '')}`)}`;
    if (inflight.has(cacheKey)) return await inflight.get(cacheKey);

    const job = (async () => {
      const hasStore = store && typeof store.get === 'function' && typeof store.set === 'function';
      const stored = hasStore ? parseStored(store.get(cacheKey)) : { hit: false };
      let { pages = null, total = null } = stored.hit ? stored : {};
      let pageTexts = null;

      if (stored.hit) {
        if (!pages) return null;
      } else {
        pageTexts = await pdfPageTexts(filePath);
        total = pageTexts.length;
        if (total < 4) {
          if (hasStore) store.set(cacheKey, JSON.stringify({ pages: null, total }));
          return null;
        }
        if (typeof choose !== 'function') return null;
        let sel = null;
        try { sel = await choose(filePath, contextText); } catch { return null; }
        if (!sel || typeof sel !== 'object' || !Array.isArray(sel.pages)) return null;

        pages = decidePages({ total, picked: sel.pages, labels: sel.labels, pageTexts });
        if (hasStore) store.set(cacheKey, JSON.stringify({ pages, total }));
        if (!pages) return null;
      }

      const bKey = `${cacheKey}|${pages.join(',')}`;
      let blocks = lruGet(blocksCache, bKey);
      if (!blocks) {
        if (!pageTexts) pageTexts = await pdfPageTexts(filePath);
        if (!total) total = pageTexts.length || pages[pages.length - 1];
        const imgs = await renderPagesJpeg(filePath, pages);
        if (!imgs) return null;
        blocks = [{ type: 'text', text: `FILE ĐÁP ÁN / HƯỚNG DẪN CHẤM — chỉ trích các trang ${pages.join(', ')} (phần cần chấm) của file gốc ${total} trang:` }];
        for (const im of imgs) {
          const txt = String(pageTexts[im.page - 1] || '').trim();
          blocks.push({ type: 'text', text: txt ? `ĐÁP ÁN – TRANG ${im.page}:\n${txt}` : `ĐÁP ÁN – TRANG ${im.page}:` });
          blocks.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: im.b64 } });
        }
        lruSet(blocksCache, bKey, blocks);
      } else if (!total) total = pages[pages.length - 1];

      lruSet(recentCache, absPath, { sig, blocks });
      return { blocks, pages, total };
    })().catch(() => null).finally(() => inflight.delete(cacheKey));

    inflight.set(cacheKey, job);
    return await job;
  } catch {
    return null;
  }
}

// Trả blocks vừa được answerBlocks trả gần nhất cho file (khi file chưa đổi kích thước/mtime)
function recentAnswerBlocks(filePath) {
  try {
    if (!filePath) return null;
    const absPath = path.resolve(filePath);
    const entry = lruGet(recentCache, absPath);
    if (!entry) return null;
    const st = fs.statSync(absPath);
    return `${st.size}:${st.mtimeMs}` === entry.sig ? entry.blocks : null;
  } catch {
    return null;
  }
}

module.exports = { decidePages, answerBlocks, recentAnswerBlocks };
