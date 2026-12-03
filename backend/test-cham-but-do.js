/**
 * Test CHẠY THẬT (có gọi AI, tốn tiền): chấm bút đỏ APLUS trên bộ bài mẫu backend/demo/files, qua mục "Chấm bài" dùng thử.
 * 2 bài: Toán 6 HK2 (TN + tự luận + vẽ hình) và hình học tam giác đồng dạng — đủ để xem AI đã sửa bút đỏ trên bài chưa.
 * Mỗi bài: chờ AI chấm xong → kiểm có điểm, có ảnh bút đỏ (marked_files) + nét vector (marks.by = 'ai'),
 * so điểm với điểm giáo viên chấm tay (demo/grading.json), tải ảnh bút đỏ về thư mục OUT để xem.
 * Chạy: API_BASE=http://localhost:5101/api OUT=<thư mục> node test-cham-but-do.js [tên-kiểu ...]
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const BASE = process.env.API_BASE || 'http://localhost:5101/api';
const ORIGIN = BASE.replace(/\/api$/, '');
const OUT = path.resolve(process.env.OUT || path.join(__dirname, 'test-tmp', 'but-do'));
const DEMO = path.join(__dirname, 'demo', 'files');
const TEACHER = require('./demo/grading.json');
const ONLY = process.argv.slice(2);

let pass = 0; let fail = 0;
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
const file = (p, name = path.basename(p)) => new File([fs.readFileSync(p)], name, { type: /\.pdf$/i.test(name) ? 'application/pdf' : 'image/jpeg' });
const fd = (obj) => { const f = new FormData(); for (const [k, v] of Object.entries(obj)) (Array.isArray(v) ? v : [v]).forEach((x) => f.append(k, x)); return f; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// PDF nhiều trang → các ảnh JPEG (trang rotIdx bị xoay 90° như chụp ngang)
async function pdfToJpegs(pdfPath, rotIdx = 0) {
  const { PDFParse } = require('pdf-parse');
  const parser = new PDFParse({ data: fs.readFileSync(pdfPath) });
  try {
    const r = await parser.getScreenshot({ desiredWidth: 1200, imageDataUrl: false, imageBuffer: true });
    const out = [];
    for (const [i, p] of r.pages.entries()) {
      let img = sharp(Buffer.from(p.data)).flatten({ background: '#fff' });
      if (i === rotIdx) img = img.rotate(90);
      const f = path.join(OUT, `anh-${path.basename(pdfPath, '.pdf')}-${i + 1}.jpg`);
      await img.jpeg({ quality: 80 }).toFile(f);
      out.push(f);
    }
    return out;
  } finally { await parser.destroy().catch(() => {}); }
}

const CASES = [
  { key: 'lop6', title: 'Toán 6 HK2 (TN + tự luận + vẽ hình)', de: 'de-toan6-hk2-de.pdf', da: 'de-toan6-hk2.pdf', subs: ['bai-lop6-a.pdf'] },
  { key: 'hinh', title: 'Ôn tập tam giác đồng dạng (hình học)', de: 'tam-giac-dong-dang-de.pdf', da: 'tam-giac-dong-dang-dap-an.pdf', subs: ['bai-tgdd-3.pdf'] },
].filter((c) => !ONLY.length || ONLY.includes(c.key));

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  console.log(`\n═══ TEST CHẤM BÚT ĐỎ APLUS (chạy thật) — ${BASE} ═══\nẢnh bút đỏ lưu ở: ${OUT}\n`);
  const admin = (await req('POST', '/auth/login', { json: { username: 'admin', password: 'admin123' } })).data.token;
  ok('admin đăng nhập', !!admin);
  const st = await req('GET', '/trial/status', { token: admin });
  ok('AI đang bật', st.data.ai_ready === true, JSON.stringify(st.data));
  if (!admin || !st.data.ai_ready) process.exit(1);

  // Học sinh: 1 em / 1 bài
  const nSubs = CASES.reduce((s, c) => s + c.subs.length, 0);
  const stamp = new Date().toISOString().slice(11, 19);
  const names = Array.from({ length: nSubs }, (_, i) => `HS test ${stamp} #${i + 1}`);
  const students = (await req('POST', '/trial/students', { token: admin, json: { names } })).data.filter((s) => names.includes(s.full_name));
  ok(`tạo ${nSubs} học sinh`, students.length === nSubs);

  const jobs = [];
  let k = 0;
  for (const c of CASES) {
    const r = await req('POST', '/trial/assignments', { token: admin, form: fd({ title: `[test] ${c.title}`, max_score: '10', note: c.note || '', pdf: file(path.join(DEMO, c.de)), answer: file(path.join(DEMO, c.da), `dap-an-${c.da}`) }) });
    ok(`tạo đề: ${c.title}`, r.status === 201, r.status !== 201 ? JSON.stringify(r.data) : '');
    if (r.status !== 201) continue;
    for (const s of c.subs) {
      const stu = students[k++];
      const files = typeof s === 'string' ? [file(path.join(DEMO, s))] : (await pdfToJpegs(path.join(DEMO, s.images), 0)).map((f) => file(f));
      const label = typeof s === 'string' ? s : `${s.images} (ảnh)`;
      const sub = await req('POST', `/trial/assignments/${r.data.id}/submissions`, { token: admin, form: fd({ student_id: String(stu.id), files }) });
      if (!sub.data?.id) { ok(`nộp ${label}`, false, JSON.stringify(sub.data)); continue; }
      const g = await req('POST', `/trial/submissions/${sub.data.id}/grade-ai`, { token: admin });
      ok(`bấm AI chấm: ${label}`, g.status === 200, g.status !== 200 ? JSON.stringify(g.data) : '');
      jobs.push({ c, label, src: typeof s === 'string' ? s : s.images, asgId: r.data.id, subId: sub.data.id });
    }
  }

  // Chờ chấm xong (tối đa 20 phút)
  const t0 = Date.now();
  const done = new Map();
  while (done.size < jobs.length && Date.now() - t0 < 20 * 60e3) {
    await sleep(10000);
    for (const j of jobs) {
      if (done.has(j.subId)) continue;
      const list = (await req('GET', `/trial/assignments/${j.asgId}/submissions`, { token: admin })).data;
      const s = list.find((x) => x.id === j.subId);
      if (s && (s.grading_status === 'done' || s.grading_status === 'failed')) done.set(j.subId, s);
    }
    process.stdout.write(`\r  … đã chấm ${done.size}/${jobs.length} (${Math.round((Date.now() - t0) / 1000)}s)   `);
  }
  console.log('\n');

  const rows = [];
  for (const j of jobs) {
    const s = done.get(j.subId);
    console.log(`── ${j.c.title} — ${j.label}`);
    if (!s) { ok('chấm xong trong 20 phút', false); continue; }
    ok('AI chấm xong', s.grading_status === 'done', s.grading_error || '');
    if (s.grading_status !== 'done') continue;
    const teacher = TEACHER[j.src]?.score;
    ok(`có điểm ${s.score}/10${teacher != null ? ` (GV chấm tay: ${teacher})` : ''}`, typeof s.score === 'number');
    ok('có lời phê', !!s.feedback, (s.feedback || '').slice(0, 160));
    const m = (await req('GET', `/trial/submissions/${j.subId}/marks`, { token: admin })).data;
    const items = (m.marks?.pages || []).flat();
    ok('có ảnh bút đỏ (marked_files)', m.marked_files?.length > 0, `${m.marked_files?.length || 0} trang`);
    ok('nét bút đỏ do AI (marks.by = ai)', m.marks?.by === 'ai' && items.length > 0, `${items.length} nét`);
    ok('trang 1 có điểm tổng', (m.marks?.pages?.[0] || []).some((it) => it.t === 'text' && it.s >= 0.05));
    const texts = items.filter((it) => it.t === 'text').map((it) => it.text);
    ok('có ghi "đ …" ở ý đúng', texts.some((t) => /^đ /.test(t)), texts.slice(0, 12).join(' | '));
    if (j.c.check) { const r = j.c.check(s); ok('ghi chú cho AI được ưu tiên', r.cond, r.extra); }
    for (const [i, f] of (m.marked_files || []).entries()) {
      const res = await fetch(`${ORIGIN}/uploads/trial/${f}`, { headers: { Authorization: `Bearer ${admin}` } });
      if (res.ok) fs.writeFileSync(path.join(OUT, `${j.c.key}-${path.basename(j.src, '.pdf')}-trang${i + 1}.jpg`), Buffer.from(await res.arrayBuffer()));
    }
    rows.push({ kieu: j.c.key, bai: j.label, ai: s.score, gv: teacher ?? '-', lech: teacher != null ? Math.round((s.score - teacher) * 100) / 100 : '-' });
  }
  console.log('\nĐiểm AI so với giáo viên chấm tay:');
  console.table(rows);
  console.log(`\nKết quả: ${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
