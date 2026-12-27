import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, Loader2, Eye, EyeOff, CheckCircle2, AlertCircle, RotateCcw } from 'lucide-react';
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

// Tab "BT cá nhân hóa": AI tự soạn (miễn phí) khi bấm AI chấm bài đầu tiên của đề — mỗi câu của đề 3 câu, dạng trộn;
// ghép riêng cho từng học sinh đã chấm theo các câu làm sai. POST chỉ dùng để "Thử lại" (không body, không trừ lượt).
export default function TrialSupplementTab({
  assignments, selectedId, onSelectId, onStatus, reloadStatus, onReloadAssignments,
}: Props) {
  const [data, setData] = useState<TrialSupplementData | null>(null);
  const [loadedId, setLoadedId] = useState<number | null>(null);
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

  // Thử lại / soạn khi còn 'none' — không cần body, không trừ lượt
  const generate = async () => {
    if (activeId == null) return;
    setSubmitting(true);
    try {
      const { data: res } = await api.post<{ message?: string; status?: TrialStatus }>(`/trial/assignments/${activeId}/supplement`);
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
            data-tour="pg-ts-select"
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

        <div style={{ fontSize: '0.8rem', color: '#6E6E73' }}>
          Miễn phí, đi kèm lượt chấm: AI tự soạn 3 câu luyện thêm cho mỗi câu của đề và ghép bài riêng cho từng học sinh đã chấm.
        </div>

        {activeData?.supplement_status === 'failed' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#B04A2A', background: '#F8E6DF', borderRadius: 10, padding: '8px 12px', fontSize: '0.86rem', flexWrap: 'wrap' }}>
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span style={{ flex: '1 1 200px' }}>Soạn BT không thành công{activeData.supplement_error ? `: ${activeData.supplement_error}` : ''}.</span>
            <button type="button" className="btn btn-outline btn-sm" disabled={submitting} onClick={generate}>
              {submitting ? <Loader2 size={13} style={{ animation: 'spin 0.8s linear infinite' }} /> : <RotateCcw size={13} />} Thử lại
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <div className="card" style={{ color: '#86868B', textAlign: 'center', padding: '2rem' }}>Đang tải…</div>
      ) : isGenerating ? (
        <div className="card" style={{ color: '#515154', textAlign: 'center', padding: '2rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          <Loader2 size={24} color="#1F5C68" style={{ animation: 'spin 0.8s linear infinite' }} />
          <div>AI đang soạn 3 câu luyện thêm cho mỗi câu của đề…</div>
          <div style={{ fontSize: '0.82rem', color: '#86868B' }}>Trang sẽ tự cập nhật khi xong.</div>
        </div>
      ) : activeData?.supplement_status === 'ready' ? (
        !activeData.students.length ? (
          <div className="card" style={{ color: '#6E6E73', textAlign: 'center', padding: '2rem', fontSize: '0.92rem' }}>
            Đã soạn xong ngân hàng câu bổ trợ cho đề này, nhưng chưa có học sinh nào được chấm bài.
            Hãy chấm bài ở tab <Link className="link" to="/cham-thu/but-do">Chấm bút đỏ</Link> để xem bài tập cá nhân hóa cho từng em.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {activeData.students.map((st, idx) => (
              <section key={st.submission_id} data-tour={idx === 0 ? 'pg-ts-student' : undefined} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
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
      ) : activeData?.supplement_status === 'failed' ? null : assignment.graded_count === 0 ? (
        <div className="card" style={{ color: '#6E6E73', textAlign: 'center', padding: '2rem', fontSize: '0.92rem' }}>
          BT cá nhân hóa sẽ được AI tự soạn khi bạn bấm AI chấm bài đầu tiên của đề này.{' '}
          Sang tab <Link className="link" to="/cham-thu/but-do">Chấm bút đỏ</Link> để tải bài làm và chấm.
        </div>
      ) : (
        <div className="card" style={{ color: '#6E6E73', textAlign: 'center', padding: '2rem', fontSize: '0.92rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <div>Đề này đã có bài được chấm nhưng chưa có BT cá nhân hóa.</div>
          <button type="button" className="btn btn-primary" data-tour="pg-ts-make" disabled={submitting} onClick={generate}>
            {submitting ? <Loader2 size={15} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Sparkles size={15} />} AI soạn BT cá nhân hóa
          </button>
        </div>
      )}
    </div>
  );
}
