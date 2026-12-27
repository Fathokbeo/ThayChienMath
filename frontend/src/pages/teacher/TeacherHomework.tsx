import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ClipboardList, Search, ChevronRight, ChevronDown, Plus, Bot, Layers, BookOpen, Sparkles } from 'lucide-react';
import api from '../../lib/api';
import { PageHeader, EmptyState, urgencyColor } from '../../components/ui';
import HomeworkFormModal from '../../components/HomeworkFormModal';
import { parsePartsConfig, PART_LABELS, PART_ORDER } from '../../lib/homeworkParts';
import { buildContentSections, type ChapterGroup } from '../../lib/classContent';
import useIsMobile from '../../lib/useIsMobile';
import GradingTabs from '../../components/quick/GradingTabs';

type Cls = { id: number; title: string; course_id: number | null; course_title: string | null; student_count: number };
type Chapter = { id: number; class_id: number; title: string; subject: string | null; section_title: string | null; chapter_order: number };
type Hw = {
  id: number; class_id: number; chapter_id: number | null; hw_order: number | null; title: string; due_date: string | null; created_at: string; max_score: number | null;
  exam_type: string | null; parts_config: string | null; chapter_title: string | null; has_supplement: number;
  submitted: number; to_grade: number; ai_pending: number; avg_score: number | null;
};
type Status = 'all' | 'open' | 'closed' | 'grade';

const STATUS: { id: Status; label: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'open', label: 'Còn hạn' },
  { id: 'closed', label: 'Đã hết hạn' },
  { id: 'grade', label: 'Chờ chấm' },
];

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
const dayMonth = (iso: string) => new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
const hm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const byOrder = (a: Hw, b: Hw) => (a.hw_order || 0) - (b.hw_order || 0) || a.created_at.localeCompare(b.created_at);

// Loại bài ngắn gọn: HSA / các phần (Trắc nghiệm · Tự luận …) / Tự luận (bài cũ không cấu hình phần)
function kindLabel(h: Hw) {
  if (h.exam_type === 'hsa') return 'HSA';
  const cfg = parsePartsConfig(h.parts_config);
  if (!cfg) return 'Tự luận';
  return PART_ORDER.filter((k) => cfg[k].enabled).map((k) => PART_LABELS[k]).join(' · ');
}

// Mục "Chấm bài" của giáo viên — chia theo Khóa học → lớp, gọn cả khi dạy nhiều lớp:
//  - Máy tính: cột trái là các khóa học, mỗi khóa liệt kê lớp của khóa (số bài, số bài chờ chấm);
//    cột phải là bài tập của lớp đang chọn, chia theo chương (Đại số / Hình học / phần khác) như trang lớp.
//  - Điện thoại: chọn lớp bằng ô thả xuống (nhóm theo khóa học).
//  - "Tất cả lớp": 1 danh sách chung (sắp theo hạn nộp), mỗi bài ghi tên lớp.
//  - Giao BTVN ngay tại đây (nút "Giao BTVN" / dấu + ở từng chương) — cùng form với trang lớp.
// Lớp, bộ lọc nhớ trên link (?lop=…&loc=…). Bấm 1 bài → mở trang bài đó (bài nộp, chấm điểm, Bổ trợ).
export default function TeacherHomework() {
  const isMobile = useIsMobile(860);
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<{ classes: Cls[]; chapters: Chapter[]; homework: Hw[] } | null>(null);
  const [q, setQ] = useState('');
  const [classQ, setClassQ] = useState('');
  const [collapsedCourses, setCollapsedCourses] = useState<Set<string>>(new Set());
  const [collapsedChapters, setCollapsedChapters] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState<{ open: boolean; chapterId: number | null }>({ open: false, chapterId: null });
  const classId = Number(params.get('lop')) || 0;
  const status = (params.get('loc') as Status) || 'all';
  const now = Date.now();

  const load = () => api.get('/teacher/homework')
    .then((r) => setData({ chapters: [], ...r.data }))
    .catch(() => setData({ classes: [], chapters: [], homework: [] }));
  useEffect(() => { load(); }, []);

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };

  const isOpen = (h: Hw) => !h.due_date || new Date(h.due_date).getTime() > now;
  const shown = useMemo(() => {
    if (!data) return [];
    const term = fold(q.trim());
    return data.homework.filter((h) => (!classId || h.class_id === classId)
      && (status === 'all' || (status === 'open' ? isOpen(h) : status === 'closed' ? !isOpen(h) : h.to_grade > 0))
      && (!term || fold(`${h.title} ${h.chapter_title || ''}`).includes(term)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, classId, status, q]);

  if (!data) return <div style={{ color: '#86868B', padding: '3rem 0', textAlign: 'center' }}>Đang tải...</div>;

  const stats = new Map<number, { n: number; grade: number }>();
  data.homework.forEach((h) => {
    const s = stats.get(h.class_id) || { n: 0, grade: 0 };
    s.n++; s.grade += h.to_grade; stats.set(h.class_id, s);
  });
  const totalToGrade = data.homework.reduce((s, h) => s + h.to_grade, 0);
  const current = data.classes.find((c) => c.id === classId) || null;
  const classById = new Map(data.classes.map((c) => [c.id, c]));
  const classTerm = fold(classQ.trim());
  const classList = data.classes.filter((c) => !classTerm || fold(`${c.title} ${c.course_title || ''}`).includes(classTerm));

  // Khóa học → các lớp (giữ thứ tự server: theo tên khóa, tên lớp). Lớp chưa thuộc khóa nào xếp cuối.
  const courses: { key: string; title: string; classes: Cls[] }[] = [];
  classList.forEach((c) => {
    const key = c.course_id ? String(c.course_id) : 'none';
    let g = courses.find((x) => x.key === key);
    if (!g) { g = { key, title: c.course_title || 'Chưa thuộc khóa học', classes: [] }; courses.push(g); }
    g.classes.push(c);
  });
  courses.sort((a, b) => (a.key === 'none' ? 1 : 0) - (b.key === 'none' ? 1 : 0));

  if (data.classes.length === 0) {
    return (
      <div className="fade-in">
        <PageHeader eyebrow="Chấm bài" title="Chấm bài theo lớp" />
        <GradingTabs active="class" />
        <EmptyState icon={<ClipboardList size={32} />} title="Chưa có lớp nào" text="Vào Khóa học để tạo lớp, sau đó giao bài tập ngay tại đây hoặc trong từng chương của lớp." />
      </div>
    );
  }

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key); else next.add(key);
    setter(next);
  };

  // ── Cột trái: Khóa học → lớp ──
  const classPicker = isMobile ? (
    <select className="input" data-tour="th-classes" value={classId || ''} onChange={(e) => setParam('lop', e.target.value)} style={{ marginBottom: 12, fontWeight: 600 }}>
      <option value="">Tất cả lớp ({data.homework.length} bài)</option>
      {courses.map((g) => (
        <optgroup key={g.key} label={g.title}>
          {g.classes.map((c) => {
            const s = stats.get(c.id);
            return <option key={c.id} value={c.id}>{c.title} — {s?.n || 0} bài{s?.grade ? ` · ${s.grade} chờ chấm` : ''}</option>;
          })}
        </optgroup>
      ))}
    </select>
  ) : (
    <aside className="hw-side" data-tour="th-classes">
      {data.classes.length > 6 && (
        <label className="hw-search" style={{ marginBottom: 8 }}>
          <Search size={14} />
          <input value={classQ} onChange={(e) => setClassQ(e.target.value)} placeholder="Tìm lớp, khóa học…" />
        </label>
      )}
      <div className="hw-side-list">
        <button type="button" className={`hw-side-item ${!classId ? 'active' : ''}`} onClick={() => setParam('lop', '')}>
          <Layers size={16} style={{ flexShrink: 0 }} />
          <span className="hw-side-name">Tất cả lớp</span>
          <span className="hw-side-count">{data.homework.length}</span>
        </button>
        {courses.map((g) => {
          const closed = collapsedCourses.has(g.key) && !g.classes.some((c) => c.id === classId) && !classTerm;
          const grade = g.classes.reduce((n, c) => n + (stats.get(c.id)?.grade || 0), 0);
          return (
            <div key={g.key} className="hw-course">
              <button type="button" className="hw-course-head" onClick={() => toggle(collapsedCourses, setCollapsedCourses, g.key)}
                aria-expanded={!closed} title={closed ? 'Mở danh sách lớp' : 'Thu gọn'}>
                {closed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                <BookOpen size={13} style={{ flexShrink: 0 }} />
                <span className="hw-course-name">{g.title}</span>
                {closed && !!grade && <span className="hw-side-grade" title={`${grade} bài nộp chờ chấm`}>{grade}</span>}
              </button>
              {!closed && g.classes.map((c) => {
                const s = stats.get(c.id);
                return (
                  <button key={c.id} type="button" className={`hw-side-item hw-side-class ${classId === c.id ? 'active' : ''}`} onClick={() => setParam('lop', String(c.id))}>
                    <span className="hw-side-name">{c.title}</span>
                    {!!s?.grade && <span className="hw-side-grade" title={`${s.grade} bài nộp chờ chấm`}>{s.grade}</span>}
                    <span className="hw-side-count">{s?.n || 0}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
        {classList.length === 0 && <div style={{ fontSize: '0.82rem', color: '#86868B', padding: '8px 10px' }}>Không có lớp nào khớp.</div>}
      </div>
    </aside>
  );

  const hwRow = (h: Hw) => {
    const c = classById.get(h.class_id);
    const total = c?.student_count || 0;
    const left = h.due_date ? new Date(h.due_date).getTime() - now : null;
    const passed = left !== null && left <= 0;
    const pct = total > 0 ? Math.min(100, Math.round((h.submitted / total) * 100)) : 0;
    return (
      <Link key={h.id} to={`/teacher/homework/${h.id}`} className="list-row hw-row">
        <span className="hw-due">
          {h.due_date ? (
            <>
              <span style={{ fontWeight: 700, fontSize: '0.98rem', color: passed ? '#86868B' : urgencyColor(left!) }}>{dayMonth(h.due_date)}</span>
              <span style={{ fontSize: '0.7rem', color: '#86868B' }}>{passed ? 'đã hết hạn' : hm(h.due_date)}</span>
            </>
          ) : <span style={{ fontSize: '0.72rem', color: '#86868B' }}>không<br />hạn nộp</span>}
        </span>
        <div className="list-row-main">
          <div className="list-row-title">{h.title}</div>
          <div className="list-row-sub">
            {!current && c && <span className="hw-class-tag">{c.title}</span>}
            {[!current ? h.chapter_title : null, kindLabel(h), h.max_score ? `thang ${h.max_score}` : null].filter(Boolean).join(' · ')}
            {!!h.has_supplement && <span className="hw-supp-tag" title="Đã soạn bài tập bổ trợ"><Sparkles size={10} /> Bổ trợ</span>}
          </div>
        </div>
        <div className="hw-stats">
          <div className="hw-progress" title={`${h.submitted}/${total} học sinh đã nộp`}>
            <span>{h.submitted}/{total} đã nộp</span>
            <span className="hw-bar"><span style={{ width: `${pct}%` }} /></span>
          </div>
          <div className="hw-badges">
            {h.to_grade > 0 && <span className="badge badge-orange">{h.to_grade} chờ chấm</span>}
            {h.ai_pending > 0 && <span className="badge badge-blue"><Bot size={11} style={{ marginRight: 3 }} />AI đang chấm {h.ai_pending}</span>}
            {h.avg_score != null && <span className="badge badge-gray">TB {String(h.avg_score).replace('.', ',')}</span>}
          </div>
        </div>
        <ChevronRight size={18} color="#C7C7CC" style={{ flexShrink: 0 }} />
      </Link>
    );
  };

  // ── Bên phải, đang chọn 1 lớp: chia bài theo chương. Lọc / tìm thì ẩn chương không còn bài nào. ──
  const filtering = !!q.trim() || status !== 'all';
  const classChapters = current ? data.chapters.filter((ch) => ch.class_id === current.id) : [];
  const classHw = current ? data.homework.filter((h) => h.class_id === current.id) : [];
  const { sections, orphan } = buildContentSections(classChapters, [], [...shown].sort(byOrder));
  const chapterBlock = (g: ChapterGroup, color: string) => {
    if (filtering && g.homework.length === 0) return null;
    const closed = collapsedChapters.has(g.key);
    return (
      <div key={g.key} className="hw-chapter">
        <div className="hw-chapter-head">
          <button type="button" className="hw-chapter-toggle" onClick={() => toggle(collapsedChapters, setCollapsedChapters, g.key)} aria-expanded={!closed}>
            {closed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
            <span className="hw-chapter-dot" style={{ background: color }} />
            <span className="hw-chapter-title">{g.chapter ? g.chapter.title : 'Chưa phân chương'}</span>
            <span className="hw-chapter-count">{g.homework.length}</span>
          </button>
          <button type="button" className="btn btn-ghost btn-sm" data-tour="th-chapter-add" onClick={() => setCreating({ open: true, chapterId: g.chapter?.id ?? null })}
            title={g.chapter ? `Giao BTVN vào chương "${g.chapter.title}"` : 'Giao BTVN chưa phân chương'}>
            <Plus size={14} /> BTVN
          </button>
        </div>
        {!closed && (g.homework.length ? (
          <div className="list">{g.homework.map((h: Hw) => hwRow(h))}</div>
        ) : (
          <div className="hw-chapter-empty">Chương này chưa có bài tập.</div>
        ))}
      </div>
    );
  };
  const anyChapterContent = sections.some((sec) => sec.groups.some((g) => !filtering || g.homework.length)) || !!orphan;

  return (
    <div className="fade-in">
      <PageHeader eyebrow="Chấm bài" title="Chấm bài theo lớp"
        subtitle={`${data.homework.length} bài tập · ${data.classes.length} lớp${totalToGrade ? ` · ${totalToGrade} bài nộp chờ chấm` : ''}`} />
      <GradingTabs active="class" />

      <div className={isMobile ? '' : 'hw-layout'}>
        {classPicker}

        <div style={{ minWidth: 0 }}>
          {/* Tiêu đề lớp đang xem + lọc + tìm */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
            <h2 className="section-title" style={{ margin: 0 }}>
              {current ? current.title : 'Tất cả lớp'}
              <span style={{ color: '#86868B', fontWeight: 500, marginLeft: 8 }}>{shown.length}</span>
              {current && <span style={{ color: '#86868B', fontWeight: 500, fontSize: '0.8rem', marginLeft: 8 }}>{current.student_count} học sinh</span>}
            </h2>
            {current && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <Link to={`/teacher/classes/${current.id}`} data-tour="th-open-class" className="link" style={{ whiteSpace: 'nowrap', fontSize: '0.86rem' }}>Mở lớp</Link>
                <button type="button" className="btn btn-primary btn-sm" data-tour="th-create" onClick={() => setCreating({ open: true, chapterId: null })}>
                  <Plus size={14} /> Giao BTVN
                </button>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
            <div className="segmented" data-tour="th-status">
              {STATUS.map((s) => (
                <button key={s.id} type="button" className={status === s.id ? 'active' : ''} onClick={() => setParam('loc', s.id === 'all' ? '' : s.id)}>{s.label}</button>
              ))}
            </div>
            <label className="hw-search" data-tour="th-search">
              <Search size={15} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm bài tập, chương…" />
            </label>
          </div>

          {current && classChapters.length > 0 ? (
            anyChapterContent ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {sections.map((sec) => {
                  const blocks = sec.groups.map((g) => chapterBlock(g, sec.color)).filter(Boolean);
                  if (!blocks.length) return null;
                  return (
                    <section key={sec.key}>
                      <div className="hw-section-label" style={{ color: sec.color }}>{sec.label}</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{blocks}</div>
                    </section>
                  );
                })}
                {orphan && chapterBlock(orphan, '#86868B')}
              </div>
            ) : (
              <EmptyState icon={<ClipboardList size={30} />} title="Không có bài nào khớp bộ lọc" />
            )
          ) : shown.length === 0 ? (
            <EmptyState icon={<ClipboardList size={30} />}
              title={filtering ? 'Không có bài nào khớp bộ lọc' : current ? 'Lớp này chưa có bài tập' : 'Chưa có bài tập nào'}
              text={filtering ? undefined : current ? 'Bấm "Giao BTVN" để thêm bài tập cho lớp.' : 'Chọn một lớp bên trái để giao bài tập.'} />
          ) : (
            <div className="list">{(current ? [...shown].sort(byOrder) : shown).map((h) => hwRow(h))}</div>
          )}
        </div>
      </div>

      {current && (
        <HomeworkFormModal open={creating.open} onClose={() => setCreating({ open: false, chapterId: null })}
          classId={current.id} chapters={classChapters} homework={classHw} chapterId={creating.chapterId} onSaved={load} />
      )}
    </div>
  );
}
