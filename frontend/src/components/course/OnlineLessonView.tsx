import { useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Eye, FileText, Paperclip } from 'lucide-react';
import Modal from '../Modal';
import VideoPlayer from '../VideoPlayer';
import FileViewer from '../FileViewer';
import { toast } from '../Toast';
import { fileUrl } from '../../lib/api';
import { isViewableFile, parseAttachments, type LessonAttachment } from '../../lib/attachments';
import { IS_NATIVE } from '../../lib/native';
import { saveBlob } from '../../lib/download';
import useIsMobile from '../../lib/useIsMobile';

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

interface Props {
  lessons: OnlineLesson[];
  currentId: number | null;
  onSelect: (lessonId: number) => void;
  onClose: () => void;
}

export default function OnlineLessonView({ lessons, currentId, onSelect, onClose }: Props) {
  const isMobile = useIsMobile();
  const [viewFiles, setViewFiles] = useState<string[] | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  const idx = currentId != null ? lessons.findIndex((l) => l.id === currentId) : -1;
  const lesson = idx >= 0 ? lessons[idx] : null;
  const prevLesson = idx > 0 ? lessons[idx - 1] : null;
  const nextLesson = idx >= 0 && idx < lessons.length - 1 ? lessons[idx + 1] : null;

  const attachments = lesson ? parseAttachments(lesson.attachments) : [];
  const hasContent = !!(lesson?.video_url || lesson?.description || attachments.length > 0);
  const videoType = (lesson?.video_type === 'local' || lesson?.video_type === 'url' ? lesson.video_type : 'youtube') as 'youtube' | 'local' | 'url';

  const handleNativeDownload = async (a: LessonAttachment) => {
    if (downloading) return;
    setDownloading(a.file);
    try {
      const res = await fetch(fileUrl(`/uploads/lessons/${a.file}`), { credentials: 'include' });
      if (!res.ok) throw new Error('fetch failed');
      const blob = await res.blob();
      await saveBlob(blob, a.name);
    } catch {
      toast.error(`Không tải được file "${a.name}"`);
    } finally {
      setDownloading(null);
    }
  };

  const btnMobileStyle: React.CSSProperties | undefined = isMobile ? { minHeight: 40 } : undefined;

  return (
    <>
      <Modal
        open={!!lesson}
        onClose={onClose}
        title={lesson?.title || ''}
        size="xl"
        footer={lessons.length > 1 ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: '100%', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-ghost"
              style={btnMobileStyle}
              disabled={!prevLesson}
              onClick={() => prevLesson && onSelect(prevLesson.id)}
            >
              <ChevronLeft size={16} /> Bài trước
            </button>
            <span style={{ fontSize: '0.84rem', color: '#6E6E73', fontWeight: 500 }}>
              Bài {idx + 1}/{lessons.length}
            </span>
            <button
              type="button"
              className="btn btn-primary"
              style={btnMobileStyle}
              disabled={!nextLesson}
              onClick={() => nextLesson && onSelect(nextLesson.id)}
            >
              Bài sau <ChevronRight size={16} />
            </button>
          </div>
        ) : undefined}
      >
        {lesson && (
          <div>
            {lesson.video_url && (
              <VideoPlayer url={lesson.video_url} type={videoType} />
            )}

            {lesson.description && (
              <p style={{
                color: '#515154',
                marginTop: lesson.video_url ? 14 : 0,
                marginBottom: 0,
                lineHeight: 1.65,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}>
                {lesson.description}
              </p>
            )}

            {attachments.length > 0 && (
              <div style={{ marginTop: lesson.video_url || lesson.description ? 16 : 0 }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6, color: '#1D1D1F' }}>
                  <Paperclip size={14} color="#1F5C68" /> Tài liệu đính kèm ({attachments.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {attachments.map((a) => {
                    const url = fileUrl(`/uploads/lessons/${a.file}`);
                    const viewable = isViewableFile(a.file);
                    return (
                      <div
                        key={a.file}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          flexWrap: isMobile ? 'wrap' : 'nowrap',
                          fontSize: '0.86rem',
                          background: '#FAFAFC',
                          border: '1px solid #E8E8ED',
                          borderRadius: 10,
                          padding: '0.55rem 0.75rem',
                        }}
                      >
                        <FileText size={16} color="#1F5C68" style={{ flexShrink: 0 }} />
                        <span style={{ flex: 1, minWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500, color: '#1D1D1F' }} title={a.name}>
                          {a.name}
                        </span>
                        <div style={{ display: 'flex', gap: 6, flexShrink: 0, marginLeft: 'auto' }}>
                          {viewable && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              style={btnMobileStyle}
                              onClick={() => setViewFiles([url])}
                            >
                              <Eye size={14} /> Xem
                            </button>
                          )}
                          {IS_NATIVE ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={btnMobileStyle}
                              disabled={downloading === a.file}
                              onClick={() => handleNativeDownload(a)}
                            >
                              <Download size={14} /> {downloading === a.file ? 'Đang tải...' : 'Tải'}
                            </button>
                          ) : (
                            <a
                              className="btn btn-ghost btn-sm"
                              style={btnMobileStyle}
                              href={url}
                              download={a.name}
                            >
                              <Download size={14} /> Tải
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {!hasContent && (
              <div style={{ padding: '1.5rem 1rem', textAlign: 'center', color: '#86868B', fontSize: '0.9rem' }}>
                Bài học này chưa có video hoặc tài liệu đính kèm.
              </div>
            )}
          </div>
        )}
      </Modal>

      {viewFiles && <FileViewer files={viewFiles} onClose={() => setViewFiles(null)} />}
    </>
  );
}
