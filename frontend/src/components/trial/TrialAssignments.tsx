import { useEffect, useId, useRef, useState } from 'react';
import { FileText, KeyRound, Trash2, Upload, Plus } from 'lucide-react';
import api from '../../lib/api';
import { useSavedCommand, type NoteScope } from '../../lib/aiCommand';
import useIsMobile from '../../lib/useIsMobile';
import AiCommandBox from '../AiCommandBox';
import { toast } from '../Toast';
import { ACCEPT_DOCS, errMsg, toastTrialError, trialFile, type TrialAssignment } from './shared';

type Props = { assignments: TrialAssignment[] | null; reload: () => void };

const MAX_MB = 20;
const label: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.86rem', fontWeight: 600, color: '#1D1D1F' };

function FilePick({ title, file, onPick }: { title: string; file: File | null; onPick: (f: File | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div style={label}>
      {title}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => ref.current?.click()}><Upload size={14} /> Chọn file</button>
        <span style={{ fontWeight: 400, fontSize: '0.82rem', color: file ? '#1D1D1F' : '#86868B', overflowWrap: 'anywhere', minWidth: 0 }}>{file ? file.name : 'PDF, Word, PowerPoint hoặc ảnh (JPG/PNG/WEBP), ≤ 20MB'}</span>
      </div>
      <input ref={ref} type="file" accept={ACCEPT_DOCS} hidden onChange={(e) => {
        const f = e.target.files?.[0] || null;
        e.target.value = '';
        if (f && f.size > MAX_MB * 1024 * 1024) { toast.error(`File quá lớn (tối đa ${MAX_MB}MB)`); return; }
        onPick(f);
      }} />
    </div>
  );
}

// Tab "Đề chấm": tạo đề (file đề + file đáp án) và danh sách đề đã tạo
export default function TrialAssignments({ assignments, reload }: Props) {
  const isMobile = useIsMobile();
  const cmdId = useId();
  const [title, setTitle] = useState('');
  const [maxScore, setMaxScore] = useState('10');
  const [note, setNote] = useState('');
  const [noteScope, setNoteScope] = useState<NoteScope>('this');
  const [usingSaved, setUsingSaved] = useState(false);
  const [clearingSaved, setClearingSaved] = useState(false);
  const noteDirtyRef = useRef(false);
  const { saved, clearSaved, reload: reloadSaved, setSaved } = useSavedCommand(false);
  const [pdf, setPdf] = useState<File | null>(null);
  const [answer, setAnswer] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [formKey, setFormKey] = useState(0);

  useEffect(() => {
    let active = true;
    reloadSaved().then((cmd) => {
      if (!active) return;
      if (cmd && !noteDirtyRef.current) {
        setNote(cmd);
        setUsingSaved(true);
      }
    });
    return () => { active = false; };
  }, [reloadSaved]);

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

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ms = Number(maxScore);
    if (!title.trim()) { toast.error('Nhập tên đề'); return; }
    if (!Number.isFinite(ms) || ms < 1 || ms > 100) { toast.error('Thang điểm từ 1 đến 100'); return; }
    if (!pdf || !answer) { toast.error('Chọn đủ file đề và file đáp án'); return; }
    const trimmedNote = note.trim();
    const fd = new FormData();
    fd.append('title', title.trim());
    fd.append('max_score', String(ms));
    fd.append('note', trimmedNote);
    fd.append('note_scope', noteScope);
    fd.append('pdf', pdf);
    fd.append('answer', answer);
    setBusy(true);
    try {
      await api.post('/trial/assignments', fd);
      const nextSaved = noteScope === 'all' ? trimmedNote : saved;
      if (noteScope === 'all') {
        setSaved(trimmedNote);
      }
      toast.success('Đã tạo đề chấm');
      setTitle('');
      setMaxScore('10');
      setNote(nextSaved);
      setNoteScope('this');
      noteDirtyRef.current = false;
      setUsingSaved(Boolean(nextSaved));
      setPdf(null);
      setAnswer(null);
      setFormKey((k) => k + 1);
      reload();
    } catch (err) { toastTrialError(err, 'Không tạo được đề'); } finally { setBusy(false); }
  };

  const remove = async (a: TrialAssignment) => {
    if (!window.confirm(`Xóa đề "${a.title}"? Toàn bộ bài làm đã tải lên và kết quả chấm của đề này cũng bị xóa.`)) return;
    try { await api.delete(`/trial/assignments/${a.id}`); toast.success('Đã xóa đề'); reload(); } catch (err) { toast.error(errMsg(err)); }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 5fr) minmax(0, 7fr)', gap: 16, alignItems: 'start' }}>
      <form key={formKey} data-tour="pg-td-form" className="card" onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h3 style={{ margin: 0, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: 8 }}><Plus size={18} /> Tạo đề chấm</h3>
        <label style={label}>
          Tên đề
          <input className="input" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="VD: Kiểm tra 15 phút — Hàm số" />
        </label>
        <label style={label}>
          Thang điểm
          <input className="input" type="number" min={1} max={100} step="any" value={maxScore} onChange={(e) => setMaxScore(e.target.value)} style={{ maxWidth: 140 }} />
        </label>
        <div style={label} data-tour="pg-td-command">
          <label htmlFor={cmdId}>
            Câu lệnh cho AI <span style={{ fontWeight: 400, color: '#86868B' }}>(tùy chọn)</span>
          </label>
          {usingSaved && saved && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: '0.78rem', fontWeight: 400, color: '#1F5C68', background: '#EEF5F6', borderRadius: 8, padding: '6px 10px' }}>
              <span>Đang lấy sẵn câu lệnh chung của bạn.</span>
              <button
                type="button"
                disabled={busy || clearingSaved}
                onClick={handleClearSaved}
                style={{ background: 'none', border: 'none', padding: 0, color: '#B04A2A', font: 'inherit', fontSize: '0.78rem', fontWeight: 600, cursor: busy || clearingSaved ? 'default' : 'pointer', textDecoration: 'underline' }}
              >
                {clearingSaved ? 'Đang bỏ…' : 'Bỏ câu lệnh chung'}
              </button>
            </div>
          )}
          <AiCommandBox
            id={cmdId}
            value={note}
            onChange={(v) => { noteDirtyRef.current = true; setNote(v); }}
            scope={noteScope}
            onScopeChange={setNoteScope}
            disabled={busy}
            rows={3}
          />
        </div>
        <FilePick title="File đề" file={pdf} onPick={setPdf} />
        <FilePick title="File đáp án / barem" file={answer} onPick={setAnswer} />
        <button type="submit" data-tour="pg-td-submit" className="btn btn-primary" disabled={busy}>{busy ? 'Đang tải lên…' : 'Tạo đề'}</button>
      </form>

      <div className="card" data-tour="pg-td-list">
        <h3 style={{ margin: '0 0 10px', fontSize: '1.05rem' }}>Đề đã tạo</h3>
        {assignments === null ? <div style={{ color: '#86868B' }}>Đang tải…</div>
          : !assignments.length ? <div style={{ color: '#86868B', fontSize: '0.9rem' }}>Chưa có đề nào. Tạo đề đầu tiên ở khung bên cạnh, sau đó sang tab “Chấm bút đỏ” để tải bài làm của học sinh.</div>
            : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {assignments.map((a) => (
                  <div key={a.id} className="trial-row-card" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{a.title}</div>
                      <div style={{ fontSize: '0.8rem', color: '#6E6E73', marginTop: 2 }}>
                        Thang {a.max_score} điểm · {a.submission_count} bài đã nộp · {a.graded_count} bài đã chấm
                      </div>
                      <div style={{ display: 'flex', gap: '4px 14px', flexWrap: 'wrap', marginTop: 6, fontSize: '0.84rem' }}>
                        <a className="link" href={trialFile(a.pdf_file)} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><FileText size={14} /> {a.pdf_name || 'File đề'}</a>
                        <a className="link" href={trialFile(a.answer_file)} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><KeyRound size={14} /> {a.answer_name || 'File đáp án'}</a>
                      </div>
                      {a.note && <div style={{ fontSize: '0.8rem', color: '#515154', marginTop: 6, whiteSpace: 'pre-line' }}>{a.note}</div>}
                    </div>
                    <button type="button" className="btn btn-ghost btn-sm" style={{ color: '#B04A2A' }} onClick={() => remove(a)} aria-label={`Xóa đề ${a.title}`}><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
            )}
      </div>
    </div>
  );
}
