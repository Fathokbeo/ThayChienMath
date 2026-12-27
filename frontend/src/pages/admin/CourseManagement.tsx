import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import api, { fileUrl } from '../../lib/api';
import Modal from '../../components/Modal';
import { toast } from '../../components/Toast';
import { Plus, Edit, Trash2, BookOpen, School, Users, ChevronRight, Home, QrCode } from 'lucide-react';
import { vnd, coursePrice, priceDigits } from '../../lib/payments';

interface Course {
  id: number;
  title: string;
  ai_tags?: string | null; // nhãn AI (JSON) dùng để gợi ý khóa học
  description: string;
  price: string | null;
  open_registration: number;
  show_on_home: number;
  course_type?: 'offline' | 'online';
  sale_enabled?: number;
  sale_price?: number | null;
  sale_discount_price?: number | null;
  sale_vip_price?: number | null;
  thumbnail: string;
  creator_name: string;
  created_by: number | null;
  class_count: number;
  active: number;
  created_at: string;
}

// Nhãn AI gắn cho khóa (dùng để gợi ý khóa học dưới các đề cùng lớp) — tự cập nhật sau khi đổi tên / mô tả
const GOAL_LABEL: Record<string, string> = {
  'co-ban': 'cơ bản', 'nang-cao': 'nâng cao', hsg: 'HSG', 'thi-vao-6': 'thi vào 6', 'thi-vao-10': 'thi vào 10',
  'thi-thpt': 'thi THPT', hsa: 'HSA', 'on-he': 'ôn hè', 'mat-goc': 'lấy lại gốc',
};
function CourseTagLine({ raw }: { raw?: string | null }) {
  let t: { grades: string[]; goals: string[]; source?: string } | null = null;
  try { t = raw ? JSON.parse(raw) : null; } catch { t = null; }
  return (
    <div style={{ fontSize: '0.76rem', color: '#6E5A94', marginBottom: 8 }} title="Dùng để gợi ý khóa học cho khách đang xem đề cùng lớp">
      {t ? <>Gợi ý cho: {t.grades.map((g) => `lớp ${g}`).join(', ') || '—'}{t.goals.length ? ` · ${t.goals.map((g) => GOAL_LABEL[g] || g).join(', ')}` : ''}{t.source === 'rule' ? ' (theo tên)' : ' (AI)'}</>
        : 'Đang gắn nhãn gợi ý…'}
    </div>
  );
}

export default function CourseManagement() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<Course | null>(null);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({
    title: '', description: '', teacher_id: '', price: '', course_type: 'offline' as 'offline' | 'online',
    open_registration: true, show_on_home: true,
    sale_enabled: false, sale_price: '', sale_discount_price: '', sale_vip_price: '',
  });
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchCourses();
    api.get('/admin/users?role=teacher').then((r) => setTeachers(r.data));
  }, []);

  const fetchCourses = async () => {
    const { data } = await api.get('/admin/courses');
    setCourses(data);
  };

  const openCreate = () => {
    setEditing(null);
    setForm({
      title: '', description: '', teacher_id: '', price: '', course_type: 'offline',
      open_registration: true, show_on_home: true,
      sale_enabled: false, sale_price: '', sale_discount_price: '', sale_vip_price: '',
    });
    setFile(null);
    setPreview('');
    setModal(true);
  };

  const openEdit = (c: Course) => {
    setEditing(c);
    // Chỉ pre-select khi khóa đang thuộc một giáo viên (created_by là GV); admin-quản-lý → bỏ trống.
    const ownedByTeacher = teachers.some((t) => t.id === c.created_by);
    setForm({
      title: c.title, description: c.description || '', teacher_id: ownedByTeacher ? String(c.created_by) : '',
      price: c.price || '', course_type: c.course_type === 'online' ? 'online' : 'offline',
      open_registration: c.open_registration !== 0, show_on_home: c.show_on_home !== 0,
      sale_enabled: !!c.sale_enabled,
      sale_price: c.sale_price ? String(c.sale_price) : '',
      sale_discount_price: c.sale_discount_price ? String(c.sale_discount_price) : '',
      sale_vip_price: c.sale_vip_price ? String(c.sale_vip_price) : '',
    });
    setFile(null);
    setPreview(c.thumbnail ? fileUrl(`/uploads/courses/${c.thumbnail}`) : '');
    setModal(true);
  };

  const handleSave = async () => {
    if (!form.title) { toast.error('Cần tiêu đề khóa học'); return; }
    const isOnline = form.course_type === 'online';
    const salePrice = form.sale_price ? Number(form.sale_price) : null;
    const discountPrice = form.sale_discount_price ? Number(form.sale_discount_price) : null;
    const vipPrice = form.sale_vip_price ? Number(form.sale_vip_price) : null;
    if (isOnline) {
      if (form.sale_enabled && (!salePrice || salePrice <= 0)) {
        toast.error('Nhập giá gốc khi bật bán online qua QR'); return;
      }
      if (salePrice && discountPrice != null && discountPrice >= salePrice) {
        toast.error('Giá khuyến mãi phải thấp hơn giá gốc'); return;
      }
      if (salePrice && vipPrice != null && vipPrice >= salePrice) {
        toast.error('Giá cho VIP phải thấp hơn giá gốc'); return;
      }
    }
    setLoading(true);
    try {
      let courseId: number;
      const payload = {
        title: form.title, description: form.description, teacher_id: form.teacher_id || null,
        price: form.price, course_type: form.course_type,
        open_registration: isOnline ? false : form.open_registration,
        show_on_home: form.show_on_home,
        sale_enabled: isOnline ? form.sale_enabled : false,
        sale_price: isOnline ? salePrice : null,
        sale_discount_price: isOnline ? discountPrice : null,
        sale_vip_price: isOnline ? vipPrice : null,
      };
      if (editing) {
        await api.put(`/admin/courses/${editing.id}`, payload);
        courseId = editing.id;
        toast.success('Đã cập nhật');
      } else {
        const { data } = await api.post('/admin/courses', payload);
        courseId = data.id;
        toast.success('Đã tạo khóa học');
      }
      if (file) {
        const fd = new FormData();
        fd.append('thumbnail', file);
        await api.post(`/admin/courses/${courseId}/thumbnail`, fd);
      }
      setModal(false);
      fetchCourses();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi');
    } finally {
      setLoading(false);
    }
  };

  // Bật/tắt nhanh việc hiện khóa ở trang chủ ngay trên thẻ khóa học
  const toggleHome = async (c: Course) => {
    const next = c.show_on_home === 0;
    setCourses((list) => list.map((x) => (x.id === c.id ? { ...x, show_on_home: next ? 1 : 0 } : x)));
    try {
      await api.put(`/admin/courses/${c.id}`, { show_on_home: next });
      toast.success(next ? 'Đã hiện ở trang chủ' : 'Đã ẩn khỏi trang chủ');
    } catch {
      toast.error('Không lưu được');
      fetchCourses();
    }
  };

  const deleteCourse = async (c: Course) => {
    if (!confirm(`Xóa khóa học "${c.title}"?\n\nTất cả lớp học trong khóa cùng bài giảng, bài tập, bài nộp sẽ bị xóa. Học sinh chỉ thuộc các lớp này sẽ bị xóa vĩnh viễn (tài khoản + dữ liệu). Không thể khôi phục.`)) return;
    await api.delete(`/admin/courses/${c.id}`);
    toast.success('Đã xóa');
    fetchCourses();
  };

  return (
    <div className="fade-in">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: '1.5rem' }}>
        <div>
          <h1 className="page-title" style={{ margin: 0 }}>Quản lý khóa học</h1>
          {courses.length > 0 && (
            <div style={{ fontSize: '0.85rem', color: '#6E6E73', marginTop: 4 }}>
              Đang hiện <strong>{courses.filter((c) => c.show_on_home !== 0).length}/{courses.length}</strong> khóa ở trang chủ — bấm biểu tượng <Home size={12} style={{ display: 'inline-block', verticalAlign: '-1px' }} /> trên mỗi khóa để hiện/ẩn.
            </div>
          )}
        </div>
        <button className="btn btn-primary" data-tour="ad-course-create" onClick={openCreate}>
          <Plus size={16} /> Tạo khóa học
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
        {courses.map((c, i) => (
          <div key={c.id} style={{ background: 'white', borderRadius: 12, overflow: 'hidden', boxShadow: '0 2px 8px rgba(0,0,0,0.07)', opacity: c.show_on_home === 0 ? 0.72 : 1 }}>
            {c.thumbnail ? (
              <img src={fileUrl(`/uploads/courses/${c.thumbnail}`)} alt={c.title} style={{ width: '100%', height: 140, objectFit: 'cover' }} />
            ) : (
              <div style={{ height: 140, background: 'linear-gradient(135deg, #1F5C68, #2F6F82)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <BookOpen size={36} color="rgba(255,255,255,0.7)" />
              </div>
            )}
            <div style={{ padding: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, flexWrap: 'wrap' }}>
                <span className={`badge ${c.course_type === 'online' ? 'badge-blue' : 'badge-orange'}`}>
                  {c.course_type === 'online' ? 'Online' : 'Trực tiếp'}
                </span>
                {c.show_on_home === 0 && <span className="badge badge-gray">Ẩn khỏi trang chủ</span>}
              </div>
              <h3 style={{ margin: '0 0 6px', fontSize: '1rem', fontWeight: 700 }}>{c.title}</h3>
              {c.description && <p style={{ margin: '0 0 10px', fontSize: '0.83rem', color: '#6E6E73', lineHeight: 1.5 }}>{c.description}</p>}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: '0.85rem', marginBottom: 8 }}>
                <strong style={{ color: '#B8673E' }}>{coursePrice(c.price) || 'Chưa đặt học phí'}</strong>
                {c.course_type === 'online' && !!c.sale_enabled && !!c.sale_price && (
                  <span className="badge badge-green" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <QrCode size={11} /> Bán QR · {vnd(c.sale_discount_price || c.sale_price)}
                  </span>
                )}
                {c.course_type === 'online' && !(c.sale_enabled && c.sale_price) && (
                  <span className="badge badge-orange" title="Khách chưa mua được khóa này. Bấm Sửa → bật “Bán online qua QR” và nhập giá">Chưa bật bán QR</span>
                )}
                {c.course_type !== 'online' && !c.open_registration && <span className="badge badge-gray">Không nhận đăng ký</span>}
              </div>
              <CourseTagLine raw={c.ai_tags} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: '0.78rem', color: '#86868B', marginBottom: 10 }}>
                <span><School size={12} style={{ verticalAlign: 'middle' }} /> {c.class_count} lớp</span>
                <span><Users size={12} style={{ verticalAlign: 'middle' }} /> {c.creator_name}</span>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <Link to={`/admin/courses/${c.id}`} style={{ textDecoration: 'none', flex: 1 }}>
                  <button className="btn btn-outline btn-sm" data-tour={i === 0 ? 'ad-course-classes' : undefined} style={{ width: '100%', justifyContent: 'center' }}>
                    <School size={13} /> Lớp học <ChevronRight size={12} />
                  </button>
                </Link>
                <button className="btn btn-ghost btn-sm btn-icon" data-tour={i === 0 ? 'ad-course-home' : undefined} onClick={() => toggleHome(c)}
                  title={c.show_on_home === 0 ? 'Đang ẩn — bấm để hiện ở trang chủ' : 'Đang hiện ở trang chủ — bấm để ẩn'}
                  style={c.show_on_home === 0 ? { color: '#AEAEB2' } : { color: '#3A7D5C', background: '#E8F3EC' }}>
                  <Home size={14} />
                </button>
                <button className="btn btn-ghost btn-sm btn-icon" data-tour={i === 0 ? 'ad-course-edit' : undefined} onClick={() => openEdit(c)} title="Sửa">
                  <Edit size={14} />
                </button>
                <button className="btn btn-ghost btn-sm btn-icon" style={{ color: '#B04A2A' }} onClick={() => deleteCourse(c)} title="Xóa" aria-label="Xóa khóa học">
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          </div>
        ))}
        {courses.length === 0 && (
          <div style={{ gridColumn: '1/-1', textAlign: 'center', color: '#86868B', padding: '3rem', background: 'white', borderRadius: 12 }}>
            <BookOpen size={40} style={{ margin: '0 auto 12px', opacity: 0.3 }} />
            <div>Chưa có khóa học nào</div>
          </div>
        )}
      </div>

      <Modal guide="/admin/courses"
        open={modal}
        onClose={() => setModal(false)}
        title={editing ? 'Chỉnh sửa khóa học' : 'Tạo khóa học mới'}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setModal(false)}>Hủy</button>
            <button className="btn btn-primary" onClick={handleSave} disabled={loading}>
              {loading ? 'Đang lưu...' : 'Lưu'}
            </button>
          </>
        }
      >
        <div className="form-group" data-tour="ad-course-form-title">
          <label className="label">Tiêu đề *</label>
          <input className="input" placeholder="Tên khóa học" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </div>
        <div className="form-group">
          <label className="label">Mô tả</label>
          <textarea className="input" placeholder="Mô tả khóa học..." value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} />
        </div>
        <div className="form-group" data-tour="ad-course-form-type">
          <label className="label">Loại khóa học</label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
            {([
              { value: 'offline' as const, title: 'Trực tiếp', desc: 'Đăng ký qua trung tâm' },
              { value: 'online' as const, title: 'Online', desc: 'Trả tiền là học ngay' },
            ]).map((opt) => {
              const active = form.course_type === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setForm({ ...form, course_type: opt.value })}
                  style={{
                    textAlign: 'left', padding: '10px 12px', borderRadius: 10, cursor: 'pointer',
                    border: active ? '2px solid #1F5C68' : '1px solid #DCDCE1',
                    background: active ? '#EEF6F8' : '#fff',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '0.92rem', color: active ? '#1F5C68' : '#1D1D1F' }}>{opt.title}</div>
                  <div style={{ fontSize: '0.78rem', color: '#6E6E73', marginTop: 2 }}>{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </div>
        <div className="form-group" data-tour="ad-course-form-price">
          <label className="label">Học phí (hiện ở trang chủ)</label>
          <input className="input" placeholder="vd 800.000đ/tháng — để trống sẽ hiện “Liên hệ”" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} maxLength={80} />
          {form.course_type === 'offline' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: '0.9rem', cursor: 'pointer' }}>
              <input type="checkbox" checked={form.open_registration} onChange={(e) => setForm({ ...form, open_registration: e.target.checked })} />
              Nhận đăng ký (hiện nút “Đăng ký” ở trang chủ)
            </label>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: '0.9rem', cursor: 'pointer' }}>
            <input type="checkbox" checked={form.show_on_home} onChange={(e) => setForm({ ...form, show_on_home: e.target.checked })} />
            Hiện khóa này ở mục “Các khóa học” trang chủ
          </label>
        </div>
        {form.course_type === 'online' && (
          <div className="form-group" style={{ background: '#F7F7F9', borderRadius: 12, padding: '12px 14px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.92rem', fontWeight: 700, cursor: 'pointer', color: '#1D1D1F' }}>
              <input type="checkbox" checked={form.sale_enabled} onChange={(e) => setForm({ ...form, sale_enabled: e.target.checked,
                // Chưa có giá bán: lấy luôn số ở ô Học phí cho đỡ phải gõ lại
                sale_price: form.sale_price || (e.target.checked ? String(priceDigits(form.price) ?? '') : '') })} />
              <QrCode size={16} color="#1F5C68" /> Bật bán online qua QR
            </label>
            <div style={{ fontSize: '0.78rem', color: '#6E6E73', marginTop: 4 }}>
              Học sinh / khách đăng nhập và quét QR thanh toán — tiền về hệ thống tự mở khóa học ngay.
            </div>
            {!form.sale_enabled && <div style={{ fontSize: '0.8rem', color: '#B8673E', marginTop: 6 }}>Đang tắt: khách chỉ thấy nút “Liên hệ”, chưa tự mua được khóa này.</div>}
            {form.sale_enabled && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginTop: 12 }}>
                <label className="form-field">
                  <span>Giá gốc (đồng) *</span>
                  <input className="input" inputMode="numeric" placeholder="vd 1500000" value={form.sale_price}
                    onChange={(e) => setForm({ ...form, sale_price: e.target.value.replace(/\D/g, '') })} />
                  <small style={{ color: '#6E6E73', fontSize: '0.75rem' }}>{form.sale_price ? vnd(Number(form.sale_price)) : 'Bắt buộc'}</small>
                </label>
                <label className="form-field">
                  <span>Giá khuyến mãi</span>
                  <input className="input" inputMode="numeric" placeholder="Tùy chọn" value={form.sale_discount_price}
                    onChange={(e) => setForm({ ...form, sale_discount_price: e.target.value.replace(/\D/g, '') })} />
                  <small style={{ color: '#6E6E73', fontSize: '0.75rem' }}>{form.sale_discount_price ? vnd(Number(form.sale_discount_price)) : 'Để trống = không'}</small>
                </label>
                <label className="form-field">
                  <span>Giá cho VIP</span>
                  <input className="input" inputMode="numeric" placeholder="Tùy chọn" value={form.sale_vip_price}
                    onChange={(e) => setForm({ ...form, sale_vip_price: e.target.value.replace(/\D/g, '') })} />
                  <small style={{ color: '#6E6E73', fontSize: '0.75rem' }}>{form.sale_vip_price ? vnd(Number(form.sale_vip_price)) : 'Để trống = không'}</small>
                </label>
              </div>
            )}
          </div>
        )}
        <div className="form-group" data-tour="ad-course-form-teacher">
          <label className="label">Giáo viên phụ trách</label>
          <select className="input" value={form.teacher_id} onChange={(e) => setForm({ ...form, teacher_id: e.target.value })}>
            <option value="">— Admin quản lý (không chỉ định) —</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>{t.full_name} ({t.username})</option>
            ))}
          </select>
          <div style={{ fontSize: '0.75rem', color: '#6E6E73', marginTop: 4 }}>
            Khóa học sẽ hiện trong "Khóa học của tôi" của giáo viên được chọn để họ tự quản lý.
          </div>
        </div>
        <div className="form-group" data-tour="ad-course-form-thumb">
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
