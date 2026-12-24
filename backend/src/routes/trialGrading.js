// "CHẤM BÀI" dùng thử — khách (mọi vai trò đã đăng nhập + đã liên kết Google) trải nghiệm chấm bài AI trên dữ liệu RIÊNG:
// đề chấm (đề + đáp án), danh sách tên học sinh, bài làm, chấm AI (kèm AI sửa bút đỏ lên ảnh) / chấm tay / bút đỏ, nhận xét,
// BT cá nhân hóa (tự soạn khi AI chấm bài đầu tiên của đề). Mỗi lần AI chấm 1 bài = 1 lượt (xem services/trialGrading.js).
// Xem .delegate/trial-contract.md.
const express = require('express');
const router = express.Router();
const path = require('path');
const { getDb } = require('../db/database');
const { authMiddleware } = require('../middleware/auth');
const { uploadTrial, uploadTrialMarked } = require('../middleware/upload');
const { wordToPdfFields } = require('../services/wordToPdf');
const { gradeSubmission, claudeReady } = require('../services/aiGrading');
const supplement = require('../services/supplement');
const trial = require('../services/trialGrading');
const { redactSecrets } = require('../services/security');
const { aiMarkSubmission } = require('../services/aiMarks');
const { applyScope } = require('../services/aiCommand');

const { TRIAL_DIR, rmTrialFiles, jsonNames } = trial;
const MAX_STUDENTS = 200;
const MAX_ASSIGNMENTS = 50;
const ROTS = [0, 90, 180, 270];
const round2 = (x) => Math.round(x * 100) / 100;
const fail = (res, status, message, code) => res.status(status).json(code ? { message, code } : { message });

// Tên gốc của file upload (multer đọc tên UTF-8 thành latin1 → đổi lại cho đúng tiếng Việt)
function originalName(f) {
  if (!f) return null;
  try { return Buffer.from(f.originalname, 'latin1').toString('utf8'); } catch { return f.originalname; }
}

router.use(authMiddleware);

router.get('/status', (req, res) => res.json(trial.statusOf(req.user.id)));

// Mọi route còn lại: phải liên kết Google (admin miễn)
router.use((req, res, next) => {
  if (req.user.role === 'admin') return next();
  // "Chấm nhanh" của giáo viên dùng chung màn chấm bút đỏ / sửa điểm (vẫn kiểm tra đúng chủ bài ở từng route)
  if (req.user.role === 'teacher' && /^\/submissions\/\d+\/(marks|layout|grade)$/.test(req.path)) return next();
  const u = getDb().prepare('SELECT google_sub FROM users WHERE id=?').get(req.user.id);
  if (!u?.google_sub) return fail(res, 403, 'Hãy liên kết tài khoản Google để dùng thử tính năng Chấm bài', 'GOOGLE_REQUIRED');
  next();
});

// ── Định dạng dữ liệu trả về ─────────────────────────────────────────
function assignmentOut(a) {
  return {
    id: a.id, title: a.title, max_score: a.max_score, note: a.note,
    pdf_file: a.pdf_file, pdf_name: a.pdf_name, answer_file: a.answer_file, answer_name: a.answer_name,
    created_at: a.created_at, submission_count: a.submission_count || 0, graded_count: a.graded_count || 0,
    supplement_status: a.supplement_status || 'none', supplement_error: a.supplement_error || null,
  };
}
const ASG_SELECT = `SELECT a.*,
  (SELECT COUNT(*) FROM trial_submissions s WHERE s.assignment_id=a.id) submission_count,
  (SELECT COUNT(*) FROM trial_submissions s WHERE s.assignment_id=a.id AND s.score IS NOT NULL) graded_count
  FROM trial_assignments a`;

function submissionOut(s) {
  return {
    id: s.id, assignment_id: s.assignment_id, student_id: s.student_id, student_name: s.student_name,
    files: jsonNames(s.files), score: s.score, feedback: s.feedback, feedback_custom: s.feedback_custom ?? null, grading_details: s.grading_details || null,
    grading_status: s.grading_status || null, grading_error: s.grading_error || null, graded_at: s.graded_at || null,
    marked_files: jsonNames(s.marked_files),
  };
}
const SUB_SELECT = 'SELECT s.*,st.full_name student_name FROM trial_submissions s JOIN trial_students st ON st.id=s.student_id';
const studentOut = (s) => ({ id: s.id, full_name: s.full_name, sort_order: s.sort_order });

// Bản ghi của chính người dùng (người khác → 404)
function ownAssignment(req, res) {
  const a = getDb().prepare(`${ASG_SELECT} WHERE a.id=? AND a.user_id=? AND a.quick=0`).get(req.params.id, req.user.id);
  if (!a) fail(res, 404, 'Không tìm thấy đề chấm');
  return a || null;
}
function ownSubmission(req, res) {
  const s = getDb().prepare(`${SUB_SELECT} WHERE s.id=? AND s.user_id=?`).get(req.params.id, req.user.id);
  if (!s) fail(res, 404, 'Không tìm thấy bài làm');
  return s || null;
}
const submissionFiles = (s) => [...jsonNames(s.files), ...jsonNames(s.marked_files)];

// ── Đề chấm ──────────────────────────────────────────────────────────
router.get('/assignments', (req, res) => {
  const rows = getDb().prepare(`${ASG_SELECT} WHERE a.user_id=? AND a.quick=0 ORDER BY a.id DESC`).all(req.user.id);
  res.json(rows.map(assignmentOut));
});

router.post('/assignments', uploadTrial.fields([{ name: 'pdf', maxCount: 1 }, { name: 'answer', maxCount: 1 }]), wordToPdfFields(['pdf', 'answer']), (req, res) => {
  const pdf = req.files?.pdf?.[0]; const ans = req.files?.answer?.[0];
  const bad = (msg) => { rmTrialFiles([pdf?.filename, ans?.filename]); return fail(res, 400, msg); };
  const title = String(req.body.title || '').trim();
  if (!title) return bad('Chưa nhập tên đề');
  if (title.length > 120) return bad('Tên đề tối đa 120 ký tự');
  const rawMax = req.body.max_score;
  const max = rawMax === undefined || rawMax === '' ? 10 : Number(rawMax);
  if (!Number.isFinite(max) || max < 1 || max > 100) return bad('Thang điểm phải từ 1 đến 100');
  const note = String(req.body.note || '').trim();
  if (note.length > 2000) return bad('Ghi chú chấm tối đa 2000 ký tự');
  if (!pdf) return bad('Chưa chọn file đề');
  if (!ans) return bad('Chưa chọn file đáp án');
  const db = getDb();
  if (db.prepare('SELECT COUNT(*) c FROM trial_assignments WHERE user_id=? AND quick=0').get(req.user.id).c >= MAX_ASSIGNMENTS) {
    return bad(`Mỗi tài khoản tối đa ${MAX_ASSIGNMENTS} đề chấm — hãy xóa bớt đề cũ`);
  }
  const r = db.prepare(`INSERT INTO trial_assignments (user_id,title,max_score,note,pdf_file,pdf_name,answer_file,answer_name,created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(req.user.id, title, round2(max), note || null, pdf.filename, originalName(pdf), ans.filename, originalName(ans), new Date().toISOString());
  applyScope(req, note);
  res.status(201).json(assignmentOut(db.prepare(`${ASG_SELECT} WHERE a.id=?`).get(r.lastInsertRowid)));
});

router.delete('/assignments/:id', (req, res) => {
  const a = ownAssignment(req, res);
  if (!a) return;
  const db = getDb();
  const subs = db.prepare('SELECT files,marked_files FROM trial_submissions WHERE assignment_id=?').all(a.id);
  db.prepare('DELETE FROM trial_assignments WHERE id=?').run(a.id); // bài nộp xóa theo (ON DELETE CASCADE)
  rmTrialFiles([a.pdf_file, a.answer_file, ...subs.flatMap(submissionFiles)]);
  res.json({ message: 'Đã xóa đề chấm' });
});

// ── Học sinh (chỉ là danh sách tên) ──────────────────────────────────
const listStudents = (userId) => getDb().prepare('SELECT * FROM trial_students WHERE user_id=? AND assignment_id IS NULL ORDER BY sort_order,id').all(userId).map(studentOut);

router.get('/students', (req, res) => res.json(listStudents(req.user.id)));

router.post('/students', (req, res) => {
  const names = (Array.isArray(req.body?.names) ? req.body.names : [])
    .map((n) => String(n ?? '').trim().slice(0, 80)).filter(Boolean);
  if (!names.length) return fail(res, 400, 'Chưa có tên học sinh nào');
  const db = getDb();
  const cur = db.prepare('SELECT COUNT(*) c, MAX(sort_order) m FROM trial_students WHERE user_id=? AND assignment_id IS NULL').get(req.user.id);
  if (cur.c + names.length > MAX_STUDENTS) return fail(res, 400, `Mỗi tài khoản tối đa ${MAX_STUDENTS} học sinh (đang có ${cur.c})`);
  const ins = db.prepare('INSERT INTO trial_students (user_id,full_name,sort_order,created_at) VALUES (?,?,?,?)');
  const now = new Date().toISOString();
  let order = cur.m == null ? 0 : cur.m + 1;
  db.transaction(() => { names.forEach((n) => ins.run(req.user.id, n, order++, now)); })();
  res.json(listStudents(req.user.id));
});

router.put('/students/:id', (req, res) => {
  const db = getDb();
  const st = db.prepare('SELECT * FROM trial_students WHERE id=? AND user_id=? AND assignment_id IS NULL').get(req.params.id, req.user.id);
  if (!st) return fail(res, 404, 'Không tìm thấy học sinh');
  const name = String(req.body?.full_name ?? '').trim();
  if (!name) return fail(res, 400, 'Tên học sinh không được để trống');
  if (name.length > 80) return fail(res, 400, 'Tên học sinh tối đa 80 ký tự');
  db.prepare('UPDATE trial_students SET full_name=? WHERE id=?').run(name, st.id);
  res.json(studentOut({ ...st, full_name: name }));
});

router.delete('/students/:id', (req, res) => {
  const db = getDb();
  const st = db.prepare('SELECT id FROM trial_students WHERE id=? AND user_id=? AND assignment_id IS NULL').get(req.params.id, req.user.id);
  if (!st) return fail(res, 404, 'Không tìm thấy học sinh');
  const subs = db.prepare('SELECT files,marked_files FROM trial_submissions WHERE student_id=?').all(st.id);
  db.prepare('DELETE FROM trial_students WHERE id=?').run(st.id);
  rmTrialFiles(subs.flatMap(submissionFiles));
  res.json({ message: 'Đã xóa học sinh' });
});

// ── Bài làm ──────────────────────────────────────────────────────────
router.get('/assignments/:id/submissions', (req, res) => {
  const a = ownAssignment(req, res);
  if (!a) return;
  const rows = getDb().prepare(`${SUB_SELECT} WHERE s.assignment_id=? ORDER BY st.sort_order,st.id`).all(a.id);
  res.json(rows.map(submissionOut));
});

// Nộp bài cho 1 học sinh: tạo mới hoặc THAY bài cũ (xóa file cũ, reset điểm / nét chấm / trạng thái)
router.post('/assignments/:id/submissions', uploadTrial.array('files', 20), (req, res) => {
  const uploaded = req.files || [];
  const cleanup = () => rmTrialFiles(uploaded.map((f) => f.filename));
  const a = ownAssignment(req, res);
  if (!a) return cleanup();
  const db = getDb();
  const st = db.prepare('SELECT id FROM trial_students WHERE id=? AND user_id=? AND assignment_id IS NULL').get(req.body.student_id, req.user.id);
  if (!st) { cleanup(); return fail(res, 404, 'Không tìm thấy học sinh'); }
  if (!uploaded.length) return fail(res, 400, 'Chưa chọn file bài làm');
  const old = db.prepare('SELECT * FROM trial_submissions WHERE assignment_id=? AND student_id=?').get(a.id, st.id);
  if (old?.grading_status === 'grading') { cleanup(); return fail(res, 409, 'AI đang chấm bài này, đợi chấm xong rồi hãy nộp lại'); }
  const files = JSON.stringify(uploaded.map((f) => f.filename));
  const now = new Date().toISOString();
  let id;
  if (old) {
    db.prepare(`UPDATE trial_submissions SET files=?,score=NULL,feedback=NULL,grading_details=NULL,grading_status=NULL,grading_error=NULL,
      graded_at=NULL,marked_files=NULL,marks=NULL,page_layout=NULL,created_at=? WHERE id=?`).run(files, now, old.id);
    rmTrialFiles(submissionFiles(old));
    id = old.id;
  } else {
    id = db.prepare('INSERT INTO trial_submissions (assignment_id,student_id,user_id,files,created_at) VALUES (?,?,?,?,?)')
      .run(a.id, st.id, req.user.id, files, now).lastInsertRowid;
  }
  res.status(old ? 200 : 201).json(submissionOut(db.prepare(`${SUB_SELECT} WHERE s.id=?`).get(id)));
});

router.delete('/submissions/:id', (req, res) => {
  const s = ownSubmission(req, res);
  if (!s) return;
  getDb().prepare('DELETE FROM trial_submissions WHERE id=?').run(s.id);
  rmTrialFiles(submissionFiles(s));
  res.json({ message: 'Đã xóa bài làm' });
});

// AI chấm (chạy nền). Thứ tự: Google → sở hữu → đang chấm → hết lượt → AI tắt → trừ lượt → chấm nền
router.post('/submissions/:id/grade-ai', (req, res) => {
  const s = ownSubmission(req, res);
  if (!s) return;
  if (s.grading_status === 'grading') return fail(res, 409, 'AI đang chấm bài này');
  const files = jsonNames(s.files);
  if (!files.length) return fail(res, 400, 'Bài chưa có file bài làm');
  const db = getDb();
  const a = db.prepare('SELECT * FROM trial_assignments WHERE id=?').get(s.assignment_id);
  if (!trial.hasQuota(req.user.id)) return fail(res, 403, 'Bạn đã dùng hết lượt chấm thử', 'QUOTA_EXCEEDED');
  if (!claudeReady()) return fail(res, 503, 'AI chấm bài đang tạm tắt, vui lòng thử lại sau', 'AI_OFF');
  if (!trial.consume(req.user.id)) return fail(res, 403, 'Bạn đã dùng hết lượt chấm thử', 'QUOTA_EXCEEDED');
  db.prepare("UPDATE trial_submissions SET grading_status='grading',grading_error=NULL WHERE id=?").run(s.id);
  runGrading(s.id, req.user.id, a, files);
  // BT cá nhân hóa tự soạn (miễn phí, đi kèm lượt chấm) — chạy song song với chấm
  if (a && !['generating', 'ready'].includes(a.supplement_status) && claudeReady()) startTrialSupplement(a, req.user.id);
  res.json({ message: 'AI đang chấm bài', grading_status: 'grading', status: trial.statusOf(req.user.id) });
});

// Chấm nền: lỗi → 'failed' + hoàn lượt. Chấm xong: lưu điểm (vẫn 'grading') → AI sửa bút đỏ lên ảnh → 'done'.
// Vẽ bút đỏ lỗi không làm bài thành 'failed' và không hoàn lượt.
async function runGrading(subId, userId, a, files) {
  let curFiles = files;
  try {
    const { ensureUprightSubmission } = require('../services/uprightPages');
    const upFiles = await ensureUprightSubmission(subId, a.note);
    if (upFiles) curFiles = jsonNames(upFiles);
  } catch (e) {
    console.warn(`[trial] xoay trang bài thử #${subId} lỗi: ${e.message}`);
  }
  const answerPath = a.answer_file ? path.join(TRIAL_DIR, a.answer_file) : null;
  const subPaths = curFiles.map((n) => path.join(TRIAL_DIR, n));
  const max = a.max_score || 10;
  try {
    const r = await gradeSubmission(answerPath, subPaths, max, a.note || '', {});
    const score = Math.max(0, Math.min(max, round2(Number(r?.score) || 0)));
    getDb().prepare('UPDATE trial_submissions SET score=?,feedback=?,feedback_custom=?,grading_details=?,grading_error=NULL,graded_at=? WHERE id=?')
      .run(score, r?.feedback || `Tổng điểm: ${score}/${max}.`, r?.feedback_custom ? 1 : 0, JSON.stringify(r?.details || []), new Date().toISOString(), subId);
    console.log(`[trial] ✅ Đã chấm bài thử #${subId}: ${score}/${max}`);
  } catch (err) {
    const msg = err.code === 'AI_OFF' ? err.message : `AI chấm lỗi: ${redactSecrets(String(err.message || '')).slice(0, 200)}`;
    console.error(`[trial] chấm bài thử #${subId} lỗi: ${redactSecrets(String(err.message || ''))}`);
    try {
      getDb().prepare("UPDATE trial_submissions SET grading_status='failed',grading_error=? WHERE id=?").run(msg, subId);
      trial.refund(userId);
    } catch (e) { console.error('[trial]', e.message); }
    return;
  }
  await aiMarkSubmission({ kind: 'trial', id: subId }).catch(() => {}); // tự bắt lỗi bên trong
  try {
    getDb().prepare("UPDATE trial_submissions SET grading_status='done' WHERE id=?").run(subId);
  } catch (e) { console.error('[trial]', e.message); }
}

const scoreOk = (score, max) => score !== null && score !== undefined && score !== '' && Number.isFinite(Number(score))
  && Number(score) >= 0 && Number(score) <= max;

function applyManualGrade(db, subId, score, feedback) {
  db.prepare('UPDATE trial_submissions SET score=?,feedback=?,graded_at=? WHERE id=?')
    .run(round2(Number(score)), feedback == null ? null : String(feedback).slice(0, 5000), new Date().toISOString(), subId);
}
const maxOf = (db, s) => db.prepare('SELECT max_score FROM trial_assignments WHERE id=?').get(s.assignment_id)?.max_score ?? 10;

router.put('/submissions/:id/grade', (req, res) => {
  const s = ownSubmission(req, res);
  if (!s) return;
  const db = getDb();
  const { score, feedback } = req.body || {};
  if (!scoreOk(score, maxOf(db, s))) return fail(res, 400, 'Điểm không hợp lệ');
  applyManualGrade(db, s.id, score, feedback);
  res.json({ message: 'Đã chấm điểm' });
});

// ── Bút đỏ (mirror /api/submissions/:id/marks) ──────────────────────
function layoutOf(s) {
  const files = jsonNames(s.files);
  let l = null;
  try { l = JSON.parse(s.page_layout || 'null'); } catch { l = null; }
  if (!l || !Array.isArray(l.files) || l.files.join('|') !== files.join('|')) return null;
  return { order: l.order, rot: l.rot };
}

router.get('/submissions/:id/marks', (req, res) => {
  const s = ownSubmission(req, res);
  if (!s) return;
  let marks = null;
  try { marks = s.marks ? JSON.parse(s.marks) : null; } catch { marks = null; }
  res.json({ marks, marked_files: jsonNames(s.marked_files), layout: layoutOf(s) });
});

router.put('/submissions/:id/marks', uploadTrialMarked.array('pages', 60), (req, res) => {
  const uploaded = req.files || [];
  const cleanup = () => rmTrialFiles(uploaded.map((f) => f.filename));
  const s = ownSubmission(req, res);
  if (!s) return cleanup();
  if (!uploaded.length) return fail(res, 400, 'Chưa có trang nào để lưu');
  const db = getDb();
  const { score, feedback } = req.body;
  const hasScore = score !== undefined && score !== '';
  if (hasScore && !scoreOk(score, maxOf(db, s))) { cleanup(); return fail(res, 400, 'Điểm không hợp lệ'); }
  let marksJson = null;
  try {
    const m = JSON.parse(req.body.marks || 'null');
    if (m && typeof m === 'object' && Array.isArray(m.pages)) marksJson = JSON.stringify(m);
  } catch { /* bỏ qua */ }
  const old = jsonNames(s.marked_files);
  db.prepare('UPDATE trial_submissions SET marked_files=?,marks=? WHERE id=?').run(JSON.stringify(uploaded.map((f) => f.filename)), marksJson, s.id);
  rmTrialFiles(old); // ảnh chấm lần trước
  let message = 'Đã lưu bài chấm';
  if (hasScore) { applyManualGrade(db, s.id, score, feedback); message = 'Đã chấm điểm và lưu bài chấm'; }
  const fin = db.prepare('SELECT score,feedback,marked_files FROM trial_submissions WHERE id=?').get(s.id);
  res.json({ message, score: fin.score, feedback: fin.feedback, marked_files: jsonNames(fin.marked_files) });
});

router.delete('/submissions/:id/marks', (req, res) => {
  const s = ownSubmission(req, res);
  if (!s) return;
  getDb().prepare('UPDATE trial_submissions SET marked_files=NULL,marks=NULL WHERE id=?').run(s.id);
  rmTrialFiles(jsonNames(s.marked_files));
  res.json({ message: 'Đã xóa bài chấm trên ảnh' });
});

// Xoay / sắp trang: { order: hoán vị 0..n-1, rot ∈ {0,90,180,270} }, n = số file bài làm
router.put('/submissions/:id/layout', (req, res) => {
  const s = ownSubmission(req, res);
  if (!s) return;
  const files = jsonNames(s.files); const n = files.length;
  const order = Array.isArray(req.body?.order) ? req.body.order.map(Number) : null;
  const rot = Array.isArray(req.body?.rot) ? req.body.rot.map(Number) : null;
  const valid = n > 0 && order && rot && order.length === n && rot.length === n
    && new Set(order).size === n && order.every((i) => Number.isInteger(i) && i >= 0 && i < n)
    && rot.every((r) => ROTS.includes(r));
  if (!valid) return fail(res, 400, 'Bố cục trang không hợp lệ');
  getDb().prepare('UPDATE trial_submissions SET page_layout=? WHERE id=?').run(JSON.stringify({ files, order, rot, by: 'manual' }), s.id);
  res.json({ message: 'Đã lưu chiều xoay trang' });
});

// ── Nhận xét: mọi bài đã có điểm ─────────────────────────────────────
router.get('/feedback', (req, res) => {
  const rows = getDb().prepare(`SELECT s.*,st.full_name student_name,a.title assignment_title,a.max_score
    FROM trial_submissions s JOIN trial_students st ON st.id=s.student_id JOIN trial_assignments a ON a.id=s.assignment_id
    WHERE s.user_id=? AND a.quick=0 AND s.score IS NOT NULL ORDER BY s.graded_at DESC, s.id DESC`).all(req.user.id);
  res.json(rows.map((s) => ({
    id: s.id, assignment_id: s.assignment_id, assignment_title: s.assignment_title, max_score: s.max_score,
    student_id: s.student_id, student_name: s.student_name, score: s.score, feedback: s.feedback,
    grading_details: s.grading_details || null, graded_at: s.graded_at, marked_files: jsonNames(s.marked_files),
  })));
});

// ── BT cá nhân hóa ───────────────────────────────────────────────────
// Tự soạn (không chọn dạng / không viết lệnh): MỖI câu của đề → 3 câu, trộn trắc nghiệm + trả lời ngắn.
// Miễn phí (đi kèm lượt chấm) → lỗi chỉ báo 'failed', không trừ / hoàn lượt.
const SUPPLEMENT_FORMAT = 'mixed';
function startTrialSupplement(a, userId) { // eslint-disable-line no-unused-vars
  getDb().prepare("UPDATE trial_assignments SET supplement_status='generating',supplement_error=NULL WHERE id=?").run(a.id);
  supplement.generateSupplementFromFiles({
    pdfPath: path.join(TRIAL_DIR, a.pdf_file),
    answerPath: a.answer_file ? path.join(TRIAL_DIR, a.answer_file) : null,
    prompt: '', format: SUPPLEMENT_FORMAT, perQuestion: 3,
  })
    .then((items) => {
      getDb().prepare("UPDATE trial_assignments SET supplement=?,supplement_status='ready',supplement_error=NULL WHERE id=?")
        .run(JSON.stringify({ generated_at: new Date().toISOString(), format: SUPPLEMENT_FORMAT, items }), a.id);
      console.log(`[trial] ✅ Soạn BT cá nhân hóa cho đề thử #${a.id}: ${items.length} câu gốc`);
    })
    .catch((err) => {
      const msg = err.code === 'AI_OFF' ? err.message : `AI soạn bài tập lỗi: ${redactSecrets(String(err.message || '')).slice(0, 200)}`;
      console.error(`[trial] soạn BT đề thử #${a.id} lỗi: ${redactSecrets(String(err.message || ''))}`);
      try {
        getDb().prepare("UPDATE trial_assignments SET supplement_status='failed',supplement_error=? WHERE id=?").run(msg, a.id);
      } catch (e) { console.error('[trial]', e.message); }
    });
}

// "Thử lại" soạn BT (khi lần tự soạn trước lỗi) — không trừ lượt
router.post('/assignments/:id/supplement', (req, res) => {
  const a = ownAssignment(req, res);
  if (!a) return;
  if (a.supplement_status === 'generating') return fail(res, 409, 'AI đang soạn bài tập cho đề này, đợi một chút');
  if (a.supplement_status === 'ready') return fail(res, 400, 'BT cá nhân hóa đã soạn xong');
  const graded = getDb().prepare('SELECT 1 FROM trial_submissions WHERE assignment_id=? AND (grading_details IS NOT NULL OR score IS NOT NULL) LIMIT 1').get(a.id);
  if (!graded) return fail(res, 400, 'Hãy AI chấm ít nhất 1 bài trước');
  if (!claudeReady()) return fail(res, 503, 'AI đang tạm tắt, vui lòng thử lại sau', 'AI_OFF');
  startTrialSupplement(a, req.user.id);
  res.json({ message: 'AI đang soạn bài tập cá nhân hóa', supplement_status: 'generating', status: trial.statusOf(req.user.id) });
});

router.get('/assignments/:id/supplement', (req, res) => {
  const a = ownAssignment(req, res);
  if (!a) return;
  const sup = supplement.parseSupplement(a.supplement);
  const subs = getDb().prepare(`${SUB_SELECT} WHERE s.assignment_id=? AND s.score IS NOT NULL ORDER BY st.sort_order,st.id`).all(a.id);
  res.json({
    supplement_status: a.supplement_status || 'none',
    supplement_error: a.supplement_error || null,
    supplement: sup ? { format: sup.format, items: sup.items } : null,
    students: subs.map((s) => ({
      submission_id: s.id, student_name: s.student_name, score: s.score, max_score: a.max_score,
      items: supplement.supplementForDetails(a.supplement, s.grading_details),
    })),
  });
});

module.exports = router;
