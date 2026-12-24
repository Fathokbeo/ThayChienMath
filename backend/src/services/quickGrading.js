// "Chấm nhanh" (không cần lớp): chia ảnh/PDF thành từng học sinh bằng AI + hàng đợi chấm nền.
// Giáo viên / admin không giới hạn; khách, học sinh, phụ huynh (mục Chấm thử): 1 học sinh = 1 lượt chấm thử.
// Không mở DB lúc require (test-quick.js require trực tiếp để kiểm thử groupQuickPages).
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db/database');
const { text, generate, parseError } = require('./claudeClient');
const { gradeSubmission } = require('./aiGrading');
const { aiMarkSubmission } = require('./aiMarks');
const { readCommand } = require('./aiCommand');
const { pdfFilePages } = require('./submissionPdf');
const { TRIAL_DIR, rmTrialFiles, jsonNames, consume, refund } = require('./trialGrading');
const { redactSecrets } = require('./security');

const SPLIT_BATCH_SIZE = 12;
const MAX_SPLIT_PAGES = 500; // giáo viên / admin
const MAX_SPLIT_PAGES_TRIAL = 100; // tài khoản dùng thử
const MAX_GRADE_CONCURRENT = 3;
const isStaff = (role) => role === 'teacher' || role === 'admin';
const isPdfName = (n) => /\.pdf$/i.test(String(n || ''));
const round2 = (x) => Math.round(x * 100) / 100;

// Chuẩn hóa tên để so khớp: không phân biệt hoa/thường, dấu tiếng Việt, khoảng trắng
function normName(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, '');
}

// Chuẩn hóa lớp: bỏ khoảng trắng, không phân biệt hoa/thường
function normClass(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, '');
}

// Luật so khớp 2 học sinh (cùng tên đã chuẩn hóa; nếu cả hai có lớp thì lớp phải giống nhau)
function sameStudent(aNameKey, aClsKey, bNameKey, bClsKey) {
  if (!aNameKey || !bNameKey || aNameKey !== bNameKey) return false;
  if (aClsKey && bClsKey && aClsKey !== bClsKey) return false;
  return true;
}

function parseQuickPages(raw) {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x) => x && typeof x.file === 'string' && x.file)
      .map((x) => ({ file: x.file, name: String(x.name || x.file) }));
  } catch {
    return [];
  }
}

// Số thứ tự tiếp theo cho "Chưa rõ tên k" trong 1 đợt
function nextUnknownIndex(db, batchId) {
  const rows = db.prepare('SELECT full_name FROM trial_students WHERE assignment_id=?').all(batchId);
  let maxK = 0;
  for (const r of rows) {
    const m = String(r.full_name || '').trim().match(/^Chưa rõ tên\s+(\d+)$/i);
    if (m) maxK = Math.max(maxK, parseInt(m[1], 10));
  }
  return maxK + 1;
}

// ── Gom trang theo kết quả AI đọc từng trang (hàm thuần, export để test) ──────────────
// perPage: [{ page, name, class, new_paper, confidence }], n: tổng số trang
// Trả về: [{ name, class, pages: [1-based], confidence }]
function groupQuickPages(perPage, n) {
  const total = Math.max(0, parseInt(n, 10) || 0);
  if (total === 0) return [];

  const byPage = new Map();
  for (const item of (Array.isArray(perPage) ? perPage : [])) {
    if (!item || typeof item !== 'object') continue;
    const p = parseInt(item.page, 10);
    if (Number.isInteger(p) && p >= 1 && p <= total && !byPage.has(p)) {
      byPage.set(p, item);
    }
  }

  // Bước 1: tách thành các nhóm liên tiếp theo trang
  const groups = [];
  for (let p = 1; p <= total; p++) {
    const info = byPage.get(p);
    const name = info ? String(info.name || '').trim() : '';
    const cls = info ? String(info.class || '').trim() : '';
    const nameKey = normName(name);
    const clsKey = normClass(cls);
    const newPaper = info ? Boolean(info.new_paper) : false;
    const rawConf = info ? Number(info.confidence) : 0;
    const conf = name && info && info.confidence !== null && info.confidence !== undefined && Number.isFinite(rawConf)
      ? Math.max(0, Math.min(1, rawConf))
      : 0;

    if (groups.length === 0) {
      groups.push({ name, nameKey, class: cls, clsKey, pages: [p], confidence: conf });
      continue;
    }

    const cur = groups[groups.length - 1];
    if (newPaper) {
      groups.push({ name, nameKey, class: cls, clsKey, pages: [p], confidence: conf });
    } else if (nameKey) {
      if (sameStudent(cur.nameKey, cur.clsKey, nameKey, clsKey)) {
        cur.pages.push(p);
        if (conf > cur.confidence) {
          cur.name = name;
          cur.confidence = conf;
        }
        if (!cur.class && cls) {
          cur.class = cls;
          cur.clsKey = clsKey;
        }
      } else {
        groups.push({ name, nameKey, class: cls, clsKey, pages: [p], confidence: conf });
      }
    } else {
      cur.pages.push(p);
      if (!cur.class && cls) {
        cur.class = cls;
        cur.clsKey = clsKey;
      }
    }
  }

  // Bước 2: gộp các nhóm cùng tên (và không xung đột lớp) vào nhóm xuất hiện trước
  const merged = [];
  for (const g of groups) {
    if (g.nameKey) {
      const target = merged.find((m) => sameStudent(m.nameKey, m.clsKey, g.nameKey, g.clsKey));
      if (target) {
        target.pages.push(...g.pages);
        if (g.confidence > target.confidence) {
          target.name = g.name;
          target.confidence = g.confidence;
        }
        if (!target.class && g.class) {
          target.class = g.class;
          target.clsKey = g.clsKey;
        }
        continue;
      }
    }
    merged.push(g);
  }

  return merged.map(({ name, class: cls, pages, confidence }) => ({
    name,
    class: cls,
    pages,
    confidence: name ? confidence : 0,
  }));
}

// ── Chia bài nền ─────────────────────────────────────────────────────────────────────
async function expandQuickPages(db, batchId, rawPages, maxPages) {
  const expanded = [];
  const pdfsToDelete = [];
  let changed = false;

  for (const item of rawPages) {
    const fullPath = path.join(TRIAL_DIR, item.file);
    if (!fs.existsSync(fullPath)) {
      console.warn(`[quick-split] #${batchId} bỏ qua file không tồn tại: ${item.file}`);
      changed = true;
      continue;
    }
    if (isPdfName(item.file)) {
      changed = true;
      try {
        const room = Math.max(1, maxPages - expanded.length + 1); // dư 1 trang để biết là quá giới hạn
        const pdfPages = await pdfFilePages(fullPath, room);
        if (expanded.length + pdfPages.length > maxPages) throw Object.assign(new Error(''), { tooMany: true });
        if (!pdfPages.length) {
          console.warn(`[quick-split] #${batchId} bỏ qua PDF trống: ${item.name}`);
          pdfsToDelete.push(item.file);
          continue;
        }
        for (let k = 0; k < pdfPages.length; k++) {
          const outName = `${uuidv4()}.jpg`;
          fs.writeFileSync(path.join(TRIAL_DIR, outName), pdfPages[k].data);
          expanded.push({ file: outName, name: `${item.name} – tr.${k + 1}` });
        }
        pdfsToDelete.push(item.file);
      } catch (e) {
        if (e?.tooMany) {
          rmTrialFiles(expanded.filter((x) => !rawPages.includes(x)).map((x) => x.file)); // trang vừa bung dở
          throw new Error(`Quá nhiều trang (tối đa ${maxPages} trang mỗi lần) — hãy chia thành nhiều đợt nhỏ hơn`);
        }
        pdfsToDelete.push(item.file);
        console.warn(`[quick-split] #${batchId} bỏ qua PDF hỏng ${item.name}: ${String(e?.message || e).slice(0, 150)}`);
      }
    } else {
      try {
        await sharp(fullPath, { failOn: 'none' }).metadata();
        expanded.push(item);
      } catch (e) {
        changed = true;
        console.warn(`[quick-split] #${batchId} bỏ qua ảnh hỏng ${item.name}: ${String(e?.message || e).slice(0, 150)}`);
      }
    }
  }

  // Lưu lại quick_pages đã bung rồi mới xóa PDF nguồn (lỗi giữa chừng bấm lại vẫn đủ ảnh)
  if (changed && expanded.length > 0) {
    db.prepare('UPDATE trial_assignments SET quick_pages=? WHERE id=?').run(JSON.stringify(expanded), batchId);
    rmTrialFiles(pdfsToDelete);
  }
  if (!expanded.length) {
    throw new Error('Không đọc được trang bài làm nào (file hỏng hoặc trống)');
  }
  if (expanded.length > maxPages) {
    throw new Error(`Quá nhiều trang (${expanded.length} trang, tối đa ${maxPages} trang mỗi lần) — hãy chia thành nhiều đợt nhỏ hơn`);
  }
  return expanded;
}

async function startSplit(batchId) {
  const db = getDb();
  try {
    const batch = db.prepare('SELECT a.id, a.user_id, a.quick_pages, a.note, u.role FROM trial_assignments a JOIN users u ON u.id=a.user_id WHERE a.id=? AND a.quick=1').get(batchId);
    if (!batch) return;
    const rawPages = parseQuickPages(batch.quick_pages);
    if (!rawPages.length) throw new Error('Không có file bài làm nào để chia');

    const pages = await expandQuickPages(db, batchId, rawPages, isStaff(batch.role) ? MAX_SPLIT_PAGES : MAX_SPLIT_PAGES_TRIAL);
    db.prepare('UPDATE trial_assignments SET split_total=?, split_done=0 WHERE id=?').run(pages.length, batchId);

    const { uprightFiles, uprightLayout } = require('./uprightPages');
    const up = await uprightFiles(TRIAL_DIR, pages.map((p) => p.file), (await readCommand(batch.note)).rotate);
    if (up.replaced.length) {
      for (let i = 0; i < pages.length; i++) pages[i] = { file: up.files[i], name: pages[i].name };
      db.prepare('UPDATE trial_assignments SET quick_pages=? WHERE id=?').run(JSON.stringify(pages), batchId);
      rmTrialFiles(up.replaced);
    }

    // Các tên đã có trong đợt (để AI viết tên thống nhất qua nhiều lô / lần tải thêm)
    const seenNames = new Set();
    const existingRows = db.prepare('SELECT full_name FROM trial_students WHERE assignment_id=?').all(batchId);
    for (const r of existingRows) {
      const n = String(r.full_name || '').trim();
      if (n && !/^Chưa rõ tên\b/i.test(n)) seenNames.add(n);
    }

    const allPerPage = [];
    for (let start = 0; start < pages.length; start += SPLIT_BATCH_SIZE) {
      const end = Math.min(pages.length, start + SPLIT_BATCH_SIZE);
      const content = [];

      for (let i = start; i < end; i++) {
        const p = pages[i];
        const thumb = await sharp(path.join(TRIAL_DIR, p.file), { failOn: 'none' })
          .rotate()
          .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 60 })
          .toBuffer();
        content.push(text(`TRANG ${i + 1} (tên file: ${p.name}):`));
        content.push({
          type: 'image',
          source: { type: 'base64', media_type: 'image/jpeg', data: thumb.toString('base64') },
        });
      }

      const knownList = seenNames.size
        ? `\nCÁC TÊN HỌC SINH ĐÃ GẶP (ưu tiên viết đúng chính tả theo danh sách này nếu là cùng học sinh):\n${Array.from(seenNames).map((n) => `- ${n}`).join('\n')}\n`
        : '';

      content.push(text(`Trên đây là các trang ${start + 1}..${end} (trong tổng số ${pages.length} trang) bài làm chụp/quét lẫn lộn của nhiều học sinh (KHÔNG có danh sách lớp cho trước).
${knownList}
NHIỆM VỤ:
1. Với MỖI trang từ ${start + 1} đến ${end}, đọc HỌ TÊN học sinh ("name") và LỚP ("class") ghi trên bài (thường ở đầu trang 1 mỗi bài; các trang sau của cùng bài thường không ghi tên).
   - Tên file chỉ là gợi ý phụ (thường vô nghĩa kiểu IMG_1234). TUYỆT ĐỐI KHÔNG bịa tên: không đọc được hoặc trang không ghi tên → để chuỗi rỗng "".
   - Không đọc được lớp → để chuỗi rỗng "".
2. Nhận biết trang có phải TRANG ĐẦU BÀI MỚI không ("new_paper": true/false): có ô họ tên, tiêu đề bài kiểm tra, bắt đầu từ Câu 1/Bài 1...
   - Trang tiếp theo của bài trước (không ghi tên mới và không bắt đầu bài mới) → "name": "", "new_paper": false.
3. "confidence" (0..1): độ tự tin khi đọc tên ở trang đó.

Chỉ trả về JSON THUẦN (không markdown, không giải thích):
{"pages":[{"page":${start + 1},"name":"","class":"","new_paper":true,"confidence":0.9}]}
— liệt kê ĐỦ các trang từ ${start + 1} đến ${end}.`));

      const parse = (raw) => {
        const { parseJsonLoose } = require('./aiGrading');
        const obj = parseJsonLoose(raw);
        if (!obj || !Array.isArray(obj.pages)) throw parseError('AI không trả về danh sách trang');
        return obj.pages
          .map((item) => {
            const page = parseInt(item?.page, 10);
            if (!Number.isInteger(page) || page < start + 1 || page > end) return null;
            const conf = Number(item.confidence);
            return {
              page,
              name: String(item.name || '').trim().slice(0, 80),
              class: String(item.class || '').trim().slice(0, 40),
              new_paper: Boolean(item.new_paper),
              confidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0.5,
            };
          })
          .filter(Boolean);
      };

      const { out } = await generate('annotate', content, parse, 'quick-split', { maxTokens: 4000, forceRealtime: true });
      for (const item of out) {
        if (item.name) seenNames.add(item.name);
      }
      allPerPage.push(...out);
      db.prepare('UPDATE trial_assignments SET split_done=? WHERE id=?').run(end, batchId);
    }

    const groups = groupQuickPages(allPerPage, pages.length);
    const oldMarkedToDelete = [];

    // Lưu toàn bộ kết quả chia trong 1 transaction đồng bộ
    const saved = db.transaction(() => {
      const curBatch = db.prepare('SELECT id, user_id FROM trial_assignments WHERE id=? AND quick=1').get(batchId);
      if (!curBatch) return false;

      const existing = db.prepare(`
        SELECT st.id student_id, st.full_name, st.class_read, st.name_conf,
               s.id sub_id, s.files, s.marked_files, s.grading_status
        FROM trial_students st
        LEFT JOIN trial_submissions s ON s.student_id = st.id AND s.assignment_id = st.assignment_id
        WHERE st.assignment_id = ?
      `).all(batchId);

      let unkIdx = nextUnknownIndex(db, batchId);
      const now = new Date().toISOString();

      for (const g of groups) {
        const pageFiles = g.pages.map((p) => pages[p - 1].file);
        const gNameKey = normName(g.name);
        const gClsKey = normClass(g.class);

        const match = gNameKey
          ? existing.find((ex) => sameStudent(normName(ex.full_name), normClass(ex.class_read), gNameKey, gClsKey))
          : null;

        if (match && match.sub_id && match.grading_status !== 'queued' && match.grading_status !== 'grading') {
          const nextFiles = [...jsonNames(match.files), ...pageFiles];
          oldMarkedToDelete.push(...jsonNames(match.marked_files));
          db.prepare(`
            UPDATE trial_submissions
            SET files=?, score=NULL, feedback=NULL, grading_details=NULL, grading_status=NULL,
                grading_error=NULL, graded_at=NULL, marked_files=NULL, marks=NULL, page_layout=NULL
            WHERE id=?
          `).run(JSON.stringify(nextFiles), match.sub_id);
          if (!match.class_read && g.class) {
            db.prepare('UPDATE trial_students SET class_read=? WHERE id=?').run(g.class, match.student_id);
            match.class_read = g.class;
          }
          match.files = JSON.stringify(nextFiles);
          match.marked_files = null;
          match.grading_status = null;
        } else {
          const fullName = g.name ? g.name.slice(0, 80) : `Chưa rõ tên ${unkIdx++}`;
          const nameConf = g.name ? g.confidence : 0;
          const stId = db.prepare(
            'INSERT INTO trial_students (user_id, assignment_id, full_name, class_read, name_conf, created_at) VALUES (?,?,?,?,?,?)',
          ).run(curBatch.user_id, batchId, fullName, g.class || null, nameConf, now).lastInsertRowid;
          const layout = up.checked ? uprightLayout(pageFiles) : null;
          const subId = db.prepare(
            'INSERT INTO trial_submissions (assignment_id, student_id, user_id, files, page_layout, created_at) VALUES (?,?,?,?,?,?)',
          ).run(batchId, stId, curBatch.user_id, JSON.stringify(pageFiles), layout, now).lastInsertRowid;
          existing.push({
            student_id: stId, full_name: fullName, class_read: g.class || null, name_conf: nameConf,
            sub_id: subId, files: JSON.stringify(pageFiles), marked_files: null, grading_status: null,
          });
        }
      }

      db.prepare("UPDATE trial_assignments SET quick_pages=NULL, split_status='done', split_error=NULL, split_done=?, split_total=? WHERE id=?")
        .run(pages.length, pages.length, batchId);
      return true;
    })();

    if (!saved) return;
    rmTrialFiles(oldMarkedToDelete);

    // Tự xếp hàng chấm mọi bài chưa có điểm và đang trống trạng thái
    const toGrade = db.prepare(
      'SELECT id FROM trial_submissions WHERE assignment_id=? AND grading_status IS NULL AND score IS NULL ORDER BY id',
    ).all(batchId).map((r) => r.id);
    const graded = enqueueGrading(toGrade);
    console.log(`[quick-split] ✅ Đợt #${batchId}: ${pages.length} trang → ${groups.length} học sinh, xếp chấm ${graded.queued} bài${graded.locked ? `, ${graded.locked} bài chờ thêm lượt` : ''}`);
  } catch (err) {
    const msg = err?.code === 'AI_OFF'
      ? err.message
      : redactSecrets(String(err?.message || 'Lỗi chia bài')).slice(0, 200);
    console.error(`[quick-split] Đợt #${batchId} lỗi: ${msg}`);
    try {
      db.prepare("UPDATE trial_assignments SET split_status='failed', split_error=? WHERE id=?").run(msg, batchId);
    } catch (e) { console.error('[quick-split]', e.message); }
  }
}

// ── Hàng đợi chấm bài trong bộ nhớ (tối đa 3 song song toàn server + mồi cache theo đợt) ──
const gradeQueue = []; // [{ subId, batchId, chargedTo }] — chargedTo: tài khoản đã bị trừ 1 lượt cho bài này (null = không tính lượt)
const inQueueOrRunning = new Set(); // subId
const batchWarmed = new Set(); // batchId đã chấm xong ≥1 bài trong lượt này
const batchPriming = new Set(); // batchId đang chạy bài mồi đầu tiên
let gradeRunning = 0;

// Trả { queued, locked }: locked = bài chưa chấm được vì hết lượt (grading_status 'quota').
// Trừ lượt ngay khi xếp hàng, theo thứ tự bài; AI lỗi → hoàn lại (refundJob).
function enqueueGrading(ids) {
  const unique = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
  if (!unique.length) return { queued: 0, locked: 0 };
  unique.sort((a, b) => a - b);
  const db = getDb();
  const stmtGet = db.prepare('SELECT s.id, s.assignment_id, s.user_id, s.score, u.role FROM trial_submissions s JOIN users u ON u.id=s.user_id WHERE s.id=?');
  const stmtSet = db.prepare("UPDATE trial_submissions SET grading_status='queued', grading_error=NULL WHERE id=?");
  let queued = 0;
  let locked = 0;
  for (const subId of unique) {
    const row = stmtGet.get(subId);
    if (!row || inQueueOrRunning.has(subId)) continue;
    const staff = isStaff(row.role);
    if (!staff && !consume(row.user_id)) {
      if (row.score == null) db.prepare("UPDATE trial_submissions SET grading_status='quota', grading_error=NULL WHERE id=?").run(subId);
      locked++;
      continue;
    }
    stmtSet.run(subId);
    inQueueOrRunning.add(subId);
    gradeQueue.push({ subId, batchId: row.assignment_id, chargedTo: staff ? null : row.user_id });
    queued++;
  }
  pumpGradeQueue();
  return { queued, locked };
}

// Hoàn đúng 1 lần cho mỗi bài đã trừ lượt
function refundJob(job) {
  if (job.chargedTo == null) return;
  try { refund(job.chargedTo); } catch (e) { console.error('[quick-grade]', e.message); }
  job.chargedTo = null;
}

function hasPendingForBatch(batchId) {
  return gradeQueue.some((it) => it.batchId === batchId);
}

function pumpGradeQueue() {
  while (gradeRunning < MAX_GRADE_CONCURRENT) {
    // Ưu tiên bài thuộc đợt đã mồi cache, hoặc đợt chưa có bài nào đang mồi
    const idx = gradeQueue.findIndex((it) => batchWarmed.has(it.batchId) || !batchPriming.has(it.batchId));
    if (idx === -1) break;
    const job = gradeQueue.splice(idx, 1)[0];
    gradeRunning++;
    const isPrimer = !batchWarmed.has(job.batchId);
    if (isPrimer) batchPriming.add(job.batchId);

    gradeOne(job.subId, job.batchId)
      .then((ok) => {
        if (!ok) refundJob(job);
        if (isPrimer) {
          batchPriming.delete(job.batchId);
          if (ok) batchWarmed.add(job.batchId);
        }
      })
      .catch(() => {
        refundJob(job);
        if (isPrimer) batchPriming.delete(job.batchId);
      })
      .finally(() => {
        inQueueOrRunning.delete(job.subId);
        gradeRunning--;
        if (!batchPriming.has(job.batchId) && !hasPendingForBatch(job.batchId)) {
          batchWarmed.delete(job.batchId);
        }
        pumpGradeQueue();
      });
  }
}

async function gradeOne(subId, batchId) {
  const db = getDb();
  const s = db.prepare(`
    SELECT s.*, a.answer_file, a.pdf_file, a.max_score, a.note
    FROM trial_submissions s JOIN trial_assignments a ON a.id = s.assignment_id
    WHERE s.id = ?
  `).get(subId);
  if (!s || s.grading_status !== 'queued') return false;

  let files = jsonNames(s.files);
  if (!files.length) {
    db.prepare("UPDATE trial_submissions SET grading_status='failed', grading_error=? WHERE id=?")
      .run('Bài chưa có file bài làm', subId);
    return false;
  }

  // Chấm lại: xóa marked_files + marks cũ trước khi chấm để AI vẽ bút đỏ lại
  const oldMarked = jsonNames(s.marked_files);
  db.prepare("UPDATE trial_submissions SET grading_status='grading', grading_error=NULL, marked_files=NULL, marks=NULL WHERE id=?")
    .run(subId);
  if (oldMarked.length) rmTrialFiles(oldMarked);

  const { ensureUprightSubmission } = require('./uprightPages');
  s.files = (await ensureUprightSubmission(subId, s.note)) || s.files;
  files = jsonNames(s.files);

  const answerPath = s.answer_file ? path.join(TRIAL_DIR, s.answer_file) : null;
  const examPath = s.pdf_file ? path.join(TRIAL_DIR, s.pdf_file) : null;
  const subPaths = files.map((n) => path.join(TRIAL_DIR, n));
  const max = s.max_score || 10;

  try {
    const r = await gradeSubmission(answerPath, subPaths, max, s.note || '', { examPath });
    const score = Math.max(0, Math.min(max, round2(Number(r?.score) || 0)));
    // Chỉ ghi nếu bài còn tồn tại và danh sách file KHÔNG đổi trong lúc chấm
    const upd = db.prepare(
      'UPDATE trial_submissions SET score=?, feedback=?, feedback_custom=?, grading_details=?, grading_error=NULL, graded_at=? WHERE id=? AND files=?',
    ).run(score, r?.feedback || `Tổng điểm: ${score}/${max}.`, r?.feedback_custom ? 1 : 0, JSON.stringify(r?.details || []), new Date().toISOString(), subId, s.files);
    if (upd.changes === 0) return true;
    console.log(`[quick-grade] ✅ Bài #${subId} (đợt #${batchId}): ${score}/${max}`);
  } catch (err) {
    const msg = err?.code === 'AI_OFF'
      ? err.message
      : `AI chấm lỗi: ${redactSecrets(String(err?.message || '')).slice(0, 200)}`;
    console.error(`[quick-grade] Bài #${subId} lỗi: ${msg}`);
    try {
      db.prepare("UPDATE trial_submissions SET grading_status='failed', grading_error=? WHERE id=? AND grading_status='grading'")
        .run(msg, subId);
      if (err?.code === 'AI_OFF') {
        db.prepare("UPDATE trial_submissions SET grading_status='failed', grading_error=? WHERE assignment_id=? AND grading_status='queued'")
          .run(msg, batchId);
        for (let i = gradeQueue.length - 1; i >= 0; i--) {
          if (gradeQueue[i].batchId === batchId) {
            inQueueOrRunning.delete(gradeQueue[i].subId);
            refundJob(gradeQueue[i]);
            gradeQueue.splice(i, 1);
          }
        }
      }
    } catch (e) { console.error('[quick-grade]', e.message); }
    return false;
  }

  await aiMarkSubmission({ kind: 'trial', id: subId }).catch(() => {});
  try {
    db.prepare("UPDATE trial_submissions SET grading_status='done' WHERE id=? AND files=? AND grading_status='grading'")
      .run(subId, s.files);
  } catch (e) { console.error('[quick-grade]', e.message); }
  return true;
}

module.exports = {
  isStaff,
  groupQuickPages,
  startSplit,
  enqueueGrading,
  parseQuickPages,
  nextUnknownIndex,
};
