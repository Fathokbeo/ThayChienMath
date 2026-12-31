/**
 * Test hợp đồng .delegate/commerce-contract.md: giá VIP cho file đề, admin chỉnh VIP từng người, bán khóa học qua QR
 * + tự xếp lớp, trang quản lý tài khoản. Chạy với máy chủ thử (DB riêng):
 *   API_BASE=http://localhost:5103/api node test-commerce.js
 */
const BASE = process.env.API_BASE || 'http://localhost:5103/api';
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
const fd = (obj) => { const f = new FormData(); for (const [k, v] of Object.entries(obj)) f.append(k, v); return f; };
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const stamp = Date.now();
const future = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);

(async () => {
  console.log('\n═══ TEST GIÁ VIP · BÁN KHÓA HỌC · TÀI KHOẢN ═══\n');
  const admin = (await req('POST', '/auth/login', { json: { username: 'admin', password: 'admin123' } })).data.token;
  ok('admin đăng nhập', !!admin);
  const prevCfg = (await req('GET', '/admin/site/payments', { token: admin })).data.config;
  let r = await req('PUT', '/admin/site/payments/config', { token: admin, json: {
    payments_enabled: true, bank_bin: '970436', bank_name: 'VCB', bank_account: '0123456789', bank_account_name: 'TRUNG TAM TEST',
    vip_plans: [{ id: 'v1', name: 'VIP 1 tháng', price: 99000, days: 30, word_quota: 2 }] } });
  ok('bật thanh toán thử', r.status === 200 && r.data.config.ready === true);

  const mk = async (tag) => (await req('POST', '/auth/register', { json: { full_name: `Khach ${tag}`, email: `com${tag}${stamp}@test.vn`, password: 'matkhau123' } })).data;
  const A = await mk('a'); const B = await mk('b'); const C = await mk('c');
  ok('tạo 3 tài khoản khách', !!(A.token && B.token && C.token));

  // ── A. Giá VIP cho file ──
  const word = () => new File([Buffer.from('504b030414000600', 'hex')], 'de.docx', { type: DOCX });
  r = await req('POST', '/admin/site/exams', { token: admin, form: fd({ title: `Đề VIP ${stamp}`, docx: word(), docx_access: 'buy', docx_price: '20000', docx_vip_price: '25000', pdf_access: '' }) });
  ok('giá VIP ≥ giá bán lẻ → 400', r.status === 400, JSON.stringify(r.data));
  r = await req('POST', '/admin/site/exams', { token: admin, form: fd({ title: `Đề VIP ${stamp}`, docx: word(), docx_access: 'buy', docx_price: '20000', docx_vip_price: '15000', pdf_access: '' }) });
  ok('tạo đề có giá VIP', r.status === 201, JSON.stringify(r.data));
  const examId = r.data.id;
  r = await req('GET', '/admin/site/exams', { token: admin });
  ok('admin đọc lại giá VIP', r.data.some((e) => e.id === examId && e.docx_vip_price === 15000));
  r = await req('GET', `/public/exams/${examId}`, { token: A.token });
  ok('khách thường: giá 20.000, thấy giá VIP 15.000', r.data.access.docx.price === 20000 && r.data.access.docx.vip_price === 15000 && r.data.access.docx.base_price === 20000, JSON.stringify(r.data.access.docx));

  // ── B. Admin chỉnh VIP từng người ──
  r = await req('PUT', `/admin/users/${A.user.id}/vip`, { token: admin, json: { vip_until: future, vip_word_quota: 0 } });
  ok('admin bật VIP cho A', r.status === 200 && r.data.vip_word_quota === 0);
  ok('lượt Word âm → 400', (await req('PUT', `/admin/users/${A.user.id}/vip`, { token: admin, json: { vip_until: future, vip_word_quota: -1 } })).status === 400);
  r = await req('GET', '/admin/users', { token: admin });
  const list = Array.isArray(r.data) ? r.data : r.data.users || [];
  ok('danh sách tài khoản có vip_until', list.some((u) => u.id === A.user.id && u.vip_until && u.vip_word_quota === 0));
  ok('khách gọi API VIP admin → 403', (await req('PUT', `/admin/users/${A.user.id}/vip`, { token: B.token, json: { vip_until: future, vip_word_quota: 9 } })).status === 403);
  r = await req('GET', `/public/exams/${examId}`, { token: A.token });
  ok('VIP: giá áp dụng 15.000', r.data.access.docx.price === 15000, JSON.stringify(r.data.access.docx));
  r = await req('POST', '/payments/orders', { token: A.token, json: { kind: 'file', exam_id: examId, file_kind: 'docx' } });
  ok('VIP mua file đúng giá VIP', r.status === 201 && r.data.amount === 15000, JSON.stringify(r.data).slice(0, 160));

  // ── C. Bán khóa học ──
  r = await req('POST', '/admin/courses', { token: admin, json: { title: `Khóa bán thử ${stamp}`, description: 'Luyện thi', price: '1.000.000đ', course_type: 'offline' } });
  const courseId = r.data.id;
  ok('tạo khóa học', !!courseId);
  ok('giá KM ≥ giá gốc → 400', (await req('PUT', `/admin/courses/${courseId}`, { token: admin, json: { sale_enabled: true, sale_price: 1000000, sale_discount_price: 1200000 } })).status === 400);
  r = await req('PUT', `/admin/courses/${courseId}`, { token: admin, json: { sale_enabled: true, sale_price: 1000000, sale_discount_price: 800000, sale_vip_price: 700000 } });
  ok('bật bán khóa + giá KM + giá VIP', r.status === 200, JSON.stringify(r.data));
  r = await req('GET', '/admin/courses', { token: admin });
  ok('admin đọc lại giá bán khóa', r.data.some((c) => c.id === courseId && c.sale_enabled === 1 && c.sale_price === 1000000 && c.sale_discount_price === 800000 && c.sale_vip_price === 700000));
  const c1 = (await req('POST', `/admin/courses/${courseId}/classes`, { token: admin, json: { title: 'Lớp tối T3-T5' } })).data.id;
  const c2 = (await req('POST', `/admin/courses/${courseId}/classes`, { token: admin, json: { title: 'Lớp kín' } })).data.id;
  r = await req('PUT', `/teacher/classes/${c1}`, { token: admin, json: { open_enroll: true, capacity: 1, schedule: 'T3–T5 18h–19h30' } });
  ok('đặt lịch + sĩ số lớp', r.status === 200);
  await req('PUT', `/teacher/classes/${c2}`, { token: admin, json: { open_enroll: false } });

  r = await req('GET', `/public/courses/${courseId}/sale`);
  ok('trang bán: giá KM cho khách', r.status === 200 && r.data.sale === true && r.data.price === 800000 && r.data.sale_price === 1000000, JSON.stringify(r.data).slice(0, 200));
  ok('chỉ hiện lớp mở bán, còn 1 chỗ', r.data.classes?.length === 1 && r.data.classes[0].id === c1 && r.data.classes[0].remaining === 1 && r.data.classes[0].schedule === 'T3–T5 18h–19h30');
  r = await req('GET', `/public/courses/${courseId}/sale`, { token: A.token });
  ok('VIP thấy giá VIP 700.000', r.data.price === 700000);
  r = await req('GET', '/public/courses');
  ok('danh sách khóa có sale + giá', r.data.some((c) => c.id === courseId && c.sale === true && c.sale_price_effective === 800000));

  const buyBody = { kind: 'course', course_id: courseId };
  ok('admin không mua khóa → 403', (await req('POST', '/payments/orders', { token: admin, json: buyBody })).status === 403);
  r = await req('POST', '/payments/orders', { token: B.token, json: buyBody });
  ok('tạo đơn mua khóa', r.status === 201 && r.data.amount === 800000 && r.data.kind === 'course' && r.data.class_id === c1 && !!r.data.qr, JSON.stringify(r.data).slice(0, 200));
  ok('số tài khoản đã che, chỉ mã QR có đủ số', r.data.bank.account === '•••• 6789' && r.data.qr.includes('0123456789'), JSON.stringify(r.data.bank));
  const code = r.data.code;
  r = await req('POST', '/payments/orders', { token: B.token, json: buyBody });
  ok('bấm lại → dùng lại đơn cũ', r.data.code === code);
  r = await req('POST', '/payments/orders', { token: A.token, json: buyBody });
  ok('VIP mua khóa giá 700.000', r.status === 201 && r.data.amount === 700000);

  const orders = (await req('GET', '/admin/site/payments', { token: admin })).data.orders;
  const ord = orders.find((o) => o.code === code);
  ok('admin thấy đơn khóa học', !!ord && ord.course_id === courseId);
  r = await req('POST', `/admin/site/payments/orders/${ord.id}/confirm`, { token: admin });
  ok('admin xác nhận đã trả', r.status === 200);

  r = await req('GET', '/auth/account', { token: B.token });
  ok('B thành học sinh, giữ họ tên', r.data.user?.role === 'student' && r.data.user.full_name === 'Khach b', JSON.stringify(r.data.user));
  ok('B có lớp đã mua', r.data.courses?.some((x) => x.class_id === c1 && x.course_id === courseId));
  ok('lịch sử thanh toán có đơn khóa', r.data.orders?.some((o) => o.code === code && o.status === 'paid'));
  r = await req('GET', '/admin/site/registrations', { token: admin });
  const regs = Array.isArray(r.data) ? r.data : r.data.registrations || [];
  ok('đơn đăng ký học ghi "enrolled"', regs.some((g) => g.order_code === code && g.status === 'enrolled' && g.class_id === c1));
  r = await req('POST', '/auth/login', { json: { username: `comb${stamp}@test.vn`, password: 'matkhau123' } });
  ok('B đăng nhập lại được bằng email', r.status === 200 && r.data.user?.role === 'student', JSON.stringify(r.data).slice(0, 120));

  // ── D. Quản lý tài khoản ──
  r = await req('GET', '/auth/account', { token: C.token });
  ok('trang tài khoản: google + vip + mật khẩu', r.status === 200 && r.data.google?.linked === false && r.data.vip?.vip === false && 'plain' in (r.data.password || {}), JSON.stringify(r.data).slice(0, 200));
  ok('mật khẩu ngắn → 400', (await req('PUT', '/auth/account/password', { token: C.token, json: { new_password: '123' } })).status === 400);
  r = await req('PUT', '/auth/account/password', { token: C.token, json: { new_password: 'moi123456' } });
  ok('đổi mật khẩu không cần mật khẩu cũ', r.status === 200);
  r = await req('GET', '/auth/account', { token: C.token });
  ok('xem lại mật khẩu đã đặt', r.data.password.has_plain === true && r.data.password.plain === 'moi123456');
  ok('đăng nhập bằng mật khẩu mới', (await req('POST', '/auth/login', { json: { username: `comc${stamp}@test.vn`, password: 'moi123456' } })).status === 200);
  r = await req('PUT', '/auth/account/profile', { token: C.token, json: { full_name: 'Khách C mới' } });
  ok('đổi họ tên', r.status === 200 && (await req('GET', '/auth/account', { token: C.token })).data.user.full_name === 'Khách C mới');
  r = await req('GET', '/auth/account', { token: A.token });
  ok('A thấy VIP + file chưa mua', r.data.vip.vip === true && Array.isArray(r.data.files));
  r = await req('GET', '/auth/account', { token: admin });
  ok('admin không lộ mật khẩu chữ', r.data.password.plain === null);
  ok('chưa đăng nhập → 401', (await req('GET', '/auth/account')).status === 401);

  // ── Tải PDF không cần đăng nhập (Word và các quyền khác giữ nguyên) ──
  const pdf = () => new File([Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')], 'de.pdf', { type: 'application/pdf' });
  const get = async (id, kind, token) => { const x = await fetch(`${BASE}/public/exams/${id}/file/${kind}`, token ? { headers: { Authorization: `Bearer ${token}` } } : {}); return { status: x.status, cd: x.headers.get('content-disposition') || '' }; };
  const made = [];
  const mkExam = async (pdf_access) => { const x = await req('POST', '/admin/site/exams', { token: admin, form: fd({ title: `Đề PDF [${pdf_access}] ${stamp}`, pdf: pdf(), docx: word(), pdf_access, docx_access: 'account', ...(pdf_access === 'buy' ? { pdf_price: '5000' } : {}) }) }); made.push(x.data.id); return x.data.id; };
  const open = await mkExam('guest,account');
  let g = await get(open, 'pdf');
  ok('chưa đăng nhập tải được PDF', g.status === 200 && /attachment/.test(g.cd), `${g.status}`);
  r = await req('GET', `/public/exams/${open}`);
  ok('trang đề báo khách được tải PDF, Word cần đăng nhập', r.data.access.pdf.allowed === true && r.data.access.docx.allowed === false && r.data.access.docx.need_login === true, JSON.stringify(r.data.access));
  ok('chưa đăng nhập tải Word → 401', (await get(open, 'docx')).status === 401);
  ok('đã đăng nhập vẫn tải được cả hai', (await get(open, 'pdf', C.token)).status === 200 && (await get(open, 'docx', C.token)).status === 200);
  ok('chỉ tích Khách: người đã đăng nhập cũng tải được PDF', (await get(await mkExam('guest'), 'pdf', C.token)).status === 200);
  const byAcc = await mkExam('account');
  ok('tắt ô Khách, còn Mọi tài khoản: đã đăng nhập vẫn tải được', (await get(byAcc, 'pdf', C.token)).status === 200);
  await req('PUT', `/admin/site/exams/${byAcc}`, { token: admin, form: fd({ title: `Đề đổi quyền ${stamp}`, pdf_access: 'account', docx_access: 'guest' }) });
  ok('Word tích Khách: chưa đăng nhập vẫn tải được', (await get(byAcc, 'docx')).status === 200, String((await get(byAcc, 'docx')).status));
  await req('PUT', `/admin/site/exams/${byAcc}`, { token: admin, form: fd({ docx_access: 'vip,buy', docx_price: '20000' }) });
  ok('Word bỏ tích Khách, để bán: khách chưa đăng nhập bị chặn lại', (await get(byAcc, 'docx')).status === 401, String((await get(byAcc, 'docx')).status));
  for (const [a, st] of [['', 403], ['account', 401], ['student', 401], ['vip', 401], ['buy', 401]]) {
    g = await get(await mkExam(a), 'pdf');
    ok(`PDF quyền "${a || 'chỉ xem'}" vẫn chặn khách → ${st}`, g.status === st, `${g.status}`);
  }
  for (const id of made) await req('DELETE', `/admin/site/exams/${id}`, { token: admin });

  // dọn: trả cấu hình thanh toán như cũ, xóa đề thử
  await req('PUT', '/admin/site/payments/config', { token: admin, json: { payments_enabled: !!prevCfg.enabled, bank_bin: prevCfg.bank_bin, bank_name: prevCfg.bank_name, bank_account: prevCfg.bank_account, bank_account_name: prevCfg.bank_account_name, vip_plans: prevCfg.vip_plans } });
  await req('DELETE', `/admin/site/exams/${examId}`, { token: admin });

  console.log(`\n${pass} đạt, ${fail} lỗi\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
