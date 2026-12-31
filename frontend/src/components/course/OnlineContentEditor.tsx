import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Download,
  Edit,
  Eye,
  FileText,
  Film,
  Layers,
  Link2,
  Paperclip,
  Play,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import api, { fileUrl } from '../../lib/api';
import {
  buildOnlineSections,
  chapterSubject,
  existingSectionTitles,
  sectionKey,
  type ChapterGroup,
  type ChapterSubject,
} from '../../lib/classContent';
import { isOfficePreviewFile, isViewableFile, parseAttachments, type LessonAttachment } from '../../lib/attachments';
import type { OnlineChapter, OnlineCourseClass, OnlineLesson } from '../../lib/onlineCourse';
import useIsMobile from '../../lib/useIsMobile';
import Modal from '../Modal';
import VideoPlayer from '../VideoPlayer';
import FileViewer from '../FileViewer';
import { EmptyState } from '../ui';
import { toast } from '../Toast';
import OnlineReader from './OnlineReader';

interface Props {
  cls: OnlineCourseClass;
  onChanged: () => void | Promise<void>;
  focusLessonId?: number;
}

const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50MB
const MAX_VIDEO_BYTES = 500 * 1024 * 1024; // 500MB
const ALLOWED_FILE_EXT = /\.(pdf|docx?|pptx?|xlsx?|jpe?g|png|webp)$/i;
const ALLOWED_VIDEO_EXT = /\.(mp4|mov|webm|m4v|mkv|avi|ogg|ogv)$/i;

function errMsg(err: unknown, fallback: string): string {
  const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
  return typeof msg === 'string' && msg ? msg : fallback;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function detectVideoType(url: string): 'youtube' | 'url' {
  return /(?:youtu\.be|youtube\.com)/i.test(url.trim()) ? 'youtube' : 'url';
}

function isAllowedDocFile(file: File): boolean {
  return ALLOWED_FILE_EXT.test(file.name);
}

function isAllowedVideoFile(file: File): boolean {
  if (file.type && file.type.startsWith('video/')) return true;
  return ALLOWED_VIDEO_EXT.test(file.name);
}

function mapSectionToPayload(rawSection: string): { subject: ChapterSubject; section_title: string } {
  const trimmed = rawSection.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'đại số') return { subject: 'algebra', section_title: '' };
  if (lower === 'hình học') return { subject: 'geometry', section_title: '' };
  if (trimmed) return { subject: 'other', section_title: trimmed };
  return { subject: 'other', section_title: '' };
}

function mapChapterToSectionInput(ch: OnlineChapter): string {
  const subj = chapterSubject(ch);
  if (subj === 'algebra') return 'Đại số';
  if (subj === 'geometry') return 'Hình học';
  return String(ch?.section_title ?? '').trim();
}

export default function OnlineContentEditor({ cls, onChanged, focusLessonId }: Props) {
  const isMobile = useIsMobile();
  const chapters = useMemo(() => cls.chapters || [], [cls.chapters]);
  const lessons = useMemo(() => cls.lessons || [], [cls.lessons]);

  const { sections, orphan } = useMemo(() => buildOnlineSections(chapters, lessons), [chapters, lessons]);

  const sectionSuggestions = useMemo(() => {
    const base = ['Đại số', 'Hình học', ...existingSectionTitles(chapters)];
    const seen = new Set<string>();
    return base.filter((t) => {
      const k = sectionKey(t);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [chapters]);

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
  const [viewFiles, setViewFiles] = useState<string[] | null>(null);
  const [focusId, setFocusId] = useState<string | null>(() =>
    focusLessonId && lessons.some((l) => l.id === focusLessonId) ? `online-lesson-${focusLessonId}` : null
  );

  // Hộp chương
  const [chapterModal, setChapterModal] = useState(false);
  const [editingChapter, setEditingChapter] = useState<OnlineChapter | null>(null);
  const [chapterForm, setChapterForm] = useState({ title: '', chapter_order: '1', section_input: '' });
  const [savingChapter, setSavingChapter] = useState(false);

  // Hộp bài học
  const [lessonModal, setLessonModal] = useState(false);
  const [editingLesson, setEditingLesson] = useState<OnlineLesson | null>(null);
  const [savedLessonId, setSavedLessonId] = useState<number | null>(null);
  const [lessonForm, setLessonForm] = useState({
    title: '',
    chapter_id: '',
    lesson_order: '1',
    description: '',
  });
  const [existingAttachments, setExistingAttachments] = useState<LessonAttachment[]>([]);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);

  // Video trong hộp bài học
  const [videoMode, setVideoMode] = useState<'link' | 'upload'>('link');
  const [videoLink, setVideoLink] = useState('');
  const [pendingVideo, setPendingVideo] = useState<File | null>(null);
  const [existingVideo, setExistingVideo] = useState<{ url: string; type: 'youtube' | 'local' | 'url' } | null>(null);
  const [videoRemoved, setVideoRemoved] = useState(false);

  // Tiến độ & lỗi tải file
  const [savingLesson, setSavingLesson] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ index: number; total: number; name: string; percent: number } | null>(null);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  // Mở từ ?lesson=ID: chỉ một lần, không mở lại mỗi khi danh sách bài được tải lại sau khi sửa
  const openedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!focusLessonId || openedFor.current === focusLessonId) return;
    const target = lessons.find((l) => l.id === focusLessonId);
    if (!target) return;
    const domId = `online-lesson-${target.id}`;
    const tOpen = setTimeout(() => {
      openedFor.current = focusLessonId;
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

  // Tính thứ tự giống ClassDetail.tsx
  const nextChapterOrder = (sectionInput: string, excludeId?: number) => {
    const { subject, section_title } = mapSectionToPayload(sectionInput);
    const scoped = chapters.filter(
      (c) =>
        chapterSubject(c) === subject &&
        c.id !== excludeId &&
        (subject !== 'other' || sectionKey(c.section_title) === sectionKey(section_title))
    );
    return (scoped.length ? Math.max(0, ...scoped.map((x) => Number(x.chapter_order) || 0)) : 0) + 1;
  };

  const chapterScoped = (chapterId: number | string | null | undefined) => {
    const norm = (v: number | string | null | undefined) => (v === undefined || v === null || v === '' ? null : Number(v));
    const cid = norm(chapterId);
    return lessons.filter((x) => norm(x.chapter_id) === cid);
  };

  const nextOrderInChapter = (chapterId: number | string | null | undefined) => chapterScoped(chapterId).length + 1;

  const positionInChapter = (chapterId: number | string | null | undefined, itemId: number) => {
    const scoped = chapterScoped(chapterId);
    const idx = scoped.findIndex((x) => x.id === itemId);
    return idx >= 0 ? idx + 1 : scoped.length + 1;
  };

  // ── CRUD Chương ──
  const openCreateChapter = () => {
    setEditingChapter(null);
    setChapterForm({
      title: '',
      chapter_order: String(nextChapterOrder('')),
      section_input: '',
    });
    setChapterModal(true);
  };

  const openEditChapter = (ch: OnlineChapter) => {
    setEditingChapter(ch);
    setChapterForm({
      title: ch.title || '',
      chapter_order: String(ch.chapter_order ?? 1),
      section_input: mapChapterToSectionInput(ch),
    });
    setChapterModal(true);
  };

  const saveChapter = async () => {
    if (!chapterForm.title.trim()) {
      toast.error('Cần nhập tên chương');
      return;
    }
    setSavingChapter(true);
    try {
      const { subject, section_title } = mapSectionToPayload(chapterForm.section_input);
      const payload = {
        title: chapterForm.title.trim(),
        chapter_order: Number(chapterForm.chapter_order) || 0,
        subject,
        section_title,
      };
      if (editingChapter) {
        await api.put(`/teacher/chapters/${editingChapter.id}`, payload);
        toast.success('Đã cập nhật chương');
      } else {
        await api.post(`/teacher/classes/${cls.id}/chapters`, payload);
        toast.success('Đã thêm chương');
      }
      setChapterModal(false);
      await onChanged();
    } catch (err: unknown) {
      toast.error(errMsg(err, 'Không thể lưu chương'));
    } finally {
      setSavingChapter(false);
    }
  };

  const deleteChapter = async (ch: OnlineChapter) => {
    if (!confirm(`Xóa chương "${ch.title}"? Bài học trong chương không bị xóa mà sẽ chuyển về mục "Chưa xếp chương".`)) return;
    try {
      await api.delete(`/teacher/chapters/${ch.id}`);
      toast.success('Đã xóa chương');
      await onChanged();
    } catch (err: unknown) {
      toast.error(errMsg(err, 'Không thể xóa chương'));
    }
  };

  // ── CRUD Bài học ──
  const openCreateLesson = (chapterId?: number) => {
    setEditingLesson(null);
    setSavedLessonId(null);
    setLessonForm({
      title: '',
      chapter_id: chapterId ? String(chapterId) : '',
      lesson_order: String(nextOrderInChapter(chapterId ?? null)),
      description: '',
    });
    setExistingAttachments([]);
    setPendingFiles([]);
    setVideoMode('link');
    setVideoLink('');
    setPendingVideo(null);
    setExistingVideo(null);
    setVideoRemoved(false);
    setUploadProgress(null);
    setUploadErrors([]);
    setLessonModal(true);
  };

  const openEditLesson = (l: OnlineLesson) => {
    setEditingLesson(l);
    setSavedLessonId(l.id);
    setLessonForm({
      title: l.title || '',
      chapter_id: l.chapter_id ? String(l.chapter_id) : '',
      lesson_order: String(positionInChapter(l.chapter_id, l.id)),
      description: l.description || '',
    });
    setExistingAttachments(parseAttachments(l.attachments));
    setPendingFiles([]);
    if (l.video_url) {
      const vt = (l.video_type === 'local' || l.video_type === 'url' ? l.video_type : 'youtube') as 'youtube' | 'local' | 'url';
      setExistingVideo({ url: l.video_url, type: vt });
      if (vt === 'local') {
        setVideoMode('upload');
        setVideoLink('');
      } else {
        setVideoMode('link');
        setVideoLink(l.video_url);
      }
    } else {
      setExistingVideo(null);
      setVideoMode('link');
      setVideoLink('');
    }
    setPendingVideo(null);
    setVideoRemoved(false);
    setUploadProgress(null);
    setUploadErrors([]);
    setLessonModal(true);
  };

  const closeLessonModal = () => {
    if (savingLesson) return;
    setLessonModal(false);
  };

  const handleAddFiles = (incoming: FileList | File[]) => {
    const arr = Array.from(incoming);
    const rejectedSize: string[] = [];
    const rejectedType: string[] = [];
    const valid: File[] = [];

    arr.forEach((f) => {
      if (!isAllowedDocFile(f)) {
        rejectedType.push(f.name);
      } else if (f.size > MAX_FILE_BYTES) {
        rejectedSize.push(f.name);
      } else {
        valid.push(f);
      }
    });

    if (rejectedType.length > 0) {
      toast.error(`Sai định dạng file: ${rejectedType.join(', ')}. Chỉ hỗ trợ PDF, Word, PowerPoint, Excel, ảnh.`);
    }
    if (rejectedSize.length > 0) {
      toast.error(`File vượt quá 50MB: ${rejectedSize.join(', ')}.`);
    }
    if (valid.length > 0) {
      setPendingFiles((prev) => {
        const next = [...prev];
        valid.forEach((f) => {
          if (!next.some((x) => x.name === f.name && x.size === f.size)) next.push(f);
        });
        return next;
      });
    }
  };

  const handlePickVideo = (file: File) => {
    if (!isAllowedVideoFile(file)) {
      toast.error(`File "${file.name}" không phải định dạng video hợp lệ.`);
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      toast.error(`Video "${file.name}" vượt quá giới hạn 500MB.`);
      return;
    }
    setPendingVideo(file);
    setVideoRemoved(false);
  };

  const handleDeleteExistingAttachment = async (a: LessonAttachment) => {
    if (!savedLessonId || savingLesson) return;
    if (!confirm(`Xóa file "${a.name}" khỏi bài học?`)) return;
    try {
      const { data } = await api.delete(`/teacher/lessons/${savedLessonId}/attachments/${a.file}`);
      setExistingAttachments(Array.isArray(data.attachments) ? data.attachments : existingAttachments.filter((x) => x.file !== a.file));
      toast.success('Đã xóa file');
      await onChanged();
    } catch (err: unknown) {
      toast.error(errMsg(err, 'Không thể xóa file'));
    }
  };

  const saveLesson = async () => {
    if (!lessonForm.title.trim()) {
      toast.error('Cần nhập tên bài học');
      return;
    }

    setSavingLesson(true);
    setUploadErrors([]);
    setUploadProgress(null);

    try {
      let metaVideoUrl = '';
      let metaVideoType: 'youtube' | 'local' | 'url' = 'youtube';

      if (videoMode === 'link') {
        const trimmed = videoLink.trim();
        if (trimmed) {
          metaVideoUrl = trimmed;
          metaVideoType = detectVideoType(trimmed);
        } else if (videoRemoved) {
          metaVideoUrl = '';
          metaVideoType = 'youtube';
        } else if (existingVideo && existingVideo.type === 'local' && !pendingVideo) {
          metaVideoUrl = existingVideo.url;
          metaVideoType = 'local';
        }
      } else {
        if (videoRemoved && !pendingVideo) {
          metaVideoUrl = '';
          metaVideoType = 'youtube';
        } else if (existingVideo && !videoRemoved) {
          metaVideoUrl = existingVideo.url;
          metaVideoType = existingVideo.type;
        }
      }

      const payload = {
        title: lessonForm.title.trim(),
        description: lessonForm.description,
        video_url: metaVideoUrl,
        video_type: metaVideoType,
        lesson_order: Number(lessonForm.lesson_order) || 0,
        chapter_id: lessonForm.chapter_id ? Number(lessonForm.chapter_id) : null,
      };

      // Bước 1: tạo hoặc cập nhật bài học trước
      let lessonId = savedLessonId;
      if (lessonId == null) {
        const { data } = await api.post(`/teacher/classes/${cls.id}/lessons`, payload);
        lessonId = data.id;
        setSavedLessonId(lessonId);
      } else {
        await api.put(`/teacher/lessons/${lessonId}`, payload);
      }

      // Bước 2: tải tuần tự từng file đính kèm, sau đó tải video
      const filesToUpload = [...pendingFiles];
      const videoToUpload = videoMode === 'upload' ? pendingVideo : null;
      const totalUploads = filesToUpload.length + (videoToUpload ? 1 : 0);

      let currentIdx = 0;
      const failedFiles: File[] = [];
      const failedNames: string[] = [];
      let videoFailed = false;

      for (const file of filesToUpload) {
        currentIdx += 1;
        const stepIdx = currentIdx;
        setUploadProgress({ index: stepIdx, total: totalUploads, name: file.name, percent: 0 });

        const body = new FormData();
        body.append('files', file);
        body.append('kind', 'doc');

        try {
          const { data } = await api.post(`/teacher/lessons/${lessonId}/attachments`, body, {
            onUploadProgress: (e) => {
              const pct = e.total ? Math.min(100, Math.round((e.loaded * 100) / e.total)) : 0;
              setUploadProgress({ index: stepIdx, total: totalUploads, name: file.name, percent: pct });
            },
          });
          if (Array.isArray(data?.attachments)) {
            setExistingAttachments(data.attachments);
          }
          setPendingFiles((prev) => prev.filter((x) => !(x.name === file.name && x.size === file.size)));
        } catch {
          failedFiles.push(file);
          failedNames.push(file.name);
        }
      }

      if (videoToUpload) {
        currentIdx += 1;
        const stepIdx = currentIdx;
        setUploadProgress({ index: stepIdx, total: totalUploads, name: videoToUpload.name, percent: 0 });

        const body = new FormData();
        body.append('video', videoToUpload);

        try {
          const { data } = await api.post(`/teacher/lessons/${lessonId}/video`, body, {
            timeout: 0,
            onUploadProgress: (e) => {
              const pct = e.total ? Math.min(100, Math.round((e.loaded * 100) / e.total)) : 0;
              setUploadProgress({ index: stepIdx, total: totalUploads, name: videoToUpload.name, percent: pct });
            },
          });
          setPendingVideo(null);
          if (data?.video_url) {
            setExistingVideo({ url: data.video_url, type: 'local' });
            setVideoRemoved(false);
          }
        } catch {
          videoFailed = true;
          failedNames.push(videoToUpload.name);
        }
      }

      setUploadProgress(null);
      await onChanged();

      if (failedNames.length > 0) {
        setPendingFiles(failedFiles);
        if (!videoFailed) setPendingVideo(null);
        setUploadErrors(failedNames);
        toast.error(`Có ${failedNames.length} file tải lỗi. Bấm Lưu để thử tải lại.`);
      } else {
        toast.success(editingLesson ? 'Đã cập nhật bài học' : 'Đã thêm bài học');
        setLessonModal(false);
        // mở sẵn chương vừa thêm / sửa để thấy bài ngay
        setChapterOverrides((prev) => ({ ...prev, [lessonForm.chapter_id || 'orphan']: true }));
      }
    } catch (err: unknown) {
      toast.error(errMsg(err, 'Không thể lưu bài học'));
    } finally {
      setSavingLesson(false);
      setUploadProgress(null);
    }
  };

  const deleteLesson = async (l: OnlineLesson) => {
    if (!confirm(`Xóa bài học "${l.title}"?`)) return;
    try {
      await api.delete(`/teacher/lessons/${l.id}`);
      toast.success('Đã xóa bài học');
      await onChanged();
    } catch (err: unknown) {
      toast.error(errMsg(err, 'Không thể xóa bài học'));
    }
  };

  const chapterSelectOptions = sections.flatMap((sec) =>
    sec.groups.map((g) => (
      <option key={g.chapter.id} value={g.chapter.id}>
        {sec.label ? `${sec.label} · ${g.chapter.title}` : g.chapter.title}
      </option>
    ))
  );

  const firstGroupKey = sections[0]?.groups[0]?.key ?? orphan?.key;
  const mobileBtnStyle: React.CSSProperties | undefined = isMobile ? { minHeight: 40, minWidth: 40 } : undefined;
  const mobileActionBtnStyle: React.CSSProperties | undefined = isMobile ? { minHeight: 40 } : undefined;

  const renderLessonRow = (l: OnlineLesson, index: number) => {
    const atts = parseAttachments(l.attachments);
    const domId = `online-lesson-${l.id}`;
    const focused = focusId === domId;
    return (
      <div
        key={l.id}
        id={domId}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          flexWrap: isMobile ? 'wrap' : 'nowrap',
          padding: isMobile ? '0.8rem 0.85rem' : '0.85rem 1rem',
          background: '#FAFAFC',
          border: focused ? '2px solid #1F5C68' : '1px solid #ECECF0',
          borderRadius: 12,
          transition: 'border-color 0.2s',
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

        <div style={{ flex: 1, minWidth: 160 }}>
          <div style={{ fontWeight: 600, fontSize: '0.94rem', color: '#1D1D1F', wordBreak: 'break-word' }}>{l.title}</div>
          {(l.video_url || atts.length > 0) && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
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

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, marginLeft: 'auto' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={mobileActionBtnStyle}
            onClick={() => setViewingLessonId(l.id)}
          >
            <Eye size={14} /> Xem
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-icon"
            style={mobileBtnStyle}
            onClick={() => openEditLesson(l)}
            title="Sửa bài học"
            aria-label={`Sửa bài học ${l.title}`}
          >
            <Edit size={15} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-icon"
            style={{ color: '#B04A2A', ...mobileBtnStyle }}
            onClick={() => deleteLesson(l)}
            title="Xóa bài học"
            aria-label={`Xóa bài học ${l.title}`}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>
    );
  };

  const renderChapterGroup = (group: ChapterGroup, idx: number) => {
    const open = isGroupOpen(group.key);
    const groupLessons = group.lessons as OnlineLesson[];
    const count = groupLessons.length;
    const chapter = group.chapter as OnlineChapter | null;
    const isOrphan = !chapter;

    return (
      <div key={group.key} className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          data-tour={group.key === firstGroupKey ? 'oc-group' : undefined}
          data-open={open}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: isMobile ? '0.65rem 0.75rem' : '0.75rem 1rem',
          }}
        >
          <button
            type="button"
            aria-expanded={open}
            onClick={() => toggleChapter(group.key)}
            style={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              gap: isMobile ? 8 : 12,
              padding: '0.25rem',
              minHeight: isMobile ? 44 : 40,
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
              background: isOrphan ? '#F2F2F4' : '#E6F0F2',
              color: isOrphan ? '#86868B' : '#1F5C68',
              fontWeight: 700,
              fontSize: '0.88rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}>
              {isOrphan ? <Layers size={16} /> : idx + 1}
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: '0.96rem', color: isOrphan ? '#6E6E73' : '#1D1D1F', wordBreak: 'break-word' }}>
                {isOrphan ? 'Chưa xếp chương' : chapter.title}
              </div>
              <div style={{ fontSize: '0.8rem', color: '#6E6E73', marginTop: 2 }}>
                {count} bài học
              </div>
            </div>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-icon"
              style={{ color: '#1F5C68', border: '1px dashed #A7CAD5', ...mobileBtnStyle }}
              onClick={() => openCreateLesson(chapter?.id)}
              title={isOrphan ? 'Thêm bài học chưa xếp chương' : `Thêm bài học vào "${chapter.title}"`}
              aria-label={isOrphan ? 'Thêm bài học chưa xếp chương' : `Thêm bài học vào chương ${chapter.title}`}
            >
              <Plus size={15} />
            </button>
            {!isOrphan && (
              <>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  style={mobileBtnStyle}
                  onClick={() => openEditChapter(chapter)}
                  title="Sửa chương"
                  aria-label={`Sửa chương ${chapter.title}`}
                >
                  <Edit size={15} />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  style={{ color: '#B04A2A', ...mobileBtnStyle }}
                  onClick={() => deleteChapter(chapter)}
                  title="Xóa chương"
                  aria-label={`Xóa chương ${chapter.title}`}
                >
                  <Trash2 size={15} />
                </button>
              </>
            )}
          </div>
        </div>

        {open && (
          <div style={{
            padding: isMobile ? '0.75rem 0.75rem 0.9rem' : '0.85rem 1.15rem 1.15rem',
            borderTop: '1px solid #EDEDF0',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}>
            {count === 0 ? (
              <div style={{ fontSize: '0.84rem', color: '#86868B', padding: '0.25rem 0' }}>
                Chưa có bài học nào trong chương này.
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
    <div>
      {/* Thanh nút hành động */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-secondary"
          data-tour="oc-chapter"
          style={mobileActionBtnStyle}
          onClick={openCreateChapter}
        >
          <Layers size={15} /> Thêm chương
        </button>
        <button
          type="button"
          className="btn btn-primary"
          data-tour="oc-lesson"
          style={mobileActionBtnStyle}
          onClick={() => openCreateLesson()}
        >
          <BookOpen size={15} /> Thêm bài học
        </button>
      </div>

      {/* Danh sách chương → bài học */}
      {sections.length === 0 && !orphan ? (
        <EmptyState
          icon={<BookOpen size={34} />}
          title="Chưa có bài học nào"
          text="Hãy thêm chương trước rồi thêm bài học vào từng chương để học sinh dễ theo dõi."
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
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {renderChapterGroup(orphan, 0)}
            </div>
          )}
        </div>
      )}

      {/* Hộp thêm / sửa chương */}
      <Modal
        open={chapterModal}
        onClose={() => { if (!savingChapter) setChapterModal(false); }}
        disableClose={savingChapter}
        title={editingChapter ? 'Sửa chương' : 'Thêm chương'}
        footer={
          <>
            <button type="button" className="btn btn-ghost" style={mobileActionBtnStyle} disabled={savingChapter} onClick={() => setChapterModal(false)}>
              Hủy
            </button>
            <button type="button" className="btn btn-primary" style={mobileActionBtnStyle} disabled={savingChapter} onClick={saveChapter}>
              {savingChapter ? 'Đang lưu...' : 'Lưu'}
            </button>
          </>
        }
      >
        <div className="form-group">
          <label className="label">Tên chương *</label>
          <input
            className="input"
            placeholder="Ví dụ: Chương 1: Hàm số bậc nhất"
            value={chapterForm.title}
            onChange={(e) => setChapterForm({ ...chapterForm, title: e.target.value })}
          />
        </div>

        <div className="form-group">
          <label className="label">Số thứ tự</label>
          <input
            className="input"
            type="number"
            min={0}
            value={chapterForm.chapter_order}
            onChange={(e) => setChapterForm({ ...chapterForm, chapter_order: e.target.value })}
          />
        </div>

        <div className="form-group" style={{ marginBottom: 0 }}>
          <label className="label">Phần (không bắt buộc)</label>
          <input
            className="input"
            list="online-section-titles"
            placeholder="Để trống nếu không chia phần, hoặc nhập Đại số, Hình học..."
            value={chapterForm.section_input}
            onChange={(e) => {
              const val = e.target.value;
              setChapterForm({
                ...chapterForm,
                section_input: val,
                chapter_order: editingChapter ? chapterForm.chapter_order : String(nextChapterOrder(val)),
              });
            }}
          />
          <datalist id="online-section-titles">
            {sectionSuggestions.map((t) => <option key={t} value={t} />)}
          </datalist>
          <div style={{ fontSize: '0.76rem', color: '#6E6E73', marginTop: 4 }}>
            Các chương có cùng tên phần sẽ được gom chung một nhóm.
          </div>
        </div>
      </Modal>

      {/* Hộp thêm / sửa bài học */}
      <Modal
        open={lessonModal}
        onClose={closeLessonModal}
        disableClose={savingLesson}
        title={editingLesson || savedLessonId ? 'Sửa bài học' : 'Thêm bài học'}
        size="lg"
        guide="online-lesson"
        footer={
          <>
            <button type="button" className="btn btn-ghost" style={mobileActionBtnStyle} disabled={savingLesson} onClick={closeLessonModal}>
              Hủy
            </button>
            <button type="button" className="btn btn-primary" style={mobileActionBtnStyle} disabled={savingLesson} onClick={saveLesson}>
              {savingLesson ? 'Đang lưu...' : uploadErrors.length > 0 ? 'Lưu & tải lại file lỗi' : 'Lưu'}
            </button>
          </>
        }
      >
        <div className="form-group" data-tour="ol-title">
          <label className="label">Tên bài học *</label>
          <input
            className="input"
            placeholder="Nhập tên bài học"
            disabled={savingLesson}
            value={lessonForm.title}
            onChange={(e) => setLessonForm({ ...lessonForm, title: e.target.value })}
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 2fr) minmax(0, 1fr)', gap: 12 }}>
          <div className="form-group">
            <label className="label">Chương</label>
            <select
              className="input"
              disabled={savingLesson}
              value={lessonForm.chapter_id}
              onChange={(e) => {
                const newCid = e.target.value;
                const origCid = editingLesson?.chapter_id ? String(editingLesson.chapter_id) : '';
                const order = editingLesson && newCid === origCid
                  ? positionInChapter(editingLesson.chapter_id, editingLesson.id)
                  : nextOrderInChapter(newCid || null);
                setLessonForm({ ...lessonForm, chapter_id: newCid, lesson_order: String(order) });
              }}
            >
              <option value="">Chưa xếp chương</option>
              {chapterSelectOptions}
            </select>
          </div>
          <div className="form-group">
            <label className="label">Số thứ tự</label>
            <input
              className="input"
              type="number"
              min={1}
              disabled={savingLesson}
              value={lessonForm.lesson_order}
              onChange={(e) => setLessonForm({ ...lessonForm, lesson_order: e.target.value })}
            />
          </div>
        </div>

        <div className="form-group">
          <label className="label">Mô tả</label>
          <textarea
            className="input"
            rows={3}
            disabled={savingLesson}
            placeholder="Ghi chú nội dung bài học (không bắt buộc)"
            value={lessonForm.description}
            onChange={(e) => setLessonForm({ ...lessonForm, description: e.target.value })}
          />
        </div>

        {/* FILE */}
        <div className="form-group" data-tour="ol-files">
          <label className="label">Tài liệu đính kèm (PDF, Word, PowerPoint, Excel, ảnh, mỗi file tối đa 50MB)</label>
          <div
            className={`dropzone${isDragOver ? ' drag-over' : ''}`}
            style={{ padding: '1.15rem 1rem', opacity: savingLesson ? 0.6 : 1, pointerEvents: savingLesson ? 'none' : 'auto' }}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              if (e.dataTransfer.files?.length) handleAddFiles(e.dataTransfer.files);
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <Upload size={20} color="#1F5C68" />
              <span style={{ fontSize: '0.88rem', fontWeight: 600, color: '#1D1D1F' }}>
                Chọn hoặc kéo thả nhiều file vào đây
              </span>
              <span style={{ fontSize: '0.76rem', color: '#86868B' }}>
                Có thể chọn thêm nhiều lần, không giới hạn số lượng file
              </span>
            </div>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png,.webp"
            onChange={(e) => {
              if (e.target.files?.length) handleAddFiles(e.target.files);
              e.target.value = '';
            }}
          />

          {/* Danh sách file (đã lưu trên máy chủ + mới chọn) */}
          {(existingAttachments.length > 0 || pendingFiles.length > 0) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
              {existingAttachments.map((a) => (
                <div
                  key={`srv-${a.file}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: '0.83rem',
                    background: '#FAFAFC',
                    border: '1px solid #E8E8ED',
                    borderRadius: 8,
                    padding: '0.45rem 0.65rem',
                  }}
                >
                  <FileText size={14} color="#1F5C68" style={{ flexShrink: 0 }} />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }} title={a.name}>
                    {a.name}
                  </span>
                  <span className="badge badge-gray">Đã lưu</span>
                  {isViewableFile(a.file) || isOfficePreviewFile(a.file) ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={savingLesson}
                      onClick={() => setViewFiles([
                        fileUrl(isOfficePreviewFile(a.file) ? `/uploads/lesson-preview/${a.file}` : `/uploads/lessons/${a.file}`),
                      ])}
                    >
                      <Eye size={13} /> Xem
                    </button>
                  ) : (
                    <a className="btn btn-ghost btn-sm" href={fileUrl(`/uploads/lessons/${a.file}`)} download={a.name}>
                      <Download size={13} /> Tải
                    </a>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-icon"
                    style={{ color: '#B04A2A' }}
                    disabled={savingLesson}
                    title="Xóa file"
                    aria-label={`Xóa file ${a.name}`}
                    onClick={() => handleDeleteExistingAttachment(a)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}

              {pendingFiles.map((f, i) => {
                const failed = uploadErrors.includes(f.name);
                return (
                  <div
                    key={`new-${f.name}-${f.size}-${i}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: '0.83rem',
                      background: failed ? '#FBEAE4' : '#EDF5EF',
                      border: failed ? '1px solid #E8B8A8' : '1px solid #CFE6D5',
                      borderRadius: 8,
                      padding: '0.45rem 0.65rem',
                    }}
                  >
                    <FileText size={14} color={failed ? '#B04A2A' : '#3A7D5C'} style={{ flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600, color: failed ? '#B04A2A' : '#2B5E45' }} title={f.name}>
                        {f.name}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: failed ? '#B04A2A' : '#6E6E73' }}>
                        {formatBytes(f.size)}{failed ? ' · Tải lỗi, bấm Lưu để thử lại' : ' · Chờ tải lên'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm btn-icon"
                      style={{ color: '#B04A2A' }}
                      disabled={savingLesson}
                      title="Bỏ file này"
                      aria-label={`Bỏ file ${f.name}`}
                      onClick={() => {
                        setPendingFiles((prev) => prev.filter((_, k) => k !== i));
                        setUploadErrors((prev) => prev.filter((name) => name !== f.name));
                      }}
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* VIDEO */}
        <div className="form-group" data-tour="ol-video" style={{ marginBottom: uploadProgress || uploadErrors.length > 0 ? '1rem' : 0 }}>
          <label className="label">Video bài học (tùy chọn)</label>

          {/* Video hiện đang có trên máy chủ */}
          {existingVideo && !videoRemoved && (
            <div style={{
              marginBottom: 10,
              padding: '0.7rem 0.85rem',
              background: '#F2F7F8',
              border: '1px solid #D5E5E8',
              borderRadius: 10,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                <Film size={16} color="#1F5C68" style={{ flexShrink: 0 }} />
                <span style={{ fontSize: '0.84rem', color: '#1D1D1F', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {existingVideo.type === 'local' ? 'Đang có video đã tải lên' : existingVideo.url}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ color: '#B04A2A', ...mobileActionBtnStyle }}
                disabled={savingLesson}
                onClick={() => {
                  setVideoRemoved(true);
                  setVideoLink('');
                  setPendingVideo(null);
                }}
              >
                <Trash2 size={13} /> Gỡ video
              </button>
            </div>
          )}

          {existingVideo && videoRemoved && !pendingVideo && !videoLink.trim() && (
            <div style={{ marginBottom: 10, fontSize: '0.8rem', color: '#B8673E' }}>
              Video hiện tại sẽ được gỡ khi bấm Lưu.
            </div>
          )}

          {/* 2 lựa chọn: Dán link / Tải video lên */}
          <div style={{ display: 'flex', gap: 4, background: '#F2F2F4', padding: 4, borderRadius: 10, marginBottom: 10 }}>
            <button
              type="button"
              className="btn"
              disabled={savingLesson}
              style={{
                flex: 1,
                border: 'none',
                minHeight: isMobile ? 40 : 36,
                background: videoMode === 'link' ? '#fff' : 'transparent',
                boxShadow: videoMode === 'link' ? '0 2px 6px rgba(0,0,0,0.08)' : 'none',
                color: videoMode === 'link' ? '#1F5C68' : '#6E6E73',
              }}
              onClick={() => setVideoMode('link')}
            >
              <Link2 size={14} /> Dán link
            </button>
            <button
              type="button"
              className="btn"
              disabled={savingLesson}
              style={{
                flex: 1,
                border: 'none',
                minHeight: isMobile ? 40 : 36,
                background: videoMode === 'upload' ? '#fff' : 'transparent',
                boxShadow: videoMode === 'upload' ? '0 2px 6px rgba(0,0,0,0.08)' : 'none',
                color: videoMode === 'upload' ? '#1F5C68' : '#6E6E73',
              }}
              onClick={() => setVideoMode('upload')}
            >
              <Upload size={14} /> Tải video lên
            </button>
          </div>

          {videoMode === 'link' ? (
            <div>
              <input
                className="input"
                disabled={savingLesson}
                placeholder="Dán link YouTube hoặc đường dẫn video (https://...)"
                value={videoLink}
                onChange={(e) => {
                  setVideoLink(e.target.value);
                  if (e.target.value.trim()) setVideoRemoved(false);
                }}
              />
              {videoLink.trim() && (
                <div style={{ marginTop: 10 }}>
                  <VideoPlayer url={videoLink} type={detectVideoType(videoLink)} />
                </div>
              )}
            </div>
          ) : (
            <div>
              <div
                className="dropzone"
                style={{ padding: '1rem', opacity: savingLesson ? 0.6 : 1, pointerEvents: savingLesson ? 'none' : 'auto' }}
                onClick={() => videoInputRef.current?.click()}
              >
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                  <Film size={20} color="#1F5C68" />
                  <span style={{ fontSize: '0.86rem', fontWeight: 600, color: '#1D1D1F' }}>
                    {pendingVideo ? 'Chọn video khác' : 'Chọn file video từ máy (tối đa 500MB)'}
                  </span>
                </div>
              </div>
              <input
                ref={videoInputRef}
                type="file"
                accept="video/*"
                hidden
                onChange={(e) => {
                  if (e.target.files?.[0]) handlePickVideo(e.target.files[0]);
                  e.target.value = '';
                }}
              />
              {pendingVideo && (
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginTop: 8,
                  fontSize: '0.83rem',
                  background: uploadErrors.includes(pendingVideo.name) ? '#FBEAE4' : '#EDF5EF',
                  border: uploadErrors.includes(pendingVideo.name) ? '1px solid #E8B8A8' : '1px solid #CFE6D5',
                  borderRadius: 8,
                  padding: '0.5rem 0.65rem',
                }}>
                  <Film size={15} color={uploadErrors.includes(pendingVideo.name) ? '#B04A2A' : '#3A7D5C'} style={{ flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>
                      {pendingVideo.name}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: '#6E6E73' }}>
                      {formatBytes(pendingVideo.size)}
                      {uploadErrors.includes(pendingVideo.name) ? ' · Tải lỗi, bấm Lưu để thử lại' : ' · Chờ tải lên'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-icon"
                    style={{ color: '#B04A2A' }}
                    disabled={savingLesson}
                    title="Bỏ video này"
                    aria-label={`Bỏ video ${pendingVideo.name}`}
                    onClick={() => {
                      const name = pendingVideo.name;
                      setPendingVideo(null);
                      setUploadErrors((prev) => prev.filter((x) => x !== name));
                    }}
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Thanh tiến độ tải lên */}
        {uploadProgress && (
          <div style={{
            padding: '0.75rem 0.9rem',
            background: '#E6F0F2',
            borderRadius: 10,
            marginBottom: uploadErrors.length > 0 ? 10 : 0,
          }}>
            <div style={{ fontSize: '0.84rem', fontWeight: 600, color: '#1F5C68', marginBottom: 6, wordBreak: 'break-word' }}>
              Đang tải {uploadProgress.index}/{uploadProgress.total}: {uploadProgress.name} ({uploadProgress.percent}%)
            </div>
            <div style={{ height: 8, background: '#D0E2E6', borderRadius: 99, overflow: 'hidden' }}>
              <div style={{
                width: `${uploadProgress.percent}%`,
                height: '100%',
                background: '#1F5C68',
                transition: 'width 0.15s ease',
              }} />
            </div>
          </div>
        )}

        {/* Thông báo file lỗi */}
        {uploadErrors.length > 0 && !savingLesson && (
          <div style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 8,
            padding: '0.75rem 0.9rem',
            background: '#FBEAE4',
            border: '1px solid #E8B8A8',
            borderRadius: 10,
            color: '#B04A2A',
            fontSize: '0.84rem',
            lineHeight: 1.5,
          }}>
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Không tải được các file sau:</strong> {uploadErrors.join(', ')}. Bấm <strong>Lưu</strong> lần nữa để chỉ tải lại các file lỗi.
            </div>
          </div>
        )}
      </Modal>

      {/* Xem bài học (dùng chung với học sinh) */}
      {viewingLessonId !== null && (
        <OnlineReader
          title={cls.title}
          chapters={chapters}
          lessons={lessons}
          currentId={viewingLessonId}
          onSelect={setViewingLessonId}
          onClose={() => setViewingLessonId(null)}
          overlay
        />
      )}

      {/* FileViewer khi bấm Xem file ngay trong hộp sửa */}
      {viewFiles && <FileViewer files={viewFiles} onClose={() => setViewFiles(null)} />}
    </div>
  );
}
