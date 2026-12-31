import type { LessonAttachment } from './attachments';

// Kiểu dữ liệu dùng chung cho khóa học online (chương, bài học, khóa)

export interface OnlineChapter {
  id: number;
  title: string;
  chapter_order?: number;
  subject?: 'algebra' | 'geometry' | 'other';
  section_title?: string | null;
}

export interface OnlineLesson {
  id: number;
  title: string;
  description?: string | null;
  video_url?: string | null;
  video_type?: 'youtube' | 'local' | 'url' | string | null;
  lesson_order?: number;
  chapter_id?: number | null;
  attachments?: string | LessonAttachment[] | null;
}

export interface OnlineCourseClass {
  id: number;
  title: string;
  description?: string | null;
  course_title?: string | null;
  course_description?: string | null;
  course_thumbnail?: string | null;
  course_type?: 'offline' | 'online';
  chapters?: OnlineChapter[];
  lessons?: OnlineLesson[];
}
