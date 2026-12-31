import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link, Navigate } from 'react-router-dom';
import { BackButton, useBackLabel } from '../../lib/backNav';
import api, { fileUrl } from '../../lib/api';
import Modal from '../../components/Modal';
import { toast } from '../../components/Toast';
import { School, Users, BookOpen, Plus, Edit, Trash2, ChevronRight, CalendarClock } from 'lucide-react';

export default function AdminCourseDetail() {
  const { courseId } = useParams<{ courseId: string }>();
  const navigate = useNavigate();
  const [course, setCourse] = useState<any>(null);
  useBackLabel(course?.title);
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState({ title: '', description: '', open_enroll: true, capacity: '', schedule: '' });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetchCourse();
  }, [courseId]);

  const fetchCourse = async () => {
    try {
      const { data } = await api.get(`/admin/courses/${courseId}/detail`);
      setCourse(data);
    } catch {
      toast.error('Không thể tải khóa học');
      navigate('/admin/courses');
    }
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ title: '', description: '', open_enroll: true, capacity: '', schedule: '' });
    setModal(true);
  };

  const openEdit = (cls: any) => {
    setEditing(cls);
    setForm({
      title: cls.title,
      description: cls.description || '',
      open_enroll: cls.open_enroll !== 0,
      capacity: cls.capacity != null ? String(cls.capacity) : '',
      schedule: cls.schedule || '',
    });
    setModal(true);
  };

  const saveClass = async () => {
    if (!form.title) { toast.error('Cần tiêu đề lớp học'); return; }
    const cap = form.capacity.trim() ? Number(form.capacity) : null;
    if (cap !== null && (!Number.isInteger(cap) || cap < 1)) {
      toast.error('Sĩ số tối đa phải là số nguyên lớn hơn 0'); return;
    }
    setLoading(true);
    try {
      if (editing) {
        await api.put(`/teacher/classes/${editing.id}`, {
          title: form.title,
          description: form.description,
          open_enroll: form.open_enroll,
          capacity: cap,
          schedule: form.schedule.trim(),
        });
        toast.success('Đã cập nhật lớp học');
      } else {
        const { data } = await api.post(`/admin/courses/${courseId}/classes`, {
          title: form.title,
          description: form.description,
        });
        if (data?.id && (!form.open_enroll || cap !== null || form.schedule.trim())) {
          await api.put(`/teacher/classes/${data.id}`, {
            title: form.title,
            description: form.description,
            open_enroll: form.open_enroll,
            capacity: cap,
            schedule: form.schedule.trim(),
          }).catch(() => {});
        }
        toast.success('Đã tạo lớp học');
      }
      setModal(false);
      setForm({ title: '', description: '', open_enroll: true, capacity: '', schedule: '' });
      fetchCourse();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi');
    } finally {
      setLoading(false);
    }
  };

  const deleteClass = async (cls: any) => {
    if (!confirm(
      `Xóa lớp "${cls.title}"?\n\n` +
      `Toàn bộ bài giảng, bài tập và bài nộp của lớp sẽ bị xóa. ` +
      `Học sinh CHỈ thuộc lớp này sẽ bị XÓA VĨNH VIỄN (tài khoản + dữ liệu) để tiết kiệm dữ liệu; ` +
      `học sinh còn học lớp khác chỉ bị gỡ khỏi lớp này.\nKhông thể khôi phục.`
    )) return;
    await api.delete(`/teacher/classes/${cls.id}`);
    toast.success('Đã xóa');
    fetchCourse();
  };

  if (!course) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 200, color: '#86868B' }}>Đang tải...</div>
  );

  const classes: any[] = course.classes || [];
  // Khóa online không chia lớp → vào thẳng phần nội dung
  if (course.course_type === 'online' && classes[0]) return <Navigate to={`/teacher/classes/${classes[0].id}`} replace />;

  return (
    <div className="fade-in">
      <BackButton fallback="/admin/courses" style={{ marginBottom: '1rem', fontSize: '0.9rem' }} />

      <div style={{ background: 'white', borderRadius: 16, overflow: 'hidden', boxShadow: '0 2px 12px rgba(0,0,0,0.07)', marginBottom: '1.5rem' }}>
        {course.thumbnail ? (
          <img src={fileUrl(`/uploads/courses/${course.thumbnail}`)} alt={course.title} style={{ width: '100%', height: 180, objectFit: 'cover' }} />
        ) : (
          <div style={{ height: 140, background: 'linear-gradient(135deg, #1F5C68 0%, #2F6F82 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <BookOpen size={40} color="rgba(255,255,255,0.8)" />
          </div>
        )}
        <div style={{ padding: '1.25rem' }}>
          <h1 style={{ margin: '0 0 6px', fontSize: '1.3rem', fontWeight: 800, color: '#1D1D1F' }}>{course.title}</h1>
          {course.description && <p style={{ margin: '0 0 12px', color: '#6E6E73', fontSize: '0.9rem' }}>{course.description}</p>}
          <div style={{ display: 'flex', gap: 16, fontSize: '0.83rem', color: '#6E6E73' }}>
            <span><School size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />{classes.length} lớp học</span>
            <span><Users size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />Tạo bởi: {course.creator_name}</span>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
        <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#1D1D1F' }}>Các lớp học trong khóa</h2>
        <button className="btn btn-primary btn-sm" data-tour="ad-class-add" onClick={openCreate}>
          <Plus size={14} /> Thêm lớp
        </button>
      </div>

      {classes.length === 0 ? (
        <div style={{ background: 'white', borderRadius: 12, padding: '3rem', textAlign: 'center', color: '#86868B' }}>
          <School size={36} style={{ margin: '0 auto 12px', opacity: 0.3 }} />
          <div style={{ marginBottom: 12 }}>Chưa có lớp học nào</div>
          <button className="btn btn-outline btn-sm" onClick={openCreate}>Thêm lớp học</button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
          {classes.map((cls: any, i: number) => (
            <div key={cls.id} data-tour={i === 0 ? 'ad-class-first' : undefined} className="card" style={{ padding: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                <div style={{ width: 38, height: 38, background: '#E4EFF1', borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <School size={18} color="#1F5C68" />
                </div>
                <div style={{ flex: 1 }}>
                  <h3 style={{ margin: '0 0 4px', fontSize: '0.93rem', fontWeight: 700, color: '#1D1D1F' }}>{cls.title}</h3>
                  {cls.teacher_name && <div style={{ fontSize: '0.78rem', color: '#6E6E73', marginBottom: 4 }}>GV: {cls.teacher_name}</div>}
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: '0.76rem', color: '#A1A1A6' }}>
                    <span><Users size={11} style={{ verticalAlign: 'middle' }} /> {cls.student_count}{cls.capacity ? `/${cls.capacity}` : ''} học sinh</span>
                    <span><BookOpen size={11} style={{ verticalAlign: 'middle' }} /> {cls.lesson_count} bài</span>
                    {cls.open_enroll === 0 && <span className="badge badge-gray" style={{ fontSize: '0.68rem' }}>Tắt mua online</span>}
                  </div>
                  {cls.schedule && (
                    <div style={{ fontSize: '0.76rem', color: '#6E6E73', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                      <CalendarClock size={12} /> {cls.schedule}
                    </div>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                <Link to={`/teacher/classes/${cls.id}`} style={{ textDecoration: 'none', flex: 1 }}>
                  <button className="btn btn-outline btn-sm" style={{ width: '100%', justifyContent: 'center' }}>
                    Chi tiết <ChevronRight size={13} />
                  </button>
                </Link>
                <button className="btn btn-ghost btn-sm btn-icon" onClick={() => openEdit(cls)} title="Sửa lớp" aria-label="Sửa lớp">
                  <Edit size={14} />
                </button>
                <button className="btn btn-ghost btn-sm btn-icon" style={{ color: '#B04A2A' }} onClick={() => deleteClass(cls)} title="Xóa lớp" aria-label="Xóa lớp">
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal guide="/admin/courses/:id"
        open={modal}
        onClose={() => setModal(false)}
        title={editing ? 'Chỉnh sửa lớp học' : 'Thêm lớp học vào khóa'}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setModal(false)}>Hủy</button>
            <button className="btn btn-primary" onClick={saveClass} disabled={loading}>
              {loading ? 'Đang lưu...' : editing ? 'Lưu thay đổi' : 'Tạo lớp'}
            </button>
          </>
        }
      >
        <div className="form-group" data-tour="ad-class-form-title">
          <label className="label">Tên lớp học *</label>
          <input className="input" placeholder="vd: Lớp Toán 8A" value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </div>
        <div className="form-group">
          <label className="label">Mô tả</label>
          <textarea className="input" placeholder="Mô tả..." value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} />
        </div>
        <div className="form-group" data-tour="ad-class-form-schedule">
          <label className="label">Lịch học</label>
          <input className="input" placeholder="vd: T3–T5 18h–19h30" maxLength={200} value={form.schedule}
            onChange={(e) => setForm({ ...form, schedule: e.target.value })} />
        </div>
        <div className="form-group" data-tour="ad-class-form-cap" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, alignItems: 'end' }}>
          <label className="form-field">
            <span>Sĩ số tối đa</span>
            <input className="input" inputMode="numeric" placeholder="Để trống = không giới hạn" value={form.capacity}
              onChange={(e) => setForm({ ...form, capacity: e.target.value.replace(/\D/g, '') })} />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, fontSize: '0.88rem', cursor: 'pointer' }}>
            <input type="checkbox" checked={form.open_enroll} onChange={(e) => setForm({ ...form, open_enroll: e.target.checked })} />
            Nhận mua online
          </label>
        </div>
        <div data-tour="ad-class-form-teacher" style={{ fontSize: '0.78rem', color: '#6E6E73' }}>
          Lớp học sẽ do <strong>{course.creator_name}</strong> — giáo viên phụ trách khóa học này — quản lý.
        </div>
      </Modal>
    </div>
  );
}
