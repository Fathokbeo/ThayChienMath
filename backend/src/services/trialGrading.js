// "Chấm bài" dùng thử: hạn mức lượt AI (chấm 1 bài / soạn BT cho 1 đề), xóa file, phục hồi việc dở khi khởi động lại.
const fs = require('fs');
const path = require('path');
const { getDb } = require('../db/database');
const { claudeReady } = require('./claudeClient');

const TRIAL_DIR = path.join(__dirname, '../../uploads/trial');
const isVip = (u) => !!(u?.vip_until && new Date(u.vip_until) > new Date());

function setting(db, key, def) {
  const v = parseInt(db.prepare('SELECT value FROM site_settings WHERE key=?').get(key)?.value);
  return Number.isFinite(v) && v >= 0 ? v : def;
}
const quotaNormal = (db) => setting(db, 'trial_quota_normal', 3);
const quotaVip = (db) => setting(db, 'trial_quota_vip', 20);

// Hạn mức của 1 tài khoản (admin: null = không giới hạn)
function quotaOf(db, u) {
  if (!u) return 0;
  if (u.role === 'admin') return null;
  return isVip(u) ? quotaVip(db) : quotaNormal(db);
}
const usedOf = (db, userId) => db.prepare('SELECT used FROM trial_usage WHERE user_id=?').get(userId)?.used || 0;

function statusOf(userId) {
  const db = getDb();
  const u = db.prepare('SELECT id,role,google_sub,vip_until FROM users WHERE id=?').get(userId);
  const is_admin = u?.role === 'admin';
  const quota = quotaOf(db, u);
  const used = usedOf(db, userId);
  return {
    linked: is_admin || !!u?.google_sub, // admin miễn liên kết Google
    vip: isVip(u),
    is_admin,
    quota,
    used,
    remaining: quota === null ? null : Math.max(0, quota - used),
    vip_quota: quotaVip(db), // tổng lượt khi là VIP — ghi vào các gói trong hộp nâng cấp
    ai_ready: claudeReady(),
  };
}

// Còn lượt không (chưa trừ)
function hasQuota(userId) {
  const db = getDb();
  const u = db.prepare('SELECT id,role,vip_until FROM users WHERE id=?').get(userId);
  const quota = quotaOf(db, u);
  return quota === null || usedOf(db, userId) < quota;
}

// Trừ 1 lượt NGUYÊN TỬ. Trả về true nếu trừ được. Admin: vẫn đếm để thống kê nhưng không giới hạn.
function consume(userId) {
  const db = getDb();
  const u = db.prepare('SELECT id,role,vip_until FROM users WHERE id=?').get(userId);
  const quota = quotaOf(db, u);
  const now = new Date().toISOString();
  db.prepare('INSERT OR IGNORE INTO trial_usage (user_id,used) VALUES (?,0)').run(userId);
  const r = quota === null
    ? db.prepare('UPDATE trial_usage SET used=used+1,last_used_at=? WHERE user_id=?').run(now, userId)
    : db.prepare('UPDATE trial_usage SET used=used+1,last_used_at=? WHERE user_id=? AND used < ?').run(now, userId, quota);
  return r.changes > 0;
}

// Hoàn 1 lượt (AI lỗi)
function refund(userId) {
  getDb().prepare('UPDATE trial_usage SET used=MAX(used-1,0) WHERE user_id=?').run(userId);
}

// Xóa file trong uploads/trial (chỉ tên file, không leo thư mục)
function rmTrialFiles(names) {
  (names || []).forEach((n) => {
    if (!n || typeof n !== 'string' || n.includes('/') || n.includes('\\') || n.includes('..')) return;
    const f = path.join(TRIAL_DIR, n);
    if (fs.existsSync(f)) { try { fs.unlinkSync(f); } catch { /* bỏ qua */ } }
  });
}

function jsonNames(raw) {
  if (!raw) return [];
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a.filter((n) => typeof n === 'string' && n) : []; } catch { return []; }
}

// Máy chủ khởi động lại khi đang chấm / đang soạn → báo lỗi để người dùng bấm lại (không tự hoàn lượt)
function recoverInterrupted() {
  const db = getDb();
  const msg = 'Bị gián đoạn, hãy chấm lại';
  const a = db.prepare("UPDATE trial_submissions SET grading_status='failed',grading_error=? WHERE grading_status='grading'").run(msg);
  // Chấm nhanh: đang chia bài dở → báo lỗi (ảnh vẫn còn trong quick_pages, bấm "Chia bài lại" là chạy tiếp)
  // Bài mới xếp hàng, AI chưa chạy: trả lại lượt đã trừ (giáo viên / admin không tính lượt)
  db.prepare("SELECT s.user_id FROM trial_submissions s JOIN users u ON u.id=s.user_id WHERE s.grading_status='queued' AND u.role NOT IN ('teacher','admin')").all().forEach((x) => refund(x.user_id));
  db.prepare("UPDATE trial_submissions SET grading_status='failed',grading_error=? WHERE grading_status='queued'").run(msg);
  db.prepare("UPDATE trial_assignments SET split_status='failed',split_error=? WHERE split_status='splitting'").run('Bị gián đoạn, hãy bấm chia bài lại');
  const b = db.prepare("UPDATE trial_assignments SET supplement_status='failed',supplement_error=? WHERE supplement_status='generating'").run('Bị gián đoạn, hãy soạn lại');
  if (a.changes || b.changes) console.log(`[trial] Đánh dấu gián đoạn: ${a.changes} bài chấm, ${b.changes} lượt soạn BT`);
}

module.exports = { TRIAL_DIR, isVip, quotaNormal, quotaVip, quotaOf, statusOf, hasQuota, consume, refund, rmTrialFiles, jsonNames, recoverInterrupted };
