// Xoay đứng thật các trang ảnh bài làm bị quét nằm ngang / lộn ngược TRƯỚC khi AI đọc tên, chấm điểm, vẽ bút đỏ.
// Trang thường là khổ đứng nhưng chữ bên trong nằm ngang → không đoán theo rộng/cao mà hỏi AI, sau đó xoay thử
// trong bộ nhớ và hỏi lại để kiểm chứng (tối đa 3 vòng).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { getDb } = require('../db/database');
const { claudeReady, generate, text, parseError } = require('./claudeClient');

const BATCH_SIZE = 8;
const MAX_ROUNDS = 3;
const THUMB_SIDE = 900;
const isPdfName = (n) => /\.pdf$/i.test(String(n || ''));
const ROT_BY_TOP = { tren: 0, trai: 90, duoi: 180, phai: 270 };
const newName = (deg) => `${crypto.randomUUID()}${deg ? `-r${deg}` : ''}.jpg`;

// Hỏi AI 1 lô (tối đa 8 ảnh): phía trên chữ viết tay đang quay về cạnh nào của ảnh
async function askUprightBatch(bufs) {
  const n = bufs.length;
  const content = [];
  bufs.forEach((b, i) => {
    content.push(text(`Ảnh ${i + 1}:`));
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b.toString('base64') } });
  });
  content.push(text(`Trên đây là ${n} ảnh chụp/quét trang bài làm viết tay của học sinh, đánh số 1..${n}.
NHIỆM VỤ: Với mỗi ảnh, xác định PHÍA TRÊN của chữ viết tay (đầu con chữ, chỗ dấu mũ) đang quay về cạnh nào của ảnh:
- "tren": chữ đang đứng bình thường (phía trên chữ ở cạnh trên ảnh)
- "phai": phía trên chữ quay về cạnh phải ảnh
- "duoi": chữ bị lộn ngược (phía trên chữ ở cạnh dưới ảnh)
- "trai": phía trên chữ quay về cạnh trái ảnh

Lưu ý:
- Đừng nhìn khổ ảnh (ảnh khổ đứng vẫn có thể chứa chữ nằm ngang).
- Trang trắng hoặc không chắc chắn → trả "tren".
- Tờ giấy gấp đôi / có nhiều hướng chữ → theo phần chữ viết nhiều nhất.

Chỉ trả về JSON THUẦN (không markdown, không giải thích):
{"pages":[{"image":1,"top":"trai"}]}
— liệt kê ĐỦ ${n} ảnh từ 1 đến ${n}, giá trị "top" chỉ nhận "tren" | "phai" | "duoi" | "trai".`));

  const parse = (raw) => {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) throw parseError('AI không trả về JSON');
    const obj = JSON.parse(raw.slice(start, end + 1));
    const pages = obj?.pages;
    if (!Array.isArray(pages) || pages.length !== n) throw parseError('AI trả thiếu trang');
    const result = new Array(n).fill(null);
    for (const p of pages) {
      const idx = Number(p?.image) - 1;
      if (!Number.isInteger(idx) || idx < 0 || idx >= n || result[idx] !== null) {
        throw parseError('AI trả số thứ tự ảnh không hợp lệ');
      }
      const top = String(p?.top || '').trim().toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(ROT_BY_TOP, top)) {
        throw parseError(`AI trả hướng không hợp lệ: ${p?.top}`);
      }
      result[idx] = top;
    }
    return result;
  };

  const { out } = await generate('overview', content, parse, 'page-upright', { maxTokens: 2000, forceRealtime: true });
  return out;
}

// Trang đã xoay theo lệnh góc cố định mang đuôi "-r90.jpg" → chấm lại / tải thêm trang không bị xoay chồng lần nữa
const turnedBy = (name, deg) => String(name || '').endsWith(`-r${deg}.jpg`);

// Xoay đứng thật danh sách file trong `dir`. Không tự xóa file cũ (trả về trong `replaced`).
// mode (câu lệnh của giáo viên, services/aiCommand.js): 'auto' = AI tự xem | 'off' = để nguyên | 90/180/270 = xoay mọi trang góc đó
async function uprightFiles(dir, files, mode = 'auto') {
  const list = Array.isArray(files) ? files : [];
  const fixed = typeof mode === 'number' ? mode : 0;
  if (mode === 'off') return { files: [...list], replaced: [], checked: false };
  const outFiles = [...list];
  const replaced = [];
  if (!list.length) return { files: outFiles, replaced, checked: true };

  // Chuẩn bị ảnh hợp lệ (bỏ qua PDF và file thiếu/hỏng), áp EXIF trước
  const items = [];
  for (let i = 0; i < list.length; i++) {
    const name = list[i];
    if (!name || typeof name !== 'string' || isPdfName(name) || (fixed && turnedBy(name, fixed))) continue;
    const fullPath = path.join(dir, name);
    if (!fs.existsSync(fullPath)) continue;
    try {
      const baseThumb = await sharp(fullPath, { failOn: 'none' })
        .rotate()
        .flatten({ background: '#ffffff' })
        .resize({ width: THUMB_SIDE, height: THUMB_SIDE, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 70 })
        .toBuffer();
      items.push({ idx: i, name, fullPath, baseThumb, accRot: 0, confirmed: !!fixed, failed: false, rotFinal: fixed });
    } catch {
      // Bỏ qua file hỏng, giữ nguyên
    }
  }

  if (!items.length) return { files: outFiles, replaced, checked: true };
  if (!fixed && !claudeReady()) {
    console.warn('[page-upright] AI đang tắt, giữ nguyên ảnh');
    return { files: outFiles, replaced, checked: false };
  }

  let checked = true;

  for (let round = 1; !fixed && round <= MAX_ROUNDS; round++) {
    const pending = round === 1
      ? items
      : items.filter((it) => !it.confirmed && !it.failed && it.accRot !== 0);
    if (!pending.length) break;

    let aiOff = false;
    for (let s = 0; s < pending.length; s += BATCH_SIZE) {
      const batch = pending.slice(s, s + BATCH_SIZE);
      try {
        const bufs = [];
        for (const it of batch) {
          if (round === 1) {
            bufs.push(it.baseThumb);
          } else {
            bufs.push(await sharp(it.baseThumb).rotate(it.accRot).jpeg({ quality: 70 }).toBuffer());
          }
        }
        const tops = await askUprightBatch(bufs);
        for (let k = 0; k < batch.length; k++) {
          const it = batch[k];
          const delta = ROT_BY_TOP[tops[k]];
          if (round === 1) {
            if (delta === 0) {
              it.confirmed = true;
              it.rotFinal = 0;
            } else {
              it.accRot = delta;
            }
          } else if (delta === 0) {
            it.confirmed = true;
            it.rotFinal = it.accRot;
          } else if (round < MAX_ROUNDS) {
            it.accRot = (it.accRot + delta) % 360;
            if (it.accRot === 0) {
              it.confirmed = true;
              it.rotFinal = 0;
            }
          } else {
            // Vòng cuối vẫn chưa "tren" → giữ ảnh gốc
            it.confirmed = true;
            it.rotFinal = 0;
          }
        }
      } catch (err) {
        checked = false;
        batch.forEach((it) => { it.failed = true; });
        console.warn(`[page-upright] vòng ${round} lỗi: ${String(err?.message || err).slice(0, 200)}`);
        if (err?.code === 'AI_OFF') {
          aiOff = true;
          for (let j = s + BATCH_SIZE; j < pending.length; j++) pending[j].failed = true;
          break;
        }
      }
    }
    if (aiOff) break;
  }

  // Ghi ảnh cỡ gốc đã xoay cho các ảnh được xác nhận có độ ≠ 0
  for (const it of items) {
    if (!it.confirmed || !it.rotFinal) continue;
    try {
      const origBuf = await sharp(it.fullPath, { failOn: 'none' }).rotate().toBuffer();
      const rotBuf = await sharp(origBuf).rotate(it.rotFinal).flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer();
      const outName = newName(fixed);
      fs.writeFileSync(path.join(dir, outName), rotBuf);
      outFiles[it.idx] = outName;
      replaced.push(it.name);
    } catch (err) {
      checked = false;
      console.warn(`[page-upright] ghi ảnh xoay lỗi (${it.name}): ${String(err?.message || err).slice(0, 200)}`);
    }
  }

  return { files: outFiles, replaced, checked };
}

function uprightLayout(files) {
  const list = Array.isArray(files) ? files : [];
  return JSON.stringify({
    files: list,
    order: list.map((_, i) => i),
    rot: list.map(() => 0),
    by: 'ai',
  });
}

// Đảm bảo ảnh của 1 trial_submissions đã được xoay đứng (dùng cho gradeOne và runGrading)
async function ensureUprightSubmission(subId, note = '') {
  const { TRIAL_DIR, rmTrialFiles, jsonNames } = require('./trialGrading');
  const { trialLayout, hasHandMarks } = require('./aiMarks');
  const db = getDb();
  const row = db.prepare('SELECT files, page_layout, marks, marked_files FROM trial_submissions WHERE id=?').get(subId);
  if (!row) return null;
  const origFilesRaw = row.files;
  const files = jsonNames(origFilesRaw);
  if (!files.length) return origFilesRaw;

  const mode = (await require('./aiCommand').readCommand(note)).rotate;
  if (mode === 'off') return origFilesRaw;
  // Đã có bố cục khớp danh sách file (AI đã kiểm hoặc GV tự xoay) → giữ nguyên, không gọi AI.
  // Riêng lệnh "xoay mọi trang góc X" vẫn áp dụng cho trang chưa xoay theo lệnh đó, trừ khi GV đã tự xoay.
  const fixed = typeof mode === 'number';
  if (trialLayout(row, files) && (!fixed || JSON.parse(row.page_layout).by === 'manual')) return origFilesRaw;
  if (fixed && files.every((f) => isPdfName(f) || turnedBy(f, mode))) return origFilesRaw;
  // Giáo viên đã chấm tay trên ảnh → giữ nguyên
  if (hasHandMarks(row)) return origFilesRaw;

  let created = [];
  try {
    const { files: nextFiles, replaced, checked } = await uprightFiles(TRIAL_DIR, files, mode);
    created = nextFiles.filter((f, i) => f !== files[i]);
    const nextFilesRaw = JSON.stringify(nextFiles);
    const nextLayout = checked ? uprightLayout(nextFiles) : row.page_layout;
    const r = db.prepare('UPDATE trial_submissions SET files=?, page_layout=? WHERE id=? AND files=?')
      .run(nextFilesRaw, nextLayout, subId, origFilesRaw);
    if (r.changes === 0) {
      if (created.length) rmTrialFiles(created);
      return origFilesRaw;
    }
    if (replaced.length) rmTrialFiles(replaced);
    return nextFilesRaw;
  } catch (err) {
    console.warn(`[page-upright] #${subId} lỗi: ${String(err?.message || err).slice(0, 200)}`);
    if (created.length) rmTrialFiles(created);
    return origFilesRaw;
  }
}

module.exports = { uprightFiles, uprightLayout, ensureUprightSubmission };
