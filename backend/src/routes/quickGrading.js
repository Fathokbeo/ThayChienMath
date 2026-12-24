// "Chấm nhanh" (không cần lớp): tạo đợt → tải ảnh/PDF → AI chia học sinh + chấm + bút đỏ.
// Mọi bản ghi phải của chính người gọi (user_id=req.user.id) và quick=1.
//  - Giáo viên / admin (mục Chấm bài): không giới hạn, không cần Google.
//  - Tài khoản khác (mục Chấm thử): phải liên kết Google, 1 học sinh = 1 lượt chấm thử; hết lượt → bài status 'quota'.
const express = require('express');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db/database');
const { authMiddleware } = require('../middleware/auth');
const { uploadQuick } = require('../middleware/upload');
const { wordToPdfFields } = require('../services/wordToPdf');
const { claudeReady } = require('../services/aiGrading');
const { jpegPage, pdfFilePages, buildPdf, sendPdf, withHeader } = require('../services/submissionPdf');
const { pagesFromFiles, trialLayout } = require('../services/aiMarks');
const { compareVietnameseName } = require('../services/vietnameseName');
const { TRIAL_DIR, rmTrialFiles, jsonNames, statusOf, hasQuota } = require('../services/trialGrading');
const quick = require('../services/quickGrading');
const { applyScope } = require('../services/aiCommand');

const router = express.Router();
const LIMITS = { staff: { batches: 200, files: 400, pdfMb: 100 }, trial: { batches: 20, files: 100, pdfMb: 30 } };
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const round2 = (x) => Math.round(x * 100) / 100;
const fail = (res, status, message, code) => res.status(status).json(code ? { message, code } : { message });
const isUnknownName = (name) => /^Chưa rõ tên\b/i.test(String(name || '').trim());

// Tên gốc của file upload (multer đọc UTF-8 thành latin1 → đổi lại cho đúng tiếng Việt)
function originalName(f) {
  if (!f) return null;
  try { return Buffer.from(f.originalname, 'latin1').toString('utf8'); } catch { return f.originalname; }
}

// Tiêu đề mặc định theo giờ Việt Nam (UTC+7): "Chấm nhanh dd/mm/yyyy"
function defaultTitle() {
  const d = new Date(Date.now() + 7 * 3600 * 1000);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `Chấm nhanh ${dd}/${mm}/${d.getUTCFullYear()}`;
}

// Bọc multer để nếu lỗi giữa chừng (sai loại file, quá dung lượng...) vẫn dọn sạch file đã ghi xuống đĩa
function runMulter(mw) {
  return (req, res, next) => mw(req, res, (err) => {
    if (!err) return next();
    const files = Array.isArray(req.files)
      ? req.files
      : Object.values(req.files || {}).flat();
    rmTrialFiles(files.map((f) => f?.filename));
    next(err);
  });
}

router.use(authMiddleware, (req, res, next) => {
  req.isStaff = quick.isStaff(req.user.role);
  req.limits = req.isStaff ? LIMITS.staff : LIMITS.trial;
  if (req.isStaff) return next();
  const u = getDb().prepare('SELECT google_sub FROM users WHERE id=?').get(req.user.id);
  if (!u?.google_sub) return fail(res, 403, 'Hãy liên kết tài khoản Google để dùng thử tính năng Chấm bài', 'GOOGLE_REQUIRED');
  next();
});
const outOfQuota = (req) => !req.isStaff && !hasQuota(req.user.id);
const failQuota = (res) => fail(res, 403, 'Bạn đã dùng hết lượt chấm thử', 'QUOTA_EXCEEDED');

// Dung lượng: ảnh ≤ 20MB, PDF theo loại tài khoản. Trả về câu báo lỗi hoặc null
function sizeError(req, files) {
  const big = files.find((f) => f.size > (f.mimetype === 'application/pdf' ? req.limits.pdfMb * 1024 * 1024 : MAX_IMAGE_BYTES));
  return big ? `Mỗi ảnh tối đa 20MB, mỗi file PDF tối đa ${req.limits.pdfMb}MB` : null;
}

// ── Định dạng dữ liệu trả về ─────────────────────────────────────────
const BATCH_SELECT = `SELECT a.*,
  (SELECT COUNT(*) FROM trial_submissions s WHERE s.assignment_id=a.id) student_count,
  (SELECT COUNT(*) FROM trial_submissions s WHERE s.assignment_id=a.id AND s.score IS NOT NULL) graded_count,
  (SELECT COUNT(*) FROM trial_submissions s WHERE s.assignment_id=a.id AND s.grading_status IN ('queued','grading')) active_count,
  (SELECT COUNT(*) FROM trial_submissions s WHERE s.assignment_id=a.id AND s.grading_status='failed') failed_count,
  (SELECT COUNT(*) FROM trial_submissions s WHERE s.assignment_id=a.id AND s.grading_status='quota') locked_count,
  (SELECT AVG(s.score) FROM trial_submissions s WHERE s.assignment_id=a.id AND s.score IS NOT NULL) avg_score
  FROM trial_assignments a`;

const SUB_SELECT = `SELECT s.*, st.full_name student_name, st.class_read, st.name_conf
  FROM trial_submissions s
  JOIN trial_students st ON st.id=s.student_id
  JOIN trial_assignments a ON a.id=s.assignment_id`;

function batchOut(a) {
  return {
    id: a.id,
    title: a.title,
    max_score: a.max_score,
    note: a.note,
    pdf_file: a.pdf_file || null,
    pdf_name: a.pdf_name || null,
    answer_file: a.answer_file || null,
    answer_name: a.answer_name || null,
    created_at: a.created_at,
    pending_files: quick.parseQuickPages(a.quick_pages).length,
    split_status: a.split_status || null,
    split_error: a.split_error || null,
    split_done: a.split_done || 0,
    split_total: a.split_total || 0,
    student_count: a.student_count || 0,
    graded_count: a.graded_count || 0,
    active_count: a.active_count || 0,
    failed_count: a.failed_count || 0,
    locked_count: a.locked_count || 0,
    avg_score: a.avg_score == null ? null : round2(a.avg_score),
  };
}

function submissionOut(s) {
  const conf = s.name_conf == null ? null : Number(s.name_conf);
  return {
    id: s.id,
    student_id: s.student_id,
    student_name: s.student_name,
    class_read: s.class_read || null,
    name_conf: conf,
    name_uncertain: conf == null || conf < 0.6,
    files: jsonNames(s.files),
    score: s.score ?? null,
    feedback: s.feedback ?? null,
    feedback_custom: s.feedback_custom ?? null,
    grading_details: s.grading_details || null,
    grading_status: s.grading_status || null,
    grading_error: s.grading_error || null,
    graded_at: s.graded_at || null,
    marked_files: jsonNames(s.marked_files),
  };
}

function batchDetail(batchId) {
  const db = getDb();
  const a = db.prepare(`${BATCH_SELECT} WHERE a.id=? AND a.quick=1`).get(batchId);
  if (!a) return null;
  const rows = db.prepare(`${SUB_SELECT} WHERE s.assignment_id=?`).all(batchId);
  const submissions = rows.map(submissionOut).sort((x, y) => {
    const ux = isUnknownName(x.student_name);
    const uy = isUnknownName(y.student_name);
    if (ux !== uy) return ux ? 1 : -1;
    return compareVietnameseName(x.student_name, y.student_name);
  });
  let quota = null;
  if (!quick.isStaff(db.prepare('SELECT role FROM users WHERE id=?').get(a.user_id)?.role)) {
    const st = statusOf(a.user_id);
    quota = { quota: st.quota, used: st.used, remaining: st.remaining, vip: st.vip };
  }
  return { ...batchOut(a), submissions, ai_ready: claudeReady(), quota };
}

function ownBatch(req, res) {
  const a = getDb().prepare(`${BATCH_SELECT} WHERE a.id=? AND a.user_id=? AND a.quick=1`).get(req.params.id, req.user.id);
  if (!a) fail(res, 404, 'Không tìm thấy đợt chấm nhanh');
  return a || null;
}

function ownSubmission(req, res) {
  const s = getDb().prepare(`${SUB_SELECT} WHERE s.id=? AND s.user_id=? AND a.quick=1`).get(req.params.sid, req.user.id);
  if (!s) fail(res, 404, 'Không tìm thấy bài làm');
  return s || null;
}

// Ghép nhiều file đề / đáp án (ảnh hoặc PDF) thành 1 file PDF theo đúng thứ tự tải lên, rồi xóa file lẻ
async function mergeDocFiles(files, label, createdFiles) {
  if (!files || !files.length) return { file: null, name: null };
  if (files.length === 1) return { file: files[0].filename, name: originalName(files[0]) };

  const pages = [];
  for (const f of files) {
    if (/\.pdf$/i.test(f.filename)) {
      pages.push(...await pdfFilePages(f.path));
    } else {
      pages.push(await jpegPage(f.path));
    }
  }
  if (!pages.length) throw Object.assign(new Error(`Không đọc được trang nào từ file ${label}`), { status: 400 });

  const outName = `${uuidv4()}.pdf`;
  fs.writeFileSync(path.join(TRIAL_DIR, outName), buildPdf(pages, { title: label }));
  createdFiles.push(outName);
  rmTrialFiles(files.map((f) => f.filename));
  const firstName = (originalName(files[0]) || label).replace(/\.[^.]+$/, '');
  return { file: outName, name: `${firstName} (${files.length} trang).pdf` };
}

// ── Danh sách & tạo đợt ──────────────────────────────────────────────
router.get('/', (req, res) => {
  const rows = getDb().prepare(`${BATCH_SELECT} WHERE a.user_id=? AND a.quick=1 ORDER BY a.id DESC`).all(req.user.id);
  res.json(rows.map(batchOut));
});

router.post(
  '/',
  runMulter(uploadQuick.fields([{ name: 'pdf', maxCount: 10 }, { name: 'answer', maxCount: 10 }])),
  wordToPdfFields(['pdf', 'answer']),
  async (req, res) => {
    const pdfFiles = req.files?.pdf || [];
    const ansFiles = req.files?.answer || [];
    const createdFiles = [];
    const cleanup = () => rmTrialFiles([
      ...pdfFiles.map((f) => f.filename),
      ...ansFiles.map((f) => f.filename),
      ...createdFiles,
    ]);
    const bad = (status, msg) => { cleanup(); return fail(res, status, msg); };

    try {
      const tooBig = sizeError(req, [...pdfFiles, ...ansFiles]);
      if (tooBig) return bad(413, tooBig);

      const rawTitle = String(req.body.title || '').trim();
      if (rawTitle.length > 120) return bad(400, 'Tên đợt tối đa 120 ký tự');
      const title = rawTitle || defaultTitle();

      const rawMax = req.body.max_score;
      const max = rawMax === undefined || rawMax === '' ? 10 : Number(rawMax);
      if (!Number.isFinite(max) || max < 1 || max > 100) return bad(400, 'Thang điểm phải từ 1 đến 100');

      const note = String(req.body.note || '').trim();
      if (note.length > 2000) return bad(400, 'Ghi chú chấm tối đa 2000 ký tự');

      if (!ansFiles.length) return bad(400, 'Chưa chọn file đáp án');

      const db = getDb();
      if (db.prepare('SELECT COUNT(*) c FROM trial_assignments WHERE user_id=? AND quick=1').get(req.user.id).c >= req.limits.batches) {
        return bad(400, `Mỗi tài khoản tối đa ${req.limits.batches} đợt chấm nhanh — hãy xóa bớt đợt cũ`);
      }

      const mergedPdf = await mergeDocFiles(pdfFiles, 'Đề bài', createdFiles);
      const mergedAns = await mergeDocFiles(ansFiles, 'Đáp án', createdFiles);

      const r = db.prepare(`
        INSERT INTO trial_assignments (user_id, title, max_score, note, pdf_file, pdf_name, answer_file, answer_name, quick, created_at)
        VALUES (?,?,?,?,?,?,?,?,1,?)
      `).run(
        req.user.id, title, round2(max), note || null,
        mergedPdf.file, mergedPdf.name, mergedAns.file, mergedAns.name,
        new Date().toISOString(),
      );
      applyScope(req, note);
      res.status(201).json(batchDetail(r.lastInsertRowid));
    } catch (err) {
      cleanup();
      return fail(res, err.status || 400, err.message || 'Không tạo được đợt chấm nhanh');
    }
  },
);

// ── Thao tác trên bài làm của đợt ────────────────────────────────────
router.put('/submissions/:sid/name', (req, res) => {
  const s = ownSubmission(req, res);
  if (!s) return;
  const name = String(req.body?.full_name ?? '').trim();
  if (!name) return fail(res, 400, 'Tên học sinh không được để trống');
  if (name.length > 80) return fail(res, 400, 'Tên học sinh tối đa 80 ký tự');
  const db = getDb();
  db.prepare('UPDATE trial_students SET full_name=?, name_conf=1 WHERE id=?').run(name, s.student_id);
  const updated = db.prepare(`${SUB_SELECT} WHERE s.id=?`).get(s.id);
  res.json(submissionOut(updated));
});

router.post('/submissions/:sid/move', (req, res) => {
  const src = ownSubmission(req, res);
  if (!src) return;
  if (src.grading_status === 'queued' || src.grading_status === 'grading') {
    return fail(res, 409, 'Bài nguồn đang chấm, đợi chấm xong rồi hãy chuyển trang');
  }

  const rawFiles = req.body?.files;
  if (!Array.isArray(rawFiles) || !rawFiles.length) return fail(res, 400, 'Chưa chọn trang cần chuyển');
  const moveFiles = rawFiles.map((f) => String(f || ''));
  const srcFiles = jsonNames(src.files);
  const srcSet = new Set(srcFiles);
  const moveSet = new Set(moveFiles);
  if (moveSet.size !== moveFiles.length || moveFiles.some((f) => !srcSet.has(f))) {
    return fail(res, 400, 'Danh sách trang cần chuyển không hợp lệ');
  }

  const db = getDb();
  const hasTarget = req.body?.target_id !== undefined && req.body?.target_id !== null && req.body?.target_id !== '';
  let target = null;
  let newName = '';
  let newConf = 0;

  if (hasTarget) {
    const tid = Number(req.body.target_id);
    if (!Number.isInteger(tid)) return fail(res, 400, 'Bài đích không hợp lệ');
    if (tid === src.id) return fail(res, 400, 'Bài đích không được trùng bài nguồn');
    target = db.prepare(`${SUB_SELECT} WHERE s.id=? AND s.assignment_id=? AND s.user_id=? AND a.quick=1`)
      .get(tid, src.assignment_id, req.user.id);
    if (!target) return fail(res, 404, 'Không tìm thấy bài đích trong cùng đợt');
    if (target.grading_status === 'queued' || target.grading_status === 'grading') {
      return fail(res, 409, 'Bài đích đang chấm, đợi chấm xong rồi hãy chuyển trang');
    }
  } else {
    newName = String(req.body?.new_name ?? '').trim();
    if (newName.length > 80) return fail(res, 400, 'Tên học sinh tối đa 80 ký tự');
    newConf = newName ? 1 : 0;
  }

  const oldMarked = [...jsonNames(src.marked_files)];
  db.transaction(() => {
    const remain = srcFiles.filter((f) => !moveSet.has(f));
    if (remain.length === 0) {
      db.prepare('DELETE FROM trial_submissions WHERE id=?').run(src.id);
      db.prepare('DELETE FROM trial_students WHERE id=?').run(src.student_id);
    } else {
      db.prepare(`
        UPDATE trial_submissions
        SET files=?, score=NULL, feedback=NULL, grading_details=NULL, grading_status=NULL,
            grading_error=NULL, graded_at=NULL, marked_files=NULL, marks=NULL, page_layout=NULL
        WHERE id=?
      `).run(JSON.stringify(remain), src.id);
    }

    if (target) {
      oldMarked.push(...jsonNames(target.marked_files));
      const nextTargetFiles = [...jsonNames(target.files), ...moveFiles];
      db.prepare(`
        UPDATE trial_submissions
        SET files=?, score=NULL, feedback=NULL, grading_details=NULL, grading_status=NULL,
            grading_error=NULL, graded_at=NULL, marked_files=NULL, marks=NULL, page_layout=NULL
        WHERE id=?
      `).run(JSON.stringify(nextTargetFiles), target.id);
    } else {
      const finalName = newName || `Chưa rõ tên ${quick.nextUnknownIndex(db, src.assignment_id)}`;
      const now = new Date().toISOString();
      const stId = db.prepare(
        'INSERT INTO trial_students (user_id, assignment_id, full_name, name_conf, created_at) VALUES (?,?,?,?,?)',
      ).run(req.user.id, src.assignment_id, finalName, newConf, now).lastInsertRowid;
      db.prepare(
        'INSERT INTO trial_submissions (assignment_id, student_id, user_id, files, created_at) VALUES (?,?,?,?,?)',
      ).run(src.assignment_id, stId, req.user.id, JSON.stringify(moveFiles), now);
    }
  })();

  rmTrialFiles(oldMarked);
  res.json(batchDetail(src.assignment_id));
});

router.delete('/submissions/:sid', (req, res) => {
  const s = ownSubmission(req, res);
  if (!s) return;
  if (s.grading_status === 'queued' || s.grading_status === 'grading') {
    return fail(res, 409, 'Bài đang chấm, đợi chấm xong rồi hãy xóa');
  }
  const db = getDb();
  db.transaction(() => {
    db.prepare('DELETE FROM trial_submissions WHERE id=?').run(s.id);
    db.prepare('DELETE FROM trial_students WHERE id=?').run(s.student_id);
  })();
  rmTrialFiles([...jsonNames(s.files), ...jsonNames(s.marked_files)]);
  res.json({ message: 'Đã xóa bài làm' });
});

// ── Tải thêm file bài làm / bắt đầu chia / chấm ──────────────────────
// Kiểm tra sở hữu đợt + không đang chia TRƯỚC khi multer nhận file
function checkBatchBeforeUpload(req, res, next) {
  const a = ownBatch(req, res);
  if (!a) return;
  if (a.split_status === 'splitting') return fail(res, 409, 'Đang chia bài, đợi chia xong rồi hãy tải thêm');
  req.quickBatchId = a.id;
  next();
}

router.post(
  '/:id/files',
  checkBatchBeforeUpload,
  runMulter(uploadQuick.array('files', 20)),
  (req, res) => {
    const uploaded = req.files || [];
    const cleanup = () => rmTrialFiles(uploaded.map((f) => f.filename));
    if (!uploaded.length) return fail(res, 400, 'Chưa chọn file bài làm');

    const tooBig = sizeError(req, uploaded);
    if (tooBig) { cleanup(); return fail(res, 413, tooBig); }

    const db = getDb();
    try {
      const pending = db.transaction(() => {
        const row = db.prepare('SELECT quick_pages, split_status FROM trial_assignments WHERE id=? AND user_id=? AND quick=1')
          .get(req.quickBatchId, req.user.id);
        if (!row) throw Object.assign(new Error('Không tìm thấy đợt chấm nhanh'), { status: 404 });
        if (row.split_status === 'splitting') throw Object.assign(new Error('Đang chia bài, đợi chia xong rồi hãy tải thêm'), { status: 409 });
        const cur = quick.parseQuickPages(row.quick_pages);
        if (cur.length + uploaded.length > req.limits.files) {
          throw Object.assign(new Error(`Mỗi đợt tối đa ${req.limits.files} file đang chờ chia`), { status: 400 });
        }
        const next = [
          ...cur,
          ...uploaded.map((f) => ({ file: f.filename, name: originalName(f) || f.filename })),
        ];
        db.prepare('UPDATE trial_assignments SET quick_pages=? WHERE id=?').run(JSON.stringify(next), req.quickBatchId);
        return next.length;
      })();
      res.json({ pending_files: pending });
    } catch (err) {
      cleanup();
      return fail(res, err.status || 500, err.message || 'Không lưu được file bài làm');
    }
  },
);

router.delete('/:id/files', (req, res) => {
  const a = ownBatch(req, res);
  if (!a) return;
  if (a.split_status === 'splitting') return fail(res, 409, 'Đang chia bài, không thể xóa file đang chờ');
  const db = getDb();
  const pages = db.transaction(() => {
    const row = db.prepare('SELECT quick_pages, split_status FROM trial_assignments WHERE id=? AND user_id=? AND quick=1')
      .get(a.id, req.user.id);
    if (!row) return [];
    if (row.split_status === 'splitting') throw Object.assign(new Error('Đang chia bài, không thể xóa file đang chờ'), { status: 409 });
    const list = quick.parseQuickPages(row.quick_pages);
    db.prepare('UPDATE trial_assignments SET quick_pages=NULL WHERE id=?').run(a.id);
    return list;
  })();
  rmTrialFiles(pages.map((p) => p.file));
  res.json({ message: 'Đã xóa file đang chờ', pending_files: 0 });
});

router.post('/:id/start', (req, res) => {
  const a = ownBatch(req, res);
  if (!a) return;
  if (a.split_status === 'splitting') return fail(res, 409, 'Đợt này đang chia bài');
  const pages = quick.parseQuickPages(a.quick_pages);
  if (!pages.length) return fail(res, 400, 'Chưa có file bài làm nào đang chờ chia');
  if (outOfQuota(req)) return failQuota(res);
  if (!claudeReady()) return fail(res, 503, 'AI chấm bài đang tạm tắt, vui lòng thử lại sau', 'AI_OFF');

  const r = getDb().prepare(`
    UPDATE trial_assignments
    SET split_status='splitting', split_error=NULL, split_done=0, split_total=?
    WHERE id=? AND (split_status IS NULL OR split_status != 'splitting')
  `).run(pages.length, a.id);
  if (r.changes === 0) return fail(res, 409, 'Đợt này đang chia bài');

  quick.startSplit(a.id);
  res.json({ message: 'Đang chia bài và chấm tự động', split_status: 'splitting' });
});

router.post('/:id/grade', (req, res) => {
  const a = ownBatch(req, res);
  if (!a) return;
  if (outOfQuota(req)) return failQuota(res);
  if (!claudeReady()) return fail(res, 503, 'AI chấm bài đang tạm tắt, vui lòng thử lại sau', 'AI_OFF');

  const db = getDb();
  let targetIds = [];
  if (Array.isArray(req.body?.ids)) {
    const reqIds = [...new Set(req.body.ids.map(Number).filter((x) => Number.isInteger(x) && x > 0))];
    if (reqIds.length) {
      const ph = reqIds.map(() => '?').join(',');
      targetIds = db.prepare(`
        SELECT id FROM trial_submissions
        WHERE assignment_id=? AND id IN (${ph}) AND (grading_status IS NULL OR grading_status NOT IN ('queued','grading'))
        ORDER BY id
      `).all(a.id, ...reqIds).map((r) => r.id);
    }
  } else {
    targetIds = db.prepare(`
      SELECT id FROM trial_submissions
      WHERE assignment_id=? AND (grading_status IS NULL OR grading_status IN ('failed','quota')) AND score IS NULL
      ORDER BY id
    `).all(a.id).map((r) => r.id);
  }

  res.json(quick.enqueueGrading(targetIds)); // { queued, locked }
});

// ── Chi tiết / đổi tên, sửa ghi chú cho AI / xóa đợt ─────────────────────────────────────
router.get('/:id', (req, res) => {
  const a = ownBatch(req, res);
  if (!a) return;
  res.json(batchDetail(a.id));
});

// 1 file PDF gồm bài của MỌI học sinh trong đợt (thứ tự như danh sách, mỗi học sinh 1 mục lục). Bài đã chấm bút đỏ
// lấy bản có nét chấm; đầu mỗi trang có dải ghi tên + điểm. Mỗi người chỉ dựng 1 file cùng lúc (dựng ảnh khá nặng).
const pdfBusy = new Set();
const viScore = (n) => String(round2(n)).replace('.', ',');
router.get('/:id/pdf', async (req, res) => {
  const a = ownBatch(req, res);
  if (!a) return;
  if (pdfBusy.has(req.user.id)) return fail(res, 429, 'Đang tạo file PDF, vui lòng đợi file trước xong');
  pdfBusy.add(req.user.id);
  try {
    const subs = batchDetail(a.id).submissions;
    const layouts = new Map(getDb().prepare('SELECT id, page_layout FROM trial_submissions WHERE assignment_id=?').all(a.id).map((s) => [s.id, s]));
    const all = []; const outline = [];
    for (const [i, s] of subs.entries()) {
      if (res.destroyed) return; // người dùng đã đóng trang
      let pages = await pagesFromFiles(TRIAL_DIR, s.marked_files, null);
      if (!pages.length) pages = await pagesFromFiles(TRIAL_DIR, s.files, trialLayout(layouts.get(s.id) || {}, s.files));
      if (!pages.length) continue;
      outline.push({ title: s.student_name, page: all.length });
      const name = `${i + 1}. ${s.student_name}${s.class_read ? ` · ${s.class_read}` : ''}`;
      const score = s.score == null ? 'Chưa chấm' : `${viScore(s.score)}/${viScore(a.max_score)} điểm`;
      for (const [k, p] of pages.entries()) {
        all.push(await withHeader(p, pages.length > 1 ? `${name} (trang ${k + 1}/${pages.length})` : name, score));
      }
    }
    if (!all.length) return fail(res, 400, 'Chưa có bài làm nào để xem');
    const name = `Bai cham ca lop - ${a.title}`;
    sendPdf(res, buildPdf(all, { title: name, outline }), name);
  } catch (err) {
    console.error(`[quick-pdf] #${a.id}: ${err.message}`);
    if (!res.headersSent) fail(res, 500, 'Không tạo được file PDF');
  } finally {
    pdfBusy.delete(req.user.id);
  }
});

router.put('/:id', (req, res) => {
  const a = ownBatch(req, res);
  if (!a) return;
  // Gửi title và/hoặc note; note chỉ áp dụng cho bài chấm (hoặc chấm lại) SAU khi lưu, điểm đã có giữ nguyên
  const hasNote = req.body?.note !== undefined;
  const title = req.body?.title === undefined && hasNote ? a.title : String(req.body?.title || '').trim();
  if (!title) return fail(res, 400, 'Tên đợt không được để trống');
  if (title.length > 120) return fail(res, 400, 'Tên đợt tối đa 120 ký tự');
  const note = hasNote ? String(req.body.note || '').trim() : (a.note || '');
  if (note.length > 2000) return fail(res, 400, 'Ghi chú chấm tối đa 2000 ký tự');
  getDb().prepare('UPDATE trial_assignments SET title=?, note=? WHERE id=?').run(title, note || null, a.id);
  if (hasNote) applyScope(req, note);
  res.json(batchDetail(a.id));
});

router.delete('/:id', (req, res) => {
  const a = ownBatch(req, res);
  if (!a) return;
  if (a.split_status === 'splitting') return fail(res, 409, 'Đang chia bài, đợi chia xong rồi hãy xóa');
  const db = getDb();
  const subs = db.prepare('SELECT files, marked_files FROM trial_submissions WHERE assignment_id=?').all(a.id);
  const pending = quick.parseQuickPages(a.quick_pages).map((p) => p.file);
  db.prepare('DELETE FROM trial_assignments WHERE id=?').run(a.id);
  rmTrialFiles([
    a.pdf_file,
    a.answer_file,
    ...pending,
    ...subs.flatMap((s) => [...jsonNames(s.files), ...jsonNames(s.marked_files)]),
  ]);
  res.json({ message: 'Đã xóa đợt chấm nhanh' });
});

module.exports = router;
