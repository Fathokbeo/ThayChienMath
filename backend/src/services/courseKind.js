// Hai loại khóa học:
// - 'offline': chia lớp, mỗi lớp có bài giảng + bài tập (như trước giờ).
// - 'online' : KHÔNG chia lớp, KHÔNG bài tập — chỉ chương → bài học (mỗi bài nhiều file + video).
// Bên trong, khóa online vẫn có đúng MỘT lớp ẩn mang tên khóa để danh sách học sinh, chương, bài học, quyền xem file và
// thanh toán dùng chung đường với khóa offline; giao diện không bao giờ nhắc tới lớp này.
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const UP = path.join(__dirname, '../../uploads');
const COURSE_TYPES = ['offline', 'online'];
const SUBJECT_LABEL = { algebra: 'Đại số', geometry: 'Hình học' };

const activeClasses = (db, courseId) => db.prepare('SELECT * FROM classes WHERE course_id=? AND active=1 ORDER BY id').all(courseId);
const parseList = (raw) => { try { const a = JSON.parse(raw || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };

// Người đứng tên lớp ẩn: giáo viên phụ trách khóa, không có thì quản trị viên
const ownerOf = (db, course) => course.created_by || db.prepare("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1").get()?.id;

function newOnlineClass(db, course) {
  return Number(db.prepare('INSERT INTO classes (course_id,title,teacher_id) VALUES (?,?,?)').run(course.id, course.title, ownerOf(db, course)).lastInsertRowid);
}

// Lớp ẩn của khóa online (chưa có thì tạo)
function onlineClassId(db, course) {
  return activeClasses(db, course.id)[0]?.id || newOnlineClass(db, course);
}

// Chép file đề / đáp án sang kho file bài học. Bản gốc giữ nguyên cho bài tập cũ (bài nộp, điểm vẫn còn trong database).
function copyToLesson(file, copied) {
  if (!file) return null;
  const src = path.join(UP, 'homework', file);
  if (!fs.existsSync(src)) return null;
  const name = `${uuidv4()}${path.extname(file).toLowerCase()}`;
  fs.mkdirSync(path.join(UP, 'lessons'), { recursive: true });
  fs.copyFileSync(src, path.join(UP, 'lessons', name));
  copied.push(name);
  return name;
}

// Bài tập → bài học: đề, đáp án thành file; video chữa bài thành video của bài học
function homeworkToLesson(hw, copied) {
  const files = [];
  const add = (file, original, label) => {
    const f = copyToLesson(file, copied);
    if (f) files.push({ file: f, name: original || `${label} - ${hw.title}${path.extname(file).toLowerCase()}`, kind: 'doc' });
  };
  add(hw.pdf_file, hw.pdf_name, 'Đề bài');
  add(hw.answer_file, hw.answer_name, 'Đáp án');
  return { hw, attachments: files.length ? JSON.stringify(files) : null };
}

// Offline → online: gộp mọi lớp thành một, bài giảng và bài tập đều thành bài học trong chương.
// Lớp cũ được cất đi (active=0) cùng bài tập, bài nộp và điểm: không ai thấy nữa nhưng dữ liệu không mất.
// Gọi lại nhiều lần không sao: khóa đã đúng dạng online thì chỉ đồng bộ tên.
function toOnline(db, courseId) {
  const course = db.prepare('SELECT * FROM courses WHERE id=?').get(courseId);
  const classes = activeClasses(db, courseId);
  const homework = classes.flatMap((c) => db.prepare('SELECT * FROM homework WHERE class_id=? ORDER BY hw_order,created_at,id').all(c.id));
  if (classes.length <= 1 && homework.length === 0) {
    const id = onlineClassId(db, course);
    db.prepare('UPDATE classes SET title=? WHERE id=?').run(course.title, id);
    return id;
  }

  const copied = [];
  try {
    const converted = homework.map((h) => homeworkToLesson(h, copied));
    return db.transaction(() => {
      const target = newOnlineClass(db, course);
      const count = (sql, id) => db.prepare(sql).get(id).c;
      const withContent = classes.filter((c) => count('SELECT COUNT(*) c FROM lessons WHERE class_id=?', c.id) + count('SELECT COUNT(*) c FROM chapters WHERE class_id=?', c.id) + count('SELECT COUNT(*) c FROM homework WHERE class_id=?', c.id) > 0);
      const several = withContent.length > 1; // nhiều lớp có nội dung → tên lớp cũ thành tên phần để không lẫn chương

      let chapterBase = 0; let studentBase = 0;
      for (const cls of classes) {
        // Bài tập của lớp này → bài học, xếp sau các bài giảng sẵn có trong cùng chương
        for (const { hw, attachments } of converted.filter((x) => x.hw.class_id === cls.id)) {
          const next = db.prepare('SELECT COALESCE(MAX(lesson_order),0)+1 n FROM lessons WHERE class_id=? AND chapter_id IS ?').get(cls.id, hw.chapter_id ?? null).n;
          db.prepare('INSERT INTO lessons (class_id,chapter_id,title,description,video_url,video_type,lesson_order,attachments) VALUES (?,?,?,?,?,?,?,?)')
            .run(cls.id, hw.chapter_id ?? null, hw.title, hw.description || null, hw.solution_video_url || null, hw.solution_video_url ? (/youtu/i.test(hw.solution_video_url) ? 'youtube' : 'url') : null, next, attachments);
        }

        const chapters = db.prepare('SELECT * FROM chapters WHERE class_id=? ORDER BY chapter_order,id').all(cls.id);
        if (several) {
          const mixed = new Set(chapters.map((ch) => ch.subject)).size > 1;
          for (const ch of chapters) {
            const part = ch.section_title || (mixed && SUBJECT_LABEL[ch.subject]) || '';
            db.prepare("UPDATE chapters SET subject='other', section_title=?, chapter_order=? WHERE id=?")
              .run(`${cls.title.trim()}${part ? ` · ${part}` : ''}`.slice(0, 120), chapterBase + (ch.chapter_order || 0), ch.id);
          }
          // Bài chưa xếp chương: gom vào một chương mang tên lớp cũ, khỏi lẫn với lớp khác
          if (count('SELECT COUNT(*) c FROM lessons WHERE class_id=? AND chapter_id IS NULL', cls.id)) {
            const last = chapterBase + Math.max(0, ...chapters.map((c) => c.chapter_order || 0)) + 1;
            const r = db.prepare("INSERT INTO chapters (class_id,title,chapter_order,subject,section_title) VALUES (?,?,?,'other',?)").run(cls.id, 'Bài học khác', last, cls.title.trim().slice(0, 120));
            db.prepare('UPDATE lessons SET chapter_id=? WHERE class_id=? AND chapter_id IS NULL').run(r.lastInsertRowid, cls.id);
          }
          chapterBase += Math.max(0, ...chapters.map((c) => c.chapter_order || 0)) + 1;
        }
        // Bài tập cũ cất lại không còn chương (chương đã chuyển sang khóa online)
        db.prepare('UPDATE homework SET chapter_id=NULL WHERE class_id=?').run(cls.id);
        db.prepare('UPDATE chapters SET class_id=? WHERE class_id=?').run(target, cls.id);
        db.prepare('UPDATE lessons SET class_id=? WHERE class_id=?').run(target, cls.id);

        db.prepare('INSERT OR IGNORE INTO class_students (class_id,student_id,sort_order,added_at) SELECT ?,student_id,COALESCE(sort_order,0)+?,added_at FROM class_students WHERE class_id=?').run(target, studentBase, cls.id);
        db.prepare('DELETE FROM class_students WHERE class_id=?').run(cls.id);
        studentBase += 1000;
        db.prepare('INSERT OR IGNORE INTO class_assistants (class_id,assistant_id) SELECT ?,assistant_id FROM class_assistants WHERE class_id=?').run(target, cls.id);
        db.prepare('DELETE FROM class_assistants WHERE class_id=?').run(cls.id);
        db.prepare('INSERT OR IGNORE INTO student_comments (class_id,student_id,comment,updated_by,updated_at) SELECT ?,student_id,comment,updated_by,updated_at FROM student_comments WHERE class_id=?').run(target, cls.id);
        db.prepare('UPDATE classes SET active=0 WHERE id=?').run(cls.id);
      }
      db.prepare("UPDATE payment_orders SET class_id=? WHERE course_id=? AND status='pending'").run(target, courseId);
      return target;
    })();
  } catch (e) {
    copied.forEach((f) => { try { fs.unlinkSync(path.join(UP, 'lessons', f)); } catch { /* bỏ qua */ } });
    throw e;
  }
}

// Online → offline: lớp ẩn thành lớp bình thường, mọi file trong bài học đều là file bài giảng.
function toOffline(db, courseId) {
  const course = db.prepare('SELECT * FROM courses WHERE id=?').get(courseId);
  db.transaction(() => {
    const id = onlineClassId(db, course);
    for (const l of db.prepare('SELECT id,attachments FROM lessons WHERE class_id=? AND attachments IS NOT NULL').all(id)) {
      const list = parseList(l.attachments).map((a) => ({ ...a, kind: 'doc' }));
      db.prepare('UPDATE lessons SET attachments=? WHERE id=?').run(list.length ? JSON.stringify(list) : null, l.id);
    }
  })();
}

// Đổi loại khóa kèm chuyển nội dung. Loại không đổi thì không làm gì.
function setCourseType(db, courseId, type) {
  const course = db.prepare('SELECT course_type FROM courses WHERE id=?').get(courseId);
  if (!course || course.course_type === type) return;
  if (type === 'online') toOnline(db, courseId); else toOffline(db, courseId);
  db.prepare('UPDATE courses SET course_type=? WHERE id=?').run(type, courseId);
}

// Số liệu cho hộp hỏi lại trước khi đổi loại khóa
function convertInfo(db, courseId) {
  const n = (sql) => db.prepare(sql).get(courseId).c;
  const IN = 'class_id IN (SELECT id FROM classes WHERE course_id=? AND active=1)';
  return {
    classes: n('SELECT COUNT(*) c FROM classes WHERE course_id=? AND active=1'),
    students: n(`SELECT COUNT(DISTINCT student_id) c FROM class_students WHERE ${IN}`),
    lessons: n(`SELECT COUNT(*) c FROM lessons WHERE ${IN}`),
    homework: n(`SELECT COUNT(*) c FROM homework WHERE ${IN}`),
    submissions: n(`SELECT COUNT(*) c FROM submissions WHERE homework_id IN (SELECT id FROM homework WHERE ${IN})`),
  };
}

const isOnlineClass = (db, classId) => !!db.prepare("SELECT 1 FROM classes cl JOIN courses co ON co.id=cl.course_id WHERE cl.id=? AND co.course_type='online'").get(classId);

// Lúc khởi động: khóa online có từ trước (0, 1 hoặc nhiều lớp) được đưa về đúng dạng "một lớp ẩn, không bài tập"
function normalizeOnlineCourses(db) {
  for (const { id } of db.prepare("SELECT id FROM courses WHERE course_type='online' AND active=1").all()) {
    try { toOnline(db, id); } catch (e) { console.error(`[courseKind] khóa ${id}:`, e.message); }
  }
}

module.exports = { COURSE_TYPES, onlineClassId, setCourseType, toOnline, convertInfo, isOnlineClass, normalizeOnlineCourses, activeClasses };
