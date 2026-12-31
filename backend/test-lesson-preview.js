/**
 * Bản xem trên web của file Word / PowerPoint trong bài học online. Chạy với máy chủ thử (DB riêng):
 *   API_BASE=http://localhost:5141/api node test-lesson-preview.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
const { findSoffice } = require('./src/services/wordToPdf');
const BASE = process.env.API_BASE || 'http://localhost:5141/api';
const ROOT = BASE.replace(/\/api$/, '');
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? '✅' : '❌'} ${name}${extra ? `  → ${extra}` : ''}`); };
async function req(method, url, { token, json, form } = {}) {
  const headers = {}; let body = form;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const r = await fetch(BASE + url, { method, headers, body });
  const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}
const get = async (dir, name, token) => {
  const r = await fetch(`${ROOT}/uploads/${dir}/${name}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: r.status, type: r.headers.get('content-type') || '', cache: r.headers.get('cache-control') || '', head: Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString('latin1') };
};
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

(async () => {
  console.log('\n═══ TEST XEM FILE BÀI HỌC TRÊN WEB ═══\n');
  if (!findSoffice()) { console.log('Bỏ qua: máy chưa cài LibreOffice'); return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xem-bai-'));
  fs.writeFileSync(path.join(tmp, 'bai.html'), '<meta charset="utf-8"><h1>Phân số bằng nhau</h1><p>Ví dụ: 1/2 = 2/4</p>');
  execFileSync(findSoffice(), ['--headless', `-env:UserInstallation=${pathToFileURL(path.join(tmp, 'p')).href}`, '--convert-to', 'docx:MS Word 2007 XML', '--outdir', tmp, path.join(tmp, 'bai.html')], { windowsHide: true });
  const docx = fs.readFileSync(path.join(tmp, 'bai.docx'));
  fs.rmSync(tmp, { recursive: true, force: true });

  const s = Date.now();
  const admin = (await req('POST', '/auth/login', { json: { username: 'admin', password: 'admin123' } })).data.token;
  const mk = async (u) => {
    await req('POST', '/admin/users', { token: admin, json: { username: u, password: 'matkhau123', full_name: `GV ${u}`, role: 'teacher' } });
    return (await req('POST', '/auth/login', { json: { username: u, password: 'matkhau123' } })).data.token;
  };
  const T = await mk(`gvxem${s}`); const T2 = await mk(`gvla${s}`);
  const co = (await req('POST', '/teacher/courses', { token: T, json: { title: `Xem file ${s}`, course_type: 'online', show_on_home: false } })).data.id;
  const cid = (await req('GET', '/teacher/my-courses', { token: T })).data.find((c) => c.id === co).online_class_id;
  const stu = async (n, cls) => {
    const username = `hsxem${n}${s}`;
    if (cls) await req('POST', `/teacher/classes/${cls}/students`, { token: T, json: { username, password: 'matkhau123', full_name: `Học Sinh ${n}` } });
    return (await req('POST', '/auth/login', { json: { username, password: 'matkhau123', portal: 'student' } })).data.token;
  };
  const S = await stu('a', cid);
  const co2 = (await req('POST', '/teacher/courses', { token: T, json: { title: `Khóa khác ${s}`, course_type: 'online', show_on_home: false } })).data.id;
  const cid2 = (await req('GET', '/teacher/my-courses', { token: T })).data.find((c) => c.id === co2).online_class_id;
  const S2 = await stu('b', cid2);
  ok('chuẩn bị tài khoản', !!T && !!T2 && !!S && !!S2);

  const les = (await req('POST', `/teacher/classes/${cid}/lessons`, { token: T, json: { title: 'Bài 1' } })).data.id;
  const f = new FormData();
  f.append('files', new File([docx], 'Bài 1.docx', { type: DOCX }));
  f.append('files', new File([Buffer.from('504b030414000600', 'hex')], 'hỏng.docx', { type: DOCX }));
  f.append('files', new File([Buffer.from('%PDF-1.4')], 'x.pdf', { type: 'application/pdf' }));
  const at = (await req('POST', `/teacher/lessons/${les}/attachments`, { token: T, form: f })).data.attachments;
  const [good, broken, pdf] = at.map((a) => a.file);

  const many = await Promise.all([S, S, T, admin].map((t) => get('lesson-preview', good, t)));
  ok('học sinh, giáo viên, admin mở cùng lúc đều xem được PDF', many.every((r) => r.status === 200 && r.head === '%PDF' && /pdf/.test(r.type)), JSON.stringify(many));
  ok('không cho proxy lưu chung', many[0].cache.includes('private'));
  ok('tải về vẫn là file Word gốc', (await get('lessons', good, S)).head.startsWith('PK'));
  ok('chưa đăng nhập → 401', (await get('lesson-preview', good)).status === 401);
  ok('học sinh khóa khác → 403', (await get('lesson-preview', good, S2)).status === 403);
  ok('giáo viên khác → 403', (await get('lesson-preview', good, T2)).status === 403);
  ok('gọi thẳng tên file PDF đã cất → không lộ', (await get('lesson-preview', `${good}.pdf`, S2)).status === 404);
  ok('file hỏng → báo lỗi 400, không treo', (await get('lesson-preview', broken, S)).status === 400);
  ok('PDF không cần bản xem → 404', (await get('lesson-preview', pdf, S)).status === 404);
  const cached = path.join(__dirname, 'uploads/lesson-preview', `${good}.pdf`);
  ok('có bản xem cất sẵn', fs.existsSync(cached));
  await req('DELETE', `/teacher/lessons/${les}/attachments/${good}`, { token: T });
  ok('xóa file → bản xem xóa theo', !fs.existsSync(cached) && (await get('lesson-preview', good, T)).status === 404);

  await req('DELETE', `/teacher/courses/${co}`, { token: T }); await req('DELETE', `/teacher/courses/${co2}`, { token: T });
  console.log(`\nKết quả: ${pass} đạt, ${fail} lỗi\n`);
  process.exit(fail ? 1 : 0);
})();
