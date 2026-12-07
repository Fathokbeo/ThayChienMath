/**
 * Test hợp đồng .delegate/course-types-contract.md: tách khóa học "trực tiếp" (đăng ký qua trung tâm)
 * và "online" (đăng nhập → quét QR → trả xong là học ngay). Chạy với máy chủ thử (DB riêng):
 *   API_BASE=http://localhost:5141/api node test-course-types.js
 */
const BASE = process.env.API_BASE || 'http://localhost:5141/api';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? '✅' : '❌'} ${name}${extra ? `  → ${extra}` : ''}`); };
async function req(method, url, { token, json } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const r = await fetch(BASE + url, { method, headers, body });
  const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}
const stamp = Date.now();

(async () => {
  console.log('\n═══ TEST KHÓA TRỰC TIẾP / KHÓA ONLINE ═══\n');
  const admin = (await req('POST', '/auth/login', { json: { username: 'admin', password: 'admin123' } })).data.token;
  ok('admin đăng nhập', !!admin);
  const prevCfg = (await req('GET', '/admin/site/payments', { token: admin })).data.config;
  let r = await req('PUT', '/admin/site/payments/config', { token: admin, json: {
    payments_enabled: true, bank_bin: '970436', bank_name: 'VCB', bank_account: '0123456789', bank_account_name: 'TRUNG TAM TEST',
    vip_plans: [{ id: 'v1', name: 'VIP 1 tháng', price: 99000, days: 30, word_quota: 2 }] } });
  ok('bật thanh toán thử', r.status === 200);

  // ── Admin tạo 2 loại khóa ──
  r = await req('POST', '/admin/courses', { token: admin, json: { title: `Trực tiếp ${stamp}`, price: '1.000.000đ' } });
  const offId = r.data.id;
  ok('tạo khóa không ghi loại → mặc định trực tiếp', !!offId);
  ok('loại khóa không hợp lệ → 400', (await req('POST', '/admin/courses', { token: admin, json: { title: 'x', course_type: 'abc' } })).status === 400);
  r = await req('POST', '/admin/courses', { token: admin, json: { title: `Online ${stamp}`, course_type: 'online', sale_enabled: true, sale_price: 500000 } });
  const onId = r.data.id;
  ok('tạo khóa online có giá bán', r.status === 201 || r.status === 200, JSON.stringify(r.data).slice(0, 160));
  r = await req('GET', '/admin/courses', { token: admin });
  ok('admin đọc lại loại khóa', r.data.some((c) => c.id === offId && c.course_type === 'offline') && r.data.some((c) => c.id === onId && c.course_type === 'online'));

  // Khóa trực tiếp có bật bán cũng KHÔNG được bán
  await req('PUT', `/admin/courses/${offId}`, { token: admin, json: { sale_enabled: true, sale_price: 900000, open_registration: true } });
  const offCls = (await req('POST', `/admin/courses/${offId}/classes`, { token: admin, json: { title: 'Lớp T7' } })).data.id;
  const onCls = (await req('POST', `/admin/courses/${onId}/classes`, { token: admin, json: { title: 'Lớp online' } })).data.id;
  await req('POST', `/admin/courses/${onId}/classes`, { token: admin, json: { title: 'Lớp online 2' } });

  // ── Trang công khai ──
  r = await req('GET', '/public/courses');
  const off = r.data.find((c) => c.id === offId); const on = r.data.find((c) => c.id === onId);
  ok('danh sách có course_type', off?.course_type === 'offline' && on?.course_type === 'online');
  ok('trực tiếp: không bán, có đăng ký', off?.sale === false && !!off?.open_registration);
  ok('online: có bán, không đăng ký', on?.sale === true && !on?.open_registration && on?.sale_price_effective === 500000);
  r = await req('GET', '/public/courses?type=online');
  ok('lọc ?type=online', r.data.some((c) => c.id === onId) && !r.data.some((c) => c.id === offId));
  r = await req('GET', '/public/courses?type=offline');
  ok('lọc ?type=offline', r.data.some((c) => c.id === offId) && !r.data.some((c) => c.id === onId));
  r = await req('GET', `/public/courses/${onId}`);
  ok('chi tiết online: course_type + sale', r.data.course_type === 'online' && r.data.sale === true && !r.data.open_registration);
  r = await req('GET', `/public/courses/${offId}`);
  ok('chi tiết trực tiếp: không bán', r.data.course_type === 'offline' && !r.data.sale);

  // ── Đơn đăng ký: chỉ khóa trực tiếp ──
  const reg = { student_name: 'Bé Test', parent_phone: '0912345678', school: 'THCS', class_name: '9A', last_score: '8' };
  r = await req('POST', '/public/registrations', { json: { ...reg, course_id: onId } });
  ok('đăng ký khóa online → 400', r.status === 400, JSON.stringify(r.data));
  r = await req('POST', '/public/registrations', { json: { ...reg, course_id: offId } });
  ok('đăng ký khóa trực tiếp vẫn được', r.status === 200 || r.status === 201, JSON.stringify(r.data).slice(0, 160));

  // ── Mua khóa online: chỉ cần đăng nhập ──
  const K = (await req('POST', '/auth/register', { json: { full_name: `Khach Online ${stamp}`, email: `onl${stamp}@test.vn`, password: 'matkhau123' } })).data;
  ok('tạo tài khoản khách', !!K.token);
  ok('chưa đăng nhập → 401', (await req('POST', '/payments/orders', { json: { kind: 'course', course_id: onId } })).status === 401);
  r = await req('POST', '/payments/orders', { token: K.token, json: { kind: 'course', course_id: offId } });
  ok('mua khóa trực tiếp → 400', r.status === 400, JSON.stringify(r.data));
  ok('admin mua → 403', (await req('POST', '/payments/orders', { token: admin, json: { kind: 'course', course_id: onId } })).status === 403);
  r = await req('POST', '/payments/orders', { token: K.token, json: { kind: 'course', course_id: onId } });
  ok('tạo đơn online không cần thông tin HS/PH', r.status === 201 && r.data.amount === 500000 && r.data.class_id === onCls && !!r.data.qr, JSON.stringify(r.data).slice(0, 200));
  const code = r.data.code;

  const ord = (await req('GET', '/admin/site/payments', { token: admin })).data.orders.find((o) => o.code === code);
  r = await req('POST', `/admin/site/payments/orders/${ord.id}/confirm`, { token: admin });
  ok('xác nhận đã trả', r.status === 200);

  r = await req('GET', '/auth/account', { token: K.token });
  ok('khách thành học sinh, giữ họ tên', r.data.user?.role === 'student' && r.data.user.full_name === `Khach Online ${stamp}`, JSON.stringify(r.data.user));
  ok('có lớp của khóa online', r.data.courses?.some((x) => x.class_id === onCls && x.course_id === onId));
  r = await req('GET', `/student/my-courses/${onId}`, { token: K.token });
  ok('vào xem khóa học ngay', r.status === 200, JSON.stringify(r.data).slice(0, 120));
  r = await req('GET', '/admin/users', { token: admin });
  const users = Array.isArray(r.data) ? r.data : r.data.users || [];
  ok('không tạo tài khoản phụ huynh', !users.some((u) => u.role === 'parent' && String(u.full_name || '').includes(`Khach Online ${stamp}`)));
  r = await req('GET', '/admin/site/registrations', { token: admin });
  const regs = Array.isArray(r.data) ? r.data : r.data.registrations || [];
  ok('ghi nhận đơn mua (enrolled)', regs.some((g) => g.order_code === code && g.status === 'enrolled' && g.class_id === onCls));
  r = await req('POST', '/payments/orders', { token: K.token, json: { kind: 'course', course_id: onId } });
  ok('mua lại khóa đã có → 400', r.status === 400, JSON.stringify(r.data));

  // Học sinh (vừa mua khóa online) vẫn nâng VIP + mua tài liệu như thường
  r = await req('POST', '/payments/orders', { token: K.token, json: { kind: 'vip', plan_id: 'v1' } });
  ok('học sinh mua gói VIP được', r.status === 201 && r.data.amount === 99000, JSON.stringify(r.data).slice(0, 160));
  const f = new FormData();
  for (const [k, v] of Object.entries({ title: `Đề bán ${stamp}`, docx_access: 'buy', docx_price: '20000', pdf_access: '' })) f.append(k, v);
  f.append('docx', new File([Buffer.from('504b030414000600', 'hex')], 'de.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
  const examId = (await fetch(BASE + '/admin/site/exams', { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: f }).then((x) => x.json())).id;
  r = await req('POST', '/payments/orders', { token: K.token, json: { kind: 'file', exam_id: examId, file_kind: 'docx' } });
  ok('học sinh mua file tài liệu được', r.status === 201 && r.data.amount === 20000, JSON.stringify(r.data).slice(0, 160));
  await req('DELETE', `/admin/site/exams/${examId}`, { token: admin });

  // Khóa online chưa có lớp
  const emptyId = (await req('POST', '/admin/courses', { token: admin, json: { title: `Online rỗng ${stamp}`, course_type: 'online', sale_enabled: true, sale_price: 100000 } })).data.id;
  const K2 = (await req('POST', '/auth/register', { json: { full_name: 'Khach 2', email: `onl2${stamp}@test.vn`, password: 'matkhau123' } })).data;
  r = await req('POST', '/payments/orders', { token: K2.token, json: { kind: 'course', course_id: emptyId } });
  ok('khóa online chưa có lớp → 400', r.status === 400, JSON.stringify(r.data));

  // Đổi loại khóa
  r = await req('PUT', `/admin/courses/${onId}`, { token: admin, json: { course_type: 'offline' } });
  ok('admin đổi loại khóa', r.status === 200);
  r = await req('GET', `/public/courses/${onId}`);
  ok('đổi sang trực tiếp → thôi bán', r.data.course_type === 'offline' && !r.data.sale);
  ok('PUT loại sai → 400', (await req('PUT', `/admin/courses/${onId}`, { token: admin, json: { course_type: 'zzz' } })).status === 400);

  // Xóa khóa online → người tự mua không bị xóa tài khoản, trở lại tài khoản khách
  await req('PUT', `/admin/courses/${onId}`, { token: admin, json: { course_type: 'online' } });
  r = await req('DELETE', `/admin/courses/${onId}`, { token: admin });
  ok('xóa khóa online', r.status === 200);
  r = await req('GET', '/auth/account', { token: K.token });
  ok('người mua vẫn còn tài khoản, thành khách', r.status === 200 && r.data.user?.role === 'guest', JSON.stringify(r.data.user || r.data).slice(0, 120));
  ok('vẫn còn lịch sử thanh toán', r.data.orders?.some((o) => o.code === code && o.status === 'paid'));
  r = await req('POST', '/auth/login', { json: { username: `onl${stamp}@test.vn`, password: 'matkhau123' } });
  ok('vẫn đăng nhập được', r.status === 200 && r.data.user?.role === 'guest');

  // dọn
  await req('PUT', '/admin/site/payments/config', { token: admin, json: { payments_enabled: !!prevCfg.enabled, bank_bin: prevCfg.bank_bin, bank_name: prevCfg.bank_name, bank_account: prevCfg.bank_account, bank_account_name: prevCfg.bank_account_name, vip_plans: prevCfg.vip_plans } });
  for (const id of [offId, onId, emptyId]) await req('DELETE', `/admin/courses/${id}`, { token: admin });

  console.log(`\n${pass} đạt, ${fail} lỗi\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
