// Quản trị phần tuyển sinh & đề thi của trang công khai: ca thi thử đầu vào, đơn đăng ký học, đề thi.
// Gắn tại /api/admin/site: chỉ admin, riêng đăng / sửa đề thi thì giáo viên cũng dùng được (chỉ với đề mình đăng).
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { getDb } = require('../db/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { uploadExam, EXAM_DOCS_DIR } = require('../middleware/upload');
const { getForm, saveForm } = require('../services/registrationForm');
const { examMeta, normalizeMenu } = require('../services/examMenu');
const pay = require('../services/payments');

// Mặc định chỉ admin; giáo viên chỉ vào được đúng các đường dẫn đề thi bên dưới
const teacherAllowed = (req) => /^\/exams(\/\d+)?$/.test(req.path) || (req.path === '/exam-meta' && req.method === 'GET');
router.use(authMiddleware, (req, res, next) => requireRole(...(teacherAllowed(req) ? ['admin', 'teacher'] : ['admin']))(req, res, next));
const ownerIdOf = (req) => (req.user.role === 'admin' ? null : req.user.id); // null = xem / sửa được mọi đề
const canEditExam = (req, exam) => req.user.role === 'admin' || exam.created_by === req.user.id;
const NOT_OWNER = 'Đề này do người khác đăng — chỉ quản trị viên sửa hoặc xóa được';

const EXAM_DIR = path.join(__dirname, '../../uploads/exams');
const rmExamFile = (name) => {
  if (!name) return;
  const f = path.join(EXAM_DIR, path.basename(name));
  if (fs.existsSync(f)) { try { fs.unlinkSync(f); } catch {} }
};
const rmExamDoc = (name) => {
  if (!name) return;
  const f = path.join(EXAM_DOCS_DIR, path.basename(name));
  if (fs.existsSync(f)) { try { fs.unlinkSync(f); } catch {} }
};
// Quyền tải từng bản: chuỗi các quyền admin tích (account,student,vip,buy); thiếu trong form → giữ giá trị cũ
const accessOf = (v, fallback) => (v === undefined ? fallback : pay.accessString(v));
const docxAccessOf = (v, fallback) => accessOf(v, fallback).split(',').filter((f) => f !== 'guest').join(','); // Word luôn cần đăng nhập
const priceOf = (v, fallback) => (v === undefined ? fallback : pay.toPrice(v));
const isIsoDate = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const optInt = (v) => (v === '' || v == null ? null : Math.max(0, parseInt(v, 10) || 0));

// ── Ca thi thử đầu vào ────────────────────────────────────────────────
router.get('/slots', (req, res) => {
  res.json(getDb().prepare(`
    SELECT s.*, (SELECT COUNT(*) FROM course_registrations r WHERE r.slot_id=s.id AND r.status<>'cancelled') taken
    FROM placement_slots s ORDER BY s.start_at DESC
  `).all());
});

router.post('/slots', (req, res) => {
  const { start_at, location, capacity, note } = req.body || {};
  if (!isIsoDate(start_at)) return res.status(400).json({ message: 'Cần chọn ngày giờ thi' });
  const r = getDb().prepare('INSERT INTO placement_slots (start_at,location,capacity,note) VALUES (?,?,?,?)')
    .run(new Date(start_at).toISOString(), location || null, optInt(capacity), note || null);
  res.status(201).json({ id: r.lastInsertRowid });
});

router.put('/slots/:id', (req, res) => {
  const { start_at, location, capacity, note, active } = req.body || {};
  if (start_at !== undefined && !isIsoDate(start_at)) return res.status(400).json({ message: 'Ngày giờ thi không hợp lệ' });
  const db = getDb();
  const cur = db.prepare('SELECT * FROM placement_slots WHERE id=?').get(req.params.id);
  if (!cur) return res.status(404).json({ message: 'Không tìm thấy ca thi' });
  db.prepare('UPDATE placement_slots SET start_at=?, location=?, capacity=?, note=?, active=? WHERE id=?').run(
    start_at !== undefined ? new Date(start_at).toISOString() : cur.start_at,
    location !== undefined ? (location || null) : cur.location,
    capacity !== undefined ? optInt(capacity) : cur.capacity,
    note !== undefined ? (note || null) : cur.note,
    active !== undefined ? (active ? 1 : 0) : cur.active,
    cur.id,
  );
  // Đơn đã đăng ký ca này vẫn hiện đúng giờ mới
  if (start_at !== undefined) db.prepare('UPDATE course_registrations SET slot_start_at=? WHERE slot_id=?').run(new Date(start_at).toISOString(), cur.id);
  res.json({ message: 'Đã cập nhật' });
});

router.delete('/slots/:id', (req, res) => {
  // Đơn đã chọn ca này giữ lại giờ thi (slot_start_at), chỉ bỏ liên kết
  getDb().prepare('DELETE FROM placement_slots WHERE id=?').run(req.params.id);
  res.json({ message: 'Đã xóa ca thi' });
});

// ── Biểu mẫu đăng ký (các ô khách phải điền) ──────────────────────────
router.get('/registration-form', (req, res) => {
  res.json(getForm(getDb()));
});

// body: { intro, fields }
router.put('/registration-form', (req, res) => {
  res.json(saveForm(getDb(), req.body));
});

// ── Đơn đăng ký học ───────────────────────────────────────────────────
const STATUSES = ['new', 'contacted', 'enrolled', 'cancelled'];

router.get('/registrations', (req, res) => {
  const where = []; const vals = [];
  if (STATUSES.includes(req.query.status)) { where.push('status=?'); vals.push(req.query.status); }
  res.json(getDb().prepare(`
    SELECT * FROM course_registrations ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY (status='new') DESC, created_at DESC LIMIT 500
  `).all(...vals));
});

// Số đơn mới (chưa xử lý) — hiện thông báo ở trang Tổng quan của admin
router.get('/registrations/new-count', (req, res) => {
  res.json({ count: getDb().prepare("SELECT COUNT(*) n FROM course_registrations WHERE status='new'").get().n });
});

router.put('/registrations/:id', (req, res) => {
  const { status, admin_note } = req.body || {};
  if (status !== undefined && !STATUSES.includes(status)) return res.status(400).json({ message: 'Trạng thái không hợp lệ' });
  const sets = []; const vals = [];
  if (status !== undefined) { sets.push('status=?'); vals.push(status); }
  if (admin_note !== undefined) { sets.push('admin_note=?'); vals.push(String(admin_note).slice(0, 1000) || null); }
  if (!sets.length) return res.json({ message: 'Không có gì thay đổi' });
  getDb().prepare(`UPDATE course_registrations SET ${sets.join(',')} WHERE id=?`).run(...vals, req.params.id);
  res.json({ message: 'Đã cập nhật' });
});

router.delete('/registrations/:id', (req, res) => {
  getDb().prepare('DELETE FROM course_registrations WHERE id=?').run(req.params.id);
  res.json({ message: 'Đã xóa đơn' });
});

// ── Đề thi (Đề và chuyên môn) ─────────────────────────────────────────
// Lớp, loại đề, thanh menu + số đề (kể cả đề đang ẩn) cho trang quản lý
router.get('/exam-meta', (req, res) => {
  res.json(examMeta(getDb(), { includeHidden: true, ownerId: ownerIdOf(req) }));
});

// Lưu danh sách lớp / loại đề / thanh menu. body: { grades: [...], categories: [...], menu: [{label, grades}] }
router.put('/exam-meta', (req, res) => {
  const db = getDb();
  const clean = (arr, max) => [...new Set((Array.isArray(arr) ? arr : []).map((s) => String(s).replace(/,/g, ' ').trim().slice(0, max)).filter(Boolean))];
  const grades = clean(req.body?.grades, 30);
  const categories = clean(req.body?.categories, 60);
  if (!grades.length) return res.status(400).json({ message: 'Cần ít nhất 1 lớp' });
  const menu = normalizeMenu(req.body?.menu, grades);
  const save = db.prepare("INSERT INTO site_settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  db.transaction(() => {
    save.run('exam_grades', grades.join(','));
    save.run('exam_categories', categories.join(','));
    save.run('exam_menu', JSON.stringify(menu));
  })();
  res.json(examMeta(db, { includeHidden: true }));
});

router.get('/exams', (req, res) => {
  const owner = ownerIdOf(req);
  res.json(getDb().prepare(`SELECT e.*, u.full_name created_by_name FROM exam_papers e LEFT JOIN users u ON u.id=e.created_by
    ${owner ? 'WHERE e.created_by=?' : ''} ORDER BY COALESCE(e.published_at, e.created_at) DESC, e.id DESC`).all(...(owner ? [owner] : [])));
});

const examFields = (b) => ({
  title: String(b.title || '').trim().slice(0, 200),
  grade: String(b.grade || '').trim().slice(0, 30) || null,
  description: String(b.description || '').trim().slice(0, 20000) || null,
  published_at: /^\d{4}-\d{2}-\d{2}$/.test(b.published_at || '') ? b.published_at : null,
  category: String(b.category || '').trim().slice(0, 60) || null,
});
const uploaded = (req, field) => req.files?.[field]?.[0]?.filename || null;

router.post('/exams', uploadExam, (req, res) => {
  const f = examFields(req.body || {});
  const cleanup = () => { rmExamFile(uploaded(req, 'thumbnail')); rmExamFile(uploaded(req, 'pdf')); rmExamDoc(uploaded(req, 'docx')); };
  if (!f.title) {
    cleanup();
    return res.status(400).json({ message: 'Cần tên đề' });
  }
  const pdfPrice = priceOf(req.body.pdf_price, null);
  const docxPrice = priceOf(req.body.docx_price, null);
  const pdfVipPrice = priceOf(req.body.pdf_vip_price, null);
  const docxVipPrice = priceOf(req.body.docx_vip_price, null);
  if ((pdfVipPrice !== null && (!pdfPrice || pdfVipPrice >= pdfPrice)) || (docxVipPrice !== null && (!docxPrice || docxVipPrice >= docxPrice))) {
    cleanup();
    return res.status(400).json({ message: 'Giá VIP phải thấp hơn giá bán lẻ' });
  }
  const r = getDb().prepare(`INSERT INTO exam_papers (title,grade,category,description,published_at,thumbnail,pdf_file,docx_file,pdf_access,docx_access,pdf_price,docx_price,pdf_vip_price,docx_vip_price,active,created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(f.title, f.grade, f.category, f.description, f.published_at || new Date().toISOString().slice(0, 10),
      uploaded(req, 'thumbnail'), uploaded(req, 'pdf'), uploaded(req, 'docx'),
      accessOf(req.body.pdf_access, 'guest,account'), docxAccessOf(req.body.docx_access, 'account'),
      pdfPrice, docxPrice, pdfVipPrice, docxVipPrice, req.body.active === '0' ? 0 : 1, req.user.id);
  res.status(201).json({ id: r.lastInsertRowid });
});

router.put('/exams/:id', uploadExam, (req, res) => {
  const db = getDb();
  const cur = db.prepare('SELECT * FROM exam_papers WHERE id=?').get(req.params.id);
  const thumb = uploaded(req, 'thumbnail'); const pdf = uploaded(req, 'pdf'); const docx = uploaded(req, 'docx');
  const cleanupNew = () => { rmExamFile(thumb); rmExamFile(pdf); rmExamDoc(docx); };
  if (!cur) { cleanupNew(); return res.status(404).json({ message: 'Không tìm thấy đề' }); }
  if (!canEditExam(req, cur)) { cleanupNew(); return res.status(403).json({ message: NOT_OWNER }); }
  const f = examFields({ ...cur, ...req.body });
  if (!f.title) { cleanupNew(); return res.status(400).json({ message: 'Cần tên đề' }); }
  const nextPdfPrice = priceOf(req.body.pdf_price, cur.pdf_price);
  const nextDocxPrice = priceOf(req.body.docx_price, cur.docx_price);
  const nextPdfVipPrice = priceOf(req.body.pdf_vip_price, cur.pdf_vip_price);
  const nextDocxVipPrice = priceOf(req.body.docx_vip_price, cur.docx_vip_price);
  if ((nextPdfVipPrice !== null && (!nextPdfPrice || nextPdfVipPrice >= nextPdfPrice)) || (nextDocxVipPrice !== null && (!nextDocxPrice || nextDocxVipPrice >= nextDocxPrice))) {
    cleanupNew();
    return res.status(400).json({ message: 'Giá VIP phải thấp hơn giá bán lẻ' });
  }
  // Thay file mới thì xóa file cũ; remove_pdf=1 / remove_docx=1 / remove_thumbnail=1 → bỏ file đang có
  const nextThumb = thumb || (req.body.remove_thumbnail === '1' ? null : cur.thumbnail);
  const nextPdf = pdf || (req.body.remove_pdf === '1' ? null : cur.pdf_file);
  const nextDocx = docx || (req.body.remove_docx === '1' ? null : cur.docx_file);
  if (nextThumb !== cur.thumbnail) rmExamFile(cur.thumbnail);
  if (nextPdf !== cur.pdf_file) rmExamFile(cur.pdf_file);
  if (nextDocx !== cur.docx_file) rmExamDoc(cur.docx_file);
  db.prepare(`UPDATE exam_papers SET title=?, grade=?, category=?, description=?, published_at=?, thumbnail=?, pdf_file=?, docx_file=?,
    pdf_access=?, docx_access=?, pdf_price=?, docx_price=?, pdf_vip_price=?, docx_vip_price=?, active=? WHERE id=?`).run(
    f.title, f.grade, f.category, f.description, f.published_at || cur.published_at, nextThumb, nextPdf, nextDocx,
    accessOf(req.body.pdf_access, cur.pdf_access ?? 'account'), docxAccessOf(req.body.docx_access, cur.docx_access ?? 'account'),
    nextPdfPrice, nextDocxPrice, nextPdfVipPrice, nextDocxVipPrice,
    req.body.active === undefined ? cur.active : (req.body.active === '0' || req.body.active === false ? 0 : 1), cur.id,
  );
  res.json({ message: 'Đã cập nhật' });
});

router.delete('/exams/:id', (req, res) => {
  const db = getDb();
  const cur = db.prepare('SELECT thumbnail,pdf_file,docx_file,created_by FROM exam_papers WHERE id=?').get(req.params.id);
  if (cur && !canEditExam(req, cur)) return res.status(403).json({ message: NOT_OWNER });
  if (cur) { rmExamFile(cur.thumbnail); rmExamFile(cur.pdf_file); rmExamDoc(cur.docx_file); db.prepare('DELETE FROM exam_papers WHERE id=?').run(req.params.id); }
  res.json({ message: 'Đã xóa đề' });
});

// ── Thanh toán QR: tài khoản nhận tiền, gói VIP, khóa webhook, danh sách đơn ─────────────
router.get('/payments', (req, res) => {
  const db = getDb();
  const orders = db.prepare(`SELECT o.*, u.full_name, u.username, u.email FROM payment_orders o LEFT JOIN users u ON u.id=o.user_id
    ORDER BY o.id DESC LIMIT 300`).all();
  const cfg = pay.paymentConfig(db);
  const stats = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(paid_amount),0) total FROM payment_orders WHERE status='paid' AND paid_at >= date('now','start of month')`).get();
  const webhook_log = db.prepare('SELECT id, created_at, authorized, summary, result FROM payment_webhook_log ORDER BY id DESC LIMIT 20').all();
  res.json({ config: { ...cfg, ready: pay.paymentsReady(cfg) }, orders, month: stats, webhook_log });
});

router.put('/payments/config', (req, res) => {
  const cfg = pay.saveConfig(getDb(), req.body || {});
  res.json({ config: { ...cfg, ready: pay.paymentsReady(cfg) } });
});

// Tạo khóa mới cho webhook (khóa cũ hết hiệu lực ngay) — dán khóa này vào dịch vụ đọc giao dịch ngân hàng
router.post('/payments/webhook-key', (req, res) => {
  res.json({ webhook_key: pay.rotateWebhookKey(getDb()) });
});

// Admin xác nhận tay (đã thấy tiền về trong sao kê nhưng webhook chưa báo / ghi sai nội dung)
router.post('/payments/orders/:id/confirm', (req, res) => {
  const db = getDb();
  const o = db.prepare('SELECT * FROM payment_orders WHERE id=?').get(req.params.id);
  if (!o) return res.status(404).json({ message: 'Không tìm thấy đơn' });
  if (o.status === 'paid') return res.status(400).json({ message: 'Đơn đã được thanh toán' });
  pay.markPaid(db, o.id, { amount: o.amount, via: 'admin', txn: null });
  res.json({ message: 'Đã xác nhận thanh toán' });
});

router.post('/payments/orders/:id/cancel', (req, res) => {
  const r = getDb().prepare("UPDATE payment_orders SET status='cancelled' WHERE id=? AND status='pending'").run(req.params.id);
  res.json({ cancelled: r.changes > 0 });
});

module.exports = router;
