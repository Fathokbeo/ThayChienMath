import api from './api';

// Hai loại khóa học: offline chia lớp (bài giảng + bài tập); online không chia lớp, chỉ có chương và bài học.
export type CourseKind = 'offline' | 'online';

/** Hỏi lại trước khi đổi loại khóa, nêu rõ nội dung đang có sẽ thành gì. Trả về true nếu người dùng đồng ý. */
export async function confirmConvert(courseId: number, title: string, to: CourseKind): Promise<boolean> {
  const { data: n } = await api.get(`/teacher/courses/${courseId}/convert-info`);
  const lines = to === 'online'
    ? [
      n.classes > 1 ? `${n.classes} lớp gộp thành một, khóa không còn chia lớp` : 'Khóa không còn chia lớp',
      n.lessons > 0 && `${n.lessons} bài giảng thành bài học trong từng chương`,
      n.homework > 0 && `${n.homework} bài tập cũng thành bài học; đề và đáp án thành file, học sinh xem được ngay`,
      n.submissions > 0 && `${n.submissions} bài đã nộp cùng điểm sẽ không hiện nữa (vẫn cất trên máy chủ)`,
      n.students > 0 && `${n.students} học sinh vẫn ở trong khóa`,
    ]
    : [
      'Toàn bộ nội dung chuyển vào một lớp mang tên khóa, sau đó tạo thêm lớp được',
      n.lessons > 0 && `${n.lessons} bài học thành bài giảng, mọi file thành file bài giảng`,
      n.students > 0 && `${n.students} học sinh vẫn ở trong lớp đó`,
    ];
  return confirm(`Chuyển "${title}" thành khóa học ${to}?\n\n${lines.filter(Boolean).map((l) => `• ${l}`).join('\n')}`);
}
