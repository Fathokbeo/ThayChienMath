/**
 * Test hợp đồng tính năng "Chấm bài" dùng thử (/api/trial + /api/admin/trial-grading).
 * Chạy với máy chủ TẮT AI (không có khóa Claude) để không tốn tiền:
 *   API_BASE=http://localhost:5103/api DATA_DIR=<thư mục data của máy chủ đó> node test-trial.js
 * DATA_DIR dùng để gắn google_sub giả cho tài khoản thử (thay cho bấm nút Google).
 */
const path = require('path');
const Database = require('better-sqlite3');
const BASE = process.env.API_BASE || 'http://localhost:5103/api';
const ORIGIN = BASE.replace(/\/api$/, '');
const DB_FILE = path.join(path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data')), 'mathweb.db');
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? '✅' : '❌'} ${name}${extra ? `  → ${extra}` : ''}`); };
async function req(method, url, { token, json, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;
  const r = await fetch(BASE + url, { method, headers, body });
  const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}
const pdf = (name) => new File([Buffer.from('%PDF-1.4\n%%EOF')], name, { type: 'application/pdf' });
const png = (name) => new File([Buffer.from('89504e470d0a1a0a', 'hex')], name, { type: 'image/png' });
const fd = (obj) => { const f = new FormData(); for (const [k, v] of Object.entries(obj)) (Array.isArray(v) ? v : [v]).forEach((x) => f.append(k, x)); return f; };

(async () => {
  console.log('\n═══ TEST CHẤM BÀI DÙNG THỬ ═══\n');
  const admin = (await req('POST', '/auth/login', { json: { username: 'admin', password: 'admin123' } })).data.token;
  ok('admin đăng nhập', !!admin);
  const stamp = Date.now();
  const mk = async (tag) => (await req('POST', '/auth/register', { json: { full_name: `Khach ${tag}`, email: `trial${tag}${stamp}@test.vn`, password: 'matkhau123' } })).data;
  const a = await mk('a'); const b = await mk('b');
  ok('tạo 2 tài khoản khách', !!a.token && !!b.token);
  const A = a.token, B = b.token;

  // Chưa liên kết Google
  let r = await req('GET', '/trial/status', { token: A });
  ok('status khi chưa liên kết', r.status === 200 && r.data.linked === false && r.data.quota === 3 && r.data.used === 0, JSON.stringify(r.data));
  r = await req('GET', '/trial/assignments', { token: A });
  ok('chưa liên kết → 403 GOOGLE_REQUIRED', r.status === 403 && r.data.code === 'GOOGLE_REQUIRED');
  ok('chưa đăng nhập → 401', (await req('GET', '/trial/status')).status === 401);

  const db = new Database(DB_FILE);
  db.prepare("UPDATE users SET google_sub=? WHERE id=?").run(`sub-a-${stamp}`, a.user.id);
  db.prepare("UPDATE users SET google_sub=? WHERE id=?").run(`sub-b-${stamp}`, b.user.id);

  r = await req('GET', '/trial/status', { token: A });
  ok('status sau liên kết', r.data.linked === true && r.data.remaining === 3 && r.data.is_admin === false);

  // Đề chấm
  r = await req('POST', '/trial/assignments', { token: A, form: fd({ title: 'Đề thử 1', max_score: '10', pdf: pdf('de.pdf') }) });
  ok('thiếu file đáp án → 400', r.status === 400);
  r = await req('POST', '/trial/assignments', { token: A, form: fd({ title: 'Đề thử 1', max_score: '10', note: 'chấm kỹ', pdf: pdf('de.pdf'), answer: png('dap-an.png') }) });
  ok('tạo đề chấm', r.status === 201 && r.data.id && r.data.pdf_name === 'de.pdf' && r.data.supplement_status === 'none', JSON.stringify(r.data).slice(0, 200));
  const asg = r.data;
  r = await req('GET', '/trial/assignments', { token: A });
  ok('liệt kê đề', Array.isArray(r.data) && r.data.length === 1 && r.data[0].submission_count === 0);
  ok('người khác không thấy đề', (await req('GET', '/trial/assignments', { token: B })).data.length === 0);
  ok('người khác xóa đề → 404', (await req('DELETE', `/trial/assignments/${asg.id}`, { token: B })).status === 404);

  // File chỉ chủ xem được
  const fileUrl = `${ORIGIN}/uploads/trial/${encodeURIComponent(asg.pdf_file)}`;
  ok('chủ tải được file đề', (await fetch(fileUrl, { headers: { Authorization: `Bearer ${A}` } })).status === 200);
  ok('người khác bị chặn file đề', (await fetch(fileUrl, { headers: { Authorization: `Bearer ${B}` } })).status === 403);

  // Học sinh (danh sách tên)
  r = await req('POST', '/trial/students', { token: A, json: { names: ['  Nguyễn Văn An ', '', 'Trần Thị Bình'] } });
  ok('thêm học sinh (bỏ dòng trống)', Array.isArray(r.data) && r.data.length === 2 && r.data[0].full_name === 'Nguyễn Văn An', JSON.stringify(r.data));
  const [s1, s2] = r.data;
  r = await req('PUT', `/trial/students/${s2.id}`, { token: A, json: { full_name: 'Trần Thị Bích' } });
  ok('sửa tên', r.status === 200 && r.data.full_name === 'Trần Thị Bích');
  ok('quá 200 em → 400', (await req('POST', '/trial/students', { token: A, json: { names: Array.from({ length: 199 }, (_, i) => `HS ${i}`) } })).status === 400);

  // Bài làm
  r = await req('POST', `/trial/assignments/${asg.id}/submissions`, { token: A, form: fd({ student_id: String(s1.id), files: [png('trang1.png'), pdf('trang2.pdf')] }) });
  ok('nộp bài làm', r.status === 200 || r.status === 201, JSON.stringify(r.data).slice(0, 200));
  const sub = r.data;
  ok('bài làm có 2 file, chưa chấm', Array.isArray(sub.files) && sub.files.length === 2 && sub.score === null && sub.student_name === 'Nguyễn Văn An');
  ok('nộp cho học sinh của người khác → 404/400', [400, 404].includes((await req('POST', `/trial/assignments/${asg.id}/submissions`, { token: B, form: fd({ student_id: String(s1.id), files: [png('x.png')] }) })).status));

  // AI tắt → 503, không trừ lượt
  r = await req('POST', `/trial/submissions/${sub.id}/grade-ai`, { token: A });
  ok('AI tắt → 503 AI_OFF', r.status === 503 && r.data.code === 'AI_OFF', JSON.stringify(r.data));
  ok('không bị trừ lượt', (await req('GET', '/trial/status', { token: A })).data.used === 0);

  // Chấm tay + bút đỏ
  ok('điểm vượt thang → 400', (await req('PUT', `/trial/submissions/${sub.id}/grade`, { token: A, json: { score: 11, feedback: '' } })).status === 400);
  r = await req('PUT', `/trial/submissions/${sub.id}/grade`, { token: A, json: { score: 7.5, feedback: 'Khá tốt' } });
  ok('chấm tay', r.status === 200);
  r = await req('PUT', `/trial/submissions/${sub.id}/marks`, { token: A, form: fd({ pages: [png('p1.png'), png('p2.png')], marks: JSON.stringify({ v: 1, pages: [[], []] }), score: '8', feedback: 'Tốt' }) });
  ok('lưu nét chấm', r.status === 200 && r.data.score === 8 && r.data.marked_files.length === 2, JSON.stringify(r.data));
  r = await req('GET', `/trial/submissions/${sub.id}/marks`, { token: A });
  ok('đọc nét chấm', r.status === 200 && r.data.marks && r.data.marked_files.length === 2);
  ok('người khác đọc nét chấm → 404', (await req('GET', `/trial/submissions/${sub.id}/marks`, { token: B })).status === 404);
  ok('lưu xoay trang', (await req('PUT', `/trial/submissions/${sub.id}/layout`, { token: A, json: { order: [1, 0], rot: [90, 0] } })).status === 200);
  ok('xoay sai → 400', (await req('PUT', `/trial/submissions/${sub.id}/layout`, { token: A, json: { order: [0], rot: [45] } })).status === 400);

  // Nhận xét
  r = await req('GET', '/trial/feedback', { token: A });
  ok('mục nhận xét có bài đã chấm', Array.isArray(r.data) && r.data.length === 1 && r.data[0].assignment_title === 'Đề thử 1' && r.data[0].score === 8);
  r = await req('GET', `/trial/assignments/${asg.id}/submissions`, { token: A });
  ok('danh sách bài nộp', r.data.length === 1 && r.data[0].marked_files.length === 2);

  // BT cá nhân hóa (AI tắt)
  r = await req('POST', `/trial/assignments/${asg.id}/supplement`, { token: A, json: { format: 'mc' } });
  ok('soạn BT khi AI tắt → 503', r.status === 503 && r.data.code === 'AI_OFF');
  r = await req('GET', `/trial/assignments/${asg.id}/supplement`, { token: A });
  ok('xem BT cá nhân hóa', r.status === 200 && r.data.supplement === null && Array.isArray(r.data.students));

  // Admin: hạn mức
  r = await req('GET', '/admin/trial-grading', { token: admin });
  ok('admin xem cấu hình', r.status === 200 && r.data.quota_normal === 3 && r.data.quota_vip === 20, JSON.stringify(r.data).slice(0, 200));
  ok('khách gọi API admin → 403', (await req('GET', '/admin/trial-grading', { token: A })).status === 403);
  ok('admin đặt hạn mức sai → 400', (await req('PUT', '/admin/trial-grading/settings', { token: admin, json: { quota_normal: -1, quota_vip: 5 } })).status === 400);
  r = await req('PUT', '/admin/trial-grading/settings', { token: admin, json: { quota_normal: 5, quota_vip: 50 } });
  ok('admin đổi hạn mức', r.status === 200);
  ok('khách thấy hạn mức mới', (await req('GET', '/trial/status', { token: A })).data.quota === 5);
  r = await req('PUT', `/admin/trial-grading/users/${a.user.id}`, { token: admin, json: { used: 5 } });
  ok('admin sửa số lượt đã dùng', r.status === 200);
  r = await req('POST', `/trial/submissions/${sub.id}/grade-ai`, { token: A });
  ok('hết lượt → 403 QUOTA_EXCEEDED', r.status === 403 && r.data.code === 'QUOTA_EXCEEDED', JSON.stringify(r.data));
  r = await req('GET', '/admin/trial-grading', { token: admin });
  ok('admin thấy người đã dùng', r.data.users.some((u) => u.id === a.user.id && u.used === 5 && u.quota === 5));
  db.prepare("UPDATE users SET vip_until=? WHERE id=?").run(new Date(Date.now() + 864e5).toISOString(), a.user.id);
  ok('VIP dùng hạn mức VIP', (await req('GET', '/trial/status', { token: A })).data.quota === 50);
  r = await req('GET', '/trial/status', { token: admin });
  ok('admin không giới hạn', r.data.quota === null && r.data.is_admin === true);
  await req('PUT', '/admin/trial-grading/settings', { token: admin, json: { quota_normal: 3, quota_vip: 20 } });

  // Xóa
  ok('xóa học sinh', (await req('DELETE', `/trial/students/${s2.id}`, { token: A })).status === 200);
  ok('xóa đề (kèm bài nộp)', (await req('DELETE', `/trial/assignments/${asg.id}`, { token: A })).status === 200);
  ok('file đề đã xóa', (await fetch(fileUrl, { headers: { Authorization: `Bearer ${A}` } })).status === 404);
  ok('nhận xét trống sau khi xóa đề', (await req('GET', '/trial/feedback', { token: A })).data.length === 0);
  db.close();

  console.log(`\n${pass} đạt, ${fail} lỗi\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
