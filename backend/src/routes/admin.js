const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');
const { getDb } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { uploadAd, uploadCourseThumbnail } = require('../middleware/upload');
const { hardDeleteCourse } = require('../services/cascade');
const { filenamesOf, bestFilenames } = require('../services/bestAttempt');
const { ensureParentAccount, removeOrphanParents, syncParentPhone } = require('../services/parentAccounts');
const pay = require('../services/payments');
const { toOnline, setCourseType } = require('../services/courseKind');

router.use(authMiddleware, requireRole('admin'));

// Tạo / sửa / xóa khóa học → gắn lại nhãn AI (lớp phù hợp, mục tiêu) cho khóa đổi tên-mô tả, chạy nền
router.use('/courses', (req, res, next) => {
  if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) require('../services/courseTags').scheduleCourseTagging(); });
  next();
});

// ── Chi phí AI chấm bài (Claude) tháng này + trần ngân sách ───────────
router.get('/ai-usage', (req, res) => {
  const { usageReport } = require('../services/aiUsage');
  const cc = require('../services/claudeClient');
  const models = cc.chosenModels();
  res.json({
    ...usageReport(),
    claude_configured: cc.claudeConfigured(),
    claude_active: cc.claudeReady(),
    batch_mode: cc.batchEnabled(),
    key: cc.keyInfo(), // chỉ vài ký tự đầu/cuối, không bao giờ trả cả khóa
    models,
    model_options: cc.MODEL_OPTIONS.map((o) => ({ ...o, price: require('../services/aiUsage').PRICES[o.id] })),
    model_groups: Object.entries(cc.MODEL_GROUPS).map(([id, g]) => ({ id, label: g.label, hint: g.hint, default: g.default })),
  });
});

// Khóa API Claude do admin dán: kiểm tra với Anthropic rồi mới lưu; không bao giờ trả lại cả khóa
router.put('/ai-usage/key', async (req, res) => {
  try {
    res.json({ key: await require('../services/claudeClient').saveApiKey(req.body?.key) });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.status ? err.message : 'Lỗi lưu khóa' });
  }
});
router.delete('/ai-usage/key', (req, res) => {
  res.json({ key: require('../services/claudeClient').removeApiKey() });
});

// Model cho từng nhóm việc: { grade, check, review, rubric, light }
router.put('/ai-usage/models', (req, res) => {
  try {
    res.json({ models: require('../services/claudeClient').saveModels(req.body || {}) });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.status ? err.message : 'Lỗi lưu model' });
  }
});

// Chế độ lô (Batch API): rẻ 50%, kết quả chấm có sau vài phút–vài giờ thay vì ngay
router.put('/ai-usage/batch', (req, res) => {
  const on = !!req.body?.enabled;
  getDb().prepare("INSERT INTO site_settings (key,value) VALUES ('ai_batch_mode',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(on ? '1' : '0');
  res.json({ batch_mode: on });
});

router.put('/ai-usage/budget', (req, res) => {
  const v = parseFloat(req.body?.budget);
  if (!Number.isFinite(v) || v < 0 || v > 10000) return res.status(400).json({ message: 'Ngân sách không hợp lệ (0 – 10000 USD)' });
  getDb().prepare("INSERT INTO site_settings (key,value) VALUES ('ai_monthly_budget',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(v));
  res.json({ budget: v });
});

// ── "Chấm bài" dùng thử: hạn mức lượt + người đã dùng ────────────────
router.get('/trial-grading', (req, res) => {
  const db = getDb();
  const trial = require('../services/trialGrading');
  const rows = db.prepare(`SELECT u.id,u.full_name,u.email,u.role,u.vip_until,t.used,t.last_used_at
    FROM trial_usage t JOIN users u ON u.id=t.user_id ORDER BY t.last_used_at IS NULL, t.last_used_at DESC, u.id DESC`).all();
  res.json({
    quota_normal: trial.quotaNormal(db),
    quota_vip: trial.quotaVip(db),
    users: rows.map((u) => ({
      id: u.id, full_name: u.full_name, email: u.email, role: u.role, vip: trial.isVip(u),
      used: u.used, quota: trial.quotaOf(db, u), last_used_at: u.last_used_at,
    })),
  });
});

router.put('/trial-grading/settings', (req, res) => {
  const ok = (v) => Number.isInteger(v) && v >= 0 && v <= 10000;
  const qn = Number(req.body?.quota_normal); const qv = Number(req.body?.quota_vip);
  if (!ok(qn) || !ok(qv)) return res.status(400).json({ message: 'Hạn mức phải là số nguyên từ 0 đến 10000' });
  const up = getDb().prepare('INSERT INTO site_settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  up.run('trial_quota_normal', String(qn));
  up.run('trial_quota_vip', String(qv));
  res.json({ message: 'Đã lưu hạn mức dùng thử', quota_normal: qn, quota_vip: qv });
});

router.put('/trial-grading/users/:id', (req, res) => {
  const used = Number(req.body?.used);
  if (!Number.isInteger(used) || used < 0) return res.status(400).json({ message: 'Số lượt đã dùng không hợp lệ' });
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM users WHERE id=?').get(req.params.id)) return res.status(404).json({ message: 'Không tìm thấy tài khoản' });
  db.prepare('INSERT INTO trial_usage (user_id,used) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET used=excluded.used').run(req.params.id, used);
  res.json({ message: 'Đã cập nhật số lượt đã dùng' });
});

// ── Stats ──────────────────────────────────────────────────────────────
router.get('/stats', (req, res) => {
  const db = getDb();
  res.json({
    totalStudents: db.prepare("SELECT COUNT(*) c FROM users WHERE role='student' AND active=1").get().c,
    totalTeachers: db.prepare("SELECT COUNT(*) c FROM users WHERE role='teacher' AND active=1").get().c,
    totalParents: db.prepare("SELECT COUNT(*) c FROM users WHERE role='parent' AND active=1").get().c,
    totalCourses: db.prepare("SELECT COUNT(*) c FROM courses WHERE active=1").get().c,
    totalClasses: db.prepare("SELECT COUNT(*) c FROM classes WHERE active=1").get().c,
    totalHomework: db.prepare("SELECT COUNT(*) c FROM homework").get().c,
    totalSubmissions: db.prepare("SELECT COUNT(*) c FROM submissions").get().c,
  });
});

// ── Users ──────────────────────────────────────────────────────────────
router.get('/users', (req, res) => {
  const db = getDb();
  const { role } = req.query;
  let query = 'SELECT id,username,full_name,parent_phone,role,created_at,active,plain_password,email,(google_sub IS NOT NULL) google,vip_until,vip_word_quota FROM users';
  const params = [];
  if (role) { query += ' WHERE role=?'; params.push(role); }
  query += ' ORDER BY created_at DESC';
  const rows = db.prepare(query).all(...params);
  // Gắn danh sách lớp cho học sinh → admin có thể chia/lọc theo lớp để thao tác.
  const classStmt = db.prepare(`
    SELECT cl.id, cl.title, co.title course_title
    FROM class_students cs JOIN classes cl ON cs.class_id=cl.id
    LEFT JOIN courses co ON cl.course_id=co.id
    WHERE cs.student_id=? AND cl.active=1 ORDER BY cl.title
  `);
  // Phụ huynh: gắn tên các con đang theo dõi (tài khoản phụ huynh tự tạo cùng học sinh)
  const childStmt = db.prepare(`
    SELECT u.id, u.username, u.full_name FROM parent_students ps JOIN users u ON u.id=ps.student_id WHERE ps.parent_id=?
  `);
  rows.forEach(u => {
    if (u.role === 'admin') u.plain_password = null;
    if (u.role === 'student') u.classes = classStmt.all(u.id);
    if (u.role === 'parent') u.children = childStmt.all(u.id);
  });
  res.json(rows);
});

router.post('/users', (req, res) => {
  const { username, password, full_name, parent_phone, role } = req.body;
  if (!username || !password || !full_name || !role) {
    return res.status(400).json({ message: 'Thiếu thông tin bắt buộc' });
  }
  if (!['teacher', 'student'].includes(role)) {
    return res.status(400).json({ message: 'Role không hợp lệ' });
  }
  const db = getDb();
  if (db.prepare('SELECT id FROM users WHERE username=?').get(username)) {
    return res.status(400).json({ message: 'Tên đăng nhập đã tồn tại' });
  }
  const result = db.prepare(
    'INSERT INTO users (username,password,plain_password,full_name,parent_phone,role,created_by) VALUES (?,?,?,?,?,?,?)'
  ).run(username, bcrypt.hashSync(password, 10), password, full_name, parent_phone || null, role, req.user.id);
  if (role === 'student') ensureParentAccount(db, result.lastInsertRowid, { studentPassword: password, createdBy: req.user.id });
  res.status(201).json({ id: result.lastInsertRowid, username, full_name, role });
});

router.put('/users/:id', (req, res) => {
  const { full_name, parent_phone, password, active } = req.body;
  const db = getDb();
  const target = db.prepare('SELECT id, role FROM users WHERE id=?').get(req.params.id);
  if (!target) return res.status(404).json({ message: 'Không tìm thấy tài khoản' });
  const sets = []; const vals = [];
  if (full_name) { sets.push('full_name=?'); vals.push(full_name); }
  if (parent_phone !== undefined) { sets.push('parent_phone=?'); vals.push(parent_phone); }
  if (password) {
    sets.push('password=?'); vals.push(bcrypt.hashSync(password, 10));
    sets.push('plain_password=?'); vals.push(target.role === 'admin' ? null : password);
  }
  if (active !== undefined) { sets.push('active=?'); vals.push(active ? 1 : 0); }
  if (sets.length === 0) return res.status(400).json({ message: 'Không có gì để cập nhật' });
  vals.push(req.params.id);
  db.prepare(`UPDATE users SET ${sets.join(',')} WHERE id=?`).run(...vals);
  if (parent_phone !== undefined) syncParentPhone(db, req.params.id, parent_phone);
  res.json({ message: 'Cập nhật thành công' });
});

// Đổi vai trò Khách ↔ Giáo viên (router này chỉ admin vào được). Vai trò đọc từ DB ở mỗi yêu cầu nên có tác dụng ngay.
//  - Khách → Giáo viên: giữ nguyên đăng nhập, VIP, file đã mua và các đợt Chấm nhanh.
//  - Giáo viên → Khách: chỉ với tài khoản tự đăng ký (có email), chưa phụ trách lớp / khóa học nào.
router.put('/users/:id/role', (req, res) => {
  const role = req.body?.role;
  const db = getDb();
  const u = db.prepare('SELECT id, role, email, active FROM users WHERE id=?').get(req.params.id);
  if (!u) return res.status(404).json({ message: 'Không tìm thấy tài khoản' });
  if (!['guest', 'teacher'].includes(role) || !['guest', 'teacher'].includes(u.role) || !u.email) {
    return res.status(400).json({ message: 'Chỉ đổi được tài khoản khách tự đăng ký thành giáo viên (và ngược lại)' });
  }
  if (role === u.role) return res.json({ message: 'Vai trò không đổi', role });
  if (role === 'teacher' && !u.active) return res.status(400).json({ message: 'Tài khoản đang bị vô hiệu hóa, hãy kích hoạt trước' });
  if (role === 'guest' && (db.prepare('SELECT 1 FROM classes WHERE teacher_id=? LIMIT 1').get(u.id)
    || db.prepare('SELECT 1 FROM course_teachers WHERE teacher_id=? LIMIT 1').get(u.id))) {
    return res.status(409).json({ message: 'Giáo viên này đang phụ trách lớp hoặc khóa học, hãy chuyển cho người khác trước' });
  }
  db.prepare('UPDATE users SET role=? WHERE id=?').run(role, u.id);
  console.log(`[admin] #${req.user.id} đổi vai trò tài khoản #${u.id}: ${u.role} → ${role}`);
  res.json({ message: role === 'teacher' ? 'Đã cấp quyền giáo viên' : 'Đã chuyển về tài khoản khách', role });
});

router.put('/users/:id/vip', (req, res) => {
  const db = getDb();
  const u = db.prepare('SELECT id, vip_until, vip_word_quota FROM users WHERE id=?').get(req.params.id);
  if (!u) return res.status(404).json({ message: 'Không tìm thấy tài khoản' });
  const { vip_until, vip_word_quota } = req.body || {};
  let nextUntil = u.vip_until;
  if (vip_until !== undefined) {
    if (vip_until === null || vip_until === '') {
      nextUntil = null;
    } else if (typeof vip_until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(vip_until) && !Number.isNaN(Date.parse(`${vip_until}T16:59:59.000Z`))) {
      nextUntil = `${vip_until}T16:59:59.000Z`;
    } else {
      return res.status(400).json({ message: 'Ngày hết hạn VIP không hợp lệ (YYYY-MM-DD)' });
    }
  }
  let nextQuota = u.vip_word_quota || 0;
  if (vip_word_quota !== undefined) {
    const q = typeof vip_word_quota === 'boolean' || vip_word_quota === '' || vip_word_quota === null ? NaN : Number(vip_word_quota);
    if (!Number.isInteger(q) || q < 0) return res.status(400).json({ message: 'Lượt tải Word phải là số nguyên ≥ 0' });
    nextQuota = q;
  }
  db.prepare('UPDATE users SET vip_until=?, vip_word_quota=? WHERE id=?').run(nextUntil, nextQuota, u.id);
  res.json({ message: 'Đã cập nhật VIP', vip_until: nextUntil, vip_word_quota: nextQuota });
});

// Xóa thật (hard delete) — dọn sạch toàn bộ dữ liệu liên quan
function hardDeleteUser(db, userId) {
  // Bài nộp của học sinh này (+ xóa file)
  const subs = db.prepare('SELECT file_path,files,best_attempt,marked_files FROM submissions WHERE student_id=?').all(userId);
  subs.forEach(s => {
    // File bài làm + ảnh bài đã chấm + lần nộp điểm cao nhất đang cất
    new Set([s.file_path, ...filenamesOf(s), ...bestFilenames(s)].filter(Boolean)).forEach((name) => {
      const f = path.join(__dirname, '../../uploads/submissions', name);
      if (fs.existsSync(f)) { try { fs.unlinkSync(f); } catch { /* ignore */ } }
    });
  });
  db.prepare('DELETE FROM submissions WHERE student_id=?').run(userId);
  db.prepare('DELETE FROM homework_attempts WHERE student_id=?').run(userId);
  db.prepare('DELETE FROM class_students WHERE student_id=?').run(userId);

  // Nếu là giáo viên: xóa các lớp do họ phụ trách + dữ liệu con
  const taughtClasses = db.prepare('SELECT id FROM classes WHERE teacher_id=?').all(userId);
  for (const c of taughtClasses) {
    db.prepare('DELETE FROM submissions WHERE homework_id IN (SELECT id FROM homework WHERE class_id=?)').run(c.id);
    db.prepare('DELETE FROM homework_attempts WHERE homework_id IN (SELECT id FROM homework WHERE class_id=?)').run(c.id);
    db.prepare('DELETE FROM homework WHERE class_id=?').run(c.id);
    db.prepare('DELETE FROM lessons WHERE class_id=?').run(c.id);
    db.prepare('DELETE FROM class_students WHERE class_id=?').run(c.id);
  }
  db.prepare('DELETE FROM classes WHERE teacher_id=?').run(userId);
  db.prepare('DELETE FROM course_teachers WHERE teacher_id=?').run(userId);

  // Khóa học do họ tạo: giữ lại nhưng gỡ liên kết người tạo
  db.prepare('UPDATE courses SET created_by=NULL WHERE created_by=?').run(userId);
  // Gỡ liên kết người tạo ở các tài khoản khác
  db.prepare('UPDATE users SET created_by=NULL WHERE created_by=?').run(userId);

  db.prepare('DELETE FROM users WHERE id=?').run(userId);
  removeOrphanParents(db); // xóa học sinh → xóa luôn tài khoản phụ huynh không còn con nào
}

router.delete('/users/:id', (req, res) => {
  const db = getDb();
  if (parseInt(req.params.id) === req.user.id) {
    return res.status(400).json({ message: 'Không thể xóa chính mình' });
  }
  db.transaction(() => hardDeleteUser(db, parseInt(req.params.id)))();
  res.json({ message: 'Đã xóa vĩnh viễn' });
});

// Xóa nhiều tài khoản cùng lúc
router.post('/users/bulk-delete', (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ message: 'Chưa chọn tài khoản nào' });
  }
  const db = getDb();
  const targets = ids.map(Number).filter(id => id !== req.user.id);
  db.transaction(() => targets.forEach(id => hardDeleteUser(db, id)))();
  res.json({ message: `Đã xóa ${targets.length} tài khoản`, deleted: targets.length });
});

// ── Advertisements ─────────────────────────────────────────────────────
router.get('/ads', (req, res) => {
  const db = getDb();
  res.json(db.prepare('SELECT * FROM advertisements ORDER BY ad_order,created_at DESC').all());
});

router.post('/ads', uploadAd.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'Cần file ảnh' });
  const { title, link, order } = req.body;
  const placement = req.body.placement === 'login' ? 'login' : 'home';
  const db = getDb();
  const result = db.prepare(
    'INSERT INTO advertisements (image_path,title,link,ad_order,placement) VALUES (?,?,?,?,?)'
  ).run(req.file.filename, title || null, link || null, parseInt(order) || 0, placement);
  res.status(201).json({ id: result.lastInsertRowid, image_path: req.file.filename, title });
});

router.put('/ads/:id', (req, res) => {
  const { title, link, order, active } = req.body;
  const db = getDb();
  const sets = []; const vals = [];
  if (title !== undefined) { sets.push('title=?'); vals.push(title); }
  if (link !== undefined) { sets.push('link=?'); vals.push(link); }
  if (order !== undefined) { sets.push('ad_order=?'); vals.push(parseInt(order)); }
  if (active !== undefined) { sets.push('active=?'); vals.push(active ? 1 : 0); }
  if (sets.length > 0) { vals.push(req.params.id); db.prepare(`UPDATE advertisements SET ${sets.join(',')} WHERE id=?`).run(...vals); }
  res.json({ message: 'Đã cập nhật' });
});

router.delete('/ads/:id', (req, res) => {
  const db = getDb();
  const ad = db.prepare('SELECT * FROM advertisements WHERE id=?').get(req.params.id);
  if (ad) {
    const imgPath = path.join(__dirname, '../../uploads/ads', ad.image_path);
    if (fs.existsSync(imgPath)) fs.unlinkSync(imgPath);
    db.prepare('DELETE FROM advertisements WHERE id=?').run(req.params.id);
  }
  res.json({ message: 'Đã xóa' });
});

// ── Courses ────────────────────────────────────────────────────────────
router.get('/courses', (req, res) => {
  const db = getDb();
  res.json(db.prepare(`
    SELECT c.*, u.full_name creator_name,
    (SELECT COUNT(*) FROM classes cl WHERE cl.course_id=c.id AND cl.active=1) class_count,
    (SELECT MIN(cl.id) FROM classes cl WHERE cl.course_id=c.id AND cl.active=1 AND c.course_type='online') online_class_id,
    (SELECT COUNT(*) FROM lessons l JOIN classes cl ON cl.id=l.class_id WHERE cl.course_id=c.id AND cl.active=1) lesson_count,
    (SELECT COUNT(*) FROM classes cl WHERE cl.course_id=c.id AND cl.active=1 AND COALESCE(cl.open_enroll,1)=1
      AND (cl.capacity IS NULL OR (SELECT COUNT(*) FROM class_students cs WHERE cs.class_id=cl.id)<cl.capacity)) open_class_count
    FROM courses c LEFT JOIN users u ON c.created_by=u.id
    WHERE c.active=1 ORDER BY c.created_at DESC
  `).all());
});

// Xác thực teacher_id là giáo viên hợp lệ (nếu có truyền). Trả về id giáo viên hoặc null.
function resolveTeacherId(db, teacherId) {
  if (!teacherId) return null;
  const t = db.prepare("SELECT id FROM users WHERE id=? AND role='teacher'").get(teacherId);
  return t ? t.id : undefined; // undefined = không hợp lệ
}

const optCoursePrice = (v, fallback) => (v === undefined ? fallback : (v === '' || v === null ? null : pay.toPrice(v)));
function validateSalePrices(salePrice, discountPrice, vipPrice) {
  if (discountPrice !== null && (!salePrice || discountPrice >= salePrice)) return 'Giá khuyến mãi phải thấp hơn giá gốc';
  if (vipPrice !== null && (!salePrice || vipPrice >= salePrice)) return 'Giá VIP phải thấp hơn giá gốc';
  return null;
}

router.post('/courses', (req, res) => {
  const { title, description, teacher_id, price, open_registration, show_on_home, course_type, sale_enabled, sale_price, sale_discount_price, sale_vip_price } = req.body;
  if (!title) return res.status(400).json({ message: 'Cần tiêu đề khóa học' });
  const ctype = course_type === undefined ? 'offline' : course_type;
  if (!['offline', 'online'].includes(ctype)) return res.status(400).json({ message: 'Loại khóa học không hợp lệ' });
  const db = getDb();
  // created_by = giáo viên được chỉ định (để khóa hiện trong "Khóa học của tôi" của GV đó), hoặc admin nếu bỏ trống.
  const tid = resolveTeacherId(db, teacher_id);
  if (tid === undefined) return res.status(400).json({ message: 'Giáo viên không hợp lệ' });
  const sp = optCoursePrice(sale_price, null);
  const sdp = optCoursePrice(sale_discount_price, null);
  const svp = optCoursePrice(sale_vip_price, null);
  const priceErr = validateSalePrices(sp, sdp, svp);
  if (priceErr) return res.status(400).json({ message: priceErr });
  const result = db.prepare(
    'INSERT INTO courses (title,description,created_by,price,open_registration,show_on_home,course_type,sale_enabled,sale_price,sale_discount_price,sale_vip_price) VALUES (?,?,?,?,?,?,?,?,?,?,?)'
  ).run(
    title, description || null, tid || req.user.id, String(price || '').trim().slice(0, 80) || null,
    open_registration === false ? 0 : 1, show_on_home === false ? 0 : 1, ctype,
    sale_enabled ? 1 : 0, sp, sdp, svp,
  );
  if (ctype === 'online') toOnline(db, result.lastInsertRowid);
  res.status(201).json({ id: result.lastInsertRowid, title });
});

router.post('/courses/:id/thumbnail', uploadCourseThumbnail.single('thumbnail'), (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'Cần file ảnh' });
  const db = getDb();
  db.prepare('UPDATE courses SET thumbnail=? WHERE id=?').run(req.file.filename, req.params.id);
  res.json({ thumbnail: req.file.filename });
});

router.put('/courses/:id', (req, res) => {
  const { title, description, active, teacher_id, price, open_registration, show_on_home, course_type, sale_enabled, sale_price, sale_discount_price, sale_vip_price } = req.body;
  const db = getDb();
  const cur = db.prepare('SELECT * FROM courses WHERE id=?').get(req.params.id);
  if (!cur) return res.status(404).json({ message: 'Không tìm thấy khóa học' });
  if (course_type !== undefined && !['offline', 'online'].includes(course_type)) {
    return res.status(400).json({ message: 'Loại khóa học không hợp lệ' });
  }
  const nextSp = optCoursePrice(sale_price, cur.sale_price);
  const nextSdp = optCoursePrice(sale_discount_price, cur.sale_discount_price);
  const nextSvp = optCoursePrice(sale_vip_price, cur.sale_vip_price);
  if (sale_price !== undefined || sale_discount_price !== undefined || sale_vip_price !== undefined) {
    const priceErr = validateSalePrices(nextSp, nextSdp, nextSvp);
    if (priceErr) return res.status(400).json({ message: priceErr });
  }
  const sets = []; const vals = [];
  if (title) { sets.push('title=?'); vals.push(title); }
  if (description !== undefined) { sets.push('description=?'); vals.push(description); }
  if (price !== undefined) { sets.push('price=?'); vals.push(String(price || '').trim().slice(0, 80) || null); }
  if (open_registration !== undefined) { sets.push('open_registration=?'); vals.push(open_registration ? 1 : 0); }
  if (show_on_home !== undefined) { sets.push('show_on_home=?'); vals.push(show_on_home ? 1 : 0); }
  if (active !== undefined) { sets.push('active=?'); vals.push(active ? 1 : 0); }
  if (sale_enabled !== undefined) { sets.push('sale_enabled=?'); vals.push(sale_enabled ? 1 : 0); }
  if (sale_price !== undefined) { sets.push('sale_price=?'); vals.push(nextSp); }
  if (sale_discount_price !== undefined) { sets.push('sale_discount_price=?'); vals.push(nextSdp); }
  if (sale_vip_price !== undefined) { sets.push('sale_vip_price=?'); vals.push(nextSvp); }
  // Chỉ định lại giáo viên phụ trách khóa (created_by). Bỏ trống → admin quản lý.
  let newTeacherId;
  if (teacher_id !== undefined) {
    const tid = resolveTeacherId(db, teacher_id);
    if (tid === undefined) return res.status(400).json({ message: 'Giáo viên không hợp lệ' });
    newTeacherId = tid || req.user.id;
    sets.push('created_by=?'); vals.push(newTeacherId);
  }
  db.transaction(() => {
    if (sets.length > 0) {
      vals.push(req.params.id);
      db.prepare(`UPDATE courses SET ${sets.join(',')} WHERE id=?`).run(...vals);
      // Một khóa học chỉ do 1 giáo viên phụ trách → mọi lớp trong khóa luôn theo giáo viên của khóa.
      if (newTeacherId !== undefined) {
        db.prepare('UPDATE classes SET teacher_id=? WHERE course_id=?').run(newTeacherId, req.params.id);
      }
    }
    // Đổi loại khóa → chuyển luôn nội dung bên trong; khóa online giữ tên lớp ẩn theo tên khóa
    if (course_type !== undefined) setCourseType(db, cur.id, course_type);
    if (title && (course_type ?? cur.course_type) === 'online') toOnline(db, cur.id);
  })();
  res.json({ message: 'Đã cập nhật' });
});

router.delete('/courses/:id', (req, res) => {
  const db = getDb();
  db.transaction(() => hardDeleteCourse(db, parseInt(req.params.id)))();
  res.json({ message: 'Đã xóa vĩnh viễn' });
});

// Assign/remove teacher from course
router.get('/courses/:id/teachers', (req, res) => {
  const db = getDb();
  res.json(db.prepare(`
    SELECT u.id,u.full_name,u.username,ct.can_edit
    FROM course_teachers ct JOIN users u ON ct.teacher_id=u.id WHERE ct.course_id=?
  `).all(req.params.id));
});

router.post('/courses/:id/teachers', (req, res) => {
  const { teacher_id, can_edit } = req.body;
  const db = getDb();
  db.prepare('INSERT OR REPLACE INTO course_teachers (course_id,teacher_id,can_edit) VALUES (?,?,?)').run(req.params.id, teacher_id, can_edit ? 1 : 0);
  res.json({ message: 'Đã gán giáo viên' });
});

router.delete('/courses/:id/teachers/:teacherId', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM course_teachers WHERE course_id=? AND teacher_id=?').run(req.params.id, req.params.teacherId);
  res.json({ message: 'Đã xóa' });
});

// Course detail with classes
router.get('/courses/:id/detail', (req, res) => {
  const db = getDb();
  const course = db.prepare('SELECT co.*,u.full_name creator_name FROM courses co LEFT JOIN users u ON co.created_by=u.id WHERE co.id=?').get(req.params.id);
  if (!course) return res.status(404).json({ message: 'Không tìm thấy' });
  const classes = db.prepare(`
    SELECT cl.*,u.full_name teacher_name,
    (SELECT COUNT(*) FROM class_students cs WHERE cs.class_id=cl.id) student_count,
    (SELECT COUNT(*) FROM lessons l WHERE l.class_id=cl.id) lesson_count,
    (SELECT COUNT(*) FROM homework h WHERE h.class_id=cl.id) homework_count
    FROM classes cl LEFT JOIN users u ON cl.teacher_id=u.id
    WHERE cl.course_id=? AND cl.active=1 ORDER BY cl.created_at
  `).all(req.params.id);
  res.json({ ...course, classes });
});

// Admin: add class to course
router.post('/courses/:id/classes', (req, res) => {
  const { title, description } = req.body;
  if (!title) return res.status(400).json({ message: 'Cần tiêu đề lớp học' });
  const db = getDb();
  const course = db.prepare('SELECT * FROM courses WHERE id=? AND active=1').get(req.params.id);
  if (!course) return res.status(404).json({ message: 'Không tìm thấy khóa học' });
  if (course.course_type === 'online') return res.status(400).json({ message: 'Khóa học online không chia lớp' });
  // Lớp luôn do giáo viên phụ trách khóa học đảm nhận, kể cả khi admin là người tạo lớp.
  const tid = course.created_by || req.user.id;
  const result = db.prepare(
    'INSERT INTO classes (course_id,title,description,teacher_id) VALUES (?,?,?,?)'
  ).run(req.params.id, title, description || null, tid);
  res.status(201).json({ id: result.lastInsertRowid, title });
});

// Get all classes (admin view)
router.get('/classes', (req, res) => {
  const db = getDb();
  res.json(db.prepare(`
    SELECT cl.*,co.title course_title,u.full_name teacher_name,
    (SELECT COUNT(*) FROM class_students cs WHERE cs.class_id=cl.id) student_count
    FROM classes cl LEFT JOIN courses co ON cl.course_id=co.id LEFT JOIN users u ON cl.teacher_id=u.id
    WHERE cl.active=1 AND COALESCE(co.course_type,'offline')='offline' ORDER BY cl.created_at DESC
  `).all());
});

module.exports = router;
