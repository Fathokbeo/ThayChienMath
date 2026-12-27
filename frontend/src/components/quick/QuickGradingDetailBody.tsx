import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import {
  AlertTriangle, ArrowLeft, Check, Crown, Download, FileText, ImagePlus, KeyRound,
  Loader2, Lock, Pencil, RefreshCw, Search, Sparkles, X,
} from 'lucide-react';
import api from '../../lib/api';
import type { NoteScope } from '../../lib/aiCommand';
import { IS_NATIVE, saveWorkbook } from '../../lib/native';
import AiCommandBox from '../AiCommandBox';
import { EmptyState } from '../ui';
import { toast } from '../Toast';
import FileViewer from '../FileViewer';
import HomeworkReport from '../HomeworkReport';
import HomeworkStats from '../HomeworkStats';
import Modal from '../Modal';
import MarkSubmissionEditor from '../MarkSubmissionEditor';
import AllPapersViewer from './AllPapersViewer';
import SubmissionRow from './SubmissionRow';
import MovePagesModal from './MovePagesModal';
import UploadPanel from './UploadPanel';
import {
  errMsg, fmtDate, fmtScore, foldText, isQuotaError, isUngraded, needsReview, trialFile,
  type QuickBatchDetail, type QuickSubmission,
} from './shared';

type FilterMode = 'all' | 'review' | 'ungraded' | 'feedback' | 'stats';
type SortMode = 'name' | 'score';

type Props = {
  batchId: number;
  base: string;
  isTrial?: boolean;
  onQuotaChange?: () => void;
  onOpenVip?: () => void;
  vipRefreshTick?: number;
};

// Phần thân trang kết quả chi tiết 1 đợt Chấm nhanh (dùng chung cho giáo viên và Chấm thử)
export default function QuickGradingDetailBody({
  batchId, base, isTrial = false, onQuotaChange, onOpenVip, vipRefreshTick = 0,
}: Props) {
  const validId = Number.isFinite(batchId) && batchId > 0;

  const [batch, setBatch] = useState<QuickBatchDetail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [offline, setOffline] = useState(false);

  // Sửa tên đợt
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);

  // Sửa câu lệnh cho AI
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteScope, setNoteScope] = useState<NoteScope>('this');
  const [savingNote, setSavingNote] = useState(false);

  // Tìm kiếm, lọc, sắp xếp
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [sort, setSort] = useState<SortMode>('name');
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  // Hộp thoại phụ
  const [viewing, setViewing] = useState<{ files: string[]; graded: boolean } | null>(null);
  const [viewingAllPdf, setViewingAllPdf] = useState(false);
  const [marking, setMarking] = useState<QuickSubmission | null>(null);
  const [moving, setMoving] = useState<QuickSubmission | null>(null);
  const [addingPages, setAddingPages] = useState(false);

  // Trạng thái thao tác
  const [gradingAll, setGradingAll] = useState(false);
  const [regradingId, setRegradingId] = useState<number | null>(null);
  const [retryingSplit, setRetryingSplit] = useState(false);
  const prevPollingRef = useRef(false);

  // Chỉ 404 mới là "không tìm thấy". Rớt mạng thoáng qua thì giữ nguyên trang và tự thử lại (AI vẫn đang chấm ở máy chủ)
  const load = useCallback(async () => {
    if (!validId) return;
    try {
      const { data } = await api.get<QuickBatchDetail>(`/quick-grading/${batchId}`);
      setBatch(data);
      setOffline(false);
    } catch (e) {
      if (axios.isAxiosError(e) && e.response?.status === 404) setNotFound(true);
      else setOffline(true);
    }
  }, [batchId, validId]);

  useEffect(() => {
    const t = window.setTimeout(load, 0);
    return () => window.clearTimeout(t);
  }, [load, vipRefreshTick]);

  const isSplitting = batch?.split_status === 'splitting';
  const isPolling = Boolean(batch && (batch.split_status === 'splitting' || batch.active_count > 0));

  // Tự tải lại mỗi 4 giây khi đang chia bài, có bài đang chấm hoặc vừa rớt mạng; dừng xong thì cập nhật lại lượt ở thanh đầu trang
  useEffect(() => {
    if (prevPollingRef.current && !isPolling) {
      onQuotaChange?.();
    }
    prevPollingRef.current = isPolling;
    if ((!isPolling && !offline) || notFound) return;
    const t = window.setInterval(() => { load(); }, 4000);
    return () => window.clearInterval(t);
  }, [isPolling, offline, notFound, load, onQuotaChange]);

  // Số lượt còn lại đổi (bắt đầu chấm, AI lỗi được hoàn…) → cập nhật ô đếm lượt ở đầu trang Chấm thử
  const remainingNow = batch?.quota?.remaining;
  useEffect(() => { if (remainingNow != null) onQuotaChange?.(); }, [remainingNow, onQuotaChange]);

  const { normalSubs, lockedSubs } = useMemo(() => {
    const subs = batch?.submissions || [];
    const locked: QuickSubmission[] = [];
    const normal: QuickSubmission[] = [];
    for (const s of subs) {
      if (s.grading_status === 'quota') locked.push(s);
      else normal.push(s);
    }
    return { normalSubs: normal, lockedSubs: locked };
  }, [batch]);

  const stats = useMemo(() => {
    const scores = normalSubs.map((s) => s.score).filter((v): v is number => v != null);
    const highest = scores.length ? Math.max(...scores) : null;
    const lowest = scores.length ? Math.min(...scores) : null;
    const reviewCount = normalSubs.filter(needsReview).length;
    const ungradedNormal = normalSubs.filter(isUngraded).length;
    return { highest, lowest, reviewCount, ungradedNormal };
  }, [normalSubs]);

  const shown = useMemo(() => {
    const term = foldText(q.trim());
    const list = normalSubs.filter((s) => {
      if (filter === 'review' && !needsReview(s)) return false;
      if (filter === 'ungraded' && !isUngraded(s)) return false;
      if (term && !foldText(`${s.student_name} ${s.class_read || ''}`).includes(term)) return false;
      return true;
    });
    if (sort === 'score') {
      return [...list].sort((a, b) => {
        if (a.score == null && b.score == null) return 0;
        if (a.score == null) return 1;
        if (b.score == null) return -1;
        return b.score - a.score;
      });
    }
    return list;
  }, [normalSubs, q, filter, sort]);

  // Dữ liệu cho tab Nhận xét, Thống kê (giữ đúng thứ tự trong batch)
  const reportHw = useMemo(
    () => ({ title: batch?.title, max_score: batch?.max_score, created_at: batch?.created_at }),
    [batch],
  );
  const reportRoster = useMemo(
    () => (batch?.submissions || []).map((sub) => ({
      student_id: sub.student_id,
      full_name: sub.student_name,
      submission_id: sub.id,
      score: sub.score,
      feedback: sub.feedback,
      feedback_custom: sub.feedback_custom ?? null,
      grading_details: sub.grading_details,
    })),
    [batch],
  );

  const toggleExpand = (sid: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(sid)) next.delete(sid); else next.add(sid);
      return next;
    });
  };

  const saveTitle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!batch || !titleDraft.trim()) return;
    setSavingTitle(true);
    try {
      await api.put(`/quick-grading/${batch.id}`, { title: titleDraft.trim() });
      setBatch((prev) => (prev ? { ...prev, title: titleDraft.trim() } : prev));
      setEditingTitle(false);
      toast.success('Đã đổi tên đợt');
    } catch (err) {
      toast.error(errMsg(err, 'Không đổi được tên đợt'));
    } finally {
      setSavingTitle(false);
    }
  };

  const saveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!batch) return;
    setSavingNote(true);
    try {
      const note = noteDraft.trim();
      await api.put(`/quick-grading/${batch.id}`, { note, note_scope: noteScope });
      setBatch((prev) => (prev ? { ...prev, note: note || null } : prev));
      setEditingNote(false);
      toast.success(
        batch.graded_count > 0
          ? 'Đã lưu. Bấm Chấm lại ở bài cần chấm theo câu lệnh mới'
          : 'Đã lưu câu lệnh cho AI',
      );
    } catch (err) {
      toast.error(errMsg(err, 'Không lưu được câu lệnh'));
    } finally {
      setSavingNote(false);
    }
  };

  const retrySplit = async () => {
    if (!batch) return;
    setRetryingSplit(true);
    try {
      await api.post(`/quick-grading/${batch.id}/start`);
      toast.info('Đang chia bài lại…');
      await load();
    } catch (err) {
      if (isQuotaError(err)) {
        toast.error('Bạn đã dùng hết lượt chấm thử');
        if (!IS_NATIVE) onOpenVip?.();
      } else {
        toast.error(errMsg(err, 'Không bắt đầu chia bài được'));
      }
    } finally {
      setRetryingSplit(false);
    }
  };

  const gradeUngraded = async () => {
    if (!batch) return;
    setGradingAll(true);
    try {
      const { data } = await api.post<{ queued: number; locked?: number }>(`/quick-grading/${batch.id}/grade`, {});
      const locked = data.locked || 0;
      if (locked > 0) {
        toast.info(`Đã xếp hàng chấm ${data.queued} bài. Còn ${locked} bài chưa chấm do hết lượt.`);
      } else {
        toast.success(`Đã xếp hàng chấm ${data.queued} bài`);
      }
      onQuotaChange?.();
      await load();
    } catch (err) {
      if (isQuotaError(err)) {
        toast.error('Bạn đã dùng hết lượt chấm thử');
        if (!IS_NATIVE) onOpenVip?.();
      } else {
        toast.error(errMsg(err, 'Không xếp hàng chấm được'));
      }
    } finally {
      setGradingAll(false);
    }
  };

  const regradeOne = async (sub: QuickSubmission) => {
    if (!batch) return;
    // Tài khoản có hạn mức: chấm lại tốn 1 lượt → hỏi lại phòng bấm nhầm
    const left = batch.quota?.quota != null ? batch.quota.remaining ?? 0 : null;
    if (left != null && left > 0 && !window.confirm(`Chấm lại bài của "${sub.student_name}"?\nTốn 1 lượt chấm (đang còn ${left} lượt).`)) return;
    setRegradingId(sub.id);
    try {
      const { data } = await api.post<{ queued: number; locked?: number }>(`/quick-grading/${batch.id}/grade`, { ids: [sub.id] });
      if ((data.locked || 0) > 0 && data.queued === 0) {
        toast.error('Bạn đã dùng hết lượt chấm thử');
        if (!IS_NATIVE) onOpenVip?.();
      } else {
        toast.info(`Đang chấm lại bài của ${sub.student_name}`);
      }
      onQuotaChange?.();
      await load();
    } catch (err) {
      if (isQuotaError(err)) {
        toast.error('Bạn đã dùng hết lượt chấm thử');
        if (!IS_NATIVE) onOpenVip?.();
      } else {
        toast.error(errMsg(err, 'Không chấm lại được'));
      }
    } finally {
      setRegradingId(null);
    }
  };

  const renameSub = async (sub: QuickSubmission, fullName: string) => {
    try {
      const { data } = await api.put<QuickSubmission>(`/quick-grading/submissions/${sub.id}/name`, { full_name: fullName });
      setBatch((prev) => (prev ? {
        ...prev,
        submissions: prev.submissions.map((x) => (x.id === sub.id ? data : x)),
      } : prev));
      toast.success('Đã cập nhật tên học sinh');
    } catch (err) {
      toast.error(errMsg(err, 'Không đổi được tên'));
      throw err;
    }
  };

  const deleteSub = async (sub: QuickSubmission) => {
    if (!window.confirm(`Xóa bài của "${sub.student_name}"?`)) return;
    try {
      await api.delete(`/quick-grading/submissions/${sub.id}`);
      toast.success('Đã xóa bài làm');
      await load();
    } catch (err) {
      toast.error(errMsg(err, 'Không xóa được bài làm'));
    }
  };

  // Xuất Excel bảng điểm: STT, Họ tên, Lớp, Điểm, Nhận xét
  const exportExcel = async () => {
    if (!batch || batch.submissions.length === 0) {
      toast.error('Chưa có học sinh nào để xuất');
      return;
    }
    const XLSX = await import('xlsx');
    const header = ['STT', 'Họ tên', 'Lớp', 'Điểm', 'Nhận xét'];
    const rows = batch.submissions.map((s, idx) => [
      idx + 1,
      s.student_name,
      s.class_read || '',
      s.score != null ? s.score : (s.grading_status === 'quota' ? 'Chưa chấm (hết lượt)' : 'Chưa chấm'),
      s.feedback || '',
    ]);
    const aoa = [
      [batch.title],
      [`Thang điểm: ${batch.max_score}    Ngày tạo: ${fmtDate(batch.created_at)}`],
      [],
      header,
      ...rows,
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 6 }, { wch: 28 }, { wch: 12 }, { wch: 14 }, { wch: 60 }];
    ws['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 4 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: 4 } },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Bảng điểm');
    const safeTitle = (batch.title || 'cham-nhanh').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 80);
    await saveWorkbook(XLSX, wb, `Cham nhanh - ${safeTitle}.xlsx`);
    toast.success('Đã xuất file Excel');
  };

  if (!validId || notFound) {
    return (
      <div className="fade-in">
        <Link to={base} className="link" style={{ marginBottom: 14 }}>
          <ArrowLeft size={16} /> Quay lại Chấm nhanh
        </Link>
        <EmptyState title="Không tìm thấy đợt chấm" text="Đợt chấm này không tồn tại hoặc đã bị xóa." />
      </div>
    );
  }

  if (!batch) {
    return <div style={{ color: '#86868B', padding: '3rem 0', textAlign: 'center' }}>{offline ? 'Mất kết nối — đang thử lại…' : 'Đang tải…'}</div>;
  }

  const quotaInfo = batch.quota && batch.quota.quota != null ? batch.quota : null;
  const remainingQuota = quotaInfo ? (quotaInfo.remaining ?? 0) : null;
  const splitTotal = batch.split_total || 0;
  const splitDone = batch.split_done || 0;
  const splitPct = splitTotal > 0 ? Math.min(100, Math.round((splitDone / splitTotal) * 100)) : 0;
  const gradePct = batch.student_count > 0
    ? Math.min(100, Math.round((batch.graded_count / batch.student_count) * 100))
    : 0;

  return (
    <div className="fade-in quick-page">
      {/* Thanh quay lại + tiêu đề sửa được + file đề/đáp án */}
      <div className="quick-detail-top">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <Link to={base} className="btn btn-ghost btn-sm quick-back-btn">
            <ArrowLeft size={15} /> Danh sách đợt
          </Link>
        </div>

        {editingTitle ? (
          <form className="quick-title-form" onSubmit={saveTitle}>
            <input
              className="input"
              value={titleDraft}
              maxLength={120}
              autoFocus
              aria-label="Tên đợt chấm"
              onChange={(e) => setTitleDraft(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingTitle || !titleDraft.trim()}>
              <Check size={15} /> Lưu
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingTitle(false)}>
              <X size={15} /> Hủy
            </button>
          </form>
        ) : (
          <div className="quick-title-row">
            <h1 style={{ margin: 0 }}>{batch.title}</h1>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => { setTitleDraft(batch.title); setEditingTitle(true); }}
              data-tour="pg-qd-rename"
              aria-label="Đổi tên đợt"
            >
              <Pencil size={15} />
            </button>
          </div>
        )}

        <div className="quick-detail-meta">
          <span className="badge badge-gray">Thang {fmtScore(batch.max_score)} điểm</span>
          <a className="link" href={trialFile(batch.answer_file)} target="_blank" rel="noreferrer">
            <KeyRound size={14} /> {batch.answer_name || 'File đáp án'}
          </a>
          {batch.pdf_file && (
            <a className="link" href={trialFile(batch.pdf_file)} target="_blank" rel="noreferrer">
              <FileText size={14} /> {batch.pdf_name || 'File đề bài'}
            </a>
          )}
          <span style={{ color: '#86868B', fontSize: '0.84rem' }}>{fmtDate(batch.created_at)}</span>
        </div>

        {editingNote ? (
          <form className="quick-detail-note quick-note-form" onSubmit={saveNote}>
            <label htmlFor="quick-note-edit"><strong>Câu lệnh cho AI</strong></label>
            <AiCommandBox
              id="quick-note-edit"
              value={noteDraft}
              onChange={setNoteDraft}
              scope={noteScope}
              onScopeChange={setNoteScope}
              disabled={savingNote}
              rows={4}
              autoFocus
              hint={`Điểm đã chấm giữ nguyên. Muốn chấm theo câu lệnh mới thì bấm Chấm lại ở dòng của học sinh đó${quotaInfo ? ' (mỗi bài tính 1 lượt)' : ''}.`}
            />
            <div className="quick-note-actions">
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingNote}>
                <Check size={15} /> {savingNote ? 'Đang lưu…' : 'Lưu câu lệnh'}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingNote(false)}>
                <X size={15} /> Hủy
              </button>
            </div>
          </form>
        ) : batch.note ? (
          <div className="quick-detail-note quick-note-view">
            <span><strong>Câu lệnh cho AI:</strong> {batch.note}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setNoteDraft(batch.note || ''); setNoteScope('this'); setEditingNote(true); }}>
              <Pencil size={14} /> Sửa câu lệnh
            </button>
          </div>
        ) : (
          <button type="button" className="quick-note-toggle" onClick={() => { setNoteDraft(''); setNoteScope('this'); setEditingNote(true); }}>
            <Pencil size={14} /> Thêm câu lệnh cho AI
          </button>
        )}
      </div>

      {offline && <div className="quick-warn-banner" role="status"><AlertTriangle size={18} style={{ flexShrink: 0 }} /><span>Mất kết nối — đang tự thử lại. Bài vẫn được chấm tiếp trên máy chủ.</span></div>}

      {/* Cảnh báo AI đang tắt */}
      {!batch.ai_ready && (
        <div className="quick-warn-banner" role="alert">
          <AlertTriangle size={18} style={{ flexShrink: 0 }} />
          <span>AI đang tắt — không thể tự chia bài hoặc chấm tự động lúc này. Bạn vẫn có thể xem bài và chấm bút đỏ thủ công.</span>
        </div>
      )}

      {/* Thẻ tiến độ chia bài */}
      {isSplitting && (
        <div className="card quick-status-card" role="status" aria-live="polite">
          <div className="quick-progress-head">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
              <Loader2 size={17} style={{ animation: 'spin 0.8s linear infinite', color: '#1F5C68' }} />
              AI đang đọc tên và chia bài… {splitDone}/{splitTotal} trang
            </span>
            <strong>{splitPct}%</strong>
          </div>
          <div className="quick-bar">
            <span style={{ width: `${Math.max(4, splitPct)}%` }} />
          </div>
        </div>
      )}

      {/* Báo lỗi chia bài */}
      {batch.split_status === 'failed' && (
        <div className="quick-error-box" role="alert">
          <div>
            <strong>Chia bài gặp lỗi:</strong> {batch.split_error || 'Không xử lý được file đã tải.'}
          </div>
          {batch.pending_files > 0 && (
            <div className="quick-error-actions">
              <button type="button" className="btn btn-primary btn-sm" disabled={retryingSplit} onClick={retrySplit}>
                <RefreshCw size={14} /> Thử chia lại ({batch.pending_files} file chờ)
              </button>
            </div>
          )}
        </div>
      )}

      {/* Thanh tiến độ chấm */}
      {batch.active_count > 0 && (
        <div className="card quick-status-card" role="status" aria-live="polite">
          <div className="quick-progress-head">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
              <Loader2 size={17} style={{ animation: 'spin 0.8s linear infinite', color: '#B8673E' }} />
              Đã chấm {batch.graded_count}/{batch.student_count} bài (đang chấm {batch.active_count})
            </span>
            <strong>{gradePct}%</strong>
          </div>
          <div className="quick-bar">
            <span style={{ width: `${Math.max(4, gradePct)}%` }} />
          </div>
        </div>
      )}

      {/* Thẻ thống kê tóm tắt */}
      <div className="quick-stats-grid">
        <div className="quick-stat">
          <span className="quick-stat-label">{quotaInfo ? 'Đã chấm' : 'Học sinh'}</span>
          <strong className="quick-stat-val">
            {quotaInfo ? `${batch.graded_count}/${batch.student_count}` : batch.student_count}
          </strong>
        </div>
        <div className="quick-stat">
          <span className="quick-stat-label">Điểm TB</span>
          <strong className="quick-stat-val">{fmtScore(batch.avg_score)}</strong>
        </div>
        <div className="quick-stat">
          <span className="quick-stat-label">Cao nhất</span>
          <strong className="quick-stat-val" style={{ color: '#3A7D5C' }}>{fmtScore(stats.highest)}</strong>
        </div>
        <div className="quick-stat">
          <span className="quick-stat-label">Thấp nhất</span>
          <strong className="quick-stat-val" style={{ color: '#B04A2A' }}>{fmtScore(stats.lowest)}</strong>
        </div>
        <div className="quick-stat">
          <span className="quick-stat-label">Cần xem lại</span>
          <strong className="quick-stat-val" style={{ color: stats.reviewCount > 0 ? '#B8673E' : undefined }}>
            {stats.reviewCount}
          </strong>
        </div>
      </div>

      {/* Đầu bảng: tiêu đề + thanh tab lọc + nút thao tác (giống trang bài tập trong lớp) */}
      <div className="hd-head">
        <h2 className="section-title" style={{ margin: 0 }}>Danh sách học sinh</h2>
        <div className="hd-tools">
          <div className="hd-tabs" role="tablist" data-tour="pg-qd-tabs">
            {([
              { key: 'all', label: `Tất cả (${normalSubs.length})` },
              { key: 'review', label: `Cần xem lại (${stats.reviewCount})` },
              { key: 'ungraded', label: `Chưa chấm (${stats.ungradedNormal})` },
              { key: 'feedback', label: 'Nhận xét' },
              { key: 'stats', label: 'Thống kê' },
            ] as const).map(({ key, label }) => (
              <button
                key={key}
                type="button"
                role="tab"
                data-tour={`pg-qd-tab-${key}`}
                aria-selected={filter === key}
                className={`btn btn-sm${filter === key ? ' active' : ''}`}
                style={key === 'review' && stats.reviewCount > 0 && filter !== 'review' ? { color: '#B04A2A' } : undefined}
                onClick={(e) => {
                  setFilter(key);
                  e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="hd-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              data-tour="pg-qd-all-pdf"
              disabled={batch.submissions.length === 0}
              onClick={() => setViewingAllPdf(true)}
            >
              <FileText size={14} /> Xem tất cả bài
            </button>
            <button
              type="button"
              className="btn btn-success btn-sm"
              data-tour="pg-qd-excel"
              disabled={batch.submissions.length === 0}
              onClick={exportExcel}
            >
              <Download size={14} /> Xuất Excel
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={isSplitting}
              data-tour="pg-qd-add"
              onClick={() => setAddingPages(true)}
            >
              <ImagePlus size={14} /> Thêm ảnh bài làm
            </button>
            {stats.ungradedNormal > 0 && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={gradingAll || isSplitting}
                onClick={gradeUngraded}
              >
                <Sparkles size={14} /> Chấm {stats.ungradedNormal} bài chưa chấm
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Tìm kiếm + sắp xếp (ẩn ở tab Nhận xét, Thống kê) */}
      {filter !== 'feedback' && filter !== 'stats' && (
        <div className="quick-search-bar">
          <label className="hw-search quick-search">
            <Search size={15} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Tìm tên, lớp…"
              aria-label="Tìm theo tên hoặc lớp"
            />
          </label>
          <div className="segmented quick-sort-seg" aria-label="Sắp xếp">
            <button type="button" className={sort === 'name' ? 'active' : ''} onClick={() => setSort('name')}>Tên</button>
            <button type="button" className={sort === 'score' ? 'active' : ''} onClick={() => setSort('score')}>Điểm</button>
          </div>
        </div>
      )}

      {/* Tab "Nhận xét" / "Thống kê" cả đợt (dùng lại đúng khối của trang bài tập trong lớp) hoặc bảng học sinh */}
      {filter === 'feedback' ? (
        <HomeworkReport
          hw={reportHw}
          roster={reportRoster}
          brand="Chấm bài AI"
          emptyText="Chưa có học sinh"
        />
      ) : filter === 'stats' ? (
        <HomeworkStats hw={reportHw} roster={reportRoster} />
      ) : shown.length === 0 && (lockedSubs.length === 0 || normalSubs.length > 0) ? (
        <EmptyState
          title={batch.submissions.length === 0
            ? (isSplitting ? 'Đang chia bài theo học sinh…' : 'Chưa có bài làm nào')
            : 'Không có học sinh nào khớp bộ lọc'}
          text={batch.submissions.length === 0 && !isSplitting ? 'Bấm "Thêm ảnh bài làm" để tải ảnh bài làm của học sinh.' : undefined}
        />
      ) : shown.length > 0 ? (
        <div className="table-wrap table-cards" data-tour="pg-qd-table">
          <table className="hd-table quick-table">
            <thead>
              <tr>
                <th>Học sinh</th>
                <th>Trạng thái</th>
                <th>File bài</th>
                <th>Điểm</th>
                <th>Nhận xét</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((sub) => (
                <SubmissionRow
                  key={sub.id}
                  sub={sub}
                  maxScore={batch.max_score}
                  expanded={expanded.has(sub.id)}
                  onToggle={() => toggleExpand(sub.id)}
                  onView={(files) => setViewing({ files: files.map(trialFile), graded: batch.submissions.some((s) => s.marked_files === files) })}
                  onMark={() => setMarking(sub)}
                  onRename={(name) => renameSub(sub, name)}
                  onMove={() => setMoving(sub)}
                  onRegrade={() => regradeOne(sub)}
                  onDelete={() => deleteSub(sub)}
                  regrading={regradingId === sub.id}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* Thẻ khóa cuối danh sách cho các bài chưa chấm vì hết lượt */}
      {lockedSubs.length > 0 && (
        <div className="card quick-locked-card">
          <div className="quick-locked-head">
            <span className="quick-locked-icon"><Lock size={18} /></span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="quick-locked-title">
                {batch.active_count > 0 ? 'Đang chấm' : 'Đã chấm'} {normalSubs.length} học sinh theo số lượt còn lại. Còn {lockedSubs.length} học sinh chưa chấm
              </div>
              {IS_NATIVE && (
                <div className="quick-locked-note">Liên hệ trung tâm để có thêm lượt.</div>
              )}
            </div>
          </div>

          <div className="quick-locked-names">
            {lockedSubs.map((s) => (
              <span key={s.id} className="quick-locked-chip">
                {s.student_name}{s.class_read ? ` (${s.class_read})` : ''}
              </span>
            ))}
          </div>

          <div className="quick-locked-actions">
            {!IS_NATIVE && onOpenVip && (remainingQuota ?? 0) < lockedSubs.length && (
              <button type="button" className="btn vip-btn" onClick={onOpenVip}>
                <Crown size={15} /> {quotaInfo?.vip ? 'Mua thêm lượt chấm' : 'Nâng cấp VIP để chấm tiếp'}
              </button>
            )}
            {(remainingQuota == null || remainingQuota > 0) && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={gradingAll || isSplitting}
                onClick={gradeUngraded}
              >
                <Sparkles size={15} /> Chấm tiếp {lockedSubs.length} học sinh
              </button>
            )}
          </div>
        </div>
      )}

      {/* Xem bài chấm / bài gốc */}
      {viewing && <FileViewer files={viewing.files} graded={viewing.graded} onClose={() => setViewing(null)} />}

      {/* Xem file PDF gộp bài của cả đợt */}
      {viewingAllPdf && (
        <AllPapersViewer batchId={batch.id} title={batch.title} graded={batch.submissions.some((s) => s.marked_files.length > 0)} onClose={() => setViewingAllPdf(false)} />
      )}

      {/* Chấm bút đỏ / sửa điểm */}
      {marking && (
        <MarkSubmissionEditor
          apiBase="/trial/submissions"
          submissionId={marking.id}
          files={marking.files.map(trialFile)}
          studentName={marking.student_name}
          maxScore={batch.max_score}
          score={marking.score != null ? String(marking.score) : ''}
          feedback={marking.feedback || ''}
          onClose={() => setMarking(null)}
          onSaved={() => {
            setMarking(null);
            load();
          }}
        />
      )}

      {/* Chuyển trang / gộp bài */}
      <MovePagesModal
        sub={moving}
        others={moving
          ? batch.submissions.filter((x) => x.id !== moving.id && x.grading_status !== 'queued' && x.grading_status !== 'grading')
          : []}
        onClose={() => setMoving(null)}
        onMoved={(updated) => setBatch(updated)}
      />

      {/* Thêm ảnh bài làm */}
      <Modal
        open={addingPages}
        onClose={() => setAddingPages(false)}
        title="Thêm ảnh bài làm"
        size="lg"
      >
        <UploadPanel
          batchId={batch.id}
          isTrial={isTrial}
          onDone={() => {
            setAddingPages(false);
            onQuotaChange?.();
            load();
          }}
          onQuotaExceeded={onOpenVip}
        />
      </Modal>
    </div>
  );
}
