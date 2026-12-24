// "Câu lệnh cho AI" ở BÀI TẬP TRONG LỚP (Chấm nhanh: xem test-quick.js, kiểu bút: test-aimarks.js). Claude giả, DB tạm, không tốn tiền.
// Chạy: node test-ai-command.js
const fs = require('fs'); const path = require('path');
const { makeMock, setup, makePdf } = require('./test-token-opt');

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`); } else { fail++; console.log(`  ❌ ${name} ${extra}`); } };
const PORT = 5967;
const made = [];

(async () => {
  setup(PORT); const m = makeMock({ delay: 5, disagree: false });
  await new Promise((r) => m.srv.listen(PORT, r));
  const log = console.log; const quiet = async (fn) => { console.log = () => {}; try { return await fn(); } finally { console.log = log; } };
  const sharp = require('sharp');
  const db = await quiet(async () => require('./src/db/database').getDb());
  const { gradeOne } = require('./src/services/gradingQueue');
  const { aiMarkSubmission } = require('./src/services/aiMarks');
  const put = (dir, name, buf) => { const f = path.join(__dirname, 'uploads', dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); made.push(f); return name; };
  const jpg = await sharp({ create: { width: 600, height: 800, channels: 3, background: '#eee' } }).jpeg().toBuffer();
  const tag = `test-cmd-${process.pid}`;
  const key = put('homework', `${tag}.pdf`, makePdf(['Cau 1']));
  const uid = (role, n) => db.prepare('INSERT INTO users (username,password,full_name,role) VALUES (?,?,?,?)').run(`${tag}-${n}`, 'x', n, role).lastInsertRowid;
  const gv = uid('teacher', 'gv'); const hs = uid('student', 'hs');
  const cls = db.prepare('INSERT INTO classes (title,teacher_id) VALUES (?,?)').run('Lớp thử', gv).lastInsertRowid;
  const cfg = JSON.stringify({ essay: { enabled: true, count: 1, points: [10], answers: [] } });
  const hw = db.prepare('INSERT INTO homework (class_id,title,answer_file,max_score,parts_config,grading_note) VALUES (?,?,?,?,?,?)').run(cls, 'BT', key, 10, cfg, null).lastInsertRowid;
  const img = put('submissions', `${tag}.jpg`, jpg);
  const sub = db.prepare('INSERT INTO submissions (homework_id,student_id,files) VALUES (?,?,?)').run(hw, hs, JSON.stringify([img])).lastInsertRowid;
  const row = () => db.prepare('SELECT * FROM submissions WHERE id=?').get(sub);
  const run = async (note, command) => {
    db.prepare('UPDATE homework SET grading_note=? WHERE id=?').run(note, hw); m.command = command; m.calls.length = 0;
    await quiet(async () => { await gradeOne(sub, { force: true }); await aiMarkSubmission({ kind: 'homework', id: sub }); await new Promise((r) => setTimeout(r, 900)); });
    const r = row(); JSON.parse(r.marked_files || '[]').forEach((f) => made.push(path.join(__dirname, 'uploads/submissions', f)));
    return r;
  };
  try {
    let r = await run(null, null);
    ok('không có câu lệnh: lời phê theo mẫu cũ, không gọi đọc câu lệnh', r.feedback !== 'ok' && r.feedback_custom === 0 && m.of('command').length === 0, JSON.stringify([r.feedback, r.feedback_custom]));
    ok('không có câu lệnh: có bút đỏ màu đỏ', JSON.parse(r.marks).pages.flat().every((x) => x.c === '#E8001C') && JSON.parse(r.marked_files).length === 1);
    r = await run('Xưng thầy gọi em, xoay phải, bút tím', { loi_phe: 'xưng thầy gọi em', xoay_trang: 90, but_do: { mau: 'tim' } });
    ok('có câu lệnh: dùng đúng lời phê AI viết theo lệnh', r.feedback === 'ok' && r.feedback_custom === 1, r.feedback);
    ok('có câu lệnh: xoay cả bài 90 độ qua bố cục trang, file gốc còn nguyên', JSON.parse(r.page_layout).rot[0] === 90 && JSON.parse(r.files)[0] === img, r.page_layout);
    const meta = await sharp(path.join(__dirname, 'uploads/submissions', JSON.parse(r.marked_files)[0])).metadata();
    ok('có câu lệnh: ảnh đã chấm nằm ngang theo góc xoay, bút tím', meta.width > meta.height && JSON.parse(r.marks).pages.flat().every((x) => x.c === '#7A2FBF'));
    r = await run('Không viết bút đỏ, không tự xoay', { xoay_trang: 'tat', but_do: { bat: false } });
    ok('tắt bút đỏ + tắt xoay', r.marked_files === null && r.marks === null && JSON.parse(r.page_layout).rot[0] === 0 && r.score !== null, JSON.stringify([r.marked_files, r.page_layout]));
    r = await run('', null);
    ok('xóa câu lệnh: trở lại mặc định', r.feedback_custom === 0 && r.marked_files !== null && !JSON.parse(r.page_layout || '{}').cmd, r.page_layout);
    r = await run('Lệnh AI không đọc được', { sai: 1 });
    ok('AI không tách được câu lệnh: vẫn chấm xong, lượt chấm vẫn nhận nguyên văn, không hỏi lại dồn dập', m.of('command').length === 2 && r.score !== null && r.grading_status === 'done' && m.of('grade').some((c) => c.content.some((b) => (b.text || '').includes('Lệnh AI không đọc được'))));
  } catch (e) { fail++; console.error(e); }
  made.forEach((f) => { try { fs.unlinkSync(f); } catch { /* đã xóa */ } });
  console.log(`\nKết quả: ${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})();
