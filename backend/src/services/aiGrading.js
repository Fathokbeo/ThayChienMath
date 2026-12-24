const fs = require('fs');
const { parsePartsConfig, partEnabled, describeAnswerKey, describeStudentAnswers } = require('./homeworkParts');
const {
  CLAUDE_ROLES, claudeReady, fileBlock, text, cached, generate, parseError, aiStats,
} = require('./claudeClient');
const aiStore = require('./aiStore');
const { readCommand } = require('./aiCommand');
const { answerBlocks } = require('./answerKeyPages');

// Mọi việc AI (chấm bài, đọc barem, đọc đáp án…) chạy bằng Claude — xem services/claudeClient.js (vai trò → model,
// gom lô Batch API −50%, lưu cache đề + barem). Không còn dùng Gemini.

// Đọc JSON từ câu trả lời của AI, tự sửa lỗi nhẹ hay gặp: dấu \ của công thức (vd \frac) không hợp lệ trong
// JSON, dấu phẩy thừa trước ] hoặc }. Hỏng hẳn (vd bị cắt cụt) → ném lỗi "parse" để thử model khác.
// Lệnh LaTeX bắt đầu bằng b/f/n/r/t TRÙNG với ký tự thoát hợp lệ của JSON (\f, \t…) nên JSON.parse KHÔNG báo lỗi
// mà lặng lẽ biến "\frac" thành ký tự điều khiển + "rac" → nhân đôi dấu \ của các lệnh này trước khi đọc.
const LATEX_LIKE_ESCAPES = /\\(?=(?:frac|tfrac|dfrac|forall|times|theta|tan|text|textbf|triangle|top|to|beta|binom|bar|boxed|bigg?|right|rightarrow|rho|rangle|neq|nabla|notin)(?![a-zA-Z]))/g;

function parseJsonLoose(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) throw parseError('AI không trả về định dạng JSON hợp lệ');
  const raw = m[0].replace(LATEX_LIKE_ESCAPES, '\\\\');
  try { return JSON.parse(raw); } catch { /* thử sửa bên dưới */ }
  const fixed = raw
    .replace(/\\(?!["\\/bfnrt]|u[0-9a-fA-F]{4})/g, '\\\\')
    .replace(/,\s*([\]}])/g, '$1');
  try { return JSON.parse(fixed); } catch (e) { throw parseError(`JSON không hợp lệ: ${e.message}`); }
}

// Hai kết quả chấm coi là "khớp" (không cần lượt rà soát thứ 3) khi tổng điểm lệch rất ít VÀ
// các câu chung tên có cùng đánh giá đúng/sai/một phần.
function resultsAgree(r1, r2, maxScore) {
  const tol = Math.max(0.25, maxScore * 0.025);
  if (Math.abs(r1.score - r2.score) > tol) return false;
  const st2 = new Map(r2.details.map((d) => [d.question.toLowerCase(), d.status]));
  let compared = 0, diff = 0;
  r1.details.forEach((d) => {
    const s = st2.get(d.question.toLowerCase());
    if (s) { compared++; if (s !== d.status) diff++; }
  });
  return compared === 0 || diff / compared <= 0.1;
}

// ── BAREM CÓ CẤU TRÚC: đọc file đáp án 1 lần → danh sách ý chấm + điểm tối đa từng ý (cache theo file) ──
// Đo trên 12 bài thật (đề KT HK2 Toán 6, so với điểm GV chấm tay): AI tự đặt điểm tối đa sai (ý 0,5đ thành 1đ),
// cho điểm cả ý học sinh không làm, chấm bài vẽ hình quá dễ → điểm cao hơn GV trung bình 0,5đ. Cố định khung
// ý + điểm tối đa từ barem rồi ép mọi lượt chấm theo đúng khung đó (hệ thống tự kiểm, không tin con số AI tự đặt).
// Barem đọc xong lưu cả vào DB (aiStore) → server khởi động lại không phải trả tiền Opus đọc lại đề.
const rubricCache = new Map(); // khóa (file đáp án + đề + thang điểm) → Promise<items>

async function extractRubricItems(answerFilePath, maxScore, examFilePath = null, change = '') {
  const prompt = `Đây là FILE ĐỀ + HƯỚNG DẪN CHẤM (barem) của một bài kiểm tra môn Toán, thang ${maxScore} điểm.
NHIỆM VỤ: lập DANH SÁCH Ý CHẤM — mỗi phần tử là một ĐƠN VỊ CHO ĐIỂM nhỏ nhất theo barem, kèm điểm tối đa.
Quy tắc:
- Trắc nghiệm: mỗi câu 1 ý, tên "TN câu <n>", criteria = "Đáp án đúng: <chữ cái>".
- Tự luận: mỗi ý nhỏ của đề 1 phần tử, tên "Tự luận câu <số bài>.<ý>" (vd "Tự luận câu I.1", "Tự luận câu III.2a"); bài không chia ý thì "Tự luận câu <số bài>".
- Bài VẼ HÌNH / bài barem chấm theo TỪNG YÊU CẦU (vd "mỗi ý vẽ đúng được 0,25 điểm"): tách MỖI yêu cầu thành 1 phần tử riêng, tên "Tự luận câu <số bài>.<thứ tự>" (vd "Tự luận câu IV.1"), criteria ghi rõ yêu cầu đó.
- criteria: tóm tắt NGẮN các bước được điểm theo barem (kèm điểm từng bước) và đáp số đúng; ghi cả các ghi chú trừ điểm của barem liên quan ý đó.
- Chia điểm nhỏ đến 0,25. Barem KHÔNG ghi điểm chi tiết cho ý/bước nào thì TỰ CHIA theo các bước lời giải (mỗi bước 0,25) và ghi rõ trong criteria, mở đầu bằng "(tự chia) ".
- max_points lấy ĐÚNG theo barem. TỔNG max_points của mọi phần tử PHẢI bằng ${maxScore}.
${change ? `YÊU CẦU CỦA GIÁO VIÊN VỀ CÁCH CHIA ĐIỂM — ƯU TIÊN HƠN BAREM, phần không nhắc tới vẫn theo barem:
"""${change}"""
- Đổi điểm một câu thì chia lại các ý của câu đó theo tỉ lệ trong barem; các câu còn lại chỉnh sao cho tổng vẫn bằng ${maxScore}, trừ khi yêu cầu nói khác.
- Chỉ chấm một số câu thì CHỈ liệt kê các câu đó, giữ điểm theo barem (tổng được nhỏ hơn ${maxScore}).
- Điểm cộng thêm là một ý riêng, tên bắt đầu bằng "Điểm cộng" (tổng được lớn hơn ${maxScore}).
` : ''}Chỉ trả về JSON THUẦN: {"items": [{"question": "...", "max_points": <số>, "criteria": "..."}]}
Viết công thức dạng chữ thường (vd 3/4, x^2), KHÔNG dùng LaTeX và KHÔNG dùng dấu \\ trong JSON.`;
  const { out, modelName } = await generate('rubric', [
    ...(examFilePath ? [text('ĐỀ BÀI (để đối chiếu số câu, điểm từng câu ghi trên đề):'), await fileBlock(examFilePath), text('ĐÁP ÁN / HƯỚNG DẪN CHẤM:')] : []),
    await fileBlock(answerFilePath), text(prompt)], (text) => {
    const items = (parseJsonLoose(text).items || [])
      .map((it) => ({ question: String(it.question || '').trim().slice(0, 100), max_points: round2(parseFloat(it.max_points)), criteria: String(it.criteria || '').slice(0, 600) }))
      .filter((it) => it.question && isFinite(it.max_points) && it.max_points > 0);
    const total = round2(items.reduce((s, it) => s + it.max_points, 0));
    const names = new Set(items.map((it) => normQ(it.question)));
    // Tổng không khớp thang điểm / trùng tên ý → barem đọc sai, thử model khác
    // Giáo viên ra lệnh chia điểm lại: chỉ chấm vài câu → tổng nhỏ hơn; phần vượt chỉ được là "Điểm cộng"
    const base = round2(items.filter((it) => !isBonus(it.question)).reduce((s, it) => s + it.max_points, 0));
    const badTotal = change ? base > maxScore + 0.01 : Math.abs(total - maxScore) > 0.01;
    if (!items.length || badTotal || names.size !== items.length) {
      throw parseError(`barem đọc được tổng ${total}/${maxScore}, ${items.length} ý`);
    }
    return items;
  }, 'rubric-items');
  console.log(`[aiGrading] Đã lập barem có cấu trúc (${modelName}): ${out.length} ý, tổng ${maxScore}đ`);
  return out;
}

// Lỗi (không đọc được barem hợp lệ) → null: chấm theo cách cũ, lần sau thử lại (không cache lỗi)
async function getRubricItems(answerFilePath, maxScore, examFilePath = null, change = '') {
  const key = aiStore.keyOf('rubric:v1', aiStore.fileStamp(answerFilePath), aiStore.fileStamp(examFilePath), maxScore, ...(change ? [change] : []));
  // Lưu Promise (không phải kết quả) → nhiều bài cùng đề chấm song song chỉ đọc barem 1 lần
  if (!rubricCache.has(key)) {
    const saved = aiStore.getJson(key);
    rubricCache.set(key, Array.isArray(saved) && saved.length ? Promise.resolve(saved) : extractRubricItems(answerFilePath, maxScore, examFilePath, change).then((items) => {
      aiStore.setJson(key, items);
      return items;
    }).catch((err) => {
      rubricCache.delete(key); // không cache lỗi
      if (err.code === 'AI_OFF') throw err;
      console.error(`[aiGrading] không lập được barem có cấu trúc (${err.message}) → chấm theo barem tự do`);
      return null;
    }));
  }
  return rubricCache.get(key);
}

const normQ = (q) => String(q || '').toLowerCase().normalize('NFC').replace(/\s+/g, '').replace(/[–—:]/g, '-');
const isBonus = (q) => /^điểm\s*cộng/i.test(String(q || '').normalize('NFC').trim());
const NO_WORK_RE = /^\s*(không\s*(làm|có|thấy|trình\s*bày|tìm\s*thấy)|bỏ\s*trống|để\s*trống|trống|chưa\s*làm|n\/a|none)\b/i;

// Ép kết quả AI về đúng khung barem: đúng danh sách ý, điểm ≤ điểm tối đa, ý không có bài làm = 0,
// ý AI bỏ sót = 0 (ghi chú). Khớp quá ít ý → coi như trả lời hỏng để thử model khác.
function conformToRubric(parsed, items, creditBlank = false) {
  const byName = new Map(parsed.details.map((d) => [normQ(d.question), d]));
  let matched = 0;
  const details = items.map((it) => {
    const d = byName.get(normQ(it.question));
    if (!d) return { question: it.question, status: 'wrong', points: 0, max_points: it.max_points, comment: 'Không tìm thấy bài làm cho ý này.' };
    matched++;
    let pts = Math.min(it.max_points, Math.max(0, d.points != null ? d.points : (d.status === 'correct' ? it.max_points : 0)));
    let comment = d.comment;
    if (!creditBlank && !isBonus(it.question) && NO_WORK_RE.test(d.student_work || '') && pts > 0) { pts = 0; comment = `Không có bài làm cho ý này (0đ). ${comment}`.slice(0, 900); }
    pts = round2(pts);
    return { question: it.question, status: pts >= it.max_points ? 'correct' : pts <= 0 ? 'wrong' : 'partial', points: pts, max_points: it.max_points, comment };
  });
  if (matched < Math.ceil(items.length * 0.6)) throw parseError(`kết quả chỉ khớp ${matched}/${items.length} ý của barem`);
  parsed.details = details;
  parsed.score = round2(details.reduce((s, d) => s + d.points, 0));
  return parsed;
}

// ── LƯỢT CHÉP BÀI ĐỘC LẬP: chỉ đưa BÀI LÀM (không kèm đáp án) để xác định học sinh có làm từng ý không ──
// Đo trên bài thật: khi đọc chung với file đáp án, AI hay lấy LỜI GIẢI trong đáp án làm bài của học sinh → cho
// trọn điểm cả bài học sinh bỏ trống (vd 1 em không làm Bài V vẫn được 1đ). Lượt này không thấy đáp án nên không
// thể nhầm; ý nó xác định "không làm" bị ép về 0 điểm ở mọi lượt chấm.
async function detectAttempted(subBlocks, items) {
  const prompt = `Đây CHỈ là BÀI LÀM viết tay của học sinh (ảnh/PDF, có thể nhiều trang, thứ tự trang có thể lộn xộn). KHÔNG có đề, KHÔNG có đáp án.
Với MỖI ý trong danh sách dưới đây, xác định học sinh CÓ trình bày bài làm cho ý đó trong các trang này hay không, và chép NGẮN GỌN kết quả/đáp số cuối cùng học sinh viết.
- "done": true nếu có bài làm (kể cả làm sai, làm dở); false nếu KHÔNG tìm thấy bất kỳ nội dung nào của ý đó (bỏ trống, không có trang nào viết ý đó).
- Có viết nhưng chữ mờ / khó đọc / trang bị xoay: vẫn done = true (KHÔNG coi là bỏ trống).
- Trắc nghiệm: done = true nếu học sinh có ghi chữ cái đáp án cho câu đó.
- Vẽ hình: done = true nếu có hình vẽ tương ứng.
Danh sách ý:
${items.map((it) => `- "${it.question}": ${it.criteria.slice(0, 120)}`).join('\n')}
Chỉ trả về JSON THUẦN: {"items": [{"question": "<đúng tên ý>", "done": true|false, "work": "<kết quả học sinh viết, hoặc rỗng>"}]}
Không dùng LaTeX, không dùng dấu \\ trong JSON.`;
  const { out, modelName } = await generate('attempted', [...subBlocks, text(prompt)], (text) => {
    const rows = (parseJsonLoose(text).items || []).filter((r) => r && r.question);
    if (rows.length < Math.ceil(items.length * 0.6)) throw parseError(`lượt chép bài chỉ có ${rows.length}/${items.length} ý`);
    return new Map(rows.map((r) => [normQ(r.question), r.done !== false]));
  }, 'attempted');
  const missing = items.filter((it) => out.get(normQ(it.question)) === false).map((it) => it.question);
  console.log(`[AI grading] lượt chép bài (${modelName}): học sinh không làm ${missing.length} ý${missing.length ? ` (${missing.join(', ')})` : ''}`);
  return out;
}

// Ý mà lượt chép bài độc lập xác định "không làm" → 0 điểm (chấm lại tổng)
function zeroNotAttempted(result, attempted) {
  if (!result || !attempted) return result;
  result.details = result.details.map((d) => (attempted.get(normQ(d.question)) === false && d.points > 0 && !isBonus(d.question)
    ? { ...d, points: 0, status: 'wrong', comment: `Học sinh không làm ý này (0đ). ${d.comment}`.slice(0, 900) }
    : d));
  result.score = round2(result.details.reduce((s, d) => s + (d.points || 0), 0));
  return result;
}

// Gộp 2 kết quả CÙNG khung barem (khi lượt phân xử lỗi): chấm có lợi cho học sinh → mỗi ý lấy lượt có điểm CAO hơn,
// và đánh dấu "? GV xem lại" để giáo viên soát. Nhận xét chung lấy của lượt 1 (model mạnh).
function mergeConservative(r1, r2) {
  const by2 = new Map(r2.details.map((d) => [normQ(d.question), d]));
  const details = r1.details.map((d1) => {
    const d2 = by2.get(normQ(d1.question));
    if (!d2 || Math.abs(d2.points - d1.points) < 1e-6) return d1;
    const hi = d2.points > d1.points ? d2 : d1;
    return { ...hi, comment: `? GV xem lại: hai lượt chấm khác nhau (${d1.points}đ / ${d2.points}đ), tạm lấy mức có lợi. ${hi.comment}`.slice(0, 900) };
  });
  return { ...r1, details, score: round2(details.reduce((s, d) => s + d.points, 0)) };
}

// ── CHỈ GỬI CÁC TRANG ĐÁP ÁN CẦN CHẤM (cách của web APLUS Hoàng Mai) ────────────────────────────────
// Bài chỉ nhờ AI chấm TỰ LUẬN (hoặc vài phần) mà file đáp án dài → model nhẹ chọn trang 1 lần cho cả lớp, các lượt chấm chỉ
// gửi mấy trang đó. Chọn sai / lỗi / file ngắn → gửi cả file như cũ. Tắt: ANSWER_KEY_TRIM=off trong .env.
async function chooseAnswerPages(file, contextText) {
  const prompt = `Trên đây là file ĐÁP ÁN / HƯỚNG DẪN CHẤM (PDF) của một đề Toán.
Phạm vi cần chấm và ghi chú của giáo viên:
${contextText.trim()}

Liệt kê TẤT CẢ số trang (đánh số từ 1, theo thứ tự trang trong file) chứa ĐỀ / ĐÁP ÁN / LỜI GIẢI / BIỂU ĐIỂM của ĐÚNG các câu cần chấm, kể cả trang lời giải viết tràn sang.
KHÔNG lấy trang chỉ có câu ngoài phạm vi chấm, lý thuyết hay ví dụ.
"questions": mọi câu cần chấm, "label" chép đúng như in trong file (vd "Câu 22", "Bài 3").
Chỉ trả về JSON THUẦN: {"pages":[18,19],"questions":[{"label":"Câu 22","page":18}]}`;
  const { out } = await generate('pages', [await fileBlock(file), text(prompt)], (raw) => {
    const j = parseJsonLoose(raw);
    if (!Array.isArray(j.pages)) throw parseError('không có danh sách trang');
    return { pages: j.pages, labels: (Array.isArray(j.questions) ? j.questions : []).map((q) => String(q?.label || '').trim()).filter(Boolean) };
  }, 'answer-pages', { maxTokens: 8000, forceRealtime: true });
  return out;
}

// Lời phê viết theo câu lệnh của giáo viên → feedback_custom (bảng Nhận xét hiện nguyên văn thay vì tự soạn 3 dòng)
async function gradeSubmission(answerFilePath, submissionFilePaths, maxScore = 10, gradingNote = '', opts = {}) {
  const r = await gradeWithAi(answerFilePath, submissionFilePaths, maxScore, gradingNote, opts);
  return { ...r, feedback_custom: !!(await readCommand(gradingNote)).feedback && !!String(r.feedback || '').trim() };
}

async function gradeWithAi(answerFilePath, submissionFilePaths, maxScore = 10, gradingNote = '', opts = {}) {
  const { partsConfig = null, scope = null, studentAnswers = null, examPath = null } = opts; // examPath: file ĐỀ riêng (khi file đáp án không kèm đề)
  const cfg = parsePartsConfig(partsConfig);
  const command = await readCommand(gradingNote); // câu lệnh của giáo viên đã tách theo từng bước

  // Phần nào AI cần chấm (scope do hàng đợi truyền vào). Bài cũ (không cfg) → chấm toàn bộ kiểu tự luận.
  const gradePart = (k) => {
    if (!cfg) return false;
    if (k === 'essay') return scope ? !!scope.essay : partEnabled(cfg, 'essay');
    return partEnabled(cfg, k) && (scope ? !!scope[k] : true);
  };
  const objOnly = { multiple_choice: gradePart('multiple_choice'), true_false: gradePart('true_false'), short_answer: gradePart('short_answer') };
  const gradeObjective = objOnly.multiple_choice || objOnly.true_false || objOnly.short_answer;
  const gradeEssay = cfg ? gradePart('essay') : true; // bài cũ: chấm toàn bộ như tự luận

  // File đáp án (PDF) — thường gồm đề + hướng dẫn chấm/barem; có thể không có nếu chỉ chấm phần objective
  const hasAnswerFile = !!answerFilePath && fs.existsSync(answerFilePath);
  const hasExamFile = !!examPath && fs.existsSync(examPath);
  const rubricItems = !cfg && hasAnswerFile ? await getRubricItems(answerFilePath, maxScore, hasExamFile ? examPath : null, command.rubric) : null;
  const rubricBlockFor = (items) => (items
    ? `\nDANH SÁCH Ý CHẤM (lập từ barem — BẮT BUỘC: "details" có ĐÚNG ${items.length} dòng theo đúng thứ tự, ĐÚNG tên "question" và ĐÚNG "max_points" dưới đây; không thêm, không gộp, không đổi tên):\n${items.map((it) => `- "${it.question}" (tối đa ${it.max_points}đ): ${it.criteria}`).join('\n')}\n`
    : '');
  const rubricBlock = rubricBlockFor(rubricItems);

  // Đáp án học sinh đã điền ở giao diện (cho phần khách quan) — dùng thay cho việc dò trong ảnh.
  const studentText = (cfg && gradeObjective && studentAnswers) ? describeStudentAnswers(cfg, studentAnswers) : '';

  // Học sinh có thể nộp nhiều file (nhiều ảnh / PDF) — chuẩn hóa về mảng
  const subPaths = (Array.isArray(submissionFilePaths) ? submissionFilePaths : [submissionFilePaths]).filter(Boolean);
  for (const p of subPaths) {
    if (!fs.existsSync(p)) throw new Error('File bài nộp không tồn tại');
  }
  // Phải có ÍT NHẤT một nguồn bài làm: ảnh, hoặc đáp án học sinh đã điền sẵn.
  if (subPaths.length === 0 && !studentText) throw new Error('Không có bài làm để AI chấm');

  const noteBlock = gradingNote && gradingNote.trim()
    ? `\nGHI CHÚ CHẤM CỦA GIÁO VIÊN — CÂU LỆNH ƯU TIÊN CAO NHẤT (BẮT BUỘC tuân theo: chấm phần nào, chấm theo kiểu gì, trừ / chia điểm thế nào, viết "comment" và lời phê "feedback" ra sao). Câu lệnh ĐÈ LÊN mọi quy tắc ở trên: chỗ nào mâu thuẫn thì làm theo câu lệnh, chỗ nào câu lệnh không nhắc tới thì vẫn theo các quy tắc trên. Phần câu lệnh về bút đỏ, xoay trang do bước khác làm, bỏ qua ở đây. Khoản trừ điểm chung cho cả bài thì trừ vào ý phù hợp nhất và ghi rõ trong "comment". Vẫn trả về đúng định dạng JSON:\n"""${gradingNote.trim()}"""\n`
    : '';

  // Khối đáp án (key) của các phần objective AI phụ trách
  const answerKeyBlock = gradeObjective
    ? `\nĐÁP ÁN CÁC PHẦN (key chính thức — dùng để so chấm):\n${describeAnswerKey(cfg, objOnly)}\n`
    : '';

  // Thứ tự gửi Claude: [file đáp án] [đề] [hướng dẫn chấm — giống nhau cho cả lớp, LƯU CACHE tới đây]
  // [ảnh bài làm] [phần riêng của bài này]. Các bài sau của cùng đề chỉ tính ~10% giá phần được cache.
  const answerDocNote = hasAnswerFile && hasExamFile
    ? 'HAI TÀI LIỆU Ở ĐẦU (ngay trước đoạn hướng dẫn này): tài liệu 1 là ĐÁP ÁN / BAREM (hướng dẫn chấm) chính thức, tài liệu 2 là ĐỀ BÀI — dùng để lấy đáp án đúng và BAREM ĐIỂM TỪNG BƯỚC cho MỌI phần. TUYỆT ĐỐI không coi lời giải trong các tài liệu này là bài làm của học sinh.\n\n'
    : hasAnswerFile
    ? 'TÀI LIỆU Ở ĐẦU (ngay trước đoạn hướng dẫn này): ĐỀ BÀI / ĐÁP ÁN / BAREM (hướng dẫn chấm) chính thức — dùng để lấy đáp án đúng và BAREM ĐIỂM TỪNG BƯỚC cho MỌI phần. TUYỆT ĐỐI không coi lời giải trong tài liệu này là bài làm của học sinh.\n\n'
    : '';
  const subDocNote = subPaths.length > 1
    ? `CÁC TÀI LIỆU NGAY PHÍA TRÊN (sau phần hướng dẫn chấm): ${subPaths.length} ảnh/trang BÀI LÀM CỦA HỌC SINH — xem xét TẤT CẢ như một bài liền mạch.\n`
    : subPaths.length === 1
      ? 'TÀI LIỆU NGAY PHÍA TRÊN (sau phần hướng dẫn chấm): BÀI LÀM CỦA HỌC SINH (ảnh/PDF, có thể nhiều trang).\n'
      : '(Không có ảnh bài làm — học sinh điền đáp án khách quan ở giao diện, xem mục ĐÁP ÁN HỌC SINH ĐÃ ĐIỀN.)\n';

  // Đáp án học sinh đã điền sẵn ở giao diện (nếu có) — dùng làm bài làm cho phần khách quan.
  const studentBlock = studentText
    ? `\nĐÁP ÁN HỌC SINH ĐÃ ĐIỀN Ở GIAO DIỆN (dùng CHÍNH cái này làm bài làm của học sinh cho các phần khách quan, KHÔNG cần dò trong ảnh):\n${studentText}\n`
    : '';

  // Phạm vi chấm (chỉ những phần được giao)
  const scopeNames = [];
  if (objOnly.multiple_choice) scopeNames.push('TRẮC NGHIỆM');
  if (objOnly.true_false) scopeNames.push('ĐÚNG/SAI');
  if (objOnly.short_answer) scopeNames.push('TRẢ LỜI NGẮN');
  if (gradeEssay) scopeNames.push('TỰ LUẬN');
  const scopeBlock = cfg
    ? `\nCHỈ CHẤM CÁC PHẦN SAU (các phần khác đã được hệ thống tự chấm, BỎ QUA): ${scopeNames.join(', ') || '(không có)'}\n`
    : '\nCHẤM TOÀN BỘ BÀI LÀM (mọi phần có trong đề, kể cả trắc nghiệm nếu có), đúng theo thang điểm của đề/barem.\n';

  // CÁCH CHẤM CỐ ĐỊNH (chuẩn chấm bút đỏ APLUS) — thay cho mọi quy tắc chấm cũ. Chỉ GHI CHÚ CHẤM của giáo viên
  // (noteBlock, đặt cuối prompt) mới được đè lên các nguyên tắc này.
  const ruleLines = [
    '- NGUYÊN TẮC CHẤM (cố định, áp dụng cho mọi phần):\n'
    + '  1. Đối chiếu TỪNG Ý với đề + hướng dẫn chấm (HDC). Thang điểm chia nhỏ đến 0,25, tổng đúng bằng thang điểm của bài. HDC thiếu điểm chi tiết thì TỰ CHIA theo các bước lời giải và ghi rõ cách chia trong "comment" (mở đầu "(tự chia)").\n'
    + '  2. CHẤM THOÁNG, CÓ LỢI CHO HỌC SINH: chữ xấu, mờ, sửa đè hoặc viết hai đáp án → chọn cách hiểu có lợi nếu hợp lí.\n'
    + '  3. Cách làm khác mà đúng vẫn cho ĐỦ điểm (ghi "cách khác, đúng").\n'
    + '  4. Lỗi kéo theo chỉ trừ MỘT lần: bước sai thì không có điểm bước đó; các bước sau làm đúng dựa trên kết quả sai vẫn được điểm (ghi "lỗi kéo theo").\n'
    + '  5. Trang / đoạn KHÔNG ĐỌC ĐƯỢC thì KHÔNG tự cho 0: chấm phần đọc được, mở đầu "comment" của ý đó bằng "? GV xem lại: <lí do>".\n'
    + '  6. Trang xoay ngang hoặc ngược thì xoay lại rồi mới đọc. Tờ 2 / trang sau ghép đúng vào bài theo họ tên, nét chữ và số thứ tự câu.\n'
    + '  7. Chỗ học sinh BỎ TRỐNG (không có bài làm của chính ý đó, chỉ chép đề) → 0 điểm, ghi "bỏ trống: 0". Không suy ra bài làm của ý này từ ý khác hay từ đáp án.',
  ];
  if (objOnly.multiple_choice) ruleLines.push('- TRẮC NGHIỆM: mỗi câu đúng đáp án thì đủ điểm câu, sai thì 0; "comment" ghi đáp án học sinh chọn và đáp án đúng.');
  if (objOnly.true_false) {
    const tfEven = !!(cfg && cfg.true_false && cfg.true_false.tfMode === 'even');
    ruleLines.push(tfEven
      ? '- ĐÚNG/SAI (mỗi câu 4 ý a,b,c,d): chia ĐỀU — mỗi ý đúng = 25% điểm câu (đúng 1 ý = 0.25, 2 ý = 0.5, 3 ý = 0.75, cả 4 ý = 1.0; TỈ LỆ trên điểm câu, quy đổi sang điểm thực tế).'
      : '- ĐÚNG/SAI (mỗi câu 4 ý a,b,c,d): chấm theo CHUẨN THPT — trong 1 câu: đúng 1 ý = 0.1, đúng 2 ý = 0.25, đúng 3 ý = 0.5, đúng cả 4 ý = 1.0 (TỈ LỆ trên điểm câu, quy đổi sang điểm thực tế).');
  }
  if (objOnly.short_answer) ruleLines.push('- TRẢ LỜI NGẮN: chấp nhận mọi cách viết tương đương về mặt toán học (vd "1/2" = "0,5" = "0.5"; "2" = "2,0"; bỏ qua khác biệt khoảng trắng, dấu phẩy/chấm thập phân, hoa/thường).');
  const objectiveRules = `\nCÁCH CHẤM:\n${ruleLines.join('\n')}\n`;

  // Hướng dẫn AI lấy bài làm khách quan từ đâu: từ đáp án đã điền sẵn, hay tự dò trong ảnh.
  const imageScanNote = gradeObjective
    ? (studentText
        ? '\nLƯU Ý: Học sinh ĐÃ điền sẵn đáp án các phần khách quan ở giao diện (mục ĐÁP ÁN HỌC SINH ĐÃ ĐIỀN). Hãy dùng CHÍNH các đáp án đó để chấm. Câu nào chưa có đáp án đúng sẵn (ghi "ĐỌC TỪ FILE ĐÁP ÁN") thì TÌM đáp án đúng trong FILE ĐÁP ÁN (PDF) rồi so chấm.\n'
        : '\nLƯU Ý: Học sinh KHÔNG điền đáp án ở giao diện cho các phần khách quan cần chấm — hãy TỰ DÒ bài làm các phần đó ngay trong ẢNH rồi so với đáp án để chấm. Câu nào chưa có đáp án đúng sẵn thì TÌM trong FILE ĐÁP ÁN.\n')
    : '';

  // promptBody: vai trò + ngữ cảnh + quy tắc (dùng chung cho mọi lượt). jsonFormatBlock tách riêng
  // để có thể chèn thêm reviewBlock (kết quả 2 lượt đầu) vào GIỮA cho lượt rà soát.
  const makePromptBody = (rubricText) => `${answerDocNote}VAI TRÒ: Bạn là một giáo viên Toán xuất sắc, giàu kinh nghiệm giảng dạy và chấm thi cấp THCS/THPT, tư duy logic chặt chẽ, am hiểu cách trình bày bài giải tự luận, chấm theo chuẩn chấm bút đỏ APLUS: công tâm, thoáng, có lợi cho học sinh.
NHIỆM VỤ: Chấm bài làm môn Toán của học sinh trên thang ${maxScore} điểm. Đối chiếu từng ý với đề và hướng dẫn chấm (trong file đáp án).
${scopeBlock}${rubricText}${answerKeyBlock}${objectiveRules}
CÁCH ĐỌC BÀI LÀM (ảnh, nếu có):
- Thứ tự các trang/ảnh có thể KHÔNG đúng thứ tự thực tế. Tự xác định thứ tự đọc dựa vào số bài/câu và tính liên tục của lời giải.
- Bài làm là chữ viết tay (có thể xấu, mờ, nghiêng, tẩy xóa). Đọc thật kỹ TỪNG dòng; dựa vào ngữ cảnh toán học để nhận diện đúng con số, ký hiệu, phân số, lũy thừa, dấu. Nội dung bị gạch bỏ thì coi như học sinh đã xóa.

CÁCH TRẢ KẾT QUẢ:
- Mỗi Ý NHỎ của đề (vd Bài I.1, Bài I.2, Bài III.2a…) là MỘT dòng trong "details"; câu trắc nghiệm có thể gộp mỗi câu một dòng. Đặt tên dòng tự luận dạng "Tự luận câu <số bài>.<ý>" (vd "Tự luận câu I.1", "Tự luận câu III.2a"), trắc nghiệm dạng "TN câu <n>".
- "comment" của mỗi dòng = BẢNG CHẤM THU GỌN theo barem: liệt kê từng bước — bước đúng ghi "đ" kèm điểm (vd "Biến đổi về x^2 = 4: đ (0,25)"); bước sai ghi ngắn "→ sửa: <cách đúng>"; bỏ trống ghi "bỏ trống: 0". Nêu RÕ lý do trừ điểm (sai ở đâu, thiếu bước nào, lỗi kéo theo…). Ngắn gọn, tiếng Việt, số thập phân dùng DẤU PHẨY (vd 0,25; 7,25).
- "student_work" = chép NGẮN GỌN bài làm/đáp số học sinh viết cho ý đó (vd "x = -6", "chọn B", "vẽ A trên Oy, I trung điểm AB"); không có bài làm thì ghi đúng "KHÔNG LÀM".
- "points" = điểm đạt được của ý đó, "max_points" = điểm tối đa của ý theo barem. "score" PHẢI bằng tổng "points" (không vượt quá ${maxScore}).
- "status": "correct" nếu đạt điểm tối đa của ý, "wrong" nếu 0 điểm, "partial" nếu đạt một phần.
- "feedback" = LỜI PHÊ CUỐI BÀI: 1–2 câu động viên, nêu MỘT điểm mạnh và MỘT điều cần cố gắng. Nếu có ý ghi "? GV xem lại" thì thêm một dòng "Cần GV xem lại: <ý> — <lí do>".
- Viết công thức dạng chữ thường (vd 3/4, x^2, căn(2), góc xOy), KHÔNG dùng LaTeX và KHÔNG dùng dấu \ (gạch chéo ngược) trong JSON.${noteBlock}`;
  const promptBody = makePromptBody(rubricBlock);

  const jsonFormatBlock = `

Trả về JSON đúng định dạng sau (chỉ JSON, không kèm chữ nào khác):
{
  "score": <tổng điểm, từ 0 đến ${maxScore}>,
  "feedback": "<${command.feedback ? 'lời phê viết ĐÚNG theo câu lệnh của giáo viên' : '1–2 câu phê: một điểm mạnh + một điều cần cố gắng'}>",
  "details": [
    {"question": "<vd: TN câu 1 / Tự luận câu II.2>", "student_work": "<bài làm của HS cho ý này hoặc KHÔNG LÀM>", "status": "correct|wrong|partial", "points": <điểm đạt>, "max_points": <điểm tối đa của ý>, "comment": "<bảng chấm thu gọn theo barem>"}
  ]
}`;

  const trimmed = hasAnswerFile && cfg && gradeEssay && process.env.ANSWER_KEY_TRIM !== 'off'
    ? await answerBlocks(answerFilePath, { contextText: `${scopeBlock}${answerKeyBlock}${noteBlock}`, choose: chooseAnswerPages, store: aiStore }) : null;
  if (trimmed) console.log(`[AI grading] đáp án: chỉ gửi trang ${trimmed.pages.join(', ')} / ${trimmed.total}`);
  const answerDocs = trimmed ? trimmed.blocks : hasAnswerFile ? [await fileBlock(answerFilePath)] : [];
  const examBlock = hasExamFile ? await fileBlock(examPath) : null;
  const subBlocks = await Promise.all(subPaths.map(fileBlock));
  const dynamicText = `${subDocNote}${studentBlock}${imageScanNote}`.trim();
  // Thứ tự [đáp án] [đề riêng nếu có] [hướng dẫn chấm] [bài làm], điểm cache đặt ở:
  //  • lượt chấm: sau đáp án (lượt bút đỏ đọc lại — aiMarks.js) và sau hướng dẫn chấm (các bài khác cùng đề đọc lại)
  //  • lượt phân xử (hướng dẫn mỗi bài một khác): sau tài liệu cuối → nhiều bài cùng đề phân xử liền nhau thì đọc lại
  const markLast = (blocks) => blocks.map((b, i) => (i === blocks.length - 1 ? cached(b) : b));
  const buildContent = (staticText, extraText = '', cache = true) => [
    ...(cache ? [...markLast(answerDocs), ...(examBlock ? [examBlock] : [])] : markLast([...answerDocs, ...(examBlock ? [examBlock] : [])])),
    cache ? cached(text(staticText)) : text(staticText),
    ...subBlocks,
    text([dynamicText, extraText].filter(Boolean).join('\n\n')),
  ];

  // Mô tả kết quả chấm trước đó để đưa vào lượt phân xử
  const describeDetails = (details) => details.map((d) => `  • ${d.question}: ${d.status}${d.points != null ? ` (${d.points}/${d.max_points ?? '?'}đ)` : ''} — ${d.comment}`).join('\n') || '  (không có)';
  const describeResult = (label, r) => `${label} — điểm: ${r.score}/${maxScore}\nNhận xét: ${r.feedback}\nChi tiết từng ý:\n${describeDetails(r.details)}`;

  // ── QUY TRÌNH CHẤM ───────────────────────────────────────────────────
  // Lượt 1 (Sonnet) và lượt 2 (Haiku) chấm ĐỘC LẬP, song song. KHỚP nhau → chốt lượt 1, không phân xử.
  // Lệch nhau → Opus phân xử CHỈ các ý hai lượt cho điểm khác nhau (xem bên dưới).
  const baseContent = buildContent(promptBody + jsonFormatBlock);
  const [s1, s2, s3] = await Promise.allSettled([
    callModelOnce(baseContent, maxScore, 'grade', rubricItems, command.creditBlank),
    callModelOnce(baseContent, maxScore, 'check', rubricItems, command.creditBlank),
    rubricItems && subBlocks.length && !command.creditBlank ? detectAttempted(subBlocks, rubricItems) : Promise.resolve(null),
  ]);
  const attempted = s3.status === 'fulfilled' ? s3.value : null;
  if (s3.status === 'rejected') console.error(`[AI grading] lượt chép bài lỗi: ${s3.reason && s3.reason.message} → bỏ qua bước kiểm tra ý không làm`);
  const result1 = zeroNotAttempted(s1.status === 'fulfilled' ? s1.value : null, attempted);
  const result2 = zeroNotAttempted(s2.status === 'fulfilled' ? s2.value : null, attempted);
  if (!result1) console.error(`[AI grading] lượt 1 (model mạnh) lỗi: ${s1.reason && s1.reason.message}`);
  if (!result2) console.error(`[AI grading] lượt 2 (model nhẹ) lỗi: ${s2.reason && s2.reason.message}`);

  if (!result1 && !result2) {
    if (s1.reason && s1.reason.code === 'AI_OFF') throw s1.reason; // chưa có khóa / hết ngân sách → giữ bài chờ
    throw new Error('Chấm bài thất bại (cả 2 lượt chấm đầu đều lỗi)');
  }
  // Chỉ 1 trong 2 lượt đầu thành công → không đủ dữ liệu để rà soát, dùng luôn kết quả đó.
  if (!result1 || !result2) {
    const only = result1 || result2;
    console.log(`[AI grading] chỉ 1/2 lượt đầu thành công → dùng điểm ${only.score}, bỏ qua lượt rà soát`);
    return only;
  }
  aiStats.lastPasses = [result1, result2]; // để đo đạc độ chính xác (không ảnh hưởng chấm bài)
  if (resultsAgree(result1, result2, maxScore)) {
    aiStats.reviewsSkipped++;
    console.log(`[AI grading] lượt 1=${result1.score}, lượt 2=${result2.score} → khớp nhau, chốt điểm lượt 1 (bỏ lượt rà soát)`);
    return result1;
  }
  // Có barem có cấu trúc (2 lượt cùng khung ý): CHỈ gửi các ý hai lượt cho điểm KHÁC NHAU sang Opus phân xử,
  // ý đã khớp giữ nguyên → lượt phân xử ngắn hơn nhiều (đầu ra chỉ vài ý thay vì cả bài).
  // Phân xử lỗi → trước đây lấy điểm THẤP HƠN của 2 lượt (vì AI hay cho điểm dễ dãi
  // ngẫu nhiên). Nay chấm theo chuẩn APLUS (có lợi cho học sinh): phân xử lỗi → lấy mức cao hơn, đánh dấu GV xem lại.
  if (rubricItems) {
    const by1 = new Map(result1.details.map((d) => [normQ(d.question), d]));
    const by2 = new Map(result2.details.map((d) => [normQ(d.question), d]));
    const ptsOf = (m, it) => (m.get(normQ(it.question)) || {}).points || 0;
    const disputed = rubricItems.filter((it) => Math.abs(ptsOf(by1, it) - ptsOf(by2, it)) > 1e-6);
    if (!disputed.length) return result1;
    const pick = (m) => disputed.map((it) => m.get(normQ(it.question))).filter(Boolean);
    const reviewText = `HAI LƯỢT CHẤM ĐỘC LẬP ĐÃ CHO ĐIỂM KHÁC NHAU Ở ${disputed.length} Ý DƯỚI ĐÂY (các ý khác đã thống nhất, KHÔNG cần chấm):

LƯỢT 1 (model mạnh — ƯU TIÊN hơn khi cả hai cách đều hợp lý):
${describeDetails(pick(by1))}

LƯỢT 2 (model nhẹ — tham khảo thêm):
${describeDetails(pick(by2))}

NHIỆM VỤ CỦA BẠN — PHÂN XỬ, CHỐT ĐIỂM CHÍNH THỨC CHO ĐÚNG ${disputed.length} Ý TRÊN:
- Tự xem lại bài làm (ảnh/PDF) và barem, chấm lại TỪNG ý đó theo ĐÚNG các quy tắc ở trên (CÁCH CHẤM ở trên) và GHI CHÚ CHẤM CỦA GIÁO VIÊN (nếu có — ưu tiên cao nhất).
- Cả hai cách đều hợp lí thì chọn cách CÓ LỢI cho học sinh; cả hai sai thì tự chấm đúng.
- "details" CHỈ gồm ${disputed.length} ý này; "feedback" để chuỗi rỗng. Hãy quyết đoán, nhất quán.`;
    const disputedMax = round2(disputed.reduce((sum, it) => sum + it.max_points, 0));
    try {
      const arb = await callModelOnce(buildContent(makePromptBody(rubricBlockFor(disputed)) + jsonFormatBlock, reviewText, false), disputedMax, 'review', disputed, command.creditBlank);
      const byA = new Map(arb.details.map((d) => [normQ(d.question), d]));
      const details = rubricItems.map((it) => byA.get(normQ(it.question)) || by1.get(normQ(it.question)));
      const final = zeroNotAttempted({ ...result1, details, score: round2(details.reduce((sum, d) => sum + (d.points || 0), 0)) }, attempted);
      aiStats.reviewsPartial++;
      console.log(`[AI grading] lượt 1=${result1.score}, lượt 2=${result2.score} → lệch ${disputed.length}/${rubricItems.length} ý, Opus phân xử các ý đó → ${final.score}`);
      return final;
    } catch (err) {
      const merged = mergeConservative(result1, result2);
      console.error(`[AI grading] phân xử lỗi: ${err.message} → mỗi ý lấy điểm có lợi hơn của 2 lượt (đánh dấu GV xem lại) = ${merged.score}`);
      return merged;
    }
  }

  // Không có barem có cấu trúc (2 lượt có thể chia ý khác nhau) → Opus rà soát lại cả bài
  const reviewBlock = `HAI LƯỢT CHẤM ĐỘC LẬP ĐÃ THỰC HIỆN TRƯỚC ĐÓ (để bạn đối chiếu, KHÔNG được chép nguyên mà không tự kiểm tra lại với bài làm và barem):

${describeResult('LƯỢT 1 (model mạnh — ƯU TIÊN hơn khi có bất đồng)', result1)}

${describeResult('LƯỢT 2 (model nhẹ — tham khảo thêm)', result2)}

NHIỆM VỤ CỦA BẠN — ĐÂY LÀ LƯỢT CHẤM CUỐI, CHỐT ĐIỂM CHÍNH THỨC CỦA HỌC SINH:
- Tự xem lại bài làm (ảnh/PDF) và barem, rà soát lại TỪNG ý theo ĐÚNG các quy tắc ở trên (CÁCH CHẤM ở trên) và GHI CHÚ CHẤM CỦA GIÁO VIÊN (nếu có — ưu tiên cao nhất).
- Ý nào hai lượt đồng thuận → giữ nguyên, trừ khi bạn tự phát hiện cả hai đều sai so với barem.
- Ý nào bất đồng → tự chấm lại ý đó; cả hai cách đều hợp lí thì chọn cách CÓ LỢI cho học sinh.
- Kết quả bạn trả về là điểm CHÍNH THỨC, CUỐI CÙNG — hãy quyết đoán, nhất quán.`;
  try {
    const final = zeroNotAttempted(await callModelOnce(buildContent(promptBody + jsonFormatBlock, reviewBlock, false), maxScore, 'review', null), attempted);
    console.log(`[AI grading] lượt 1=${result1.score}, lượt 2=${result2.score} → rà soát chốt điểm = ${final.score}`);
    return final;
  } catch (err) {
    console.error(`[AI grading] rà soát lỗi: ${err.message} → dùng kết quả lượt 1 (model mạnh) làm điểm cuối`);
    return result1;
  }
}

const round2 = (n) => Math.round(n * 100) / 100;

// Gọi AI 1 lần để chấm (tự chuyển model khi hết quota/quá tải). Trả về { score, feedback, details } đã chuẩn hóa.
// Khi mọi dòng chi tiết có "points" → tổng điểm = tổng points (tránh AI cộng nhầm).
async function callModelOnce(content, maxScore, role, rubricItems = null, creditBlank = false) {
  const { out, modelName } = await generate(role, content, (text) => {
    const parsed = parseJsonLoose(text);
    if (!Array.isArray(parsed.details)) parsed.details = [];
    parsed.details = parsed.details
      .filter((d) => d && (d.question || d.comment))
      .map((d) => {
        const row = {
          question: String(d.question || '').slice(0, 100),
          student_work: String(d.student_work || '').slice(0, 300),
          status: ['correct', 'wrong', 'partial'].includes(d.status) ? d.status : 'partial',
          comment: String(d.comment || '').slice(0, 900),
        };
        const pts = parseFloat(d.points);
        const max = parseFloat(d.max_points);
        if (isFinite(pts)) row.points = Math.max(0, round2(pts));
        if (isFinite(max)) row.max_points = Math.max(0, round2(max));
        return row;
      });
    const withPts = parsed.details.filter((d) => d.points != null);
    let score = parseFloat(parsed.score) || 0;
    if (parsed.details.length && withPts.length === parsed.details.length) score = withPts.reduce((s, d) => s + d.points, 0);
    parsed.score = Math.max(0, Math.min(maxScore, round2(score)));
    parsed.feedback = String(parsed.feedback || '');
    if (rubricItems) conformToRubric(parsed, rubricItems, creditBlank);
    // student_work chỉ dùng để kiểm tra "không làm = 0", không lưu vào kết quả
    parsed.details.forEach((d) => { delete d.student_work; });
    return parsed;
  }, 'grading', { autoCache: role === 'review' });
  console.log(`[AI grading] chấm bằng ${modelName} → ${out.score} điểm`);
  return out;
}

// ── Đọc FILE ĐÁP ÁN để trích đáp án (key) các câu objective giáo viên để trống ──────────
// cfg: parts_config đã parse. missing: { multiple_choice:[idx], true_false:[idx], short_answer:[idx] }
// Trả về { multiple_choice:['A',...], true_false:[['T','F','T','F'],...], short_answer:['12',...] }
// theo thứ tự câu 1..n (chỉ các phần có câu để trống). Lỗi → ném để nơi gọi tự xử lý.
async function extractAnswerKey(answerFilePath, cfg, missing) {
  if (!answerFilePath || !fs.existsSync(answerFilePath)) throw new Error('Không có file đáp án để AI đọc');

  const wants = [];
  if (partEnabled(cfg, 'multiple_choice') && missing.multiple_choice && missing.multiple_choice.length) {
    wants.push(`- "multiple_choice": mảng ${cfg.multiple_choice.count} phần tử, mỗi phần tử là 1 chữ "A"/"B"/"C"/"D" — đáp án đúng của câu 1..${cfg.multiple_choice.count} (đúng thứ tự).`);
  }
  if (partEnabled(cfg, 'true_false') && missing.true_false && missing.true_false.length) {
    wants.push(`- "true_false": mảng ${cfg.true_false.count} phần tử, mỗi phần tử là mảng 4 giá trị "T"(Đúng)/"F"(Sai) cho 4 ý a,b,c,d của câu đó (đúng thứ tự câu 1..${cfg.true_false.count}).`);
  }
  if (partEnabled(cfg, 'short_answer') && missing.short_answer && missing.short_answer.length) {
    wants.push(`- "short_answer": mảng ${cfg.short_answer.count} phần tử, mỗi phần tử là đáp án ngắn (chuỗi) của câu 1..${cfg.short_answer.count} (đúng thứ tự).`);
  }
  if (wants.length === 0) return {};

  const prompt = `Đây là FILE ĐÁP ÁN (có thể là bảng đáp án, hoặc bài giải đầy đủ) của một đề kiểm tra.
Hãy ĐỌC THẬT KỸ toàn bộ tài liệu và TRÍCH ra ĐÁP ÁN ĐÚNG CUỐI CÙNG của các phần khách quan sau.
Chỉ trả về JSON THUẦN (không kèm giải thích, không markdown), gồm ĐÚNG các khóa dưới đây:
${wants.join('\n')}

Yêu cầu BẮT BUỘC:
- Đáp án có thể nằm trong bảng tô đậm, ô đáp án, dòng "Đáp án:", hoặc suy ra từ lời giải — hãy tìm cho ra.
- Giữ ĐÚNG THỨ TỰ câu: phần tử thứ 0 = câu 1, thứ 1 = câu 2, ...
- Trắc nghiệm: mỗi câu chỉ 1 chữ in hoa "A"/"B"/"C"/"D".
- Đúng/Sai: mỗi câu là mảng 4 phần tử cho ý a,b,c,d; dùng "T" nếu ý đó ĐÚNG, "F" nếu ý đó SAI.
- Trả lời ngắn: ghi đúng đáp án (số/biểu thức) như trong file.
- Câu nào THỰC SỰ không tìm thấy đáp án thì để null tại vị trí đó (đừng đoán bừa).`;

  const { out, modelName } = await generate('extract', [await fileBlock(answerFilePath), text(prompt)], (text) => {
    return normalizeExtractedKey(parseJsonLoose(text), cfg);
  }, 'extract');
  const cnt = (a) => (Array.isArray(a) ? a.filter((x) => x != null).length : 0);
  console.log(`[aiGrading] Trích đáp án từ file (${modelName}): TN=${cnt(out.multiple_choice)} ĐS=${cnt(out.true_false)} TLN=${cnt(out.short_answer)}`);
  return out;
}

// ── Tạo "quy chuẩn nhận xét" (rubric) — ĐỌC FILE ĐÁP ÁN ĐÚNG 1 LẦN khi giáo viên tạo/cập nhật đáp án
// bài tập (xem routes/homework.js). Chỉ cần 1 câu mô tả khái quát chủ đề/nội dung của đề, lưu lại
// dưới dạng text (KHÔNG hiển thị trên web) để lúc chấm tự động từng bài nộp KHÔNG cần gọi AI nữa mà
// vẫn ghép được vào mẫu nhận xét theo thang điểm (xem homeworkScoring.composeAutoFeedback).
async function generateFeedbackRubric(answerFilePath) {
  if (!answerFilePath || !fs.existsSync(answerFilePath)) return null;

  const prompt = `Đây là FILE ĐÁP ÁN (bảng đáp án hoặc bài giải đầy đủ) của một đề bài tập.
NHIỆM VỤ: đọc khái quát toàn bộ tài liệu và cho biết chủ đề/nội dung/dạng bài CHÍNH của cả đề, viết ĐÚNG 1 CÂU NGẮN GỌN (dưới 25 từ, tiếng Việt). Câu này sẽ được dùng để tự động nhắc học sinh kiểu "cần cẩn thận hơn khi làm các dạng bài về ...", nên hãy viết sao cho ghép được sau cụm đó (ví dụ: "phương trình bậc hai và định lý Vi-ét", "hình học tọa độ trong mặt phẳng").

Chỉ trả về JSON THUẦN (không kèm giải thích, không markdown): {"overview": "<câu mô tả>"}`;

  const { out, modelName } = await generate('overview', [await fileBlock(answerFilePath), text(prompt)], (text) => {
    return String(parseJsonLoose(text).overview || '').trim().slice(0, 150);
  }, 'rubric');
  console.log(`[aiGrading] Đã tạo quy chuẩn nhận xét (${modelName}): "${out}"`);
  return out ? { overview: out } : null;
}

// Chuẩn hóa kết quả AI trả về → đúng kiểu mong đợi cho từng phần.
function normalizeExtractedKey(parsed, cfg) {
  const out = {};
  if (partEnabled(cfg, 'multiple_choice') && Array.isArray(parsed.multiple_choice)) {
    out.multiple_choice = parsed.multiple_choice.map((v) => {
      const c = String(v == null ? '' : v).trim().toUpperCase().charAt(0);
      return /[ABCD]/.test(c) ? c : null;
    });
  }
  if (partEnabled(cfg, 'true_false') && Array.isArray(parsed.true_false)) {
    out.true_false = parsed.true_false.map((row) => {
      if (!Array.isArray(row)) return null;
      const r = row.slice(0, 4).map((v) => (String(v == null ? '' : v).trim().toUpperCase().startsWith('T') ? 'T' : (String(v).trim().toUpperCase().startsWith('F') ? 'F' : null)));
      return r.length === 4 && r.every((x) => x) ? r : null;
    });
  }
  if (partEnabled(cfg, 'short_answer') && Array.isArray(parsed.short_answer)) {
    out.short_answer = parsed.short_answer.map((v) => (v == null ? null : String(v).trim()));
  }
  return out;
}

// Việc nhỏ chỉ có chữ (vd gắn nhãn khóa học): model nhẹ, trả JSON. parse(text) chuẩn hóa / ném lỗi.
async function generateSmallJson(role, prompt, parse, label) {
  return (await generate(role, [text(prompt)], (raw) => parse(parseJsonLoose(raw)), label, { maxTokens: 4000 })).out;
}

module.exports = { generateSmallJson, gradeSubmission, extractAnswerKey, generateFeedbackRubric, aiStats, resultsAgree, parseJsonLoose, conformToRubric, claudeReady, CLAUDE_ROLES };
