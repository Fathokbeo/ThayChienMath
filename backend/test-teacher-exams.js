// Test giáo viên đăng đề cho khách như admin (cần server demo đang chạy: API_BASE, SEED_DEMO=1).
const BASE = process.env.API_BASE || 'http://localhost:5100/api';
let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else fail++; console.log(`  ${cond ? '✅' : '❌'} ${name}${extra ? '  → ' + extra : ''}`); };
async function req(method, p, { token, json, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (json) headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + p, { method, headers, body: json ? JSON.stringify(json) : form });
  let data = null; try { data = await r.json(); } catch { /* không phải JSON */ }
  return { status: r.status, data };
}
const fd = (o) => { const f = new FormData(); Object.entries(o).forEach(([k, v]) => f.append(k, v)); return f; };
const pdf = () => new File([Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')], 'de.pdf', { type: 'application/pdf' });
const login = async (username, password) => (await req('POST', '/auth/login', { json: { username, password } })).data?.token;

(async () => {
  const stamp = Date.now().toString(36);
  const admin = await login('admin', 'admin123');
  const teacher = await login('thaychien', '123456');
  const mk = async (role) => { const username = `${role}${stamp}`; const r = await req('POST', '/admin/users', { token: admin, json: { username, password: 'matkhau123', full_name: `Thử ${role}`, role } }); return { id: r.data?.id, token: await login(username, 'matkhau123') }; };
  const other = await mk('teacher');
  const student = (await req('POST', '/auth/register', { json: { full_name: 'Khach', email: `gv${stamp}@test.vn`, password: 'matkhau123' } })).data?.token;
  ok('đăng nhập đủ vai trò', !!(admin && teacher && other.token && student));
  const site = '/admin/site';

  const aId = (await req('POST', `${site}/exams`, { token: admin, form: fd({ title: `Đề admin ${stamp}`, grade: '9', pdf: pdf() }) })).data.id;
  let r = await req('POST', `${site}/exams`, { token: teacher, form: fd({ title: `Đề giáo viên ${stamp}`, grade: '9', category: 'Đề HK1', pdf: pdf(), pdf_access: 'guest,account' }) });
  const tId = r.data?.id;
  ok('giáo viên đăng được đề', r.status === 201 && tId > 0, `${r.status}`);
  r = await req('GET', `/public/exams/${tId}`);
  ok('khách xem được đề giáo viên đăng, tải được PDF', r.status === 200 && r.data.access.pdf.allowed === true);
  ok('trang công khai không lộ người đăng', !('created_by' in r.data) && !('created_by_name' in r.data));
  r = await req('GET', `${site}/exams`, { token: teacher });
  ok('giáo viên chỉ thấy đề mình đăng', r.data.length === 1 && r.data[0].id === tId, `${r.data.length} đề`);
  r = await req('GET', `${site}/exam-meta`, { token: teacher });
  ok('số đề trên menu chỉ đếm đề của giáo viên', r.status === 200 && JSON.stringify(r.data.counts) === '{"9":{"Đề HK1":1}}', JSON.stringify(r.data.counts));
  r = await req('GET', `${site}/exams`, { token: admin });
  ok('admin thấy mọi đề kèm tên người đăng', r.data.some((e) => e.id === aId) && !!r.data.find((e) => e.id === tId)?.created_by_name);

  r = await req('PUT', `${site}/exams/${tId}`, { token: teacher, form: fd({ title: `Đã sửa ${stamp}`, active: '0' }) });
  ok('giáo viên sửa / ẩn đề của mình', r.status === 200 && (await req('GET', `/public/exams/${tId}`)).status === 404);
  ok('giáo viên không sửa được đề của admin', (await req('PUT', `${site}/exams/${aId}`, { token: teacher, form: fd({ title: 'x', pdf: pdf() }) })).status === 403);
  ok('giáo viên không xóa được đề của admin', (await req('DELETE', `${site}/exams/${aId}`, { token: teacher })).status === 403);
  ok('giáo viên khác không sửa, không xóa được', (await req('PUT', `${site}/exams/${tId}`, { token: other.token, form: fd({ title: 'x' }) })).status === 403
    && (await req('DELETE', `${site}/exams/${tId}`, { token: other.token })).status === 403 && (await req('GET', `${site}/exams`, { token: other.token })).data.length === 0);
  r = (await req('GET', `${site}/exams`, { token: admin })).data.find((e) => e.id === aId);
  ok('đề của admin còn nguyên', r?.title === `Đề admin ${stamp}` && !!r.pdf_file);
  ok('admin sửa được đề của giáo viên', (await req('PUT', `${site}/exams/${tId}`, { token: admin, form: fd({ active: '1' }) })).status === 200);
  ok('admin sửa xong đề vẫn thuộc giáo viên', (await req('GET', `${site}/exams`, { token: teacher })).data[0]?.id === tId);

  // Các mục quản trị khác vẫn chỉ dành cho admin
  const blocked = [['PUT', '/exam-meta'], ['GET', '/payments'], ['PUT', '/payments/config'], ['POST', '/payments/webhook-key'], ['GET', '/registrations'], ['GET', '/slots'], ['PUT', '/registration-form'], ['POST', '/payments/orders/1/confirm']];
  const st = await Promise.all(blocked.map(async ([m, p]) => (await req(m, site + p, { token: teacher, ...(m === 'GET' ? {} : { json: {} }) })).status));
  ok('mục khác vẫn chặn giáo viên', st.every((s) => s === 403), st.join(','));
  ok('tài khoản khách và người chưa đăng nhập không đăng được đề', (await req('POST', `${site}/exams`, { token: student, form: fd({ title: 'x', pdf: pdf() }) })).status === 403
    && (await req('GET', `${site}/exams`)).status === 401);

  // Xóa tài khoản giáo viên → đề vẫn còn, chuyển về trung tâm
  const oId = (await req('POST', `${site}/exams`, { token: other.token, form: fd({ title: `Đề GV2 ${stamp}`, pdf: pdf() }) })).data?.id;
  r = await req('DELETE', `/admin/users/${other.id}`, { token: admin });
  const left = (await req('GET', `${site}/exams`, { token: admin })).data.find((e) => e.id === oId);
  ok('xóa tài khoản giáo viên thì đề vẫn còn', r.status === 200 && !!left, `${r.status} · created_by=${left?.created_by}`);
  ok('giáo viên xóa được đề của mình', (await req('DELETE', `${site}/exams/${tId}`, { token: teacher })).status === 200);
  for (const id of [aId, oId]) await req('DELETE', `${site}/exams/${id}`, { token: admin });

  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('LỖI', e); process.exit(1); });
