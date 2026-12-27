import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BackButton, useBackLabel } from '../../lib/backNav';
import { Clock, ZoomIn, ZoomOut, Maximize2, Minimize2, FileText, Download } from 'lucide-react';
import PublicLayout from '../../components/PublicLayout';
import PdfCanvasViewer, { TWO_UP_ZOOM } from '../../components/PdfCanvasViewer';
import ExamCard, { type ExamItem } from '../../components/ExamCard';
import api, { fileUrl } from '../../lib/api';
import { PAGE_MAX } from '../../lib/layout';
import { fmtDay, gradeLabel, examHref } from '../../lib/publicSite';
import ExamMenuBar, { type ExamMeta } from '../../components/ExamMenuBar';
import useIsMobile from '../../lib/useIsMobile';
import { useAuth } from '../../contexts/AuthContext';
import CourseCarousel, { type PublicCourse } from '../../components/CourseCarousel';
import CourseRegisterModal from '../../components/CourseRegisterModal';
import { recordExamView, recordExamDwell, recordExamDownload } from '../../lib/interest';
import ExamDownloads from '../../components/ExamDownloads';
import type { FileAccess, VipPlan, VipStatus } from '../../lib/payments';

type Exam = ExamItem & {
  description?: string | null; pdf_file?: string | null; related: ExamItem[];
  access: { pdf: FileAccess; docx: FileAccess }; payments: { enabled: boolean; vip_plans: VipPlan[] }; vip: VipStatus | null;
};

// Chi tiết 1 đề: mô tả + xem PDF ngay trên trang (pdf.js, không phụ thuộc trình xem PDF của trình duyệt/app)
export default function ExamDetail() {
  const { id } = useParams<{ id: string }>();
  const isMobile = useIsMobile();
  const { user } = useAuth();
  const [exam, setExam] = useState<Exam | null>(null);
  useBackLabel(exam?.title);
  const [missing, setMissing] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [suggested, setSuggested] = useState<PublicCourse[]>([]);
  const [registering, setRegistering] = useState<PublicCourse | null>(null);
  const [meta, setMeta] = useState<ExamMeta | null>(null);
  useEffect(() => { api.get('/public/exam-meta').then((r) => setMeta(r.data)).catch(() => {}); }, []);
  // Toàn màn hình: dùng Fullscreen API nếu có; iPhone (Safari không cho phóng toàn màn hình 1 khối div)
  // thì phủ kín cửa sổ bằng CSS. Esc / nút thu nhỏ để thoát.
  const viewerRef = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const onFsChange = () => { if (!document.fullscreenElement) setFull(false); };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false); };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [full]);
  const toggleFull = () => {
    if (full) {
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      setFull(false);
    } else {
      setFull(true);
      viewerRef.current?.requestFullscreen?.().catch(() => {});
    }
  };

  useEffect(() => {
    setExam(null); setMissing(false); setZoom(1);
    setSuggested([]);
    api.get(`/public/exams/${id}`).then((r) => {
      setExam(r.data);
      // Ghi lại lớp khách đang xem (trên máy khách) + lấy khóa học hợp lớp/loại đề này — máy chủ xếp theo nhãn đã lưu, không gọi AI
      recordExamView(r.data.grade, r.data.category);
      if (r.data.grade) {
        api.get('/public/courses/recommend', { params: { grade: r.data.grade, category: r.data.category || undefined, limit: 6 } })
          .then((c) => setSuggested(c.data)).catch(() => {});
      }
    }).catch(() => setMissing(true));
    window.scrollTo(0, 0);
  }, [id]);

  // Đọc đề ≥ 45 giây (trang đang mở trên màn hình) → khách thật sự quan tâm lớp / loại đề này
  useEffect(() => {
    if (!exam) return;
    const t = setTimeout(() => { if (document.visibilityState === 'visible') recordExamDwell(exam.grade, exam.category); }, 45e3);
    return () => clearTimeout(t);
  }, [exam?.id]);

  const pdf = exam?.pdf_file ? fileUrl(`/uploads/exams/${exam.pdf_file}`) : null;

  // Khung xem đề (PDF trên trang / ảnh bìa / báo chưa có bản xem trước)
  const viewerEl = (exam: Exam) => (pdf ? (
    <div ref={viewerRef} style={full
      ? { position: 'fixed', inset: 0, zIndex: 2000, height: '100dvh', background: '#26343A' }
      : { position: 'relative', height: isMobile ? '72vh' : 'calc(100vh - 150px)', minHeight: isMobile ? 420 : 520, background: '#26343A', borderRadius: 16, overflow: 'hidden' }}>
      <PdfCanvasViewer url={pdf} zoom={zoom} onZoomChange={setZoom} />
      <div style={{ position: 'absolute', bottom: 14, right: 14, display: 'flex', alignItems: 'center', gap: 4, background: 'rgba(32,32,40,0.72)', borderRadius: 99, padding: 3 }}>
        <button type="button" className="zoom-pill-btn" onClick={() => setZoom((z) => Math.max(TWO_UP_ZOOM, z - 0.25))} disabled={zoom <= TWO_UP_ZOOM} aria-label="Thu nhỏ" title="Thu nhỏ (nhỏ nhất: xem 2 trang cạnh nhau)"><ZoomOut size={17} /></button>
        <span style={{ color: '#fff', fontSize: '0.75rem', fontWeight: 600, minWidth: 44, textAlign: 'center' }}>{zoom <= TWO_UP_ZOOM ? '2 trang' : `${Math.round(zoom * 100)}%`}</span>
        <button type="button" className="zoom-pill-btn" onClick={() => setZoom((z) => Math.min(3, z + 0.25))} disabled={zoom >= 3} aria-label="Phóng to" title="Phóng to"><ZoomIn size={17} /></button>
        <button type="button" className="zoom-pill-btn" onClick={toggleFull} aria-label={full ? 'Thoát toàn màn hình' : 'Toàn màn hình'} title={full ? 'Thoát toàn màn hình (Esc)' : 'Toàn màn hình'}>
          {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>
    </div>
  ) : exam.thumbnail ? (
    <img src={fileUrl(`/uploads/exams/${exam.thumbnail}`)} alt={exam.title} style={{ width: '100%', borderRadius: 12, display: 'block' }} />
  ) : (
    <div style={{ background: '#fff', borderRadius: 16, padding: '2rem 1rem', textAlign: 'center', color: '#6E6E73' }}>
      <FileText size={36} color="#6E5A94" style={{ marginBottom: 8 }} />
      <div>{exam.has_docx ? `Đề này có bản ${exam.docx_is_ppt ? 'PowerPoint' : 'Word'} — xem cách tải ở mục Tải đề.` : 'Đề này chưa có bản xem trước.'}</div>
    </div>
  ));

  // Tải PDF / Word theo quyền admin tích: miễn phí, học sinh, VIP, mua lẻ (QR chuyển khoản tự xác nhận)
  const downloadsEl = (exam: Exam) => (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: '1rem', margin: '0 0 10px' }}>
        <Download size={17} color="#1F5C68" /> Tải đề
      </div>
      <ExamDownloads examId={exam.id} access={exam.access} docxIsPpt={!!exam.docx_is_ppt} payments={exam.payments} vip={exam.vip} loggedIn={!!user}
        onDownload={() => recordExamDownload(exam.grade, exam.category)}
        onChanged={() => api.get(`/public/exams/${exam.id}`).then((r) => setExam(r.data)).catch(() => {})} />
    </>
  );

  const descEl = (text: string) => (
    <div style={{ background: '#fff', borderRadius: 16, padding: '1rem 1.15rem', whiteSpace: 'pre-wrap', lineHeight: 1.65, color: '#3A3A3C', fontSize: '0.92rem' }}>{text}</div>
  );

  return (
    <PublicLayout>
      <section style={{ maxWidth: PAGE_MAX, margin: '0 auto', padding: isMobile ? '1.25rem 16px 2.5rem' : '2.5rem 22px' }}>
        {meta && meta.menu.length > 0 && <ExamMenuBar meta={meta} activeGrade={exam?.grade || undefined} hrefFor={examHref} gradingMenu />}
        <BackButton fallback="/de-thi" style={{ marginBottom: 14 }} />

        {missing ? (
          <div style={{ color: '#86868B', padding: '3rem 1rem', textAlign: 'center', background: '#fff', borderRadius: 18 }}>Không tìm thấy đề này (có thể đã bị gỡ).</div>
        ) : !exam ? (
          <div style={{ color: '#86868B', padding: '3rem 0', textAlign: 'center' }}>Đang tải...</div>
        ) : (
          <>
            <h1 style={{ margin: '0 0 10px', fontSize: 'clamp(1.4rem, 3.2vw, 2.1rem)', fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.25 }}>{exam.title}</h1>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', color: '#86868B', fontSize: '0.88rem', marginBottom: 16 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Clock size={14} /> {fmtDay(exam.published_at || exam.created_at)}</span>
              {exam.grade && <Link to={`/de-thi?lop=${encodeURIComponent(exam.grade)}`} className="badge badge-blue" style={{ textDecoration: 'none' }}>{gradeLabel(exam.grade)}</Link>}
            </div>

            {/* Máy tính: đề bên trái (chiếm phần lớn), cột phải là các tùy chọn tải + mô tả.
                Điện thoại: mục Tải đề ngay dưới tiêu đề (khỏi phải kéo qua cả khung đề mới thấy), rồi tới đề, mô tả. */}
            {isMobile ? (
              <>
                <div data-tour="ed-download" style={{ marginBottom: 14 }}>{downloadsEl(exam)}</div>
                {viewerEl(exam)}
                {exam.description && <div style={{ marginTop: 14 }}>{descEl(exam.description)}</div>}
              </>
            ) : (
              <div className="exam-detail-grid">
                <div style={{ minWidth: 0 }}>{viewerEl(exam)}</div>
                <aside className="exam-detail-side" data-tour="ed-download">
                  {downloadsEl(exam)}
                  {exam.description && descEl(exam.description)}
                </aside>
              </div>
            )}

            {/* Gợi ý đề cùng lớp trước, rồi mới tới khóa học */}
            {exam.related.length > 0 && (
              <>
                <h2 style={{ fontSize: '1.2rem', fontWeight: 700, margin: '2rem 0 0.75rem' }}>Đề cùng {gradeLabel(exam.grade).toLowerCase() || 'chuyên mục'}</h2>
                <div className="exam-list" style={isMobile ? undefined : { display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 32 }}>
                  {exam.related.map((e) => <ExamCard key={e.id} exam={e} compact />)}
                </div>
              </>
            )}

            {suggested.length > 0 && (
              <section style={{ marginTop: '2rem' }}>
                <h2 style={{ fontSize: '1.2rem', fontWeight: 700, margin: '0 0 0.25rem' }}>Khóa học phù hợp {gradeLabel(exam.grade).toLowerCase() ? `cho ${gradeLabel(exam.grade).toLowerCase()}` : ''}</h2>
                <p style={{ margin: '0 0 0.9rem', color: '#6E6E73', fontSize: '0.92rem' }}>Học cùng trung tâm để làm tốt các đề như thế này.</p>
                <CourseCarousel courses={suggested} onRegister={setRegistering} />
              </section>
            )}
            <CourseRegisterModal course={registering} onClose={() => setRegistering(null)} />
          </>
        )}
      </section>
    </PublicLayout>
  );
}
