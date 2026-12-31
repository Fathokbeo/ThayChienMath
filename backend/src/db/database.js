const Database = require('better-sqlite3');
const path = require('path');
const bcrypt = require('bcryptjs');
const { ensureAllParentAccounts } = require('../services/parentAccounts');
const { normalizeOnlineCourses } = require('../services/courseKind');

// Thư mục database: mặc định backend/data; đặt DATA_DIR để để ở chỗ khác (vd ổ đĩa riêng, hoặc database thử nghiệm)
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, '../../data');
const DB_PATH = path.join(DATA_DIR, 'mathweb.db');
let db;

function getDb() {
  if (!db) {
    require('fs').mkdirSync(DATA_DIR, { recursive: true });
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    initSchema();
  }
  return db;
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT,
      role TEXT NOT NULL CHECK(role IN ('admin','teacher','student','parent')),
      created_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      thumbnail TEXT,
      created_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      active INTEGER DEFAULT 1,
      FOREIGN KEY (created_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER,
      title TEXT NOT NULL,
      description TEXT,
      teacher_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      active INTEGER DEFAULT 1,
      FOREIGN KEY (course_id) REFERENCES courses(id),
      FOREIGN KEY (teacher_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS class_students (
      class_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (class_id, student_id),
      FOREIGN KEY (class_id) REFERENCES classes(id),
      FOREIGN KEY (student_id) REFERENCES users(id)
    );

    -- Trợ giảng: thông tin liên hệ + lịch làm việc trong tuần (JSON, 7 ngày × 7 ca).
    -- Mỗi trợ giảng là MỘT bản ghi duy nhất dùng chung cho mọi lớp họ tham gia (xem class_assistants),
    -- nên sửa thông tin hay lịch làm việc ở lớp nào cũng đồng bộ sang tất cả các lớp còn lại.
    CREATE TABLE IF NOT EXISTS assistants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      photo TEXT,
      phone TEXT,
      facebook_url TEXT,
      schedule TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Trợ giảng nào dạy lớp nào (1 trợ giảng nhiều lớp, 1 lớp nhiều trợ giảng)
    CREATE TABLE IF NOT EXISTS class_assistants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL,
      assistant_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(class_id, assistant_id),
      FOREIGN KEY (class_id) REFERENCES classes(id),
      FOREIGN KEY (assistant_id) REFERENCES assistants(id)
    );

    -- Chương: nhóm bài giảng & bài tập trong một lớp, có thứ tự
    CREATE TABLE IF NOT EXISTS chapters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      chapter_order INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (class_id) REFERENCES classes(id)
    );

    CREATE TABLE IF NOT EXISTS lessons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL,
      chapter_id INTEGER,
      title TEXT NOT NULL,
      description TEXT,
      video_url TEXT,
      video_type TEXT CHECK(video_type IN ('youtube','local','url')),
      lesson_order INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (class_id) REFERENCES classes(id),
      FOREIGN KEY (chapter_id) REFERENCES chapters(id)
    );

    CREATE TABLE IF NOT EXISTS homework (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      pdf_file TEXT,
      answer_file TEXT,
      due_date DATETIME,
      answer_visible_date DATETIME,
      max_score INTEGER DEFAULT 10,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (class_id) REFERENCES classes(id)
    );

    -- Thời điểm học sinh BẤM "Làm bài" cho lượt làm hiện tại (chỉ dùng khi homework.time_limit_minutes
    -- có đặt, hiện chỉ áp dụng bài HSA) — dùng để tính hạn "hết giờ" = started_at + time_limit_minutes,
    -- độc lập với "Hạn nộp bài" chung của cả lớp. Mỗi học sinh 1 dòng/bài tập, ghi đè khi bắt đầu lượt mới.
    CREATE TABLE IF NOT EXISTS homework_attempts (
      homework_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      started_at DATETIME NOT NULL,
      PRIMARY KEY (homework_id, student_id),
      FOREIGN KEY (homework_id) REFERENCES homework(id),
      FOREIGN KEY (student_id) REFERENCES users(id)
    );

    -- Phụ huynh ↔ học sinh: 1 phụ huynh theo dõi được nhiều con, 1 học sinh có thể có cả bố lẫn mẹ.
    -- Xóa tài khoản phụ huynh hoặc học sinh → liên kết tự xóa theo.
    CREATE TABLE IF NOT EXISTS parent_students (
      parent_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (parent_id, student_id),
      FOREIGN KEY (parent_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Nhận xét tổng quát của giáo viên cho từng học sinh trong 1 lớp (phụ huynh đọc ở trang của mình).
    CREATE TABLE IF NOT EXISTS student_comments (
      class_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      comment TEXT NOT NULL,
      updated_by INTEGER,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (class_id, student_id),
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      homework_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      file_path TEXT,
      submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      score REAL,
      feedback TEXT,
      graded_at DATETIME,
      graded_by_ai INTEGER DEFAULT 0,
      UNIQUE(homework_id, student_id),
      FOREIGN KEY (homework_id) REFERENCES homework(id),
      FOREIGN KEY (student_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS advertisements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      image_path TEXT NOT NULL,
      title TEXT,
      link TEXT,
      ad_order INTEGER DEFAULT 0,
      active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS course_teachers (
      course_id INTEGER NOT NULL,
      teacher_id INTEGER NOT NULL,
      can_edit INTEGER DEFAULT 0,
      PRIMARY KEY (course_id, teacher_id),
      FOREIGN KEY (course_id) REFERENCES courses(id),
      FOREIGN KEY (teacher_id) REFERENCES users(id)
    );

    -- Học sinh tiêu biểu (điểm cao các kỳ thi)
    CREATE TABLE IF NOT EXISTS featured_students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      image TEXT,
      exam TEXT,            -- kỳ thi (vd: Thi vào 10, HSG Toán...)
      achievement TEXT,     -- thành tích / điểm số
      description TEXT,
      display_order INTEGER DEFAULT 0,
      active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Giáo viên & trợ giảng (giới thiệu công khai)
    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      image TEXT,
      role_title TEXT,                 -- vd: Giáo viên Toán, Trợ giảng
      staff_type TEXT DEFAULT 'teacher', -- 'teacher' | 'assistant'
      description TEXT,
      facebook_url TEXT,               -- link Facebook để học sinh liên hệ
      phone TEXT,                      -- số điện thoại liên hệ
      display_order INTEGER DEFAULT 0,
      active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Khóa học tiêu biểu (marketing, không phải khóa học hệ thống)
    CREATE TABLE IF NOT EXISTS featured_courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      image TEXT,
      student_count TEXT,   -- vd: "120 học sinh"
      description TEXT,
      display_order INTEGER DEFAULT 0,
      active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Thành tích / kinh nghiệm các năm
    CREATE TABLE IF NOT EXISTS achievements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      year TEXT,
      title TEXT NOT NULL,
      image TEXT,
      description TEXT,
      display_order INTEGER DEFAULT 0,
      active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Cấu hình trang (liên hệ, hero, số liệu) dạng key-value
    CREATE TABLE IF NOT EXISTS site_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);

  // Seed cấu hình trang mặc định
  const defaults = {
    hero_title: 'EduGrade Aplus',
    hero_subtitle: 'Học Toán vững vàng — tự tin chinh phục mọi kỳ thi',
    stats_students: '500+',
    stats_teachers: '20+',
    stats_courses: '15+',
    stats_years: '10+',
    contact_address: 'Hà Nội',
    contact_phone: '0123 456 789',
    contact_email: '',
    contact_hours: 'Thứ 2 - Chủ nhật, 7:00 - 22:00',
    contact_facebook: '',
  };
  const ins = db.prepare('INSERT OR IGNORE INTO site_settings (key,value) VALUES (?,?)');
  for (const [k, v] of Object.entries(defaults)) ins.run(k, v);

  // Migration: thêm cột plain_password để admin xem được mật khẩu
  const cols = db.prepare("PRAGMA table_info(users)").all();
  if (!cols.some(c => c.name === 'plain_password')) {
    db.exec('ALTER TABLE users ADD COLUMN plain_password TEXT');
  }
  // Migration: thêm cột parent_phone (SĐT phụ huynh)
  if (!cols.some(c => c.name === 'parent_phone')) {
    db.exec('ALTER TABLE users ADD COLUMN parent_phone TEXT');
  }
  // Migration: thêm vai trò 'parent' (phụ huynh). SQLite không sửa được ràng buộc CHECK nên dựng lại
  // bảng users với ràng buộc mới rồi chép nguyên dữ liệu sang (giữ id → các bảng khác không đổi gì).
  const usersSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get().sql;
  if (!usersSql.includes("'parent'")) {
    const keep = 'id,username,password,full_name,email,role,created_by,created_at,active,plain_password,parent_phone';
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE users_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT UNIQUE NOT NULL,
          password TEXT NOT NULL,
          full_name TEXT NOT NULL,
          email TEXT,
          role TEXT NOT NULL CHECK(role IN ('admin','teacher','student','parent')),
          created_by INTEGER,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          active INTEGER DEFAULT 1,
          plain_password TEXT,
          parent_phone TEXT
        )
      `);
      db.exec(`INSERT INTO users_new (${keep}) SELECT ${keep} FROM users`);
      db.exec('DROP TABLE users');
      db.exec('ALTER TABLE users_new RENAME TO users');
    })();
    db.pragma('foreign_keys = ON');
  }
  // Migration: thêm vai trò 'guest' (khách tự đăng ký / đăng nhập Google). Như trên — dựng lại bảng users với
  // ràng buộc CHECK mới, chép nguyên mọi cột hiện có (giữ id).
  const usersSql2 = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get().sql;
  if (!usersSql2.includes("'guest'")) {
    const newSql = usersSql2
      .replace(/CREATE TABLE\s+"?users"?/i, 'CREATE TABLE users_new')
      .replace("'student','parent')", "'student','parent','guest')");
    if (!newSql.includes("'guest'") || !newSql.includes('users_new')) throw new Error('Không nâng cấp được bảng users (thêm vai trò khách)');
    const allCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name).join(',');
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec(newSql);
      db.exec(`INSERT INTO users_new (${allCols}) SELECT ${allCols} FROM users`);
      db.exec('DROP TABLE users');
      db.exec('ALTER TABLE users_new RENAME TO users');
    })();
    db.pragma('foreign_keys = ON');
  }
  // Tài khoản liên kết Google (sub = mã tài khoản Google, không đổi kể cả khi đổi email) + ảnh đại diện
  const userCols2 = db.prepare('PRAGMA table_info(users)').all();
  if (!userCols2.some(c => c.name === 'google_sub')) db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT');
  if (!userCols2.some(c => c.name === 'avatar_url')) db.exec('ALTER TABLE users ADD COLUMN avatar_url TEXT');
  // Email của tài khoản Google đã liên kết (để hiện "Đã liên kết với ...") — có thể khác email đăng ký
  if (!userCols2.some(c => c.name === 'google_email')) db.exec('ALTER TABLE users ADD COLUMN google_email TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL');
  // Học sinh tự mua khóa online (từ tài khoản khách) không cần tài khoản phụ huynh → bước tạo bù khi khởi động bỏ qua
  if (!userCols2.some(c => c.name === 'no_parent_account')) db.exec('ALTER TABLE users ADD COLUMN no_parent_account INTEGER DEFAULT 0');

  // Ảnh quảng cáo: hiện ở đâu — 'home' (khung đầu trang chủ) hoặc 'login' (ảnh trung tâm, cột trái trang đăng nhập)
  if (!db.prepare('PRAGMA table_info(advertisements)').all().some(c => c.name === 'placement')) {
    db.exec("ALTER TABLE advertisements ADD COLUMN placement TEXT DEFAULT 'home'");
  }

  // Mốc phụ huynh đã xem thông báo (các hoạt động của con sau mốc này được đánh dấu "mới")
  if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'notif_seen_at')) {
    db.exec('ALTER TABLE users ADD COLUMN notif_seen_at TEXT');
  }
  // Câu lệnh chung cho AI của riêng từng tài khoản (điền sẵn vào bài mới) — services/aiCommand.js
  if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'ai_command')) {
    db.exec('ALTER TABLE users ADD COLUMN ai_command TEXT');
  }
  // Đã xem (hoặc bỏ qua) hướng dẫn của những trang nào: "vai trò|trang|trang…" — đổi vai trò thì hướng dẫn tự hiện lại
  if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'tour_seen')) {
    db.exec('ALTER TABLE users ADD COLUMN tour_seen TEXT');
  }
  // Migration: ghi chú của giáo viên cho AI chấm bài
  const hwCols = db.prepare("PRAGMA table_info(homework)").all();
  if (!hwCols.some(c => c.name === 'grading_note')) {
    db.exec('ALTER TABLE homework ADD COLUMN grading_note TEXT');
  }
  // Migration: chi tiết chấm từng câu (JSON) trong bài nộp
  const subCols = db.prepare("PRAGMA table_info(submissions)").all();
  if (!subCols.some(c => c.name === 'grading_details')) {
    db.exec('ALTER TABLE submissions ADD COLUMN grading_details TEXT');
  }
  // Migration: nhiều file bài nộp (JSON array tên file). file_path giữ file đầu cho tương thích cũ
  if (!subCols.some(c => c.name === 'files')) {
    db.exec('ALTER TABLE submissions ADD COLUMN files TEXT');
  }
  // Migration: trạng thái chấm tự động (hàng đợi nền) + số lần đã thử chấm
  // grading_status: 'pending' | 'grading' | 'done' | 'failed' | NULL (không cần chấm AI)
  if (!subCols.some(c => c.name === 'grading_status')) {
    db.exec('ALTER TABLE submissions ADD COLUMN grading_status TEXT');
  }
  if (!subCols.some(c => c.name === 'grading_attempts')) {
    db.exec('ALTER TABLE submissions ADD COLUMN grading_attempts INTEGER DEFAULT 0');
  }
  // Migration: chương cho bài giảng & bài tập
  const lessonCols = db.prepare("PRAGMA table_info(lessons)").all();
  if (!lessonCols.some(c => c.name === 'chapter_id')) {
    db.exec('ALTER TABLE lessons ADD COLUMN chapter_id INTEGER');
  }
  if (!hwCols.some(c => c.name === 'chapter_id')) {
    db.exec('ALTER TABLE homework ADD COLUMN chapter_id INTEGER');
  }
  // Migration: link video chữa bài (YouTube) cho bài tập
  if (!hwCols.some(c => c.name === 'solution_video_url')) {
    db.exec('ALTER TABLE homework ADD COLUMN solution_video_url TEXT');
  }
  // Migration: cấu hình các kiểu nộp bài (JSON) — trắc nghiệm, đúng/sai, trả lời ngắn, tự luận + đáp án
  if (!hwCols.some(c => c.name === 'parts_config')) {
    db.exec('ALTER TABLE homework ADD COLUMN parts_config TEXT');
  }
  // Migration: đáp án có cấu trúc học sinh điền ở giao diện làm bài (JSON)
  if (!subCols.some(c => c.name === 'structured_answers')) {
    db.exec('ALTER TABLE submissions ADD COLUMN structured_answers TEXT');
  }
  // Migration: file đính kèm bài giảng (JSON array [{file,name,kind}], kind: 'doc' tài liệu | 'answer' đáp án BT trên lớp)
  if (!lessonCols.some(c => c.name === 'attachments')) {
    db.exec('ALTER TABLE lessons ADD COLUMN attachments TEXT');
  }
  // Migration: thứ tự bài tập TRONG TỪNG CHƯƠNG (độc lập với bài giảng) — trước đây bài tập không có
  // cột thứ tự, hiển thị theo created_at DESC nên số thứ tự lúc tạo/sửa không khớp giao diện.
  if (!hwCols.some(c => c.name === 'hw_order')) {
    db.exec('ALTER TABLE homework ADD COLUMN hw_order INTEGER DEFAULT 0');
  }
  // Migration: giới hạn số lần nộp bài của học sinh (NULL = không giới hạn)
  if (!hwCols.some(c => c.name === 'max_attempts')) {
    db.exec('ALTER TABLE homework ADD COLUMN max_attempts INTEGER');
  }
  // Migration: đếm số lần học sinh đã nộp bài (đối chiếu với homework.max_attempts)
  if (!subCols.some(c => c.name === 'submit_count')) {
    db.exec('ALTER TABLE submissions ADD COLUMN submit_count INTEGER DEFAULT 0');
  }
  // Migration: nộp nhiều lần lấy điểm CAO NHẤT — cất lần nộp tốt nhất trước đó trong lúc lần mới chờ chấm
  // (xem services/bestAttempt.js). best_score tách riêng để SQL dùng COALESCE(score,best_score).
  if (!subCols.some(c => c.name === 'best_attempt')) {
    db.exec('ALTER TABLE submissions ADD COLUMN best_attempt TEXT');
  }
  if (!subCols.some(c => c.name === 'best_score')) {
    db.exec('ALTER TABLE submissions ADD COLUMN best_score REAL');
  }
  // Migration: người nộp bài khi KHÁC học sinh (giáo viên thu bài trên lớp rồi nộp hộ) — NULL = học sinh tự nộp
  if (!subCols.some(c => c.name === 'submitted_by')) {
    db.exec('ALTER TABLE submissions ADD COLUMN submitted_by INTEGER');
  }
  // Migration: giáo viên CHẤM TRÊN BÀI LÀM (bút đỏ, chữ, dấu "đ", điểm...). marked_files = ảnh từng trang đã
  // vẽ nét chấm (JSON array tên file trong uploads/submissions) để học sinh xem sau giờ mở đáp án;
  // marks = nét chấm dạng vector (JSON) để giáo viên mở ra sửa tiếp.
  if (!subCols.some(c => c.name === 'marked_files')) {
    db.exec('ALTER TABLE submissions ADD COLUMN marked_files TEXT');
  }
  if (!subCols.some(c => c.name === 'marks')) {
    db.exec('ALTER TABLE submissions ADD COLUMN marks TEXT');
  }
  // Migration: tên gốc của file đề / file đáp án bài tập (file lưu trên đĩa bằng tên ngẫu nhiên)
  if (!hwCols.some(c => c.name === 'pdf_name')) {
    db.exec('ALTER TABLE homework ADD COLUMN pdf_name TEXT');
  }
  if (!hwCols.some(c => c.name === 'answer_name')) {
    db.exec('ALTER TABLE homework ADD COLUMN answer_name TEXT');
  }
  // Migration: link Facebook + SĐT của giáo viên/trợ giảng để học sinh liên hệ
  const staffCols = db.prepare("PRAGMA table_info(staff)").all();
  if (!staffCols.some(c => c.name === 'facebook_url')) {
    db.exec('ALTER TABLE staff ADD COLUMN facebook_url TEXT');
  }
  if (!staffCols.some(c => c.name === 'phone')) {
    db.exec('ALTER TABLE staff ADD COLUMN phone TEXT');
  }
  // Migration: thứ tự học sinh trong lớp (kéo thả sắp xếp ở giao diện)
  const csCols = db.prepare("PRAGMA table_info(class_students)").all();
  if (!csCols.some(c => c.name === 'sort_order')) {
    db.exec('ALTER TABLE class_students ADD COLUMN sort_order INTEGER DEFAULT 0');
  }
  // Migration: cờ đánh dấu lớp đã được giáo viên tự kéo thả sắp xếp học sinh chưa.
  // Chưa kéo thả (=0) → LUÔN hiển thị theo bảng chữ cái (tên riêng) tự động, kể cả khi thêm/xóa học sinh.
  // Đã kéo thả (=1) → giữ đúng thứ tự đã lưu (sort_order), học sinh thêm mới xếp cuối danh sách.
  const classCols = db.prepare("PRAGMA table_info(classes)").all();
  if (!classCols.some(c => c.name === 'custom_student_order')) {
    db.exec('ALTER TABLE classes ADD COLUMN custom_student_order INTEGER DEFAULT 0');
  }
  // Migration: phân môn của chương — 'algebra' (Đại số) | 'geometry' (Hình học). Đại số hiển thị trước,
  // Hình học sau; số thứ tự (chapter_order) độc lập theo từng môn.
  const chapterCols = db.prepare("PRAGMA table_info(chapters)").all();
  if (!chapterCols.some(c => c.name === 'subject')) {
    db.exec("ALTER TABLE chapters ADD COLUMN subject TEXT DEFAULT 'algebra'");
  }
  // Migration: ngoài Đại số/Hình học còn mục 'other' (Khác) — giáo viên tự đặt tên phần.
  // section_title: tên phần do giáo viên nhập (chỉ dùng khi subject='other'); các chương cùng
  // section_title gom chung một tiêu đề. Để trống thì hiển thị là "Khác".
  if (!chapterCols.some(c => c.name === 'section_title')) {
    db.exec('ALTER TABLE chapters ADD COLUMN section_title TEXT');
  }
  // Migration: "quy chuẩn nhận xét" (JSON) do AI soạn ĐÚNG 1 LẦN khi giáo viên tạo/cập nhật đáp án —
  // dùng để chấm tự động (không dùng AI) tạo nhận xét khái quát cho phần trắc nghiệm/đúng-sai/trả lời ngắn.
  // KHÔNG hiển thị trên web, chỉ dùng nội bộ khi chấm bài (xem gradingQueue.js).
  if (!hwCols.some(c => c.name === 'feedback_rubric')) {
    db.exec('ALTER TABLE homework ADD COLUMN feedback_rubric TEXT');
  }
  // Kiểu bài: 'thpt' (mặc định, nộp bài như cũ — 4 phần TN/ĐS/TLN/TL, điểm quy đổi về "Thang điểm")
  // hoặc 'hsa' (mỗi câu TN hoặc TLN tự chọn, mỗi câu 1 điểm, điểm cuối = tổng điểm thô, KHÔNG quy đổi).
  if (!hwCols.some(c => c.name === 'exam_type')) {
    db.exec("ALTER TABLE homework ADD COLUMN exam_type TEXT DEFAULT 'thpt'");
  }
  if (!hwCols.some(c => c.name === 'hsa_config')) {
    db.exec('ALTER TABLE homework ADD COLUMN hsa_config TEXT');
  }
  // Thời gian làm bài tối đa (phút), tính từ lúc học sinh bấm "Làm bài" — CHỈ áp dụng bài HSA.
  // NULL = không giới hạn thời gian (như bài tập thường, chỉ theo "Hạn nộp bài" chung).
  if (!hwCols.some(c => c.name === 'time_limit_minutes')) {
    db.exec('ALTER TABLE homework ADD COLUMN time_limit_minutes INTEGER');
  }
  // "Bổ trợ": AI đọc đề BTVN, soạn sẵn 2–3 câu luyện thêm cho mỗi câu của đề (xem services/supplement.js).
  //  supplement: JSON { generated_at, items: [{ key, label, difficulty, questions: [...] }] }
  //  supplement_prompt: lệnh giáo viên tự viết cho AI (chọn dạng câu: trắc nghiệm A/B/C/D, trả lời ngắn…)
  if (!hwCols.some(c => c.name === 'supplement')) db.exec('ALTER TABLE homework ADD COLUMN supplement TEXT');
  if (!hwCols.some(c => c.name === 'supplement_prompt')) db.exec('ALTER TABLE homework ADD COLUMN supplement_prompt TEXT');
  // Bố cục trang bài nộp khi gộp PDF: { order: [chỉ số file], rot: [độ xoay theo chiều kim đồng hồ] }
  const subCols2 = db.prepare('PRAGMA table_info(submissions)').all();
  if (!subCols2.some(c => c.name === 'page_layout')) db.exec('ALTER TABLE submissions ADD COLUMN page_layout TEXT');
  // Nhận diện bài nộp nghi gian lận (ảnh AI tạo / chụp màn hình lời giải) — chỉ hiển thị cho giáo viên
  const integrityCols = [
    ['integrity_status', 'TEXT'],
    ['integrity_kind', 'TEXT'],
    ['integrity_confidence', 'REAL'],
    ['integrity_reason', 'TEXT'],
    ['integrity_details', 'TEXT'],
    ['integrity_checked_at', 'TEXT'],
    ['integrity_reviewed_at', 'TEXT'],
    ['integrity_reviewed_by', 'INTEGER'],
  ];
  for (const [col, type] of integrityCols) {
    if (!subCols2.some(c => c.name === col)) db.exec(`ALTER TABLE submissions ADD COLUMN ${col} ${type}`);
  }

  // Migration: trước đây mỗi lớp giữ 1 BẢN SAO riêng của trợ giảng (class_assistants chứa luôn họ tên,
  // ảnh, SĐT, lịch làm việc) nên sửa ở lớp này không ảnh hưởng lớp khác. Nay tách thành bảng assistants
  // dùng chung + class_assistants chỉ còn là bảng liên kết, để mọi thay đổi tự đồng bộ giữa các lớp.
  // Các bản sao TRÙNG KHÍT (cùng họ tên + SĐT + Facebook, và có ít nhất 1 thông tin liên hệ) được gộp
  // thành 1 trợ giảng dùng chung. Chỉ trùng mỗi họ tên thì KHÔNG gộp, tránh nhầm 2 người khác nhau.
  const caCols = db.prepare('PRAGMA table_info(class_assistants)').all();
  if (!caCols.some(c => c.name === 'assistant_id')) {
    db.transaction(() => {
      const legacy = db.prepare('SELECT * FROM class_assistants ORDER BY created_at, id').all();
      const groups = new Map();
      for (const r of legacy) {
        const contact = `${r.phone || ''}|${r.facebook_url || ''}`;
        const key = contact === '|' ? `row:${r.id}` : `${r.full_name}|${contact}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(r);
      }
      const insAssistant = db.prepare('INSERT INTO assistants (full_name,photo,phone,facebook_url,schedule) VALUES (?,?,?,?,?)');
      const links = [];
      for (const rows of groups.values()) {
        const first = rows[0];
        const withPhoto = rows.find(r => r.photo);
        const withSchedule = rows.find(r => r.schedule);
        const assistantId = insAssistant.run(
          first.full_name, withPhoto ? withPhoto.photo : null, first.phone, first.facebook_url,
          withSchedule ? withSchedule.schedule : null,
        ).lastInsertRowid;
        for (const r of rows) links.push({ class_id: r.class_id, assistant_id: assistantId, created_at: r.created_at });
      }
      db.exec('DROP TABLE class_assistants');
      db.exec(`
        CREATE TABLE class_assistants (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          class_id INTEGER NOT NULL,
          assistant_id INTEGER NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(class_id, assistant_id),
          FOREIGN KEY (class_id) REFERENCES classes(id),
          FOREIGN KEY (assistant_id) REFERENCES assistants(id)
        )
      `);
      // OR IGNORE: phòng trường hợp 1 lớp có 2 bản sao trùng khít của cùng 1 người
      const insLink = db.prepare('INSERT OR IGNORE INTO class_assistants (class_id,assistant_id,created_at) VALUES (?,?,?)');
      for (const l of links) insLink.run(l.class_id, l.assistant_id, l.created_at);
    })();
  }

  // Đồng bộ dữ liệu: mỗi khóa học chỉ do 1 giáo viên phụ trách (courses.created_by) nên mọi lớp trong khóa
  // phải theo đúng giáo viên đó — trước đây admin có thể tạo lớp gán cho giáo viên khác, gây lệch dữ liệu.
  db.exec(`
    UPDATE classes SET teacher_id = (SELECT created_by FROM courses WHERE courses.id = classes.course_id)
    WHERE course_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM courses c JOIN users u ON u.id = c.created_by
      WHERE c.id = classes.course_id AND u.role = 'teacher' AND c.created_by <> classes.teacher_id
    )
  `);

  // ── Tuyển sinh & đề thi (trang công khai) ─────────────────────────────
  // Học phí (chữ tự do, vd "800.000đ/tháng") + bật/tắt nút "Đăng ký" của từng khóa ở trang chủ
  const courseCols = db.prepare('PRAGMA table_info(courses)').all();
  if (!courseCols.some(c => c.name === 'price')) db.exec('ALTER TABLE courses ADD COLUMN price TEXT');
  if (!courseCols.some(c => c.name === 'open_registration')) db.exec('ALTER TABLE courses ADD COLUMN open_registration INTEGER DEFAULT 1');
  // Admin chọn khóa nào hiện ở mục "Các khóa học" trang chủ (khóa ẩn vẫn dạy bình thường)
  if (!courseCols.some(c => c.name === 'show_on_home')) db.exec('ALTER TABLE courses ADD COLUMN show_on_home INTEGER DEFAULT 1');
  // Nhãn AI gắn cho khóa học (lớp phù hợp, mục tiêu) để gợi ý khóa học theo đề khách xem — xem services/courseTags.js.
  // ai_tags_for = tên + mô tả lúc gắn nhãn: đổi tên/mô tả thì gắn lại.
  if (!courseCols.some(c => c.name === 'ai_tags')) db.exec('ALTER TABLE courses ADD COLUMN ai_tags TEXT');
  if (!courseCols.some(c => c.name === 'ai_tags_for')) db.exec('ALTER TABLE courses ADD COLUMN ai_tags_for TEXT');
  db.exec(`
    -- Ca thi thử đầu vào do admin tạo; người đăng ký học chọn 1 ca. capacity NULL = không giới hạn chỗ
    CREATE TABLE IF NOT EXISTS placement_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      start_at TEXT NOT NULL,            -- ISO (UTC)
      location TEXT,
      capacity INTEGER,
      note TEXT,
      active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Đơn đăng ký học từ trang chủ (khách không cần tài khoản). Lưu kèm tên khóa / giờ ca thi tại lúc đăng ký,
    -- để khóa hay ca thi bị xóa sau đó thì đơn vẫn đọc được.
    CREATE TABLE IF NOT EXISTS course_registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
      course_title TEXT,
      student_name TEXT NOT NULL,
      parent_phone TEXT NOT NULL,
      school TEXT NOT NULL,
      class_name TEXT NOT NULL,
      last_score REAL,
      slot_id INTEGER REFERENCES placement_slots(id) ON DELETE SET NULL,
      slot_start_at TEXT,
      note TEXT,
      status TEXT DEFAULT 'new',         -- new | contacted | enrolled | cancelled
      admin_note TEXT,
      ip TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Mục "Đề và chuyên môn": đề thi / tài liệu công khai, lọc theo lớp (danh sách lớp: site_settings.exam_grades)
    CREATE TABLE IF NOT EXISTS exam_papers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      grade TEXT,
      description TEXT,
      thumbnail TEXT,
      pdf_file TEXT,
      published_at TEXT,                 -- YYYY-MM-DD, ngày hiện trên trang
      active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Chi phí mỗi lượt gọi Claude chấm bài (services/aiUsage.js) — để theo dõi và chặn vượt ngân sách tháng
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      month TEXT NOT NULL,               -- YYYY-MM theo giờ Việt Nam
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      label TEXT,                        -- grading | attempted | rubric-items | extract | ...
      input_tokens INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      cache_read_tokens INTEGER DEFAULT 0,
      cache_write_tokens INTEGER DEFAULT 0,
      cost_usd REAL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_ai_usage_month ON ai_usage(month);

    -- Yêu cầu Claude đang gửi theo lô (Batch API −50%): giữ lại để server khởi động lại vẫn nhận được kết quả
    CREATE TABLE IF NOT EXISTS ai_batch_requests (
      custom_id TEXT PRIMARY KEY,        -- sha256 của nội dung yêu cầu (yêu cầu giống hệt → dùng chung 1 kết quả)
      batch_id TEXT,
      label TEXT,
      status TEXT NOT NULL,              -- queued | pending | succeeded
      result TEXT,                       -- JSON message khi đã có kết quả mà chưa ai nhận
      cost REAL,
      error TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_ai_batch_batch ON ai_batch_requests(batch_id);
  `);

  // Ô do admin tự thêm vào biểu mẫu đăng ký học (xem services/registrationForm.js): [{label, value}]
  const regCols = db.prepare('PRAGMA table_info(course_registrations)').all();
  if (!regCols.some(c => c.name === 'extra')) db.exec('ALTER TABLE course_registrations ADD COLUMN extra TEXT');

  // Tin tức (thay cho mục "Đội ngũ giáo viên" ở trang chủ): bài đăng có ảnh bìa, tóm tắt, nội dung
  db.exec(`
    CREATE TABLE IF NOT EXISTS news_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      summary TEXT,
      content TEXT,
      image TEXT,
      published_at TEXT,                 -- YYYY-MM-DD, ngày hiện trên trang
      display_order INTEGER DEFAULT 0,
      active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Mức quan tâm (lớp / loại đề / khóa đã xem) của tài khoản khách — để gợi ý khóa học khi đổi máy
  db.exec(`CREATE TABLE IF NOT EXISTS user_interest (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Tin tức có video đầu bài: link YouTube/Vimeo hoặc tên file video đã tải lên (uploads/news)
  if (!db.prepare('PRAGMA table_info(news_posts)').all().some((c) => c.name === 'video')) db.exec('ALTER TABLE news_posts ADD COLUMN video TEXT');

  // Đề có thể kèm bản Word (đăng song song với PDF). Quyền tải riêng cho từng bản:
  // 'all' = ai cũng tải được, 'login' = phải đăng nhập, 'none' = không cho tải (PDF vẫn xem trên web).
  const examCols = db.prepare('PRAGMA table_info(exam_papers)').all();
  if (!examCols.some(c => c.name === 'docx_file')) db.exec('ALTER TABLE exam_papers ADD COLUMN docx_file TEXT');
  if (!examCols.some(c => c.name === 'pdf_download')) db.exec("ALTER TABLE exam_papers ADD COLUMN pdf_download TEXT DEFAULT 'all'");
  if (!examCols.some(c => c.name === 'docx_download')) db.exec("ALTER TABLE exam_papers ADD COLUMN docx_download TEXT DEFAULT 'all'");
  // Loại đề (Đề cương, Đề HK1, Đề HSG...) — danh sách loại admin đặt ở site_settings.exam_categories
  if (!examCols.some(c => c.name === 'category')) db.exec('ALTER TABLE exam_papers ADD COLUMN category TEXT');

  // ── Quyền tải từng bản đề (thay pdf_download/docx_download cũ) + VIP + mua lẻ + thanh toán QR ──
  // pdf_access / docx_access: danh sách quyền cách nhau dấu phẩy, rỗng = chỉ xem:
  //   guest = khách chưa đăng nhập (chỉ bản PDF) · account = mọi tài khoản đã đăng nhập · student = học sinh của trung tâm · vip = tài khoản VIP · buy = mua lẻ (giá *_price)
  if (!examCols.some(c => c.name === 'pdf_access')) {
    db.exec("ALTER TABLE exam_papers ADD COLUMN pdf_access TEXT");
    db.exec("ALTER TABLE exam_papers ADD COLUMN docx_access TEXT");
    db.exec('ALTER TABLE exam_papers ADD COLUMN pdf_price INTEGER');
    db.exec('ALTER TABLE exam_papers ADD COLUMN docx_price INTEGER');
    // Chuyển quyền cũ: ai cũng tải / phải đăng nhập → mọi tài khoản đăng nhập; không cho tải → chỉ xem
    db.exec(`UPDATE exam_papers SET
      pdf_access = CASE COALESCE(pdf_download,'all') WHEN 'none' THEN '' ELSE 'account' END,
      docx_access = CASE COALESCE(docx_download,'all') WHEN 'none' THEN '' ELSE 'account' END`);
  }
  // Người đăng đề: giáo viên chỉ sửa / xóa được đề mình đăng; NULL = đề của trung tâm (admin đăng trước khi có cột này)
  if (!examCols.some(c => c.name === 'created_by')) db.exec('ALTER TABLE exam_papers ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE SET NULL');
  // Chạy 1 lần: PDF đang mở cho mọi tài khoản → mở luôn cho khách chưa đăng nhập; sau đó admin tắt ô "Khách" ở đề nào thì giữ nguyên
  if (!db.prepare("SELECT 1 FROM site_settings WHERE key='exam_pdf_guest_done'").get()) {
    db.transaction(() => {
      db.exec("UPDATE exam_papers SET pdf_access='guest,' || pdf_access WHERE ',' || pdf_access || ',' LIKE '%,account,%' AND ',' || pdf_access || ',' NOT LIKE '%,guest,%'");
      db.exec("INSERT INTO site_settings (key,value) VALUES ('exam_pdf_guest_done','1')");
    })();
  }
  const userCols = db.prepare('PRAGMA table_info(users)').all();
  // VIP: hạn dùng + số lượt tải file Word còn lại (mỗi file chỉ trừ 1 lần, tải lại không trừ)
  if (!userCols.some(c => c.name === 'vip_until')) db.exec('ALTER TABLE users ADD COLUMN vip_until TEXT');
  if (!userCols.some(c => c.name === 'vip_word_quota')) db.exec('ALTER TABLE users ADD COLUMN vip_word_quota INTEGER DEFAULT 0');
  db.exec(`
    -- File đã mở khóa cho từng tài khoản: mua lẻ (source='buy') hoặc dùng 1 lượt VIP (source='vip')
    CREATE TABLE IF NOT EXISTS exam_unlocks (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      exam_id INTEGER NOT NULL REFERENCES exam_papers(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,            -- 'pdf' | 'docx'
      source TEXT NOT NULL,          -- 'buy' | 'vip'
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, exam_id, kind)
    );
    -- Đơn thanh toán chuyển khoản QR. code = nội dung chuyển khoản (máy chủ nhận báo giao dịch → khớp code → đánh dấu đã trả)
    CREATE TABLE IF NOT EXISTS payment_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      kind TEXT NOT NULL,            -- 'vip' | 'file'
      plan_id TEXT,                  -- gói VIP
      exam_id INTEGER,               -- mua lẻ
      file_kind TEXT,                -- 'pdf' | 'docx'
      title TEXT,                    -- mô tả hiện cho người mua / admin
      amount INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',   -- pending | paid | cancelled
      paid_amount INTEGER,
      paid_at DATETIME,
      paid_via TEXT,                 -- 'webhook' | 'admin'
      provider_txn TEXT UNIQUE,      -- mã giao dịch ngân hàng (chống ghi nhận 2 lần)
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_payment_orders_user ON payment_orders(user_id, status);
    -- Nhật ký các lần dịch vụ ngân hàng gọi webhook (để admin biết tiền về có được báo tới web không)
    CREATE TABLE IF NOT EXISTS payment_webhook_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      authorized INTEGER NOT NULL,
      summary TEXT,                  -- số tiền + nội dung chuyển khoản (rút gọn)
      result TEXT                    -- paid / no_order / amount_too_low / duplicate / outgoing / bad_key
    );
  `);

  // "Chấm bài" dùng thử: khách tự tạo đề + danh sách học sinh + bài làm RIÊNG (không đụng lớp thật). File ở uploads/trial.
  db.exec(`
    CREATE TABLE IF NOT EXISTS trial_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      max_score REAL DEFAULT 10,
      note TEXT,
      pdf_file TEXT, pdf_name TEXT,
      answer_file TEXT, answer_name TEXT,
      supplement TEXT,               -- JSON {generated_at, format, items}
      supplement_status TEXT,        -- null | generating | ready | failed
      supplement_error TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_trial_asg_user ON trial_assignments(user_id);
    CREATE TABLE IF NOT EXISTS trial_students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_trial_students_user ON trial_students(user_id);
    CREATE TABLE IF NOT EXISTS trial_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assignment_id INTEGER NOT NULL REFERENCES trial_assignments(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES trial_students(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      files TEXT,                    -- JSON tên file
      score REAL,
      feedback TEXT,
      grading_details TEXT,
      grading_status TEXT,           -- null | grading | done | failed
      grading_error TEXT,
      graded_at TEXT,
      marked_files TEXT,
      marks TEXT,
      page_layout TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(assignment_id, student_id)
    );
    CREATE INDEX IF NOT EXISTS idx_trial_sub_user ON trial_submissions(user_id);
    -- Số lượt AI (chấm / soạn BT) đã dùng
    CREATE TABLE IF NOT EXISTS trial_usage (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      used INTEGER NOT NULL DEFAULT 0,
      last_used_at TEXT
    );
    -- Tách 1 file PDF bài cả lớp thành bài từng học sinh bằng AI
    CREATE TABLE IF NOT EXISTS class_split_jobs (
      id TEXT PRIMARY KEY,
      homework_id INTEGER,
      teacher_id INTEGER,
      status TEXT,
      page_count INTEGER,
      segments TEXT,
      error TEXT,
      created_at TEXT
    );
  `);
  // Lượt chấm cộng thêm nhờ mua gói VIP (mỗi lần mua cộng 1 lần, không mất khi VIP hết hạn)
  if (!db.prepare('PRAGMA table_info(trial_usage)').all().some(c => c.name === 'bonus')) db.exec('ALTER TABLE trial_usage ADD COLUMN bonus INTEGER NOT NULL DEFAULT 0');
  ins.run('trial_quota_normal', '3');
  ins.run('trial_quota_vip', '20');

  // "Chấm nhanh" của giáo viên (không cần lớp) dùng chung bảng trial_*: quick=1 là đợt chấm nhanh; học sinh có
  // assignment_id chỉ thuộc đợt đó (tên do AI đọc trên bài), NULL = danh sách tên của "Chấm bài" dùng thử.
  const trialAsgCols = db.prepare('PRAGMA table_info(trial_assignments)').all();
  if (!trialAsgCols.some(c => c.name === 'quick')) db.exec('ALTER TABLE trial_assignments ADD COLUMN quick INTEGER NOT NULL DEFAULT 0');
  if (!trialAsgCols.some(c => c.name === 'quick_pages')) db.exec('ALTER TABLE trial_assignments ADD COLUMN quick_pages TEXT'); // JSON [{file,name}] ảnh/PDF đã tải lên, chưa chia
  if (!trialAsgCols.some(c => c.name === 'split_status')) db.exec('ALTER TABLE trial_assignments ADD COLUMN split_status TEXT'); // null | splitting | done | failed
  if (!trialAsgCols.some(c => c.name === 'split_error')) db.exec('ALTER TABLE trial_assignments ADD COLUMN split_error TEXT');
  if (!trialAsgCols.some(c => c.name === 'split_done')) db.exec('ALTER TABLE trial_assignments ADD COLUMN split_done INTEGER DEFAULT 0');
  if (!trialAsgCols.some(c => c.name === 'split_total')) db.exec('ALTER TABLE trial_assignments ADD COLUMN split_total INTEGER DEFAULT 0');
  const trialStuCols = db.prepare('PRAGMA table_info(trial_students)').all();
  if (!trialStuCols.some(c => c.name === 'assignment_id')) {
    db.exec('ALTER TABLE trial_students ADD COLUMN assignment_id INTEGER REFERENCES trial_assignments(id) ON DELETE CASCADE');
    db.exec('CREATE INDEX IF NOT EXISTS idx_trial_students_asg ON trial_students(assignment_id)');
  }
  if (!trialStuCols.some(c => c.name === 'class_read')) db.exec('ALTER TABLE trial_students ADD COLUMN class_read TEXT'); // lớp ghi trên bài
  if (!trialStuCols.some(c => c.name === 'name_conf')) db.exec('ALTER TABLE trial_students ADD COLUMN name_conf REAL'); // độ tự tin AI đọc tên (giáo viên sửa tên → 1)

  // 1 = lời phê viết theo "câu lệnh cho AI" của giáo viên → bảng Nhận xét hiện nguyên văn
  for (const t of ['submissions', 'trial_submissions']) {
    if (!db.prepare(`PRAGMA table_info(${t})`).all().some(c => c.name === 'feedback_custom')) db.exec(`ALTER TABLE ${t} ADD COLUMN feedback_custom INTEGER`);
  }

  // ── Giá VIP cho file đề + bán khóa học qua QR + tự xếp lớp ──
  const examCols2 = db.prepare('PRAGMA table_info(exam_papers)').all();
  if (!examCols2.some(c => c.name === 'pdf_vip_price')) db.exec('ALTER TABLE exam_papers ADD COLUMN pdf_vip_price INTEGER');
  if (!examCols2.some(c => c.name === 'docx_vip_price')) db.exec('ALTER TABLE exam_papers ADD COLUMN docx_vip_price INTEGER');

  const courseCols2 = db.prepare('PRAGMA table_info(courses)').all();
  if (!courseCols2.some(c => c.name === 'sale_enabled')) db.exec('ALTER TABLE courses ADD COLUMN sale_enabled INTEGER DEFAULT 0');
  if (!courseCols2.some(c => c.name === 'sale_price')) db.exec('ALTER TABLE courses ADD COLUMN sale_price INTEGER');
  if (!courseCols2.some(c => c.name === 'sale_discount_price')) db.exec('ALTER TABLE courses ADD COLUMN sale_discount_price INTEGER');
  if (!courseCols2.some(c => c.name === 'sale_vip_price')) db.exec('ALTER TABLE courses ADD COLUMN sale_vip_price INTEGER');
  // Loại khóa học: 'offline' (trực tiếp, đăng ký qua trung tâm) | 'online' (mua QR học ngay)
  if (!courseCols2.some(c => c.name === 'course_type')) {
    db.exec("ALTER TABLE courses ADD COLUMN course_type TEXT NOT NULL DEFAULT 'offline'");
    db.exec("UPDATE courses SET course_type='online' WHERE sale_enabled=1");
  }

  const classCols2 = db.prepare('PRAGMA table_info(classes)').all();
  if (!classCols2.some(c => c.name === 'open_enroll')) db.exec('ALTER TABLE classes ADD COLUMN open_enroll INTEGER DEFAULT 1');
  if (!classCols2.some(c => c.name === 'capacity')) db.exec('ALTER TABLE classes ADD COLUMN capacity INTEGER');
  if (!classCols2.some(c => c.name === 'schedule')) db.exec('ALTER TABLE classes ADD COLUMN schedule TEXT');

  const orderCols = db.prepare('PRAGMA table_info(payment_orders)').all();
  if (!orderCols.some(c => c.name === 'course_id')) db.exec('ALTER TABLE payment_orders ADD COLUMN course_id INTEGER');
  if (!orderCols.some(c => c.name === 'class_id')) db.exec('ALTER TABLE payment_orders ADD COLUMN class_id INTEGER');
  if (!orderCols.some(c => c.name === 'meta')) db.exec('ALTER TABLE payment_orders ADD COLUMN meta TEXT');

  const regCols2 = db.prepare('PRAGMA table_info(course_registrations)').all();
  if (!regCols2.some(c => c.name === 'user_id')) db.exec('ALTER TABLE course_registrations ADD COLUMN user_id INTEGER');
  if (!regCols2.some(c => c.name === 'order_code')) db.exec('ALTER TABLE course_registrations ADD COLUMN order_code TEXT');
  if (!regCols2.some(c => c.name === 'class_id')) db.exec('ALTER TABLE course_registrations ADD COLUMN class_id INTEGER');
  if (!regCols2.some(c => c.name === 'class_title')) db.exec('ALTER TABLE course_registrations ADD COLUMN class_title TEXT');

  // Tài khoản quản trị đầu tiên (chỉ khi database chưa có admin nào):
  // - ADMIN_USERNAME / ADMIN_PASSWORD trong .env → tạo đúng tài khoản đó (mật khẩu không lưu dạng chữ thường).
  // - Không đặt: máy cá nhân / bản demo vẫn tạo admin / admin123 cho tiện; còn bản chạy thật (NODE_ENV=production,
  //   không phải demo) thì KHÔNG tự tạo mật khẩu ai cũng biết — chỉ báo cách tạo.
  const admin = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get();
  if (!admin) {
    const demoMode = process.env.SEED_DEMO === '1' || (!!process.env.RENDER && process.env.SEED_DEMO !== '0');
    const realProd = process.env.NODE_ENV === 'production' && !demoMode;
    const username = (process.env.ADMIN_USERNAME || 'admin').trim();
    const password = process.env.ADMIN_PASSWORD || (realProd ? null : 'admin123');
    if (!password) {
      console.warn('⚠️  Chưa có tài khoản quản trị. Đặt ADMIN_USERNAME và ADMIN_PASSWORD trong backend/.env rồi khởi động lại,');
      console.warn('    hoặc chạy: npm run admin:password (trong thư mục backend).');
    } else if (realProd && password.length < 10) {
      console.warn('⚠️  ADMIN_PASSWORD quá ngắn (cần ít nhất 10 ký tự) — chưa tạo tài khoản quản trị.');
    } else {
      db.prepare("INSERT INTO users (username,password,plain_password,full_name,role) VALUES (?,?,?,?,?)")
        .run(username, bcrypt.hashSync(password, 10), process.env.ADMIN_PASSWORD ? null : password, 'Quản Trị Viên', 'admin');
      console.log(`Đã tạo tài khoản quản trị: ${username}${process.env.ADMIN_PASSWORD ? '' : ' / admin123'}`);
    }
  }

  // Mỗi học sinh luôn có 1 tài khoản phụ huynh — tạo bù cho học sinh cũ / tạo trước khi có tính năng này
  const created = ensureAllParentAccounts(db);
  if (created) console.log(`Đã tạo ${created} tài khoản phụ huynh còn thiếu`);

  // Khóa online không chia lớp, không bài tập: đưa các khóa có từ trước về đúng dạng này
  normalizeOnlineCourses(db);
}

// Chế độ WAL ghi mọi thay đổi vào mathweb.db-wal trước; SQLite chỉ tự gộp về mathweb.db khi file nhật ký đủ
// ~4MB hoặc khi database được đóng đúng cách. Web nhỏ + pm2 tắt/khởi động lại mỗi lần deploy → có thể mãi
// không gộp, mathweb.db gần như trống và toàn bộ dữ liệu nằm trong -wal (chép/xóa nhầm file -wal là mất hết).
// Gộp chủ động khi khởi động, định kỳ, và đóng database khi tắt server.
function checkpointDb() {
  if (!db) return;
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (err) { console.error('[db] checkpoint lỗi:', err.message); }
}

function closeDb() {
  if (!db) return;
  try { db.close(); } catch (err) { console.error('[db] đóng database lỗi:', err.message); }
  db = null;
}

module.exports = { getDb, DB_PATH, checkpointDb, closeDb };
