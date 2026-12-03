// Test: tải file Word (.docx) cho ĐỀ BÀI TẬP & ĐÁP ÁN (bài tập lớp + Chấm bài dùng thử)
// Chạy khi server đang chạy với SEED_DEMO=1: API_BASE=http://localhost:5141/api node test-word-upload.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
const { findSoffice, convertWordToPdf } = require('./src/services/wordToPdf');

const BASE = process.env.API_BASE || 'http://localhost:5100/api';
const ORIGIN = BASE.replace(/\/api\/?$/, '');
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} → ${detail}`); }
};

async function req(method, url, { token, json, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;
  const r = await fetch(BASE + url, { method, headers, body });
  const t = await r.text();
  let data;
  try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}

const login = async (username, password, portal) =>
  (await req('POST', '/auth/login', { json: { username, password, portal } })).data.token;

function listDir(dir) {
  try { return new Set(fs.readdirSync(dir)); } catch { return new Set(); }
}

// Tạo file .docx thật từ HTML tiếng Việt + công thức đơn giản bằng chính soffice
function makeSampleDocx(tmpDir, name, html) {
  const soffice = findSoffice();
  if (!soffice) throw new Error('Không tìm thấy LibreOffice (soffice)');
  const htmlPath = path.join(tmpDir, `${name}.html`);
  const profileDir = path.join(tmpDir, `prof-${name}`);
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(htmlPath, `<!doctype html><html><head><meta charset="utf-8"></head><body>${html}</body></html>`, 'utf8');
  execFileSync(soffice, [
    '--headless',
    '--norestore',
    `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
    '--infilter=HTML (StarWriter)',
    '--convert-to', 'docx',
    '--outdir', tmpDir,
    htmlPath,
  ], { timeout: 120000, windowsHide: true });
  const docxPath = path.join(tmpDir, `${name}.docx`);
  if (!fs.existsSync(docxPath)) throw new Error(`Không tạo được ${docxPath}`);
  return docxPath;
}

(async () => {
  console.log('\n═══ TEST TẢI LÊN FILE WORD → PDF ═══\n');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-word-upload-'));
  let createdTrialId = null;

  try {
    const sampleDocx = makeSampleDocx(
      tmpDir,
      'de-toan-9',
      '<h1>Đề kiểm tra Toán 9</h1><p>Câu 1: Giải phương trình x<sup>2</sup> − 5x + 6 = 0.</p><p>Câu 2: Tính giá trị biểu thức A = √9 + 1/2.</p>'
    );
    const answerDocx = makeSampleDocx(
      tmpDir,
      'dap-an-toan-9',
      '<h1>Đáp án Toán 9</h1><p>Câu 1: x = 2 hoặc x = 3 (5 điểm).</p><p>Câu 2: A = 3 + 0,5 = 3,5 (5 điểm).</p>'
    );

    // (a) Gọi trực tiếp convertWordToPdf → file PDF bắt đầu %PDF
    const directOutDir = path.join(tmpDir, 'direct-pdf');
    const directPdf = await convertWordToPdf(sampleDocx, directOutDir);
    const directHead = fs.existsSync(directPdf) ? fs.readFileSync(directPdf).slice(0, 4).toString('ascii') : '';
    ok('(a) convertWordToPdf trực tiếp → file PDF bắt đầu %PDF', directHead === '%PDF', `path=${directPdf} head=${JSON.stringify(directHead)}`);

    // Đăng nhập admin & giáo viên demo
    const admin = await login('admin', 'admin123', 'teacher');
    const teacher = await login('thaychien', '123456', 'teacher');
    ok('Đăng nhập admin + giáo viên demo', !!admin && !!teacher, `admin=${!!admin} teacher=${!!teacher}`);

    // (b) Tạo đề dùng thử POST /trial/assignments với pdf=.docx và answer=.docx → 201, tải lại file đề là PDF
    const trialForm = new FormData();
    trialForm.append('title', 'Đề Word dùng thử');
    trialForm.append('max_score', '10');
    trialForm.append('pdf', new File([fs.readFileSync(sampleDocx)], 'de-thu-tieng-viet.docx', { type: DOCX_MIME }));
    trialForm.append('answer', new File([fs.readFileSync(answerDocx)], 'dap-an-thu.docx', { type: DOCX_MIME }));
    const tr = await req('POST', '/trial/assignments', { token: admin, form: trialForm });
    createdTrialId = tr.data?.id || null;
    ok('(b1) POST /trial/assignments với .docx → 201', tr.status === 201, `${tr.status} ${JSON.stringify(tr.data).slice(0, 160)}`);
    ok('(b2) Tên file đề & đáp án đổi đuôi .pdf', /\.pdf$/i.test(tr.data?.pdf_name || '') && /\.pdf$/i.test(tr.data?.answer_name || ''), `${tr.data?.pdf_name} | ${tr.data?.answer_name}`);

    if (tr.data?.pdf_file) {
      const dl = await fetch(`${ORIGIN}/uploads/trial/${tr.data.pdf_file}`, { headers: { Authorization: `Bearer ${admin}` } });
      const buf = Buffer.from(await dl.arrayBuffer());
      ok('(b3) Tải lại file đề dùng thử qua API → là PDF (%PDF)', dl.status === 200 && buf.slice(0, 4).toString('ascii') === '%PDF', `status=${dl.status} head=${buf.slice(0, 8).toString('ascii')}`);
    } else {
      ok('(b3) Tải lại file đề dùng thử qua API → là PDF (%PDF)', false, 'không có pdf_file');
    }

    // (c) Tạo bài tập lớp POST /classes/:id/homework với pdf_file .docx → 201, pdf_name kết thúc .pdf
    const classes = (await req('GET', '/teacher/classes', { token: teacher })).data;
    const cls = Array.isArray(classes) ? classes[0] : null;
    const hwForm = new FormData();
    hwForm.append('title', 'Bài tập Word chuyển PDF');
    hwForm.append('pdf_file', new File([fs.readFileSync(sampleDocx)], 'de-bai-tap-lop.docx', { type: DOCX_MIME }));
    const hwRes = await req('POST', `/classes/${cls.id}/homework`, { token: teacher, form: hwForm });
    ok('(c1) POST /classes/:id/homework với .docx → 201', hwRes.status === 201, `${hwRes.status} ${JSON.stringify(hwRes.data).slice(0, 160)}`);
    const hwDetail = hwRes.data?.id ? (await req('GET', `/homework/${hwRes.data.id}`, { token: teacher })).data : null;
    const hwObj = hwDetail?.homework || hwDetail;
    ok('(c2) Bài tập lưu pdf_name & pdf_file kết thúc .pdf', /\.pdf$/i.test(hwObj?.pdf_name || '') && /\.pdf$/i.test(hwObj?.pdf_file || ''), `pdf_name=${hwObj?.pdf_name} pdf_file=${hwObj?.pdf_file}`);

    // (d) File .txt đổi tên .docx (không phải Word thật) → 400, không còn file rác trong uploads
    const hwUploadDir = path.join(__dirname, 'uploads/homework');
    const trialUploadDir = path.join(__dirname, 'uploads/trial');
    const beforeHw = listDir(hwUploadDir);
    const beforeTrial = listDir(trialUploadDir);

    const fakeBuf = Buffer.from('Day chi la file text gia danh Word', 'utf8');
    const badHwForm = new FormData();
    badHwForm.append('title', 'Bài tập Word giả');
    badHwForm.append('pdf_file', new File([fakeBuf], 'gia-word.docx', { type: DOCX_MIME }));
    const badHwRes = await req('POST', `/classes/${cls.id}/homework`, { token: teacher, form: badHwForm });
    const afterHw = listDir(hwUploadDir);
    const leakedHw = [...afterHw].filter((f) => !beforeHw.has(f));
    ok('(d1) File .txt đổi tên .docx (homework) → 400', badHwRes.status === 400, `${badHwRes.status} ${JSON.stringify(badHwRes.data)}`);
    ok('(d2) Không còn file rác trong uploads/homework', leakedHw.length === 0, `leaked=${leakedHw.join(',')}`);

    const badTrialForm = new FormData();
    badTrialForm.append('title', 'Đề thử Word giả');
    badTrialForm.append('pdf', new File([fs.readFileSync(sampleDocx)], 'de-that.docx', { type: DOCX_MIME }));
    badTrialForm.append('answer', new File([fakeBuf], 'dap-an-gia.docx', { type: DOCX_MIME }));
    const badTrialRes = await req('POST', '/trial/assignments', { token: admin, form: badTrialForm });
    const afterTrial = listDir(trialUploadDir);
    const leakedTrial = [...afterTrial].filter((f) => !beforeTrial.has(f));
    ok('(d3) File .txt đổi tên .docx (trial, kèm 1 file thật) → 400', badTrialRes.status === 400, `${badTrialRes.status} ${JSON.stringify(badTrialRes.data)}`);
    ok('(d4) Không còn file rác trong uploads/trial', leakedTrial.length === 0, `leaked=${leakedTrial.join(',')}`);

    // Dọn đề dùng thử vừa tạo trong test
    if (createdTrialId) {
      await req('DELETE', `/trial/assignments/${createdTrialId}`, { token: admin });
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  console.log(`\nKết quả: ${pass} đạt, ${fail} lỗi\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  console.log(`\nKết quả: ${pass} đạt, ${fail + 1} lỗi\n`);
  process.exit(1);
});
