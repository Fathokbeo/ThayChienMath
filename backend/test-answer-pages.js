// Test hợp đồng: services/answerKeyPages.js — chỉ gửi các trang đáp án cần chấm. KHÔNG gọi AI, không cần server.
// Chạy: node test-answer-pages.js
const fs = require('fs'); const os = require('os'); const path = require('path');
const { decidePages, answerBlocks, recentAnswerBlocks } = require('./src/services/answerKeyPages');
let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`); } else { fail++; console.log(`  ❌ ${name} ${extra}`); } };
const eq = (name, a, b) => ok(name, JSON.stringify(a) === JSON.stringify(b), `→ ${JSON.stringify(a)}`);

// PDF tối giản n trang, trang i có dòng chữ texts[i]
function makePdf(texts) {
  const objs = []; const n = texts.length;
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Count ${n} /Kids [${texts.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  texts.forEach((t, i) => {
    const s = `BT /F1 18 Tf 60 760 Td (${t}) Tj ET`;
    objs[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objs[5 + i * 2] = `<< /Length ${s.length} >>\nstream\n${s}\nendstream`;
  });
  let out = '%PDF-1.4\n'; const off = [];
  for (let i = 1; i < objs.length; i++) { off[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const x = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${off.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

(async () => {
  console.log('\n═══ decidePages ═══');
  const T = Array.from({ length: 10 }, (_, i) => `Trang nay co noi dung rat dai cua Câu ${i + 1} va loi giai chi tiet`);
  eq('thêm 1 trang kế sau trang cuối', decidePages({ total: 10, picked: [7], labels: ['Câu 7'], pageTexts: T }), [7, 8]);
  eq('lấp khoảng trống đúng 1 trang', decidePages({ total: 10, picked: [3, 5], labels: [], pageTexts: T }), [3, 4, 5, 6]);
  eq('trang cuối file: không vượt quá', decidePages({ total: 10, picked: [10, 9, 9], labels: [], pageTexts: T }), [9, 10]);
  eq('file dưới 4 trang → gửi cả file', decidePages({ total: 3, picked: [1], labels: [], pageTexts: [] }), null);
  eq('chọn từ 60% số trang → gửi cả file', decidePages({ total: 10, picked: [1, 2, 3, 4, 5], labels: [], pageTexts: T }), null);
  eq('nhãn câu không có trong trang đã chọn → gửi cả file', decidePages({ total: 10, picked: [7], labels: ['Câu 2'], pageTexts: T }), null);
  eq('"Câu 1" không được khớp nhầm "Câu 10"', decidePages({ total: 10, picked: [10], labels: ['Câu 1'], pageTexts: T }), null);
  eq('nhãn so không phân biệt dấu / hoa thường', decidePages({ total: 10, picked: [7], labels: ['CAU  7'], pageTexts: T }), [7, 8]);
  eq('PDF scan (không có chữ) → không kiểm nhãn', decidePages({ total: 10, picked: [7], labels: ['Câu 2'], pageTexts: Array(10).fill('') }), [7, 8]);
  eq('số trang rác → gửi cả file', decidePages({ total: 10, picked: [0, 99, 'x', null], labels: [], pageTexts: T }), null);
  eq('không chọn gì → gửi cả file', decidePages({ total: 10, picked: [], labels: [], pageTexts: T }), null);
  const T30 = Array.from({ length: 30 }, (_, i) => `noi dung ${i}`);
  eq('quá 8 trang → gửi cả file', decidePages({ total: 30, picked: [1, 2, 3, 4, 5, 6, 7, 8], labels: [], pageTexts: T30 }), null);

  console.log('\n═══ answerBlocks ═══');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'akp-'));
  const pdf = path.join(dir, 'dapan.pdf');
  fs.writeFileSync(pdf, makePdf(Array.from({ length: 8 }, (_, i) => `Cau ${i + 1}: loi giai chi tiet cua cau nay nam o day`)));
  const mem = new Map(); const store = { get: (k) => mem.get(k), set: (k, v) => mem.set(k, v) };
  let calls = 0; let gotCtx = '';
  const choose = async (file, ctx) => { calls++; gotCtx = ctx; await new Promise((r) => setTimeout(r, 30)); return { pages: [5], labels: ['Câu 5'] }; };
  ok('chưa cắt lần nào → recentAnswerBlocks = null', recentAnswerBlocks(pdf) === null);
  const [a, b] = await Promise.all([
    answerBlocks(pdf, { contextText: 'TỰ LUẬN', choose, store }), answerBlocks(pdf, { contextText: 'TỰ LUẬN', choose, store })]);
  ok('nhiều bài cùng lúc chỉ hỏi AI chọn trang 1 lần', calls === 1, `calls=${calls}`);
  ok('truyền phạm vi chấm cho AI', gotCtx === 'TỰ LUẬN');
  ok('có kết quả, đúng trang 5, 6 / 8', a && JSON.stringify(a.pages) === '[5,6]' && a.total === 8, JSON.stringify(a && { p: a.pages, t: a.total }));
  ok('kết quả các lần giống hệt nhau từng byte (để cache được)', JSON.stringify(a.blocks) === JSON.stringify(b.blocks));
  const imgs = (a?.blocks || []).filter((x) => x.type === 'image');
  ok('gửi đúng 2 ảnh JPEG base64', imgs.length === 2 && imgs.every((x) => x.source.type === 'base64' && x.source.media_type === 'image/jpeg' && Buffer.from(x.source.data, 'base64').slice(0, 2).toString('hex') === 'ffd8'));
  const sharp = require('sharp');
  for (const im of imgs) {
    const m = await sharp(Buffer.from(im.source.data, 'base64')).metadata();
    const tok = Math.ceil(m.width / 28) * Math.ceil(m.height / 28);
    ok(`ảnh ${m.width}×${m.height} ≤ 1568 token (như trang PDF), đủ nét ≥ 1300`, tok <= 1568 && tok >= 1300, `tok=${tok}`);
  }
  const txt = (a?.blocks || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n');
  ok('khối đầu là chữ, ghi rõ chỉ trích trang nào / tổng số trang', a.blocks[0].type === 'text' && /5, 6/.test(a.blocks[0].text) && /8 trang/.test(a.blocks[0].text), a.blocks[0].text);
  ok('kèm lớp chữ của trang được chọn, không kèm trang khác', /Cau 5:/.test(txt) && /Cau 6:/.test(txt) && !/Cau 4:/.test(txt));
  ok('không khối nào tự gắn cache_control', a.blocks.every((x) => !('cache_control' in x)));
  ok('recentAnswerBlocks trả đúng khối vừa gửi', JSON.stringify(recentAnswerBlocks(pdf)) === JSON.stringify(a.blocks));
  await answerBlocks(pdf, { contextText: 'TỰ LUẬN', choose, store });
  ok('lần sau dùng lựa chọn đã lưu, không hỏi AI', calls === 1);
  await answerBlocks(pdf, { contextText: 'KHÁC', choose, store });
  ok('phạm vi chấm khác → hỏi lại', calls === 2);

  console.log('\n═══ lỗi / không cắt được ═══');
  const pdf2 = path.join(dir, 'b.pdf'); fs.copyFileSync(pdf, pdf2);
  let c2 = 0; const bad = async () => { c2++; throw new Error('AI lỗi'); };
  ok('AI lỗi → null (gửi cả file), không ném lỗi', await answerBlocks(pdf2, { contextText: 'x', choose: bad, store }) === null);
  await answerBlocks(pdf2, { contextText: 'x', choose: bad, store });
  ok('AI lỗi không bị lưu → lần sau thử lại', c2 === 2);
  let c3 = 0; const all = async () => { c3++; return { pages: [1, 2, 3, 4, 5, 6], labels: [] }; };
  ok('chọn gần hết file → null', await answerBlocks(pdf2, { contextText: 'y', choose: all, store }) === null);
  await answerBlocks(pdf2, { contextText: 'y', choose: all, store });
  ok('"không đáng cắt" được lưu, không hỏi lại', c3 === 1);
  ok('không cắt → recentAnswerBlocks = null', recentAnswerBlocks(pdf2) === null);
  const img = path.join(dir, 'a.jpg'); fs.writeFileSync(img, 'x');
  let c4 = 0; const cnt = async () => { c4++; return { pages: [1], labels: [] }; };
  ok('file ảnh / file không tồn tại → null, không hỏi AI', await answerBlocks(img, { choose: cnt, store }) === null && await answerBlocks(path.join(dir, 'no.pdf'), { choose: cnt, store }) === null && c4 === 0);
  const short = path.join(dir, 's.pdf'); fs.writeFileSync(short, makePdf(['a', 'b']));
  ok('file ngắn → null, không hỏi AI', await answerBlocks(short, { choose: cnt, store }) === null && c4 === 0);
  fs.writeFileSync(pdf, makePdf(Array.from({ length: 8 }, (_, i) => `Cau ${i + 1}: file moi thay cung ten, noi dung dai hon truoc`)));
  const before = calls; await answerBlocks(pdf, { contextText: 'TỰ LUẬN', choose, store });
  ok('thay nội dung file cùng tên → hỏi lại', calls === before + 1);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${pass} đạt, ${fail} lỗi`); process.exit(fail ? 1 : 0);
})();
