import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquareText } from 'lucide-react';
import api from '../../lib/api';
import HomeworkReport from '../HomeworkReport';
import { toast } from '../Toast';
import { errMsg, type TrialAssignment, type TrialStudent, type TrialSubmission } from './shared';

type Props = {
  assignments: TrialAssignment[];
  students: TrialStudent[];
  selectedId: number | null; // đề đang chọn, dùng chung với các tab khác
  onSelectId: (id: number | null) => void;
};

// Tab "Nhận xét": bảng nhận xét gửi phụ huynh theo từng đề (dùng lại HomeworkReport, có nút Tải PDF).
// Mỗi học sinh dùng thử 1 dòng: chưa nộp → "Thiếu bài", đã nộp chưa chấm → "Chưa chấm".
export default function TrialFeedbackTab({ assignments, students, selectedId, onSelectId }: Props) {
  const [subs, setSubs] = useState<TrialSubmission[]>([]);
  const [loadedId, setLoadedId] = useState<number | null>(null);

  const assignment = assignments.find((a) => a.id === selectedId) || assignments[0] || null;
  const activeId = assignment?.id ?? null;

  useEffect(() => {
    if (activeId == null) return;
    let cancelled = false;
    api.get<TrialSubmission[]>(`/trial/assignments/${activeId}/submissions`)
      .then((r) => { if (!cancelled) { setSubs(r.data); setLoadedId(activeId); } })
      .catch((e) => { if (!cancelled) { toast.error(errMsg(e, 'Không tải được bài làm của đề')); setSubs([]); setLoadedId(activeId); } });
    return () => { cancelled = true; };
  }, [activeId]);

  if (!assignment) {
    return (
      <div className="card" style={{ color: '#6E6E73', fontSize: '0.92rem' }}>
        Chưa có đề chấm nào. Sang tab <Link className="link" to="/cham-thu/de-cham">Đề chấm</Link> để tạo đề trước.
      </div>
    );
  }

  const loading = loadedId !== activeId;
  const subByStudent = new Map<number, TrialSubmission>();
  if (!loading) subs.forEach((s) => subByStudent.set(s.student_id, s));

  const roster = [...students]
    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
    .map((st) => {
      const sub = subByStudent.get(st.id);
      return {
        student_id: st.id,
        full_name: st.full_name,
        submission_id: sub?.id ?? null,
        score: sub?.score ?? null,
        feedback: sub?.feedback ?? null,
        feedback_custom: sub?.feedback_custom ?? null,
        grading_details: sub?.grading_details ?? null,
      };
    });
  const hw = { title: assignment.title, max_score: assignment.max_score, created_at: assignment.created_at };

  return (
    <div data-tour="pg-tf-wrap" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: '1.02rem' }}>
          <MessageSquareText size={18} color="#1F5C68" />
          Bảng nhận xét gửi phụ huynh
        </div>
        <select
          className="input"
          data-tour="pg-tf-select"
          aria-label="Chọn đề"
          value={activeId ?? ''}
          onChange={(e) => onSelectId(Number(e.target.value))}
          style={{ flex: '0 1 320px', minHeight: 38 }}
        >
          {assignments.map((a) => (
            <option key={a.id} value={a.id}>{a.title}</option>
          ))}
        </select>
      </div>

      {!students.length ? (
        <div className="card" style={{ color: '#6E6E73', textAlign: 'center', padding: '2rem', fontSize: '0.92rem' }}>
          Chưa có học sinh nào. Thêm danh sách học sinh ở tab <Link className="link" to="/cham-thu/but-do">Chấm bút đỏ</Link>, tải bài làm và bấm “AI chấm”.
        </div>
      ) : loading ? (
        <div className="card" style={{ color: '#86868B', textAlign: 'center', padding: '2rem' }}>Đang tải…</div>
      ) : (
        <HomeworkReport hw={hw} roster={roster} brand="Chấm bài AI" emptyText="Chưa có học sinh" />
      )}
    </div>
  );
}
