// Mục "Bổ trợ" ở trang bài tập (giáo viên): AI đọc file đề BTVN và soạn SẴN 2–3 câu luyện thêm cho MỖI câu
// của đề (tùy câu dễ hay khó). Giáo viên tự viết lệnh cho AI và chọn dạng câu (trắc nghiệm A/B/C/D, trả lời ngắn,
// hoặc trộn). Sau khi bài được chấm, học sinh làm sai câu nào sẽ nhận các câu bổ trợ của câu đó.
import { useEffect, useRef, useState } from 'react';
import api from '../lib/api';
import { toast } from './Toast';
import { Sparkles, Loader2, Trash2, ChevronDown, ChevronRight, RefreshCw, Info } from 'lucide-react';

export type SuppQuestion = { type: 'mc' | 'short'; text: string; options?: string[]; answer: string; explanation?: string };
export type SuppItem = { key: string; part: string; number: number; label: string; difficulty: 'easy' | 'medium' | 'hard'; questions: SuppQuestion[] };
type State = {
  supplement: { generated_at: string; format: string; items: SuppItem[] } | null;
  prompt: string; generating: boolean; error: string | null; has_pdf: boolean; ai_ready: boolean;
};

const FORMATS = [
  { key: 'mc', label: 'Trắc nghiệm A/B/C/D' },
  { key: 'short', label: 'Trả lời ngắn' },
  { key: 'mixed', label: 'Trộn cả hai' },
] as const;
export const DIFF_LABEL: Record<string, { label: string; cls: string }> = {
  easy: { label: 'Dễ', cls: 'badge-green' },
  medium: { label: 'Trung bình', cls: 'badge-orange' },
  hard: { label: 'Khó', cls: 'badge-red' },
};
const PROMPT_HINT = 'Ví dụ: Soạn câu cùng dạng với câu gốc nhưng đổi số liệu, mức độ vừa sức học sinh lớp 12 trung bình. Phương án nhiễu là các lỗi sai hay gặp (quên đổi dấu, nhầm công thức…).';

// Hiện 1 câu bổ trợ (dùng chung cho trang giáo viên và học sinh)
export function SuppQuestionView({ q, index, showAnswer = true, withDelete = false }: { q: SuppQuestion; index: number; showAnswer?: boolean; withDelete?: boolean }) {
  return (
    <div className={`supp-q${withDelete ? ' has-del' : ''}`}>
      <div className="supp-q-text"><strong>Câu {index + 1}.</strong> {q.text}</div>
      {q.type === 'mc' && q.options && (
        <div className="supp-opts">
          {q.options.map((o, k) => {
            const letter = 'ABCD'[k];
            const right = showAnswer && letter === q.answer;
            return <div key={k} className={`supp-opt ${right ? 'right' : ''}`}><b>{letter}.</b> {o}</div>;
          })}
        </div>
      )}
      {showAnswer && (
        <div className="supp-ans">
          {q.type === 'short' && <div><b>Đáp án:</b> {q.answer}</div>}
          {q.type === 'mc' && <div><b>Đáp án:</b> {q.answer}</div>}
          {q.explanation && <div className="supp-expl">{q.explanation}</div>}
        </div>
      )}
    </div>
  );
}

export default function SupplementPanel({ homeworkId }: { homeworkId: number }) {
  const [st, setSt] = useState<State | null>(null);
  const [prompt, setPrompt] = useState('');
  const [format, setFormat] = useState<string>('mc');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const loadedPrompt = useRef(false);

  const load = async () => {
    try {
      const { data } = await api.get(`/homework/${homeworkId}/supplement`);
      setSt(data);
      if (!loadedPrompt.current) {
        loadedPrompt.current = true;
        setPrompt(data.prompt || '');
        if (data.supplement?.format) setFormat(data.supplement.format);
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Không tải được bài tập bổ trợ');
    }
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [homeworkId]);
  // Đang soạn → hỏi lại mỗi 4 giây
  useEffect(() => {
    if (!st?.generating) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st?.generating]);

  const generate = async () => {
    if (st?.supplement && !confirm('Soạn lại sẽ thay toàn bộ câu bổ trợ hiện có. Tiếp tục?')) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/homework/${homeworkId}/supplement`, { prompt, format });
      setSt(data);
      toast.info('AI đang soạn bài tập bổ trợ — thường mất 1–3 phút, có thể rời trang rồi quay lại.');
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Không bắt đầu soạn được');
    } finally {
      setBusy(false);
    }
  };

  const saveItems = async (items: SuppItem[], msg?: string) => {
    try {
      await api.put(`/homework/${homeworkId}/supplement`, { items, format: st?.supplement?.format });
      if (msg) toast.success(msg);
      load();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi lưu');
    }
  };
  const removeQuestion = (it: SuppItem, qi: number) => {
    if (!st?.supplement || !confirm('Xóa câu bổ trợ này?')) return;
    const items = st.supplement.items
      .map((x) => (x.key === it.key ? { ...x, questions: x.questions.filter((_, k) => k !== qi) } : x))
      .filter((x) => x.questions.length > 0);
    saveItems(items, 'Đã xóa câu');
  };
  const clearAll = async () => {
    if (!confirm('Xóa toàn bộ bài tập bổ trợ của bài này?')) return;
    await api.delete(`/homework/${homeworkId}/supplement`).catch(() => null);
    toast.success('Đã xóa bài tập bổ trợ');
    load();
  };

  const toggle = (key: string) => setOpen((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  if (!st) return <div style={{ color: '#86868B', padding: '2rem', textAlign: 'center' }}>Đang tải…</div>;
  const items = st.supplement?.items || [];
  const total = items.reduce((n, it) => n + it.questions.length, 0);
  const generating = st.generating || busy;

  return (
    <div className="supp-panel">
      <div className="card" style={{ padding: '1rem 1.1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <Sparkles size={17} color="#6E5A94" />
          <strong style={{ fontSize: '0.95rem' }}>AI soạn bài tập bổ trợ</strong>
        </div>
        <div style={{ fontSize: '0.8rem', color: '#6E6E73', lineHeight: 1.55, marginBottom: 10 }}>
          AI đọc file đề và soạn sẵn <strong>2–3 câu luyện thêm cho mỗi câu</strong> (câu dễ 2 câu, câu trung bình/khó 3 câu).
          Sau khi bài được chấm, học sinh làm sai câu nào sẽ nhận các câu bổ trợ của câu đó.
        </div>
        <label className="label">Dạng câu bổ trợ</label>
        <div className="supp-formats" role="radiogroup" aria-label="Dạng câu bổ trợ">
          {FORMATS.map((f) => (
            <button key={f.key} type="button" role="radio" aria-checked={format === f.key} className={`ph-chip${format === f.key ? ' active' : ''}`} onClick={() => setFormat(f.key)} disabled={generating}>{f.label}</button>
          ))}
        </div>
        <label className="label">Lệnh cho AI (tự viết)</label>
        <textarea className="input" rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={PROMPT_HINT} disabled={generating} />
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}>
          <button className="btn btn-primary btn-sm" onClick={generate} disabled={generating || !st.has_pdf || !st.ai_ready}
            title={!st.has_pdf ? 'Bài tập chưa có file đề (PDF)' : !st.ai_ready ? 'AI chưa bật (admin dán khóa Claude ở trang Tổng quan)' : undefined}>
            {generating ? <Loader2 size={14} className="spin" /> : st.supplement ? <RefreshCw size={14} /> : <Sparkles size={14} />}
            {generating ? 'AI đang soạn…' : st.supplement ? 'Soạn lại' : 'AI soạn bổ trợ'}
          </button>
          {!st.has_pdf && <span style={{ fontSize: '0.78rem', color: '#B04A2A' }}>Cần tải file đề (PDF) cho bài tập trước.</span>}
          {st.has_pdf && !st.ai_ready && <span style={{ fontSize: '0.78rem', color: '#B04A2A' }}>AI chưa bật — admin dán khóa Claude ở trang Tổng quan.</span>}
          {st.error && !generating && <span style={{ fontSize: '0.78rem', color: '#B04A2A' }}>{st.error}</span>}
        </div>
      </div>

      {items.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
            <div style={{ fontSize: '0.86rem', color: '#515154' }}>
              <strong>{total}</strong> câu bổ trợ cho <strong>{items.length}</strong> câu của đề
              {st.supplement?.generated_at && <span style={{ color: '#86868B' }}> · soạn lúc {new Date(st.supplement.generated_at).toLocaleString('vi-VN')}</span>}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn btn-ghost btn-sm" onClick={() => setOpen(open.size ? new Set() : new Set(items.map((it) => it.key)))}>{open.size ? 'Thu gọn tất cả' : 'Mở tất cả'}</button>
              <button className="btn btn-ghost btn-sm" style={{ color: '#B04A2A' }} onClick={clearAll}><Trash2 size={13} /> Xóa hết</button>
            </div>
          </div>
          <div className="list">
            {items.map((it) => {
              const isOpen = open.has(it.key);
              const d = DIFF_LABEL[it.difficulty] || DIFF_LABEL.medium;
              return (
                <div key={it.key} className="supp-item">
                  <button type="button" className="supp-item-head" onClick={() => toggle(it.key)} aria-expanded={isOpen}>
                    {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    <span style={{ fontWeight: 700 }}>{it.label}</span>
                    <span className={`badge ${d.cls}`}>{d.label}</span>
                    <span style={{ marginLeft: 'auto', fontSize: '0.8rem', color: '#86868B' }}>{it.questions.length} câu bổ trợ</span>
                  </button>
                  {isOpen && (
                    <div className="supp-item-body">
                      {it.questions.map((q, qi) => (
                        <div key={qi} style={{ position: 'relative' }}>
                          <SuppQuestionView q={q} index={qi} withDelete />
                          <button className="btn btn-ghost btn-sm btn-icon supp-del" title="Xóa câu này" onClick={() => removeQuestion(it, qi)}><Trash2 size={13} /></button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', fontSize: '0.76rem', color: '#86868B', marginTop: 10, lineHeight: 1.5 }}>
            <Info size={13} style={{ flexShrink: 0, marginTop: 2 }} />
            Phần "BT bổ trợ" phía học sinh đang được chuẩn bị, chưa hiện cho học sinh.
          </div>
        </div>
      )}
      {!items.length && !generating && (
        <div style={{ color: '#86868B', fontSize: '0.85rem', padding: '1.5rem', textAlign: 'center' }}>Chưa có bài tập bổ trợ cho bài này.</div>
      )}
    </div>
  );
}
