/**
 * Test: mỗi lần mua gói VIP là cộng thêm lượt AI chấm bài.
 *   API_BASE=http://localhost:5103/api DATA_DIR=<thư mục data của máy chủ thử đó> node test-vip-turns.js
 */
const path = require('path');
const Database = require('better-sqlite3');
const BASE = process.env.API_BASE || 'http://localhost:5103/api';
const db = new Database(path.join(path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data')), 'mathweb.db'));
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? '✅' : '❌'} ${name}${cond || !extra ? '' : `  → ${extra}`}`); };
async function req(method, url, { token, json, headers = {} } = {}) {
  if (token) headers.Authorization = `Bearer ${token}`;
  if (json !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + url, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

(async () => {
  const stamp = Date.now();
  const admin = (await req('POST', '/auth/login', { json: { username: 'admin', password: 'admin123' } })).data.token;
  const reg = async (n) => (await req('POST', '/auth/register', { json: { full_name: `Khach ${n}`, email: `vip${n}${stamp}@test.vn`, password: 'matkhau123' } })).data;
  const status = async (u) => { const d = (await req('GET', '/trial/status', { token: u.token })).data; return `${d.remaining}/${d.quota}`; };
  const setUsed = (u, used) => req('PUT', `/admin/trial-grading/users/${u.user.id}`, { token: admin, json: { used } });
  const vipUntil = (u, ms) => db.prepare('UPDATE users SET vip_until=? WHERE id=?').run(new Date(Date.now() + ms).toISOString(), u.user.id);
  const prev = (await req('GET', '/admin/site/payments', { token: admin })).data.config;
  let r = await req('PUT', '/admin/site/payments/config', { token: admin, json: {
    payments_enabled: true, bank_bin: '970436', bank_name: 'VCB', bank_account: '0123456789', bank_account_name: 'TEST',
    vip_plans: [{ id: 'v1', name: 'VIP 1', price: 99000, days: 30, word_quota: 2, grade_quota: 20 }, { id: 'v3', name: 'VIP 3', price: 199000, days: 90, word_quota: 2, grade_quota: 70 }, { id: 'v0', name: 'Không lượt', price: 50000, days: 30, word_quota: 1, grade_quota: 0 }] } });
  ok('lưu gói kèm lượt chấm', r.status === 200);
  const key = (await req('POST', '/admin/site/payments/webhook-key', { token: admin })).data.webhook_key;
  let tx = stamp;
  const bank = (code, amount, id) => req('POST', '/payments/webhook', { headers: { Authorization: `Apikey ${key}` }, json: { id, content: code, transferAmount: amount, transferType: 'in' } });
  const buy = async (u, plan) => {
    const o = (await req('POST', '/payments/orders', { token: u.token, json: { kind: 'vip', plan_id: plan } })).data;
    const id = ++tx;
    await bank(o.code, o.amount, id);
    return { ...o, txn: id };
  };

  r = await req('GET', '/payments/config', { token: admin });
  ok('khách thấy số lượt của từng gói', r.data.vip_plans?.map((p) => p.grade_quota).join() === '20,70,0', JSON.stringify(r.data.vip_plans));

  const A = await reg('a');
  ok('ban đầu 3/3', await status(A) === '3/3', await status(A));
  await setUsed(A, 3);
  const o1 = await buy(A, 'v1');
  ok('tên đơn ghi số lượt chấm', o1.title.includes('20 lượt chấm bài'), o1.title);
  ok('mua lần 1: còn thêm đúng 20', await status(A) === '20/23', await status(A));
  await bank(o1.code, o1.amount, o1.txn); await bank(o1.code, o1.amount, ++tx);
  ok('ngân hàng báo lặp: không cộng lần nữa', await status(A) === '20/23', await status(A));
  await setUsed(A, 23);
  ok('dùng hết: 0', await status(A) === '0/23', await status(A));
  await buy(A, 'v1');
  ok('mua lần 2: cộng thêm 20', await status(A) === '20/43', await status(A));
  await buy(A, 'v3');
  ok('mua gói 3 tháng khi còn lượt: cộng dồn 70', await status(A) === '90/113', await status(A));
  await buy(A, 'v0');
  ok('gói 0 lượt: không cộng', await status(A) === '90/113', await status(A));
  vipUntil(A, -1000);
  ok('VIP hết hạn: lượt đã mua vẫn còn', await status(A) === '90/113', await status(A));
  ok('trang tài khoản báo đúng lượt còn lại', (await req('GET', '/payments/me', { token: A.token })).data.grade_left === 90);
  const rep = (await req('GET', '/admin/trial-grading', { token: admin })).data.users.find((u) => u.id === A.user.id);
  ok('admin thấy đúng hạn mức', rep?.quota === 113, JSON.stringify(rep));

  const B = await reg('b'); // VIP mua từ trước bản này: 20 lượt chung, chưa có lượt cộng
  vipUntil(B, 864e5); await setUsed(B, 15);
  ok('VIP cũ giữ nguyên 20', await status(B) === '5/20', await status(B));
  await buy(B, 'v1');
  ok('VIP cũ gia hạn: 5 + 20', await status(B) === '25/40', await status(B));

  const C = await reg('c'); // từng VIP, dùng 15 lượt, đã hết hạn
  await setUsed(C, 15);
  await buy(C, 'v1');
  ok('VIP cũ hết hạn mua lại: nhận đủ 20', await status(C) === '20/35', await status(C));

  await req('PUT', '/admin/site/payments/config', { token: admin, json: { vip_plans: [{ id: 'old', name: 'Gói cũ', price: 99000, days: 30, word_quota: 2 }] } });
  r = await req('GET', '/payments/config', { token: admin });
  ok('gói chưa đặt số lượt → lấy hạn mức VIP (20)', r.data.vip_plans?.[0]?.grade_quota === 20);

  await req('PUT', '/admin/site/payments/config', { token: admin, json: { payments_enabled: !!prev.enabled, bank_bin: prev.bank_bin, bank_name: prev.bank_name, bank_account: prev.bank_account, bank_account_name: prev.bank_account_name, vip_plans: prev.vip_plans } });
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})();
