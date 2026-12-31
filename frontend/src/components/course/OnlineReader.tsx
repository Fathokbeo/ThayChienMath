import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  List,
  Maximize2,
  Minimize2,
  Minus,
  PanelLeft,
  Paperclip,
  Play,
  Plus,
  X,
} from 'lucide-react';
import { fileUrl } from '../../lib/api';
import {
  isImageFile,
  isOfficePreviewFile,
  isPdfFile,
  parseAttachments,
  type LessonAttachment,
} from '../../lib/attachments';
import { buildOnlineSections, type ChapterGroup } from '../../lib/classContent';
import { saveBlob } from '../../lib/download';
import { IS_NATIVE } from '../../lib/native';
import type { OnlineChapter, OnlineLesson } from '../../lib/onlineCourse';
import useIsMobile from '../../lib/useIsMobile';
import PdfCanvasViewer from '../PdfCanvasViewer';
import { toast } from '../Toast';
import { EmptyState } from '../ui';
import VideoPlayer from '../VideoPlayer';

export type { OnlineChapter, OnlineCourseClass, OnlineLesson } from '../../lib/onlineCourse';

export interface OnlineReaderProps {
  title: string;
  chapters: OnlineChapter[];
  lessons: OnlineLesson[];
  currentId: number | null;
  onSelect: (id: number) => void;
  onClose?: () => void;
  overlay?: boolean;
}

type ContentKind = 'video' | 'pdf' | 'office' | 'image' | 'other';
type ContentItem = {
  key: string;
  kind: ContentKind;
  label: string;
  attachment?: LessonAttachment;
};

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;

function attachmentKind(file: string): ContentKind {
  if (isPdfFile(file)) return 'pdf';
  if (isOfficePreviewFile(file)) return 'office';
  if (isImageFile(file)) return 'image';
  return 'other';
}

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
}

export default function OnlineReader({
  title,
  chapters,
  lessons,
  currentId,
  onSelect,
  onClose,
  overlay = false,
}: OnlineReaderProps) {
  const isMobile = useIsMobile(860);
  const { sections, orphan } = useMemo(() => buildOnlineSections(chapters, lessons), [chapters, lessons]);

  const orderedLessons = useMemo<OnlineLesson[]>(
    () => [
      ...sections.flatMap((s) => s.groups.flatMap((g) => g.lessons as OnlineLesson[])),
      ...(orphan ? (orphan.lessons as OnlineLesson[]) : []),
    ],
    [sections, orphan]
  );

  const currentIdx = currentId != null ? orderedLessons.findIndex((l) => l.id === currentId) : -1;
  const lesson = currentIdx >= 0 ? orderedLessons[currentIdx] : null;
  const prevLesson = currentIdx > 0 ? orderedLessons[currentIdx - 1] : null;
  const nextLesson = currentIdx >= 0 && currentIdx < orderedLessons.length - 1 ? orderedLessons[currentIdx + 1] : null;

  const activeGroupKey = useMemo(() => {
    if (!lesson) return null;
    const inChapter = lesson.chapter_id && chapters.some((c) => c.id === lesson.chapter_id);
    return inChapter ? String(lesson.chapter_id) : 'orphan';
  }, [lesson, chapters]);

  const [tocOpen, setTocOpen] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mobileOverlayToc, setMobileOverlayToc] = useState(false);
  const [chapterOverrides, setChapterOverrides] = useState<Record<string, boolean>>({});
  const [tabState, setTabState] = useState<{ lessonId: number | null; key: string }>({ lessonId: null, key: '' });
  const [zoom, setZoom] = useState(1);
  const [descExpanded, setDescExpanded] = useState(false);
  const [descClamped, setDescClamped] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);

  const descRef = useRef<HTMLParagraphElement>(null);
  const activeLessonBtnRef = useRef<HTMLButtonElement | null>(null);
  const [prevCurrentId, setPrevCurrentId] = useState<number | null>(currentId);

  // Đổi bài: tự mở chương chứa bài đó, đưa zoom về 100%, thu gọn mô tả
  if (prevCurrentId !== currentId) {
    setPrevCurrentId(currentId);
    setZoom(1);
    setDescExpanded(false);
    if (activeGroupKey && chapterOverrides[activeGroupKey] === false) {
      setChapterOverrides((prev) => ({ ...prev, [activeGroupKey]: true }));
    }
  }

  // Danh sách các mục nội dung của bài đang mở (Video + từng file)
  const items = useMemo<ContentItem[]>(() => {
    if (!lesson) return [];
    const list: ContentItem[] = [];
    if (lesson.video_url) {
      list.push({ key: 'video', kind: 'video', label: 'Video' });
    }
    const atts = parseAttachments(lesson.attachments);
    atts.forEach((a) => {
      list.push({
        key: `file:${a.file}`,
        kind: attachmentKind(a.file),
        label: a.name,
        attachment: a,
      });
    });
    return list;
  }, [lesson]);

  const activeItemKey =
    tabState.lessonId === (lesson?.id ?? null) && items.some((it) => it.key === tabState.key)
      ? tabState.key
      : (items[0]?.key ?? '');
  const activeItem = items.find((it) => it.key === activeItemKey) ?? items[0] ?? null;

  // Cuộn bài đang mở vào tầm nhìn trong mục lục
  useEffect(() => {
    if (currentId == null) return;
    const el = activeLessonBtnRef.current;
    if (!el) return;
    const t = setTimeout(() => {
      el.scrollIntoView({ block: 'nearest' });
    }, 60);
    return () => clearTimeout(t);
  }, [currentId, tocOpen, mobileOverlayToc, isMobile]);

  // Kiểm tra mô tả có vượt quá 3 dòng không
  useLayoutEffect(() => {
    const el = descRef.current;
    if (!el || descExpanded) return;
    const check = () => setDescClamped(el.scrollHeight > el.clientHeight + 2);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [lesson?.id, lesson?.description, descExpanded, isMobile, tocOpen, isFullscreen]);

  // Chế độ toàn màn hình (CSS position: fixed, không dựng lại trình phát/PDF)
  const isFull = overlay || (!isMobile && isFullscreen) || (isMobile && currentId != null);
  // Học sinh xem bài trên điện thoại dùng nút Back trình duyệt nên không gắn data-esc
  const allowEsc = overlay || (!isMobile && isFullscreen);

  // Khóa cuộn trang nền khi mở toàn màn hình
  useEffect(() => {
    if (!isFull) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isFull]);

  // Phím Esc: thoát toàn màn hình hoặc đóng lớp phủ overlay (bỏ qua nếu đang mở hộp thoại hoặc hướng dẫn)
  useEffect(() => {
    if (!allowEsc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('.modal-overlay, .tour')) return;
      if (overlay) {
        onClose?.();
      } else {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [allowEsc, overlay, onClose]);

  const isGroupOpen = (key: string) => {
    if (key in chapterOverrides) return chapterOverrides[key];
    return chapters.length <= 1 || key === activeGroupKey;
  };

  const toggleChapter = (key: string) => {
    setChapterOverrides((prev) => ({
      ...prev,
      [key]: !(key in prev ? prev[key] : chapters.length <= 1 || key === activeGroupKey),
    }));
  };

  const handleSelectLesson = (id: number) => {
    onSelect(id);
    if (overlay && isMobile) {
      setMobileOverlayToc(false);
    }
  };

  const handleSelectTab = (key: string) => {
    setTabState({ lessonId: lesson?.id ?? null, key });
    setZoom(1);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const nextIdx = (index + delta + items.length) % items.length;
    handleSelectTab(items[nextIdx].key);
    e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIdx]?.focus();
  };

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

  const firstChapterKey = sections[0]?.groups[0]?.key;
  const firstLessonId = orderedLessons[0]?.id;
  const videoType = (
    lesson?.video_type === 'local' || lesson?.video_type === 'url' ? lesson.video_type : 'youtube'
  ) as 'youtube' | 'local' | 'url';

  const renderLessonRow = (l: OnlineLesson, index: number) => {
    const atts = parseAttachments(l.attachments);
    const active = l.id === currentId;
    return (
      <button
        key={l.id}
        ref={active ? activeLessonBtnRef : undefined}
        type="button"
        className={`ol-lesson-item${active ? ' is-active' : ''}`}
        aria-current={active ? 'true' : undefined}
        data-tour={l.id === firstLessonId ? 'os-lesson' : undefined}
        onClick={() => handleSelectLesson(l.id)}
      >
        <span className="ol-lesson-num">{index + 1}</span>
        <span className="ol-lesson-info">
          <span className="ol-lesson-title">{l.title}</span>
          {(l.video_url || atts.length > 0) && (
            <span className="ol-lesson-meta">
              {l.video_url && (
                <span className="ol-meta-tag">
                  <Play size={11} /> Video
                </span>
              )}
              {atts.length > 0 && (
                <span className="ol-meta-tag">
                  <Paperclip size={11} /> {atts.length} file
                </span>
              )}
            </span>
          )}
        </span>
      </button>
    );
  };

  const renderChapterGroup = (group: ChapterGroup, idx: number) => {
    const open = isGroupOpen(group.key);
    const groupLessons = group.lessons as OnlineLesson[];
    const count = groupLessons.length;
    return (
      <div key={group.key} className="ol-chapter">
        <button
          type="button"
          className="ol-chapter-btn"
          aria-expanded={open}
          data-open={open}
          data-tour={group.key === firstChapterKey ? 'os-group' : undefined}
          onClick={() => toggleChapter(group.key)}
        >
          {open ? <ChevronDown size={16} className="ol-chevron" /> : <ChevronRight size={16} className="ol-chevron" />}
          <span className="ol-chapter-num">{idx + 1}</span>
          <span className="ol-chapter-info">
            <span className="ol-chapter-title">{group.chapter.title}</span>
            <span className="ol-chapter-count">{count} bài học</span>
          </span>
        </button>

        {open && (
          <div className="ol-chapter-list">
            {count === 0 ? (
              <div className="ol-chapter-empty">Chưa có bài học trong chương này</div>
            ) : (
              groupLessons.map((l, i) => renderLessonRow(l, i))
            )}
          </div>
        )}
      </div>
    );
  };

  const renderToc = () => (
    <nav className="ol-toc" aria-label="Mục lục">
      {overlay && (
        <div className="ol-toc-head">
          <span className="ol-toc-course" title={title}>{title}</span>
          {isMobile && onClose && (
            <button
              type="button"
              className="ol-icon-btn"
              onClick={onClose}
              aria-label="Đóng"
              title="Đóng"
            >
              <X size={18} />
            </button>
          )}
        </div>
      )}

      {sections.length === 0 && !orphan ? (
        <div className="ol-toc-empty">
          <EmptyState
            icon={<BookOpen size={30} />}
            title="Chưa có bài học nào"
            text="Nội dung khóa học đang được cập nhật."
          />
        </div>
      ) : (
        <div className="ol-toc-body">
          {sections.map((sec) => (
            <div key={sec.key} className="ol-section">
              {sec.label && (
                <div className="ol-section-label">
                  <span className="ol-section-dot" style={{ background: sec.color }} />
                  {sec.label}
                </div>
              )}
              {sec.groups.map((g, i) => renderChapterGroup(g, i))}
            </div>
          ))}

          {orphan && (
            <div className="ol-section">
              <div className="ol-orphan-title">Bài học khác</div>
              <div className="ol-chapter-list">
                {(orphan.lessons as OnlineLesson[]).map((l, i) => renderLessonRow(l, i))}
              </div>
            </div>
          )}
        </div>
      )}
    </nav>
  );

  const renderDownloadButton = (a: LessonAttachment, variant: 'bar' | 'primary' = 'bar') => {
    const origUrl = fileUrl(`/uploads/lessons/${a.file}`);
    const cls = variant === 'primary' ? 'btn btn-primary' : 'ol-tool-download';
    if (IS_NATIVE) {
      return (
        <button
          type="button"
          className={cls}
          disabled={downloading === a.file}
          onClick={() => handleNativeDownload(a)}
        >
          <Download size={15} />
          <span>{downloading === a.file ? 'Đang tải...' : 'Tải về'}</span>
        </button>
      );
    }
    return (
      <a className={cls} href={origUrl} download={a.name}>
        <Download size={15} />
        <span>Tải về</span>
      </a>
    );
  };

  const renderLessonPane = () => {
    if (!lesson) {
      return (
        <div className="ol-pane">
          <div className="ol-topbar">
            {!isMobile && (
              <button
                type="button"
                className="ol-icon-btn"
                onClick={() => setTocOpen((v) => !v)}
                aria-label={tocOpen ? 'Ẩn mục lục' : 'Hiện mục lục'}
                title={tocOpen ? 'Ẩn mục lục' : 'Hiện mục lục'}
              >
                <PanelLeft size={18} />
              </button>
            )}
            <span className="ol-topbar-title">{title}</span>
            {overlay && onClose && (
              <button type="button" className="ol-icon-btn" onClick={onClose} aria-label="Đóng" title="Đóng">
                <X size={18} />
              </button>
            )}
          </div>
          <div className="ol-empty-stage">
            <EmptyState
              icon={<BookOpen size={34} />}
              title="Chưa có bài học nào"
              text="Nội dung khóa học đang được cập nhật."
            />
          </div>
        </div>
      );
    }

    const activeAtt = activeItem?.attachment;
    const isZoomableFile = activeItem && (activeItem.kind === 'pdf' || activeItem.kind === 'office' || activeItem.kind === 'image');
    const previewUrl =
      activeAtt && activeItem?.kind === 'office'
        ? fileUrl(`/uploads/lesson-preview/${activeAtt.file}`)
        : activeAtt
          ? fileUrl(`/uploads/lessons/${activeAtt.file}`)
          : '';

    return (
      <div className="ol-pane">
        {/* Thanh trên */}
        <div className="ol-topbar">
          {isMobile ? (
            <button
              type="button"
              className="ol-toc-back"
              onClick={() => (overlay ? setMobileOverlayToc(true) : onClose?.())}
            >
              <List size={17} />
              <span>Mục lục</span>
            </button>
          ) : (
            <button
              type="button"
              className="ol-icon-btn"
              onClick={() => setTocOpen((v) => !v)}
              aria-label={tocOpen ? 'Ẩn mục lục' : 'Hiện mục lục'}
              title={tocOpen ? 'Ẩn mục lục' : 'Hiện mục lục'}
            >
              <PanelLeft size={18} />
            </button>
          )}

          <div className="ol-topbar-title" title={lesson.title}>
            {lesson.title}
          </div>

          <div className="ol-topbar-actions">
            {!isMobile && !overlay && (
              <button
                type="button"
                className="ol-icon-btn"
                onClick={() => setIsFullscreen((v) => !v)}
                aria-label={isFullscreen ? 'Thu lại' : 'Toàn màn hình'}
                title={isFullscreen ? 'Thu lại' : 'Toàn màn hình'}
              >
                {isFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
              </button>
            )}
            {overlay && onClose && (
              <button
                type="button"
                className="ol-icon-btn"
                onClick={onClose}
                aria-label="Đóng"
                title="Đóng"
              >
                <X size={18} />
              </button>
            )}
          </div>
        </div>

        {/* Mô tả bài học */}
        {lesson.description && (
          <div className="ol-desc">
            <p
              ref={descRef}
              className={`ol-desc-text${descExpanded ? ' is-expanded' : ''}`}
            >
              {lesson.description}
            </p>
            {(descClamped || descExpanded) && (
              <button
                type="button"
                className="ol-desc-more"
                onClick={() => setDescExpanded((v) => !v)}
              >
                {descExpanded ? 'Thu gọn' : 'Xem thêm'}
              </button>
            )}
          </div>
        )}

        {/* Một hàng: dải thẻ nội dung (từ 2 mục; chỉ 1 file thì hiện tên file) + công cụ của file */}
        {(items.length >= 2 || isZoomableFile) && (
          <div className="ol-bar">
            {items.length >= 2 ? (
                <div className="ol-tabs" role="tablist" aria-label="Nội dung bài học">
                  {items.map((it, i) => {
                    const selected = it.key === activeItem?.key;
                    return (
                      <button
                        key={it.key}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        tabIndex={selected ? 0 : -1}
                        className={`ol-tab${selected ? ' is-active' : ''}`}
                        title={it.label}
                        onClick={() => handleSelectTab(it.key)}
                        onKeyDown={(e) => handleTabKeyDown(e, i)}
                      >
                        {it.kind === 'video' ? <Play size={13} /> : <FileText size={13} />}
                        <span className="ol-tab-label">{it.label}</span>
                      </button>
                    );
                  })}
                </div>
            ) : (
              <span className="ol-bar-name" title={activeItem?.label}>{activeItem?.label}</span>
            )}

            {/* Thanh công cụ của file (phóng to, thu nhỏ, tải về) */}
            {isZoomableFile && activeAtt && (
              <div className="ol-file-tools" data-tour="os-tools">
                <div className="ol-zoom-group">
                  <button
                    type="button"
                    className="ol-tool-btn"
                    aria-label="Thu nhỏ"
                    disabled={zoom <= MIN_ZOOM}
                    onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
                  >
                    <Minus size={15} />
                  </button>
                  <button
                    type="button"
                    className="ol-zoom-pct"
                    title="Về 100%"
                    aria-label="Về 100%"
                    onClick={() => setZoom(1)}
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    className="ol-tool-btn"
                    aria-label="Phóng to"
                    disabled={zoom >= MAX_ZOOM}
                    onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
                  >
                    <Plus size={15} />
                  </button>
                </div>
                {renderDownloadButton(activeAtt, 'bar')}
              </div>
            )}
          </div>
        )}

        {/* Vùng xem nội dung */}
        <div className="ol-stage" data-tour="os-file">
          {items.length === 0 ? (
            <div className="ol-empty-stage">
              <p className="ol-empty-msg">Bài học này chưa có video hoặc tài liệu.</p>
            </div>
          ) : (
            <>
              {/* Giữ trình phát video nguyên vẹn khi chuyển sang thẻ file rồi quay lại trong cùng bài */}
              {lesson.video_url && (
                <div
                  key={`vid-${lesson.id}`}
                  className="ol-video-wrap"
                  style={{ display: activeItem?.kind === 'video' ? 'flex' : 'none' }}
                >
                  <div className="ol-video-stage">
                    <div className="ol-video-box">
                      <VideoPlayer url={lesson.video_url} type={videoType} />
                    </div>
                  </div>
                </div>
              )}

              {/* PDF hoặc Word/PowerPoint (xem trước PDF) */}
              {activeAtt && (activeItem?.kind === 'pdf' || activeItem?.kind === 'office') && (
                <div className="ol-pdf-wrap">
                  <PdfCanvasViewer
                    key={previewUrl}
                    url={previewUrl}
                    zoom={zoom}
                    onZoomChange={setZoom}
                    minZoom={MIN_ZOOM}
                    maxZoom={MAX_ZOOM}
                    loadingText={
                      activeItem.kind === 'office'
                        ? 'Đang chuẩn bị file để xem, lần đầu có thể mất vài giây...'
                        : 'Đang tải file...'
                    }
                    errorText="Không mở được file này trên web. Hãy bấm Tải về."
                  />
                </div>
              )}

              {/* Ảnh (jpg, png, webp) */}
              {activeAtt && activeItem?.kind === 'image' && (
                <div className="ol-img-scroll">
                  <img
                    key={previewUrl}
                    src={previewUrl}
                    alt={activeAtt.name}
                    className="ol-img-view"
                    style={
                      zoom === 1
                        ? { maxWidth: '100%', width: 'auto', height: 'auto' }
                        : { width: `${Math.round(zoom * 100)}%`, maxWidth: 'none', height: 'auto' }
                    }
                  />
                </div>
              )}

              {/* Loại file khác (Excel...) */}
              {activeAtt && activeItem?.kind === 'other' && (
                <div className="ol-other-box">
                  <div className="ol-other-icon">
                    <FileText size={32} />
                  </div>
                  <div className="ol-other-name" title={activeAtt.name}>{activeAtt.name}</div>
                  <div className="ol-other-note">File này chỉ tải về được</div>
                  {renderDownloadButton(activeAtt, 'primary')}
                </div>
              )}
            </>
          )}
        </div>

        {/* Thanh dưới: Bài trước · Bài X/Y · Bài sau */}
        <div className="ol-bottombar">
          <button
            type="button"
            className="btn btn-ghost ol-nav-btn"
            disabled={!prevLesson}
            onClick={() => prevLesson && handleSelectLesson(prevLesson.id)}
          >
            <ChevronLeft size={16} />
            <span>Bài trước</span>
          </button>

          <span className="ol-nav-count">
            Bài {currentIdx + 1}/{orderedLessons.length}
          </span>

          <button
            type="button"
            className="btn btn-primary ol-nav-btn"
            disabled={!nextLesson}
            onClick={() => nextLesson && handleSelectLesson(nextLesson.id)}
          >
            <span>Bài sau</span>
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    );
  };

  // Điện thoại: chưa chọn bài (hoặc overlay đang mở mục lục) thì chỉ hiện mục lục; đã chọn bài thì hiện khung bài
  const showToc = isMobile ? (overlay ? mobileOverlayToc : currentId == null) : tocOpen;
  const showPane = isMobile ? !showToc : true;

  return (
    <div
      className={`ol-reader${isFull ? ' is-full' : ''}${isMobile ? ' is-mobile' : ''}`}
      data-esc={allowEsc ? 'true' : undefined}
    >
      {showToc && renderToc()}
      {showPane && renderLessonPane()}
    </div>
  );
}
