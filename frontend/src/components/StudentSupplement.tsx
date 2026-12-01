// "BT bổ trợ" phía học sinh: sau khi bài được chấm (và tới giờ xem đáp án), học sinh làm sai câu nào thì nhận
// các câu luyện thêm thầy cô đã cho AI soạn sẵn cho câu đó. Làm ngay trên web: chọn phương án / điền đáp án →
// "Kiểm tra" để xem đúng sai và lời giải. Chỉ để luyện tập, không tính điểm.
// ĐANG ẨN: chỉ hiện khi bật cờ FEATURES.studentSupplement (xem lib/features.ts).
import { useEffect, useState } from 'react';
import api from '../lib/api';
import Modal from './Modal';
import { DIFF_LABEL, type SuppItem, type SuppQuestion } from './SupplementPanel';
import { CheckCircle2, XCircle, Sparkles } from 'lucide-react';

type Item = SuppItem & { source?: { question: string; status: string } };

// So đáp án trả lời ngắn: bỏ khoảng trắng, phẩy = chấm, không phân biệt hoa thường
const normAns = (s: string) => s.trim().toLowerCase().replace(/\s+/g, '').replace(/,/g, '.');

function PracticeQuestion({ q, index }: { q: SuppQuestion; index: number }) {
  const [pick, setPick] = useState('');
  const [checked, setChecked] = useState(false);
  const right = q.type === 'mc' ? pick === q.answer : normAns(pick) !== '' && normAns(pick) === normAns(q.answer);
  return (
    <div className="supp-q">
      <div className="supp-q-text"><strong>Câu {index + 1}.</strong> {q.text}</div>
      {q.type === 'mc' && q.options ? (
        <div className="supp-opts">
          {q.options.map((o, k) => {
            const letter = 'ABCD'[k];
            const cls = checked ? (letter === q.answer ? 'right' : letter === pick ? 'wrong' : '') : pick === letter ? 'picked' : '';
            return (
              <button key={k} type="button" className={`supp-opt supp-opt-btn ${cls}`} disabled={checked} onClick={() => setPick(letter)}>
                <b>{letter}.</b> {o}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="supp-short">
          <input className="input" value={pick} disabled={checked} placeholder="Nhập đáp án" inputMode="decimal" aria-label={`Đáp án câu ${index + 1}`}
            onChange={(e) => setPick(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && pick.trim()) setChecked(true); }} />
          {!checked && <button type="button" className="btn btn-secondary btn-sm" disabled={!pick.trim()} onClick={() => setChecked(true)}>Kiểm tra</button>}
        </div>
      )}
      {!checked ? (
        q.type === 'mc' && <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} disabled={!pick.trim()} onClick={() => setChecked(true)}>Kiểm tra</button>
      ) : (
        <div className="supp-ans">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: right ? '#3A7D5C' : '#B04A2A' }}>
            {right ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
            {right ? 'Chính xác!' : `Chưa đúng — đáp án: ${q.answer}`}
          </div>
          {q.explanation && <div className="supp-expl">{q.explanation}</div>}
          <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 4 }} onClick={() => { setChecked(false); setPick(''); }}>Làm lại</button>
        </div>
      )}
    </div>
  );
}

export default function StudentSupplement({ homeworkId, title, onClose }: { homeworkId: number; title: string; onClose: () => void }) {
  const [data, setData] = useState<{ ready: boolean; items: Item[] } | null>(null);
  useEffect(() => {
    api.get(`/homework/${homeworkId}/supplement/me`).then((r) => setData(r.data)).catch(() => setData({ ready: false, items: [] }));
  }, [homeworkId]);

  return (
    <Modal open onClose={onClose} title={`BT bổ trợ — ${title}`} size="lg">
      {!data ? (
        <div style={{ color: '#86868B', padding: '2rem', textAlign: 'center' }}>Đang tải…</div>
      ) : !data.ready ? (
        <div style={{ color: '#86868B', padding: '2rem', textAlign: 'center' }}>Bài tập bổ trợ sẽ có sau khi bài được chấm và tới giờ xem đáp án.</div>
      ) : data.items.length === 0 ? (
        <div style={{ color: '#3A7D5C', padding: '2rem', textAlign: 'center' }}>
          <Sparkles size={22} style={{ marginBottom: 6 }} /><br />
          Không có câu bổ trợ nào cho em — các câu đã làm tốt, hoặc thầy cô chưa soạn bài bổ trợ.
        </div>
      ) : (
        <>
          <div style={{ fontSize: '0.84rem', color: '#515154', marginBottom: 12, lineHeight: 1.55 }}>
            Luyện thêm các dạng em còn sai trong bài. Chọn đáp án rồi bấm <strong>Kiểm tra</strong> để xem lời giải — phần này không tính điểm.
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {data.items.map((it) => {
              const d = DIFF_LABEL[it.difficulty] || DIFF_LABEL.medium;
              return (
                <section key={it.key} className="supp-item supp-practice">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                    <strong>Luyện lại {it.label}</strong>
                    <span className={`badge ${d.cls}`}>{d.label}</span>
                    {it.source?.status === 'partial' && <span className="badge badge-gray">em đúng một phần</span>}
                  </div>
                  {it.questions.map((q, qi) => <PracticeQuestion key={qi} q={q} index={qi} />)}
                </section>
              );
            })}
          </div>
        </>
      )}
    </Modal>
  );
}
