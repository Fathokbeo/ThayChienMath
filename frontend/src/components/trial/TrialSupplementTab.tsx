import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, Loader2, Eye, EyeOff, CheckCircle2, AlertCircle } from 'lucide-react';
import api from '../../lib/api';
import { DIFF_LABEL, type SuppQuestion } from '../SupplementPanel';
import { toast } from '../Toast';
import {
  errMsg, fmtScore, toastTrialError,
  type TrialAssignment, type TrialStatus, type TrialSupplementData,
} from './shared';

type Props = {
  assignments: TrialAssignment[];
  selectedId: number | null;
  onSelectId: (id: number | null) => void;
  onStatus: (s: TrialStatus) => void;
  reloadStatus: () => void;
  onReloadAssignments: () => void;
};

const FORMATS = [
  { key: 'mc', label: 'Trắc nghiệm A/B/C/D' },
  { key: 'short', label: 'Trả lời ngắn' },
  { key: 'mixed', label: 'Trộn cả hai' },
] as const;

type SuppFormat = (typeof FORMATS)[number]['key'];

function QuestionCard({ q, index }: { q: SuppQuestion; index: number }) {
  const [showAns, setShowAns] = useState(false);
  return (
    <div className="supp-q">
      <div className="supp-q-text"><strong>Câu {index + 1}.</strong> {q.text}</div>
      {q.type === 'mc' && q.options && (
        <div className="supp-opts">
          {q.options.map((o, k) => {
            const letter = 'ABCD'[k];
            const right = showAns && letter === q.answer;
            return (
              <div key={k} className={`supp-opt ${right ? 'right' : ''}`}>
                <b>{letter}.</b> {o}
              </div>
            );
          })}
        </div>
      )}
      <div style={{ marginTop: 8 }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowAns((v) => !v)}>
          {showAns ? <><EyeOff size={14} /> Ẩn đáp án</> : <><Eye size={14} /> Xem đáp án</>}
        </button>
      </div>
      {showAns && (
        <div className="supp-ans">
          <div><b>Đáp án:</b> {q.answer}</div>
          {q.explanation && <div className="supp-expl">{q.explanation}</div>}
        </div>
      )}
    </div>
  );
}

// Tab "BT cá nhân hóa": AI soạn câu bổ trợ theo đề, ghép riêng cho từng học sinh đã chấm theo các câu làm sai
export default function TrialSupplementTab({
  assignments, selectedId, onSelectId, onStatus, reloadStatus, onReloadAssignments,
}: Props) {
  const [data, setData] = useState<TrialSupplementData | null>(null);
  const [loadedId, setLoadedId] = useState<number | null>(null);
  const [format, setFormat] = useState<SuppFormat>('mc');
  const [prompt, setPrompt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const prevGenRef = useRef(false);

  const assignment = assignments.find((a) => a.id === selectedId) || assignments[0] || null;
  const activeId = assignment?.id ?? null;

  useEffect(() => {
    if (activeId !== selectedId) onSelectId(activeId);
  }, [activeId, selectedId, onSelectId]);

  const load = async (id: number, silent = false) => {
    try {
      const { data: res } = await api.get<TrialSupplementData>(`/trial/assignments/${id}/supplement`);
      setData(res);
      setLoadedId(id);
    } catch (e) {
      if (!silent) toast.error(errMsg(e, 'Không tải được BT cá nhân hóa'));
      setLoadedId(id);
    }
  };

  useEffect(() => {
    if (activeId == null) return;
    let cancelled = false;
    api.get<TrialSupplementData>(`/trial/assignments/${activeId}/supplement`)
      .then((r) => { if (!cancelled) { setData(r.data); setLoadedId(activeId); } })
      .catch((e) => { if (!cancelled) { toast.error(errMsg(e, 'Không tải được BT cá nhân hóa')); setLoadedId(activeId); } });
    return () => { cancelled = true; };
  }, [activeId]);

  const loading = activeId != null && loadedId !== activeId;
  const activeData = activeId != null && loadedId === activeId ? data : null;
  const isGenerating = activeData?.supplement_status === 'generating';

  useEffect(() => {
    if (prevGenRef.current && !isGenerating) {
      reloadStatus();
      onReloadAssignments();
    }
    prevGenRef.current = isGenerating;
    if (!isGenerating || activeId == null) return;
    const t = window.setInterval(() => { load(activeId, true); }, 4000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGenerating, activeId]);

  const generate = async () => {
    if (activeId == null) return;
    if (activeData?.supplement && !window.confirm('Soạn lại sẽ thay toàn bộ BT cá nhân hóa của đề này (tốn 1 lượt). Tiếp tục?')) return;
    setSubmitting(true);
    try {
      const { data: res } = await api.post<{ message?: string; status?: TrialStatus }>(`/trial/assignments/${activeId}/supplement`, {
        format,
        prompt: prompt.trim() || undefined,
      });
      if (res.status) onStatus(res.status);
      toast.info(res.message || 'AI đang soạn BT cá nhân hóa — thường mất 1–2 phút');
      load(activeId, true);
    } catch (e) {
      toastTrialError(e, 'Không soạn được BT cá nhân hóa');
    } finally {
      setSubmitting(false);
    }
  };

  if (!assignment) {
    return (
      <div className="card" style={{ color: '#6E6E73', fontSize: '0.92rem' }}>
        Chưa có đề chấm nào. Sang tab <Link className="link" to="/cham-thu/de-cham">Đề chấm</Link> để tạo đề trước.
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={18} color="#1F5C68" /> Bài tập cá nhân hóa theo lỗi sai
          </h3>
          <select
            className="input"
            aria-label="Chọn đề"
            value={activeId ?? ''}
            onChange={(e) => onSelectId(Number(e.target.value))}
            style={{ flex: '1 1 220px', maxWidth: 360, minHeight: 38 }}
          >
            {assignments.map((a) => (
              <option key={a.id} value={a.id}>{a.title}</option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {FORMATS.map((f) => (
            <button
              key={f.key}
              type="button"
              className={`ph-chip ${format === f.key ? 'active' : ''}`}
              onClick={() => setFormat(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.86rem', fontWeight: 600 }}>
          Lệnh riêng cho AI <span style={{ fontWeight: 400, color: '#86868B' }}>(tùy chọn)</span>
          <textarea
            className="input"
            value={prompt}
            maxLength={1000}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="VD: Đổi số liệu, mức độ vừa sức, tập trung các lỗi sai hay gặp về dấu và điều kiện xác định."
          />
        </label>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" disabled={submitting || isGenerating} onClick={generate}>
            {isGenerating
              ? <><Loader2 size={15} style={{ animation: 'spin 0.8s linear infinite' }} /> AI đang soạn…</>
              : <><Sparkles size={15} /> {activeData?.supplement ? 'Soạn lại BT cá nhân hóa' : 'AI soạn BT cá nhân hóa'}</>}
          </button>
          <span style={{ fontSize: '0.8rem', color: '#6E6E73' }}>Tốn 1 lượt cho cả đề, tự ghép bài riêng cho từng học sinh đã chấm.</span>
        </div>

        {activeData?.supplement_status === 'failed' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#B04A2A', background: '#F8E6DF', borderRadius: 10, padding: '8px 12px', fontSize: '0.86rem' }}>
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span>Soạn BT không thành công{activeData.supplement_error ? `: ${activeData.supplement_error}` : ''} (lượt đã được hoàn lại).</span>
          </div>
        )}
      </div>

      {loading ? (
        <div className="card" style={{ color: '#86868B', textAlign: 'center', padding: '2rem' }}>Đang tải…</div>
      ) : isGenerating ? (
        <div className="card" style={{ color: '#515154', textAlign: 'center', padding: '2rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          <Loader2 size={24} color="#1F5C68" style={{ animation: 'spin 0.8s linear infinite' }} />
          <div>AI đang đọc đề và soạn câu bổ trợ — trang sẽ tự cập nhật khi xong.</div>
        </div>
      ) : activeData?.supplement_status === 'ready' ? (
        !activeData.students.length ? (
          <div className="card" style={{ color: '#6E6E73', textAlign: 'center', padding: '2rem', fontSize: '0.92rem' }}>
            Đã soạn xong ngân hàng câu bổ trợ cho đề này, nhưng chưa có học sinh nào được chấm bài.
            Hãy chấm bài ở tab <Link className="link" to="/cham-thu/but-do">Chấm bút đỏ</Link> để xem bài tập cá nhân hóa cho từng em.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {activeData.students.map((st) => (
              <section key={st.submission_id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <h4 style={{ margin: 0, fontSize: '1.02rem' }}>{st.student_name}</h4>
                  <span style={{ fontWeight: 700, color: '#1F5C68' }}>
                    {fmtScore(st.score)} / {st.max_score}
                  </span>
                </div>

                {st.items.length === 0 ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#3A7D5C', background: '#EEF6F0', borderRadius: 10, padding: '10px 12px', fontSize: '0.9rem', fontWeight: 600 }}>
                    <CheckCircle2 size={17} /> Em làm đúng hết — không cần câu bổ trợ.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {st.items.map((it) => {
                      const d = DIFF_LABEL[it.difficulty] || DIFF_LABEL.medium;
                      return (
                        <div key={it.key} className="supp-item supp-practice">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                            <strong>Luyện lại {it.label}</strong>
                            <span className={`badge ${d.cls}`}>{d.label}</span>
                            {it.source?.status === 'partial' && <span className="badge badge-gray">em đúng một phần</span>}
                          </div>
                          {it.questions.map((q, qi) => (
                            <QuestionCard key={qi} q={q} index={qi} />
                          ))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            ))}
          </div>
        )
      ) : (
        <div className="card" style={{ color: '#6E6E73', textAlign: 'center', padding: '2rem', fontSize: '0.92rem' }}>
          Chọn dạng câu hỏi rồi bấm “AI soạn BT cá nhân hóa” để tạo bài luyện riêng theo lỗi sai của từng học sinh.
        </div>
      )}
    </div>
  );
}
