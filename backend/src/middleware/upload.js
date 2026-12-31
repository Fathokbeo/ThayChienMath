const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const UPLOADS_DIR = path.join(__dirname, '../../uploads');

// Đuôi file do SERVER quyết định theo loại file khai báo (whitelist), KHÔNG lấy từ tên người dùng gửi.
// Nếu lấy đuôi từ tên gốc, người dùng có thể tải lên "x.html" khai là PDF/ảnh rồi để trình duyệt chạy
// script ngay trên tên miền của web (XSS → lấy token đăng nhập của giáo viên/admin khi họ mở file).
const EXT_BY_MIME = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov', 'video/x-matroska': '.mkv', 'video/x-msvideo': '.avi',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
};
function safeExt(file) {
  const mime = String(file.mimetype || '').toLowerCase();
  if (EXT_BY_MIME[mime]) return EXT_BY_MIME[mime];
  return mime.startsWith('video/') ? '.mp4' : '.bin'; // video lạ: trình duyệt không chạy script từ video
}

function createStorage(subDir) {
  const dir = path.join(UPLOADS_DIR, subDir);
  fs.mkdirSync(dir, { recursive: true });
  return multer.diskStorage({
    destination: (req, file, cb) => cb(null, dir),
    filename: (req, file, cb) => {
      cb(null, `${uuidv4()}${safeExt(file)}`);
    },
  });
}

// Lỗi "sai loại file": trả 400 kèm thông báo cho người dùng
const badFile = (msg) => Object.assign(new Error(msg), { status: 400 });

const isRasterImage = (file) => /^image\/(jpe?g|png|webp|gif)$/i.test(file.mimetype || '');

const uploadAd = multer({
  storage: createStorage('ads'),
  fileFilter: (req, file, cb) => {
    if (isRasterImage(file)) cb(null, true);
    else cb(badFile('Chỉ chấp nhận file ảnh'));
  },
  limits: { fileSize: 10 * 1024 * 1024 },
});

// "File Word" ở các ô tải đề / đáp án: nhận cả PowerPoint
const WORD_EXTS = ['.doc', '.docx', '.ppt', '.pptx'];
const WORD_MIMES = ['application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/octet-stream', ''];
const wordExtOf = (file) => path.extname(String(file.originalname || '')).toLowerCase();
const isWordFile = (file) => WORD_EXTS.includes(wordExtOf(file)) && WORD_MIMES.includes(String(file.mimetype || '').toLowerCase());

// Giống createStorage nhưng giữ đúng đuôi Word/PowerPoint đã whitelist thay vì .bin khi mime là octet-stream
function createDocStorage(subDir) {
  const dir = path.join(UPLOADS_DIR, subDir);
  fs.mkdirSync(dir, { recursive: true });
  return multer.diskStorage({
    destination: (req, file, cb) => cb(null, dir),
    filename: (req, file, cb) => {
      cb(null, `${uuidv4()}${isWordFile(file) ? wordExtOf(file) : safeExt(file)}`);
    },
  });
}

const uploadHomework = multer({
  storage: createDocStorage('homework'),
  fileFilter: (req, file, cb) => {
    const isDocField = file.fieldname === 'pdf_file' || file.fieldname === 'answer_file';
    if (file.mimetype === 'application/pdf' || (isDocField && isWordFile(file))) cb(null, true);
    else cb(badFile('Chỉ chấp nhận file PDF, Word (.doc, .docx) hoặc PowerPoint (.ppt, .pptx)'));
  },
  limits: { fileSize: 50 * 1024 * 1024 },
});

const uploadSubmission = multer({
  storage: createStorage('submissions'),
  fileFilter: (req, file, cb) => {
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg', 'image/webp'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(badFile('Chỉ chấp nhận file PDF hoặc ảnh'));
  },
  limits: { fileSize: 20 * 1024 * 1024 },
});

// Ảnh từng trang bài làm giáo viên đã chấm (vẽ nét chấm trên trình duyệt rồi xuất JPEG/PNG)
const uploadMarked = multer({
  storage: createStorage('submissions'),
  fileFilter: (req, file, cb) => {
    if (/^image\/(jpe?g|png|webp)$/i.test(file.mimetype || '')) cb(null, true);
    else cb(badFile('Ảnh bài chấm không hợp lệ'));
  },
  limits: { fileSize: 15 * 1024 * 1024, files: 60, fieldSize: 8 * 1024 * 1024 },
});

// "Chấm bài" dùng thử: đề, đáp án (PDF/Word/PowerPoint/ảnh), bài làm (PDF/ảnh) + ảnh trang đã chấm — lưu riêng uploads/trial
const TRIAL_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg', 'image/webp'];
const uploadTrial = multer({
  storage: createDocStorage('trial'),
  fileFilter: (req, file, cb) => {
    const isDocField = file.fieldname === 'pdf' || file.fieldname === 'answer';
    if (TRIAL_TYPES.includes(file.mimetype) || (isDocField && isWordFile(file))) cb(null, true);
    else cb(badFile(isDocField ? 'Chỉ chấp nhận file PDF, Word, PowerPoint (.ppt, .pptx) hoặc ảnh (JPG/PNG/WEBP)' : 'Chỉ chấp nhận file PDF hoặc ảnh (JPG/PNG/WEBP)'));
  },
  limits: { fileSize: 20 * 1024 * 1024 },
});
const uploadTrialMarked = multer({
  storage: createStorage('trial'),
  fileFilter: (req, file, cb) => {
    if (/^image\/(jpe?g|png|webp)$/i.test(file.mimetype || '')) cb(null, true);
    else cb(badFile('Ảnh bài chấm không hợp lệ'));
  },
  limits: { fileSize: 15 * 1024 * 1024, files: 60, fieldSize: 8 * 1024 * 1024 },
});

// "Chấm nhanh": đề/đáp án (PDF/Word/PowerPoint/ảnh) và bài làm (PDF ≤ 100MB, ảnh ≤ 20MB — giới hạn ảnh kiểm tra ở route)
const uploadQuick = multer({
  storage: createDocStorage('trial'),
  fileFilter: (req, file, cb) => {
    const isDocField = file.fieldname === 'pdf' || file.fieldname === 'answer';
    if (TRIAL_TYPES.includes(file.mimetype) || (isDocField && isWordFile(file))) cb(null, true);
    else cb(badFile(isDocField ? 'Chỉ chấp nhận file PDF, Word, PowerPoint (.ppt, .pptx) hoặc ảnh (JPG/PNG/WEBP)' : 'Chỉ chấp nhận file PDF hoặc ảnh (JPG/PNG/WEBP)'));
  },
  limits: { fileSize: 100 * 1024 * 1024 },
});

const uploadVideo = multer({
  storage: createStorage('videos'),
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('video/')) cb(null, true);
    else cb(badFile('Chỉ chấp nhận file video'));
  },
  limits: { fileSize: 500 * 1024 * 1024 },
});

// File đính kèm bài giảng: tài liệu bài giảng / đáp án bài tập trên lớp (PDF, ảnh, Office)
const LESSON_FILE_TYPES = [
  'application/pdf',
  'image/jpeg', 'image/png', 'image/jpg', 'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];
const uploadLessonFile = multer({
  storage: createDocStorage('lessons'),
  fileFilter: (req, file, cb) => {
    if (LESSON_FILE_TYPES.includes(file.mimetype) || isWordFile(file)) cb(null, true);
    else cb(badFile('Chỉ chấp nhận file PDF, ảnh hoặc tài liệu Office'));
  },
  limits: { fileSize: 50 * 1024 * 1024 },
});

const uploadCourseThumbnail = multer({
  storage: createStorage('courses'),
  fileFilter: (req, file, cb) => {
    if (isRasterImage(file)) cb(null, true);
    else cb(badFile('Chỉ chấp nhận file ảnh'));
  },
  limits: { fileSize: 5 * 1024 * 1024 },
});

const uploadAssistantPhoto = multer({
  storage: createStorage('assistants'),
  fileFilter: (req, file, cb) => {
    if (isRasterImage(file)) cb(null, true);
    else cb(badFile('Chỉ chấp nhận file ảnh'));
  },
  limits: { fileSize: 5 * 1024 * 1024 },
});

// Upload ảnh chung cho nội dung trang (học sinh, giáo viên, khóa tiêu biểu, thành tích)
function makeImageUpload(subDir) {
  return multer({
    storage: createStorage(subDir),
    fileFilter: (req, file, cb) => {
      if (isRasterImage(file)) cb(null, true);
      else cb(badFile('Chỉ chấp nhận file ảnh'));
    },
    limits: { fileSize: 5 * 1024 * 1024 },
  });
}

const uploadContent = {
  'featured-students': makeImageUpload('featured_students'),
  'staff': makeImageUpload('staff'),
  'featured-courses': makeImageUpload('featured_courses'),
  'achievements': makeImageUpload('achievements'),
  'news': makeImageUpload('news'),
};

// Đề thi (mục "Đề và chuyên môn"): 1 ảnh bìa + 1 file PDF (xem trên web) + 1 file Word hoặc PowerPoint (chỉ để tải về).
// File Word để riêng ở uploads/exam-docs: thư mục này KHÔNG phục vụ tĩnh, chỉ tải qua API có kiểm tra quyền tải.
const EXAM_DOCS_DIR = path.join(UPLOADS_DIR, 'exam-docs');
fs.mkdirSync(EXAM_DOCS_DIR, { recursive: true });
const uploadExam = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, file.fieldname === 'docx' ? EXAM_DOCS_DIR : path.join(UPLOADS_DIR, 'exams')),
    // Đuôi Word lấy từ tên gốc nhưng đã qua whitelist WORD_EXTS ở fileFilter
    filename: (req, file, cb) => cb(null, `${uuidv4()}${file.fieldname === 'docx' ? wordExtOf(file) : safeExt(file)}`),
  }),
  fileFilter: (req, file, cb) => {
    if (file.fieldname === 'thumbnail' && isRasterImage(file)) cb(null, true);
    else if (file.fieldname === 'pdf' && file.mimetype === 'application/pdf') cb(null, true);
    else if (file.fieldname === 'docx' && isWordFile(file)) cb(null, true);
    else cb(badFile(file.fieldname === 'pdf' ? 'Đề thi phải là file PDF' : file.fieldname === 'docx' ? 'Bản Word / PowerPoint phải là file .doc, .docx, .ppt hoặc .pptx' : 'Ảnh bìa phải là file ảnh'));
  },
  limits: { fileSize: 30 * 1024 * 1024 },
}).fields([{ name: 'thumbnail', maxCount: 1 }, { name: 'pdf', maxCount: 1 }, { name: 'docx', maxCount: 1 }]);

// Video trong bài tin tức (đầu bài hoặc chèn giữa bài) — công khai như ảnh tin, tối đa 300MB.
// Video dài nên đăng YouTube rồi dán link (đỡ tốn dung lượng máy chủ, xem mượt hơn).
const uploadNewsVideo = multer({
  storage: createStorage('news'),
  fileFilter: (req, file, cb) => {
    if (/^video\/(mp4|webm|quicktime)$/i.test(file.mimetype || '')) cb(null, true);
    else cb(badFile('Chỉ nhận video MP4, WebM hoặc MOV'));
  },
  limits: { fileSize: 300 * 1024 * 1024 },
});

module.exports = { uploadTrial, uploadTrialMarked, uploadQuick, uploadMarked, uploadNewsVideo, EXAM_DOCS_DIR, uploadExam, uploadAd, uploadHomework, uploadSubmission, uploadVideo, uploadCourseThumbnail, uploadContent, uploadLessonFile, uploadAssistantPhoto, WORD_MIMES, wordExtOf, isWordFile };
