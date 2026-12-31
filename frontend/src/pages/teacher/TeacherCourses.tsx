import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import api, { fileUrl } from '../../lib/api';
import { BookOpen, Users, School, Plus, Edit, Trash2, ChevronRight, Search, Home, FileText } from 'lucide-react';
import Modal from '../../components/Modal';
import { PageHeader, SectionHeader, EmptyState } from '../../components/ui';
import { toast } from '../../components/Toast';
import CourseKindField from '../../components/course/CourseKindField';
import { confirmConvert, type CourseKind } from '../../lib/courseKind';

const EMPTY = { title: '', description: '', course_type: 'offline' as CourseKind, show_on_home: true };
// Khóa online không chia lớp → vào thẳng phần nội dung
const courseLink = (c: any) => (c.online_class_id ? `/teacher/classes/${c.online_class_id}` : `/teacher/courses/${c.id}`);

// Trang "Khóa học" của giáo viên: danh sách khóa học (tìm theo tên), tạo / sửa / xóa, ảnh đại diện.
// embedded: nhúng ở cuối trang Tổng quan — tiêu đề mục nhỏ thay cho tiêu đề trang, không có ô tìm.
export default function TeacherCourses({ embedded = false }: { embedded?: boolean }) {
  const [q, setQ] = useState('');
  const [courses, setCourses] = useState<any[]>([]);
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState(EMPTY);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [loading, setLoading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { fetchCourses(); }, []);

  const fetchCourses = () => api.get('/teacher/my-courses').then((r) => setCourses(r.data));

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY);
    setFile(null);
    setPreview('');
    setModal(true);
  };

  const openEdit = (c: any, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setEditing(c);
    setForm({ title: c.title, description: c.description || '', course_type: c.course_type === 'online' ? 'online' : 'offline', show_on_home: c.show_on_home !== 0 });
    setFile(null);
    setPreview(c.thumbnail ? fileUrl(`/uploads/courses/${c.thumbnail}`) : '');
    setModal(true);
  };

  const saveCourse = async () => {
    if (!form.title) { toast.error('Cần tiêu đề khóa học'); return; }
    setLoading(true);
    try {
      let courseId: number;
      if (editing) {
        if (form.course_type !== (editing.course_type || 'offline') && !(await confirmConvert(editing.id, editing.title, form.course_type))) return;
        await api.put(`/teacher/courses/${editing.id}`, form);
        courseId = editing.id;
        toast.success('Đã cập nhật');
      } else {
        const { data } = await api.post('/teacher/courses', form);
        courseId = data.id;
        toast.success('Đã tạo khóa học');
      }
      if (file) {
        const fd = new FormData();
        fd.append('thumbnail', file);
        await api.post(`/teacher/courses/${courseId}/thumbnail`, fd);
      }
      setModal(false);
      fetchCourses();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Không lưu được khóa học');
    } finally {
      setLoading(false);
    }
  };

  // Bật/tắt nhanh việc hiện khóa ở trang chủ ngay trên thẻ khóa học
  const toggleHome = async (c: any) => {
    const next = c.show_on_home === 0;
    try {
      await api.put(`/teacher/courses/${c.id}`, { show_on_home: next });
      setCourses((list) => list.map((x) => (x.id === c.id ? { ...x, show_on_home: next ? 1 : 0 } : x)));
      toast.success(next ? 'Đã hiện ở trang chủ' : 'Đã ẩn khỏi trang chủ');
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Không lưu được');
    }
  };

  const deleteCourse = async (c: any, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm(`Xóa khóa học "${c.title}"?\n\n${c.course_type === 'online' ? 'Tất cả chương và bài học' : 'Tất cả lớp học trong khóa cùng bài giảng, bài tập, bài nộp'} sẽ bị xóa. Học sinh chỉ học khóa này sẽ bị xóa vĩnh viễn (tài khoản + dữ liệu). Không thể khôi phục.`)) return;
    await api.delete(`/teacher/courses/${c.id}`);
    toast.success('Đã xóa');
    fetchCourses();
  };

  const fold = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  const shown = q.trim() ? courses.filter((c) => fold(`${c.title} ${c.description || ''}`).includes(fold(q.trim()))) : courses;
  const totalClasses = courses.reduce((s, c) => s + (c.course_type === 'online' ? 0 : c.class_count || 0), 0);
  const totalStudents = courses.reduce((s, c) => s + (c.student_count || 0), 0);

  return (
    <div data-tour={embedded ? 'pg-th-courses' : undefined}>
      {embedded ? (
        <SectionHeader title="Khóa học của tôi" count={courses.length}
          action={<button className="btn btn-primary btn-sm" onClick={openCreate}><Plus size={14} /> Tạo khóa học</button>} />
      ) : (
        <PageHeader
          title="Khóa học"
          subtitle={`${courses.length} khóa học · ${totalClasses} lớp · ${totalStudents} học sinh`}
          actions={<button className="btn btn-primary" data-tour="course-create" onClick={openCreate}><Plus size={16} /> Tạo khóa học</button>}
        />
      )}

      {!embedded && courses.length > 3 && (
        <div style={{ position: 'relative', maxWidth: 360, marginBottom: 18 }}>
          <Search size={17} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: '#86868B' }} />
          <input className="input" style={{ paddingLeft: 40, borderRadius: 99 }} placeholder="Tìm khóa học…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}

      {courses.length === 0 ? (
        <EmptyState icon={<BookOpen size={34} />} title="Chưa có khóa học nào" text="Tạo khóa học, sau đó thêm nội dung và học sinh vào khóa."
          action={<button className="btn btn-primary btn-sm" onClick={openCreate}><Plus size={14} /> Tạo khóa học</button>} />
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))', gap: 14 }}>
          {shown.map((c, i) => (
            <div key={c.id} data-tour={i === 0 ? 'course-card' : undefined} className="card" style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
              <Link to={courseLink(c)} style={{ textDecoration: 'none', color: 'inherit' }}>
                {c.thumbnail ? (
                  <img src={fileUrl(`/uploads/courses/${c.thumbnail}`)} alt={c.title} style={{ width: '100%', height: 140, objectFit: 'cover', display: 'block' }} />
                ) : (
                  <div style={{ height: 110, background: '#E6F0F2', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <BookOpen size={30} color="#1F5C68" />
                  </div>
                )}
                <div style={{ padding: '1rem 1.15rem 0.4rem' }}>
                  <h3 style={{ margin: '0 0 4px', fontSize: '1.08rem', fontWeight: 700 }}>{c.title}</h3>
                  {c.description && <p style={{ margin: 0, fontSize: '0.86rem', color: '#6E6E73', lineHeight: 1.45 }}>{c.description}</p>}
                  <div style={{ display: 'flex', gap: 14, fontSize: '0.82rem', color: '#86868B', marginTop: 10 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>{c.course_type === 'online' ? <><FileText size={13} />{c.lesson_count || 0} bài học</> : <><School size={13} />{c.class_count || 0} lớp</>}</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Users size={13} />{c.student_count || 0} học sinh</span>
                  </div>
                </div>
              </Link>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0.6rem 1.15rem 1rem', marginTop: 'auto' }}>
                <Link to={courseLink(c)} className="link" style={{ fontSize: '0.9rem' }}>Vào khóa học <ChevronRight size={15} /></Link>
                <span style={{ flex: 1 }} />
                <button className="btn btn-ghost btn-sm btn-icon" data-tour={i === 0 ? 'course-home' : undefined} onClick={() => toggleHome(c)}
                  aria-pressed={c.show_on_home !== 0} aria-label="Hiện ở trang chủ"
                  title={c.show_on_home === 0 ? 'Đang ẩn, bấm để hiện ở trang chủ' : 'Đang hiện ở trang chủ, bấm để ẩn'}
                  style={c.show_on_home === 0 ? { color: '#AEAEB2' } : { color: '#3A7D5C', background: '#E8F3EC' }}><Home size={14} /></button>
                <button className="btn btn-ghost btn-sm btn-icon" onClick={(e) => openEdit(c, e)} title="Sửa"><Edit size={14} /></button>
                <button className="btn btn-ghost btn-sm btn-icon" style={{ color: '#B04A2A' }} onClick={(e) => deleteCourse(c, e)} title="Xóa"><Trash2 size={14} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
      {courses.length > 0 && shown.length === 0 && <div className="list-empty">Không có khóa học nào khớp “{q}”</div>}

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title={editing ? 'Chỉnh sửa khóa học' : 'Tạo khóa học mới'}
        guide="course-new"
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setModal(false)}>Hủy</button>
            <button className="btn btn-primary" onClick={saveCourse} disabled={loading}>
              {loading ? 'Đang lưu...' : editing ? 'Lưu' : 'Tạo'}
            </button>
          </>
        }
      >
        <div className="form-group" data-tour="cf-title">
          <label className="label">Tiêu đề khóa học *</label>
          <input className="input" placeholder="vd: Toán lớp 7" value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </div>
        <CourseKindField value={form.course_type} onChange={(course_type) => setForm({ ...form, course_type })} tour="cf-type" />
        <div className="form-group" data-tour="cf-home">
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.92rem', cursor: 'pointer' }}>
            <input type="checkbox" checked={form.show_on_home} onChange={(e) => setForm({ ...form, show_on_home: e.target.checked })} />
            Hiện khóa học này ở trang chủ
          </label>
        </div>
        <div className="form-group" data-tour="cf-desc">
          <label className="label">Mô tả</label>
          <textarea className="input" placeholder="Mô tả khóa học..." value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} />
        </div>
        <div className="form-group" data-tour="cf-image">
          <label className="label">Ảnh đại diện</label>
          <div className="dropzone" onClick={() => fileRef.current?.click()}>
            {preview ? (
              <img src={preview} alt="preview" style={{ maxHeight: 120, borderRadius: 6, objectFit: 'contain' }} />
            ) : (
              <div style={{ fontSize: '0.88rem' }}>Click để chọn ảnh</div>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) { setFile(f); setPreview(URL.createObjectURL(f)); }
          }} />
        </div>
      </Modal>
    </div>
  );
}
