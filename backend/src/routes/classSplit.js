// API nộp bài CẢ LỚP bằng 1 file PDF: tải lên → AI đọc tên & chia đoạn nền → giáo viên duyệt → tạo bài nộp cho từng học sinh.
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { getDb } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { claudeReady } = require('../services/claudeClient');
const { redactSecrets } = require('../services/security');
const { compareVietnameseName } = require('../services/vietnameseName');
const { analyzeClassPdf } = require('../services/classSplit');

const SPLIT_DIR = path.join(__dirname, '../../uploads/class-split');
const SUB_DIR = path.join(__dirname, '../../uploads/submissions');
const JOB_TTL_MS = 24 * 60 * 60 * 1000;
const SAFE_JOB_ID = /^[a-zA-Z0-9_-]{8,80}$/;

function removeDir(dir) {
  if (!dir) return;
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* bỏ qua */ }
}

function jobDir(jobId) {
  if (!SAFE_JOB_ID.test(String(jobId || ''))) return null;
  return path.join(SPLIT_DIR, jobId);
}

// Xóa các job + thư mục tạm quá 24 giờ khi tạo job mới
function cleanupOldJobs(db) {
  try {
    const cutoff = new Date(Date.now() - JOB_TTL_MS).toISOString();
    const old = db.prepare('SELECT id FROM class_split_jobs WHERE created_at < ?').all(cutoff);
    for (const row of old) {
      const dir = jobDir(row.id);
      if (dir) removeDir(dir);
    }
    if (old.length) db.prepare('DELETE FROM class_split_jobs WHERE created_at < ?').run(cutoff);
  } catch (e) {
    console.warn(`[class-split] dọn job cũ lỗi: ${e.message}`);
  }
}

// Danh sách học sinh active của lớp, sắp xếp giống trang bài tập
function getClassRoster(db, classId, customOrder) {
  const rows = db.prepare(`
    SELECT u.id, u.id AS student_id, u.username, u.full_name, cs.sort_order
    FROM class_students cs JOIN users u ON cs.student_id = u.id
    WHERE cs.class_id = ? AND u.active = 1
  `).all(classId);
  rows.sort((a, b) => (customOrder ? (a.sort_order - b.sort_order) : 0) || compareVietnameseName(a.full_name, b.full_name));
  rows.forEach((r) => { delete r.sort_order; });
  return rows;
}

// Tải job + kiểm tra quyền sở hữu lớp (chỉ giáo viên của lớp hoặc admin)
function loadAuthorizedJob(req, res) {
  const jobId = req.params.jobId;
  if (!SAFE_JOB_ID.test(String(jobId || ''))) {
    res.status(404).json({ message: 'Không tìm thấy phiên tách bài' });
    return null;
  }
  const db = getDb();
  const job = db.prepare(`
    SELECT j.*, h.class_id, c.teacher_id AS class_teacher_id, c.custom_student_order
    FROM class_split_jobs j
    JOIN homework h ON h.id = j.homework_id
    JOIN classes c ON c.id = h.class_id
    WHERE j.id = ?
  `).get(jobId);
  if (!job) { res.status(404).json({ message: 'Không tìm thấy phiên tách bài' }); return null; }
  if (req.user.role === 'teacher' && job.class_teacher_id !== req.user.id) {
    res.status(403).json({ message: 'Không có quyền với lớp này' });
    return null;
  }
  return job;
}

// Multer riêng cho PDF cả lớp: chỉ nhận PDF, tối đa 100MB, lưu vào uploads/class-split/<jobId>/source.pdf
const uploadClassPdf = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      try {
        fs.mkdirSync(req.splitJobDir, { recursive: true });
        cb(null, req.splitJobDir);
      } catch (err) {
        cb(err);
      }
    },
    filename: (req, file, cb) => cb(null, 'source.pdf'),
  }),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const isPdf = file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname || '');
    if (!isPdf) return cb(Object.assign(new Error('Chỉ chấp nhận file PDF'), { status: 400 }));
    cb(null, true);
  },
}).single('file');

// ── 1. Tải PDF cả lớp lên & bắt đầu phân tích nền ─────────────────────────────────────────────────
// Lưu ý: gắn authMiddleware + requireRole trên từng route (không dùng router.use) vì router này
// được mount ở /api TRƯỚC routes/homework (nơi học sinh cũng gọi /api/homework/...).
router.post('/homework/:id/class-split', authMiddleware, requireRole('teacher', 'admin'), (req, res, next) => {
  const db = getDb();
  const hw = db.prepare('SELECT h.*, c.teacher_id, c.custom_student_order FROM homework h JOIN classes c ON h.class_id = c.id WHERE h.id = ?').get(req.params.id);
  if (!hw) return res.status(404).json({ message: 'Không tìm thấy bài tập' });
  if (req.user.role === 'teacher' && hw.teacher_id !== req.user.id) {
    return res.status(403).json({ message: 'Không có quyền với lớp này' });
  }
  if (!claudeReady()) {
    return res.status(400).json({ message: 'Chưa bật AI (chưa cài khóa API hoặc đã chạm trần ngân sách tháng)' });
  }

  const jobId = crypto.randomUUID();
  const dir = path.join(SPLIT_DIR, jobId);
  req.splitJobId = jobId;
  req.splitJobDir = dir;

  uploadClassPdf(req, res, (err) => {
    if (err) {
      removeDir(dir);
      return next(err);
    }
    if (!req.file) {
      removeDir(dir);
      return res.status(400).json({ message: 'Vui lòng chọn 1 file PDF' });
    }

    cleanupOldJobs(db);
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO class_split_jobs (id, homework_id, teacher_id, status, page_count, segments, error, created_at)
      VALUES (?, ?, ?, 'analyzing', 0, NULL, NULL, ?)
    `).run(jobId, hw.id, req.user.id, now);

    const roster = getClassRoster(db, hw.class_id, hw.custom_student_order);
    const sourcePdf = req.file.path;

    res.json({ job_id: jobId });

    // Chạy nền: dựng trang, xóa source.pdf, gọi AI đọc tên & chia đoạn
    analyzeClassPdf(sourcePdf, roster, dir, { deleteSource: true })
      .then(({ page_count, segments }) => {
        const exists = db.prepare('SELECT id FROM class_split_jobs WHERE id = ?').get(jobId);
        if (!exists) { removeDir(dir); return; }
        db.prepare("UPDATE class_split_jobs SET status = 'ready', page_count = ?, segments = ?, error = NULL WHERE id = ?")
          .run(page_count, JSON.stringify(segments), jobId);
      })
      .catch((e) => {
        removeDir(dir);
        const msg = redactSecrets(String(e?.message || e || 'Lỗi phân tích PDF')).slice(0, 400);
        console.warn(`[class-split] job ${jobId} lỗi: ${msg}`);
        try {
          db.prepare("UPDATE class_split_jobs SET status = 'failed', error = ? WHERE id = ?").run(msg, jobId);
        } catch { /* bỏ qua */ }
      });
  });
});

// ── 2. Kiểm tra trạng thái + kết quả chia đoạn ────────────────────────────────────────────────────
router.get('/class-split/:jobId', authMiddleware, requireRole('teacher', 'admin'), (req, res) => {
  const job = loadAuthorizedJob(req, res);
  if (!job) return;
  const db = getDb();
  const roster = getClassRoster(db, job.class_id, job.custom_student_order);
  let segments = [];
  if (job.segments) {
    try { const parsed = JSON.parse(job.segments); if (Array.isArray(parsed)) segments = parsed; } catch { segments = []; }
  }
  res.json({
    status: job.status,
    page_count: job.page_count || 0,
    segments,
    error: job.error || null,
    roster,
  });
});

// ── 3. Lấy ảnh JPEG trang n để giáo viên duyệt ────────────────────────────────────────────────────
router.get('/class-split/:jobId/pages/:n', authMiddleware, requireRole('teacher', 'admin'), (req, res) => {
  const job = loadAuthorizedJob(req, res);
  if (!job) return;
  const n = Number(req.params.n);
  if (!Number.isInteger(n) || n < 1 || n > (job.page_count || 0)) {
    return res.status(400).json({ message: 'Số trang không hợp lệ' });
  }
  const dir = jobDir(job.id);
  const filePath = dir ? path.join(dir, `p${n}.jpg`) : null;
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({ message: 'Không tìm thấy ảnh trang' });
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(filePath);
});

// ── 4. Xác nhận phân công → tạo bài nộp cho từng học sinh & đưa vào hàng đợi chấm ────────────────
router.post('/class-split/:jobId/confirm', authMiddleware, requireRole('teacher', 'admin'), (req, res) => {
  const job = loadAuthorizedJob(req, res);
  if (!job) return;
  if (job.status !== 'ready') {
    return res.status(400).json({ message: 'Phiên tách bài chưa sẵn sàng để xác nhận' });
  }

  const assign = req.body?.assign;
  if (!Array.isArray(assign) || assign.length === 0) {
    return res.status(400).json({ message: 'Danh sách phân công trống' });
  }

  const db = getDb();
  const roster = getClassRoster(db, job.class_id, job.custom_student_order);
  const validStudentIds = new Set(roster.map((s) => s.id));
  const maxPage = job.page_count || 0;
  const usedPages = new Set();
  const byStudent = new Map(); // student_id -> [page...]

  for (const item of assign) {
    const sid = Number(item?.student_id);
    if (!Number.isInteger(sid) || !validStudentIds.has(sid)) {
      return res.status(400).json({ message: 'Học sinh không thuộc lớp này' });
    }
    const pages = item?.pages;
    if (!Array.isArray(pages) || pages.length === 0) {
      return res.status(400).json({ message: 'Mỗi đoạn phân công phải có ít nhất 1 trang' });
    }
    for (const rawP of pages) {
      const p = Number(rawP);
      if (!Number.isInteger(p) || p < 1 || p > maxPage) {
        return res.status(400).json({ message: `Số trang ${rawP} không hợp lệ` });
      }
      if (usedPages.has(p)) {
        return res.status(400).json({ message: `Trang ${p} bị gán trùng cho hơn 1 học sinh` });
      }
      usedPages.add(p);
    }
    if (!byStudent.has(sid)) byStudent.set(sid, []);
    byStudent.get(sid).push(...pages.map(Number));
  }

  const dir = jobDir(job.id);
  for (const p of usedPages) {
    if (!dir || !fs.existsSync(path.join(dir, `p${p}.jpg`))) {
      return res.status(400).json({ message: `Thiếu file ảnh trang ${p}` });
    }
  }

  const hw = db.prepare('SELECT * FROM homework WHERE id = ?').get(job.homework_id);
  if (!hw) return res.status(404).json({ message: 'Không tìm thấy bài tập' });

  fs.mkdirSync(SUB_DIR, { recursive: true });
  const { storeSubmission } = require('./homework');
  const submissions = [];

  for (const [sid, pages] of byStudent.entries()) {
    const files = [];
    for (const p of pages) {
      const filename = `${crypto.randomUUID()}.jpg`;
      const destPath = path.join(SUB_DIR, filename);
      fs.copyFileSync(path.join(dir, `p${p}.jpg`), destPath);
      files.push({ filename, path: destPath });
    }
    const out = storeSubmission(db, hw, sid, files, null, { submittedBy: req.user.id, limits: false });
    if (out.status) {
      return res.status(out.status).json({ message: out.message });
    }
    submissions.push({ student_id: sid, submission_id: out.submission.id });
  }

  db.prepare("UPDATE class_split_jobs SET status = 'done' WHERE id = ?").run(job.id);
  removeDir(dir);

  res.json({ created: submissions.length, submissions });
});

// ── 5. Hủy / xóa phiên tách bài & dọn thư mục ảnh tạm ────────────────────────────────────────────
router.delete('/class-split/:jobId', authMiddleware, requireRole('teacher', 'admin'), (req, res) => {
  const job = loadAuthorizedJob(req, res);
  if (!job) return;
  const db = getDb();
  db.prepare('DELETE FROM class_split_jobs WHERE id = ?').run(job.id);
  removeDir(jobDir(job.id));
  res.json({ ok: true });
});

module.exports = router;
