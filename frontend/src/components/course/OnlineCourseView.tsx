import { useMemo } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { BackButton } from '../../lib/backNav';
import { buildOnlineSections } from '../../lib/classContent';
import type { OnlineCourseClass, OnlineLesson } from '../../lib/onlineCourse';
import useIsMobile from '../../lib/useIsMobile';
import OnlineReader from './OnlineReader';

interface Props {
  cls: OnlineCourseClass;
}

export default function OnlineCourseView({ cls }: Props) {
  const isMobile = useIsMobile(860);
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  const chapters = useMemo(() => cls.chapters || [], [cls.chapters]);
  const lessons = useMemo(() => cls.lessons || [], [cls.lessons]);

  const { sections, orphan } = useMemo(() => buildOnlineSections(chapters, lessons), [chapters, lessons]);

  const firstLessonId = useMemo<number | null>(() => {
    const firstInSec = sections.flatMap((s) => s.groups.flatMap((g) => g.lessons as OnlineLesson[]))[0];
    if (firstInSec) return firstInSec.id;
    const firstOrphan = orphan?.lessons?.[0] as OnlineLesson | undefined;
    return firstOrphan?.id ?? null;
  }, [sections, orphan]);

  // Đọc ?lesson=ID từ URL; không có hoặc không hợp lệ: máy tính mở bài đầu (không đổi URL), điện thoại mở mục lục
  const rawLesson = Number(searchParams.get('lesson')) || 0;
  const validUrlId = rawLesson > 0 && lessons.some((l) => l.id === rawLesson) ? rawLesson : null;
  const currentId = validUrlId ?? (isMobile ? null : firstLessonId);

  const handleSelect = (id: number) => {
    const next = new URLSearchParams(searchParams);
    next.set('lesson', String(id));
    // Điện thoại từ mục lục vào bài đầu tiên: PUSH để nút Back quay về mục lục; còn lại REPLACE giữ state cũ
    if (isMobile && validUrlId === null) {
      setSearchParams(next, { replace: false, state: { fromToc: true } });
    } else {
      setSearchParams(next, { replace: true, state: location.state });
    }
  };

  const handleClose = () => {
    const fromToc = !!(location.state as { fromToc?: boolean } | null)?.fromToc;
    if (fromToc) {
      navigate(-1);
    } else {
      const next = new URLSearchParams(searchParams);
      next.delete('lesson');
      setSearchParams(next, { replace: true, state: location.state });
    }
  };

  const description = cls.course_description || cls.description;
  const metaText = chapters.length > 0
    ? `${chapters.length} chương · ${lessons.length} bài học`
    : `${lessons.length} bài học`;

  return (
    <div className="fade-in ol-page" data-course-kind="online">
      <div className="ol-course-head">
        <BackButton fallback="/student" style={{ fontSize: '0.9rem' }} />
        <div className="ol-course-line">
          <h1 className="ol-course-title">{cls.title}</h1>
          <span className="ol-course-meta">{metaText}</span>
        </div>
        {description && (
          <details className="ol-course-desc">
            <summary>Giới thiệu khóa học</summary>
            <p>{description}</p>
          </details>
        )}
      </div>

      <OnlineReader
        title={cls.title}
        chapters={chapters}
        lessons={lessons}
        currentId={currentId}
        onSelect={handleSelect}
        onClose={isMobile ? handleClose : undefined}
      />
    </div>
  );
}
