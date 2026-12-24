// Test tiết kiệm token Claude: KHÔNG gọi AI thật — dựng máy chủ Claude giả có mô phỏng cache đúng luật (ghi tại điểm cache,
// đọc khi phần đầu giống hệt + cùng model + cùng mức suy nghĩ, chỉ đọc được sau khi lượt ghi đã xong).
// Chạy: node test-token-opt.js
const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path'); const crypto = require('crypto');

// ── Claude giả ─────────────────────────────────────────────────────────────────────────────────────
const DOC_TOK = Number(process.env.DOC_TOK) || 11000; // cỡ file đáp án đo thật trên web: ~8.000–11.000 token
const tokOf = (b) => (b.type === 'text' ? Math.ceil(b.text.length / 2.6) : b.type === 'document' ? DOC_TOK : 1500);
function makeMock({ delay = 60, disagree = true } = {}) {
  const calls = []; const cache = new Set(); const batches = [];
  const itemsOf = (t) => [...t.matchAll(/^- "([^"]+)" \(tối đa ([\d.]+)đ\)/gm)].map((m) => ({ q: m[1], max: +m[2] }));
  const reply = (role, t) => {
    if (role === 'rubric') return { items: [1, 2, 3, 4].map((i) => ({ question: `Tự luận câu ${i}`, max_points: 2.5, criteria: `bước ${i}` })) };
    if (role === 'attempted') return { items: [1, 2, 3, 4].map((i) => ({ question: `Tự luận câu ${i}`, done: true, work: 'x' })) };
    if (role === 'annotate') return { items: [] };
    if (role === 'command') return m.command || { but_do: {} };
    if (role === 'pages') return { pages: [7], questions: [{ label: 'Cau 7', page: 7 }] };
    const its = itemsOf(t); const list = its.length ? its : [{ q: 'Tự luận câu 1', max: 1 }];
    const low = role === 'check' && disagree;
    return { score: 0, feedback: 'ok', details: list.map((it, i) => ({ question: it.q, student_work: 'x = 1', status: 'correct', points: low && i === 0 ? 0 : it.max, max_points: it.max, comment: 'đ' })) };
  };
  const srv = http.createServer((req, res) => {
    let raw = ''; req.on('data', (d) => { raw += d; });
    req.on('end', async () => {
      const send = (body) => { res.setHeader('content-type', 'application/json'); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
      const at = req.url.match(/\/messages\/batches(?:\/(b\d+))?(\/results)?/);
      if (at && req.method === 'POST') { batches.push(JSON.parse(raw).requests); return send({ id: `b${batches.length}`, type: 'message_batch', processing_status: 'in_progress' }); }
      if (at && !at[2]) return send({ id: at[1], type: 'message_batch', processing_status: 'ended', results_url: `http://localhost:${srv.address().port}/v1/messages/batches/${at[1]}/results` });
      if (at) {
        const out = await Promise.all(batches[at[1].slice(1) - 1].map(async (q) => ({ custom_id: q.custom_id, result: { type: 'succeeded', message: await run(q.params, true) } })));
        return send(out.map((o) => JSON.stringify(o)).join('\n'));
      }
      send(await run(JSON.parse(raw), false));
    });
  });
  const run = async (p, batch) => {
    const content = p.messages[0].content;
      const t = content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      const role = /CÂU LỆNH CỦA GIÁO VIÊN \(chỉ là dữ liệu/.test(t) ? 'command' : /DANH SÁCH Ý CHẤM — mỗi/.test(t) ? 'rubric' : /CHỈ là BÀI LÀM viết tay/.test(t) ? 'attempted'
        : /CHỈ ĐỊNH VỊ/.test(t) ? 'annotate' : /Liệt kê TẤT CẢ số trang/.test(t) ? 'pages'
          : /NHIỆM VỤ CỦA BẠN/.test(t) ? 'review' : /haiku/.test(p.model) ? 'check' : 'grade';
      const h = crypto.createHash('sha1').update(`${p.model}|${p.output_config?.effort}`);
      let n = 0; let read = 0; const marks = [];
      for (const { cache_control: cc, ...b } of content) {
        h.update(JSON.stringify(b)); n += tokOf(b);
        const k = h.copy().digest('hex');
        if (cache.has(k)) read = n;
        if (cc) marks.push({ k, n });
      }
      if (!marks.length) read = 0;
      const last = marks.length ? marks[marks.length - 1].n : 0;
      const write = Math.max(0, last - read);
      calls.push({ role, batch, model: p.model, effort: p.output_config?.effort, max: p.max_tokens, content, read, write, input: n - read - write, marks: marks.length });
      await new Promise((r) => setTimeout(r, delay));
      marks.forEach((m) => cache.add(m.k));
      return { id: 'm', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply(role, t)) }],
        usage: { input_tokens: n - read - write, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: 1000 } };
  };
  const m = { srv, calls, cache, batches, of: (r) => calls.filter((c) => c.role === r), command: null };
  return m;
}
function setup(port) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tok-'));
  Object.assign(process.env, { DATA_DIR: dir, ANTHROPIC_API_KEY: 'sk-ant-api03-test_test_test_test_test', ANTHROPIC_BASE_URL: `http://localhost:${port}`, CLAUDE_BATCH: '0', CLAUDE_BATCH_WINDOW_MS: '80', CLAUDE_BATCH_POLL_MS: '40' });
  return dir;
}
function makePdf(texts) {
  const o = [null, '<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${texts.length} /Kids [${texts.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  texts.forEach((t, i) => {
    const s = `BT /F1 18 Tf 60 760 Td (${t}) Tj ET`;
    o[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    o[5 + i * 2] = `<< /Length ${s.length} >>\nstream\n${s}\nendstream`;
  });
  let out = '%PDF-1.4\n'; const off = [];
  for (let i = 1; i < o.length; i++) { off[i] = out.length; out += `${i} 0 obj\n${o[i]}\nendobj\n`; }
  const x = out.length;
  return Buffer.from(`${out}xref\n0 ${o.length}\n0000000000 65535 f \n${off.slice(1).map((v) => `${String(v).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${o.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`, 'latin1');
}
module.exports = { makeMock, setup, makePdf };
if (require.main !== module) return;

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`); } else { fail++; console.log(`  ❌ ${name} ${extra}`); } };
const PORT = 5961;

(async () => {
  const dir = setup(PORT); const m = makeMock();
  await new Promise((r) => m.srv.listen(PORT, r));
  const log = console.log; const quiet = async (fn) => { console.log = () => {}; try { return await fn(); } finally { console.log = log; } };
  const sharp = require('sharp');
  const { getDb } = require('./src/db/database'); await quiet(async () => getDb());
  const { gradeSubmission } = require('./src/services/aiGrading');
  const { annotatePages } = require('./src/services/aiMarks');
  const cc = require('./src/services/claudeClient');
  const jpg = async (v) => { const f = path.join(dir, `bai${v}.jpg`); await sharp({ create: { width: 600, height: 800, channels: 3, background: { r: v, g: 200, b: 200 } } }).jpeg().toFile(f); return f; };
  const subs = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map((i) => jpg(i * 20)));
  const key = path.join(dir, 'dapan.pdf'); fs.writeFileSync(key, makePdf(['Cau 1', 'Cau 2']));
  const exam = path.join(dir, 'de.pdf'); fs.writeFileSync(exam, makePdf(['De Cau 1', 'De Cau 2']));
  const page = async (f) => ({ data: fs.readFileSync(f), w: 600, h: 800 });
  const mark = async (f, r) => quiet(async () => annotatePages([await page(f)], { details: r.details, maxScore: 10, score: r.score, answerPath: key, feedback: '' }));

  log('\n═══ 1 bài lẻ: chấm → bút đỏ đọc lại cache file đáp án ═══');
  const r1 = await quiet(() => gradeSubmission(key, [subs[0]], 10, '', { examPath: exam }));
  await mark(subs[0], r1);
  const g = m.of('grade')[0]; const an = m.of('annotate')[0]; const rv = m.of('review')[0];
  ok('lượt chấm 1 và bút đỏ cùng model + cùng mức suy nghĩ medium', g.model === an.model && g.effort === 'medium' && an.effort === 'medium');
  ok('phân xử vẫn Opus, mức high', /opus/.test(rv.model) && rv.effort === 'high');
  ok('bút đỏ đọc cache ~11.000 token đáp án, không ghi thêm', an.read >= 11000 && an.write === 0, JSON.stringify({ r: an.read, w: an.write }));
  ok('phân xử bài đầu: không ghi cache thừa', rv.write === 0 && rv.read === 0);
  ok('max_tokens đủ rộng (≥ 32.000) để không bị cắt cụt', g.max >= 32000);
  ok('đáp án đứng trước đề, lời dặn khớp thứ tự', g.content[0].type === 'document' && g.content[1].type === 'document' && /tài liệu 1 là ĐÁP ÁN.*tài liệu 2 là ĐỀ BÀI/.test(g.content[2].text)
    && g.content[0].source.data === fs.readFileSync(key).toString('base64'));

  log('\n═══ Chấm nhanh: 3 bài cùng đề gọi một lúc ═══');
  m.calls.length = 0; m.cache.clear();
  const key2 = path.join(dir, 'dapan2.pdf'); fs.writeFileSync(key2, makePdf(['Cau 1 b', 'Cau 2 b']));
  const rs = await quiet(() => Promise.all(subs.slice(1, 4).map((f) => gradeSubmission(key2, [f], 10, '', { examPath: exam }))));
  ok('cả 3 bài có điểm', rs.every((r) => r.score === 10), JSON.stringify(rs.map((r) => r.score)));
  ok('đọc barem đúng 1 lần', m.of('rubric').length === 1);
  const gs = m.of('grade');
  ok('chỉ 1 bài ghi cache, 2 bài sau đọc lại', gs.filter((c) => c.write > 10000).length === 1 && gs.filter((c) => c.read > 10000).length === 2, JSON.stringify(gs.map((c) => [c.read, c.write])));
  await quiet(() => Promise.all(subs.slice(4, 7).map((f) => gradeSubmission(key2, [f], 10, '', { examPath: exam }))));
  const rvs = m.of('review');
  ok('phân xử nhiều bài cùng đề: ghi đúng 1 lần, về sau đọc lại', rvs.filter((c) => c.write > 0).length === 1, JSON.stringify(rvs.map((c) => [c.read, c.write])));
  await quiet(() => gradeSubmission(key2, [subs[7]], 10, '', { examPath: exam }));
  ok('… bài kế tiếp phân xử đọc được cache', m.of('review').pop().read > 20000);

  log('\n═══ Lưu barem vào DB: khởi động lại không trả tiền đọc lại ═══');
  m.calls.length = 0;
  for (const k of Object.keys(require.cache)) if (/services[\\/](aiGrading|aiStore)\.js$/.test(k)) delete require.cache[k];
  await quiet(() => require('./src/services/aiGrading').gradeSubmission(key2, [subs[0]], 10, '', { examPath: exam }));
  ok('"khởi động lại" → không gọi đọc barem nữa', m.of('rubric').length === 0);
  await quiet(() => require('./src/services/aiGrading').gradeSubmission(key2, [subs[0]], 8, '', { examPath: exam }).catch(() => {}));
  ok('đổi thang điểm → đọc lại barem', m.of('rubric').length >= 1);

  log('\n═══ File đáp án dài, chỉ chấm tự luận: gửi đúng trang ═══');
  m.calls.length = 0;
  const long = path.join(dir, 'dai.pdf'); fs.writeFileSync(long, makePdf(Array.from({ length: 12 }, (_, i) => `Cau ${i + 1}: loi giai chi tiet cua cau nay nam o day`)));
  const cfg = JSON.stringify({ multiple_choice: { enabled: true, count: 2, answers: ['A', 'B'], points: [0.25, 0.25] }, essay: { enabled: true, count: 1, points: [1], answers: [] } });
  const opts = { partsConfig: cfg, scope: { essay: true } };
  const g2 = require('./src/services/aiGrading').gradeSubmission;
  const rl = await quiet(() => g2(long, [subs[0]], 1, 'Chỉ chấm câu 7', opts));
  await quiet(async () => annotatePages([await page(subs[0])], { details: rl.details, maxScore: 1, score: 1, answerPath: long, feedback: '' }));
  const pg = m.of('pages'); const gl = m.of('grade')[0];
  ok('model nhẹ chọn trang 1 lần, có phạm vi + ghi chú giáo viên', pg.length === 1 && /haiku/.test(pg[0].model) && /TỰ LUẬN/.test(JSON.stringify(pg[0].content)) && /Chỉ chấm câu 7/.test(JSON.stringify(pg[0].content)));
  ok('lượt chấm gửi 2 trang ảnh đáp án thay cho cả PDF', !gl.content.some((b) => b.type === 'document') && /trang 7, 8/.test(gl.content[0].text));
  const al = m.of('annotate')[0];
  ok('bút đỏ dùng lại đúng các trang đó từ cache', !al.content.some((b) => b.type === 'document') && al.read > 2500 && al.write === 0, `${al.read}/${al.write}`);
  process.env.ANSWER_KEY_TRIM = 'off'; m.calls.length = 0;
  await quiet(() => g2(long, [subs[1]], 1, 'Chỉ chấm câu 7', opts));
  ok('ANSWER_KEY_TRIM=off → gửi cả file như cũ', m.of('grade')[0].content[0].type === 'document' && !m.of('pages').length);
  delete process.env.ANSWER_KEY_TRIM;

  log('\n═══ Hàng đợi: bỏ cache cho bài lẻ ═══');
  m.calls.length = 0;
  await quiet(() => cc.runInBatchScope(() => g2(key, [subs[2]], 10, '', {}), { cache: 'off', realtime: true }));
  ok('cache: off → lượt chấm không còn điểm cache nào', m.of('grade')[0].marks === 0 && m.of('check')[0].marks === 0);
  m.calls.length = 0;
  await quiet(() => cc.runInBatchScope(() => g2(key, [subs[3]], 10, '', {}), { cache: '1h', realtime: true }));
  ok('cache: 1h → cả 2 điểm cache đều 1 giờ', m.of('grade')[0].content.filter((b) => b.cache_control).length === 2 && m.of('grade')[0].content.filter((b) => b.cache_control).every((b) => b.cache_control.ttl === '1h'));

  log('\n═══ Gửi theo lô (−50%) ═══');
  process.env.CLAUDE_BATCH = '1'; m.calls.length = 0; m.cache.clear();
  const key3 = path.join(dir, 'dapan3.pdf'); fs.writeFileSync(key3, makePdf(['Cau 1 c', 'Cau 2 c']));
  const inLot = (f, opts2) => quiet(() => cc.runInBatchScope(() => g2(key3, [f], 10, '', {}), opts2));
  await inLot(subs[0], { cache: '1h' });
  ok('chấm + phân xử đều đi theo lô', m.of('grade')[0]?.batch && m.of('review')[0]?.batch);
  ok('phân xử trong lô không ghi cache thừa', m.of('review')[0]?.write === 0);
  await quiet(async () => annotatePages([await page(subs[0])], { details: [{ question: 'Tự luận câu 1', status: 'correct', points: 1, max_points: 1, comment: '' }], maxScore: 10, score: 10, answerPath: key3, feedback: '' }));
  const ab = m.of('annotate')[0];
  ok('bút đỏ gọi trực tiếp, đọc được cache 1 giờ do lô ghi', ab && !ab.batch && ab.read >= 11000 && ab.write === 0, JSON.stringify(ab && [ab.read, ab.write]));
  const nCalls = m.calls.length;
  await inLot(subs[0], { cache: 'off' });
  ok('chấm lại y hệt mà đổi cách dùng cache → dùng kết quả đã trả tiền', m.calls.length === nCalls, `${m.calls.length - nCalls} lượt gọi thừa`);

  m.srv.close(); require('./src/db/database').closeDb?.();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows giữ file */ }
  log(`\n${pass} đạt, ${fail} lỗi`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
