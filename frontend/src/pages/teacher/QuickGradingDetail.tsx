import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, Check, Download, FileText, ImagePlus, KeyRound,
  Loader2, Pencil, RefreshCw, Search, Sparkles, X,
} from 'lucide-react';
import api from '../../lib/api';
import { saveWorkbook } from '../../lib/native';
import { EmptyState } from '../../components/ui';
import { toast } from '../../components/Toast';
import FileViewer from '../../components/FileViewer';
import Modal from '../../components/Modal';
import MarkSubmissionEditor from '../../components/MarkSubmissionEditor';
import SubmissionCard from '../../components/quick/SubmissionCard';
import MovePagesModal from '../../components/quick/MovePagesModal';
import UploadPanel from '../../components/quick/UploadPanel';
import {
  errMsg, fmtDate, fmtScore, foldText, isUngraded, needsReview, trialFile,
  type QuickBatchDetail, type QuickSubmission,
} from '../../components/quick/shared';

type FilterMode = 'all' | 'review' | 'ungraded';
type SortMode = 'name' | 'score';

// Trang kết quả chi tiết của 1 đợt Chấm nhanh (/teacher/homework/cham-nhanh/:id)
export default function QuickGradingDetail() {
  const { id } = useParams<{ id: string }>();
  const batchId = Number(id);

  const [batch, setBatch] = useState<QuickBatchDetail | null>(null);
  const [notFound, setNotFound] = useState(false);

  // Sửa tên đợt
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);

  // Tìm kiếm, lọc, sắp xếp
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [sort, setSort] = useState<SortMode>('name');
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  // Hộp thoại phụ
  const [viewing, setViewing] = useState<string[] | null>(null);
  const [marking, setMarking] = useState<QuickSubmission | null>(null);
  const [moving, setMoving] = useState<QuickSubmission | null>(null);
  const [addingPages, setAddingPages] = useState(false);

  // Trạng thái thao tác
  const [gradingAll, setGradingAll] = useState(false);
  const [regradingId, setRegradingId] = useState<number | null>(null);
  const [retryingSplit, setRetryingSplit] = useState(false);

  const validId = Number.isFinite(batchId) && batchId > 0;

  const load = useCallback(async (silent = false) => {
    if (!validId) return;
    try {
      const { data } = await api.get<QuickBatchDetail>(`/quick-grading/${batchId}`);
      setBatch(data);
      setNotFound(false);
    } catch (e) {
      if (!silent) toast.error(errMsg(e, 'Không tải được đợt chấm nhanh'));
      setNotFound((prev) => prev || !batch);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchId, validId]);

  useEffect(() => {
    if (!validId) return;
    let cancelled = false;
    api.get<QuickBatchDetail>(`/quick-grading/${batchId}`)
      .then((r) => { if (!cancelled) { setBatch(r.data); setNotFound(false); } })
      .catch((e) => {
        if (!cancelled) {
          toast.error(errMsg(e, 'Không tải được đợt chấm nhanh'));
          setNotFound(true);
        }
      });
    return () => { cancelled = true; };
  }, [batchId, validId]);

  const isSplitting = batch?.split_status === 'splitting';
  const isPolling = Boolean(batch && (batch.split_status === 'splitting' || batch.active_count > 0));

  // Tự tải lại mỗi 4 giây khi đang chia bài hoặc có bài đang chấm
  useEffect(() => {
    if (!isPolling) return;
    const t = window.setInterval(() => { load(true); }, 4000);
    return () => window.clearInterval(t);
  }, [isPolling, load]);

  const stats = useMemo(() => {
    const subs = batch?.submissions || [];
    const scores = subs.map((s) => s.score).filter((v): v is number => v != null);
    const highest = scores.length ? Math.max(...scores) : null;
    const lowest = scores.length ? Math.min(...scores) : null;
    const reviewCount = subs.filter(needsReview).length;
    const ungradedCount = subs.filter(isUngraded).length;
    return { highest, lowest, reviewCount, ungradedCount };
  }, [batch]);

  const shown = useMemo(() => {
    const subs = batch?.submissions || [];
    const term = foldText(q.trim());
    const list = subs.filter((s) => {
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
  }, [batch, q, filter, sort]);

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

  const retrySplit = async () => {
    if (!batch) return;
    setRetryingSplit(true);
    try {
      await api.post(`/quick-grading/${batch.id}/start`);
      toast.info('Đang chia bài lại…');
      await load(true);
    } catch (err) {
      toast.error(errMsg(err, 'Không bắt đầu chia bài được'));
    } finally {
      setRetryingSplit(false);
    }
  };

  const gradeUngraded = async () => {
    if (!batch) return;
    setGradingAll(true);
    try {
      const { data } = await api.post<{ queued: number }>(`/quick-grading/${batch.id}/grade`, {});
      toast.success(`Đã xếp hàng chấm ${data.queued} bài`);
      await load(true);
    } catch (err) {
      toast.error(errMsg(err, 'Không xếp hàng chấm được'));
    } finally {
      setGradingAll(false);
    }
  };

  const regradeOne = async (sub: QuickSubmission) => {
    if (!batch) return;
    setRegradingId(sub.id);
    try {
      await api.post(`/quick-grading/${batch.id}/grade`, { ids: [sub.id] });
      toast.info(`Đang chấm lại bài của ${sub.student_name}`);
      await load(true);
    } catch (err) {
      toast.error(errMsg(err, 'Không chấm lại được'));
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
      await load(true);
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
      s.score != null ? s.score : 'Chưa chấm',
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
    ws['!cols'] = [{ wch: 6 }, { wch: 28 }, { wch: 12 }, { wch: 10 }, { wch: 60 }];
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
        <Link to="/teacher/homework/cham-nhanh" className="link" style={{ marginBottom: 14 }}>
          <ArrowLeft size={16} /> Quay lại Chấm nhanh
        </Link>
        <EmptyState title="Không tìm thấy đợt chấm" text="Đợt chấm này không tồn tại hoặc đã bị xóa." />
      </div>
    );
  }

  if (!batch) {
    return <div style={{ color: '#86868B', padding: '3rem 0', textAlign: 'center' }}>Đang tải…</div>;
  }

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
        <Link to="/teacher/homework/cham-nhanh" className="btn btn-ghost btn-sm quick-back-btn">
          <ArrowLeft size={15} /> Danh sách đợt
        </Link>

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

        {batch.note && (
          <div className="quick-detail-note">
            <strong>Ghi chú cho AI:</strong> {batch.note}
          </div>
        )}
      </div>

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
        <div className="quick-error-box" role="alert" style={{ marginBottom: 16 }}>
          <div>
            <strong>Chia bài gặp lỗi:</strong> {batch.split_error || 'Không xử lý được file đã tải.'}
          </div>
          {batch.pending_files > 0 && (
            <button type="button" className="btn btn-primary btn-sm" disabled={retryingSplit} onClick={retrySplit}>
              <RefreshCw size={14} /> Thử chia lại ({batch.pending_files} file chờ)
            </button>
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
          <span className="quick-stat-label">Học sinh</span>
          <strong className="quick-stat-val">{batch.student_count}</strong>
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

      {/* Thanh công cụ: nút hành động + tìm/lọc/sắp xếp */}
      <div className="quick-toolbar">
        <div className="quick-toolbar-actions">
          <button
            type="button"
            className="btn btn-outline"
            disabled={batch.submissions.length === 0}
            onClick={exportExcel}
          >
            <Download size={15} /> Xuất Excel
          </button>
          {stats.ungradedCount > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={gradingAll || isSplitting}
              onClick={gradeUngraded}
            >
              <Sparkles size={15} /> Chấm {stats.ungradedCount} bài chưa chấm
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost"
            disabled={isSplitting}
            onClick={() => setAddingPages(true)}
          >
            <ImagePlus size={15} /> Thêm ảnh bài làm
          </button>
        </div>

        <div className="quick-toolbar-filters">
          <label className="hw-search quick-search">
            <Search size={15} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Tìm tên, lớp…"
              aria-label="Tìm theo tên hoặc lớp"
            />
          </label>
          <div className="segmented quick-filter-seg">
            <button type="button" className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
              Tất cả ({batch.submissions.length})
            </button>
            <button type="button" className={filter === 'review' ? 'active' : ''} onClick={() => setFilter('review')}>
              Cần xem lại ({stats.reviewCount})
            </button>
            <button type="button" className={filter === 'ungraded' ? 'active' : ''} onClick={() => setFilter('ungraded')}>
              Chưa chấm ({stats.ungradedCount})
            </button>
          </div>
          <div className="segmented quick-sort-seg" aria-label="Sắp xếp">
            <button type="button" className={sort === 'name' ? 'active' : ''} onClick={() => setSort('name')}>Tên</button>
            <button type="button" className={sort === 'score' ? 'active' : ''} onClick={() => setSort('score')}>Điểm</button>
          </div>
        </div>
      </div>

      {/* Danh sách học sinh */}
      {shown.length === 0 ? (
        <EmptyState
          title={batch.submissions.length === 0
            ? (isSplitting ? 'Đang chia bài theo học sinh…' : 'Chưa có bài làm nào')
            : 'Không có học sinh nào khớp bộ lọc'}
          text={batch.submissions.length === 0 && !isSplitting ? 'Bấm "Thêm ảnh bài làm" để tải ảnh bài làm của học sinh.' : undefined}
        />
      ) : (
        <div className="quick-sub-list">
          {shown.map((sub) => (
            <SubmissionCard
              key={sub.id}
              sub={sub}
              maxScore={batch.max_score}
              expanded={expanded.has(sub.id)}
              onToggle={() => toggleExpand(sub.id)}
              onView={() => {
                const list = sub.marked_files.length > 0 ? sub.marked_files : sub.files;
                setViewing(list.map(trialFile));
              }}
              onMark={() => setMarking(sub)}
              onRename={(name) => renameSub(sub, name)}
              onMove={() => setMoving(sub)}
              onRegrade={() => regradeOne(sub)}
              onDelete={() => deleteSub(sub)}
              regrading={regradingId === sub.id}
            />
          ))}
        </div>
      )}

      {/* Xem bài chấm / bài gốc */}
      {viewing && <FileViewer files={viewing} onClose={() => setViewing(null)} />}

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
            load(true);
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
          onDone={() => {
            setAddingPages(false);
            load(true);
          }}
        />
      </Modal>
    </div>
  );
}
