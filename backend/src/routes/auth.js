const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getDb } = require('../db/database');
const {
  getJwtSecret, setSessionCookie, clearSessionCookie, userFromRequest, signFileTicket,
  loginBlockedFor, recordLoginFailure, clearLoginFailures,
} = require('../services/security');
const { findParentForLogin } = require('../services/parentAccounts');
const { verifyGoogleCredential } = require('../services/googleAuth');
const pay = require('../services/payments');
const { MAX_COMMAND, savedCommand, saveCommand } = require('../services/aiCommand');

// Hash giả để so sánh khi tên đăng nhập không tồn tại → thời gian phản hồi như nhau, không dò được tên có thật
const DUMMY_HASH = bcrypt.hashSync('khong-phai-mat-khau-that', 10);
const BAD_LOGIN = 'Tên đăng nhập hoặc mật khẩu không đúng';

// Mục đăng nhập trên giao diện (portal) → các vai trò được phép. Admin đăng nhập ở mục Giáo viên.
const PORTAL_ROLES = { teacher: ['teacher', 'admin'], student: ['student'], parent: ['parent'], guest: ['guest'] };
const PORTAL_OF_ROLE = { admin: 'Giáo viên', teacher: 'Giáo viên', student: 'Học sinh', parent: 'Phụ huynh', guest: 'Khách' };

// users.tour_seen = "vai trò|trang|trang…". Đổi vai trò thì coi như chưa xem gì
const toursSeen = (u) => {
  const [role, ...ids] = String(u.tour_seen || '').split('|');
  return role === u.role ? ids : [];
};

const publicUser = (u) => ({
  id: u.id, username: u.username, role: u.role, full_name: u.full_name, parent_phone: u.parent_phone,
  email: u.email || null, avatar_url: u.avatar_url || null,
  google: !!u.google_sub, google_email: u.google_sub ? (u.google_email || null) : null,
  tours_seen: toursSeen(u), // các trang đã tự hiện hướng dẫn cho tài khoản này
});

// Cấp token đăng nhập (+ cookie phiên để tải file) và trả về cho trình duyệt
function issueLogin(req, res, user) {
  const token = jwt.sign(
    { id: user.id, username: user.username, role: user.role, full_name: user.full_name },
    getJwtSecret(),
    { expiresIn: '7d' }
  );
  setSessionCookie(req, res, token); // để trình duyệt tải được file /uploads có kiểm tra quyền
  res.json({ token, user: publicUser(user) });
}

// Chặn tạo tài khoản dồn dập: tối đa 5 tài khoản / giờ / 1 địa chỉ IP
const signupHits = new Map();
function tooManySignups(ip) {
  const now = Date.now();
  const hit = signupHits.get(ip);
  if (!hit || now > hit.resetAt) { signupHits.set(ip, { count: 1, resetAt: now + 60 * 60 * 1000 }); return false; }
  hit.count += 1;
  if (signupHits.size > 5000) for (const [k, v] of signupHits) if (now > v.resetAt) signupHits.delete(k);
  return hit.count > 5;
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Email đã dùng cho tài khoản nào chưa (làm tên đăng nhập hoặc ở cột email)
const findByEmail = (db, email) => db.prepare('SELECT * FROM users WHERE lower(username)=? OR lower(email)=? ORDER BY id LIMIT 1').get(email, email);

router.post('/login', (req, res) => {
  const { username, password, portal } = req.body || {};
  if (!username || !password || typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ message: 'Vui lòng nhập tên đăng nhập và mật khẩu' });
  }

  // Sai quá nhiều lần thì khóa tạm, tránh bị dò mật khẩu hàng loạt
  const wait = loginBlockedFor(req, username);
  if (wait > 0) {
    return res.status(429).json({ message: `Sai quá nhiều lần. Vui lòng thử lại sau ${Math.ceil(wait / 60)} phút.` });
  }

  const db = getDb();

  // Một ô đăng nhập chung (không chọn mục): server tự nhận ra tài khoản.
  // - Tên đăng nhập của giáo viên/admin/học sinh/phụ huynh, hoặc email của khách (kể cả khách đã được cấp quyền
  //   giáo viên) → đúng tài khoản đó.
  // - Phụ huynh gõ tên đăng nhập CỦA CON + mật khẩu phụ huynh → tài khoản phụ huynh của con.
  // - Tên của con + mật khẩu đúng cho CẢ học sinh lẫn phụ huynh (hai mật khẩu trùng nhau) → hỏi lại "Học sinh
  //   hay Phụ huynh?" (field 'choose'); giao diện gửi lại kèm portal đã chọn.
  if (!PORTAL_ROLES[portal]) {
    const lc = username.trim().toLowerCase();
    const direct = db.prepare('SELECT * FROM users WHERE username=? AND active=1').get(username)
      || (lc.includes('@') ? db.prepare("SELECT * FROM users WHERE active=1 AND ((role='guest' AND lower(email)=?) OR (role IN ('guest','teacher') AND lower(username)=?)) ORDER BY id LIMIT 1").get(lc, lc) : null);
    const parent = direct?.role === 'student' ? findParentForLogin(db, direct.username) : null;
    const okDirect = direct ? bcrypt.compareSync(password, direct.password) : (bcrypt.compareSync(password, DUMMY_HASH), false);
    const okParent = parent ? bcrypt.compareSync(password, parent.password) : false;
    if (!okDirect && !okParent) {
      recordLoginFailure(req, username);
      return res.status(401).json({ field: 'password', message: BAD_LOGIN });
    }
    clearLoginFailures(req, username);
    if (okDirect && okParent) {
      return res.status(409).json({ field: 'choose', choices: ['student', 'parent'], message: 'Bạn đăng nhập với tư cách học sinh hay phụ huynh?' });
    }
    return issueLogin(req, res, okDirect ? direct : parent);
  }

  // Có chọn mục (portal): giữ cách cũ — dùng khi trả lời câu hỏi "Học sinh hay Phụ huynh?" và cho bản app cũ.
  // Mục Phụ huynh: gõ tên đăng nhập CỦA CON (hoặc tên tài khoản phụ huynh) → tài khoản phụ huynh của con
  const trimmed = username.trim();
  const user = portal === 'parent'
    ? findParentForLogin(db, trimmed)
    : db.prepare("SELECT * FROM users WHERE (username=? OR lower(username)=lower(?) OR lower(email)=lower(?)) AND active=1 ORDER BY (username=?) DESC LIMIT 1")
      .get(trimmed, trimmed, trimmed, trimmed);

  if (!user) {
    bcrypt.compareSync(password, DUMMY_HASH);
    recordLoginFailure(req, username);
    return res.status(401).json({ field: 'password', message: BAD_LOGIN });
  }
  if (!bcrypt.compareSync(password, user.password)) {
    recordLoginFailure(req, username);
    return res.status(401).json({ field: 'password', message: BAD_LOGIN });
  }
  clearLoginFailures(req, username);
  // Đúng mật khẩu nhưng chọn nhầm mục (vd tài khoản học sinh mà bấm mục Giáo viên) → chỉ đúng mục cần chọn
  if (PORTAL_ROLES[portal] && !PORTAL_ROLES[portal].includes(user.role)) {
    const msg = portal === 'guest' && user.role === 'student'
      ? 'Tài khoản đã là học sinh — chọn mục Học sinh'
      : `Đây là tài khoản ${PORTAL_OF_ROLE[user.role]} — hãy chọn mục "${PORTAL_OF_ROLE[user.role]}" để đăng nhập.`;
    return res.status(403).json({ field: 'portal', message: msg });
  }

  issueLogin(req, res, user);
});

// Khách tự tạo tài khoản: họ tên + email (dùng làm tên đăng nhập) + mật khẩu
router.post('/register', (req, res) => {
  const b = req.body || {};
  const full_name = String(b.full_name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const email = String(b.email ?? '').trim().toLowerCase().slice(0, 120);
  const password = typeof b.password === 'string' ? b.password : '';
  if (!full_name) return res.status(400).json({ field: 'full_name', message: 'Vui lòng nhập họ tên' });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ field: 'email', message: 'Email không hợp lệ' });
  if (password.length < 6) return res.status(400).json({ field: 'password', message: 'Mật khẩu phải có ít nhất 6 ký tự' });
  const db = getDb();
  if (findByEmail(db, email)) return res.status(409).json({ field: 'email', message: 'Email này đã có tài khoản — hãy đăng nhập (hoặc dùng nút Đăng nhập bằng Google)' });
  if (tooManySignups(req.ip)) return res.status(429).json({ message: 'Bạn tạo quá nhiều tài khoản, vui lòng thử lại sau' });
  const r = db.prepare("INSERT INTO users (username,password,plain_password,full_name,email,role) VALUES (?,?,?,?,?,'guest')")
    .run(email, bcrypt.hashSync(password, 10), password, full_name, email);
  issueLogin(req, res, db.prepare('SELECT * FROM users WHERE id=?').get(r.lastInsertRowid));
});

// Đăng nhập / đăng ký bằng Google. Lần đầu: tạo tài khoản khách theo email Google. Đã có tài khoản khách cùng
// email (tự đăng ký trước đó) → gắn Google vào đúng tài khoản đó. Email trùng tài khoản giáo viên/học sinh/phụ
// huynh thì KHÔNG tự gắn (email của các tài khoản này do admin gõ, chưa chắc là của chủ email) → báo dùng tên đăng nhập.
router.post('/google', async (req, res) => {
  let g;
  try { g = await verifyGoogleCredential(req.body?.credential); }
  catch { return res.status(401).json({ message: 'Đăng nhập Google không thành công, vui lòng thử lại' }); }
  const db = getDb();
  let user = db.prepare('SELECT * FROM users WHERE google_sub=?').get(g.sub);
  // Bấm Google ở mục Giáo viên / Học sinh / Phụ huynh: chỉ đăng nhập vào tài khoản ĐÃ liên kết, không tạo tài khoản khách mới
  const portal = req.body?.portal;
  if (!user && PORTAL_ROLES[portal] && portal !== 'guest') {
    return res.status(404).json({ message: `Tài khoản Google ${g.email} chưa liên kết với tài khoản ${PORTAL_OF_ROLE[PORTAL_ROLES[portal][0]]} nào. Hãy đăng nhập bằng tên đăng nhập và mật khẩu, rồi vào menu tài khoản → "Liên kết Google".` });
  }
  if (!user) {
    const same = findByEmail(db, g.email);
    if (same && same.role !== 'guest') {
      return res.status(409).json({ message: `Email này thuộc tài khoản ${PORTAL_OF_ROLE[same.role]} — hãy đăng nhập bằng tên đăng nhập và mật khẩu, rồi vào menu tài khoản → "Liên kết Google" để lần sau bấm Google là vào.` });
    }
    if (same) {
      db.prepare('UPDATE users SET google_sub=?, google_email=?, avatar_url=COALESCE(avatar_url, ?), email=COALESCE(email, ?) WHERE id=?').run(g.sub, g.email, g.picture, g.email, same.id);
      user = db.prepare('SELECT * FROM users WHERE id=?').get(same.id);
    } else {
      if (tooManySignups(req.ip)) return res.status(429).json({ message: 'Bạn tạo quá nhiều tài khoản, vui lòng thử lại sau' });
      // Mật khẩu ngẫu nhiên không ai biết: tài khoản này chỉ đăng nhập bằng Google
      const r = db.prepare("INSERT INTO users (username,password,full_name,email,role,google_sub,google_email,avatar_url) VALUES (?,?,?,?,'guest',?,?,?)")
        .run(g.email, bcrypt.hashSync(require('crypto').randomBytes(24).toString('hex'), 10), g.name.slice(0, 80), g.email, g.sub, g.email, g.picture);
      user = db.prepare('SELECT * FROM users WHERE id=?').get(r.lastInsertRowid);
    }
  }
  if (!user.active) return res.status(403).json({ message: 'Tài khoản đã bị khóa' });
  issueLogin(req, res, user);
});

// ── Liên kết Google cho tài khoản ĐANG đăng nhập (mọi vai trò) ──────────────────────────────────────
// Người dùng đã chứng minh là chủ tài khoản (đang đăng nhập) + chứng minh là chủ Gmail (thẻ Google hợp lệ)
// → gắn mã Google (sub) vào tài khoản. Từ đó đăng nhập được bằng nút Google lẫn mật khẩu cũ.
// CHỈ tin token ở header Authorization, không tin cookie phiên: trang lạ không gắn được header nên không thể
// lừa trình duyệt nạn nhân gửi yêu cầu "gắn Google của kẻ gian vào tài khoản này" (chiếm tài khoản kiểu CSRF).
function currentUser(req) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return null;
  try {
    const me = jwt.verify(token, getJwtSecret());
    return getDb().prepare('SELECT * FROM users WHERE id=? AND active=1').get(me.id);
  } catch { return null; }
}

router.get('/google-link', (req, res) => {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ message: 'Unauthorized' });
  res.json({ linked: !!u.google_sub, google_email: u.google_sub ? (u.google_email || null) : null, user: publicUser(u) });
});

router.post('/google-link', async (req, res) => {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ message: 'Unauthorized' });
  let g;
  try { g = await verifyGoogleCredential(req.body?.credential); }
  catch { return res.status(401).json({ message: 'Xác nhận Google không thành công, vui lòng thử lại' }); }
  const db = getDb();
  const owner = db.prepare('SELECT id FROM users WHERE google_sub=?').get(g.sub);
  if (owner && owner.id !== u.id) {
    return res.status(409).json({ message: `Tài khoản Google ${g.email} đã liên kết với một tài khoản khác. Hãy chọn tài khoản Google khác, hoặc hủy liên kết ở tài khoản kia trước.` });
  }
  db.prepare('UPDATE users SET google_sub=?, google_email=?, avatar_url=COALESCE(avatar_url, ?) WHERE id=?').run(g.sub, g.email, g.picture, u.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(u.id);
  res.json({ linked: true, google_email: g.email, user: publicUser(fresh) });
});

// Hủy liên kết: phải nhập mật khẩu — vừa xác nhận chủ tài khoản, vừa chắc sau khi hủy vẫn còn cách đăng nhập
// (tài khoản khách tạo bằng Google không có mật khẩu → không hủy được, tránh tự khóa mình ở ngoài).
router.post('/google-unlink', (req, res) => {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ message: 'Unauthorized' });
  if (!u.google_sub) return res.json({ linked: false, google_email: null, user: publicUser(u) });
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const wait = loginBlockedFor(req, u.username);
  if (wait > 0) return res.status(429).json({ message: `Sai quá nhiều lần. Vui lòng thử lại sau ${Math.ceil(wait / 60)} phút.` });
  if (!password || !bcrypt.compareSync(password, u.password)) {
    recordLoginFailure(req, u.username);
    return res.status(400).json({ field: 'password', message: u.role === 'guest'
      ? 'Mật khẩu không đúng. (Tài khoản tạo bằng nút Google thì chưa có mật khẩu nên không hủy liên kết được.)'
      : 'Mật khẩu không đúng' });
  }
  clearLoginFailures(req, u.username);
  const db = getDb();
  db.prepare('UPDATE users SET google_sub=NULL, google_email=NULL WHERE id=?').run(u.id);
  res.json({ linked: false, google_email: null, user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(u.id)) });
});

// Khách TỰ XÓA tài khoản (Google Play bắt buộc với app cho tự tạo tài khoản). Xóa hẳn tài khoản + dữ liệu gắn với nó
// (mục quan tâm khóa học). Tài khoản giáo viên/học sinh/phụ huynh do trung tâm cấp, gắn với lớp, điểm, bài nộp
// → không tự xóa ở đây, phải liên hệ trung tâm (chính sách bảo mật mục 9).
// Chỉ tin token ở header (như liên kết Google) để trang lạ không lừa trình duyệt xóa hộ.
router.post('/delete-account', (req, res) => {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ message: 'Unauthorized' });
  if (u.role !== 'guest') {
    return res.status(403).json({ message: 'Tài khoản do trung tâm cấp — vui lòng liên hệ trung tâm để xóa tài khoản và dữ liệu.' });
  }
  if (req.body?.confirm !== true) return res.status(400).json({ message: 'Thiếu xác nhận xóa tài khoản' });
  const db = getDb();
  db.transaction(() => {
    db.prepare('DELETE FROM user_interest WHERE user_id=?').run(u.id);
    db.prepare("DELETE FROM users WHERE id=? AND role='guest'").run(u.id);
  })();
  clearSessionCookie(res);
  console.log(`[auth] Khách #${u.id} đã tự xóa tài khoản`);
  res.json({ message: 'Đã xóa tài khoản' });
});

// Cấp lại cookie phiên cho người đang đăng nhập sẵn (token còn trong trình duyệt từ trước khi có tính
// năng này), để họ không phải đăng nhập lại mới xem được file.
router.post('/session', (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token || !userFromRequest(req)) return res.status(401).json({ message: 'Unauthorized' });
  setSessionCookie(req, res, token);
  res.json({ message: 'OK' });
});

// App Android: cấp vé xem file /uploads (thay cho cookie phiên, vì app khác tên miền máy chủ).
router.post('/file-ticket', (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  const user = token && userFromRequest(req);
  if (!user) return res.status(401).json({ message: 'Unauthorized' });
  res.json({ ticket: signFileTicket(user) });
});

router.post('/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ message: 'Đã đăng xuất' });
});

router.get('/me', (req, res) => {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ message: 'Unauthorized' });
  res.json(publicUser(u));
});

// Xem xong / bỏ qua hướng dẫn của một trang → nhớ theo tài khoản để không tự hiện lại (kể cả trên máy khác)
router.post('/tour-done', (req, res) => {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ message: 'Unauthorized' });
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).filter((x) => typeof x === 'string' && /^[\w:/-]{1,40}$/.test(x));
  const seen = [...new Set([...toursSeen(u), ...ids])].slice(0, 60);
  getDb().prepare('UPDATE users SET tour_seen=? WHERE id=?').run([u.role, ...seen].join('|'), u.id);
  res.json({ tours_seen: seen });
});

// Chặn đổi mật khẩu liên tục: tối đa 10 lần / 15 phút / tài khoản
const pwChangeHits = new Map();
function tooManyPwChanges(userId) {
  const now = Date.now();
  const hit = pwChangeHits.get(userId);
  if (!hit || now > hit.resetAt) { pwChangeHits.set(userId, { count: 1, resetAt: now + 15 * 60 * 1000 }); return false; }
  hit.count += 1;
  if (pwChangeHits.size > 5000) for (const [k, v] of pwChangeHits) if (now > v.resetAt) pwChangeHits.delete(k);
  return hit.count > 10;
}

// Quản lý tài khoản (mọi vai trò đang đăng nhập)
router.get('/account', (req, res) => {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ message: 'Unauthorized' });
  const db = getDb();
  const isAdmin = u.role === 'admin';
  const plain = isAdmin ? null : (u.plain_password || null);
  const files = db.prepare(`
    SELECT eu.exam_id, e.title, eu.kind, eu.source, eu.created_at, (COALESCE(e.docx_file,'') LIKE '%.ppt%') docx_is_ppt
    FROM exam_unlocks eu JOIN exam_papers e ON e.id=eu.exam_id
    WHERE eu.user_id=? ORDER BY eu.created_at DESC LIMIT 200
  `).all(u.id);
  const courses = db.prepare(`
    SELECT cl.course_id, co.title course_title, cl.id class_id, NULLIF(cl.title, co.title) class_title, cs.added_at enrolled_at
    FROM class_students cs
    JOIN classes cl ON cl.id=cs.class_id
    LEFT JOIN courses co ON co.id=cl.course_id
    WHERE cs.student_id=? AND cl.active=1
    ORDER BY cs.added_at DESC
  `).all(u.id);
  const orders = db.prepare(`
    SELECT code, kind, title, amount, status, created_at, paid_at
    FROM payment_orders WHERE user_id=? ORDER BY id DESC LIMIT 100
  `).all(u.id);
  res.json({
    user: {
      id: u.id, username: u.username, full_name: u.full_name, email: u.email || null,
      role: u.role, avatar_url: u.avatar_url || null, created_at: u.created_at, parent_phone: u.parent_phone || null,
    },
    google: { linked: !!u.google_sub, email: u.google_sub ? (u.google_email || null) : null },
    password: { has_plain: !isAdmin && !!plain, plain },
    vip: pay.vipStatus(db, u),
    files,
    courses,
    orders,
  });
});

router.put('/account/password', (req, res) => {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ message: 'Unauthorized' });
  if (tooManyPwChanges(u.id)) {
    return res.status(429).json({ message: 'Bạn đổi mật khẩu quá nhiều lần, vui lòng thử lại sau ít phút' });
  }
  const { new_password } = req.body || {};
  if (typeof new_password !== 'string' || new_password.length < 6 || new_password.length > 100) {
    return res.status(400).json({ message: 'Mật khẩu mới phải từ 6 đến 100 ký tự' });
  }
  const hash = bcrypt.hashSync(new_password, 10);
  const plain = u.role === 'admin' ? null : new_password;
  getDb().prepare('UPDATE users SET password=?, plain_password=? WHERE id=?').run(hash, plain, u.id);
  res.json({ message: 'Đổi mật khẩu thành công' });
});

router.put('/account/profile', (req, res) => {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ message: 'Unauthorized' });
  const raw = req.body?.full_name;
  const full_name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (!full_name || full_name.length > 80) {
    return res.status(400).json({ message: 'Họ tên phải từ 1 đến 80 ký tự' });
  }
  const db = getDb();
  db.prepare('UPDATE users SET full_name=? WHERE id=?').run(full_name, u.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(u.id);
  res.json({ message: 'Đã cập nhật thông tin', user: publicUser(fresh) });
});

// Câu lệnh chung cho AI chấm bài của RIÊNG tài khoản này (điền sẵn vào bài mới tạo) — services/aiCommand.js
router.get('/ai-command', (req, res) => {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ message: 'Unauthorized' });
  res.json({ command: savedCommand(u.id) });
});
router.put('/ai-command', (req, res) => {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ message: 'Unauthorized' });
  if (typeof req.body?.command !== 'string') return res.status(400).json({ message: 'Thiếu câu lệnh' });
  if (req.body.command.trim().length > MAX_COMMAND) return res.status(400).json({ message: `Câu lệnh tối đa ${MAX_COMMAND} ký tự` });
  res.json({ command: saveCommand(u.id, req.body.command) });
});

// Change own password
router.put('/change-password', (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ message: 'Unauthorized' });

  let user;
  try {
    user = jwt.verify(token, getJwtSecret());
  } catch {
    return res.status(401).json({ message: 'Token không hợp lệ' });
  }

  const { old_password, new_password } = req.body || {};
  if (typeof old_password !== 'string' || typeof new_password !== 'string') {
    return res.status(400).json({ message: 'Thiếu mật khẩu' });
  }
  if (new_password.length < 6) return res.status(400).json({ message: 'Mật khẩu mới phải có ít nhất 6 ký tự' });
  const db = getDb();
  const dbUser = db.prepare('SELECT * FROM users WHERE id=? AND active=1').get(user.id);
  if (!dbUser) return res.status(401).json({ message: 'Tài khoản không còn hiệu lực' });

  if (!bcrypt.compareSync(old_password, dbUser.password)) {
    return res.status(400).json({ message: 'Mật khẩu cũ không đúng' });
  }

  const hash = bcrypt.hashSync(new_password, 10);
  // Bản chữ thường giữ cho mọi vai trò TRỪ admin
  const keepPlain = dbUser.role !== 'admin';
  db.prepare('UPDATE users SET password=?,plain_password=? WHERE id=?').run(hash, keepPlain ? new_password : null, user.id);
  res.json({ message: 'Đổi mật khẩu thành công' });
});

module.exports = router;
