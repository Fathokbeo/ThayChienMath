import { useState } from 'react';
import {
  AlertCircle, ArrowRightLeft, Check, ChevronDown, ChevronUp, Eye,
  FileText, Loader2, Pencil, PenLine, RotateCw, Trash2, X,
} from 'lucide-react';
import { scoreTone } from '../ui';
import GradingDetails from '../GradingDetails';
import { fmtScore, isPdfName, trialFile, type QuickSubmission } from './shared';

type Props = {
  sub: QuickSubmission;
  maxScore: number;
  expanded: boolean;
  onToggle: () => void;
  onView: () => void;
  onMark: () => void;
  onRename: (newName: string) => Promise<void>;
  onMove: () => void;
  onRegrade: () => void;
  onDelete: () => void;
  regrading?: boolean;
};

// Thẻ hiển thị 1 học sinh trong trang kết quả Chấm nhanh
export default function SubmissionCard({
  sub, maxScore, expanded, onToggle, onView, onMark, onRename, onMove, onRegrade, onDelete, regrading,
}: Props) {
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(sub.student_name);
  const [savingName, setSavingName] = useState(false);

  const isActive = sub.grading_status === 'queued' || sub.grading_status === 'grading';
  const firstFile = sub.files[0] || null;
  const tone = sub.score != null ? scoreTone(sub.score, maxScore) : null;

  const statusBadge = () => {
    if (sub.grading_status === 'queued') {
      return (
        <span className="badge badge-blue" style={{ gap: 4 }}>
          <Loader2 size={11} style={{ animation: 'spin 0.8s linear infinite' }} /> Đang chờ
        </span>
      );
    }
    if (sub.grading_status === 'grading') {
      return (
        <span className="badge badge-orange" style={{ gap: 4 }}>
          <Loader2 size={11} style={{ animation: 'spin 0.8s linear infinite' }} /> Đang chấm…
        </span>
      );
    }
    if (sub.grading_status === 'failed') {
      return (
        <span className="badge badge-red" title={sub.grading_error || undefined} style={{ gap: 4 }}>
          <AlertCircle size={11} /> Lỗi chấm
        </span>
      );
    }
    if (sub.score != null) {
      return <span className="badge badge-green">Đã chấm</span>;
    }
    return <span className="badge badge-gray">Chưa chấm</span>;
  };

  const saveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = nameDraft.trim();
    if (!cleaned) return;
    setSavingName(true);
    try {
      await onRename(cleaned);
      setRenaming(false);
    } finally {
      setSavingName(false);
    }
  };

  return (
    <div className={`quick-sub-card ${expanded ? 'is-open' : ''}`}>
      <div
        className="quick-sub-head"
        onClick={onToggle}
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
      >
        {/* Ảnh nhỏ trang đầu */}
        <div className="quick-sub-thumb">
          {firstFile && !isPdfName(firstFile) ? (
            <img src={trialFile(firstFile)} alt="" loading="lazy" />
          ) : (
            <FileText size={20} color="#86868B" />
          )}
        </div>

        {/* Tên, lớp, trạng thái và nhận xét tóm tắt */}
        <div className="quick-sub-main">
          <div className="quick-sub-title-row">
            <span className="quick-sub-name">{sub.student_name}</span>
            {sub.class_read && <span className="badge badge-gray">{sub.class_read}</span>}
            {sub.name_uncertain && <span className="badge badge-orange">Kiểm tra tên</span>}
          </div>
          <div className="quick-sub-meta">
            <span>{sub.files.length} trang</span>
            {statusBadge()}
          </div>
          {sub.feedback && !expanded && (
            <div className="quick-sub-fb clamp-2">{sub.feedback}</div>
          )}
          {sub.grading_status === 'failed' && sub.grading_error && !expanded && (
            <div className="quick-sub-err clamp-2">{sub.grading_error}</div>
          )}
        </div>

        {/* Điểm lớn + mũi tên mở rộng */}
        <div className="quick-sub-right">
          <div
            className="quick-sub-score"
            style={tone ? { color: tone.color, background: tone.bg } : undefined}
          >
            {sub.score != null ? (
              <>
                <span className="quick-sub-score-num">{fmtScore(sub.score)}</span>
                <span className="quick-sub-score-max">/{fmtScore(maxScore)}</span>
              </>
            ) : (
              <span className="quick-sub-score-empty">—</span>
            )}
          </div>
          <span className="quick-sub-chev" aria-hidden="true">
            {expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </span>
        </div>
      </div>

      {/* Nội dung mở rộng */}
      {expanded && (
        <div className="quick-sub-body">
          {renaming && (
            <form className="quick-rename-row" onSubmit={saveName}>
              <input
                className="input"
                value={nameDraft}
                maxLength={80}
                autoFocus
                aria-label="Tên học sinh"
                onChange={(e) => setNameDraft(e.target.value)}
                placeholder="Nhập họ tên học sinh"
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingName || !nameDraft.trim()}>
                <Check size={14} /> Lưu
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setRenaming(false); setNameDraft(sub.student_name); }}>
                <X size={14} /> Hủy
              </button>
            </form>
          )}

          {sub.grading_status === 'failed' && sub.grading_error && (
            <div className="quick-sub-err" style={{ marginBottom: 8 }}>
              Lỗi chấm: {sub.grading_error}
            </div>
          )}

          {sub.feedback && (
            <div className="quick-sub-fb-full">
              <strong>Nhận xét:</strong> {sub.feedback}
            </div>
          )}

          <GradingDetails details={sub.grading_details} />

          <div className="quick-sub-actions">
            <button type="button" className="btn btn-secondary btn-sm" disabled={sub.files.length === 0} onClick={onView}>
              <Eye size={14} /> Xem bài chấm
            </button>
            <button type="button" className="btn btn-marked btn-sm" disabled={sub.files.length === 0 || isActive} onClick={onMark}>
              <PenLine size={14} /> Chấm bút đỏ / sửa điểm
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => { setNameDraft(sub.student_name); setRenaming((v) => !v); }}
            >
              <Pencil size={14} /> Đổi tên
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={isActive || sub.files.length === 0} onClick={onMove}>
              <ArrowRightLeft size={14} /> Chuyển trang
            </button>
            <button type="button" className="btn btn-outline btn-sm" disabled={isActive || regrading} onClick={onRegrade}>
              <RotateCw size={14} /> Chấm lại
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ color: '#B04A2A' }}
              disabled={isActive}
              onClick={onDelete}
              aria-label={`Xóa bài của ${sub.student_name}`}
            >
              <Trash2 size={14} /> Xóa
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
