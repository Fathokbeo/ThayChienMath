import { useEffect, useState } from 'react';
import { FileText, MessageSquareText } from 'lucide-react';
import api from '../../lib/api';
import GradingDetails from '../GradingDetails';
import { toast } from '../Toast';
import { errMsg, fmtScore, trialFile, type TrialAssignment, type TrialFeedback } from './shared';

type Props = { assignments: TrialAssignment[] };

const fmtDate = (s: string | null) => {
  if (!s) return '';
  const d = new Date(s.includes('T') || s.endsWith('Z') ? s : s.replace(' ', 'T') + 'Z');
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
};

// Tab "Nhận xét": tổng hợp tất cả bài đã chấm, lọc theo đề
export default function TrialFeedbackTab({ assignments }: Props) {
  const [items, setItems] = useState<TrialFeedback[] | null>(null);
  const [filterId, setFilterId] = useState<string>('');

  useEffect(() => {
    api.get<TrialFeedback[]>('/trial/feedback')
      .then((r) => setItems(r.data))
      .catch((e) => { toast.error(errMsg(e, 'Không tải được nhận xét')); setItems([]); });
  }, []);

  const list = items ? (filterId ? items.filter((x) => String(x.assignment_id) === filterId) : items) : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: '1.02rem' }}>
          <MessageSquareText size={18} color="#1F5C68" />
          Nhận xét các bài đã chấm {items ? `(${list.length})` : ''}
        </div>
        {assignments.length > 0 && (
          <select
            className="input"
            aria-label="Lọc theo đề"
            value={filterId}
            onChange={(e) => setFilterId(e.target.value)}
            style={{ flex: '0 1 280px', minHeight: 38 }}
          >
            <option value="">Tất cả đề ({assignments.length})</option>
            {assignments.map((a) => (
              <option key={a.id} value={String(a.id)}>{a.title}</option>
            ))}
          </select>
        )}
      </div>

      {items === null ? (
        <div className="card" style={{ color: '#86868B', textAlign: 'center', padding: '2rem' }}>Đang tải…</div>
      ) : list.length === 0 ? (
        <div className="card" style={{ color: '#6E6E73', textAlign: 'center', padding: '2rem', fontSize: '0.92rem' }}>
          {filterId ? 'Chưa có bài nào được chấm cho đề này.' : 'Chưa có bài nào được chấm. Tải bài làm và bấm “AI chấm” hoặc “Chấm bút đỏ” ở tab Chấm bút đỏ.'}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {list.map((fb) => (
            <article key={fb.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: '1rem', color: '#1D1D1F' }}>{fb.student_name}</div>
                  <div style={{ fontSize: '0.82rem', color: '#6E6E73', marginTop: 2 }}>
                    {fb.assignment_title}{fb.graded_at ? ` · ${fmtDate(fb.graded_at)}` : ''}
                  </div>
                </div>
                <div style={{ fontWeight: 800, fontSize: '1.15rem', color: '#1F5C68', whiteSpace: 'nowrap' }}>
                  {fmtScore(fb.score)} / {fb.max_score}
                </div>
              </div>

              {fb.feedback && (
                <div style={{ background: '#F7F9FA', borderRadius: 10, padding: '10px 12px', fontSize: '0.9rem', color: '#1D1D1F', lineHeight: 1.55, whiteSpace: 'pre-line' }}>
                  {fb.feedback}
                </div>
              )}

              <GradingDetails details={fb.grading_details} />

              {fb.marked_files.length > 0 && (
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
                  {fb.marked_files.map((f, i) => (
                    <a key={f} className="btn btn-outline btn-sm" href={trialFile(f)} target="_blank" rel="noreferrer">
                      <FileText size={14} /> Ảnh bài chấm bút đỏ {fb.marked_files.length > 1 ? `(trang ${i + 1})` : ''}
                    </a>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
