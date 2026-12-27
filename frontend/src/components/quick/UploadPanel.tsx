import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, ChevronDown, ChevronUp, Crown, FileText, ImagePlus, KeyRound,
  Loader2, RefreshCw, Sparkles, Trash2, Upload, X,
} from 'lucide-react';
import api from '../../lib/api';
import { useSavedCommand, type NoteScope } from '../../lib/aiCommand';
import { IS_NATIVE } from '../../lib/native';
import AiCommandBox from '../AiCommandBox';
import { toast } from '../Toast';
import {
  ACCEPT_DOCS, ACCEPT_FILES, BatchUploadError, buildUploadBatches,
  errMsg, isPdfName, isQuotaError, uploadQuickPages, type QuickBatchDetail, type UploadProgress,
} from './shared';

const MAX_DOC_FILES = 10;
const MAX_PREVIEW = 24;

type Props = {
  // Khi truyền batchId → chế độ "Thêm ảnh bài làm" cho đợt đã có
  batchId?: number;
  // Chế độ khách/học sinh/phụ huynh: tối đa 100 file, PDF ≤ 30MB (giáo viên: 400 file, PDF ≤ 100MB)
  isTrial?: boolean;
  onDone: (batchId: number) => void;
  onBatchCreated?: () => void;
  onQuotaExceeded?: () => void;
};

type DocDropzoneProps = {
  label: string;
  required?: boolean;
  hint: string;
  files: File[];
  maxPdfMb: number;
  disabled?: boolean;
  onAdd: (added: File[]) => void;
  onRemove: (idx: number) => void;
};

// Ô chọn / kéo-thả cho Đáp án hoặc Đề bài (≤ 10 file)
function DocDropzone({ label, required, hint, files, maxPdfMb, disabled, onAdd, onRemove }: DocDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const pick = (list: FileList | null) => {
    if (!list || !list.length) return;
    const raw = Array.from(list);
    const maxBytes = maxPdfMb * 1024 * 1024;
    const valid = raw.filter((f) => {
      const pdf = f.type === 'application/pdf' || isPdfName(f.name);
      if (pdf && f.size > maxBytes) {
        toast.error(`File PDF "${f.name}" quá lớn (tối đa ${maxPdfMb}MB)`);
        return false;
      }
      return true;
    });
    if (!valid.length) return;
    if (files.length + valid.length > MAX_DOC_FILES) {
      toast.error(`Mỗi mục tối đa ${MAX_DOC_FILES} file`);
      onAdd(valid.slice(0, Math.max(0, MAX_DOC_FILES - files.length)));
      return;
    }
    onAdd(valid);
  };

  return (
    <div className="quick-doc-field">
      <div className="quick-field-label">
        <span>{label}</span>
        {required ? <span className="quick-req">Bắt buộc</span> : <span className="quick-opt">Không bắt buộc</span>}
      </div>
      <div
        className={`quick-dropzone quick-dropzone-sm ${over ? 'is-over' : ''} ${disabled ? 'is-disabled' : ''}`}
        onClick={() => { if (!disabled) inputRef.current?.click(); }}
        onDragOver={(e) => { e.preventDefault(); if (!disabled) setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (!disabled) pick(e.dataTransfer.files);
        }}
        role="button"
        tabIndex={disabled ? -1 : 0}
        onKeyDown={(e) => { if (!disabled && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); inputRef.current?.click(); } }}
        aria-label={`Chọn file ${label}`}
      >
        <div className="quick-dropzone-icon">
          {required ? <KeyRound size={20} /> : <FileText size={20} />}
        </div>
        <div className="quick-dropzone-text">
          <strong>Chọn hoặc kéo thả file</strong>
          <span>{hint}</span>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_DOCS}
          multiple
          hidden
          disabled={disabled}
          onChange={(e) => { pick(e.target.files); e.target.value = ''; }}
        />
      </div>

      {files.length > 0 && (
        <div className="quick-file-chips">
          {files.map((f, i) => (
            <span key={`${f.name}-${f.size}-${i}`} className="quick-file-chip">
              <FileText size={13} style={{ flexShrink: 0 }} />
              <span className="quick-file-chip-name" title={f.name}>{f.name}</span>
              {!disabled && (
                <button
                  type="button"
                  className="quick-chip-del"
                  onClick={() => onRemove(i)}
                  aria-label={`Bỏ file ${f.name}`}
                >
                  <X size={13} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// Khung tạo đợt Chấm nhanh (hoặc chế độ chỉ thêm ảnh bài làm khi truyền batchId)
export default function UploadPanel({ batchId, isTrial = false, onDone, onBatchCreated, onQuotaExceeded }: Props) {
  const isAddMode = batchId != null;
  const maxPageFiles = isTrial ? 100 : 400;
  const maxPdfMb = isTrial ? 30 : 100;

  const [answerFiles, setAnswerFiles] = useState<File[]>([]);
  const [examFiles, setExamFiles] = useState<File[]>([]);
  const [pageFiles, setPageFiles] = useState<File[]>([]);
  const [title, setTitle] = useState('');
  const [maxScore, setMaxScore] = useState('10');
  const [note, setNote] = useState('');
  const [noteScope, setNoteScope] = useState<NoteScope>('this');
  const [showNote, setShowNote] = useState(false);
  const [usingSaved, setUsingSaved] = useState(false);
  const [clearingSaved, setClearingSaved] = useState(false);
  const noteDirtyRef = useRef(false);
  const { saved, clearSaved, reload: reloadSaved } = useSavedCommand(false);

  useEffect(() => {
    if (isAddMode) return;
    let active = true;
    reloadSaved().then((cmd) => {
      if (!active) return;
      if (cmd && !noteDirtyRef.current) {
        setNote(cmd);
        setShowNote(true);
        setUsingSaved(true);
      }
    });
    return () => { active = false; };
  }, [isAddMode, reloadSaved]);

  const handleClearSaved = async () => {
    if (clearingSaved) return;
    const prevSaved = saved;
    setClearingSaved(true);
    try {
      await clearSaved();
      setUsingSaved(false);
      if (note === prevSaved) {
        setNote('');
      }
      toast.success('Đã bỏ câu lệnh chung');
    } catch (err) {
      toast.error(errMsg(err, 'Không bỏ được câu lệnh chung'));
    } finally {
      setClearingSaved(false);
    }
  };

  const [overPages, setOverPages] = useState(false);
  const pagesInputRef = useRef<HTMLInputElement>(null);

  // Trạng thái tải lên & khôi phục khi lỗi giữa chừng
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'creating' | 'uploading' | 'starting'>('idle');
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [resumeState, setResumeState] = useState<{
    batchId: number;
    batches: File[][];
    nextBatchIdx: number;
    error: string;
    quotaExceeded?: boolean;
  } | null>(null);

  // Cảnh báo khi giáo viên đóng/tải lại trang lúc đang tải ảnh lên
  useEffect(() => {
    if (!busy) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [busy]);

  // Chỉ tạo object URL cho tối đa 24 ảnh đầu và thu hồi sạch khi đổi danh sách / thoát trang
  const previewSlice = useMemo(() => pageFiles.slice(0, MAX_PREVIEW), [pageFiles]);
  const previewUrls = useMemo(
    () => previewSlice.map((f) => (f.type.startsWith('image/') && !isPdfName(f.name) ? URL.createObjectURL(f) : null)),
    [previewSlice],
  );
  useEffect(() => () => {
    previewUrls.forEach((u) => { if (u) URL.revokeObjectURL(u); });
  }, [previewUrls]);

  const addPages = (list: FileList | null) => {
    if (!list || !list.length) return;
    const raw = Array.from(list);
    const maxBytes = maxPdfMb * 1024 * 1024;
    let oversized = 0;
    const valid = raw.filter((f) => {
      const pdf = f.type === 'application/pdf' || isPdfName(f.name);
      if (pdf && f.size > maxBytes) {
        oversized += 1;
        return false;
      }
      return true;
    });
    if (oversized > 0) {
      toast.error(`Có ${oversized} file PDF vượt quá ${maxPdfMb}MB đã bị bỏ qua`);
    }
    if (!valid.length) return;
    if (pageFiles.length + valid.length > maxPageFiles) {
      toast.error(`Tối đa ${maxPageFiles} file mỗi đợt`);
      setPageFiles((prev) => [...prev, ...valid.slice(0, Math.max(0, maxPageFiles - prev.length))]);
      return;
    }
    setPageFiles((prev) => [...prev, ...valid]);
  };

  const removePage = (idx: number) => setPageFiles((prev) => prev.filter((_, i) => i !== idx));

  const missingReason = useMemo(() => {
    const parts: string[] = [];
    if (!isAddMode && answerFiles.length === 0) parts.push('đáp án');
    if (pageFiles.length === 0) parts.push('ảnh bài làm');
    return parts.length ? `Cần thêm ${parts.join(' và ')}` : '';
  }, [isAddMode, answerFiles.length, pageFiles.length]);

  // Chạy từ gói nextBatchIdx → xong thì gọi /start → chuyển trang kết quả
  const runUploadAndStart = async (targetBatchId: number, batches: File[][], startIdx: number) => {
    setBusy(true);
    setResumeState(null);
    try {
      if (startIdx < batches.length) {
        setPhase('uploading');
        await uploadQuickPages(targetBatchId, batches, startIdx, setProgress);
      }
      setPhase('starting');
      await api.post(`/quick-grading/${targetBatchId}/start`);
      toast.success(isAddMode ? 'Đã tải thêm bài và bắt đầu chia bài' : 'Đã tải lên — AI đang chia bài và chấm');
      onDone(targetBatchId);
    } catch (err) {
      if (err instanceof BatchUploadError) {
        setResumeState({
          batchId: targetBatchId,
          batches,
          nextBatchIdx: err.failedBatchIdx,
          error: err.message,
        });
        toast.error(err.message);
      } else {
        // Upload xong hết nhưng gọi /start lỗi (vd QUOTA_EXCEEDED, AI_OFF hoặc mất mạng)
        const quotaOut = isQuotaError(err);
        const msg = quotaOut
          ? 'Bạn đã dùng hết lượt chấm thử'
          : errMsg(err, 'Không bắt đầu chia bài được');
        setResumeState({
          batchId: targetBatchId,
          batches,
          nextBatchIdx: batches.length,
          error: msg,
          quotaExceeded: quotaOut,
        });
        toast.error(msg);
      }
    } finally {
      setBusy(false);
      setPhase('idle');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!isAddMode && answerFiles.length === 0) { toast.error('Vui lòng chọn file đáp án'); return; }
    if (pageFiles.length === 0) { toast.error('Vui lòng chọn ảnh hoặc PDF bài làm'); return; }

    const batches = buildUploadBatches(pageFiles, 10);

    if (isAddMode) {
      await runUploadAndStart(batchId, batches, 0);
      return;
    }

    const ms = Number(maxScore);
    if (!Number.isFinite(ms) || ms < 1 || ms > 100) {
      toast.error('Thang điểm phải từ 1 đến 100');
      return;
    }

    setBusy(true);
    setPhase('creating');
    setResumeState(null);
    try {
      const fd = new FormData();
      if (title.trim()) fd.append('title', title.trim());
      fd.append('max_score', String(ms));
      fd.append('note', note.trim());
      fd.append('note_scope', noteScope);
      answerFiles.forEach((f) => fd.append('answer', f, f.name));
      examFiles.forEach((f) => fd.append('pdf', f, f.name));

      const { data } = await api.post<QuickBatchDetail>('/quick-grading', fd);
      onBatchCreated?.();
      await runUploadAndStart(data.id, batches, 0);
    } catch (err) {
      toast.error(errMsg(err, 'Không tạo được đợt chấm mới'));
      setBusy(false);
      setPhase('idle');
    }
  };

  const handleResume = async () => {
    if (!resumeState || busy) return;
    await runUploadAndStart(resumeState.batchId, resumeState.batches, resumeState.nextBatchIdx);
  };

  const lockInputs = busy || resumeState != null;
  const extraCount = Math.max(0, pageFiles.length - MAX_PREVIEW);
  const pct = progress && progress.totalFiles > 0
    ? Math.round((progress.doneFiles / progress.totalFiles) * 100)
    : 0;

  return (
    <form className={isAddMode ? 'quick-upload-modal' : 'card quick-upload-card'} onSubmit={handleSubmit}>
      {!isAddMode && (
        <div className="quick-doc-grid" data-tour="quick-answer">
          <DocDropzone
            label="Đáp án / hướng dẫn chấm"
            required
            hint={`PDF (≤ ${maxPdfMb}MB), Word, PowerPoint hoặc ảnh (tối đa 10 file)`}
            files={answerFiles}
            maxPdfMb={maxPdfMb}
            disabled={lockInputs}
            onAdd={(arr) => setAnswerFiles((p) => [...p, ...arr])}
            onRemove={(i) => setAnswerFiles((p) => p.filter((_, idx) => idx !== i))}
          />
          <DocDropzone
            label="Đề bài"
            hint={`PDF (≤ ${maxPdfMb}MB), Word, PowerPoint hoặc ảnh (tối đa 10 file)`}
            files={examFiles}
            maxPdfMb={maxPdfMb}
            disabled={lockInputs}
            onAdd={(arr) => setExamFiles((p) => [...p, ...arr])}
            onRemove={(i) => setExamFiles((p) => p.filter((_, idx) => idx !== i))}
          />
        </div>
      )}

      {/* Ô tải ảnh bài làm học sinh */}
      <div className="quick-pages-section" data-tour="quick-pages">
        <div className="quick-pages-head">
          <div className="quick-field-label" style={{ margin: 0 }}>
            <span>Ảnh bài làm của học sinh</span>
            <span className="quick-req">Bắt buộc</span>
          </div>
          {pageFiles.length > 0 && (
            <div className="quick-pages-meta">
              <span>{pageFiles.length} file đã chọn</span>
              {!lockInputs && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setPageFiles([])}
                >
                  <Trash2 size={13} /> Xóa hết
                </button>
              )}
            </div>
          )}
        </div>

        <div
          className={`quick-dropzone quick-dropzone-lg ${overPages ? 'is-over' : ''} ${lockInputs ? 'is-disabled' : ''}`}
          onClick={() => { if (!lockInputs) pagesInputRef.current?.click(); }}
          onDragOver={(e) => { e.preventDefault(); if (!lockInputs) setOverPages(true); }}
          onDragLeave={() => setOverPages(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOverPages(false);
            if (!lockInputs) addPages(e.dataTransfer.files);
          }}
          role="button"
          tabIndex={lockInputs ? -1 : 0}
          onKeyDown={(e) => { if (!lockInputs && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pagesInputRef.current?.click(); } }}
          aria-label="Chọn ảnh hoặc PDF bài làm của học sinh"
        >
          <div className="quick-dropzone-icon quick-dropzone-icon-lg">
            <ImagePlus size={26} />
          </div>
          <div className="quick-dropzone-text">
            <strong>{pageFiles.length > 0 ? 'Thêm ảnh / PDF bài làm' : 'Chọn nhiều ảnh hoặc PDF bài làm'}</strong>
            <span>Tối đa {maxPageFiles} file · PDF ≤ {maxPdfMb}MB. Ảnh lớn tự nén nhẹ khi gửi.</span>
          </div>
          <input
            ref={pagesInputRef}
            type="file"
            accept={ACCEPT_FILES}
            multiple
            hidden
            disabled={lockInputs}
            onChange={(e) => { addPages(e.target.files); e.target.value = ''; }}
          />
        </div>

        <p className="quick-hint">
          Chụp lần lượt hết bài em này rồi sang em khác; trang đầu có ghi tên.
        </p>

        {pageFiles.length > 0 && (
          <div className="quick-thumb-grid">
            {previewSlice.map((f, i) => {
              const url = previewUrls[i];
              return (
                <div key={`${f.name}-${f.size}-${i}`} className="quick-thumb">
                  {url ? (
                    <img src={url} alt={f.name} loading="lazy" />
                  ) : (
                    <div className="quick-thumb-pdf">
                      <FileText size={22} />
                      <span>{f.name}</span>
                    </div>
                  )}
                  <span className="quick-thumb-idx">{i + 1}</span>
                  {!lockInputs && (
                    <button
                      type="button"
                      className="quick-thumb-del"
                      onClick={() => removePage(i)}
                      aria-label={`Xóa ${f.name}`}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              );
            })}
            {extraCount > 0 && (
              <div className="quick-thumb quick-thumb-more" title={`Còn ${extraCount} file nữa`}>
                +{extraCount}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Dòng tùy chọn (chỉ hiện ở trang tạo mới) */}
      {!isAddMode && (
        <div className="quick-options">
          <div className="quick-options-row">
            <label className="form-field" style={{ flex: '1 1 220px' }}>
              <span>Tên đợt</span>
              <input
                className="input"
                value={title}
                maxLength={120}
                disabled={lockInputs}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Để trống sẽ tự đặt theo ngày"
              />
            </label>
            <label className="form-field quick-score-field">
              <span>Thang điểm</span>
              <input
                className="input"
                type="number"
                min={1}
                max={100}
                step="any"
                disabled={lockInputs}
                value={maxScore}
                onChange={(e) => setMaxScore(e.target.value)}
              />
            </label>
          </div>

          <button
            type="button"
            className="quick-note-toggle"
            data-tour="quick-command"
            onClick={() => setShowNote((v) => !v)}
            aria-expanded={showNote}
          >
            {showNote ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            Câu lệnh cho AI {note.trim() ? '(đã nhập)' : '(tùy chọn)'}
          </button>

          {showNote && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {usingSaved && saved && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: '0.78rem', color: '#1F5C68', background: '#EEF5F6', borderRadius: 8, padding: '6px 10px' }}>
                  <span>Đang lấy sẵn câu lệnh chung của bạn.</span>
                  <button
                    type="button"
                    disabled={lockInputs || clearingSaved}
                    onClick={handleClearSaved}
                    style={{ background: 'none', border: 'none', padding: 0, color: '#B04A2A', font: 'inherit', fontSize: '0.78rem', fontWeight: 600, cursor: lockInputs || clearingSaved ? 'default' : 'pointer', textDecoration: 'underline' }}
                  >
                    {clearingSaved ? 'Đang bỏ…' : 'Bỏ câu lệnh chung'}
                  </button>
                </div>
              )}
              <AiCommandBox
                value={note}
                onChange={(v) => { noteDirtyRef.current = true; setNote(v); }}
                scope={noteScope}
                onScopeChange={setNoteScope}
                disabled={lockInputs}
                rows={3}
              />
            </div>
          )}
        </div>
      )}

      {/* Thanh tiến độ khi đang tải */}
      {busy && (
        <div className="quick-progress-box" role="status" aria-live="polite">
          <div className="quick-progress-head">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Loader2 size={15} style={{ animation: 'spin 0.8s linear infinite' }} />
              {phase === 'creating' && 'Đang tạo đợt chấm và tải đáp án…'}
              {phase === 'uploading' && progress && `Đang tải ${progress.doneFiles}/${progress.totalFiles} ảnh`}
              {phase === 'starting' && 'Đang bắt đầu chia bài…'}
            </span>
            {phase === 'uploading' && <strong>{pct}%</strong>}
          </div>
          <div className="quick-bar">
            <span style={{ width: `${phase === 'starting' ? 100 : phase === 'creating' ? 8 : Math.max(4, pct)}%` }} />
          </div>
        </div>
      )}

      {/* Báo lỗi giữa chừng + nút Tải tiếp / Nâng cấp VIP khi hết lượt */}
      {resumeState && !busy && (
        <div className="quick-error-box" role="alert">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>
                {resumeState.quotaExceeded ? 'Bạn đã dùng hết lượt chấm thử' : 'Tải lên bị gián đoạn'}
              </div>
              <div style={{ fontSize: '0.84rem', marginTop: 2 }}>
                {resumeState.quotaExceeded
                  ? (IS_NATIVE
                    ? 'Liên hệ trung tâm để có thêm lượt.'
                    : 'Ảnh bài làm đã được lưu sẵn. Nâng cấp VIP để AI chia bài và chấm ngay.')
                  : resumeState.error}
              </div>
            </div>
          </div>
          <div className="quick-error-actions">
            {resumeState.quotaExceeded && !IS_NATIVE && onQuotaExceeded && (
              <button type="button" className="btn vip-btn" onClick={onQuotaExceeded}>
                <Crown size={15} /> Nâng cấp VIP để chấm tiếp
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={handleResume}>
              <RefreshCw size={15} /> {resumeState.quotaExceeded ? 'Thử chấm lại' : 'Tải tiếp'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onDone(resumeState.batchId)}
            >
              Mở đợt đã tạo
            </button>
          </div>
        </div>
      )}

      {/* Nút chính */}
      {!resumeState && (
        <div className="quick-submit-bar" data-tour="quick-submit">
          <button
            type="submit"
            className="btn btn-primary btn-lg quick-submit-btn"
            disabled={busy || Boolean(missingReason)}
          >
            {isAddMode ? <Upload size={17} /> : <Sparkles size={17} />}
            {busy ? 'Đang xử lý…' : isAddMode ? `Tải ${pageFiles.length || ''} ảnh & chia bài` : 'Chia bài & chấm'}
          </button>
          {missingReason && <span className="quick-missing-text">{missingReason}</span>}
        </div>
      )}
    </form>
  );
}
