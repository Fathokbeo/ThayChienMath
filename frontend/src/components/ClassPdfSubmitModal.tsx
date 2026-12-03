import { useEffect, useRef, useState } from 'react';
import api from '../lib/api';
import Modal from './Modal';
import { toast } from './Toast';
import { FileUp, Loader2, AlertTriangle, CheckCircle, Eye, X, RotateCcw } from 'lucide-react';

// Giáo viên nộp bài CẢ LỚP bằng 1 file PDF quét liền:
//  B1: Chọn 1 file PDF → tải lên (% tiến độ)
//  B2: Chờ AI đọc tên từng trang (hỏi lại mỗi 3 giây)
//  B3: Bảng duyệt đoạn bài làm (ảnh trang đầu, khoảng trang, tên AI đọc, ô chọn học sinh, cảnh báo) → Xác nhận & chấm

type Segment = {
  student_id: number | null;
  name_read: string;
  pages: number[];
  confidence: number;
};

type RosterItem = {
  id: number;
  student_id?: number;
  username: string;
  full_name: string;
};

type Step = 'pick' | 'uploading' | 'analyzing' | 'ready' | 'failed';

interface Props {
  open: boolean;
  homeworkId: number | string;
  onClose: () => void;
  onDone: () => void;
}

// Định dạng khoảng trang gọn: [3,4,5] → "Trang 3–5 (3 trang)", [2] → "Trang 2 (1 trang)"
function formatPages(pages: number[]): string {
  if (!pages.length) return '0 trang';
  if (pages.length === 1) return `Trang ${pages[0]} (1 trang)`;
  const contiguous = pages.every((p, i) => i === 0 || p === pages[i - 1] + 1);
  const range = contiguous ? `${pages[0]}–${pages[pages.length - 1]}` : pages.join(', ');
  return `Trang ${range} (${pages.length} trang)`;
}

export default function ClassPdfSubmitModal({ open, homeworkId, onClose, onDone }: Props) {
  const [step, setStep] = useState<Step>('pick');
  const [progress, setProgress] = useState(0);
  const [jobId, setJobId] = useState<string | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [roster, setRoster] = useState<RosterItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [confirming, setConfirming] = useState(false);
  // Bộ nhớ tạm URL ảnh trang tải qua API (có token) → thu hồi khi đóng modal
  const [pageUrls, setPageUrls] = useState<Record<number, string>>({});
  // Xem to các trang của 1 đoạn
  const [previewPages, setPreviewPages] = useState<number[] | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const urlsRef = useRef<Record<number, string>>({});
  const loadingPagesRef = useRef<Set<number>>(new Set());
  const jobIdRef = useRef<string | null>(null);

  useEffect(() => { jobIdRef.current = jobId; }, [jobId]);

  const revokeAllUrls = () => {
    Object.values(urlsRef.current).forEach((u) => URL.revokeObjectURL(u));
    urlsRef.current = {};
    loadingPagesRef.current.clear();
    setPageUrls({});
  };

  const resetState = () => {
    revokeAllUrls();
    setStep('pick');
    setProgress(0);
    setJobId(null);
    setPageCount(0);
    setSegments([]);
    setRoster([]);
    setErrorMsg('');
    setConfirming(false);
    setPreviewPages(null);
  };

  // Đóng modal khi chưa xác nhận → xóa job tạm trên server
  const cancelAndClose = () => {
    if (confirming) return;
    const id = jobIdRef.current;
    if (id) {
      api.delete(`/class-split/${id}`).catch(() => {});
    }
    resetState();
    onClose();
  };

  // Dọn tài nguyên khi component unmount hoặc đóng
  useEffect(() => {
    if (!open) {
      revokeAllUrls();
    }
    return () => { revokeAllUrls(); };
  }, [open]);

  // Tải ảnh 1 trang qua API có token → objectURL
  const loadPageImage = async (jid: string, pageNum: number) => {
    if (urlsRef.current[pageNum] || loadingPagesRef.current.has(pageNum)) return;
    loadingPagesRef.current.add(pageNum);
    try {
      const { data } = await api.get(`/class-split/${jid}/pages/${pageNum}`, { responseType: 'blob' });
      if (jobIdRef.current !== jid) return;
      const url = URL.createObjectURL(data);
      urlsRef.current[pageNum] = url;
      setPageUrls((prev) => ({ ...prev, [pageNum]: url }));
    } catch {
      /* bỏ qua nếu ảnh lỗi */
    } finally {
      loadingPagesRef.current.delete(pageNum);
    }
  };

  // Hỏi trạng thái mỗi 3 giây khi đang phân tích
  useEffect(() => {
    if (!open || step !== 'analyzing' || !jobId) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const { data } = await api.get(`/class-split/${jobId}`);
        if (cancelled) return;
        if (data.status === 'ready') {
          setPageCount(data.page_count || 0);
          setSegments(Array.isArray(data.segments) ? data.segments : []);
          setRoster(Array.isArray(data.roster) ? data.roster : []);
          setStep('ready');
        } else if (data.status === 'failed') {
          setErrorMsg(data.error || 'Phân tích PDF thất bại');
          setStep('failed');
        }
      } catch (err: any) {
        if (cancelled) return;
        setErrorMsg(err.response?.data?.message || 'Không kiểm tra được trạng thái phân tích');
        setStep('failed');
      }
    };
    const timer = setInterval(poll, 3000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [open, step, jobId]);

  // Khi vào bước duyệt: tải ảnh thu nhỏ trang đầu của từng đoạn
  useEffect(() => {
    if (step !== 'ready' || !jobId) return;
    segments.forEach((seg) => {
      if (seg.pages.length > 0) loadPageImage(jobId, seg.pages[0]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, jobId, segments]);

  // Khi mở xem to 1 đoạn: tải đủ mọi trang của đoạn đó
  useEffect(() => {
    if (!previewPages || !jobId) return;
    previewPages.forEach((p) => loadPageImage(jobId, p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewPages, jobId]);

  const handlePickFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
      toast.error('Vui lòng chọn file PDF');
      return;
    }
    setStep('uploading');
    setProgress(0);
    setErrorMsg('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const { data } = await api.post(`/homework/${homeworkId}/class-split`, fd, {
        onUploadProgress: (e) => {
          if (e.total) setProgress(Math.round((e.loaded / e.total) * 100));
        },
      });
      setJobId(data.job_id);
      setStep('analyzing');
    } catch (err: any) {
      setErrorMsg(err.response?.data?.message || 'Tải file PDF thất bại');
      setStep('failed');
    }
  };

  const retry = () => {
    if (jobIdRef.current) {
      api.delete(`/class-split/${jobIdRef.current}`).catch(() => {});
    }
    resetState();
  };

  const updateSegmentStudent = (idx: number, rawVal: string) => {
    const sid = rawVal === '' ? null : Number(rawVal);
    setSegments((prev) => prev.map((s, i) => (i === idx ? { ...s, student_id: sid } : s)));
  };

  // Đếm số đoạn gán cho mỗi học sinh (phát hiện trùng em ở nhiều đoạn)
  const studentCounts = new Map<number, number>();
  segments.forEach((s) => {
    if (s.student_id != null) studentCounts.set(s.student_id, (studentCounts.get(s.student_id) || 0) + 1);
  });

  const assignedSegments = segments.filter((s) => s.student_id != null && s.pages.length > 0);
  const assignedStudentIds = new Set(assignedSegments.map((s) => s.student_id as number));
  const missingStudents = roster.filter((s) => !assignedStudentIds.has(s.id));

  const confirm = async () => {
    if (!jobId || assignedSegments.length === 0) {
      toast.error('Cần chọn học sinh cho ít nhất 1 đoạn bài làm');
      return;
    }
    setConfirming(true);
    try {
      const assign = assignedSegments.map((s) => ({
        student_id: s.student_id,
        pages: s.pages,
      }));
      const { data } = await api.post(`/class-split/${jobId}/confirm`, { assign });
      toast.success(`Đã nộp bài cho ${data.created} học sinh, AI đang chấm`);
      jobIdRef.current = null;
      resetState();
      onDone();
      onClose();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Xác nhận nộp bài thất bại');
    } finally {
      setConfirming(false);
    }
  };

  const footer = step === 'ready' ? (
    <>
      <button className="btn btn-ghost" onClick={cancelAndClose} disabled={confirming}>Hủy</button>
      <button className="btn btn-primary" onClick={confirm} disabled={confirming || assignedSegments.length === 0}>
        {confirming ? <><Loader2 size={14} className="spin" /> Đang nộp…</> : `Xác nhận & chấm (${assignedStudentIds.size} học sinh)`}
      </button>
    </>
  ) : (
    <button className="btn btn-ghost" onClick={cancelAndClose} disabled={step === 'uploading'}>Đóng</button>
  );

  return (
    <>
      <Modal open={open} onClose={cancelAndClose} title="Nộp bài cả lớp (1 file PDF)" size={step === 'ready' ? 'xl' : 'lg'} footer={footer}>
        {step === 'pick' && (
          <div>
            <button type="button" className="proxy-pick-btn" style={{ width: '100%' }} onClick={() => fileRef.current?.click()}>
              <FileUp size={24} />
              <span>Chọn file PDF bài cả lớp</span>
              <small>1 file PDF quét liền bài của nhiều học sinh (tối đa 100MB)</small>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,.pdf"
              hidden
              onChange={(e) => { handlePickFile(e.target.files?.[0]); e.target.value = ''; }}
            />
            <p className="proxy-hint" style={{ marginTop: 12 }}>
              AI sẽ tự đọc họ tên trên từng trang và chia thành bài của từng học sinh trong lớp. Bạn được xem lại và chỉnh sửa trước khi xác nhận nộp.
            </p>
          </div>
        )}

        {step === 'uploading' && (
          <div style={{ textAlign: 'center', padding: '2rem 1rem' }}>
            <Loader2 size={28} className="spin" style={{ color: '#2F6F82', marginBottom: 10 }} />
            <div style={{ fontWeight: 600, marginBottom: 8 }}>Đang tải file PDF lên… {progress}%</div>
            <div style={{ height: 8, background: '#E5E5EA', borderRadius: 99, overflow: 'hidden', maxWidth: 320, margin: '0 auto' }}>
              <div style={{ height: '100%', width: `${progress}%`, background: '#2F6F82', transition: 'width 0.2s' }} />
            </div>
          </div>
        )}

        {step === 'analyzing' && (
          <div style={{ textAlign: 'center', padding: '2rem 1rem' }}>
            <Loader2 size={30} className="spin" style={{ color: '#6E5A94', marginBottom: 10 }} />
            <div style={{ fontWeight: 600, fontSize: '1rem', marginBottom: 4 }}>AI đang đọc tên từng trang…</div>
            <div style={{ fontSize: '0.85rem', color: '#6E6E73' }}>
              Quá trình này có thể mất vài chục giây tùy số trang. Vui lòng giữ cửa sổ này mở.
            </div>
          </div>
        )}

        {step === 'failed' && (
          <div style={{ textAlign: 'center', padding: '1.5rem 1rem' }}>
            <div className="proxy-warn" style={{ textAlign: 'left', marginBottom: 14 }}>
              <AlertTriangle size={18} style={{ flexShrink: 0 }} />
              <span>{errorMsg || 'Có lỗi xảy ra khi xử lý file PDF'}</span>
            </div>
            <button type="button" className="btn btn-primary" onClick={retry}>
              <RotateCcw size={14} /> Thử lại
            </button>
          </div>
        )}

        {step === 'ready' && (
          <div>
            <div className="proxy-count" style={{ marginBottom: 10 }}>
              <CheckCircle size={14} />
              <span>
                Đã tách <strong>{pageCount} trang</strong> thành <strong>{segments.length} đoạn</strong> · đã gán <strong>{assignedStudentIds.size}/{roster.length}</strong> học sinh
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: '55vh', overflowY: 'auto', paddingRight: 2 }}>
              {segments.map((seg, idx) => {
                const firstPage = seg.pages[0];
                const thumbUrl = firstPage ? pageUrls[firstPage] : undefined;
                const isLowConf = seg.confidence < 0.7;
                const isUnassigned = seg.student_id == null;
                const isDup = seg.student_id != null && (studentCounts.get(seg.student_id) || 0) > 1;
                const warnReasons: string[] = [];
                if (isUnassigned) warnReasons.push('Chưa chọn học sinh (sẽ bỏ qua)');
                if (isDup) warnReasons.push('Trùng học sinh ở nhiều đoạn (sẽ gộp trang)');
                if (isLowConf) warnReasons.push(`Độ tin cậy thấp (${Math.round(seg.confidence * 100)}%)`);
                const hasWarn = warnReasons.length > 0;

                return (
                  <div
                    key={idx}
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 12,
                      alignItems: 'center',
                      padding: 10,
                      borderRadius: 10,
                      border: `1px solid ${hasWarn ? '#E8B84B' : '#E5E5EA'}`,
                      background: hasWarn ? '#FFFDF4' : '#FAFAFB',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewPages(seg.pages)}
                      title="Bấm để xem to các trang của đoạn này"
                      style={{
                        position: 'relative',
                        width: 68,
                        height: 90,
                        flexShrink: 0,
                        borderRadius: 6,
                        overflow: 'hidden',
                        border: '1px solid #D1D1D6',
                        background: '#F2F2F7',
                        padding: 0,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {thumbUrl ? (
                        <img src={thumbUrl} alt={`Trang ${firstPage}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      ) : (
                        <Loader2 size={16} className="spin" style={{ color: '#86868B' }} />
                      )}
                      <span
                        style={{
                          position: 'absolute',
                          bottom: 2,
                          right: 2,
                          background: 'rgba(0,0,0,0.65)',
                          color: '#fff',
                          borderRadius: 4,
                          padding: '1px 4px',
                          fontSize: '0.68rem',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 2,
                        }}
                      >
                        <Eye size={10} /> {seg.pages.length}
                      </span>
                    </button>

                    <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{formatPages(seg.pages)}</div>
                      <div style={{ fontSize: '0.82rem', color: '#6E6E73', marginTop: 2 }}>
                        AI đọc: <strong>{seg.name_read || '(không rõ)'}</strong>
                      </div>
                      {hasWarn && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 5, fontSize: '0.78rem', color: '#9A6700' }}>
                          <AlertTriangle size={13} style={{ flexShrink: 0 }} />
                          <span>{warnReasons.join(' · ')}</span>
                        </div>
                      )}
                    </div>

                    <div style={{ flex: '1 1 210px', minWidth: 180 }}>
                      <select
                        className="input"
                        value={seg.student_id ?? ''}
                        onChange={(e) => updateSegmentStudent(idx, e.target.value)}
                        disabled={confirming}
                        aria-label={`Chọn học sinh cho ${formatPages(seg.pages)}`}
                      >
                        <option value="">— Bỏ qua —</option>
                        {roster.map((s) => (
                          <option key={s.id} value={s.id}>{s.full_name} ({s.username})</option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>

            {missingStudents.length > 0 && (
              <div style={{ marginTop: 12, padding: '10px 12px', borderRadius: 8, background: '#F5F5F7', fontSize: '0.82rem', color: '#555' }}>
                <strong>Học sinh chưa có bài ({missingStudents.length}):</strong>{' '}
                {missingStudents.map((s) => s.full_name).join(', ')}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Xem to các trang của 1 đoạn */}
      {previewPages && (
        <div
          className="modal-overlay"
          style={{ zIndex: 1100 }}
          onClick={(e) => { if (e.target === e.currentTarget) setPreviewPages(null); }}
        >
          <div className="modal modal-xl" style={{ maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}>
            <div className="modal-header">
              <span className="modal-title">Xem trước: {formatPages(previewPages)}</span>
              <button className="modal-close" onClick={() => setPreviewPages(null)} aria-label="Đóng xem trước">
                <X size={18} />
              </button>
            </div>
            <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14, padding: '4px 0' }}>
              {previewPages.map((p) => (
                <div key={p} style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '0.82rem', color: '#6E6E73', marginBottom: 4 }}>Trang {p}</div>
                  {pageUrls[p] ? (
                    <img
                      src={pageUrls[p]}
                      alt={`Trang ${p}`}
                      style={{ maxWidth: '100%', borderRadius: 6, border: '1px solid #E5E5EA' }}
                    />
                  ) : (
                    <div style={{ padding: '2rem', color: '#86868B' }}>
                      <Loader2 size={20} className="spin" />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
