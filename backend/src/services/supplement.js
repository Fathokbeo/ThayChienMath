// "BỔ TRỢ" — bài tập luyện thêm theo từng câu của BTVN.
//
// Giáo viên: bấm "AI soạn bổ trợ" ở trang bài tập. AI đọc FILE ĐỀ (+ file đáp án nếu có) và soạn SẴN cho MỖI CÂU
// của đề 2–3 câu luyện thêm (câu dễ: 2, câu trung bình/khó: 3), cùng dạng kiến thức nhưng đổi số liệu/tình huống.
// Giáo viên tự viết LỆNH (prompt) cho AI và chọn dạng câu: trắc nghiệm A/B/C/D, trả lời ngắn, hoặc trộn cả hai.
// Kết quả lưu ở homework.supplement (JSON), lệnh ở homework.supplement_prompt.
//
// Học sinh: sau khi bài được chấm (và tới giờ xem đáp án), phần "BT bổ trợ" lấy các câu đã soạn sẵn ỨNG VỚI
// NHỮNG CÂU HỌC SINH LÀM SAI (hoặc đúng một phần) — khớp theo nhãn câu trong chi tiết chấm (grading_details).
//
// Khóa câu (key): 'mc:N' Trắc nghiệm câu N · 'tf:N' Đúng/Sai câu N · 'sa:N' Trả lời ngắn câu N ·
//                 'q:N' câu/bài N của phần tự luận hoặc đề HSA (đánh số chung).
const fs = require('fs');
const path = require('path');
const { getDb } = require('../db/database');
const { claudeReady, aiOffError, fileBlock, text, generate } = require('./claudeClient');
const { parsePartsConfig, partEnabled, parseHsaConfig } = require('./homeworkParts');

const HW_DIR = path.join(__dirname, '../../uploads/homework');
const FORMATS = { mc: 'trắc nghiệm 4 phương án A/B/C/D', short: 'trả lời ngắn (đáp án là 1 số hoặc biểu thức ngắn)', mixed: 'trộn: câu tính toán ra số dùng trả lời ngắn, còn lại trắc nghiệm A/B/C/D' };
const PART_CODE = { multiple_choice: 'mc', true_false: 'tf', short_answer: 'sa' };
const CODE_LABEL = { mc: 'Trắc nghiệm câu', tf: 'Đúng/Sai câu', sa: 'Trả lời ngắn câu', q: 'Câu' };
const DIFFS = ['easy', 'medium', 'hard'];

// Nhãn câu trong chi tiết chấm → khóa câu. null = không nhận ra số câu (vd nhận xét chung cả phần).
function keyOfLabel(label) {
  const s = String(label || '').trim();
  let m;
  if ((m = /^Trắc nghiệm câu\s*(\d+)/i.exec(s))) return `mc:${+m[1]}`;
  if ((m = /^Đúng\s*\/\s*Sai câu\s*(\d+)/i.exec(s))) return `tf:${+m[1]}`;
  if ((m = /^Trả lời ngắn câu\s*(\d+)/i.exec(s))) return `sa:${+m[1]}`;
  // Tự luận / HSA: "Tự luận câu 4a", "Câu 4.b", "Tự luận câu Bài 3", "Tự luận câu IV.c" (số La Mã) → số câu chính
  if ((m = /(?:câu|bài)\s*(?:bài\s*)?(\d+)/i.exec(s))) return `q:${+m[1]}`;
  if ((m = /(?:câu|bài)\s*(?:bài\s*)?([IVXL]+)(?![A-Za-z])/.exec(s)) || (m = /^([IVXL]+)(?![A-Za-z])/.exec(s))) {
    const n = romanToInt(m[1]);
    if (n) return `q:${n}`;
  }
  if ((m = /(\d+)/.exec(s))) return `q:${+m[1]}`;
  return null;
}
function romanToInt(r) {
  const v = { I: 1, V: 5, X: 10, L: 50 };
  let n = 0;
  for (let i = 0; i < r.length; i++) n += v[r[i]] < (v[r[i + 1]] || 0) ? -v[r[i]] : v[r[i]];
  return n > 0 && n < 60 ? n : 0;
}

// Mô tả cấu trúc đề cho AI (đề THPT chia phần đánh số lại từ 1; HSA/tự luận đánh số chung)
function structureNote(hw) {
  if (hw.exam_type === 'hsa') {
    const cfg = parseHsaConfig(hw.hsa_config);
    return `Đề kiểu HSA${cfg ? ` gồm ${cfg.questions.length} câu` : ''}, đánh số chung Câu 1, Câu 2, … → dùng "part": "q".`;
  }
  const cfg = parsePartsConfig(hw.parts_config);
  if (!cfg) return 'Đề tự luận (hoặc không rõ cấu trúc): đánh số theo Câu/Bài trong đề → dùng "part": "q", "number" = số câu/bài (La Mã thì đổi ra số: I=1, II=2…; câu có ý a, b, c thì gộp chung 1 mục theo câu chính).';
  const parts = [];
  if (partEnabled(cfg, 'multiple_choice')) parts.push(`Phần Trắc nghiệm ${cfg.multiple_choice.count} câu → "part": "mc", number 1..${cfg.multiple_choice.count}`);
  if (partEnabled(cfg, 'true_false')) parts.push(`Phần Đúng/Sai ${cfg.true_false.count} câu → "part": "tf", number 1..${cfg.true_false.count}`);
  if (partEnabled(cfg, 'short_answer')) parts.push(`Phần Trả lời ngắn ${cfg.short_answer.count} câu → "part": "sa", number 1..${cfg.short_answer.count}`);
  if (partEnabled(cfg, 'essay')) parts.push('Phần Tự luận → "part": "q", "number" = số câu/bài tự luận như ghi trong đề (đánh số La Mã thì đổi ra số: I=1, II=2…; câu có ý a, b, c thì gộp chung 1 mục theo câu chính)');
  return `Đề chia phần, MỖI PHẦN đánh số lại từ câu 1:\n- ${parts.join('\n- ')}`;
}

function clean(s, max = 2000) { return String(s == null ? '' : s).trim().slice(0, max); }

// Chuẩn hóa kết quả AI → { items: [{ key, part, number, label, difficulty, questions: [{ type, text, options?, answer, explanation }] }] }
// perQuestion (tùy chọn): số câu bổ trợ tối đa cho mỗi câu gốc (mặc định 3)
function normalizeSupplement(parsed, format, perQuestion) {
  const perQ = Number.isInteger(perQuestion) && perQuestion > 0 ? perQuestion : 3;
  const raw = Array.isArray(parsed?.items) ? parsed.items : [];
  const items = []; const seen = new Set();
  raw.forEach((it) => {
    const part = ['mc', 'tf', 'sa', 'q'].includes(it?.part) ? it.part : 'q';
    const number = parseInt(it?.number);
    if (!(number > 0)) return;
    const key = `${part}:${number}`;
    if (seen.has(key)) return;
    const difficulty = DIFFS.includes(it?.difficulty) ? it.difficulty : 'medium';
    const questions = (Array.isArray(it?.questions) ? it.questions : []).map((q) => {
      let type = q?.type === 'short' ? 'short' : 'mc';
      if (format === 'mc') type = 'mc';
      if (format === 'short') type = 'short';
      const out = { type, text: clean(q?.text), answer: '', explanation: clean(q?.explanation, 1500) };
      if (type === 'mc') {
        const opts = (Array.isArray(q?.options) ? q.options : []).slice(0, 4).map((o) => clean(o, 400).replace(/^[A-D][.)]\s*/, ''));
        if (opts.length !== 4 || opts.some((o) => !o)) return null;
        out.options = opts;
        const a = clean(q?.answer, 5).toUpperCase().charAt(0);
        if (!/[ABCD]/.test(a)) return null;
        out.answer = a;
      } else {
        out.answer = clean(q?.answer, 200);
        if (!out.answer) return null;
      }
      return out.text ? out : null;
    }).filter(Boolean).slice(0, perQ);
    if (!questions.length) return;
    seen.add(key);
    items.push({ key, part, number, label: clean(it?.label, 80) || `${CODE_LABEL[part]} ${number}`, difficulty, questions });
  });
  const order = { mc: 0, tf: 1, sa: 2, q: 3 };
  items.sort((a, b) => order[a.part] - order[b.part] || a.number - b.number);
  return items;
}

async function generateSupplement(hw, { prompt, format }) {
  if (!claudeReady()) throw aiOffError();
  const pdf = hw.pdf_file ? path.join(HW_DIR, hw.pdf_file) : null;
  if (!pdf || !fs.existsSync(pdf)) throw Object.assign(new Error('Bài tập chưa có file đề (PDF) để AI đọc'), { status: 400 });
  const ans = hw.answer_file ? path.join(HW_DIR, hw.answer_file) : null;
  return generateSupplementFromFiles({ pdfPath: pdf, answerPath: ans, prompt, format, structure: structureNote(hw) });
}

// Lõi soạn bổ trợ từ đường dẫn file (dùng cho BTVN và "Chấm bài" dùng thử). structure mặc định: đề tự luận.
// perQuestion (số nguyên, chỉ trang dùng thử): MỖI câu của đề soạn đúng chừng ấy câu. Không có → như cũ (2–3 câu).
async function generateSupplementFromFiles({ pdfPath, answerPath, prompt, format, structure, perQuestion }) {
  const perQ = Number.isInteger(perQuestion) && perQuestion > 0 ? perQuestion : null;
  if (!claudeReady()) throw aiOffError();
  if (!pdfPath || !fs.existsSync(pdfPath)) throw Object.assign(new Error('Chưa có file đề để AI đọc'), { status: 400 });
  const pdf = pdfPath; const ans = answerPath || null;
  const content = [text('FILE ĐỀ BÀI TẬP VỀ NHÀ:'), await fileBlock(pdf)];
  if (ans && fs.existsSync(ans)) content.push(text('FILE ĐÁP ÁN / LỜI GIẢI (để hiểu đúng ý từng câu):'), await fileBlock(ans));
  const fmt = FORMATS[format] || FORMATS.mc;
  content.push(text(`Bạn là giáo viên Toán THPT Việt Nam. Hãy soạn BÀI TẬP BỔ TRỢ cho đề bài tập về nhà ở trên.

Cấu trúc đề:
${structure || structureNote({})}

YÊU CẦU:
- Đọc TỪNG CÂU của đề (mọi phần). Với MỖI câu, đánh giá độ khó ("easy" | "medium" | "hard") và soạn câu luyện thêm cùng dạng kiến thức/kĩ năng nhưng ĐỔI số liệu hoặc tình huống (không chép lại đề):
  ${perQ ? `MỖI câu của đề (kể cả câu dễ) → soạn ĐÚNG ${perQ} câu, từ dễ hơn câu gốc một chút đến ngang câu gốc.` : 'câu dễ → 2 câu; câu trung bình hoặc khó → 3 câu (từ dễ hơn câu gốc một chút đến ngang câu gốc).'}
- Dạng câu bổ trợ: ${fmt}.
- Trắc nghiệm: đúng 4 phương án (không ghi chữ A/B/C/D ở đầu phương án), chỉ 1 đáp án đúng, phương án nhiễu hợp lý (sai lầm hay gặp).
- Trả lời ngắn: đáp án là 1 số (dùng dấu phẩy thập phân kiểu Việt Nam) hoặc biểu thức ngắn.
- Web hiển thị CHỮ THƯỜNG (không có LaTeX): viết công thức bằng ký hiệu Unicode dễ đọc, vd x², x³, √(x+1), π, ≤, ≥, ≠, ∞, →, ∈, phân số dạng (a+b)/c, log₂x, sin²x. KHÔNG dùng LaTeX, KHÔNG dùng dấu $. Lời giải ngắn gọn 1–3 dòng.
${prompt ? `\nLỆNH RIÊNG CỦA GIÁO VIÊN (ưu tiên làm theo, miễn không trái các yêu cầu định dạng ở trên):\n"""${clean(prompt, 3000)}"""\n` : ''}
Chỉ trả về JSON THUẦN (không markdown, không giải thích):
{"items":[{"part":"mc|tf|sa|q","number":<số câu>,"label":"<nhãn câu như trong đề, vd Câu 3>","difficulty":"easy|medium|hard","questions":[{"type":"mc|short","text":"<đề câu bổ trợ>","options":["...","...","...","..."],"answer":"<A|B|C|D hoặc đáp án ngắn>","explanation":"<lời giải ngắn>"}]}]}`));
  const { out } = await generate('extract', content, (raw) => {
    const s = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
    const { parseJsonLoose } = require('./aiGrading');
    const items = normalizeSupplement(parseJsonLoose(s), format, perQ || undefined);
    if (!items.length) throw new Error('AI không soạn được câu nào');
    return items;
  }, 'supplement', { maxTokens: 32000 });
  return out;
}

// Việc soạn đang chạy (theo id bài tập) — giáo viên bấm xong có thể rời trang, quay lại vẫn thấy "đang soạn"
const jobs = new Map(); // hwId → { startedAt, error }

function startGeneration(hwId, { prompt, format }) {
  const db = getDb();
  const hw = db.prepare('SELECT * FROM homework WHERE id=?').get(hwId);
  if (!hw) throw Object.assign(new Error('Không tìm thấy bài tập'), { status: 404 });
  if (jobs.get(hwId)?.running) throw Object.assign(new Error('AI đang soạn bổ trợ cho bài này, đợi một chút'), { status: 409 });
  if (!claudeReady()) throw aiOffError();
  if (!hw.pdf_file) throw Object.assign(new Error('Bài tập chưa có file đề (PDF) để AI đọc'), { status: 400 });
  const fmt = FORMATS[format] ? format : 'mc';
  db.prepare('UPDATE homework SET supplement_prompt=? WHERE id=?').run(clean(prompt, 3000) || null, hwId);
  const job = { running: true, startedAt: new Date().toISOString(), error: null };
  jobs.set(hwId, job);
  generateSupplement(hw, { prompt, format: fmt })
    .then((items) => {
      db.prepare('UPDATE homework SET supplement=? WHERE id=?')
        .run(JSON.stringify({ generated_at: new Date().toISOString(), format: fmt, items }), hwId);
      console.log(`[supplement] ✅ Bài tập #${hwId}: soạn ${items.reduce((n, it) => n + it.questions.length, 0)} câu bổ trợ cho ${items.length} câu`);
      jobs.delete(hwId);
    })
    .catch((err) => {
      console.error(`[supplement] #${hwId}: ${err.message}`);
      job.running = false;
      job.error = err.code === 'AI_OFF' ? err.message : `AI soạn bổ trợ lỗi: ${String(err.message).slice(0, 200)}`;
    });
  return job;
}

function parseSupplement(raw) {
  try { const s = JSON.parse(raw || 'null'); return s && Array.isArray(s.items) ? s : null; } catch { return null; }
}

// Trạng thái + nội dung cho trang giáo viên
function supplementState(hw) {
  const job = jobs.get(hw.id);
  return {
    supplement: parseSupplement(hw.supplement),
    prompt: hw.supplement_prompt || '',
    generating: !!job?.running,
    error: job && !job.running ? job.error : null,
    has_pdf: !!hw.pdf_file,
    ai_ready: claudeReady(),
  };
}

// Giáo viên sửa tay (xóa câu / sửa nội dung): nhận lại danh sách items, chuẩn hóa như kết quả AI
function saveEdited(hwId, items, format) {
  const db = getDb();
  const cur = parseSupplement(db.prepare('SELECT supplement FROM homework WHERE id=?').get(hwId)?.supplement);
  const norm = normalizeSupplement({ items: (items || []).map((it) => ({ ...it, number: it.number })) }, 'any');
  db.prepare('UPDATE homework SET supplement=? WHERE id=?')
    .run(norm.length ? JSON.stringify({ generated_at: cur?.generated_at || new Date().toISOString(), format: format || cur?.format || 'mc', items: norm }) : null, hwId);
  return norm;
}

// Câu bổ trợ ứng với các câu học sinh làm SAI / đúng một phần
function supplementForDetails(supplementRaw, gradingDetailsRaw) {
  const sup = parseSupplement(supplementRaw);
  if (!sup) return [];
  let details = [];
  try { details = JSON.parse(gradingDetailsRaw || '[]'); } catch { details = []; }
  if (!Array.isArray(details)) return [];
  const byKey = new Map(sup.items.map((it) => [it.key, it]));
  const out = []; const used = new Set();
  details.filter((d) => d && (d.status === 'wrong' || d.status === 'partial')).forEach((d) => {
    const key = keyOfLabel(d.question);
    if (!key) return;
    let it = byKey.get(key);
    // Đề tự luận/HSA AI có thể gắn nhầm phần: câu "q:N" khớp mục duy nhất có cùng số câu
    if (!it && key.startsWith('q:')) {
      const same = sup.items.filter((x) => x.number === +key.slice(2));
      if (same.length === 1) it = same[0];
    }
    if (!it || used.has(it.key)) return;
    used.add(it.key);
    out.push({ ...it, source: { question: d.question, status: d.status } });
  });
  return out;
}

module.exports = { startGeneration, supplementState, saveEdited, supplementForDetails, keyOfLabel, normalizeSupplement, parseSupplement, generateSupplementFromFiles, FORMATS };
