// Chuyển file Word (.doc/.docx) và PowerPoint (.ppt/.pptx) sang PDF bằng LibreOffice (soffice --headless)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');
const { v4: uuidv4 } = require('uuid');

const TIMEOUT_MS = 120 * 1000;
const MAX_CONCURRENT = 2;

let cachedSoffice; // undefined = chưa dò, string | null = đã dò

function isFile(p) {
  try { return !!p && fs.statSync(p).isFile(); } catch { return false; }
}

function findOnPath(names) {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? ['.exe', '.com', '.cmd', ''] : [''];
  for (const dir of dirs) {
    for (const name of names) {
      for (const ext of exts) {
        const full = path.join(dir, name.endsWith(ext) ? name : name + ext);
        if (isFile(full)) return full;
      }
    }
  }
  return null;
}

// Tìm đường dẫn thực thi LibreOffice (nhớ kết quả cho các lần gọi sau)
function findSoffice() {
  if (cachedSoffice !== undefined) return cachedSoffice;
  if (process.env.SOFFICE_PATH && isFile(process.env.SOFFICE_PATH)) {
    cachedSoffice = process.env.SOFFICE_PATH;
    return cachedSoffice;
  }
  const onPath = findOnPath(['soffice', 'libreoffice']);
  if (onPath) {
    cachedSoffice = onPath;
    return cachedSoffice;
  }
  const candidates = [
    'C:/Program Files/LibreOffice/program/soffice.exe',
    '/usr/bin/soffice',
    '/usr/lib/libreoffice/program/soffice',
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
  ];
  for (const c of candidates) {
    if (isFile(c)) {
      cachedSoffice = c;
      return cachedSoffice;
    }
  }
  cachedSoffice = null;
  return null;
}

// Hàng đợi giới hạn tối đa 2 lần chuyển Word → PDF chạy đồng thời
let running = 0;
const queue = [];
function runLimited(fn) {
  return new Promise((resolve, reject) => {
    const start = () => {
      running++;
      Promise.resolve().then(fn).then(resolve, reject).finally(() => {
        running--;
        if (queue.length) queue.shift()();
      });
    };
    if (running < MAX_CONCURRENT) start();
    else queue.push(start);
  });
}

// Kiểm tra chữ ký đầu file để chặn file giả (vd .txt đổi tên thành .docx)
function hasValidWordSignature(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const buf = Buffer.alloc(8);
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const n = fs.readSync(fd, buf, 0, 8, 0);
    if (n < 4) return false;
    if (ext === '.docx' || ext === '.pptx') {
      // .docx/.pptx là file ZIP: PK\x03\x04
      return buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
    }
    if (ext === '.doc' || ext === '.ppt') {
      // .doc/.ppt là OLE2 (D0 CF 11 E0 A1 B1 1A E1); .doc còn có thể là RTF ({\rtf)
      const isOle2 = n >= 8 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0
        && buf[4] === 0xa1 && buf[5] === 0xb1 && buf[6] === 0x1a && buf[7] === 0xe1;
      const isRtf = buf.slice(0, 5).toString('ascii') === '{\\rtf';
      return isOle2 || (ext === '.doc' && isRtf);
    }
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
  }
}

function isPdfFile(filePath) {
  const buf = Buffer.alloc(4);
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const n = fs.readSync(fd, buf, 0, 4, 0);
    return n === 4 && buf.toString('ascii') === '%PDF';
  } catch {
    return false;
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
  }
}

// Di chuyển file kể cả khi khác ổ đĩa (vd C:\Temp → D:\uploads)
function moveFile(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err.code === 'EXDEV') {
      fs.copyFileSync(src, dest);
      fs.unlinkSync(src);
    } else {
      throw err;
    }
  }
}

function makeErr(status, message) {
  return Object.assign(new Error(message), { status });
}

// Chuyển 1 file Word sang PDF vào outDir với tên <uuid>.pdf
async function convertWordToPdf(inPath, outDir) {
  const soffice = findSoffice();
  if (!soffice) {
    throw makeErr(503, 'Máy chủ chưa cài LibreOffice nên chưa nhận file Word, PowerPoint — hãy lưu file thành PDF rồi tải lên');
  }
  if (!isFile(inPath)) {
    throw makeErr(400, 'Không chuyển được file sang PDF: không tìm thấy file nguồn');
  }
  if (!hasValidWordSignature(inPath)) {
    throw makeErr(400, 'Không chuyển được file sang PDF: file không đúng định dạng Word (.doc/.docx) hoặc PowerPoint (.ppt/.pptx)');
  }

  return runLimited(async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'word2pdf-'));
    const profileDir = path.join(tmpDir, 'profile');
    const outTmpDir = path.join(tmpDir, 'out');
    fs.mkdirSync(profileDir, { recursive: true });
    fs.mkdirSync(outTmpDir, { recursive: true });

    try {
      const args = [
        '--headless',
        '--norestore',
        `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
        '--convert-to', 'pdf',
        '--outdir', outTmpDir,
        inPath,
      ];

      await new Promise((resolve, reject) => {
        execFile(soffice, args, { timeout: TIMEOUT_MS, windowsHide: true }, (err, stdout, stderr) => {
          if (err) {
            const detail = (stderr || stdout || err.message || '').toString().trim().slice(0, 200);
            return reject(makeErr(400, `Không chuyển được file sang PDF: ${detail || 'lỗi LibreOffice'}`));
          }
          resolve();
        });
      });

      const produced = fs.readdirSync(outTmpDir).find((f) => f.toLowerCase().endsWith('.pdf'));
      if (!produced) {
        throw makeErr(400, 'Không chuyển được file sang PDF: LibreOffice không tạo được file PDF');
      }
      const producedPath = path.join(outTmpDir, produced);
      if (!isPdfFile(producedPath)) {
        throw makeErr(400, 'Không chuyển được file sang PDF: file đầu ra không phải PDF hợp lệ');
      }

      fs.mkdirSync(outDir, { recursive: true });
      const finalPath = path.join(outDir, `${uuidv4()}.pdf`);
      moveFile(producedPath, finalPath);
      return finalPath;
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  });
}

function isWordExt(name) {
  return ['.doc', '.docx', '.ppt', '.pptx'].includes(path.extname(String(name || '')).toLowerCase());
}

function cleanupRequestFiles(req) {
  const all = [];
  if (req.file) all.push(req.file);
  if (Array.isArray(req.files)) all.push(...req.files);
  else if (req.files && typeof req.files === 'object') {
    for (const list of Object.values(req.files)) {
      if (Array.isArray(list)) all.push(...list);
    }
  }
  for (const f of all) {
    if (f?.path) {
      try { if (fs.existsSync(f.path)) fs.unlinkSync(f.path); } catch { /* ignore */ }
    }
  }
}

// Middleware chạy sau multer.fields: tự chuyển các file Word trong fieldNames sang PDF
function wordToPdfFields(fieldNames) {
  return async (req, res, next) => {
    try {
      if (!req.files || typeof req.files !== 'object') return next();
      for (const field of fieldNames) {
        const list = req.files[field];
        if (!Array.isArray(list)) continue;
        for (const file of list) {
          if (!isWordExt(file.filename) && !isWordExt(file.originalname)) continue;
          const origPath = file.path;
          const outDir = path.dirname(origPath);
          const pdfPath = await convertWordToPdf(origPath, outDir);
          try { if (fs.existsSync(origPath)) fs.unlinkSync(origPath); } catch { /* ignore */ }
          file.path = pdfPath;
          file.filename = path.basename(pdfPath);
          file.mimetype = 'application/pdf';
          file.size = fs.statSync(pdfPath).size;
          if (file.originalname) {
            file.originalname = /\.(docx?|pptx?)$/i.test(file.originalname)
              ? file.originalname.replace(/\.(docx?|pptx?)$/i, '.pdf')
              : `${file.originalname}.pdf`;
          }
        }
      }
      next();
    } catch (err) {
      cleanupRequestFiles(req);
      res.status(err.status || 400).json({ message: err.message || 'Không chuyển được file sang PDF' });
    }
  };
}

module.exports = { findSoffice, convertWordToPdf, wordToPdfFields };
