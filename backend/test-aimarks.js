// Test hợp đồng: kiểu bút đỏ APLUS của services/aiMarks.js — KHÔNG gọi AI, chỉ kiểm phần dựng nét + vẽ ảnh.
// Theo mẫu bài APLUS đã chấm: điểm to khoanh tròn ở ô Điểm trang 1, dòng "B1: 2,0 + … = 8,25" và "Lời phê: …" ở ô
// Nhận xét; mỗi ý đúng "đ 0,5" ở lề phải; ý sai gạch chân lượn sóng + "→ sửa" + điểm đạt; cuối mỗi bài khoanh "B1: 2,0".
// Chạy: node test-aimarks.js
const sharp = require('sharp');
const { toMarkPages, renderMarkedPages, groupSummary } = require('./src/services/aiMarks');

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`); } else { fail++; console.log(`  ❌ ${name} ${extra}`); } };
const RED = '#E8001C';
const texts = (items) => items.filter((it) => it.t === 'text').map((it) => it.text).join(' | ');
const has = (s, t) => s.split(' | ').includes(t);
const R = 1414 / 1000; // h/w

(async () => {
  const pages = [{ w: 1000, h: 1414 }, { w: 1000, h: 1414 }];
  const opts = {
    score: 7.25, maxScore: 10,
    feedback: 'Em trình bày rõ ràng phần đại số. Cần cẩn thận hơn khi tính toán ở bài hình.\nCần GV xem lại: Tự luận câu III.2 — chữ mờ',
    details: [
      { question: 'TN câu 1', status: 'correct', points: 0.25, max_points: 0.25, comment: 'Chọn A: đ' },
      { question: 'TN câu 2', status: 'wrong', points: 0, max_points: 0.25, comment: 'Chọn B, đáp án đúng C' },
      { question: 'Tự luận câu I.1', status: 'correct', points: 1, max_points: 1, comment: 'đ' },
      { question: 'Tự luận câu I.2', status: 'partial', points: 0.5, max_points: 1, comment: '→ sửa: x = 3' },
      { question: 'Tự luận câu II.1', status: 'wrong', points: 0, max_points: 1, comment: 'bỏ trống: 0' },
      { question: 'Tự luận câu III.2', status: 'partial', points: 0.75, max_points: 1, comment: '? GV xem lại: chữ mờ' },
    ],
  };
  // Kết quả AI (toạ độ 0..1000 theo rộng / cao của chính ảnh trang, page đánh số từ 1)
  const ai = {
    score_box: { page: 1, x: 200, y: 270 },
    comment_box: { page: 1, x: 340, y: 210 },
    items: [
      { q: 'TN câu 1', page: 1, kind: 'ok', note: { x: 800, y: 150 } },
      { q: 'tn câu 2', page: 1, kind: 'mc_wrong', box: { x: 300, y: 200, x2: 340, y2: 220 }, note: { x: 360, y: 200 }, correct: 'C' },
      { q: 'Tự luận câu I.1', page: 1, kind: 'ok', note: { x: 800, y: 400 } },
      { q: 'Tự luận câu I.2', page: 1, kind: 'wrong', line: { x: 100, y: 550, x2: 500 }, fix: 'x = 3', fix_at: { x: 520, y: 520 }, note: { x: 800, y: 540 } },
      { q: 'Tự luận câu II.1', page: 2, kind: 'blank', box: { x: 100, y: 100, x2: 900, y2: 300 }, note: { x: 800, y: 120 } },
      { q: 'Tự luận câu III.2', page: 2, kind: 'review', note: { x: 800, y: 500 } },
      { q: 'Không có ý này', page: 9, kind: 'ok', note: { x: 2000, y: 2000 } },
    ],
    sections: [{ key: 'B1', page: 1, x: 800, y: 620 }, { key: 'B2', page: 2, x: 800, y: 350 }],
  };

  console.log('\n═══ groupSummary ═══');
  const sum = groupSummary(opts.details);
  ok('gộp theo phần: TN, B1, B2, B3', /TN: 0,25/.test(sum) && /B1: 1,5/.test(sum) && /B2: 0 /.test(sum) && /B3: 0,75/.test(sum), sum);
  ok('dấu phẩy thập phân, có tổng "= 2,5"', /= 2,5$/.test(sum), sum);

  console.log('\n═══ toMarkPages có vị trí ═══');
  const m = toMarkPages(ai, pages, opts);
  ok('trả về MarkItem[][] đủ 2 trang', Array.isArray(m) && m.length === 2 && m.every(Array.isArray));
  const all = m.flat();
  ok('mọi nét màu đỏ #E8001C', all.length > 0 && all.every((it) => it.c === RED));
  ok('chữ nghiêng (i:1)', all.filter((it) => it.t === 'text').every((it) => it.i === 1));
  ok('toạ độ hợp lệ: x trong [0,1], y trong [0, h/w]', all.every((it) => {
    const ys = it.t === 'pen' ? it.p.filter((_, k) => k % 2) : [it.y];
    const xs = it.t === 'pen' ? it.p.filter((_, k) => !(k % 2)) : [it.x];
    return xs.every((x) => x >= 0 && x <= 1) && ys.every((y) => y >= 0 && y <= R + 1e-6);
  }));
  const p1 = texts(m[0]); const p2 = texts(m[1]);
  ok('trang 1 có điểm tổng to "7,25"', m[0].some((it) => it.t === 'text' && it.text === '7,25' && it.s >= 0.05), p1);
  ok('điểm tổng khoanh tròn (pen ≥12 điểm quanh ô điểm)', m[0].some((it) => it.t === 'pen' && it.p.length >= 24 && Math.abs(it.p[1] - 0.27 * R) < 0.15));
  ok('trang 1 có dòng điểm từng phần "… = 7,25"', /B1: 1,5/.test(p1) && /= 7,25/.test(p1), p1);
  ok('lời phê ở trang 1, mở đầu "Lời phê:", KHÔNG kèm "Cần GV xem lại"', /Lời phê: Em trình bày rõ ràng/.test(p1) && !/Cần GV xem lại/.test(p1 + p2), p1);
  ok('ý đúng ghi "đ 1,0" (đ + điểm, ≥1 chữ số thập phân)', has(p1, 'đ 1,0'), p1);
  ok('TN đúng: không ghi gì (chỉ 1 chữ "đ …" trên trang 1)', p1.split(' | ').filter((t) => t.startsWith('đ ')).length === 1, p1);
  ok('TN sai: gạch ngang đáp án + ghi đáp án đúng "C"', has(p1, 'C') && m[0].some((it) => it.t === 'pen' && it.p.length === 4 && it.p[0] <= 0.31 && it.p[2] >= 0.33), p1);
  ok('ý sai: "→ x = 3" + gạch chân LƯỢN SÓNG dưới dòng sai', /→ x = 3/.test(p1) && m[0].some((it) => it.t === 'pen' && it.p.length >= 12 && Math.abs(it.p[1] - 0.55 * R) < 0.03), p1);
  ok('ý thiếu điểm ghi điểm đạt "0,5"', has(p1, '0,5'), p1);
  ok('tổng mỗi bài: "B1: 1,5" (trang 1), "B2: 0" (trang 2), có khoanh', has(p1, 'B1: 1,5') && has(p2, 'B2: 0') && m[1].some((it) => it.t === 'pen' && it.p.length >= 24), `${p1} // ${p2}`);
  ok('bỏ trống: gạch chéo + "0"', m[1].some((it) => it.t === 'pen' && it.p.length === 4 && it.p[2] - it.p[0] > 0.5) && has(p2, '0'), p2);
  ok('chỗ không đọc được: có "?"', /\?/.test(p2), p2);

  console.log('\n═══ Kiểu bút theo câu lệnh của giáo viên ═══');
  {
    const { normalizeCommand, DEFAULTS } = require('./src/services/aiCommand');
    const pen = (o) => normalizeCommand({ but_do: o }).pen;
    ok('câu lệnh không nhắc bút đỏ → vẽ y hệt mặc định', JSON.stringify(toMarkPages(ai, pages, { ...opts, style: pen({}) })) === JSON.stringify(m));
    ok('giá trị lạ → mặc định', JSON.stringify(normalizeCommand({ but_do: { mau: 'hong', co_chu: 'to', dau_dung: 1, so_cau_loi_phe: 'x', gach_cho_sai: {} }, xoay_trang: 45, chia_diem: null })) === JSON.stringify(DEFAULTS)
      && JSON.stringify(normalizeCommand(null)) === JSON.stringify(DEFAULTS));
    ok('đọc được góc xoay / tắt xoay', normalizeCommand({ xoay_trang: '90' }).rotate === 90 && normalizeCommand({ xoay_trang: 'tat' }).rotate === 'off' && normalizeCommand({ xoay_trang: null }).rotate === 'auto');
    const a = toMarkPages(ai, pages, { ...opts, style: pen({ mau: 'xanh_duong', dau_dung: 'tich', dau_sai: 'cheo', diem_tung_y: false, diem_tung_bai: false, dong_tom_tat: false, diem_tong_kem_thang: true, gach_cho_sai: 'thang' }) });
    const at = texts(a.flat());
    ok('đổi màu mọi nét', a.flat().length > 0 && a.flat().every((it) => it.c === '#1559C7'));
    ok('ý đúng dấu ✓, ý sai dấu ✗, không ghi điểm từng ý', a[0].some((it) => it.t === 'tick') && a[0].some((it) => it.t === 'cross') && !has(at, 'đ 1,0') && !has(at, '0,5'), at);
    ok('tổng dạng "7,25/10", bỏ dòng tóm tắt và tổng từng bài', has(at, '7,25/10') && !/B1: /.test(at), at);
    ok('gạch thẳng thay lượn sóng', a[0].some((it) => it.t === 'pen' && it.p.length >= 12 && Math.abs(it.p[1] - 0.55 * R) < 0.03 && it.p.filter((_, i) => i % 2).every((y) => y === it.p[1])));
    ok('toạ độ vẫn trong trang', a.flat().every((it) => it.t === 'pen' || (it.x >= 0 && it.x <= 1 && it.y >= 0 && it.y <= R)));
    const b = toMarkPages({ ...ai, items: [{ ...ai.items[3], fix: 'Chuyển vế phải đổi dấu, 2x = 6 nên x = 3, sau đó phải thử lại vào phương trình ban đầu rồi mới kết luận' }] }, pages, { ...opts, feedback: 'Câu một. Câu hai. Câu ba. Câu bốn.', style: pen({ do_dai_loi_sua: 140, so_cau_loi_phe: 3, diem_tong: false, co_chu: 1.4 }) });
    const bt = texts(b.flat()).replace(/\n/g, ' ');
    ok('lời sửa dài ghi đủ, có xuống dòng', /rồi mới kết luận/.test(bt) && b[0].some((it) => /^→/.test(it.text || '') && it.text.includes('\n')), bt);
    ok('lời phê 3 câu, không ghi điểm tổng', /Câu ba\./.test(bt) && !/Câu bốn/.test(bt) && !b[0].some((it) => it.b), bt);
    ok('không viết lời phê, không ghi lời sửa', !/Lời phê|→/.test(texts(toMarkPages(ai, pages, { ...opts, style: pen({ loi_phe_tren_bai: false, loi_sua: false }) }).flat())));
    const { conformToRubric } = require('./src/services/aiGrading');
    const rub = [{ question: 'Câu 1', max_points: 1, criteria: '' }];
    const mk = () => ({ details: [{ question: 'Câu 1', student_work: 'KHÔNG LÀM', points: 0.25, status: 'partial', comment: '' }] });
    ok('bỏ trống = 0 theo mặc định, câu lệnh cho điểm thì giữ', conformToRubric(mk(), rub).score === 0 && conformToRubric(mk(), rub, true).score === 0.25);
  }

  console.log('\n═══ toMarkPages không có vị trí (AI lỗi / trả rỗng) ═══');
  const m0 = toMarkPages(null, pages, opts);
  const q1 = texts(m0[0]);
  ok('vẫn có điểm tổng + dòng điểm từng phần + lời phê ở trang 1', m0[0].some((it) => it.t === 'text' && it.text === '7,25') && /= 7,25/.test(q1) && /Lời phê:/.test(q1), q1);

  console.log('\n═══ renderMarkedPages ═══');
  const base = await sharp({ create: { width: 1000, height: 1414, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();
  const [out] = await renderMarkedPages([{ data: base, w: 1000, h: 1414 }], { v: 1, by: 'ai', pages: [m[0]] });
  const meta = await sharp(out).metadata();
  ok('ảnh JPEG, giữ nguyên kích thước', meta.format === 'jpeg' && meta.width === 1000 && meta.height === 1414, JSON.stringify(meta));
  const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  let red = 0;
  for (let i = 0; i < data.length; i += info.channels) if (data[i] > 180 && data[i + 1] < 90 && data[i + 2] < 90) red++;
  ok('có điểm ảnh đỏ (đã vẽ nét)', red > 500, `red=${red}`);

  console.log(`\nKết quả: ${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
