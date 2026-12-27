// Test: tải file PowerPoint (.ppt/.pptx) ở các ô vốn nhận Word (đề, đáp án để AI chấm; bản tải về của Đề thi)
// Chạy khi server đang chạy với SEED_DEMO=1: API_BASE=http://localhost:5141/api node test-ppt-upload.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
const { PDFParse } = require('pdf-parse');
const { findSoffice } = require('./src/services/wordToPdf');

const BASE = process.env.API_BASE || 'http://localhost:5100/api';
const MIME = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
};
let pass = 0; let fail = 0;
const ok = (name, cond, detail = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`); } else { fail++; console.log(`  ❌ ${name} → ${detail}`); } };

async function req(method, url, { token, json, form } = {}) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (json) headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + url, { method, headers, body: json ? JSON.stringify(json) : form });
  const t = await r.text();
  let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}
const formOf = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };

// PDF tối giản, mỗi dòng chữ một trang ngang
function makePdf(texts) {
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${texts.length}/Kids[${texts.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}]>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  texts.forEach((t, i) => {
    const s = `BT /F1 32 Tf 60 200 Td (${t}) Tj ET`;
    objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 720 405]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`, `<</Length ${s.length}>>\nstream\n${s}\nendstream`);
  });
  let out = '%PDF-1.4\n'; const pos = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const x = out.length;
  return `${out}xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
}

(async () => {
  console.log('\n═══ TEST TẢI LÊN FILE POWERPOINT ═══\n');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'test-ppt-'));
  try {
    // Tạo .pptx và .ppt thật (2 trang chiếu) từ một file PDF
    fs.writeFileSync(path.join(tmp, 'mau.pdf'), makePdf(['De kiem tra: x + 1 = 3', 'Dap an: x = 2']));
    const buf = {};
    for (const ext of ['pptx', 'ppt']) {
      execFileSync(findSoffice(), ['--headless', '--norestore', `-env:UserInstallation=${pathToFileURL(path.join(tmp, 'prof')).href}`,
        '--infilter=impress_pdf_import', '--convert-to', ext, '--outdir', tmp, path.join(tmp, 'mau.pdf')], { timeout: 120000, windowsHide: true });
      buf[ext] = fs.readFileSync(path.join(tmp, `mau.${ext}`));
    }
    const file = (ext, name) => new File([buf[ext]], name, { type: MIME[ext] });

    const token = (await req('POST', '/auth/login', { json: { username: 'admin', password: 'admin123', portal: 'teacher' } })).data.token;
    const teacher = (await req('POST', '/auth/login', { json: { username: 'thaychien', password: '123456', portal: 'teacher' } })).data.token;

    // Chấm thử: đề .ppt + đáp án .pptx → PDF đủ 2 trang
    let r = await req('POST', '/trial/assignments', { token, form: formOf({ title: 'Đề PowerPoint', max_score: '10', pdf: file('ppt', 'de.ppt'), answer: file('pptx', 'dap-an.pptx') }) });
    ok('(a) Chấm thử nhận .ppt/.pptx, tên đổi thành .pdf', r.status === 201 && r.data.pdf_name === 'de.pdf' && r.data.answer_name === 'dap-an.pdf', `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
    if (r.status === 201) {
      const pages = [];
      for (const f of [r.data.pdf_file, r.data.answer_file]) pages.push((await new PDFParse({ data: fs.readFileSync(path.join(__dirname, 'uploads/trial', f)) }).getText()).total);
      ok('(b) Đủ số trang chiếu sau khi đổi', pages.join() === '2,2', pages.join());
      await req('DELETE', `/trial/assignments/${r.data.id}`, { token });
    }

    // Bài tập lớp
    const cls = (await req('GET', '/teacher/classes', { token: teacher })).data[0];
    r = await req('POST', `/classes/${cls.id}/homework`, { token: teacher, form: formOf({ title: 'BT PowerPoint', pdf_file: file('pptx', 'bai.pptx') }) });
    ok('(c) Bài tập lớp nhận .pptx', r.status === 201, `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
    if (r.data?.id) await req('DELETE', `/homework/${r.data.id}`, { token: teacher });

    // File giả: 400, không để lại file rác
    const before = fs.readdirSync(path.join(__dirname, 'uploads/trial')).length;
    r = await req('POST', '/trial/assignments', { token, form: formOf({ title: 'Giả', max_score: '10', answer: new File(['khong phai powerpoint'], 'gia.pptx', { type: MIME.pptx }) }) });
    ok('(d) .txt đổi tên .pptx → 400, không còn file rác', r.status === 400 && fs.readdirSync(path.join(__dirname, 'uploads/trial')).length === before, `${r.status} ${JSON.stringify(r.data)}`);

    // Đề thi: giữ nguyên PowerPoint để tải về
    r = await req('POST', '/admin/site/exams', { token, form: formOf({ title: 'Bài giảng PowerPoint', docx_access: 'guest,account', docx: file('pptx', 'bai.pptx') }) });
    const id = r.data?.id;
    ok('(e) Đề thi nhận .pptx', !!id, `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
    if (id) {
      const pub = (await req('GET', `/public/exams/${id}`)).data;
      const row = (await req('GET', '/public/exams')).data.find((x) => x.id === id);
      ok('(f) Trang khách biết bản tải về là PowerPoint', pub.has_docx === true && pub.docx_is_ppt === true && row.docx_is_ppt === 1);
      const dl = await fetch(`${BASE}/public/exams/${id}/file/docx`);
      ok('(g) Khách tải về đúng file .pptx', dl.status === 200 && /\.pptx/.test(dl.headers.get('content-disposition') || '') && Buffer.from(await dl.arrayBuffer()).equals(buf.pptx), String(dl.status));
      await req('DELETE', `/admin/site/exams/${id}`, { token });
    }
  } catch (e) { ok('Chạy trọn bài test', false, e.stack); }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\nKết quả: ${pass} đạt, ${fail} lỗi\n`);
  process.exit(fail ? 1 : 0);
})();
