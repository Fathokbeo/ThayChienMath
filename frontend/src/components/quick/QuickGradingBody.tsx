import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, ClipboardList, Loader2, Lock, Trash2 } from 'lucide-react';
import api from '../../lib/api';
import { EmptyState, SectionHeader } from '../ui';
import { toast } from '../Toast';
import UploadPanel from './UploadPanel';
import { errMsg, fmtDate, fmtScore, type QuickBatch, type QuickQuota } from './shared';

type Props = {
  base: string;
  isTrial?: boolean;
  quota?: QuickQuota | null;
  onQuotaChange?: () => void;
  onOpenVip?: () => void;
};

// Phần thân trang danh sách + tạo đợt Chấm nhanh (dùng chung cho giáo viên và Chấm thử)
export default function QuickGradingBody({ base, isTrial = false, quota = null, onQuotaChange, onOpenVip }: Props) {
  const navigate = useNavigate();
  const [batches, setBatches] = useState<QuickBatch[] | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const load = useCallback(() => {
    api.get<QuickBatch[]>('/quick-grading')
      .then((r) => setBatches(r.data))
      .catch((e) => {
        toast.error(errMsg(e, 'Không tải được danh sách đợt chấm nhanh'));
        setBatches([]);
      });
  }, []);

  useEffect(() => {
    let cancelled = false;
    api.get<QuickBatch[]>('/quick-grading')
      .then((r) => { if (!cancelled) setBatches(r.data); })
      .catch((e) => {
        if (!cancelled) {
          toast.error(errMsg(e, 'Không tải được danh sách đợt chấm nhanh'));
          setBatches([]);
        }
      });
    return () => { cancelled = true; };
  }, []);

  const removeBatch = async (e: React.MouseEvent, b: QuickBatch) => {
    e.stopPropagation();
    if (b.split_status === 'splitting') {
      toast.error('Đợt đang chia bài, chưa thể xóa');
      return;
    }
    if (!window.confirm(`Xóa đợt "${b.title}"? Toàn bộ ảnh bài làm và kết quả chấm sẽ bị xóa.`)) return;
    setDeletingId(b.id);
    try {
      await api.delete(`/quick-grading/${b.id}`);
      toast.success('Đã xóa đợt chấm');
      setBatches((prev) => (prev ? prev.filter((x) => x.id !== b.id) : prev));
    } catch (err) {
      toast.error(errMsg(err, 'Không xóa được đợt chấm'));
    } finally {
      setDeletingId(null);
    }
  };

  const renderStatusBadge = (b: QuickBatch) => {
    if (b.split_status === 'splitting') {
      return (
        <span className="badge badge-blue" style={{ gap: 4 }}>
          <Loader2 size={11} style={{ animation: 'spin 0.8s linear infinite' }} /> Đang chia bài
        </span>
      );
    }
    if (b.split_status === 'failed') {
      return <span className="badge badge-red">Lỗi chia bài</span>;
    }
    if (b.active_count > 0) {
      return (
        <span className="badge badge-orange" style={{ gap: 4 }}>
          <Loader2 size={11} style={{ animation: 'spin 0.8s linear infinite' }} /> Đang chấm {b.active_count} bài
        </span>
      );
    }
    if (b.failed_count > 0) {
      return <span className="badge badge-red">{b.failed_count} bài lỗi</span>;
    }
    if ((b.locked_count || 0) > 0) {
      return (
        <span className="badge badge-orange" style={{ gap: 4 }}>
          <Lock size={11} /> Còn {b.locked_count} chưa chấm
        </span>
      );
    }
    if (b.student_count > 0 && b.graded_count === b.student_count) {
      return <span className="badge badge-green">Xong</span>;
    }
    return <span className="badge badge-gray">Chưa chấm</span>;
  };

  return (
    <div className="quick-page">
      {isTrial && (
        <div className="quick-trial-intro">
          <p className="quick-trial-desc">
            Gửi 1 file hoặc nhiều ảnh có bài của cả nhóm, AI tự chia theo từng học sinh.
          </p>
          {quota && quota.quota != null && (
            <div className="quick-quota-pill">
              Còn {quota.remaining ?? 0}/{quota.quota} lượt · mỗi học sinh 1 lượt
            </div>
          )}
        </div>
      )}

      <UploadPanel
        isTrial={isTrial}
        onDone={(id) => {
          onQuotaChange?.();
          navigate(`${base}/${id}`);
        }}
        onBatchCreated={load}
        onQuotaExceeded={onOpenVip}
      />

      <section className="quick-batches-section">
        <SectionHeader title="Các đợt đã chấm" count={batches?.length} />

        {batches === null ? (
          <div style={{ color: '#86868B', padding: '1.5rem 0', textAlign: 'center' }}>Đang tải…</div>
        ) : batches.length === 0 ? (
          <EmptyState
            icon={<ClipboardList size={30} />}
            title="Chưa có đợt chấm nhanh nào"
            text="Chọn đáp án và ảnh bài làm ở khung trên để AI tự chia bài và chấm."
          />
        ) : (
          <div className="list">
            {batches.map((b) => (
              <div
                key={b.id}
                className="list-row quick-batch-row"
                role="button"
                tabIndex={0}
                onClick={() => navigate(`${base}/${b.id}`)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate(`${base}/${b.id}`);
                  }
                }}
              >
                <div className="list-row-main">
                  <div className="list-row-title">{b.title}</div>
                  <div className="list-row-sub">
                    {fmtDate(b.created_at)} · {b.student_count} học sinh · đã chấm {b.graded_count}
                  </div>
                </div>
                <div className="quick-batch-right">
                  {renderStatusBadge(b)}
                  {b.avg_score != null && (
                    <span className="badge badge-gray">TB {fmtScore(b.avg_score)}</span>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    style={{ color: '#B04A2A' }}
                    disabled={deletingId === b.id || b.split_status === 'splitting'}
                    onClick={(e) => removeBatch(e, b)}
                    aria-label={`Xóa đợt ${b.title}`}
                  >
                    <Trash2 size={15} />
                  </button>
                  <ChevronRight size={18} color="#C7C7CC" className="quick-row-chev" />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
