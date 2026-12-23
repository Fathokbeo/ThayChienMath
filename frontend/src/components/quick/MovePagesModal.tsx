import { useState } from 'react';
import { Check, FileText } from 'lucide-react';
import api from '../../lib/api';
import Modal from '../Modal';
import { toast } from '../Toast';
import { errMsg, isPdfName, trialFile, type QuickBatchDetail, type QuickSubmission } from './shared';

type Props = {
  sub: QuickSubmission | null;
  others: QuickSubmission[];
  onClose: () => void;
  onMoved: (detail: QuickBatchDetail) => void;
};

// Hộp thoại chọn các trang cần chuyển sang học sinh khác (hoặc tách thành học sinh mới)
export default function MovePagesModal({ sub, others, onClose, onMoved }: Props) {
  if (!sub) return null;
  return <MovePagesModalInner key={sub.id} sub={sub} others={others} onClose={onClose} onMoved={onMoved} />;
}

function MovePagesModalInner({ sub, others, onClose, onMoved }: {
  sub: QuickSubmission;
  others: QuickSubmission[];
  onClose: () => void;
  onMoved: (detail: QuickBatchDetail) => void;
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [destType, setDestType] = useState<'existing' | 'new'>(() => (others.length > 0 ? 'existing' : 'new'));
  const [targetId, setTargetId] = useState<string>(() => (others[0] ? String(others[0].id) : ''));
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  const toggleFile = (f: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(f)) next.delete(f); else next.add(f);
      return next;
    });
  };

  const allSelected = picked.size === sub.files.length && sub.files.length > 0;
  const canSubmit = picked.size > 0 && (destType === 'new' || Boolean(targetId)) && !busy;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    try {
      const files = sub.files.filter((f) => picked.has(f));
      const payload = destType === 'existing'
        ? { files, target_id: Number(targetId) }
        : { files, new_name: newName.trim() };
      const { data } = await api.post<QuickBatchDetail>(`/quick-grading/submissions/${sub.id}/move`, payload);
      toast.success('Đã chuyển trang. Bấm Chấm lại để AI chấm theo trang mới');
      onMoved(data);
      onClose();
    } catch (e) {
      toast.error(errMsg(e, 'Không chuyển được trang'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(sub)}
      onClose={onClose}
      title={`Chuyển trang — ${sub.student_name}`}
      size="lg"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Hủy</button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={!canSubmit}>
            {busy ? 'Đang chuyển…' : `Chuyển ${picked.size || ''} trang`}
          </button>
        </>
      )}
    >
      <div className="quick-move-bar">
        <span>Chọn các trang muốn chuyển ({picked.size}/{sub.files.length}):</span>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setPicked(new Set(sub.files))}
            disabled={allSelected}
          >
            Chọn hết
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setPicked(new Set())}
            disabled={picked.size === 0}
          >
            Bỏ chọn
          </button>
        </div>
      </div>

      <div className="quick-move-grid">
        {sub.files.map((f, idx) => {
          const active = picked.has(f);
          return (
            <button
              key={f}
              type="button"
              className={`quick-move-page ${active ? 'is-picked' : ''}`}
              onClick={() => toggleFile(f)}
              aria-pressed={active}
              aria-label={`Chọn trang ${idx + 1}`}
            >
              {isPdfName(f) ? (
                <div className="quick-thumb-pdf"><FileText size={24} /></div>
              ) : (
                <img src={trialFile(f)} alt={`Trang ${idx + 1}`} loading="lazy" />
              )}
              <span className="quick-move-num">Trang {idx + 1}</span>
              <span className="quick-move-check">{active && <Check size={13} />}</span>
            </button>
          );
        })}
      </div>

      <div className="quick-move-dest">
        <div className="label">Chuyển đến</div>
        <div className="segmented" style={{ marginBottom: 10 }}>
          <button
            type="button"
            className={destType === 'existing' ? 'active' : ''}
            disabled={others.length === 0}
            onClick={() => setDestType('existing')}
          >
            Học sinh khác
          </button>
          <button
            type="button"
            className={destType === 'new' ? 'active' : ''}
            onClick={() => setDestType('new')}
          >
            Học sinh mới
          </button>
        </div>

        {destType === 'existing' ? (
          <select
            className="input"
            aria-label="Chọn học sinh đích"
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
          >
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                {o.student_name}{o.class_read ? ` (${o.class_read})` : ''} — {o.files.length} trang
              </option>
            ))}
          </select>
        ) : (
          <input
            className="input"
            value={newName}
            maxLength={80}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nhập họ tên học sinh mới (để trống → Chưa rõ tên)"
          />
        )}

        {allSelected && destType === 'existing' && (
          <p className="quick-hint" style={{ marginTop: 8 }}>
            Chọn hết trang sẽ gộp toàn bộ sang học sinh đã chọn và xóa bài nguồn.
          </p>
        )}
      </div>
    </Modal>
  );
}
