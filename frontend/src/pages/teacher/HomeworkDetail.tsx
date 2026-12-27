import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { BackButton, useBackLabel } from '../../lib/backNav';
import api, { fileUrl } from '../../lib/api';
import Modal from '../../components/Modal';
import GradingDetails from '../../components/GradingDetails';
import StructuredAnswerReview from '../../components/StructuredAnswerReview';
import FileViewer from '../../components/FileViewer';
import HomeworkReport from '../../components/HomeworkReport';
import HomeworkStats from '../../components/HomeworkStats';
import ProxySubmitModal from '../../components/ProxySubmitModal';
import ClassPdfSubmitModal from '../../components/ClassPdfSubmitModal';
import SupplementPanel from '../../components/SupplementPanel';
import MarkSubmissionEditor from '../../components/MarkSubmissionEditor';
import { toast } from '../../components/Toast';
import { saveWorkbook } from '../../lib/native';
import { downloadFromApi } from '../../lib/download';
import { parsePartsConfig, hasObjectiveParts } from '../../lib/homeworkParts';
import { summarizeEssayFeedback, homeworkHasEssay } from '../../lib/feedbackSummary';
import { Users, CheckCircle, XCircle, Clock, Bot, Star, Eye, Download, Repeat, Camera, PenLine, FileDown, Loader2, FileStack, ShieldAlert, ShieldCheck } from 'lucide-react';

// Nhãn tiếng Việt cho loại nghi vấn gian lận
function integrityKindLabel(kind: string | null | undefined): string {
  if (kind === 'ai_generated') return 'Nghi ảnh AI';
  if (kind === 'screenshot') return 'Nghi chụp màn hình';
  return 'Cần xem xét';
}

// Danh sách chi tiết từng trang bị đánh dấu từ integrity_details (JSON mảng)
function parseIntegrityDetails(raw: any): any[] {
  if (!raw) return [];
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(arr) ? arr.filter((d: any) => d && d.kind && d.kind !== 'none') : [];
  } catch {
    return [];
  }
}

// Danh sách URL file của một bài nộp (hỗ trợ cũ: 1 file, mới: nhiều file dạng JSON)
function submissionFileUrls(s: any): string[] {
  let names: string[] = [];
  if (s.files) { try { const a = JSON.parse(s.files); if (Array.isArray(a)) names = a; } catch { /* ignore */ } }
  if (names.length === 0 && s.file_path) names = [s.file_path];
  return names.map((n: string) => fileUrl(`/uploads/submissions/${n}`));
}

// Ảnh các trang bài làm giáo viên đã chấm trên bài (bút đỏ, điểm...)
function markedFileUrls(s: any): string[] {
  let names: string[] = [];
  if (s.marked_files) { try { const a = JSON.parse(s.marked_files); if (Array.isArray(a)) names = a; } catch { /* ignore */ } }
  return names.map((n: string) => fileUrl(`/uploads/submissions/${n}`));
}

export default function HomeworkDetail() {
  const { id } = useParams();
  const [hw, setHw] = useState<any>(null);
  useBackLabel(hw?.title);
  const [gradeModal, setGradeModal] = useState(false);
  const [grading, setGrading] = useState<any>(null);
  const [gradeForm, setGradeForm] = useState({ score: '', feedback: '' });
  const [loading, setLoading] = useState(false);
  const [regrading, setRegrading] = useState<number | null>(null);
  const [viewFiles, setViewFiles] = useState<string[] | null>(null);
  // Thanh chọn: tất cả / đã nộp / chưa nộp / cần xem xét (lọc danh sách), "Nhận xét" (khối nhận xét cả lớp)
  // hoặc "Thống kê" (phổ điểm, tỉ lệ đạt theo câu, lỗi sai phổ biến)
  const [filter, setFilter] = useState<'all' | 'submitted' | 'missing' | 'flagged' | 'review' | 'stats' | 'supplement'>('all');
  // Modal xem chi tiết cảnh báo nghi gian lận (ảnh AI / chụp màn hình lời giải)
  const [integritySub, setIntegritySub] = useState<any>(null);
  const [integrityBusy, setIntegrityBusy] = useState(false);
  // Nộp hộ: giáo viên thu bài trên lớp, chụp ảnh/chọn file rồi nộp thay học sinh (null = bắt đầu từ em chưa nộp đầu tiên)
  const [proxy, setProxy] = useState<{ open: boolean; start: number | null }>({ open: false, start: null });
  // Nộp cả lớp bằng 1 file PDF: AI tự đọc tên và chia bài cho từng học sinh
  const [classPdfOpen, setClassPdfOpen] = useState(false);
  // Màn chấm trên bài làm (bút đỏ, chữ, dấu "đ", điểm...) của bài nộp đang chấm
  const [marking, setMarking] = useState(false);
  // Đang tạo PDF: 'class' = cả lớp, số = id bài nộp của 1 học sinh
  const [pdfBusy, setPdfBusy] = useState<'class' | number | null>(null);
  const downloadPdf = async (key: 'class' | number) => {
    if (pdfBusy) return;
    setPdfBusy(key);
    if (key === 'class') toast.info('Đang gộp bài cả lớp thành 1 file PDF…');
    await downloadFromApi(key === 'class' ? `/homework/${hw.id}/pdf` : `/submissions/${key}/pdf`, `${hw.title}.pdf`);
    setPdfBusy(null);
  };

  useEffect(() => { fetchHw(); }, [id]);

  // Tự làm mới khi còn bài đang được AI chấm nền hoặc đang kiểm tra tính trung thực
  useEffect(() => {
    const pending =
      hw?.submissions?.some(
        (s: any) => s.grading_status === 'pending' || s.grading_status === 'grading' || s.integrity_status === 'checking'
      ) || hw?.roster?.some((s: any) => s.integrity_status === 'checking');
    if (!pending) return;
    const t = setInterval(fetchHw, 8000);
    return () => clearInterval(t);
  }, [hw]);

  const fetchHw = async () => {
    const { data } = await api.get(`/homework/${id}`);
    setHw(data);
  };

  const openGrade = (sub: any) => {
    setGrading(sub);
    setGradeForm({ score: sub.score ?? '', feedback: sub.feedback ?? '' });
    setGradeModal(true);
  };

  const saveGrade = async () => {
    if (gradeForm.score === '') { toast.error('Nhập điểm'); return; }
    setLoading(true);
    try {
      await api.put(`/submissions/${grading.id}/grade`, { score: parseFloat(gradeForm.score), feedback: gradeForm.feedback });
      toast.success('Đã lưu điểm');
      setGradeModal(false);
      fetchHw();
    } catch {
      toast.error('Lỗi');
    } finally {
      setLoading(false);
    }
  };

  const regrade = async (subId: number) => {
    setRegrading(subId);
    try {
      await api.post(`/submissions/${subId}/regrade`);
      toast.success('Đã chấm lại bằng AI');
      fetchHw();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi chấm bài');
    } finally {
      setRegrading(null);
    }
  };

  const markIntegrityReviewed = async (subId: number, reviewed: boolean) => {
    setIntegrityBusy(true);
    try {
      await api.put(`/submissions/${subId}/integrity`, { reviewed });
      toast.success(reviewed ? 'Đã đánh dấu đã xem xét' : 'Đã bỏ đánh dấu đã xem');
      setIntegritySub(null);
      fetchHw();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi cập nhật trạng thái xem xét');
    } finally {
      setIntegrityBusy(false);
    }
  };

  const scoreColor = (score: number, max: number) => {
    const ratio = score / max;
    if (ratio >= 0.8) return { bg: '#E5F1EA', color: '#3A7D5C' };
    if (ratio >= 0.5) return { bg: '#FBEEE6', color: '#B8673E' };
    return { bg: '#F8E6DF', color: '#B04A2A' };
  };

  // Xuất bảng điểm CẢ LỚP ra file Excel (.xlsx): STT, Họ và tên, Trạng thái, Điểm, Nhận xét
  // + (bài có tự luận) cột "Nhận xét tự luận" chuẩn form ngắn gọn: đầy đủ / thiếu câu nào / sai câu nào.
  // Thứ tự lấy nguyên từ server (đã khớp với thứ tự đã kéo thả trong danh sách học sinh của lớp)
  const exportExcel = async () => {
    const rowsSrc = (hw.roster || []) as any[];
    if (rowsSrc.length === 0) { toast.error('Lớp chưa có học sinh'); return; }
    const XLSX = await import('xlsx');
    const overdue = hw.due_date ? new Date() > new Date(hw.due_date) : false;

    const essay = homeworkHasEssay(hw);
    const header = ['STT', 'Họ và tên', 'Trạng thái', 'Điểm', 'Nhận xét', ...(essay ? ['Nhận xét tự luận'] : [])];
    const rows = rowsSrc.map((s: any, i: number) => [
      i + 1,
      s.full_name || '',
      s.submission_id ? 'Đã nộp' : 'Chưa nộp',
      s.submission_id
        ? (s.score ?? s.best_score ?? 'Chưa chấm') // lần mới đang chờ chấm → điểm cao nhất lần trước
        : (overdue ? 0 : ''),
      s.feedback || '',
      ...(essay ? [summarizeEssayFeedback(s, hw)] : []),
    ]);
    const aoa = [
      [hw.title],
      [`Lớp: ${hw.class_title || ''}    Thang điểm: ${hw.max_score}`],
      [],
      header,
      ...rows,
    ];

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const lastCol = header.length - 1;
    ws['!cols'] = [{ wch: 6 }, { wch: 28 }, { wch: 10 }, { wch: 8 }, { wch: 60 }, ...(essay ? [{ wch: 40 }] : [])];
    ws['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: lastCol } },
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Bảng điểm');
    const safeTitle = (hw.title || 'bai-tap').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 80);
    await saveWorkbook(XLSX, wb, `Bang diem - ${safeTitle}.xlsx`);
    toast.success('Đã xuất file Excel');
  };

  if (!hw) return <div style={{ padding: '2rem', color: '#86868B', textAlign: 'center' }}>Đang tải...</div>;

  // Danh sách CẢ LỚP (kèm bài nộp nếu có), thứ tự khớp với danh sách học sinh của lớp (server đã sort)
  // quá hạn mà chưa nộp → "Chưa nộp bài" + 0 điểm
  const roster: any[] = hw.roster || [];
  const isOverdue = hw.due_date ? new Date() > new Date(hw.due_date) : false;
  const submittedCount = roster.filter((s: any) => s.submission_id).length;
  const missingCount = roster.length - submittedCount;
  const flaggedCount = roster.filter((s: any) => s.integrity_status === 'flagged' && !s.integrity_reviewed_at).length;
  const graded = hw.submissions?.filter((s: any) => s.score !== null).length || 0;
  const visibleRoster = roster.filter((s: any) =>
    filter === 'all' ? true
      : filter === 'submitted' ? !!s.submission_id
      : filter === 'missing' ? !s.submission_id
      : filter === 'flagged' ? (s.integrity_status === 'flagged' && !s.integrity_reviewed_at)
      : true);
  // Bài có thể AI chấm: có file đáp án tự luận hoặc có phần objective (có key)
  const aiGradable = !!hw.answer_file || hasObjectiveParts(parsePartsConfig(hw.parts_config));

  return (
    <div className="fade-in">
      <BackButton fallback={`/teacher/classes/${hw.class_id}`} style={{ marginBottom: 10, fontSize: '0.9rem' }} />
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: '1.5rem' }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: '0.82rem', color: '#6E6E73', marginBottom: 4 }}>{hw.class_title}</div>
          <h1 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 800 }}>{hw.title}</h1>
          {hw.description && <p style={{ color: '#6E6E73', margin: '4px 0 0', fontSize: '0.88rem' }}>{hw.description}</p>}
          {hw.grading_note && (
            <div style={{ marginTop: 8, padding: '0.6rem 0.8rem', background: '#EFEBF5', borderRadius: 8, fontSize: '0.8rem', color: '#6E5A94', display: 'flex', gap: 6 }}>
              <Bot size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span><strong>Câu lệnh cho AI:</strong> {hw.grading_note}</span>
            </div>
          )}
        </div>
      </div>

      {/* Info cards */}
      <div className="stat-grid" data-tour="hd-stats" style={{ marginBottom: '1.5rem' }}>
        <div className="stat-card">
          <div className="stat-icon" style={{ background: '#E6F0F3' }}><Users size={18} color="#2F6F82" /></div>
          <div><div className="stat-value" style={{ color: '#2F6F82' }}>{submittedCount}/{roster.length}</div><div className="stat-label">Đã nộp</div></div>
        </div>
        <div className="stat-card">
          <div className="stat-icon" style={{ background: '#F8E6DF' }}><XCircle size={18} color="#B04A2A" /></div>
          <div><div className="stat-value" style={{ color: '#B04A2A' }}>{missingCount}</div><div className="stat-label">Chưa nộp</div></div>
        </div>
        <div className="stat-card">
          <div className="stat-icon" style={{ background: '#E5F1EA' }}><CheckCircle size={18} color="#3A7D5C" /></div>
          <div><div className="stat-value" style={{ color: '#3A7D5C' }}>{graded}</div><div className="stat-label">Đã chấm</div></div>
        </div>
        <div className="stat-card">
          <div className="stat-icon" style={{ background: '#FBEEE6' }}><Star size={18} color="#B8673E" /></div>
          <div>
            <div className="stat-value" style={{ color: '#B8673E' }}>
              {graded > 0 ? (hw.submissions.filter((s: any) => s.score !== null).reduce((a: number, s: any) => a + s.score, 0) / graded).toFixed(1) : '—'}
            </div>
            <div className="stat-label">Điểm TB</div>
          </div>
        </div>
        {hw.due_date && (
          <div className="stat-card">
            <div className="stat-icon" style={{ background: '#EFEBF5' }}><Clock size={18} color="#6E5A94" /></div>
            <div><div className="stat-value" style={{ fontSize: '1.35rem', color: '#6E5A94' }}>{new Date(hw.due_date).toLocaleDateString('vi-VN')}</div><div className="stat-label">Hạn nộp</div></div>
          </div>
        )}
        {hw.max_attempts && (
          <div className="stat-card">
            <div className="stat-icon" style={{ background: '#ECE8F3' }}><Repeat size={18} color="#5B4C8A" /></div>
            <div><div className="stat-value" style={{ fontSize: '1.35rem', color: '#5B4C8A' }}>{hw.max_attempts} lần</div><div className="stat-label">Giới hạn nộp bài</div></div>
          </div>
        )}
      </div>

      {/* PDF buttons */}
      {(hw.pdf_file || hw.answer_file) && (
        <div data-tour="hd-files" style={{ display: 'flex', gap: 10, marginBottom: '1.5rem' }}>
          {hw.pdf_file && (
            <button className="btn btn-secondary" onClick={() => setViewFiles([fileUrl(`/uploads/homework/${hw.pdf_file}`)])}>
              <Eye size={15} /> Xem đề bài
            </button>
          )}
          {hw.answer_file && (
            <button className="btn btn-success" onClick={() => setViewFiles([fileUrl(`/uploads/homework/${hw.answer_file}`)])}>
              <Eye size={15} /> Xem đáp án
            </button>
          )}
        </div>
      )}

      {/* Danh sách cả lớp + bộ lọc đã nộp / chưa nộp */}
      {/* Điện thoại: thanh lọc 1 hàng vuốt ngang được, các nút thao tác xuống hàng dưới chia đều */}
      <div className="hd-head">
        <h2 className="section-title" style={{ margin: 0 }}>Danh sách lớp</h2>
        <div className="hd-tools">
          {/* Bộ lọc trạng thái nộp */}
          <div className="hd-tabs" role="tablist">
            {([
              { key: 'all', label: `Tất cả (${roster.length})` },
              { key: 'submitted', label: `Đã nộp (${submittedCount})` },
              { key: 'missing', label: `Chưa nộp (${missingCount})` },
              { key: 'flagged', label: `Cần xem xét (${flaggedCount})` },
              { key: 'review', label: 'Nhận xét' },
              { key: 'stats', label: 'Thống kê' },
              { key: 'supplement', label: 'Bổ trợ' },
            ] as const).map(({ key, label }) => (
              <button key={key} data-tour={`hd-tab:${key}`} role="tab" aria-selected={filter === key} className={`btn btn-sm${filter === key ? ' active' : ''}`}
                style={key === 'flagged' && flaggedCount > 0 && filter !== 'flagged' ? { color: '#B04A2A' } : undefined}
                onClick={(e) => { setFilter(key); e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }); }}>
                {label}
              </button>
            ))}
          </div>
          <div className="hd-actions">
          <button className="btn btn-primary btn-sm" data-tour="hd-proxy" onClick={() => setProxy({ open: true, start: null })} disabled={roster.length === 0}
            title="Thu bài trên lớp: chụp ảnh / chọn file rồi nộp hộ từng em, không cần đăng nhập tài khoản học sinh">
            <Camera size={14} /> Nộp hộ
          </button>
          <button className="btn btn-secondary btn-sm" data-tour="hd-classpdf" onClick={() => setClassPdfOpen(true)} disabled={roster.length === 0}
            title="Nộp bài cả lớp từ 1 file PDF quét liền: AI tự đọc tên và chia cho từng học sinh">
            <FileStack size={14} /> Nộp cả lớp (PDF)
          </button>
          {/* Bài cả lớp → 1 file PDF: ảnh xoay đúng chiều, trang đúng thứ tự, bài đã chấm trên ảnh dùng bản có nét bút đỏ */}
          <button className="btn btn-secondary btn-sm" data-tour="hd-pdf" onClick={() => downloadPdf('class')} disabled={submittedCount === 0 || pdfBusy !== null}
            title="Tải bài làm cả lớp thành 1 file PDF (bài đã chấm trên ảnh lấy bản có nét chấm; mỗi học sinh 1 mục trong mục lục)">
            {pdfBusy === 'class' ? <Loader2 size={14} className="spin" /> : <FileDown size={14} />} Tải PDF
          </button>
          <button className="btn btn-success btn-sm" data-tour="hd-excel" onClick={exportExcel} disabled={roster.length === 0} title="Xuất bảng điểm cả lớp ra Excel">
            <Download size={14} /> Xuất Excel
          </button>
          </div>
        </div>
      </div>
      {/* Mục "Nhận xét": tổng quan điểm, phổ điểm, nhận xét ngắn từng học sinh — thay cho bảng danh sách */}
      {filter === 'review' ? (
        <div style={{ marginTop: 12 }}><HomeworkReport hw={hw} roster={roster} /></div>
      ) : filter === 'stats' ? (
        <div style={{ marginTop: 12 }}><HomeworkStats hw={hw} roster={roster} /></div>
      ) : filter === 'supplement' ? (
        <div style={{ marginTop: 12 }}><SupplementPanel homeworkId={hw.id} /></div>
      ) : (
      <div className="table-wrap table-cards" style={{ marginTop: 12 }}>
        <table className="hd-table">
          <thead>
            <tr>
              <th>Học sinh</th>
              <th>Trạng thái</th>
              <th>Thời gian nộp</th>
              <th>Số lần nộp</th>
              <th>File bài</th>
              <th>Điểm</th>
              <th>Chấm bởi</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {visibleRoster.map((s: any, i: number) => {
              const submitted = !!s.submission_id;
              const sc = submitted && s.score !== null ? scoreColor(s.score, hw.max_score) : null;
              const fileUrls = submitted ? submissionFileUrls(s) : [];
              return (
                <tr key={s.student_id} data-tour={i === 0 ? 'hd-row' : undefined}>
                  <td className="hd-name tc-l"><strong>{s.full_name}</strong><div style={{ fontSize: '0.78rem', color: '#86868B' }}>{s.username}</div></td>
                  <td className="hd-c3 tc-l">
                    {submitted
                      ? <>
                          <span className="badge badge-green"><CheckCircle size={10} style={{ marginRight: 4 }} />Đã nộp</span>
                          {s.submitted_by && <div style={{ fontSize: '0.72rem', color: '#6E5A94', marginTop: 4 }}>GV nộp hộ</div>}
                          {s.integrity_status === 'flagged' && (
                            <div style={{ marginTop: 4 }}>
                              {!s.integrity_reviewed_at ? (
                                <button
                                  type="button"
                                  className="badge"
                                  onClick={() => setIntegritySub(s)}
                                  title={s.integrity_reason || 'Bấm để xem chi tiết'}
                                  style={{
                                    background: '#FBEAE4',
                                    color: '#B04A2A',
                                    border: '1px solid rgba(176, 74, 42, 0.25)',
                                    gap: 4,
                                    cursor: 'pointer',
                                    fontFamily: 'inherit',
                                  }}
                                >
                                  <ShieldAlert size={11} />
                                  {integrityKindLabel(s.integrity_kind)}
                                  {typeof s.integrity_confidence === 'number' ? ` · ${Math.round(s.integrity_confidence * 100)}%` : ''}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="badge badge-gray"
                                  onClick={() => setIntegritySub(s)}
                                  title={s.integrity_reason || 'Đã xem xét'}
                                  style={{
                                    border: 'none',
                                    gap: 4,
                                    cursor: 'pointer',
                                    fontFamily: 'inherit',
                                    fontSize: '0.72rem',
                                  }}
                                >
                                  <ShieldCheck size={11} />
                                  Đã xem xét
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      : isOverdue
                        ? <span className="badge badge-red"><XCircle size={10} style={{ marginRight: 4 }} />Chưa nộp bài</span>
                        : <span className="badge badge-gray">Chưa nộp</span>}
                  </td>
                  <td className={submitted ? 'hd-c3 tc-r' : 'tc-hide'} style={{ fontSize: '0.82rem', color: '#6E6E73' }}>{submitted ? new Date(s.submitted_at).toLocaleString('vi-VN') : '—'}</td>
                  <td className={submitted ? 'hd-c4 tc-l' : 'tc-hide'} data-label="Số lần nộp:" style={{ fontSize: '0.82rem' }}>
                    {submitted ? `${s.submit_count || 1}${hw.max_attempts ? `/${hw.max_attempts}` : ''}` : '—'}
                  </td>
                  <td className={fileUrls.length > 0 || (submitted && s.structured_answers) ? 'hd-c5' : 'tc-hide'}>
                    {fileUrls.length > 0 ? (
                      <div className="hd-files">
                        {/* Đã chấm trên ảnh (bút đỏ AI / giáo viên) → nút chính mở bài chấm, bài gốc để nút phụ */}
                        {s.marked_files ? (
                          <>
                            <button className="btn btn-ghost btn-sm" style={{ color: '#C0281F' }} onClick={() => setViewFiles(markedFileUrls(s))} title="Xem bài đã chấm bút đỏ (học sinh thấy từ giờ mở đáp án)">
                              <PenLine size={13} /> Xem bài chấm
                            </button>
                            <button className="btn btn-ghost btn-sm" style={{ fontSize: '0.75rem', color: '#6E6E73' }} onClick={() => setViewFiles(fileUrls)} title="Xem bài làm gốc chưa có nét chấm">
                              <Eye size={12} /> Bài gốc{fileUrls.length > 1 ? ` (${fileUrls.length})` : ''}
                            </button>
                          </>
                        ) : (
                          <button className="btn btn-ghost btn-sm" onClick={() => setViewFiles(fileUrls)}>
                            <Eye size={13} /> Xem{fileUrls.length > 1 ? ` (${fileUrls.length})` : ''}
                          </button>
                        )}
                      </div>
                    ) : submitted && s.structured_answers ? (
                      <span style={{ fontSize: '0.78rem', color: '#6E5A94' }}>Đã làm bài</span>
                    ) : '—'}
                  </td>
                  <td className="hd-c2 tc-r">
                    {submitted ? (
                      s.score !== null ? (
                        <span style={{ background: sc?.bg, color: sc?.color, padding: '3px 10px', borderRadius: 99, fontWeight: 700, fontSize: '0.88rem' }}>
                          {s.score}/{hw.max_score}
                        </span>
                      ) : (s.grading_status === 'pending' || s.grading_status === 'grading') ? (
                        <span style={{ color: '#2F6F82', fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Bot size={12} /> Đang chấm...
                        </span>
                      ) : s.grading_status === 'failed' ? (
                        <span style={{ color: '#B04A2A', fontSize: '0.82rem' }}>Chấm lỗi</span>
                      ) : <span style={{ color: '#C7C7CC' }}>Chưa chấm</span>
                    ) : isOverdue ? (
                      // Quá hạn không nộp → 0 điểm (khớp cách tính điểm TB & xếp hạng)
                      <span style={{ background: '#F8E6DF', color: '#B04A2A', padding: '3px 10px', borderRadius: 99, fontWeight: 700, fontSize: '0.88rem' }}>
                        0/{hw.max_score}
                      </span>
                    ) : <span style={{ color: '#C7C7CC' }}>—</span>}
                  </td>
                  <td className={submitted && s.score !== null ? 'hd-c4 tc-r' : 'tc-hide'} data-label="Chấm bởi">
                    {submitted
                      ? (s.graded_by_ai ? <span className="badge badge-purple"><Bot size={10} style={{ marginRight: 4 }} />AI</span> : s.score !== null ? <span className="badge badge-blue">Thủ công</span> : '—')
                      : '—'}
                  </td>
                  <td className={submitted ? 'hd-c6 tc-full' : 'hd-c3 tc-r'}>
                    {submitted ? (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-secondary btn-sm" onClick={() => openGrade({ ...s, id: s.submission_id })}>
                          <Star size={13} /> {s.score !== null ? 'Sửa điểm' : 'Chấm'}
                        </button>
                        {aiGradable && (fileUrls.length > 0 || s.structured_answers) && (
                          <button className="btn btn-ghost btn-sm" onClick={() => regrade(s.submission_id)} disabled={regrading === s.submission_id} title="Chấm lại bằng AI">
                            <Bot size={13} style={{ color: '#6E5A94' }} />
                            {regrading === s.submission_id ? '...' : 'AI'}
                          </button>
                        )}
                        <button className="btn btn-ghost btn-sm" onClick={() => setProxy({ open: true, start: s.student_id })} title="Nộp lại hộ (thay bài đã nộp)" aria-label={`Nộp lại hộ ${s.full_name}`}>
                          <Camera size={13} />
                        </button>
                      </div>
                    ) : (
                      <button className="btn btn-secondary btn-sm" onClick={() => setProxy({ open: true, start: s.student_id })} title="Chụp ảnh / chọn file bài làm và nộp hộ em này">
                        <Camera size={13} /> Nộp hộ
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {roster.length === 0 && (
              <tr className="tc-note"><td colSpan={8} style={{ textAlign: 'center', color: '#86868B', padding: '2rem' }}>Lớp chưa có học sinh</td></tr>
            )}
            {roster.length > 0 && visibleRoster.length === 0 && (
              <tr className="tc-note"><td colSpan={8} style={{ textAlign: 'center', color: '#86868B', padding: '2rem' }}>Không có học sinh nào trong nhóm lọc này</td></tr>
            )}
          </tbody>
        </table>
      </div>
      )}

      {/* Grade Modal */}
      <Modal open={gradeModal} onClose={() => setGradeModal(false)} title={`Chấm điểm: ${grading?.full_name}`}
        footer={<><button className="btn btn-ghost" onClick={() => setGradeModal(false)}>Hủy</button><button className="btn btn-primary" onClick={saveGrade} disabled={loading}>Lưu điểm</button></>}>
        <div className="form-group">
          <label className="label">Điểm (tối đa {hw.max_score})</label>
          <input className="input" type="number" min={0} max={hw.max_score} step={0.5} value={gradeForm.score} onChange={(e) => setGradeForm({ ...gradeForm, score: e.target.value })} />
        </div>
        <div className="form-group">
          <label className="label">Nhận xét</label>
          <textarea className="input" rows={4} placeholder="Nhận xét về bài làm..." value={gradeForm.feedback} onChange={(e) => setGradeForm({ ...gradeForm, feedback: e.target.value })} />
        </div>
        {grading && submissionFileUrls(grading).length > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {/* Chấm thẳng lên ảnh bài làm như chấm giấy — học sinh thấy bài đã chấm từ giờ mở đáp án */}
            <button className="btn btn-sm" style={{ background: '#C0281F', color: '#fff' }} onClick={() => setMarking(true)}>
              <PenLine size={13} /> {grading.marked_files ? 'Sửa bài chấm trên ảnh' : 'Chấm trên bài làm'}
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => setViewFiles(submissionFileUrls(grading))}>
              <Eye size={13} /> Xem bài nộp{submissionFileUrls(grading).length > 1 ? ` (${submissionFileUrls(grading).length})` : ''}
            </button>
            {grading.marked_files && (
              <button className="btn btn-ghost btn-sm" onClick={() => setViewFiles(markedFileUrls(grading))}>
                <Eye size={13} /> Xem bài đã chấm
              </button>
            )}
          </div>
        )}
        {grading?.structured_answers && <StructuredAnswerReview partsConfig={hw.parts_config} structuredAnswers={grading.structured_answers} />}
        {grading?.grading_details && <GradingDetails details={grading.grading_details} />}
      </Modal>

      {marking && grading && (
        <MarkSubmissionEditor submissionId={grading.id} files={submissionFileUrls(grading)} studentName={grading.full_name}
          maxScore={hw.max_score} score={String(gradeForm.score ?? '')} feedback={gradeForm.feedback}
          onClose={() => setMarking(false)}
          onSaved={(r) => {
            setMarking(false);
            setGradeForm((f) => ({ score: r.score !== null && r.score !== undefined ? String(r.score) : f.score, feedback: r.feedback ?? f.feedback }));
            setGrading((g: any) => (g ? { ...g, marked_files: r.marked ? '["_"]' : null } : g));
            fetchHw();
          }} />
      )}

      <ProxySubmitModal open={proxy.open} homeworkId={hw.id} roster={roster} startStudentId={proxy.start}
        onClose={() => setProxy({ open: false, start: null })} onSubmitted={fetchHw} />

      <ClassPdfSubmitModal open={classPdfOpen} homeworkId={hw.id}
        onClose={() => setClassPdfOpen(false)} onDone={fetchHw} />

      {/* Integrity Review Modal */}
      <Modal
        open={!!integritySub}
        onClose={() => setIntegritySub(null)}
        title={`Kiểm tra bài nộp: ${integritySub?.full_name || ''}`}
        footer={integritySub && (
          <>
            {submissionFileUrls(integritySub).length > 0 && (
              <button
                className="btn btn-secondary"
                onClick={() => setViewFiles(submissionFileUrls(integritySub))}
              >
                <Eye size={14} /> Xem bài nộp
              </button>
            )}
            {!integritySub.integrity_reviewed_at ? (
              <button
                className="btn btn-primary"
                onClick={() => markIntegrityReviewed(integritySub.submission_id, true)}
                disabled={integrityBusy}
              >
                <ShieldCheck size={14} /> Đã xem / Không vấn đề
              </button>
            ) : (
              <button
                className="btn btn-ghost"
                onClick={() => markIntegrityReviewed(integritySub.submission_id, false)}
                disabled={integrityBusy}
              >
                Bỏ đánh dấu đã xem
              </button>
            )}
          </>
        )}
      >
        {integritySub && (() => {
          const flaggedPages = parseIntegrityDetails(integritySub.integrity_details);
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <span
                  className="badge"
                  style={{ background: '#FBEAE4', color: '#B04A2A', gap: 4, fontSize: '0.82rem', padding: '4px 10px' }}
                >
                  <ShieldAlert size={13} />
                  {integrityKindLabel(integritySub.integrity_kind)}
                </span>
                {typeof integritySub.integrity_confidence === 'number' && (
                  <span style={{ fontSize: '0.86rem', color: '#6E6E73' }}>
                    Mức tin cậy: <strong style={{ color: '#1D1D1F' }}>{Math.round(integritySub.integrity_confidence * 100)}%</strong>
                  </span>
                )}
                {integritySub.integrity_reviewed_at && (
                  <span className="badge badge-gray" style={{ gap: 4 }}>
                    <ShieldCheck size={11} />
                    Đã xem xét
                  </span>
                )}
              </div>

              {integritySub.integrity_reason && (
                <div style={{ fontSize: '0.9rem', lineHeight: 1.5, color: '#1D1D1F' }}>
                  <div style={{ fontSize: '0.78rem', fontWeight: 600, color: '#6E6E73', marginBottom: 4 }}>Lý do</div>
                  <div>{integritySub.integrity_reason}</div>
                </div>
              )}

              {flaggedPages.length > 0 && (
                <div>
                  <div style={{ fontSize: '0.78rem', fontWeight: 600, color: '#6E6E73', marginBottom: 6 }}>
                    Chi tiết theo trang
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {flaggedPages.map((d: any, idx: number) => {
                      const srcLabel = d.source === 'metadata' ? 'siêu dữ liệu ảnh' : d.source === 'ai' ? 'AI' : d.source;
                      return (
                        <div
                          key={`${d.page ?? idx}-${d.file ?? ''}`}
                          style={{
                            padding: '8px 10px',
                            borderRadius: 10,
                            background: '#FAFAFC',
                            border: '1px solid #ECECF0',
                            fontSize: '0.85rem',
                            lineHeight: 1.45,
                          }}
                        >
                          <strong>Trang {d.page ?? idx + 1}</strong>
                          {' — '}
                          {integrityKindLabel(d.kind)}
                          {typeof d.confidence === 'number' ? ` · ${Math.round(d.confidence * 100)}%` : ''}
                          {d.reason ? ` — ${d.reason}` : ''}
                          {srcLabel && (
                            <span style={{ color: '#6E6E73', marginLeft: 6, fontSize: '0.78rem' }}>
                              (nguồn: {srcLabel})
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div
                style={{
                  fontSize: '0.8rem',
                  color: '#6E6E73',
                  background: '#F5F5F7',
                  borderRadius: 10,
                  padding: '8px 10px',
                  lineHeight: 1.45,
                }}
              >
                Hệ thống chỉ đánh dấu để thầy cô xem xét, không tự trừ điểm hay từ chối bài.
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* File Viewer Modal */}
      {viewFiles && <FileViewer files={viewFiles} onClose={() => setViewFiles(null)} />}
    </div>
  );
}
