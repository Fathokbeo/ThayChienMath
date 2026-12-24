/**
 * Test "Chấm nhanh" (/api/quick-grading): giáo viên chấm bài không cần lớp.
 * Tự dựng máy chủ Claude GIẢ + máy chủ web riêng (database tạm) nên không tốn tiền, không cần chuẩn bị gì:
 *   node test-quick.js
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const sharp = require('sharp');

const PORT = Number(process.env.QUICK_PORT) || 5171;
const AI_PORT = PORT + 1;
const BASE = `http://localhost:${PORT}/api`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-'));
const TRIAL_DIR = path.join(__dirname, 'uploads/trial');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? '✅' : '❌'} ${name}${!cond && extra ? `  → ${extra}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Claude giả ───────────────────────────────────────────────────────
// Tên file gốc → [tên học sinh, lớp, new_paper, confidence]
const PAGES = {
  'an-1.jpg': ['Nguyễn Văn An', '9A', true, 0.95],
  'an-2.jpg': ['', '', false, 0.7],
  'binh-1.jpg': ['Trần Thị Bình', '9A', true, 0.9],
  'an-3.jpg': ['NGUYEN VAN AN', '9A', false, 0.6],
  'la.jpg': ['', '', true, 0.3],
  'cuong.jpg': ['Lê Cường', '9B', true, 0.92],
  'binh-2.jpg': ['Trần Thị Bình', '', true, 0.8],
};
const ai = {
  split: 0, grade: 0, exam: 0, rubric: 0, upright: 0,
  seen: [], gradeSeen: [], splitEdges: [],
  command: 0, commandOut: null, rubricSeen: [],
  failGrade: false, failUpright: false, wrongFirstUpright: false,
  cur: 0, max: 0,
};

// Tạo ảnh trắng có dải đen ở 1 cạnh ('tren' | 'phai' | 'duoi' | 'trai')
async function makeStripedJpg(width, height, edge) {
  const band = Math.max(12, Math.round(Math.min(width, height) * 0.12));
  const rect = edge === 'tren' ? { left: 0, top: 0, width, height: band }
    : edge === 'duoi' ? { left: 0, top: height - band, width, height: band }
      : edge === 'trai' ? { left: 0, top: 0, width: band, height }
        : { left: width - band, top: 0, width: band, height };
  const bar = await sharp({ create: { width: rect.width, height: rect.height, channels: 3, background: '#000' } }).png().toBuffer();
  return sharp({ create: { width, height, channels: 3, background: '#fff' } })
    .composite([{ input: bar, left: rect.left, top: rect.top }])
    .jpeg({ quality: 90 }).toBuffer();
}

// Tìm cạnh tối nhất của ảnh (ảnh trắng hoàn toàn → 'tren')
async function detectTopEdge(buf) {
  const { data, info } = await sharp(buf).greyscale().raw().toBuffer({ resolveWithObject: true });
  const W = info.width; const H = info.height; const ch = info.channels;
  const avg = (x1, y1, x2, y2) => {
    let s = 0; let c = 0;
    for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) { s += data[(y * W + x) * ch]; c++; }
    return c ? s / c : 255;
  };
  const bw = Math.max(2, Math.floor(W * 0.08)); const bh = Math.max(2, Math.floor(H * 0.08));
  const mx = Math.floor(W * 0.2); const my = Math.floor(H * 0.2);
  const scores = [
    ['tren', avg(mx, 0, W - mx, bh)],
    ['duoi', avg(mx, H - bh, W - mx, H)],
    ['trai', avg(0, my, bw, H - my)],
    ['phai', avg(W - bw, my, W, H - my)],
  ];
  scores.sort((a, b) => a[1] - b[1]);
  return scores[0][1] < 200 ? scores[0][0] : 'tren';
}

const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', async () => {
    const body = JSON.parse(raw || '{}');
    const contentBlocks = body.messages?.[0]?.content || [];
    const texts = contentBlocks.filter((b) => b.type === 'text').map((b) => b.text);
    const all = texts.join('\n');
    let out = '{}';
    const labels = [...all.matchAll(/^TRANG (\d+) \(tên file: (.+)\):$/gm)];
    if (all.includes('CÂU LỆNH CỦA GIÁO VIÊN (chỉ là dữ liệu')) {
      ai.command++;
      out = JSON.stringify(ai.commandOut || { but_do: {} });
    } else if (all.includes('cạnh nào của ảnh')) {
      ai.upright++;
      if (ai.failUpright) {
        res.writeHead(500, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'giả lỗi xoay' } }));
      }
      const imgs = contentBlocks.filter((b) => b.type === 'image' && b.source?.data);
      const pagesOut = [];
      for (let i = 0; i < imgs.length; i++) {
        let top = await detectTopEdge(Buffer.from(imgs[i].source.data, 'base64'));
        if (ai.wrongFirstUpright && top !== 'tren') {
          top = top === 'trai' ? 'phai' : top === 'phai' ? 'trai' : 'trai';
        }
        pagesOut.push({ image: i + 1, top });
      }
      if (ai.wrongFirstUpright) ai.wrongFirstUpright = false;
      out = JSON.stringify({ pages: pagesOut });
    } else if (labels.length) {
      ai.split++;
      ai.seen.push(all);
      for (const im of contentBlocks.filter((b) => b.type === 'image' && b.source?.data)) {
        ai.splitEdges.push(await detectTopEdge(Buffer.from(im.source.data, 'base64')));
      }
      out = JSON.stringify({ pages: labels.map(([, n, name]) => { const p = PAGES[name] || ['', '', false, 0.2]; return { page: +n, name: p[0], class: p[1], new_paper: p[2], confidence: p[3] }; }) });
    } else if (all.includes('lập DANH SÁCH Ý CHẤM')) {
      ai.rubric++;
      ai.rubricSeen.push(all);
      out = JSON.stringify({ items: [{ question: 'Tự luận câu I.1', max_points: 6, criteria: 'x' }, { question: 'Tự luận câu I.2', max_points: 4, criteria: 'y' }] });
    } else if (all.includes('Đây CHỈ là BÀI LÀM')) {
      out = JSON.stringify({ items: [{ question: 'Tự luận câu I.1', done: true, work: '1' }, { question: 'Tự luận câu I.2', done: true, work: '2' }] });
    } else if (all.includes('VAI TRÒ:')) {
      ai.grade++;
      ai.gradeSeen.push(all);
      if (all.includes('tài liệu 2 là ĐỀ BÀI')) ai.exam++;
      ai.cur++; ai.max = Math.max(ai.max, ai.cur);
      await sleep(120);
      ai.cur--;
      if (ai.failGrade) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'giả lỗi' } })); }
      out = JSON.stringify({ score: 8, feedback: 'Trình bày tốt, cần cẩn thận hơn.', details: [
        { question: 'Tự luận câu I.1', student_work: '1', status: 'correct', points: 6, max_points: 6, comment: 'đ' },
        { question: 'Tự luận câu I.2', student_work: '2', status: 'partial', points: 2, max_points: 4, comment: 'thiếu' }] });
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_x', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: out }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } }));
  });
});

// ── Tiện ích gọi API ─────────────────────────────────────────────────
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
let img;
const jpg = (name) => new File([img], name, { type: 'image/jpeg' });
const fd = (obj) => { const f = new FormData(); for (const [k, v] of Object.entries(obj)) (Array.isArray(v) ? v : [v]).forEach((x) => f.append(k, x)); return f; };
const by = (d, name) => d.submissions.find((s) => s.student_name === name);
const onDisk = (f) => fs.existsSync(path.join(TRIAL_DIR, f));

async function main() {
  img = await sharp({ create: { width: 300, height: 420, channels: 3, background: '#fff' } }).jpeg().toBuffer();

  // 1. Hàm gom trang (thuần)
  const { groupQuickPages } = require('./src/services/quickGrading');
  const P = (page, name, cls, new_paper, confidence) => ({ page, name, class: cls, new_paper, confidence });
  let g = groupQuickPages([P(1, 'Nguyễn Văn An', '9A', true, 0.9), P(2, '', '', false, 0.5), P(3, 'Bình', '', true, 0.8), P(4, 'nguyen van an', '', false, 0.4)], 5);
  ok('gom trang: cùng tên không dấu gộp lại, trang không tên nối trước', g.length === 2 && g[0].name === 'Nguyễn Văn An' && g[0].pages.join() === '1,2,4,5' && g[0].confidence === 0.9 && g[1].pages.join() === '3', JSON.stringify(g));
  g = groupQuickPages([P(1, 'Minh Anh', '9A', true, 0.9), P(2, 'Minh Anh', '9B', true, 0.9), P(3, '', '', true, 0.2), P(4, '', '', true, 0.2)], 4);
  ok('gom trang: cùng tên khác lớp + bài không tên không gộp', g.length === 4, JSON.stringify(g));
  g = groupQuickPages([], 3);
  ok('gom trang: AI không trả gì vẫn đủ trang', g.flatMap((x) => x.pages).join() === '1,2,3', JSON.stringify(g));

  // 2. Quyền
  const T = (await req('POST', '/auth/login', { json: { username: 'thaychien', password: '123456' } })).data.token;
  const AD = (await req('POST', '/auth/login', { json: { username: 'admin', password: 'admin123' } })).data.token;
  const G = (await req('POST', '/auth/register', { json: { full_name: 'Khach', email: `q${Date.now()}@test.vn`, password: 'matkhau123' } })).data.token;
  ok('đăng nhập', !!T && !!AD && !!G);
  ok('khách chưa liên kết Google → GOOGLE_REQUIRED', (await req('GET', '/quick-grading', { token: G })).data.code === 'GOOGLE_REQUIRED');
  ok('chưa đăng nhập → 401', (await req('GET', '/quick-grading')).status === 401);
  ok('danh sách ban đầu trống', (await req('GET', '/quick-grading', { token: T })).data.length === 0);

  // 3. Tạo đợt
  let r = await req('POST', '/quick-grading', { token: T, form: fd({ title: 'x', pdf: jpg('de.jpg') }) });
  ok('thiếu đáp án → 400', r.status === 400);
  r = await req('POST', '/quick-grading', { token: T, form: fd({ answer: jpg('da.jpg') }) });
  ok('chỉ cần đáp án, tên tự đặt', r.status === 201 && /^Chấm nhanh \d{2}\/\d{2}\/\d{4}$/.test(r.data.title) && r.data.pdf_file === null && r.data.max_score === 10, JSON.stringify(r.data));
  const id = r.data.id;
  r = await req('POST', '/quick-grading', { token: T, form: fd({ title: 'Có đề', max_score: '10', note: 'chấm thoáng', pdf: jpg('de.jpg'), answer: [jpg('da1.jpg'), jpg('da2.jpg')] }) });
  const id2 = r.data.id;
  ok('nhiều ảnh đáp án → ghép 1 PDF', r.status === 201 && /\.pdf$/.test(r.data.answer_file) && fs.readFileSync(path.join(TRIAL_DIR, r.data.answer_file)).subarray(0, 4).toString() === '%PDF', JSON.stringify(r.data));
  ok('thang điểm sai → 400', (await req('POST', '/quick-grading', { token: T, form: fd({ max_score: '0', answer: jpg('a.jpg') }) })).status === 400);
  ok('người khác không xem được đợt', (await req('GET', `/quick-grading/${id}`, { token: AD })).status === 404);
  ok('không lẫn vào "Chấm thử"', (await req('GET', '/trial/assignments', { token: AD })).data.length === 0);

  // 4. Tải ảnh + chia + chấm
  ok('chưa có ảnh mà bắt đầu → 400', (await req('POST', `/quick-grading/${id}/start`, { token: T })).status === 400);
  r = await req('POST', `/quick-grading/${id}/files`, { token: T, form: fd({ files: ['an-1.jpg', 'an-2.jpg', 'binh-1.jpg', 'an-3.jpg'].map(jpg) }) });
  ok('tải lượt 1', r.data.pending_files === 4, JSON.stringify(r.data));
  r = await req('POST', `/quick-grading/${id}/files`, { token: T, form: fd({ files: ['la.jpg', 'cuong.jpg'].map(jpg) }) });
  ok('tải lượt 2 nối tiếp', r.data.pending_files === 6);
  r = await req('POST', `/quick-grading/${id}/start`, { token: T });
  ok('bắt đầu', r.status === 200 && r.data.split_status === 'splitting', JSON.stringify(r.data));
  ok('đang chia mà bấm lại → 409', (await req('POST', `/quick-grading/${id}/start`, { token: T })).status === 409);
  const waitDone = async (bid) => {
    let d;
    for (let i = 0; i < 120; i++) {
      d = (await req('GET', `/quick-grading/${bid}`, { token: T })).data;
      if (d.split_status !== 'splitting' && !d.active_count) return d;
      await sleep(250);
    }
    return d;
  };
  let d = await waitDone(id);
  ok('chia đúng 4 học sinh', d.split_status === 'done' && d.submissions.length === 4 && d.pending_files === 0, JSON.stringify(d).slice(0, 600));
  ok('An 3 trang, Bình 1, Cường 1', by(d, 'Nguyễn Văn An')?.files.length === 3 && by(d, 'Trần Thị Bình')?.files.length === 1 && by(d, 'Lê Cường')?.files.length === 1);
  ok('sắp theo tên, bài chưa rõ tên xếp cuối', d.submissions.map((s) => s.student_name).join('|') === 'Nguyễn Văn An|Trần Thị Bình|Lê Cường|Chưa rõ tên 1', d.submissions.map((s) => s.student_name).join('|'));
  ok('đánh dấu tên chưa chắc', d.submissions[3].name_uncertain === true && d.submissions[0].name_uncertain === false);
  ok('tự chấm hết: điểm + nhận xét + chi tiết', d.graded_count === 4 && d.submissions.every((s) => s.grading_status === 'done' && s.score === 8 && s.feedback && JSON.parse(s.grading_details).length === 2), JSON.stringify(d.submissions[0]));
  ok('điểm trung bình', d.avg_score === 8);
  ok('đọc barem 1 lần', ai.rubric === 1, String(ai.rubric));
  ok('không quá 3 bài chấm cùng lúc', ai.max <= 6, String(ai.max));
  ok('không trừ lượt chấm thử', (await req('GET', '/trial/status', { token: T })).data.used === 0);
  ok('file bài làm chỉ chủ xem được', (await fetch(`http://localhost:${PORT}/uploads/trial/${d.submissions[0].files[0]}`)).status === 401);

  // 5. Sửa sau khi chia
  const unk = d.submissions[3]; const an = by(d, 'Nguyễn Văn An'); const binh = by(d, 'Trần Thị Bình');
  r = await req('PUT', `/quick-grading/submissions/${unk.id}/name`, { token: T, json: { full_name: 'Phạm Dung' } });
  ok('đổi tên', r.data.student_name === 'Phạm Dung' && r.data.name_uncertain === false, JSON.stringify(r.data));
  ok('tên trống → 400', (await req('PUT', `/quick-grading/submissions/${unk.id}/name`, { token: T, json: { full_name: ' ' } })).status === 400);
  ok('người khác đổi tên → 404', (await req('PUT', `/quick-grading/submissions/${unk.id}/name`, { token: AD, json: { full_name: 'X' } })).status === 404);
  r = await req('POST', `/quick-grading/submissions/${an.id}/move`, { token: T, json: { files: [an.files[2]], target_id: binh.id } });
  ok('chuyển trang sang bạn khác → 2 bài chờ chấm lại', by(r.data, 'Nguyễn Văn An').files.length === 2 && by(r.data, 'Trần Thị Bình').files.length === 2 && by(r.data, 'Trần Thị Bình').score === null && by(r.data, 'Nguyễn Văn An').score === null, JSON.stringify(r.data).slice(0, 500));
  r = await req('POST', `/quick-grading/submissions/${an.id}/move`, { token: T, json: { files: [an.files[1]], new_name: 'Võ Em' } });
  ok('tách thành học sinh mới', by(r.data, 'Võ Em')?.files.length === 1 && r.data.submissions.length === 5);
  ok('file không thuộc bài → 400', (await req('POST', `/quick-grading/submissions/${an.id}/move`, { token: T, json: { files: ['khac.jpg'], target_id: binh.id } })).status === 400);
  ok('đích là chính nó → 400', (await req('POST', `/quick-grading/submissions/${an.id}/move`, { token: T, json: { files: [an.files[0]], target_id: an.id } })).status === 400);
  const em = by(r.data, 'Võ Em');
  r = await req('POST', `/quick-grading/submissions/${em.id}/move`, { token: T, json: { files: em.files, target_id: an.id } });
  ok('chuyển hết trang → xóa học sinh nguồn', !by(r.data, 'Võ Em') && r.data.submissions.length === 4 && by(r.data, 'Nguyễn Văn An').files.length === 2);
  r = await req('POST', `/quick-grading/${id}/grade`, { token: T, json: {} });
  ok('chấm các bài chưa có điểm (2 bài)', r.data.queued === 2, JSON.stringify(r.data));
  d = await waitDone(id);
  ok('chấm lại xong', d.graded_count === 4);

  // 6. Thêm ảnh lượt sau: khớp đúng học sinh cũ
  await req('POST', `/quick-grading/${id}/files`, { token: T, form: fd({ files: [jpg('binh-2.jpg')] }) });
  await req('POST', `/quick-grading/${id}/start`, { token: T });
  d = await waitDone(id);
  ok('thêm ảnh sau → nối vào học sinh đã có và chấm lại', d.submissions.length === 4 && by(d, 'Trần Thị Bình').files.length === 3 && by(d, 'Trần Thị Bình').score === 8, JSON.stringify(d.submissions.map((s) => [s.student_name, s.files.length])));
  ok('báo AI các tên đã gặp', ai.seen[ai.seen.length - 1].includes('Trần Thị Bình'));

  // 7. Chấm tay + bút đỏ dùng chung API chấm thử
  const cu = by(d, 'Lê Cường');
  r = await req('PUT', `/trial/submissions/${cu.id}/grade`, { token: T, json: { score: 9.5, feedback: 'Tốt' } });
  ok('giáo viên sửa điểm tay (không cần Google)', r.status === 200, JSON.stringify(r.data));
  ok('mở được màn bút đỏ', (await req('GET', `/trial/submissions/${cu.id}/marks`, { token: T })).status === 200);
  ok('các mục khác của chấm thử vẫn cần Google', (await req('GET', '/trial/assignments', { token: T })).data.code === 'GOOGLE_REQUIRED');

  // 8. Có đề riêng + PDF quét + lỗi AI
  const { buildPdf, jpegPage } = require('./src/services/submissionPdf');
  const pg = await jpegPage(img);
  const scan = new File([buildPdf([pg, pg])], 'quet.pdf', { type: 'application/pdf' });
  await req('POST', `/quick-grading/${id2}/files`, { token: T, form: fd({ files: [scan] }) });
  ai.failGrade = true;
  await req('POST', `/quick-grading/${id2}/start`, { token: T });
  d = await waitDone(id2);
  ok('PDF bung thành 2 trang ảnh', d.submissions.length === 1 && d.submissions[0].files.length === 2 && d.submissions[0].files.every((f) => /\.jpg$/.test(f) && onDisk(f)), JSON.stringify(d).slice(0, 500));
  ok('AI lỗi → failed + lý do', d.submissions[0].grading_status === 'failed' && !!d.submissions[0].grading_error && d.failed_count === 1);
  ai.failGrade = false;
  await req('POST', `/quick-grading/${id2}/grade`, { token: T, json: {} });
  d = await waitDone(id2);
  ok('chấm lại bài lỗi', d.graded_count === 1 && d.failed_count === 0);
  ok('gửi kèm ĐỀ khi chấm', ai.exam > 0);

  // 8a. Sửa ghi chú cho AI sau khi đã tạo đợt
  ok('ghi chú lúc tạo đợt tới được AI', ai.gradeSeen.at(-1).includes('chấm thoáng'));
  r = await req('PUT', `/quick-grading/${id2}`, { token: T, json: { note: '  Sai đơn vị trừ 0,25đ  ' } });
  ok('sửa ghi chú: lưu được, giữ tên đợt và điểm cũ', r.status === 200 && r.data.note === 'Sai đơn vị trừ 0,25đ' && r.data.title === 'Có đề' && r.data.submissions[0].score === 8, JSON.stringify(r.data).slice(0, 300));
  ok('người khác sửa ghi chú → 404', (await req('PUT', `/quick-grading/${id2}`, { token: AD, json: { note: 'x' } })).status === 404);
  ok('ghi chú quá 2000 ký tự → 400', (await req('PUT', `/quick-grading/${id2}`, { token: T, json: { note: 'a'.repeat(2001) } })).status === 400);
  ok('không gửi gì → 400', (await req('PUT', `/quick-grading/${id2}`, { token: T, json: {} })).status === 400);
  ai.gradeSeen = [];
  await req('POST', `/quick-grading/${id2}/grade`, { token: T, json: { ids: [d.submissions[0].id] } });
  await waitDone(id2);
  ok('chấm lại: mọi lượt AI nhận ghi chú mới, không còn ghi chú cũ', ai.gradeSeen.length >= 2 && ai.gradeSeen.every((x) => x.includes('Sai đơn vị trừ 0,25đ') && !x.includes('chấm thoáng')), String(ai.gradeSeen.length));
  await req('PUT', `/quick-grading/${id2}`, { token: T, json: { title: 'Có đề' } });
  ok('đổi tên đợt không làm mất ghi chú', (await req('GET', `/quick-grading/${id2}`, { token: T })).data.note === 'Sai đơn vị trừ 0,25đ');
  ok('xóa trống ghi chú', (await req('PUT', `/quick-grading/${id2}`, { token: T, json: { note: '' } })).data.note === null);

  // 8a2. 1 file PDF gồm bài của mọi học sinh trong đợt
  const getPdf = async (bid, token) => { const x = await fetch(`${BASE}/quick-grading/${bid}/pdf`, { headers: { Authorization: `Bearer ${token}` } }); return { status: x.status, type: x.headers.get('content-type') || '', buf: Buffer.from(await x.arrayBuffer()) }; };
  const full = (await req('GET', `/quick-grading/${id}`, { token: T })).data;
  const wantPages = full.submissions.reduce((n, s) => n + (s.marked_files.length || s.files.length), 0);
  let pdf = await getPdf(id, T);
  ok('PDF cả đợt: đúng số trang', pdf.status === 200 && pdf.type.includes('pdf') && pdf.buf.toString('latin1').includes(`/Type /Pages /Count ${wantPages} `), `${pdf.status} cần ${wantPages}`);
  ok('PDF cả đợt: mục lục đủ mọi học sinh', pdf.buf.toString('latin1').includes(`/Type /Outlines /First`) && pdf.buf.toString('latin1').includes(`/Count ${full.submissions.length} >>`));
  ok('PDF: người khác → 404', (await getPdf(id, AD)).status === 404);
  const two = await Promise.all([getPdf(id, T), getPdf(id, T)]);
  ok('PDF: bấm 2 lần cùng lúc → chỉ dựng 1 file', two.map((x) => x.status).sort().join() === '200,429', two.map((x) => x.status).join());
  r = await req('POST', '/quick-grading', { token: T, form: fd({ answer: jpg('da.jpg') }) });
  ok('PDF: đợt chưa có bài → 400', (await getPdf(r.data.id, T)).status === 400);
  await req('DELETE', `/quick-grading/${r.data.id}`, { token: T });

  // 8b. Khách (Chấm thử): mỗi học sinh 1 lượt, hết lượt thì chỉ chấm đủ số lượt còn lại
  const Database = require('better-sqlite3');
  const sql = (q, ...a) => { const db = new Database(path.join(DATA_DIR, 'mathweb.db')); try { return db.prepare(q).run(...a); } finally { db.close(); } };
  const gid = JSON.parse(Buffer.from(G.split('.')[1], 'base64url')).id;
  sql('UPDATE users SET google_sub=? WHERE id=?', `g${Date.now()}`, gid);
  const quota = async () => (await req('GET', '/trial/status', { token: G })).data;
  const gWait = async (bid) => { let x; for (let i = 0; i < 120; i++) { x = (await req('GET', `/quick-grading/${bid}`, { token: G })).data; if (x.split_status !== 'splitting' && !x.active_count) return x; await sleep(250); } return x; };
  const names = ['an-1.jpg', 'binh-1.jpg', 'cuong.jpg', 'la.jpg', 'an-2.jpg'];
  r = await req('POST', '/quick-grading', { token: G, form: fd({ answer: jpg('da.jpg') }) });
  const gb = r.data.id;
  ok('khách tạo đợt, thấy số lượt', r.status === 201 && r.data.quota?.remaining === 3, JSON.stringify(r.data.quota));
  await req('POST', `/quick-grading/${gb}/files`, { token: G, form: fd({ files: names.map(jpg) }) });
  await req('POST', `/quick-grading/${gb}/start`, { token: G });
  let gd = await gWait(gb);
  ok('4 học sinh, 3 lượt → chấm 3, khóa 1', gd.submissions.length === 4 && gd.graded_count === 3 && gd.locked_count === 1 && gd.submissions.filter((s) => s.grading_status === 'quota').length === 1, JSON.stringify(gd).slice(0, 400));
  ok('đã trừ đúng 3 lượt', (await quota()).used === 3 && gd.quota.remaining === 0);
  ok('hết lượt bấm chấm tiếp → QUOTA_EXCEEDED', (await req('POST', `/quick-grading/${gb}/grade`, { token: G, json: {} })).data.code === 'QUOTA_EXCEEDED');
  await req('POST', `/quick-grading/${gb}/files`, { token: G, form: fd({ files: [jpg('binh-2.jpg')] }) });
  r = await req('POST', `/quick-grading/${gb}/start`, { token: G });
  ok('hết lượt bắt đầu đợt mới → QUOTA_EXCEEDED, giữ file chờ', r.data.code === 'QUOTA_EXCEEDED' && (await req('GET', `/quick-grading/${gb}`, { token: G })).data.pending_files === 1);
  sql('UPDATE users SET vip_until=? WHERE id=?', new Date(Date.now() + 864e5).toISOString(), gid);
  ai.failGrade = true;
  r = await req('POST', `/quick-grading/${gb}/grade`, { token: G, json: {} });
  ok('nâng VIP → chấm tiếp bài bị khóa', r.data.queued === 1 && r.data.locked === 0, JSON.stringify(r.data));
  await gWait(gb);
  ok('AI lỗi → hoàn lượt', (await quota()).used === 3, String((await quota()).used));
  ai.failGrade = false;
  await req('POST', `/quick-grading/${gb}/grade`, { token: G, json: {} });
  gd = await gWait(gb);
  ok('chấm đủ 4 bài, đã dùng 4 lượt', gd.graded_count === 4 && gd.locked_count === 0 && (await quota()).used === 4);
  ok('quá 100 file → 400', (await (async () => { let last; for (let k = 0; k < 6; k++) last = await req('POST', `/quick-grading/${gb}/files`, { token: G, form: fd({ files: Array.from({ length: 20 }, (_, i) => jpg(`x${k}-${i}.jpg`)) }) }); return last; })()).status === 400);
  await req('DELETE', `/quick-grading/${gb}`, { token: G });

  // 8c. Xoay đứng ảnh bài làm (chấm nhanh + bài cũ page_layout NULL + lỗi AI + tự sửa vòng 2)
  const sqlGet = (q, ...a) => { const db = new Database(path.join(DATA_DIR, 'mathweb.db')); try { return db.prepare(q).get(...a); } finally { db.close(); } };
  const fileInfo = async (f) => {
    const buf = fs.readFileSync(path.join(TRIAL_DIR, f));
    const m = await sharp(buf).metadata();
    return { w: m.width, h: m.height, top: await detectTopEdge(buf) };
  };
  const imgLeft = await makeStripedJpg(420, 300, 'trai');
  const imgRight = await makeStripedJpg(420, 300, 'phai');
  const imgDown = await makeStripedJpg(300, 420, 'duoi');

  r = await req('POST', '/quick-grading', { token: T, form: fd({ answer: jpg('da.jpg') }) });
  const ub = r.data.id;
  await req('POST', `/quick-grading/${ub}/files`, { token: T, form: fd({
    files: [
      new File([imgLeft], 'an-1.jpg', { type: 'image/jpeg' }),
      new File([imgRight], 'binh-1.jpg', { type: 'image/jpeg' }),
      new File([imgDown], 'cuong.jpg', { type: 'image/jpeg' }),
    ],
  }) });
  const origUploaded = JSON.parse(sqlGet('SELECT quick_pages FROM trial_assignments WHERE id=?', ub).quick_pages).map((x) => x.file);
  ai.splitEdges = [];
  ai.upright = 0;
  await req('POST', `/quick-grading/${ub}/start`, { token: T });
  let ud = await waitDone(ub);
  const fAn = await fileInfo(by(ud, 'Nguyễn Văn An').files[0]);
  const fBinh = await fileInfo(by(ud, 'Trần Thị Bình').files[0]);
  const fCuong = await fileInfo(by(ud, 'Lê Cường').files[0]);
  ok('xoay ảnh (a): trái/phải/dưới đều thành đứng trên, đổi kích thước đúng',
    fAn.top === 'tren' && fAn.w === 300 && fAn.h === 420
    && fBinh.top === 'tren' && fBinh.w === 300 && fBinh.h === 420
    && fCuong.top === 'tren' && fCuong.w === 300 && fCuong.h === 420,
    JSON.stringify({ fAn, fBinh, fCuong }));
  ok('xoay ảnh (b): file cũ đã bị xóa khỏi đĩa', origUploaded.every((f) => !onDisk(f)), JSON.stringify(origUploaded));
  ok('xoay ảnh (c): lúc AI đọc tên ảnh đã đứng', ai.splitEdges.length === 3 && ai.splitEdges.every((e) => e === 'tren'), JSON.stringify(ai.splitEdges));

  const uprightBeforeRegrade = ai.upright;
  await req('POST', `/quick-grading/${ub}/grade`, { token: T, json: { ids: [by(ud, 'Nguyễn Văn An').id] } });
  ud = await waitDone(ub);
  ok('xoay ảnh (d): chấm lại không hỏi xoay lần nữa', ai.upright === uprightBeforeRegrade, `${uprightBeforeRegrade} -> ${ai.upright}`);

  // (e) Bài cũ page_layout NULL với file nằm ngang → chấm lại thì được xoay
  const legacyFile = `legacy-${Date.now()}.jpg`;
  fs.writeFileSync(path.join(TRIAL_DIR, legacyFile), imgLeft);
  const anOldFile = by(ud, 'Nguyễn Văn An').files[0];
  sql('UPDATE trial_submissions SET files=?, page_layout=NULL, marks=NULL, marked_files=NULL WHERE id=?', JSON.stringify([legacyFile]), by(ud, 'Nguyễn Văn An').id);
  try { fs.unlinkSync(path.join(TRIAL_DIR, anOldFile)); } catch { /* bỏ qua */ }
  await req('POST', `/quick-grading/${ub}/grade`, { token: T, json: { ids: [by(ud, 'Nguyễn Văn An').id] } });
  ud = await waitDone(ub);
  const newAnFile = by(ud, 'Nguyễn Văn An').files[0];
  const fLegacy = await fileInfo(newAnFile);
  ok('xoay ảnh (e): bài cũ page_layout NULL được xoay khi chấm lại',
    newAnFile !== legacyFile && !onDisk(legacyFile) && fLegacy.top === 'tren' && fLegacy.w === 300 && fLegacy.h === 420,
    JSON.stringify({ legacyFile, newAnFile, fLegacy }));
  await req('DELETE', `/quick-grading/${ub}`, { token: T });

  // (f) AI xoay lỗi → vẫn chấm xong, ảnh giữ nguyên
  r = await req('POST', '/quick-grading', { token: T, form: fd({ answer: jpg('da.jpg') }) });
  const ubFail = r.data.id;
  await req('POST', `/quick-grading/${ubFail}/files`, { token: T, form: fd({ files: [new File([imgLeft], 'an-1.jpg', { type: 'image/jpeg' })] }) });
  const failOrigFile = JSON.parse(sqlGet('SELECT quick_pages FROM trial_assignments WHERE id=?', ubFail).quick_pages)[0].file;
  ai.failUpright = true;
  await req('POST', `/quick-grading/${ubFail}/start`, { token: T });
  const udFail = await waitDone(ubFail);
  ai.failUpright = false;
  const fFail = await fileInfo(udFail.submissions[0].files[0]);
  ok('xoay ảnh (f): AI xoay lỗi vẫn chấm xong và giữ nguyên ảnh gốc',
    udFail.submissions[0].grading_status === 'done' && udFail.submissions[0].score === 8
    && udFail.submissions[0].files[0] === failOrigFile && fFail.top === 'trai' && fFail.w === 420 && fFail.h === 300,
    JSON.stringify({ file: udFail.submissions[0].files[0], failOrigFile, fFail }));
  await req('DELETE', `/quick-grading/${ubFail}`, { token: T });

  // (g) AI trả nhầm chiều ở vòng 1 → vòng 2 tự sửa đúng, vòng 3 xác nhận
  r = await req('POST', '/quick-grading', { token: T, form: fd({ answer: jpg('da.jpg') }) });
  const ubWrong = r.data.id;
  await req('POST', `/quick-grading/${ubWrong}/files`, { token: T, form: fd({ files: [new File([imgLeft], 'an-1.jpg', { type: 'image/jpeg' })] }) });
  ai.wrongFirstUpright = true;
  ai.upright = 0;
  await req('POST', `/quick-grading/${ubWrong}/start`, { token: T });
  const udWrong = await waitDone(ubWrong);
  ai.wrongFirstUpright = false;
  const fWrong = await fileInfo(udWrong.submissions[0].files[0]);
  ok('xoay ảnh (g): AI trả nhầm vòng 1 → vòng 2 tự sửa đúng',
    ai.upright === 3 && fWrong.top === 'tren' && fWrong.w === 300 && fWrong.h === 420,
    JSON.stringify({ uprightCalls: ai.upright, fWrong }));
  await req('DELETE', `/quick-grading/${ubWrong}`, { token: T });

  // 8c. Câu lệnh cho AI
  const cmdOf = async (token) => (await req('GET', '/auth/ai-command', { token })).data.command;
  const newBatch = async (extra) => {
    const c = (await req('POST', '/quick-grading', { token: T, form: fd({ answer: jpg('da.jpg'), ...extra }) })).data;
    await req('POST', `/quick-grading/${c.id}/files`, { token: T, form: fd({ files: [new File([imgLeft], 'an-1.jpg', { type: 'image/jpeg' }), new File([imgLeft], 'binh-1.jpg', { type: 'image/jpeg' })] }) });
    return c;
  };
  ok('câu lệnh: chưa có câu lệnh chung', await cmdOf(T) === '');
  ok('câu lệnh: các đợt không ghi gì thì không tốn lượt đọc câu lệnh nào thừa', ai.command <= 2, String(ai.command));
  ai.commandOut = { chia_diem: 'Câu I.1 được 7 điểm', loi_phe: 'xưng thầy gọi em', xoay_trang: 90, but_do: { mau: 'xanh_la', diem_tong_kem_thang: true } };
  ai.command = 0; ai.upright = 0; ai.rubricSeen = []; ai.gradeSeen = [];
  const cb = await newBatch({ note: 'Lệnh A: câu I.1 được 7 điểm, xưng thầy gọi em' });
  ok('câu lệnh: mặc định chỉ áp dụng bài này, không lưu chung', cb.note.startsWith('Lệnh A') && await cmdOf(T) === '');
  await req('POST', `/quick-grading/${cb.id}/start`, { token: T });
  let cd = await waitDone(cb.id);
  const cAn = by(cd, 'Nguyễn Văn An');
  ok('câu lệnh: cả đợt chỉ đọc 1 lần', ai.command === 1, String(ai.command));
  ok('câu lệnh: chia điểm vào barem', ai.rubricSeen.length === 1 && ai.rubricSeen[0].includes('Câu I.1 được 7 điểm'), String(ai.rubricSeen.length));
  ok('câu lệnh: lượt chấm nhận nguyên văn + lời phê theo lệnh', ai.gradeSeen.every((x) => x.includes('CÂU LỆNH ƯU TIÊN CAO NHẤT') && x.includes('Lệnh A') && x.includes('ĐÚNG theo câu lệnh')));
  ok('câu lệnh: đánh dấu lời phê riêng', cd.submissions.every((x) => x.feedback_custom === 1));
  const fCmd = await fileInfo(cAn.files[0]);
  ok('câu lệnh: xoay đúng góc đã ra lệnh, không hỏi AI', ai.upright === 0 && fCmd.top === 'tren' && fCmd.w === 300, JSON.stringify({ u: ai.upright, fCmd }));
  const mk = JSON.parse(sqlGet('SELECT marks FROM trial_submissions WHERE id=?', cAn.id).marks);
  ok('câu lệnh: bút màu xanh, điểm dạng 8/10', mk.pages.flat().length > 0 && mk.pages.flat().every((x) => x.c === '#14803C') && mk.pages.flat().some((x) => x.text === '8/10'), JSON.stringify(mk).slice(0, 200));
  await req('POST', `/quick-grading/${cb.id}/grade`, { token: T, json: { ids: [cAn.id] } });
  cd = await waitDone(cb.id);
  ok('câu lệnh: chấm lại không xoay chồng lần nữa', by(cd, 'Nguyễn Văn An').files[0] === cAn.files[0] && ai.command === 1);
  ai.commandOut = { xoay_trang: 'tat', but_do: { bat: false } };
  await req('PUT', `/quick-grading/${cb.id}`, { token: T, json: { note: 'Lệnh B: không viết bút đỏ', note_scope: 'all' } });
  ok('câu lệnh: chọn "mọi bài về sau" → lưu vào tài khoản mình', await cmdOf(T) === 'Lệnh B: không viết bút đỏ');
  ok('câu lệnh: tài khoản khác không bị ảnh hưởng', sqlGet('SELECT COUNT(*) c FROM users WHERE ai_command IS NOT NULL').c === 1);
  await req('POST', `/quick-grading/${cb.id}/grade`, { token: T, json: { ids: [cAn.id] } });
  cd = await waitDone(cb.id);
  const cAn2 = by(cd, 'Nguyễn Văn An');
  ok('câu lệnh: đổi lệnh rồi chấm lại → bỏ bút đỏ, vẫn có điểm, lời phê về mặc định', cAn2.score === 8 && cAn2.marked_files.length === 0 && cAn2.feedback_custom === 0 && by(cd, 'Trần Thị Bình').marked_files.length === 1, JSON.stringify(cAn2));
  ai.upright = 0;
  const cb2 = await newBatch({ note: 'Lệnh C: không tự xoay' });
  await req('POST', `/quick-grading/${cb2.id}/start`, { token: T });
  const cd2 = await waitDone(cb2.id);
  ok('câu lệnh: tắt tự xoay → giữ nguyên ảnh', ai.upright === 0 && (await fileInfo(by(cd2, 'Nguyễn Văn An').files[0])).top === 'trai');
  ok('câu lệnh: lưu riêng 1 bài không đổi câu lệnh chung', await cmdOf(T) === 'Lệnh B: không viết bút đỏ');
  r = await req('PUT', '/auth/ai-command', { token: T, json: { command: '' } });
  ok('câu lệnh: bỏ câu lệnh chung', r.status === 200 && await cmdOf(T) === '');
  ok('câu lệnh: quá dài / chưa đăng nhập bị chặn', (await req('PUT', '/auth/ai-command', { token: T, json: { command: 'a'.repeat(2001) } })).status === 400 && (await req('GET', '/auth/ai-command')).status === 401);
  ai.commandOut = null;
  await req('DELETE', `/quick-grading/${cb.id}`, { token: T });
  await req('DELETE', `/quick-grading/${cb2.id}`, { token: T });

  // 9. Dọn dẹp
  const files = d.submissions[0].files;
  ok('đổi tên đợt', (await req('PUT', `/quick-grading/${id2}`, { token: T, json: { title: 'Đề 2' } })).status === 200);
  ok('danh sách có 2 đợt, mới trước', (await req('GET', '/quick-grading', { token: T })).data.map((x) => x.id).join() === `${id2},${id}`);
  await req('DELETE', `/quick-grading/${id2}`, { token: T });
  ok('xóa đợt → xóa file', !files.some(onDisk) && !onDisk(d.answer_file) && (await req('GET', `/quick-grading/${id2}`, { token: T })).status === 404);
  r = await req('DELETE', `/quick-grading/submissions/${cu.id}`, { token: T });
  ok('xóa 1 bài', r.status === 200 && (await req('GET', `/quick-grading/${id}`, { token: T })).data.submissions.length === 3);
  await req('DELETE', `/quick-grading/${id}`, { token: T });
}

(async () => {
  console.log('\n═══ TEST CHẤM NHANH ═══\n');
  await new Promise((r) => mock.listen(AI_PORT, r));
  let log = '';
  const srv = spawn(process.execPath, ['src/server.js'], { cwd: __dirname, env: { ...process.env, PORT, DATA_DIR, SEED_DEMO: '1', NODE_ENV: 'test', GEMINI_API_KEY: '', OPENAI_API_KEY: '',
    ANTHROPIC_API_KEY: 'sk-ant-api03-test_test_test_test_test', ANTHROPIC_BASE_URL: `http://localhost:${AI_PORT}` } });
  srv.stdout.on('data', (c) => { log += c; }); srv.stderr.on('data', (c) => { log += c; });
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(`${BASE}/public/ads`); break; } catch { await sleep(250); } }
    await main();
  } catch (e) { fail++; console.error('  ❌ Lỗi chạy test:', e); }
  if (fail) console.log(`\n--- log máy chủ (cuối) ---\n${log.slice(-3000)}`);
  srv.kill(); mock.close();
  await sleep(500);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* Windows còn giữ file */ }
  console.log(`\nKết quả: ${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})();
