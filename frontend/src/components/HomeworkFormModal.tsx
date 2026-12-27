// Hộp "Thêm / Sửa bài tập về nhà" — dùng chung cho trang lớp (ClassDetail) và mục "Chấm bài" (TeacherHomework).
// Tự giữ trạng thái form; mỗi lần mở lại thì nạp lại từ bài đang sửa (hoặc form trống cho bài mới).
import { useEffect, useRef, useState } from 'react';
import api, { fileUrl } from '../lib/api';
import { useSavedCommand, type NoteScope } from '../lib/aiCommand';
import Modal from './Modal';
import VideoPlayer from './VideoPlayer';
import FileViewer from './FileViewer';
import PartsEditor from './PartsEditor';
import HsaEditor from './HsaEditor';
import useIsMobile from '../lib/useIsMobile';
import { toast } from './Toast';
import { buildContentSections } from '../lib/classContent';
import { emptyPartsConfig, normalizePartsConfig, computeMaxScore, anyPartEnabled, type PartsConfig, emptyHsaConfig, parseHsaConfig, hsaMaxScore, type HsaConfig, type ExamType } from '../lib/homeworkParts';
import { Upload, Eye, Trash2, Paperclip, Video } from 'lucide-react';

// Đề / đáp án: PDF, Word, PowerPoint (máy chủ tự đổi Word, PowerPoint sang PDF)
const ACCEPT_HW_DOCS = '.pdf,.doc,.docx,.ppt,.pptx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation';

// Giờ nhập ở ô datetime-local là GIỜ ĐỊA PHƯƠNG. Lưu dạng ISO (UTC) để khi so "đến hạn"
// (đáp án/video mở, hạn nộp) khớp đúng múi giờ, không bị lệch.
export function localInputToISO(v: string): string {
  if (!v) return '';
  const d = new Date(v); // chuỗi datetime-local được hiểu theo giờ địa phương trình duyệt
  return isNaN(d.getTime()) ? v : d.toISOString();
}
// Đổi ngược giá trị đã lưu (ISO mới, hoặc chuỗi giờ-địa-phương cũ) về giá trị cho ô datetime-local.
export function isoToLocalInput(v: string | null | undefined): string {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d.getTime())) return String(v).slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Bài CÙNG một chương (chapterId null/'' = nhóm "Chưa phân chương"). Dùng để đánh số ĐỘC LẬP theo từng chương.
export function chapterScoped(items: any[] | undefined, chapterId: any) {
  const norm = (v: any) => (v === undefined || v === null || v === '' ? null : Number(v));
  const cid = norm(chapterId);
  return (items || []).filter((x: any) => norm(x.chapter_id) === cid);
}
// Số thứ tự mặc định cho bài MỚI trong chương (= số bài hiện có trong chương đó + 1).
export const nextOrderInChapter = (items: any[] | undefined, chapterId: any) => chapterScoped(items, chapterId).length + 1;
// Vị trí hiện tại của một bài trong danh sách CÙNG CHƯƠNG — khớp đúng số hiển thị trên thẻ ngoài giao diện.
export function positionInChapter(items: any[] | undefined, chapterId: any, itemId: number) {
  const scoped = chapterScoped(items, chapterId);
  const idx = scoped.findIndex((x: any) => x.id === itemId);
  return idx >= 0 ? idx + 1 : scoped.length + 1;
}

type Props = {
  open: boolean;
  onClose: () => void;
  classId: number | string;
  chapters: any[];
  homework: any[]; // bài tập hiện có của lớp — để đánh số thứ tự trong chương
  editing?: any | null; // null = thêm bài mới
  chapterId?: number | null; // chọn sẵn chương khi thêm bài mới
  onSaved: () => void; // sau khi lưu / xóa file — trang cha tải lại dữ liệu
};

const emptyForm = { title: '', description: '', due_date: '', answer_visible_date: '', max_score: '10', grading_note: '', chapter_id: '', solution_video_url: '', hw_order: '0', max_attempts: '', exam_type: 'thpt' as ExamType, time_limit_minutes: '' };

export default function HomeworkFormModal({ open, onClose, classId, chapters, homework, editing = null, chapterId = null, onSaved }: Props) {
  const isMobile = useIsMobile();
  const [editingHw, setEditingHw] = useState<any>(null);
  const [hwForm, setHwForm] = useState(emptyForm);
  const [noteScope, setNoteScope] = useState<NoteScope>('this');
  const [usingSaved, setUsingSaved] = useState(false);
  const [clearingSaved, setClearingSaved] = useState(false);
  const noteDirtyRef = useRef(false);
  const openSeqRef = useRef(0);
  const { saved, clearSaved, reload: reloadSaved } = useSavedCommand(false);
  const [hwParts, setHwParts] = useState<PartsConfig>(emptyPartsConfig());
  const [hsaConfig, setHsaConfig] = useState<HsaConfig>(emptyHsaConfig());
  const [hwFiles, setHwFiles] = useState<{ pdf?: File; answer?: File }>({});
  const [loading, setLoading] = useState(false);
  const [viewFiles, setViewFiles] = useState<string[] | null>(null);
  const pdfRef = useRef<HTMLInputElement>(null);
  const answerRef = useRef<HTMLInputElement>(null);

  // Mỗi lần mở: nạp bài đang sửa, hoặc form trống (chọn sẵn chương + số thứ tự tiếp theo trong chương)
  useEffect(() => {
    if (!open) return;
    const seq = ++openSeqRef.current;
    const h = editing;
    setEditingHw(h || null);
    setNoteScope('this');
    setUsingSaved(false);
    noteDirtyRef.current = false;
    setHwForm(h ? {
      title: h.title, description: h.description || '',
      due_date: isoToLocalInput(h.due_date),
      answer_visible_date: isoToLocalInput(h.answer_visible_date),
      max_score: String(h.max_score),
      grading_note: h.grading_note || '',
      chapter_id: h.chapter_id ? String(h.chapter_id) : '',
      solution_video_url: h.solution_video_url || '',
      max_attempts: h.max_attempts ? String(h.max_attempts) : '',
      hw_order: String(positionInChapter(homework, h.chapter_id, h.id)),
      exam_type: h.exam_type === 'hsa' ? 'hsa' : 'thpt',
      time_limit_minutes: h.time_limit_minutes ? String(h.time_limit_minutes) : '',
    } : { ...emptyForm, chapter_id: chapterId ? String(chapterId) : '', hw_order: String(nextOrderInChapter(homework, chapterId ?? null)) });
    setHwParts(h ? normalizePartsConfig(h.parts_config) : emptyPartsConfig());
    setHsaConfig(h ? (parseHsaConfig(h.hsa_config) || emptyHsaConfig()) : emptyHsaConfig());
    setHwFiles({});

    if (!h) {
      reloadSaved().then((cmd) => {
        if (openSeqRef.current !== seq) return;
        if (cmd && !noteDirtyRef.current) {
          setHwForm((prev) => ({ ...prev, grading_note: cmd }));
          setUsingSaved(true);
        }
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleClearSaved = async () => {
    if (clearingSaved) return;
    const prevSaved = saved;
    setClearingSaved(true);
    try {
      await clearSaved();
      setUsingSaved(false);
      setHwForm((prev) => (prev.grading_note === prevSaved ? { ...prev, grading_note: '' } : prev));
      toast.success('Đã bỏ câu lệnh chung');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Không bỏ được câu lệnh chung');
    } finally {
      setClearingSaved(false);
    }
  };

  // Ô chọn chương: kèm tên phần để khỏi nhầm chương trùng tên giữa các phần.
  const chapterOptions = buildContentSections(chapters || [], [], []).sections.flatMap((sec) =>
    sec.groups.map((g: any) => <option key={g.chapter.id} value={g.chapter.id}>{sec.label} · {g.chapter.title}</option>)
  );

  // Xóa file đề / file đáp án đã lưu của bài tập đang sửa
  const deleteHwFile = async (kind: 'pdf' | 'answer') => {
    if (!editingHw) return;
    try {
      await api.delete(`/homework/${editingHw.id}/files/${kind}`);
      setEditingHw(kind === 'pdf' ? { ...editingHw, pdf_file: null, pdf_name: null } : { ...editingHw, answer_file: null, answer_name: null });
      onSaved();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi xóa file');
    }
  };

  const saveHw = async () => {
    if (!hwForm.title) { toast.error('Cần tiêu đề bài tập'); return; }
    setLoading(true);
    try {
      const body = new FormData();
      // Thang điểm = thang giáo viên chọn (để quy đổi, chỉ áp dụng THPT). Mặc định bám theo tổng điểm các câu.
      // Mốc thời gian: đổi giờ địa phương -> ISO để so "đến hạn" đúng múi giờ.
      Object.entries(hwForm).forEach(([k, v]) =>
        body.append(k, (k === 'due_date' || k === 'answer_visible_date') ? localInputToISO(v) : v));
      body.append('note_scope', noteScope);
      body.append('parts_config', JSON.stringify(hwParts));
      body.append('hsa_config', JSON.stringify(hsaConfig));
      if (hwFiles.pdf) body.append('pdf_file', hwFiles.pdf);
      if (hwFiles.answer) body.append('answer_file', hwFiles.answer);

      if (editingHw) {
        await api.put(`/homework/${editingHw.id}`, body);
        toast.success('Đã cập nhật');
      } else {
        await api.post(`/classes/${classId}/homework`, body);
        toast.success('Đã thêm bài tập');
      }
      onClose();
      onSaved();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Modal open={open} onClose={onClose} title={editingHw ? 'Sửa bài tập' : 'Thêm bài tập về nhà'} size="lg" guide="hw-new"
        footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn btn-primary" onClick={saveHw} disabled={loading}>{loading ? 'Đang lưu...' : 'Lưu'}</button></>}>
        <div className="form-group" data-tour="hwf-title">
          <label className="label">Tiêu đề *</label>
          <input className="input" placeholder="Tên bài tập" value={hwForm.title} onChange={(e) => setHwForm({ ...hwForm, title: e.target.value })} />
        </div>
        <div data-tour="hwf-chapter" style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 2fr) minmax(0, 1fr)', gap: 12 }}>
          <div className="form-group">
            <label className="label">Chương</label>
            <select className="input" value={hwForm.chapter_id} onChange={(e) => setHwForm({ ...hwForm, chapter_id: e.target.value })}>
              <option value="">— Chưa phân chương —</option>
              {chapterOptions}
            </select>
          </div>
          <div className="form-group">
            <label className="label">Thứ tự</label>
            <input className="input" type="number" min={0} value={hwForm.hw_order} onChange={(e) => setHwForm({ ...hwForm, hw_order: e.target.value })} />
          </div>
        </div>
        <div className="form-group">
          <label className="label">Mô tả / Hướng dẫn</label>
          <textarea className="input" rows={3} value={hwForm.description} onChange={(e) => setHwForm({ ...hwForm, description: e.target.value })} />
        </div>
        <div className="form-group" data-tour="hwf-kind">
          <label className="label">Kiểu bài</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {([
              { key: 'thpt' as ExamType, title: 'Lựa chọn 1 — THPT (mặc định)', desc: 'Nộp bài như hiện tại: Trắc nghiệm / Đúng-Sai / Trả lời ngắn / Tự luận, điểm quy đổi về Thang điểm.' },
              { key: 'hsa' as ExamType, title: 'Lựa chọn 2 — HSA', desc: 'Mỗi câu tự chọn Trắc nghiệm hoặc Trả lời ngắn, luôn 1 điểm/câu. Điểm cuối = tổng điểm đạt được, không quy đổi.' },
            ]).map((o) => {
              const active = hwForm.exam_type === o.key;
              return (
                <button key={o.key} type="button" onClick={() => setHwForm({ ...hwForm, exam_type: o.key })}
                  style={{
                    textAlign: 'left', flex: '1 1 260px', minWidth: 220, cursor: 'pointer',
                    border: `1.5px solid ${active ? '#1F5C68' : '#D2D2D7'}`, background: active ? '#EEF5F6' : 'white',
                    borderRadius: 10, padding: '8px 12px',
                  }}>
                  <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#1D1D1F' }}>{o.title}</div>
                  <div style={{ fontSize: '0.74rem', color: '#6E6E73', marginTop: 4, lineHeight: 1.5 }}>{o.desc}</div>
                </button>
              );
            })}
          </div>
        </div>
        {hwForm.exam_type === 'hsa' ? (
          <>
            <div className="form-group">
              <label className="label">Cấu hình câu hỏi (HSA)</label>
              <HsaEditor value={hsaConfig} onChange={setHsaConfig} />
            </div>
            <div className="form-group">
              <label className="label">Thời gian làm bài (phút)</label>
              <input className="input" type="number" min={1} step={1} placeholder="Không giới hạn thời gian"
                value={hwForm.time_limit_minutes} onChange={(e) => setHwForm({ ...hwForm, time_limit_minutes: e.target.value })} />
              <div style={{ fontSize: '0.72rem', color: '#6E6E73', marginTop: 4, lineHeight: 1.5 }}>
                Học sinh bấm <strong>"Làm bài"</strong> mới bắt đầu tính giờ — hết thời gian này mà chưa nộp sẽ{' '}
                <strong>tự động nộp bài</strong>, không phụ thuộc "Hạn nộp bài" chung ở dưới. Để trống = không giới hạn thời gian làm bài.
              </div>
            </div>
          </>
        ) : (
          <div className="form-group" data-tour="hwf-parts">
            <label className="label">Kiểu nộp bài</label>
            <div style={{ fontSize: '0.75rem', color: '#6E6E73', margin: '2px 0 10px', lineHeight: 1.6 }}>
              Chọn các phần học sinh sẽ làm. Thứ tự khi làm bài: Trắc nghiệm → Đúng/Sai → Trả lời ngắn → Tự luận.
              Trắc nghiệm/Đúng-Sai/Trả lời ngắn được <strong>chấm tự động</strong> theo đáp án &amp; điểm bạn đặt.
              Câu nào <strong>để trống đáp án</strong> → AI tự đọc từ <strong>File đáp án (PDF)</strong> bên dưới để chấm. Phần tự luận do AI chấm theo file đáp án.
            </div>
            <PartsEditor
              value={hwParts}
              onChange={setHwParts}
              gradingNote={hwForm.grading_note}
              onGradingNoteChange={(v) => { noteDirtyRef.current = true; setHwForm((prev) => ({ ...prev, grading_note: v })); }}
              noteScope={noteScope}
              onNoteScopeChange={setNoteScope}
              usingSaved={!editingHw && usingSaved && Boolean(saved)}
              clearingSaved={clearingSaved}
              onClearSaved={handleClearSaved}
            />
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 }}>
          <div className="form-group" data-tour="hwf-score">
            <label className="label">Thang điểm{hwForm.exam_type === 'thpt' && anyPartEnabled(hwParts) ? ' (quy đổi về)' : ''}</label>
            {hwForm.exam_type === 'hsa' ? (
              <div className="input" style={{ background: '#F2F2F4', color: '#6E6E73', display: 'flex', alignItems: 'center' }}>
                {hsaMaxScore(hsaConfig)} điểm (tự động = số câu, không quy đổi)
              </div>
            ) : (
            <input className="input" type="number" min={1} step={0.5}
              value={hwForm.max_score}
              onChange={(e) => setHwForm({ ...hwForm, max_score: e.target.value })} />
            )}
            {hwForm.exam_type === 'thpt' && anyPartEnabled(hwParts) && (
              <div style={{ fontSize: '0.72rem', color: '#6E6E73', marginTop: 4, lineHeight: 1.5 }}>
                Tổng điểm các câu: <strong>{computeMaxScore(hwParts)}</strong>. Điểm cuối = (điểm đạt ÷ tổng) × thang điểm.{' '}
                {computeMaxScore(hwParts) > 0 && String(computeMaxScore(hwParts)) !== String(hwForm.max_score) && (
                  <button type="button" className="btn btn-ghost btn-sm" style={{ padding: '0 6px', height: 'auto' }}
                    onClick={() => setHwForm({ ...hwForm, max_score: String(computeMaxScore(hwParts)) })}>
                    Đặt = {computeMaxScore(hwParts)} (không quy đổi)
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="form-group" data-tour="hwf-due">
            <label className="label">Hạn nộp bài</label>
            <input className="input" type="datetime-local" value={hwForm.due_date} onChange={(e) => setHwForm({ ...hwForm, due_date: e.target.value })} />
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 }}>
          <div className="form-group" data-tour="hwf-answer-time">
            <label className="label">Thời gian xem đáp án</label>
            <input className="input" type="datetime-local" value={hwForm.answer_visible_date} onChange={(e) => setHwForm({ ...hwForm, answer_visible_date: e.target.value })} />
          </div>
          <div className="form-group" data-tour="hwf-attempts">
            <label className="label">Số lần nộp tối đa</label>
            <input className="input" type="number" min={1} step={1} placeholder="Không giới hạn"
              value={hwForm.max_attempts} onChange={(e) => setHwForm({ ...hwForm, max_attempts: e.target.value })} />
            <div style={{ fontSize: '0.72rem', color: '#6E6E73', marginTop: 4 }}>Để trống = học sinh được nộp lại không giới hạn.</div>
          </div>
        </div>
        <div className="form-group" data-tour="hwf-video">
          <label className="label">Link video chữa bài (YouTube)</label>
          <input className="input" placeholder="https://youtube.com/watch?v=..." value={hwForm.solution_video_url} onChange={(e) => setHwForm({ ...hwForm, solution_video_url: e.target.value })} />
          <div style={{ fontSize: '0.75rem', color: '#6E6E73', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
            <Video size={12} /> Học sinh sẽ xem được video chữa cùng lúc với đáp án (theo "Thời gian xem đáp án").
          </div>
        </div>
        {hwForm.solution_video_url && (
          <div style={{ marginBottom: '1rem', borderRadius: 8, overflow: 'hidden' }}>
            <VideoPlayer url={hwForm.solution_video_url} type="youtube" />
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 }}>
          <div className="form-group" data-tour="hwf-pdf">
            <label className="label">File đề bài (PDF, Word, PowerPoint)</label>
            <div className="dropzone" style={{ padding: '1rem' }} onClick={() => pdfRef.current?.click()}>
              {hwFiles.pdf ? <span style={{ color: '#3A7D5C', fontSize: '0.85rem' }}>✓ {hwFiles.pdf.name}</span> : <span style={{ fontSize: '0.82rem' }}><Upload size={16} style={{ verticalAlign: 'middle' }} /> Chọn file đề</span>}
            </div>
            <input ref={pdfRef} type="file" accept={ACCEPT_HW_DOCS} hidden onChange={(e) => { if (e.target.files?.[0]) setHwFiles({ ...hwFiles, pdf: e.target.files[0] }); }} />
          </div>
          <div className="form-group" data-tour="hwf-answer">
            <label className="label">File đáp án (PDF, Word, PowerPoint)</label>
            <div className="dropzone" style={{ padding: '1rem' }} onClick={() => answerRef.current?.click()}>
              {hwFiles.answer ? <span style={{ color: '#3A7D5C', fontSize: '0.85rem' }}>✓ {hwFiles.answer.name}</span> : <span style={{ fontSize: '0.82rem' }}><Upload size={16} style={{ verticalAlign: 'middle' }} /> Chọn file đáp án</span>}
            </div>
            <input ref={answerRef} type="file" accept={ACCEPT_HW_DOCS} hidden onChange={(e) => { if (e.target.files?.[0]) setHwFiles({ ...hwFiles, answer: e.target.files[0] }); }} />
          </div>
        </div>

        {/* File đã lưu của bài tập (khi sửa): xem / xóa. Chọn file mới ở trên sẽ thay file cũ khi lưu. */}
        {editingHw && (editingHw.pdf_file || editingHw.answer_file) && (
          <div className="form-group">
            <label className="label">File đã đính kèm</label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {([
                { kind: 'pdf' as const, file: editingHw.pdf_file, name: editingHw.pdf_name || 'File đề bài.pdf', badge: 'Đề bài', color: '#B8673E', cls: 'badge-orange', replacing: !!hwFiles.pdf },
                { kind: 'answer' as const, file: editingHw.answer_file, name: editingHw.answer_name || 'File đáp án.pdf', badge: 'Đáp án', color: '#3A7D5C', cls: 'badge-green', replacing: !!hwFiles.answer },
              ]).filter((a) => a.file).map((a) => (
                <div key={a.kind} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', background: '#FAFAFC', border: '1px solid #E8E8ED', borderRadius: 6, padding: '0.4rem 0.6rem', opacity: a.replacing ? 0.5 : 1 }}>
                  <Paperclip size={13} color={a.color} style={{ flexShrink: 0 }} />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textDecoration: a.replacing ? 'line-through' : 'none' }} title={a.name}>
                    {a.name} <span className={`badge ${a.cls}`} style={{ marginLeft: 6 }}>{a.replacing ? 'Sẽ được thay' : a.badge}</span>
                  </span>
                  <button className="btn btn-ghost btn-sm" onClick={() => setViewFiles([fileUrl(`/uploads/homework/${a.file}`)])}><Eye size={13} /> Xem</button>
                  <button className="btn btn-ghost btn-sm btn-icon" style={{ color: '#B04A2A' }} title="Xóa file"
                    onClick={() => { if (confirm(`Xóa file "${a.name}"?`)) deleteHwFile(a.kind); }}>
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
      {viewFiles && <FileViewer files={viewFiles} onClose={() => setViewFiles(null)} />}
    </>
  );
}
