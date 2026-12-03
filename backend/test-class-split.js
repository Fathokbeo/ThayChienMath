// Test tách 1 file PDF bài cả lớp:
//  - Mặc định chạy phần OFFLINE (kiểm groupPages).
//  - LIVE=1 (cần server đang chạy có AI, tùy chọn API_BASE): ghép 2 PDF mẫu, tải lên, chờ AI chia đoạn, xác nhận nộp.
const fs = require('fs');
const path = require('path');
const { groupPages } = require('./src/services/classSplit');

const BASE = process.env.API_BASE || 'http://localhost:5100/api';
let pass = 0;
let fail = 0;

function ok(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    console.log(`  ❌ ${name}${detail ? ` → ${detail}` : ''}`);
  }
}

function allPagesCovered(segs, n) {
  const flat = segs.flatMap((s) => s.pages);
  if (flat.length !== n) return false;
  for (let i = 0; i < n; i++) if (flat[i] !== i + 1) return false;
  return true;
}

// ── PHẦN OFFLINE: kiểm groupPages ────────────────────────────────────────────────────────────────
function runOfflineTests() {
  console.log('\n═══ TEST OFFLINE: groupPages ═══\n');

  // 1. Đổi học sinh + trang không tên nối vào đoạn trước
  const s1 = groupPages([
    { page: 1, student_id: 10, name_read: 'Nguyễn Khánh An', new_paper: true, confidence: 0.95 },
    { page: 2, student_id: null, name_read: '', new_paper: false, confidence: 0.85 },
    { page: 3, student_id: 20, name_read: 'Hoàng Anh', new_paper: false, confidence: 0.9 },
    { page: 4, student_id: 20, name_read: 'Hoàng Anh', new_paper: false, confidence: 0.8 },
  ], 4);
  ok('Đổi học sinh mở đoạn mới, trang không tên nối đoạn trước',
    s1.length === 2
    && s1[0].student_id === 10 && s1[0].pages.join(',') === '1,2' && s1[0].confidence === 0.85
    && s1[1].student_id === 20 && s1[1].pages.join(',') === '3,4' && s1[1].confidence === 0.8,
    JSON.stringify(s1));
  ok('Đủ mọi trang 1..4 (trường hợp 1)', allPagesCovered(s1, 4));

  // 2. new_paper=true mở đoạn mới kể cả cùng student_id hoặc student_id=null
  const s2 = groupPages([
    { page: 1, student_id: 10, name_read: 'An', new_paper: true, confidence: 0.9 },
    { page: 2, student_id: 10, name_read: 'An', new_paper: true, confidence: 0.8 },
    { page: 3, student_id: null, name_read: '', new_paper: true, confidence: 0.4 },
    { page: 4, student_id: null, name_read: '', new_paper: false, confidence: 0.6 },
  ], 4);
  ok('new_paper=true luôn mở đoạn mới',
    s2.length === 3
    && s2[0].pages.join(',') === '1'
    && s2[1].pages.join(',') === '2'
    && s2[2].student_id === null && s2[2].pages.join(',') === '3,4' && s2[2].confidence === 0.4,
    JSON.stringify(s2));
  ok('Đủ mọi trang 1..4 (trường hợp 2)', allPagesCovered(s2, 4));

  // 3. Các trang đầu không nhận ra ai → gom thành 1 đoạn student_id=null, gặp em đầu tiên → mở đoạn mới
  const s3 = groupPages([
    { page: 1, student_id: null, name_read: '', new_paper: false, confidence: 0.5 },
    { page: 2, student_id: null, name_read: '', new_paper: false, confidence: 0.3 },
    { page: 3, student_id: 7, name_read: 'Bình', new_paper: false, confidence: 0.92 },
  ], 3);
  ok('Các trang đầu không tên gom thành 1 đoạn student_id=null',
    s3.length === 2
    && s3[0].student_id === null && s3[0].pages.join(',') === '1,2' && s3[0].confidence === 0.3
    && s3[1].student_id === 7 && s3[1].pages.join(',') === '3',
    JSON.stringify(s3));
  ok('Đủ mọi trang 1..3 (trường hợp 3)', allPagesCovered(s3, 3));

  // 4. perPage thiếu trang & sai thứ tự → vẫn đủ mọi trang 1..n
  const s4 = groupPages([
    { page: 4, student_id: 9, name_read: 'Chi', new_paper: true, confidence: 0.88 },
    { page: 1, student_id: 5, name_read: 'Dũng', new_paper: true, confidence: 0.91 },
  ], 5);
  ok('Thiếu trang trong perPage vẫn gán đủ mọi trang 1..5',
    allPagesCovered(s4, 5)
    && s4.length === 2
    && s4[0].student_id === 5 && s4[0].pages.join(',') === '1,2,3' && s4[0].confidence === 0
    && s4[1].student_id === 9 && s4[1].pages.join(',') === '4,5' && s4[1].confidence === 0,
    JSON.stringify(s4));

  // 5. n = 0 → mảng rỗng
  const s5 = groupPages([], 0);
  ok('n = 0 trả về mảng rỗng', Array.isArray(s5) && s5.length === 0);
}

// ── PHẦN LIVE: gọi API thật + AI thật ────────────────────────────────────────────────────────────
async function req(method, url, { token, json, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  }
  if (form) body = form;
  let r; for (let a = 0; ; a++) { try { r = await fetch(BASE + url, { method, headers, body }); break; } catch (e) { if (a >= 3 || method !== 'GET') throw e; await new Promise((ok2) => setTimeout(ok2, 2000)); } }
  const t = await r.text();
  let data;
  try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}

const TEACHER_SCORES = Object.fromEntries(Object.entries(require('./demo/grading.json')).map(([k, v]) => [k, v.score]));

async function runLiveTests() {
  console.log('\n═══ TEST LIVE: NỘP CẢ LỚP 1 FILE PDF ═══\n');
  const { pdfFilePages, buildPdf } = require('./src/services/submissionPdf');

  // 3 bài cùng đề Toán 6 HK2 (tên in sẵn trên trang 1) → ghép thành 1 file như giáo viên quét cả lớp
  const PAPERS = [
    { file: 'bai-lop6-a.pdf', name: 'Nguyễn Khánh An' },
    { file: 'bai-lop6-b.pdf', name: 'Đoàn Ngọc Anh' },
    // file mẫu c: 4 trang của Bảo Chi + trang 5 là bài của "Trần Phương Thảo" (KHÔNG có trong lớp) → AI phải để trống
    { file: 'bai-lop6-c.pdf', name: 'Hoàng Thị Bảo Chi', own: 4 },
  ];
  for (const p of PAPERS) p.pages = await pdfFilePages(path.join(__dirname, 'demo/files', p.file));
  const mergedBuf = buildPdf(PAPERS.flatMap((p) => p.pages), { title: 'Test class split' });
  const OUT = path.resolve(process.env.OUT || path.join(__dirname, 'test-tmp', 'class-split'));
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'ca-lop.pdf'), mergedBuf);
  ok(`Ghép PDF cả lớp (${PAPERS.map((p) => p.pages.length).join(' + ')} trang)`, mergedBuf.length > 1000);

  // Đăng nhập giáo viên demo
  const loginRes = await req('POST', '/auth/login', { json: { username: 'thaychien', password: '123456', portal: 'teacher' } });
  const token = loginRes.data?.token;
  ok('Đăng nhập giáo viên demo', !!token, JSON.stringify(loginRes.data).slice(0, 120));
  if (!token) return;

  // Tạo lớp thử nghiệm trong khóa học đầu tiên của giáo viên
  const courses = (await req('GET', '/teacher/my-courses', { token })).data;
  const courseId = Array.isArray(courses) && courses[0] ? courses[0].id : null;
  ok('Tìm thấy khóa học của giáo viên', !!courseId);
  if (!courseId) return;

  const suffix = Date.now() % 1000000;
  const clsRes = await req('POST', `/teacher/courses/${courseId}/classes`, {
    token,
    json: { title: `Lớp test split ${suffix}` },
  });
  const classId = clsRes.data?.id;
  ok('Tạo lớp thử nghiệm', clsRes.status === 201 && !!classId, JSON.stringify(clsRes.data));
  if (!classId) return;

  const studentSpecs = [
    ...PAPERS.map((p, i) => ({ full_name: p.name, username: `split_${i}_${suffix}` })),
    { full_name: 'Trần Minh Quân', username: `split_mq_${suffix}` },
  ];
  const studentIds = {};
  for (const st of studentSpecs) {
    const r = await req('POST', `/teacher/classes/${classId}/students`, {
      token,
      json: { username: st.username, password: '123456', full_name: st.full_name },
    });
    studentIds[st.full_name] = r.data?.student_id;
  }
  ok('Thêm đủ 4 học sinh vào lớp (3 em có bài + 1 em vắng)', Object.values(studentIds).every(Boolean), JSON.stringify(studentIds));

  // Tạo bài tập
  const hwForm = new FormData();
  hwForm.append('title', `Bài tập test split ${suffix}`);
  hwForm.append('max_score', '10');
  const pdfFile = (n) => new File([fs.readFileSync(path.join(__dirname, 'demo/files', n))], n, { type: 'application/pdf' });
  hwForm.append('pdf_file', pdfFile('de-toan6-hk2-de.pdf'));
  hwForm.append('answer_file', pdfFile('de-toan6-hk2.pdf')); // có đáp án → AI tự chấm + sửa bút đỏ
  const hwRes = await req('POST', `/classes/${classId}/homework`, { token, form: hwForm });
  const hwId = hwRes.data?.id;
  ok('Tạo bài tập', (hwRes.status === 200 || hwRes.status === 201) && !!hwId, JSON.stringify(hwRes.data));
  if (!hwId) return;

  // Tải PDF ghép lên
  const upForm = new FormData();
  upForm.append('file', new File([mergedBuf], 'class-scan.pdf', { type: 'application/pdf' }));
  const upRes = await req('POST', `/homework/${hwId}/class-split`, { token, form: upForm });
  const jobId = upRes.data?.job_id;
  ok('Tải PDF lên → nhận job_id ngay', upRes.status === 200 && !!jobId, `${upRes.status} ${JSON.stringify(upRes.data)}`);
  if (!jobId) return;

  // Chờ ready (≤ 5 phút)
  const deadline = Date.now() + 5 * 60 * 1000;
  let jobData = null;
  while (Date.now() < deadline) {
    const r = await req('GET', `/class-split/${jobId}`, { token });
    jobData = r.data;
    if (jobData?.status === 'ready' || jobData?.status === 'failed') break;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  ok('AI phân tích xong (status=ready)', jobData?.status === 'ready', JSON.stringify(jobData).slice(0, 300));
  if (jobData?.status !== 'ready') return;

  const segs = jobData.segments || [];
  const want = PAPERS.map((p) => ({ id: studentIds[p.name], n: p.own || p.pages.length }));
  const extra = segs.slice(want.length);
  ok(`Chia đúng ${PAPERS.length} bài khớp tên từng em + trang của em ngoài lớp để trống`,
    segs.length === want.length + 1 && want.every((w, i) => segs[i].student_id === w.id && segs[i].pages.length === w.n)
    && extra[0].student_id === null && extra[0].pages.length === 1,
    JSON.stringify(segs.map((sg) => ({ hs: sg.student_id, ai_doc: sg.name_read, trang: sg.pages }))));

  const confirmRes = await req('POST', `/class-split/${jobId}/confirm`, {
    token,
    json: { assign: segs.filter((sg) => sg.student_id).map((sg) => ({ student_id: sg.student_id, pages: sg.pages })) },
  });
  ok(`Xác nhận → tạo ${want.length} bài nộp`, confirmRes.status === 200 && confirmRes.data?.created === want.length, `${confirmRes.status} ${JSON.stringify(confirmRes.data)}`);

  // Chờ AI chấm xong cả lớp + vẽ bút đỏ (≤ 20 phút)
  const t0 = Date.now();
  let subs = [];
  while (Date.now() - t0 < 40 * 60e3) { // chấm bài tập lớp chạy theo lô Batch API (rẻ 50%, ~10 phút/bài)
    subs = ((await req('GET', `/homework/${hwId}`, { token })).data?.submissions || []).filter((x) => want.some((w) => w.id === x.student_id));
    const doneN = subs.filter((x) => x.grading_status === 'done' || x.grading_status === 'failed').length;
    process.stdout.write(`  … AI đã chấm ${doneN}/${want.length} (${Math.round((Date.now() - t0) / 1000)}s)   `);
    if (doneN === want.length) break;
    await new Promise((r) => setTimeout(r, 10000));
  }
  console.log('');
  const ORIGIN = BASE.replace(/\/api$/, '');
  const rows = [];
  for (const p of PAPERS) {
    const sid = studentIds[p.name];
    const sub = subs.find((x) => x.student_id === sid);
    const files = sub?.files ? JSON.parse(sub.files) : [];
    const marked = sub?.marked_files ? JSON.parse(sub.marked_files) : [];
    ok(`${p.name}: đúng ${p.own || p.pages.length} trang, AI chấm xong, có điểm`, files.length === (p.own || p.pages.length) && sub?.grading_status === 'done' && typeof sub?.score === 'number', `trang=${files.length} status=${sub?.grading_status} điểm=${sub?.score} ${sub?.grading_error || ''}`);
    ok(`${p.name}: có ảnh bút đỏ AI sửa (${marked.length} trang)`, marked.length > 0);
    for (const [i, fn] of marked.entries()) {
      const r = await fetch(`${ORIGIN}/uploads/submissions/${fn}`, { headers: { Authorization: `Bearer ${token}` } });
      if (r.ok) fs.writeFileSync(path.join(OUT, `${p.file.replace('.pdf', '')}-trang${i + 1}.jpg`), Buffer.from(await r.arrayBuffer()));
    }
    rows.push({ hoc_sinh: p.name, ai: sub?.score ?? '-', gv_cham_tay: TEACHER_SCORES[p.file] ?? '-', so_trang_but_do: marked.length });
  }
  console.table(rows);
  console.log(`Ảnh bút đỏ + file ghép cả lớp: ${OUT}`);
}

(async () => {
  runOfflineTests();
  if (process.env.LIVE === '1') {
    await runLiveTests();
  }
  console.log(`\nKết quả: ${pass} đạt, ${fail} lỗi\n`);
  process.exit(fail ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
