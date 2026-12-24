// Hàng đợi chấm bài nền: học sinh nộp xong được nhận bài NGAY,
// việc chấm AI chạy nền, có thử lại khi lỗi và tự phục hồi sau khi server khởi động lại.
// Chế độ lô (Batch API −50%, mặc định bật): chấm SONG SONG nhiều bài để gom các lượt gọi Claude vào cùng 1 lô.
const path = require('path');
const { getDb } = require('../db/database');
const { gradeSubmission, extractAnswerKey } = require('./aiGrading');
const aiStore = require('./aiStore');
const { claudeReady, runInBatchScope, batchEnabled, resumeBatches } = require('./claudeClient');
const { needsAiGrading, hasAnswerKey, parsePartsConfig, partEnabled, missingKeyIndices, applyExtractedKeys, PART_LABELS, parseHsaConfig, hasHsaAnswerKey } = require('./homeworkParts');
const { settleBest } = require('./bestAttempt');
const { scoreStructured, scoreHsa, partMax, round2, rawMaxScore, scaleToTarget, composeAutoFeedback, essayIssueNote, essayDetailsOf } = require('./homeworkScoring');

const MAX_ATTEMPTS = 5;            // số lần thử chấm tối đa trước khi đánh dấu thất bại
const RETRY_DELAY_MS = 30_000;     // chờ trước khi thử lại một bài bị lỗi
const SWEEP_INTERVAL_MS = 60_000;  // quét định kỳ để gom các bài còn "pending"

const queue = [];          // FIFO các submission id chờ chấm
const inQueue = new Set();
const hwOf = new Map();    // submission id → homework id (để gom bài cùng đề khi mồi cache)
let active = 0;            // số bài đang chấm
// Gọi trực tiếp: chấm 2 bài một lúc. Chế độ lô: tới 40 bài một lúc (mỗi bài chờ kết quả lô vài phút, nên cần
// chấm song song nhiều bài thì 1 lô mới gom được nhiều yêu cầu).
const concurrency = () => (batchEnabled() ? 40 : 2);

// ── MỒI CACHE THEO TỪNG ĐỀ ──────────────────────────────────────────────────────────────────────────
// Phần [file đáp án + barem + hướng dẫn chấm] giống hệt nhau cho mọi bài của cùng đề → Claude lưu cache được:
// bài sau chỉ trả ~5–10% giá phần đó. Nhưng cache phải có người GHI trước (đắt hơn 25–100%) rồi bài sau mới ĐỌC,
// và trong 1 lô các yêu cầu chạy song song nên tự chúng không đọc được cache của nhau. Vì vậy:
//  • Nhiều bài cùng đề đang chờ, cache chưa có → chấm 1 bài TRƯỚC (bài mồi, ghi cache), các bài còn lại chờ nó xong
//    rồi gửi cùng 1 lô (đọc cache). Từ PRIME_REALTIME_MIN bài trở lên (vd giáo viên nộp hộ cả lớp) bài mồi gọi
//    trực tiếp (giá gấp đôi cho riêng 1 bài, có kết quả sau ~1 phút) để cả lớp không phải chờ thêm 1 vòng lô.
//  • Cache còn sống (vừa chấm bài cùng đề) → gửi ngay, đọc cache.
//  • Bài lẻ một mình, cache chưa có → KHÔNG ghi cache (ghi mà không ai đọc thì chỉ tốn thêm).
// Chế độ lô dùng cache 1 giờ (lô thường xong sau vài phút, cache 5 phút dễ hết hạn trước khi các bài sau chạy).
// Bài mồi gọi trực tiếp tốn thêm ~1 bài giá lô; mỗi bài sau đọc cache tiết kiệm ~1/5 bài → từ 8 bài mới có lời
const PRIME_REALTIME_MIN = 8;
const cacheTtl = () => (batchEnabled() ? '1h' : '5m');
// Coi cache còn sống tới (lúc gửi + thời hạn − lề an toàn). Mỗi lần đọc cache thì hạn được tính lại từ đầu.
const warmWindowMs = (ttl) => (ttl === '1h' ? 50 * 60e3 : 4 * 60e3);
const hwState = new Map(); // homework id → { priming: submission id | null, warmUntil: ms }
const stateOf = (hw) => { if (!hwState.has(hw)) hwState.set(hw, { priming: null, warmUntil: 0 }); return hwState.get(hw); };

// Cache đáp án AI đọc được từ file đáp án (theo file + cấu trúc đề), lưu cả vào DB (aiStore).
// Nhờ đó nhiều học sinh cùng bài chỉ tốn 1 lần đọc file; file đổi (tên mới) → tự đọc lại.
const answerKeyCache = new Map();

// Lấy danh sách tên file của một bài nộp (hỗ trợ cũ: file_path đơn, mới: files JSON)
function submissionFilenames(sub) {
  if (sub && sub.files) {
    try { const a = JSON.parse(sub.files); if (Array.isArray(a) && a.length) return a; } catch { /* ignore */ }
  }
  return sub && sub.file_path ? [sub.file_path] : [];
}

// Phần khách quan do AI chấm hộ (học sinh không điền ở giao diện) không nằm trong partStats của máy chấm
// → gộp các câu AI chấm chưa đúng vào thống kê để câu nhận xét vẫn nhắc đúng phần còn sai.
function mergeAiObjectiveStats(partStats, aiDetails) {
  const out = {};
  Object.entries(partStats || {}).forEach(([k, st]) => { out[k] = { ...st, wrongIdx: [...(st.wrongIdx || [])] }; });
  const keyOf = (q) => (/^\s*(tn\b|trắc nghiệm)/i.test(q) ? 'multiple_choice'
    : /^\s*(đúng\s*[-/]\s*sai|đ\/s)/i.test(q) ? 'true_false'
    : /^\s*(tln\b|trả lời ngắn)/i.test(q) ? 'short_answer' : null);
  (aiDetails || []).forEach((d) => {
    const k = keyOf(String(d.question || ''));
    if (!k || d.status === 'correct') return;
    if (!out[k]) out[k] = { total: 0, correct: 0, wrongIdx: [], wrongSub: 0 };
    out[k].wrongIdx.push(-1);
    if (k === 'true_false') out[k].wrongSub = (out[k].wrongSub || 0) + (d.status === 'wrong' ? 2 : 1);
  });
  return out;
}

function enqueue(submissionId) {
  const id = Number(submissionId);
  if (!id || inQueue.has(id)) return;
  inQueue.add(id);
  try { hwOf.set(id, getDb().prepare('SELECT homework_id FROM submissions WHERE id=?').get(id)?.homework_id ?? null); }
  catch { hwOf.set(id, null); }
  queue.push(id);
  schedulePump();
}

// Bài mới vào: đợi gom một chút rồi mới xét (giáo viên nộp hộ cả lớp → các bài vào lần lượt trong vài giây; xét ngay
// thì bài đầu tưởng mình là bài lẻ). Chế độ lô vốn gom 20 giây mới gửi nên đợi thêm 15 giây gần như không chậm hơn.
const gatherMs = () => +process.env.GRADING_GATHER_MS || (batchEnabled() ? 15_000 : 1_000);
let pumpTimer = null;
function schedulePump() {
  if (pumpTimer) return;
  pumpTimer = setTimeout(() => { pumpTimer = null; pump(); }, gatherMs());
}

// Chọn cách chấm 1 bài lấy ra khỏi hàng đợi (xem "MỒI CACHE" ở trên). siblings = số bài CÙNG ĐỀ còn trong hàng đợi.
function planFor(hw, siblings) {
  if (hw == null) return {};
  const st = stateOf(hw);
  if (Date.now() < st.warmUntil) return { cache: cacheTtl() };
  if (siblings === 0) return { cache: 'off' };
  return { cache: cacheTtl(), prime: true, realtime: batchEnabled() && siblings + 1 >= PRIME_REALTIME_MIN };
}

function pump() {
  for (let i = 0; i < queue.length && active < concurrency();) {
    const id = queue[i];
    const hw = hwOf.get(id);
    if (hw != null && stateOf(hw).priming) { i++; continue; } // đề này đang chấm bài mồi → chờ, xét bài tiếp theo
    queue.splice(i, 1);
    const plan = planFor(hw, hw == null ? 0 : queue.filter((x) => hwOf.get(x) === hw).length);
    start(id, hw, plan);
  }
}

function start(id, hw, plan) {
  active++;
  const sentAt = Date.now();
  if (plan.prime) {
    stateOf(hw).priming = id;
    console.log(`[grading-queue] 🔥 Mồi cache đề #${hw} bằng bài #${id}${plan.realtime ? ' (gọi trực tiếp — nhiều bài đang chờ)' : ''}`);
  }
  // Chạy trong "batchScope" → các lượt gọi Claude của bài này đi đường lô (nếu admin đang bật chế độ lô),
  // kèm cách dùng cache + có gọi trực tiếp không. claudeClient đánh dấu scope.cachedSent khi đã gửi phần có cache.
  const scope = { cache: plan.cache, realtime: plan.realtime, prime: plan.prime };
  runInBatchScope(() => gradeOne(id), scope)
    .then(() => {
      if (hw == null || !scope.cachedSent || plan.cache === 'off') return;
      const st = stateOf(hw);
      // Bài mồi về chậm (lô lâu) thì vẫn cho các bài đang chờ đi ngay — tệ nhất chúng tự ghi cache như trước đây
      st.warmUntil = Math.max(st.warmUntil, sentAt + warmWindowMs(plan.cache), plan.prime ? Date.now() + 2 * 60e3 : 0);
    })
    .catch((err) => { if (err.code !== 'AI_OFF') console.error(`[grading-queue] Bài nộp #${id} chấm lỗi: ${err.message}`); })
    .finally(() => {
      if (plan.prime && stateOf(hw).priming === id) stateOf(hw).priming = null; // lỗi → bài kế tiếp cùng đề làm bài mồi
      inQueue.delete(id); hwOf.delete(id); active--;
      pump();
    });
}

// Chấm 1 bài nộp kiểu HSA: hoàn toàn tự động theo đáp án giáo viên nhập, KHÔNG dùng AI,
// mỗi câu 1 điểm, điểm cuối = tổng điểm thô (không quy đổi thang 10).
function gradeHsaSubmission(db, sub, submissionId) {
  const cfg = parseHsaConfig(sub.hsa_config);
  if (!cfg) { db.prepare('UPDATE submissions SET grading_status=NULL WHERE id=?').run(submissionId); return null; }
  const det = scoreHsa(cfg, sub.structured_answers);
  const total = Math.max(0, Math.min(cfg.questions.length, det.score));
  const correct = det.details.filter((d) => d.status === 'correct').length;
  const graded = det.details.filter((d) => d.status !== 'partial').length;
  const feedback = graded < cfg.questions.length
    ? `Đúng ${correct}/${graded} câu đã có đáp án — tổng điểm ${total}/${cfg.questions.length}. Còn ${cfg.questions.length - graded} câu chưa có đáp án, cần giáo viên kiểm tra.`
    : `Đúng ${correct}/${cfg.questions.length} câu — tổng điểm ${total}/${cfg.questions.length}.`;
  db.prepare("UPDATE submissions SET score=?,feedback=?,grading_details=?,graded_at=?,graded_by_ai=0,grading_status='done' WHERE id=?")
    .run(total, feedback, JSON.stringify(det.details), new Date().toISOString(), submissionId);
  settleBest(db, submissionId); // nộp nhiều lần → giữ lần có điểm cao nhất
  console.log(`[grading-queue] ✅ Đã chấm bài nộp #${submissionId} (HSA): ${total}/${cfg.questions.length}`);
  return { score: total, feedback, details: det.details };
}

// Chấm 1 bài nộp rồi lưu kết quả.
// force=true (giáo viên chấm lại): bỏ qua giới hạn số lần thử.
// Trả về kết quả chấm; ném lỗi nếu chấm thất bại (để nơi gọi xử lý/thử lại).
async function gradeOne(submissionId, { force = false } = {}) {
  const db = getDb();
  const sub = db.prepare(`
    SELECT s.*, h.id hw_id, h.answer_file, h.max_score, h.grading_note, h.parts_config, h.feedback_rubric, h.exam_type, h.hsa_config
    FROM submissions s JOIN homework h ON s.homework_id = h.id
    WHERE s.id = ?
  `).get(submissionId);

  if (!sub) return null;

  // Không có đáp án nào (file tự luận lẫn key objective/HSA) → không chấm tự động được, để giáo viên chấm tay
  if (!needsAiGrading(sub)) {
    db.prepare('UPDATE submissions SET grading_status=NULL WHERE id=?').run(submissionId);
    return null;
  }

  // HSA: chấm hoàn toàn tự động (không AI, không quy đổi thang điểm) — tách riêng khỏi luồng THPT bên dưới.
  if (sub.exam_type === 'hsa') {
    return gradeHsaSubmission(db, sub, submissionId);
  }

  const subFiles = submissionFilenames(sub);
  // Phải có ít nhất bài làm: file ảnh/PDF HOẶC đáp án có cấu trúc đã điền
  if (subFiles.length === 0 && !sub.structured_answers) {
    db.prepare('UPDATE submissions SET grading_status=NULL WHERE id=?').run(submissionId);
    return null;
  }

  if (!force && (sub.grading_attempts || 0) >= MAX_ATTEMPTS) {
    db.prepare("UPDATE submissions SET grading_status='failed' WHERE id=?").run(submissionId);
    return null;
  }

  // Đánh dấu đang chấm + tăng số lần thử
  db.prepare("UPDATE submissions SET grading_status='grading', grading_attempts=COALESCE(grading_attempts,0)+1 WHERE id=?")
    .run(submissionId);

  const answerPath = sub.answer_file ? path.join(__dirname, '../../uploads/homework', sub.answer_file) : null;
  const subPaths = subFiles.map(name => path.join(__dirname, '../../uploads/submissions', name));
  const hasImages = subPaths.length > 0;

  try {
    let cfg = parsePartsConfig(sub.parts_config);

    // 0) Câu objective giáo viên ĐỂ TRỐNG đáp án → nhờ AI đọc từ FILE ĐÁP ÁN rồi ghép vào cfg.
    //    (đáp án giáo viên nhập tay luôn được ưu tiên; chỉ điền vào câu còn trống)
    if (cfg && answerPath) {
      const missing = {
        multiple_choice: missingKeyIndices(cfg, 'multiple_choice'),
        true_false: missingKeyIndices(cfg, 'true_false'),
        short_answer: missingKeyIndices(cfg, 'short_answer'),
      };
      if (missing.multiple_choice.length || missing.true_false.length || missing.short_answer.length) {
        // Khóa gồm cả số câu từng phần + các câu để trống: giáo viên sửa cấu trúc đề thì AI đọc lại
        const cacheKey = aiStore.keyOf('answerkey:v1', aiStore.fileStamp(answerPath), missing,
          ['multiple_choice', 'true_false', 'short_answer'].map((k) => cfg[k]?.count || 0));
        // Lưu Promise → nhiều bài cùng đề chấm song song chỉ đọc file đáp án 1 lần
        if (!answerKeyCache.has(cacheKey)) {
          const saved = aiStore.getJson(cacheKey);
          answerKeyCache.set(cacheKey, saved ? Promise.resolve(saved) : extractAnswerKey(answerPath, cfg, missing).then((key) => {
            console.log(`[grading-queue] 📖 Đã đọc đáp án từ file cho bài #${sub.hw_id}`);
            // Chỉ lưu lâu dài khi đọc được ĐỦ các câu cần (thiếu câu nào thì lần khởi động sau thử lại)
            if (Object.entries(missing).every(([k, idx]) => idx.every((i) => key?.[k]?.[i] != null))) aiStore.setJson(cacheKey, key);
            return key;
          }).catch((e) => {
            answerKeyCache.delete(cacheKey); // không cache lỗi để lần sau thử lại
            if (e.code === 'AI_OFF') throw e;
            console.error(`[grading-queue] đọc đáp án từ file lỗi (#${submissionId}): ${e.message}`);
            return null;
          }));
        }
        const extracted = await answerKeyCache.get(cacheKey);
        if (extracted) cfg = applyExtractedKeys(cfg, extracted);
      }
    }

    // 1) Chấm tự động (deterministic) các phần khách quan học sinh đã điền (cfg đã ghép đáp án)
    const det = scoreStructured(cfg || sub.parts_config, sub.structured_answers);

    // 2) Xác định phần cần AI chấm:
    //    - pendingAi: HS KHÔNG điền giao diện → AI dò trong ẢNH (cần có ảnh)
    //    - aiKeyless: HS CÓ điền nhưng cả phần chưa có đáp án → AI đọc FILE ĐÁP ÁN + đáp án HS điền (cần file đáp án)
    //    - tự luận (nếu bật, và có ảnh bài làm); bài cũ (không cfg) có file đáp án → AI chấm toàn bộ từ ảnh
    const aiFromImages = hasImages ? (det.pendingAi || []) : [];
    const aiFromAnswers = answerPath ? (det.aiKeyless || []) : [];
    const aiObjective = [...new Set([...aiFromImages, ...aiFromAnswers])];
    const essayEnabled = cfg ? partEnabled(cfg, 'essay') : !!sub.answer_file;
    const aiEssay = hasImages && essayEnabled;
    const needAi = aiObjective.length > 0 || aiEssay;

    // Phần chưa có đáp án mà KHÔNG có file đáp án (và không có ảnh) → không thể chấm tự động/AI
    const cannotGrade = (cfg ? (det.aiKeyless || []) : []).filter((k) => !aiObjective.includes(k));

    console.log(`[grading-queue] #${submissionId} det=${det.score} pendingAi=[${det.pendingAi}] aiKeyless=[${det.aiKeyless}] unresolved=${(det.unresolved || []).length} hasImages=${hasImages} answerFile=${!!answerPath}`);

    let aiScore = 0;
    let aiDetails = [];
    let aiFeedback = '';
    let customFeedback = 0; // 1 = lời phê viết theo câu lệnh của giáo viên
    if (needAi) {
      if (!claudeReady()) throw aiOff();
      // Thang điểm THÔ phần AI phụ trách
      let aiMax;
      if (!cfg) {
        aiMax = sub.max_score; // bài cũ: AI chấm toàn bộ trên thang điểm bài
      } else {
        aiMax = 0;
        aiObjective.forEach(k => { aiMax += partMax(cfg, k); });
        if (aiEssay) aiMax += partMax(cfg, 'essay');
        aiMax = round2(aiMax);
      }
      const scope = cfg ? {
        multiple_choice: aiObjective.includes('multiple_choice'),
        true_false: aiObjective.includes('true_false'),
        short_answer: aiObjective.includes('short_answer'),
        essay: aiEssay,
      } : null;

      const aiResult = await gradeSubmission(answerPath, subPaths, aiMax || sub.max_score, sub.grading_note, {
        partsConfig: cfg || sub.parts_config, // cfg đã ghép đáp án để AI có sẵn key
        scope,
        studentAnswers: sub.structured_answers, // để AI chấm phần khách quan từ đáp án HS điền (không cần ảnh)
      });
      aiScore = aiResult.score || 0;
      aiDetails = aiResult.details || [];
      aiFeedback = aiResult.feedback || '';
      customFeedback = aiResult.feedback_custom ? 1 : 0;
    }

    // Chi tiết AI vừa chấm (trước khi thêm các ghi chú "chưa có đáp án" bên dưới)
    const aiGradedDetails = aiDetails.slice();

    // Phần không thể chấm (chưa có đáp án & không có file đáp án) → ghi chú để giáo viên xử lý
    cannotGrade.forEach((k) => aiDetails.push({
      question: PART_LABELS[k] || k, status: 'partial',
      comment: 'Chưa có đáp án để chấm — hãy nhập đáp án các câu này hoặc tải File đáp án (PDF) để AI tự đọc.',
    }));

    // 3) Gộp điểm THÔ (tổng các câu) rồi QUY ĐỔI về thang giáo viên chọn (sub.max_score)
    const rawEarned = round2(det.score + aiScore);
    let total = cfg ? scaleToTarget(rawEarned, rawMaxScore(cfg), sub.max_score) : rawEarned;
    if (sub.max_score != null) total = Math.max(0, Math.min(sub.max_score, total));
    const details = [...det.details, ...aiDetails];
    // Nhận xét khái quát theo MẪU (KHÔNG dùng AI) — chọn mẫu theo thang điểm (quy đổi thang 10) + chủ đề
    // bài (overview đã soạn sẵn 1 lần, xem homework.js).
    //  - Bài CÓ tự luận: KHÔNG dùng đoạn nhận xét dài của AI. Phần Tự luận chỉ nhận xét ngắn theo từng câu
    //    (trình bày thiếu / cần cẩn thận hơn / không làm), ghép chung 1 câu với phần khách quan; đúng hết
    //    hoặc điểm cả bài ≥ 9 thì không nhắc tự luận. Mức điểm tính theo điểm CẢ BÀI.
    //  - Bài KHÔNG có tự luận: giữ như cũ (mẫu theo điểm phần khách quan, ghép nhận xét AI nếu AI chấm hộ).
    let rubric = null;
    try { rubric = sub.feedback_rubric ? JSON.parse(sub.feedback_rubric) : null; } catch { rubric = null; }
    const topic = rubric && rubric.overview;
    const objMaxPts = ['multiple_choice', 'true_false', 'short_answer']
      .reduce((s, k) => s + (det.gradedParts[k] ? partMax(cfg, k) : 0), 0);
    let feedback;
    if (customFeedback) {
      feedback = aiFeedback; // giáo viên ra lệnh riêng về lời phê → dùng đúng lời AI viết theo lệnh, không ghép mẫu
    } else if (cfg ? partEnabled(cfg, 'essay') : aiEssay) {
      const essayNote = aiEssay ? essayIssueNote(essayDetailsOf(aiGradedDetails)) : 'chưa làm Phần Tự luận';
      const pct10 = sub.max_score > 0 ? (total / sub.max_score) * 10 : 0;
      feedback = composeAutoFeedback(pct10, mergeAiObjectiveStats(det.partStats, aiGradedDetails), topic, {
        essayNote,
        hasObjective: objMaxPts > 0 || aiObjective.length > 0,
      });
    } else {
      const detFeedback = objMaxPts > 0 ? composeAutoFeedback((det.score / objMaxPts) * 10, det.partStats, topic) : '';
      feedback = [detFeedback, aiFeedback].filter(Boolean).join(' ') || `Tổng điểm: ${total}/${sub.max_score}.`;
    }

    db.prepare("UPDATE submissions SET score=?,feedback=?,feedback_custom=?,grading_details=?,graded_at=?,graded_by_ai=?,grading_status='done' WHERE id=?")
      .run(total, feedback, customFeedback, JSON.stringify(details), new Date().toISOString(), needAi ? 1 : 0, submissionId);
    settleBest(db, submissionId); // nộp nhiều lần → giữ lần có điểm cao nhất
    console.log(`[grading-queue] ✅ Đã chấm bài nộp #${submissionId}: ${total}/${sub.max_score}${needAi ? ' (auto+AI)' : ' (auto)'}`);
    // AI sửa bút đỏ lên ảnh bài làm — chạy nền, không chờ, lỗi chỉ ghi log (require lười để tránh vòng require)
    if (needAi && hasImages) {
      setImmediate(() => { require('./aiMarks').aiMarkSubmission({ kind: 'homework', id: submissionId }); });
    }
    return { score: total, feedback, details };
  } catch (err) {
    // Chưa có khóa Claude / hết ngân sách tháng: KHÔNG tính là 1 lần thử — giữ bài ở trạng thái chờ, tự chấm khi AI bật lại
    if (err.code === 'AI_OFF') {
      db.prepare("UPDATE submissions SET grading_status='pending', grading_attempts=MAX(COALESCE(grading_attempts,1)-1,0) WHERE id=?").run(submissionId);
      noteAiOff(err);
      throw err;
    }
    const attempts = (sub.grading_attempts || 0) + 1;
    const status = attempts >= MAX_ATTEMPTS ? 'failed' : 'pending';
    db.prepare('UPDATE submissions SET grading_status=? WHERE id=?').run(status, submissionId);
    if (status === 'pending') {
      // Lên lịch thử lại sau một lúc (không chặn hàng đợi)
      setTimeout(() => enqueue(submissionId), RETRY_DELAY_MS);
    } else {
      console.error(`[grading-queue] ❌ Bài nộp #${submissionId} thất bại sau ${attempts} lần thử.`);
    }
    throw err;
  }
}

function aiOff() {
  const { aiOffError } = require('./claudeClient');
  return aiOffError();
}
// Báo 1 lần / 30 phút (bài chờ được quét lại mỗi phút, tránh log lặp)
let aiOffNotedAt = 0;
function noteAiOff(err) {
  if (Date.now() - aiOffNotedAt < 30 * 60e3) return;
  aiOffNotedAt = Date.now();
  console.warn(`[grading-queue] ⏸ ${err.message}`);
}

// Gom các bài đang chờ ('pending', chưa quá số lần thử, có đáp án) vào hàng đợi
function sweepPending() {
  try {
    const db = getDb();
    const rows = db.prepare(`
      SELECT s.id, h.answer_file, h.parts_config, h.hsa_config FROM submissions s JOIN homework h ON s.homework_id = h.id
      WHERE s.grading_status='pending' AND COALESCE(s.grading_attempts,0) < ?
        AND (h.answer_file IS NOT NULL OR h.parts_config IS NOT NULL OR h.hsa_config IS NOT NULL)
    `).all(MAX_ATTEMPTS);
    // Lọc thêm: chỉ chấm bài thực sự có đáp án (file tự luận, key objective, hoặc key HSA)
    rows.filter(r => r.answer_file || hasAnswerKey(r.parts_config) || hasHsaAnswerKey(r.hsa_config)).forEach(r => enqueue(r.id));
  } catch (err) {
    console.error('[grading-queue] sweep lỗi:', err.message);
  }
}

// Gọi khi server khởi động: phục hồi các bài còn dở + bật quét định kỳ
function startGradingWorker() {
  try {
    const db = getDb();
    // Các bài bị treo ở trạng thái 'grading' từ lần chạy trước → đưa lại 'pending'
    db.prepare("UPDATE submissions SET grading_status='pending' WHERE grading_status='grading'").run();
    resumeBatches(); // lô Claude gửi trước khi khởi động lại → nhận tiếp kết quả (không gửi lại, không trả tiền 2 lần)
    sweepPending();
    setInterval(sweepPending, SWEEP_INTERVAL_MS);
    console.log('🤖 Hàng đợi chấm bài AI đã sẵn sàng');
  } catch (err) {
    console.error('[grading-queue] startGradingWorker lỗi:', err.message);
  }
}

module.exports = { enqueue, gradeOne, startGradingWorker, sweepPending };
