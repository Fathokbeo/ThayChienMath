import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Upload, Sparkles, Eye, Loader2, ChevronDown, ChevronUp, FileText, Trash2, AlertCircle, CheckCircle2 } from 'lucide-react';
import api from '../../lib/api';
import useIsMobile from '../../lib/useIsMobile';
import GradingDetails from '../GradingDetails';
import FileViewer from '../FileViewer';
import { toast } from '../Toast';
import TrialStudents from './TrialStudents';
import {
  ACCEPT_FILES, errMsg, fmtScore, toastTrialError, trialFile,
  type TrialAssignment, type TrialStatus, type TrialStudent, type TrialSubmission,
} from './shared';

type Props = {
  assignments: TrialAssignment[];
  students: TrialStudent[];
  onStudentsChange: (list: TrialStudent[]) => void;
  selectedId: number | null;
  onSelectId: (id: number | null) => void;
  onReloadAssignments: () => void;
  onStatus: (s: TrialStatus) => void;
  reloadStatus: () => void;
};

const MAX_FILES = 20;
const MAX_MB = 20;

// Tab "Chấm bút đỏ": danh sách học sinh dùng thử + chọn đề + tải bài làm + AI chấm.
// AI chấm xong tự vẽ bút đỏ lên ảnh bài làm (marked_files) — ở đây chỉ XEM bài chấm, không còn chấm bút đỏ bằng tay.
export default function TrialGradingTab({
  assignments, students, onStudentsChange, selectedId, onSelectId, onReloadAssignments, onStatus, reloadStatus,
}: Props) {
  const isMobile = useIsMobile();
  const [subs, setSubs] = useState<TrialSubmission[]>([]);
  const [loadedId, setLoadedId] = useState<number | null>(null);
  const [uploadingFor, setUploadingFor] = useState<number | null>(null);
  const [gradingFor, setGradingFor] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [viewing, setViewing] = useState<{ files: string[]; graded: boolean } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetRef = useRef<number | null>(null);
  const prevGradingRef = useRef(false);

  const assignment = assignments.find((a) => a.id === selectedId) || assignments[0] || null;
  const activeId = assignment?.id ?? null;

  useEffect(() => {
    if (activeId !== selectedId) onSelectId(activeId);
  }, [activeId, selectedId, onSelectId]);

  const loadSubs = async (id: number, silent = false) => {
    try {
      const { data } = await api.get<TrialSubmission[]>(`/trial/assignments/${id}/submissions`);
      setSubs(data);
      setLoadedId(id);
    } catch (e) {
      if (!silent) toast.error(errMsg(e, 'Không tải được danh sách bài làm'));
      setLoadedId(id);
    }
  };

  useEffect(() => {
    if (activeId == null) return;
    let cancelled = false;
    api.get<TrialSubmission[]>(`/trial/assignments/${activeId}/submissions`)
      .then((r) => { if (!cancelled) { setSubs(r.data); setLoadedId(activeId); } })
      .catch((e) => { if (!cancelled) { toast.error(errMsg(e, 'Không tải được danh sách bài làm')); setLoadedId(activeId); } });
    return () => { cancelled = true; };
  }, [activeId]);

  const loadingSubs = activeId != null && loadedId !== activeId;
  const visibleSubs = activeId != null && loadedId === activeId ? subs : [];
  const hasGrading = visibleSubs.some((s) => s.grading_status === 'grading');

  // Tự tải lại mỗi 4 giây khi có bài đang chấm AI; khi chấm xong/lỗi thì cập nhật lại lượt & số bài đã chấm
  useEffect(() => {
    if (prevGradingRef.current && !hasGrading) {
      reloadStatus();
      onReloadAssignments();
    }
    prevGradingRef.current = hasGrading;
    if (!hasGrading || activeId == null) return;
    const t = window.setInterval(() => { loadSubs(activeId, true); }, 4000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasGrading, activeId]);

  const subByStudent = new Map<number, TrialSubmission>();
  visibleSubs.forEach((s) => subByStudent.set(s.student_id, s));

  const triggerUpload = (studentId: number) => {
    uploadTargetRef.current = studentId;
    fileInputRef.current?.click();
  };

  const handleFilesPicked = async (files: FileList | null) => {
    const studentId = uploadTargetRef.current;
    if (!files || !files.length || !studentId || activeId == null) return;
    const list = Array.from(files);
    if (list.length > MAX_FILES) { toast.error(`Tối đa ${MAX_FILES} file cho mỗi bài làm`); return; }
    if (list.some((f) => f.size > MAX_MB * 1024 * 1024)) { toast.error(`Mỗi file tối đa ${MAX_MB}MB`); return; }

    const fd = new FormData();
    fd.append('student_id', String(studentId));
    list.forEach((f) => fd.append('files', f));
    setUploadingFor(studentId);
    try {
      await api.post(`/trial/assignments/${activeId}/submissions`, fd);
      toast.success('Đã tải bài làm');
      await loadSubs(activeId, true);
      onReloadAssignments();
    } catch (e) {
      toastTrialError(e, 'Không tải được bài làm');
    } finally {
      setUploadingFor(null);
    }
  };

  const runAiGrade = async (sub: TrialSubmission) => {
    setGradingFor(sub.id);
    try {
      const { data } = await api.post<{ message?: string; status?: TrialStatus }>(`/trial/submissions/${sub.id}/grade-ai`);
      if (data.status) onStatus(data.status);
      toast.info(data.message || 'AI đang chấm bài — kết quả sẽ tự cập nhật sau ít phút');
      if (activeId != null) loadSubs(activeId, true);
    } catch (e) {
      toastTrialError(e, 'Không gọi được AI chấm bài');
    } finally {
      setGradingFor(null);
    }
  };

  const deleteSub = async (sub: TrialSubmission) => {
    if (!window.confirm(`Xóa bài làm của "${sub.student_name}"?`)) return;
    try {
      await api.delete(`/trial/submissions/${sub.id}`);
      toast.success('Đã xóa bài làm');
      if (activeId != null) loadSubs(activeId, true);
      onReloadAssignments();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const toggleExpand = (id: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const statusBadge = (sub?: TrialSubmission) => {
    if (!sub) return <span className="badge badge-gray">Chưa nộp</span>;
    if (sub.grading_status === 'grading') {
      return <span className="badge badge-orange" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Loader2 size={12} style={{ animation: 'spin 0.8s linear infinite' }} /> AI đang chấm &amp; sửa bút đỏ…</span>;
    }
    if (sub.grading_status === 'failed') {
      return <span className="badge badge-red" title={sub.grading_error || undefined} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><AlertCircle size={12} /> AI chấm lỗi</span>;
    }
    if (sub.score != null) {
      return <span className="badge badge-green" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><CheckCircle2 size={12} /> Đã chấm</span>;
    }
    return <span className="badge badge-gray">Đã nộp ({sub.files.length} file)</span>;
  };

  const renderDetails = (sub: TrialSubmission) => {
    const isOpen = expanded.has(sub.id);
    if (!hasExtraOf(sub) || !isOpen) return null;
    return (
      <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #EDEDF0', fontSize: '0.84rem' }}>
        {sub.grading_status === 'failed' && sub.grading_error && (
          <div style={{ color: '#B04A2A', marginBottom: 6 }}>Lỗi AI: {sub.grading_error}</div>
        )}
        {sub.feedback && (
          <div style={{ color: '#1D1D1F', whiteSpace: 'pre-line', lineHeight: 1.55, marginBottom: 6 }}>
            <strong>Nhận xét:</strong> {sub.feedback}
          </div>
        )}
        <GradingDetails details={sub.grading_details} />
        {noMarks(sub) && (
          <div style={{ marginTop: 8, fontSize: '0.78rem', color: '#B8673E', display: 'flex', alignItems: 'center', gap: 5 }}>
            <AlertCircle size={13} style={{ flexShrink: 0 }} /> AI chưa vẽ được bút đỏ lên bài này — bấm AI chấm để chấm lại.
          </div>
        )}
      </div>
    );
  };

  // Bài đã có điểm, không đang chấm nhưng AI chưa vẽ được bút đỏ
  const noMarks = (sub: TrialSubmission) => sub.score != null && sub.grading_status !== 'grading' && sub.marked_files.length === 0;
  const hasExtraOf = (sub: TrialSubmission) => !!(sub.feedback || sub.grading_details || sub.grading_error || noMarks(sub));

  // Nút xem: có ảnh bút đỏ → "Xem bài chấm"; đã chấm mà chưa có bút đỏ → "Xem bài làm" (file gốc)
  const viewButton = (sub: TrialSubmission) => {
    if (sub.marked_files.length > 0) {
      return (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setViewing({ files: sub.marked_files.map(trialFile), graded: true })}>
          <Eye size={13} /> Xem bài chấm
        </button>
      );
    }
    if (noMarks(sub) && sub.files.length > 0) {
      return (
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setViewing({ files: sub.files.map(trialFile), graded: false })}>
          <FileText size={13} /> Xem bài làm
        </button>
      );
    }
    return null;
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 4fr) minmax(0, 8fr)', gap: 16, alignItems: 'start' }}>
      <TrialStudents
        students={students}
        onChange={onStudentsChange}
        reload={() => { if (activeId != null) loadSubs(activeId, true); onReloadAssignments(); }}
      />

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Chấm bài theo đề</h3>
          {assignments.length > 0 && (
            <select
              className="input"
              data-tour="pg-tb-select"
              aria-label="Chọn đề chấm"
              value={activeId ?? ''}
              onChange={(e) => onSelectId(Number(e.target.value))}
              style={{ flex: '1 1 220px', maxWidth: 360, minHeight: 38 }}
            >
              {assignments.map((a) => (
                <option key={a.id} value={a.id}>{a.title} (thang {a.max_score})</option>
              ))}
            </select>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPT_FILES}
          multiple
          hidden
          onChange={(e) => { handleFilesPicked(e.target.files); e.target.value = ''; }}
        />

        {!assignment ? (
          <div style={{ color: '#6E6E73', fontSize: '0.9rem', padding: '1rem 0' }}>
            Chưa có đề chấm nào. Sang tab <Link className="link" to="/cham-thu/de-cham">Đề chấm</Link> để tạo đề trước.
          </div>
        ) : !students.length ? (
          <div style={{ color: '#6E6E73', fontSize: '0.9rem', padding: '1rem 0' }}>
            Hãy thêm tên học sinh ở khung “Danh sách học sinh” để tải bài làm và chấm thử.
          </div>
        ) : loadingSubs ? (
          <div style={{ color: '#86868B', padding: '1rem 0' }}>Đang tải bài làm…</div>
        ) : isMobile ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {students.map((st, idx) => {
              const sub = subByStudent.get(st.id);
              const isOpen = sub ? expanded.has(sub.id) : false;
              const hasExtra = !!(sub && hasExtraOf(sub));
              return (
                <div key={st.id} data-tour={idx === 0 ? 'pg-tb-row' : undefined} className="trial-row-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div style={{ fontWeight: 700, minWidth: 0, overflowWrap: 'anywhere' }}>{idx + 1}. {st.full_name}</div>
                    <div style={{ fontWeight: 700, color: '#1F5C68', whiteSpace: 'nowrap' }}>
                      {sub?.score != null ? `${fmtScore(sub.score)}/${assignment.max_score}` : '—'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                    {statusBadge(sub)}
                    {sub && sub.files.length > 0 && (
                      <span style={{ fontSize: '0.78rem', color: '#6E6E73' }}>{sub.files.length} file bài làm</span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                    <button type="button" data-tour={idx === 0 ? 'pg-tb-upload' : undefined} className="btn btn-outline btn-sm" disabled={uploadingFor === st.id} onClick={() => triggerUpload(st.id)}>
                      <Upload size={13} /> {uploadingFor === st.id ? 'Đang tải…' : sub ? 'Đổi bài' : 'Tải bài làm'}
                    </button>
                    {sub && (
                      <>
                        <button type="button" data-tour={idx === 0 ? 'pg-tb-grade' : undefined} className="btn btn-primary btn-sm" disabled={sub.grading_status === 'grading' || gradingFor === sub.id} onClick={() => runAiGrade(sub)}>
                          <Sparkles size={13} /> AI chấm
                        </button>
                        {viewButton(sub)}
                        {hasExtra && (
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleExpand(sub.id)}>
                            {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />} Chi tiết
                          </button>
                        )}
                        <button type="button" className="btn btn-ghost btn-sm" style={{ color: '#B04A2A' }} onClick={() => deleteSub(sub)} aria-label={`Xóa bài làm của ${st.full_name}`}>
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                  </div>
                  {sub && renderDetails(sub)}
                </div>
              );
            })}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="trial-table" style={{ minWidth: 620 }}>
              <thead>
                <tr>
                  <th style={{ width: 34 }}>#</th>
                  <th>Học sinh</th>
                  <th>Trạng thái</th>
                  <th style={{ width: 86 }}>Điểm</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {students.map((st, idx) => {
                  const sub = subByStudent.get(st.id);
                  const isOpen = sub ? expanded.has(sub.id) : false;
                  const hasExtra = !!(sub && hasExtraOf(sub));
                  return (
                    <tr key={st.id} data-tour={idx === 0 ? 'pg-tb-row' : undefined}>
                      <td style={{ color: '#86868B', verticalAlign: 'top', paddingTop: 12 }}>{idx + 1}</td>
                      <td style={{ verticalAlign: 'top', paddingTop: 10 }}>
                        <div style={{ fontWeight: 600 }}>{st.full_name}</div>
                        {sub && sub.files.length > 0 && (
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 3 }}>
                            {sub.files.map((f, i) => (
                              <a key={f} className="link" href={trialFile(f)} target="_blank" rel="noreferrer" style={{ fontSize: '0.76rem' }}>
                                File {i + 1}
                              </a>
                            ))}
                          </div>
                        )}
                        {sub && renderDetails(sub)}
                      </td>
                      <td style={{ verticalAlign: 'top', paddingTop: 10 }}>{statusBadge(sub)}</td>
                      <td style={{ fontWeight: 700, color: '#1F5C68', whiteSpace: 'nowrap', verticalAlign: 'top', paddingTop: 11 }}>
                        {sub?.score != null ? `${fmtScore(sub.score)}/${assignment.max_score}` : '—'}
                      </td>
                      <td style={{ verticalAlign: 'top', paddingTop: 8 }}>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button type="button" data-tour={idx === 0 ? 'pg-tb-upload' : undefined} className="btn btn-outline btn-sm" disabled={uploadingFor === st.id} onClick={() => triggerUpload(st.id)}>
                            <Upload size={13} /> {uploadingFor === st.id ? 'Đang tải…' : sub ? 'Đổi bài' : 'Tải bài làm'}
                          </button>
                          {sub && (
                            <>
                              <button type="button" data-tour={idx === 0 ? 'pg-tb-grade' : undefined} className="btn btn-primary btn-sm" disabled={sub.grading_status === 'grading' || gradingFor === sub.id} onClick={() => runAiGrade(sub)}>
                                <Sparkles size={13} /> AI chấm
                              </button>
                              {viewButton(sub)}
                              {hasExtra && (
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleExpand(sub.id)}>
                                  {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />} Chi tiết
                                </button>
                              )}
                              <button type="button" className="btn btn-ghost btn-sm" style={{ color: '#B04A2A' }} onClick={() => deleteSub(sub)} aria-label={`Xóa bài làm của ${st.full_name}`}>
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {viewing && <FileViewer files={viewing.files} graded={viewing.graded} onClose={() => setViewing(null)} />}
    </div>
  );
}
