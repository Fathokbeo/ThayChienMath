// Tách 1 file PDF bài cả lớp thành bài của từng học sinh:
//  1. Dựng từng trang PDF thành ảnh JPEG (dir/p<n>.jpg).
//  2. Gửi AI theo lô ≤ 12 trang (ảnh thu nhỏ ≤ 900px) đọc tên học sinh + nhận biết trang đầu bài mới.
//  3. Gom các trang liên tiếp thành từng đoạn bài làm (groupPages) để giáo viên duyệt trước khi nộp.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { pdfFilePages } = require('./submissionPdf');
const { text, generate, parseError, runInBatchScope } = require('./claudeClient');

const BATCH_SIZE = 12;

// Gom kết quả nhận diện từng trang (1..n) thành các đoạn bài làm liên tiếp.
// - Trang có student_id khác đoạn hiện tại, hoặc new_paper=true → mở đoạn mới.
// - Trang không nhận ra ai (student_id=null) và new_paper=false → nối vào đoạn trước.
// - Các trang đầu không nhận ra ai → gom chung thành 1 đoạn student_id=null.
// - Mọi trang 1..n đều thuộc đúng 1 đoạn; confidence của đoạn = min confidence các trang trong đoạn.
function groupPages(perPage, n) {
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

  const segments = [];
  for (let p = 1; p <= total; p++) {
    const info = byPage.get(p);
    const sid = info && info.student_id !== null && info.student_id !== undefined && info.student_id !== ''
      ? info.student_id : null;
    const nameRead = info ? String(info.name_read || '').trim() : '';
    const newPaper = info ? Boolean(info.new_paper) : false;
    const rawConf = info ? Number(info.confidence) : 0;
    const conf = info && info.confidence !== null && info.confidence !== undefined && Number.isFinite(rawConf)
      ? Math.max(0, Math.min(1, rawConf)) : 0;

    if (segments.length === 0) {
      segments.push({ student_id: sid, name_read: nameRead, pages: [p], confidence: conf });
      continue;
    }

    const cur = segments[segments.length - 1];
    const openNew = newPaper || (sid !== null && sid !== cur.student_id);
    if (openNew) {
      segments.push({ student_id: sid, name_read: nameRead, pages: [p], confidence: conf });
    } else {
      cur.pages.push(p);
      cur.confidence = Math.min(cur.confidence, conf);
      if (!cur.name_read && nameRead) cur.name_read = nameRead;
    }
  }

  return segments;
}

// Dựng trang PDF → lưu dir/p<n>.jpg → nhờ AI đọc tên học sinh theo từng lô ≤ 12 trang → gom đoạn.
async function analyzeClassPdf(pdfPath, roster, dir, { deleteSource = false } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  let pages;
  try {
    pages = await pdfFilePages(pdfPath);
  } catch (e) {
    if (deleteSource) { try { fs.unlinkSync(pdfPath); } catch { /* bỏ qua */ } }
    console.warn(`[class-split] đọc PDF lỗi: ${String(e?.message || e).slice(0, 200)}`);
    throw new Error('Không đọc được file PDF (file hỏng, có mật khẩu hoặc không phải PDF) — hãy xuất lại file PDF rồi thử lại');
  }
  if (!pages.length) {
    if (deleteSource) { try { fs.unlinkSync(pdfPath); } catch { /* bỏ qua */ } }
    throw new Error('File PDF không có trang nào');
  }

  for (let i = 0; i < pages.length; i++) {
    fs.writeFileSync(path.join(dir, `p${i + 1}.jpg`), pages[i].data);
  }
  // Xóa file PDF nguồn ngay sau khi dựng xong các trang ảnh
  if (deleteSource) { try { fs.unlinkSync(pdfPath); } catch { /* bỏ qua */ } }

  const rosterList = Array.isArray(roster) ? roster : [];
  const validIds = new Set(rosterList.map((s) => Number(s.id)));
  const nameById = new Map(rosterList.map((s) => [Number(s.id), s.full_name]));
  const rosterText = rosterList.map((s) => `- id=${s.id}: ${s.full_name}`).join('\n');

  const allPerPage = [];
  let prevStudentId = null;
  let prevStudentName = '';

  for (let start = 0; start < pages.length; start += BATCH_SIZE) {
    const end = Math.min(pages.length, start + BATCH_SIZE);
    const content = [];

    for (let i = start; i < end; i++) {
      const thumb = await sharp(pages[i].data)
        .resize({ width: 900, withoutEnlargement: true })
        .jpeg({ quality: 60 })
        .toBuffer();
      content.push(text(`TRANG ${i + 1}:`));
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: 'image/jpeg', data: thumb.toString('base64') },
      });
    }

    const prevLine = start > 0
      ? `\nLưu ý ngữ cảnh lô trước: trang trước đó (trang ${start}) thuộc học sinh id=${prevStudentId ?? 'null'}${prevStudentName ? ` (${prevStudentName})` : ''}.\n`
      : '';

    content.push(text(`Trên đây là các trang ${start + 1}..${end} (trong tổng số ${pages.length} trang) của 1 file PDF quét liền bài làm của nhiều học sinh trong lớp.

DANH SÁCH HỌC SINH CỦA LỚP:
${rosterText || '(trống)'}
${prevLine}
NHIỆM VỤ:
1. Với MỖI trang từ ${start + 1} đến ${end}, đọc họ tên học sinh viết tay hoặc in trên trang (thường nằm ở đầu trang 1 của mỗi bài; các trang tiếp theo của cùng bài thường không ghi tên).
2. So khớp gần đúng tên đọc được với DANH SÁCH HỌC SINH ở trên (chấp nhận thiếu/sai dấu tiếng Việt, viết tắt họ/tên đệm, chỉ ghi tên riêng nếu phân biệt được). Nếu không khớp ai trong danh sách thì đặt "student_id": null.
3. Nhận biết trang có phải là TRANG ĐẦU BÀI MỚI hay không ("new_paper": true/false): có ô ghi họ tên, tiêu đề đề thi/bài kiểm tra, "Câu 1"/"Bài 1", bắt đầu làm lại từ đầu...
   - Nếu là trang tiếp theo của bài trước (không ghi tên mới và không có dấu hiệu sang bài mới) → đặt "student_id": null, "new_paper": false.
4. "confidence" (0..1): độ tự tin cho nhận định ở trang đó.

Chỉ trả về JSON THUẦN (không markdown, không giải thích):
{"pages":[{"page":${start + 1},"student_id":null,"name_read":"","new_paper":true,"confidence":0.95}]}
— liệt kê ĐỦ các trang từ ${start + 1} đến ${end}.`));

    const parse = (raw) => {
      const { parseJsonLoose } = require('./aiGrading');
      const obj = parseJsonLoose(raw);
      if (!obj || !Array.isArray(obj.pages)) throw parseError('AI không trả về danh sách trang');
      return obj.pages
        .map((item) => {
          const page = parseInt(item?.page, 10);
          if (!Number.isInteger(page) || page < start + 1 || page > end) return null;
          const rawId = item.student_id !== null && item.student_id !== undefined && item.student_id !== ''
            ? Number(item.student_id) : null;
          const studentId = rawId !== null && validIds.has(rawId) ? rawId : null;
          const conf = Number(item.confidence);
          return {
            page,
            student_id: studentId,
            name_read: String(item.name_read || '').trim(),
            new_paper: Boolean(item.new_paper),
            confidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0.5,
          };
        })
        .filter(Boolean);
    };

    const { out } = await runInBatchScope(
      () => generate('annotate', content, parse, 'class-split', { maxTokens: 4000, forceRealtime: true }),
      { realtime: true },
    );

    allPerPage.push(...out);
    // Cập nhật học sinh của trang cuối lô hiện tại làm ngữ cảnh cho lô kế tiếp
    const curSegs = groupPages(allPerPage, end);
    const lastSeg = curSegs[curSegs.length - 1];
    prevStudentId = lastSeg ? lastSeg.student_id : null;
    prevStudentName = prevStudentId != null ? (nameById.get(prevStudentId) || '') : '';
  }

  return {
    page_count: pages.length,
    segments: groupPages(allPerPage, pages.length),
  };
}

module.exports = { groupPages, analyzeClassPdf };
