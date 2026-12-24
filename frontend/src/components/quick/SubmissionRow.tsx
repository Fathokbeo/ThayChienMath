import { useState } from 'react';
import {
  AlertCircle, ArrowRightLeft, Check, Eye, Loader2, Pencil, PenLine, RotateCw, Trash2, X,
} from 'lucide-react';
import { scoreTone } from '../ui';
import GradingDetails from '../GradingDetails';
import { fmtScore, type QuickSubmission } from './shared';

type Props = {
  sub: QuickSubmission;
  maxScore: number;
  expanded: boolean;
  onToggle: () => void;
  onView: (files: string[]) => void;
  onMark: () => void;
  onRename: (newName: string) => Promise<void>;
  onMove: () => void;
  onRegrade: () => void;
  onDelete: () => void;
  regrading?: boolean;
};

// Một dòng học sinh trong bảng kết quả Chấm nhanh (kèm dòng chi tiết mở rộng bên dưới)
export default function SubmissionRow({
  sub, maxScore, expanded, onToggle, onView, onMark, onRename, onMove, onRegrade, onDelete, regrading,
}: Props) {
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(sub.student_name);
  const [savingName, setSavingName] = useState(false);

  const isActive = sub.grading_status === 'queued' || sub.grading_status === 'grading';
  const tone = sub.score != null ? scoreTone(sub.score, maxScore) : null;
  const hasDetail = Boolean(sub.feedback || sub.grading_details);

  const statusBadge = () => {
    if (sub.grading_status === 'queued') {
      return (
        <span className="badge badge-blue" style={{ gap: 4 }}>
          <Loader2 size={11} className="spin" /> Đang chờ
        </span>
      );
    }
    if (sub.grading_status === 'grading') {
      return (
        <span className="badge badge-orange" style={{ gap: 4 }}>
          <Loader2 size={11} className="spin" /> Đang chấm…
        </span>
      );
    }
    if (sub.grading_status === 'failed') {
      return (
        <>
          <span className="badge badge-red" title={sub.grading_error || undefined} style={{ gap: 4 }}>
            <AlertCircle size={11} /> Lỗi chấm
          </span>
          {sub.grading_error && <div className="quick-status-err">{sub.grading_error}</div>}
        </>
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
    <>
      <tr>
        {/* Học sinh */}
        <td className="hd-name tc-l">
          {renaming ? (
            <form className="quick-rename-inline" onSubmit={saveName}>
              <input
                className="input"
                value={nameDraft}
                maxLength={80}
                autoFocus
                aria-label="Tên học sinh"
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setRenaming(false);
                    setNameDraft(sub.student_name);
                  }
                }}
              />
              <button
                type="submit"
                className="btn btn-primary btn-sm quick-icon-btn"
                disabled={savingName || !nameDraft.trim()}
                aria-label="Lưu tên"
                title="Lưu"
              >
                <Check size={14} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm quick-icon-btn"
                onClick={() => { setRenaming(false); setNameDraft(sub.student_name); }}
                aria-label="Hủy"
                title="Hủy"
              >
                <X size={14} />
              </button>
            </form>
          ) : (
            <div className="quick-name-row">
              <strong>{sub.student_name}</strong>
              <button
                type="button"
                className="btn btn-ghost btn-icon quick-rename-btn"
                onClick={() => { setNameDraft(sub.student_name); setRenaming(true); }}
                aria-label={`Đổi tên ${sub.student_name}`}
                title="Đổi tên"
              >
                <Pencil size={12} />
              </button>
            </div>
          )}
          <div className="quick-name-meta">
            <span>
              {sub.class_read ? `${sub.class_read} · ` : ''}
              {sub.files.length} trang
            </span>
            {sub.name_uncertain && <span className="badge badge-orange">Kiểm tra tên</span>}
          </div>
        </td>

        {/* Trạng thái */}
        <td className="hd-c3">{statusBadge()}</td>

        {/* File bài */}
        <td className={sub.files.length > 0 ? 'hd-c4' : 'tc-hide'}>
          {sub.files.length > 0 ? (
            <div className="hd-files">
              {sub.marked_files.length > 0 ? (
                <>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ color: '#C0281F' }}
                    onClick={() => onView(sub.marked_files)}
                    title="Xem bài đã chấm bút đỏ"
                  >
                    <PenLine size={13} /> Xem bài chấm
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ fontSize: '0.75rem', color: '#6E6E73' }}
                    onClick={() => onView(sub.files)}
                    title="Xem bài làm gốc chưa có nét chấm"
                  >
                    <Eye size={12} /> Bài gốc ({sub.files.length})
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onView(sub.files)}
                  title="Xem bài làm"
                >
                  <Eye size={13} /> Xem ({sub.files.length})
                </button>
              )}
            </div>
          ) : (
            <span style={{ color: '#C7C7CC' }}>—</span>
          )}
        </td>

        {/* Điểm */}
        <td className="hd-c2 tc-r">
          {sub.score != null && tone ? (
            <span
              className="quick-score-pill"
              style={{ background: tone.bg, color: tone.color }}
            >
              {fmtScore(sub.score)}/{fmtScore(maxScore)}
            </span>
          ) : (
            <span style={{ color: '#C7C7CC' }}>—</span>
          )}
        </td>

        {/* Nhận xét */}
        <td className="hd-c5 quick-fb-cell">
          {sub.feedback ? (
            <div className="quick-fb-text clamp-3">{sub.feedback}</div>
          ) : (
            <span style={{ color: '#C7C7CC' }}>—</span>
          )}
          {hasDetail && (
            <button
              type="button"
              className="quick-detail-toggle"
              aria-expanded={expanded}
              onClick={onToggle}
            >
              {expanded ? 'Thu gọn' : 'Chi tiết'}
            </button>
          )}
        </td>

        {/* Thao tác */}
        <td className="hd-c6 tc-full">
          <div className="quick-row-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={sub.files.length === 0 || isActive}
              onClick={onMark}
              title="Chấm bút đỏ / sửa điểm"
            >
              <PenLine size={13} /> Sửa điểm
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={isActive || regrading}
              onClick={onRegrade}
              title="Chấm lại bằng AI"
            >
              <RotateCw size={13} /> Chấm lại
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm quick-icon-btn"
              disabled={isActive || sub.files.length === 0}
              onClick={onMove}
              title="Chuyển trang / gộp bài"
              aria-label={`Chuyển trang bài của ${sub.student_name}`}
            >
              <ArrowRightLeft size={13} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm quick-icon-btn"
              style={{ color: '#B04A2A' }}
              disabled={isActive}
              onClick={onDelete}
              title="Xóa bài làm"
              aria-label={`Xóa bài của ${sub.student_name}`}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </td>
      </tr>

      {/* Dòng chi tiết mở rộng */}
      {expanded && (
        <tr className="quick-detail-row">
          <td colSpan={6}>
            <div className="quick-detail-box">
              {sub.feedback && (
                <div className="quick-detail-fb">
                  <strong>Nhận xét:</strong> {sub.feedback}
                </div>
              )}
              <GradingDetails details={sub.grading_details} />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
