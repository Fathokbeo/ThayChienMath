// Bản PDF để XEM NGAY trên web của file Word / PowerPoint trong bài học (nút tải vẫn đưa file gốc).
// GET /uploads/lesson-preview/<tên file gốc> — quyền xem y hệt /uploads/lessons (xem uploadsAuth).
// Tạo một lần rồi cất ở uploads/lesson-preview/<tên file gốc>.pdf; xóa file gốc thì xóa theo.
const fs = require('fs');
const path = require('path');
const { convertWordToPdf } = require('./wordToPdf');

const UP = path.join(__dirname, '../../uploads');
const DIR = 'lesson-preview';
const FAIL_KEEP_MS = 10 * 60 * 1000;

const canPreview = (name) => /\.(docx?|pptx?)$/i.test(String(name || ''));
const previewPath = (name) => path.join(UP, DIR, `${name}.pdf`);

const making = new Map(); // tên file → lượt chuyển đang chạy (nhiều người mở cùng lúc chỉ chuyển một lần)
const failed = new Map(); // file hỏng: không chuyển lại liên tục mỗi lần có người mở

function makePreview(name) {
  const out = previewPath(name);
  if (fs.existsSync(out)) return Promise.resolve(out);
  if (making.has(name)) return making.get(name);
  const bad = failed.get(name);
  if (bad && Date.now() - bad.at < FAIL_KEEP_MS) return Promise.reject(bad.err);
  const src = path.join(UP, 'lessons', name);
  const job = convertWordToPdf(src, path.join(UP, DIR))
    .then((tmp) => {
      // File gốc bị xóa trong lúc đang chuyển → không giữ lại bản xem
      if (!fs.existsSync(src)) { fs.unlinkSync(tmp); throw Object.assign(new Error('Không tìm thấy file'), { status: 404 }); }
      fs.renameSync(tmp, out);
      failed.delete(name);
      return out;
    })
    .catch((err) => { failed.set(name, { at: Date.now(), err }); throw err; })
    .finally(() => making.delete(name));
  making.set(name, job);
  return job;
}

// Vừa tải file lên: chuyển sẵn ở nền, lần lượt từng file, để học sinh mở là thấy ngay
let warming = Promise.resolve();
function warmPreviews(names) {
  names.filter(canPreview).forEach((n) => {
    warming = warming.then(() => makePreview(n)).catch((e) => console.warn('[xem-file-bai-hoc]', n, e.message));
  });
}

function removePreview(name) {
  if (!canPreview(name)) return;
  failed.delete(name);
  try { fs.unlinkSync(previewPath(name)); } catch { /* chưa tạo bản xem */ }
}

// Gắn dưới /uploads, SAU uploadsAuth (đã kiểm tra đường dẫn một cấp và quyền xem)
async function servePreview(req, res, next) {
  const [, dir, file] = decodeURIComponent(req.path).split('/');
  if (dir !== DIR) return next();
  if (!canPreview(file)) return res.status(404).json({ message: 'File này không có bản xem trên web' });
  try {
    const out = await makePreview(file);
    res.setHeader('Cache-Control', 'private, no-cache');
    res.sendFile(out);
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message || 'Không tạo được bản xem' });
  }
}

module.exports = { DIR, warmPreviews, removePreview, servePreview };
