import { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Paperclip, Play } from 'lucide-react';
import { BackButton } from '../../lib/backNav';
import { fileUrl } from '../../lib/api';
import { buildOnlineSections, type ChapterGroup } from '../../lib/classContent';
import { parseAttachments } from '../../lib/attachments';
import useIsMobile from '../../lib/useIsMobile';
import { EmptyState } from '../ui';
import OnlineLessonView, { type OnlineCourseClass, type OnlineLesson } from './OnlineLessonView';

interface Props {
  cls: OnlineCourseClass;
  focusLessonId?: number;
}

export default function OnlineCourseView({ cls, focusLessonId }: Props) {
  const isMobile = useIsMobile();
  const chapters = useMemo(() => cls.chapters || [], [cls.chapters]);
  const lessons = useMemo(() => cls.lessons || [], [cls.lessons]);

  const { sections, orphan } = useMemo(() => buildOnlineSections(chapters, lessons), [chapters, lessons]);

  const orderedLessons = useMemo<OnlineLesson[]>(
    () => [
      ...sections.flatMap((s) => s.groups.flatMap((g) => g.lessons as OnlineLesson[])),
      ...(orphan ? (orphan.lessons as OnlineLesson[]) : []),
    ],
    [sections, orphan]
  );

  const focusGroupKey = useMemo(() => {
    if (!focusLessonId) return null;
    const target = lessons.find((l) => l.id === focusLessonId);
    if (!target) return null;
    const inChapter = target.chapter_id && chapters.some((c) => c.id === target.chapter_id);
    return inChapter ? String(target.chapter_id) : 'orphan';
  }, [focusLessonId, lessons, chapters]);

  const [chapterOverrides, setChapterOverrides] = useState<Record<string, boolean>>({});
  const [viewingLessonId, setViewingLessonId] = useState<number | null>(() =>
    focusLessonId && lessons.some((l) => l.id === focusLessonId) ? focusLessonId : null
  );
  const [focusId, setFocusId] = useState<string | null>(() =>
    focusLessonId && lessons.some((l) => l.id === focusLessonId) ? `online-lesson-${focusLessonId}` : null
  );

  // Mở từ liên kết ?lesson=ID khi tham số thay đổi
  useEffect(() => {
    if (!focusLessonId) return;
    const target = lessons.find((l) => l.id === focusLessonId);
    if (!target) return;
    const domId = `online-lesson-${target.id}`;
    const tOpen = setTimeout(() => {
      setViewingLessonId(target.id);
      setFocusId(domId);
    }, 0);
    const tScroll = setTimeout(() => document.getElementById(domId)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 250);
    const tClear = setTimeout(() => setFocusId(null), 3500);
    return () => {
      clearTimeout(tOpen);
      clearTimeout(tScroll);
      clearTimeout(tClear);
    };
  }, [focusLessonId, lessons]);

  const isGroupOpen = (key: string) => {
    if (key in chapterOverrides) return chapterOverrides[key];
    return chapters.length <= 1 || key === focusGroupKey;
  };

  const toggleChapter = (key: string) => {
    setChapterOverrides((prev) => ({
      ...prev,
      [key]: !(key in prev ? prev[key] : chapters.length <= 1 || key === focusGroupKey),
    }));
  };

  const firstChapterKey = sections[0]?.groups[0]?.key;
  const firstLessonId = orderedLessons[0]?.id;
  const description = cls.course_description || cls.description;

  const renderLessonRow = (l: OnlineLesson, index: number) => {
    const atts = parseAttachments(l.attachments);
    const domId = `online-lesson-${l.id}`;
    const focused = focusId === domId;

    return (
      <button
        key={l.id}
        id={domId}
        type="button"
        data-tour={l.id === firstLessonId ? 'os-lesson' : undefined}
        onClick={() => setViewingLessonId(l.id)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: isMobile ? '0.85rem 0.9rem' : '0.9rem 1.1rem',
          minHeight: isMobile ? 54 : 50,
          background: '#FAFAFC',
          border: focused ? '2px solid #1F5C68' : '1px solid #ECECF0',
          borderRadius: 12,
          cursor: 'pointer',
          textAlign: 'left',
          fontFamily: 'inherit',
          color: '#1D1D1F',
          transition: 'background 0.15s, border-color 0.2s',
        }}
      >
        <span style={{
          width: 32,
          height: 32,
          borderRadius: 8,
          background: '#E6F0F2',
          color: '#1F5C68',
          fontWeight: 700,
          fontSize: '0.86rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}>
          {index + 1}
        </span>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: '0.94rem', lineHeight: 1.35, wordBreak: 'break-word' }}>
            {l.title}
          </div>
          {(l.video_url || atts.length > 0) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 5 }}>
              {l.video_url && (
                <span className="badge badge-blue">
                  <Play size={10} style={{ marginRight: 3 }} /> Video
                </span>
              )}
              {atts.length > 0 && (
                <span className="badge badge-orange">
                  <Paperclip size={10} style={{ marginRight: 3 }} /> {atts.length} file
                </span>
              )}
            </div>
          )}
        </div>

        <ChevronRight size={18} color="#AEAEB2" style={{ flexShrink: 0 }} />
      </button>
    );
  };

  const renderChapterGroup = (group: ChapterGroup, idx: number) => {
    const open = isGroupOpen(group.key);
    const groupLessons = group.lessons as OnlineLesson[];
    const count = groupLessons.length;
    return (
      <div key={group.key} className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <button
          type="button"
          aria-expanded={open}
          data-tour={group.key === firstChapterKey ? 'os-group' : undefined}
          data-open={open}
          onClick={() => toggleChapter(group.key)}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: isMobile ? 10 : 12,
            padding: isMobile ? '0.9rem 0.95rem' : '1rem 1.25rem',
            minHeight: isMobile ? 56 : 52,
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
            textAlign: 'left',
            fontFamily: 'inherit',
            color: '#1D1D1F',
          }}
        >
          {open ? <ChevronDown size={18} color="#6E6E73" style={{ flexShrink: 0 }} /> : <ChevronRight size={18} color="#6E6E73" style={{ flexShrink: 0 }} />}
          <span style={{
            width: 34,
            height: 34,
            borderRadius: 9,
            background: '#E6F0F2',
            color: '#1F5C68',
            fontWeight: 700,
            fontSize: '0.88rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}>
            {idx + 1}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: '0.96rem', lineHeight: 1.35, wordBreak: 'break-word' }}>
              {group.chapter.title}
            </div>
            <div style={{ fontSize: '0.8rem', color: '#6E6E73', marginTop: 2 }}>
              {count} bài học
            </div>
          </div>
        </button>

        {open && (
          <div style={{
            padding: isMobile ? '0.75rem 0.85rem 0.95rem' : '0.85rem 1.25rem 1.25rem',
            borderTop: '1px solid #EDEDF0',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}>
            {count === 0 ? (
              <div style={{ fontSize: '0.84rem', color: '#86868B', padding: '0.25rem 0' }}>
                Chưa có bài học trong chương này
              </div>
            ) : (
              groupLessons.map((l, i) => renderLessonRow(l, i))
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fade-in" data-course-kind="online">
      <BackButton fallback="/student" style={{ marginBottom: 12, fontSize: '0.9rem' }} />

      {/* Đầu trang: ảnh khóa, tên, mô tả, số chương và số bài học */}
      <div className="card" style={{ padding: 0, overflow: 'hidden', marginBottom: '1.5rem' }}>
        {cls.course_thumbnail ? (
          <img
            src={fileUrl(`/uploads/courses/${cls.course_thumbnail}`)}
            alt={cls.title}
            style={{ width: '100%', height: isMobile ? 160 : 210, objectFit: 'cover', display: 'block' }}
          />
        ) : (
          <div style={{
            height: isMobile ? 120 : 150,
            background: 'linear-gradient(135deg, #1F5C68 0%, #2F6F82 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
            <BookOpen size={40} color="rgba(255,255,255,0.85)" />
          </div>
        )}

        <div style={{ padding: isMobile ? '1rem 1.1rem' : '1.25rem 1.5rem' }}>
          <h1 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 800, color: '#1D1D1F' }}>{cls.title}</h1>
          {description && (
            <p style={{ margin: '8px 0 0', color: '#6E6E73', fontSize: '0.92rem', lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
              {description}
            </p>
          )}
          <div style={{ marginTop: 10, fontSize: '0.84rem', color: '#1F5C68', fontWeight: 600 }}>
            {chapters.length > 0 ? `${chapters.length} chương · ${lessons.length} bài học` : `${lessons.length} bài học`}
          </div>
        </div>
      </div>

      {/* Nội dung chương và bài học */}
      {sections.length === 0 && !orphan ? (
        <EmptyState
          icon={<BookOpen size={34} />}
          title="Chưa có bài học nào"
          text="Nội dung khóa học đang được cập nhật."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {sections.map((sec) => (
            <div key={sec.key}>
              {sec.label && (
                <div style={{ fontWeight: 800, fontSize: '0.92rem', color: '#1D1D1F', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 7 }}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: sec.color, display: 'inline-block' }} />
                  {sec.label}
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {sec.groups.map((g, i) => renderChapterGroup(g, i))}
              </div>
            </div>
          ))}

          {orphan && (
            <div className="card" style={{ padding: isMobile ? '0.85rem' : '1.15rem', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {chapters.length > 0 && (
                <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#6E6E73', marginBottom: 2 }}>
                  Bài học khác ({orphan.lessons.length})
                </div>
              )}
              {(orphan.lessons as OnlineLesson[]).map((l, i) => renderLessonRow(l, i))}
            </div>
          )}
        </div>
      )}

      <OnlineLessonView
        lessons={orderedLessons}
        currentId={viewingLessonId}
        onSelect={setViewingLessonId}
        onClose={() => setViewingLessonId(null)}
      />
    </div>
  );
}
