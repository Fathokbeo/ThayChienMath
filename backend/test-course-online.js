/**
 * Khóa online: không lớp, không bài tập, chỉ chương + bài học nhiều file; đổi qua lại giữa offline và online;
 * giáo viên tự chọn hiện khóa ở trang chủ. Chạy với máy chủ thử (DB riêng, có dữ liệu mẫu):
 *   API_BASE=http://localhost:5141/api node test-course-online.js
 */
const BASE = process.env.API_BASE || 'http://localhost:5141/api';
const ROOT = BASE.replace(/\/api$/, '');
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? '✅' : '❌'} ${name}${extra ? `  → ${extra}` : ''}`); };
async function req(method, url, { token, json, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body = form;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const r = await fetch(BASE + url, { method, headers, body });
  const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}
const file = async (dir, name, token) => (await fetch(`${ROOT}/uploads/${dir}/${name}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })).status;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const blob = (name, type) => new File([type === 'application/pdf' ? PDF : Buffer.from('504b030414000600', 'hex')], name, { type });
const stamp = Date.now();

(async () => {
  console.log('\n═══ TEST KHÓA ONLINE & ĐỔI LOẠI KHÓA ═══\n');
  const admin = (await req('POST', '/auth/login', { json: { username: 'admin', password: 'admin123' } })).data.token;
  const mk = async (u) => {
    await req('POST', '/admin/users', { token: admin, json: { username: u, password: 'matkhau123', full_name: `GV ${u}`, role: 'teacher' } });
    return (await req('POST', '/auth/login', { json: { username: u, password: 'matkhau123' } })).data.token;
  };
  const T = await mk(`gvon${stamp}`); const T2 = await mk(`gvkhac${stamp}`);
  ok('đăng nhập', !!admin && !!T && !!T2);
  let r;

  // ── Giáo viên tạo khóa: chọn loại + hiện trang chủ ──
  ok('loại sai → 400', (await req('POST', '/teacher/courses', { token: T, json: { title: 'x', course_type: 'abc' } })).status === 400);
  const onId = (await req('POST', '/teacher/courses', { token: T, json: { title: `Online GV ${stamp}`, course_type: 'online', show_on_home: false } })).data.id;
  const offId = (await req('POST', '/teacher/courses', { token: T, json: { title: `Offline GV ${stamp}` } })).data.id;
  const mine = async () => (await req('GET', '/teacher/my-courses', { token: T })).data;
  const on = (await mine()).find((c) => c.id === onId); const off = (await mine()).find((c) => c.id === offId);
  ok('không ghi loại → offline, hiện trang chủ', off.course_type === 'offline' && off.show_on_home === 1 && !off.online_class_id);
  ok('khóa online có chỗ chứa nội dung', on.course_type === 'online' && !!on.online_class_id);
  const home = async (id) => (await req('GET', '/public/courses')).data.some((c) => c.id === id);
  ok('chọn không hiện → trang chủ không có', !(await home(onId)) && await home(offId));
  ok('giáo viên khác đổi → 403', (await req('PUT', `/teacher/courses/${onId}`, { token: T2, json: { show_on_home: true } })).status === 403);
  await req('PUT', `/teacher/courses/${onId}`, { token: T, json: { show_on_home: true } });
  ok('giáo viên bật hiện → trang chủ có', await home(onId));
  await req('PUT', `/teacher/courses/${onId}`, { token: T, json: { show_on_home: false } });
  ok('giáo viên tắt → trang chủ hết', !(await home(onId)));

  // ── Trong khóa online ──
  const cid = on.online_class_id;
  r = await req('GET', `/teacher/classes/${cid}`, { token: T });
  ok('mở nội dung khóa online', r.status === 200 && r.data.course_type === 'online' && r.data.title === `Online GV ${stamp}`);
  ok('không tạo lớp', (await req('POST', `/teacher/courses/${onId}/classes`, { token: T, json: { title: 'A' } })).status === 400);
  ok('không xóa lẻ phần nội dung', (await req('DELETE', `/teacher/classes/${cid}`, { token: T })).status === 400);
  const hwForm = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };
  ok('không giao bài tập', (await req('POST', `/classes/${cid}/homework`, { token: T, form: hwForm({ title: 'BT' }) })).status === 400);
  r = await req('GET', '/teacher/homework', { token: T });
  ok('trang Chấm bài không hiện khóa online', !r.data.classes.some((c) => c.id === cid));
  const ch = (await req('POST', `/teacher/classes/${cid}/chapters`, { token: T, json: { title: 'Chương 1', chapter_order: 1 } })).data.id;
  const les = (await req('POST', `/teacher/classes/${cid}/lessons`, { token: T, json: { title: 'Bài 1', chapter_id: ch, video_url: 'https://youtu.be/dQw4w9WgXcQ', video_type: 'youtube' } })).data.id;
  const f = new FormData();
  f.append('kind', 'answer');
  f.append('files', blob('Lý thuyết.pdf', 'application/pdf'));
  f.append('files', blob('Bài giảng.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'));
  f.append('files', blob('Trình chiếu.pptx', 'application/octet-stream'));
  r = await req('POST', `/teacher/lessons/${les}/attachments`, { token: T, form: f });
  ok('một bài học nhận PDF + Word + PowerPoint cùng lúc', r.status === 201 && r.data.attachments?.length === 3, JSON.stringify(r.data).slice(0, 200));
  ok('giữ tên tiếng Việt + đuôi file, đều là file bài học', r.data.attachments?.map((a) => a.name).join('|') === 'Lý thuyết.pdf|Bài giảng.docx|Trình chiếu.pptx' && /\.pptx$/.test(r.data.attachments[2].file) && r.data.attachments.every((a) => a.kind === 'doc'));
  const bad = new FormData(); bad.append('files', blob('x.exe', 'application/octet-stream'));
  ok('file lạ → 400', (await req('POST', `/teacher/lessons/${les}/attachments`, { token: T, form: bad })).status === 400);
  const v = new FormData(); v.append('video', new File([Buffer.from('0000')], 'v.mp4', { type: 'video/mp4' }));
  const vid = (await req('POST', `/teacher/lessons/${les}/video`, { token: T, form: v })).data.filename;
  ok('tải video lên bài học', !!vid && (await file('videos', vid, T)) === 200);
  await req('PUT', `/teacher/lessons/${les}`, { token: T, json: { video_url: '' } });
  ok('gỡ video → file video cũ được dọn', (await file('videos', vid, T)) === 404);

  // Đổi tên khóa → mọi nơi theo tên mới
  await req('PUT', `/teacher/courses/${onId}`, { token: T, json: { title: `Online mới ${stamp}` } });
  ok('đổi tên khóa online', (await req('GET', `/teacher/classes/${cid}`, { token: T })).data.title === `Online mới ${stamp}`);

  // ── Khóa offline có 2 lớp, bài giảng, bài tập, bài nộp ──
  const A = (await req('POST', `/teacher/courses/${offId}/classes`, { token: T, json: { title: '9A' } })).data.id;
  const B = (await req('POST', `/teacher/courses/${offId}/classes`, { token: T, json: { title: '9B' } })).data.id;
  const stu = async (n, cls) => {
    const username = `hs${n.toLowerCase()}${stamp}`;
    const x = await req('POST', `/teacher/classes/${cls}/students`, { token: T, json: { username, password: 'matkhau123', full_name: `Học Sinh ${n}` } });
    const l = await req('POST', '/auth/login', { json: { username, password: 'matkhau123', portal: 'student' } });
    ok(`tạo học sinh ${n} vào lớp`, x.status < 300 && !!l.data.token, JSON.stringify([x.data, l.data]).slice(0, 200));
    return { token: l.data.token };
  };
  const s1 = await stu('An', A); const s2 = await stu('Binh', B);
  const cA = (await req('POST', `/teacher/classes/${A}/chapters`, { token: T, json: { title: 'Căn bậc hai', chapter_order: 1, subject: 'algebra' } })).data.id;
  const cB = (await req('POST', `/teacher/classes/${B}/chapters`, { token: T, json: { title: 'Đường tròn', chapter_order: 1, subject: 'geometry' } })).data.id;
  const lA = (await req('POST', `/teacher/classes/${A}/lessons`, { token: T, json: { title: 'Bài giảng A', chapter_id: cA, lesson_order: 1 } })).data.id;
  const af = new FormData(); af.append('kind', 'answer'); af.append('files', blob('dap-an-lop.pdf', 'application/pdf'));
  await req('POST', `/teacher/lessons/${lA}/attachments`, { token: T, form: af });
  await req('POST', `/teacher/classes/${B}/lessons`, { token: T, json: { title: 'Bài lẻ B' } });
  const hf = new FormData();
  for (const [k, val] of Object.entries({ title: 'BTVN 1', description: 'Làm cả bài', chapter_id: cA, solution_video_url: 'https://youtu.be/dQw4w9WgXcQ', due_date: new Date(Date.now() + 864e5).toISOString() })) hf.append(k, val);
  hf.append('pdf_file', blob('Đề 1.pdf', 'application/pdf')); hf.append('answer_file', blob('Đáp án 1.pdf', 'application/pdf'));
  r = await req('POST', `/classes/${A}/homework`, { token: T, form: hf });
  const hw = r.data.id;
  ok('giao bài tập lớp offline', r.status === 201, JSON.stringify(r.data));
  const sf = new FormData(); sf.append('files', blob('bailam.pdf', 'application/pdf'));
  r = await req('POST', `/homework/${hw}/submit`, { token: s1.token, form: sf });
  ok('học sinh nộp bài', r.status < 300, JSON.stringify(r.data).slice(0, 120));

  // ── Offline → online ──
  r = await req('GET', `/teacher/courses/${offId}/convert-info`, { token: T });
  ok('báo trước trong khóa có gì', r.data.classes === 2 && r.data.students === 2 && r.data.lessons === 2 && r.data.homework === 1 && r.data.submissions === 1, JSON.stringify(r.data));
  ok('giáo viên khác không đổi được', (await req('PUT', `/teacher/courses/${offId}`, { token: T2, json: { course_type: 'online' } })).status === 403);
  r = await req('PUT', `/teacher/courses/${offId}`, { token: T, json: { course_type: 'online' } });
  ok('đổi offline → online', r.status === 200, JSON.stringify(r.data));
  const conv = (await mine()).find((c) => c.id === offId);
  const N = conv.online_class_id;
  ok('còn một chỗ duy nhất', conv.course_type === 'online' && conv.class_count === 1 && !!N);
  r = await req('GET', `/teacher/classes/${N}`, { token: T });
  const d = r.data;
  ok('học sinh hai lớp gộp lại', d.students?.length === 2);
  ok('không còn bài tập', d.homework?.length === 0);
  ok('bài giảng + bài tập đều thành bài học', d.lessons?.map((l) => l.title).sort().join('|') === 'BTVN 1|Bài giảng A|Bài lẻ B', d.lessons?.map((l) => l.title).join('|'));
  ok('tên lớp cũ thành tên phần', d.chapters?.map((c) => `${c.section_title}/${c.title}`).join('|') === '9A/Căn bậc hai|9B/Đường tròn|9B/Bài học khác', d.chapters?.map((c) => `${c.section_title}/${c.title}`).join('|'));
  ok('mọi bài học đều nằm trong chương', d.lessons?.every((l) => d.chapters.some((c) => c.id === l.chapter_id)));
  const bt = d.lessons?.find((l) => l.title === 'BTVN 1'); const att = JSON.parse(bt?.attachments || '[]');
  ok('bài tập: đề + đáp án thành file, video chữa thành video', att.map((a) => a.name).join('|') === 'Đề 1.pdf|Đáp án 1.pdf' && bt.video_type === 'youtube' && bt.description === 'Làm cả bài' && bt.chapter_id === cA, JSON.stringify(att));
  ok('học sinh lớp A mở được file', (await file('lessons', att[0].file, s1.token)) === 200 && (await file('lessons', att[0].file, s2.token)) === 200);
  ok('người ngoài không mở được file', (await file('lessons', att[0].file)) === 401 && (await file('lessons', att[0].file, T2)) === 403);
  r = await req('GET', `/student/my-courses`, { token: s1.token });
  const sc = r.data.find((c) => c.id === offId);
  ok('học sinh thấy khóa, vào thẳng nội dung', sc?.course_type === 'online' && sc.online_class_id === N && sc.lesson_count === 3, JSON.stringify(sc));
  r = await req('GET', `/student/my-classes/${N}`, { token: s1.token });
  ok('học sinh xem nội dung, không bài tập', r.status === 200 && r.data.course_type === 'online' && r.data.lessons.length === 3 && r.data.homework.length === 0);
  r = await req('GET', '/student/overview', { token: s1.token });
  ok('tổng quan: hết việc phải nộp, không hiện như lớp', r.data.todo.length === 0 && r.data.classes.length === 0);
  r = await req('GET', `/homework/${hw}`, { token: T });
  ok('bài nộp cũ vẫn còn trong máy chủ', r.status === 200);
  ok('đổi lại lần nữa cùng loại không sao', (await req('PUT', `/teacher/courses/${offId}`, { token: T, json: { course_type: 'online' } })).status === 200 && (await mine()).find((c) => c.id === offId).online_class_id === N);

  // ── Online → offline ──
  r = await req('PUT', `/admin/courses/${offId}`, { token: admin, json: { course_type: 'offline' } });
  ok('admin đổi online → offline', r.status === 200);
  r = await req('GET', `/teacher/courses/${offId}`, { token: T });
  ok('thành khóa có một lớp thường', r.data.course_type === 'offline' && r.data.classes.length === 1 && r.data.classes[0].lesson_count === 3 && r.data.classes[0].student_count === 2);
  r = await req('GET', `/teacher/classes/${r.data.classes[0].id}`, { token: T });
  ok('mọi file đều là file bài giảng', r.data.lessons.flatMap((l) => JSON.parse(l.attachments || '[]')).length === 3 && r.data.lessons.flatMap((l) => JSON.parse(l.attachments || '[]')).every((a) => a.kind === 'doc'));
  ok('tạo lớp mới được trở lại', (await req('POST', `/teacher/courses/${offId}/classes`, { token: T, json: { title: 'Lớp nữa' } })).status === 201);

  // dọn
  ok('xóa khóa đã đổi loại', (await req('DELETE', `/teacher/courses/${offId}`, { token: T })).status === 200);
  await req('DELETE', `/teacher/courses/${onId}`, { token: T });
  ok('file trong khóa đã xóa cũng được dọn', (await file('lessons', att[0].file, admin)) === 404);
  const users = (await req('GET', '/admin/users', { token: admin })).data; const list = Array.isArray(users) ? users : users.users || [];
  for (const u of list.filter((x) => String(x.username).includes(String(stamp)))) await req('DELETE', `/admin/users/${u.id}`, { token: admin });

  console.log(`\n${pass} đạt, ${fail} lỗi\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
