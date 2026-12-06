import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, GraduationCap,
  Loader2, LogIn, QrCode, Users, AlertCircle,
} from 'lucide-react';
import Modal from './Modal';
import PaymentModal from './PaymentModal';
import api from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { vnd, type CourseOrderRequest } from '../lib/payments';

export type BuyCourseTarget = {
  id: number;
  title: string;
  sale_price_effective?: number | null;
};

type SaleClass = {
  id: number;
  title: string;
  teacher_name?: string | null;
  schedule?: string | null;
  capacity?: number | null;
  student_count: number;
  remaining: number | null;
  full: boolean;
};

type SaleInfo = {
  sale: boolean;
  price: number;
  sale_price: number;
  discount_price: number | null;
  vip_price: number | null;
  classes: SaleClass[];
};

const EMPTY_FORM = {
  student_name: '',
  parent_name: '',
  parent_phone: '',
  email: '',
  school: '',
  grade: '',
  note: '',
};

const STEPS = [
  { n: 1 as const, label: 'Chọn lớp' },
  { n: 2 as const, label: 'Thông tin' },
  { n: 3 as const, label: 'Thanh toán' },
];

const cleanPhone = (s: string) => s.replace(/[\s.\-()]/g, '');
const isValidPhone = (s: string) => /^0\d{8,10}$/.test(cleanPhone(s));
const isValidEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

export default function CourseBuyModal({ course, onClose }: { course: BuyCourseTarget | null; onClose: () => void }) {
  if (!course) return null;
  return <CourseBuyModalInner key={course.id} course={course} onClose={onClose} />;
}

function CourseBuyModalInner({ course, onClose }: { course: BuyCourseTarget; onClose: () => void }) {
  const { user, updateUser } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [sale, setSale] = useState<SaleInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');
  const [classId, setClassId] = useState<number | null>(null);
  const [form, setForm] = useState(() => (user ? {
    ...EMPTY_FORM,
    student_name: user.full_name || '',
    parent_phone: user.parent_phone || '',
    email: user.email || (user.username?.includes('@') ? user.username : ''),
  } : EMPTY_FORM));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [payReq, setPayReq] = useState<CourseOrderRequest | null>(null);
  const [paidClass, setPaidClass] = useState<string | null>(null);

  const canBuyRole = !user || user.role === 'guest' || user.role === 'student';
  const loginHref = `/login?muc=khach&next=${encodeURIComponent(location.pathname + location.search)}`;

  useEffect(() => {
    let cancelled = false;
    api.get(`/public/courses/${course.id}/sale`)
      .then((r) => {
        if (cancelled) return;
        const d: SaleInfo = r.data;
        setSale(d);
        const openClasses = (d.classes || []).filter((c) => !c.full);
        if (d.classes?.length === 1 && !d.classes[0].full) {
          setClassId(d.classes[0].id);
        } else if (openClasses.length === 1) {
          setClassId(openClasses[0].id);
        }
      })
      .catch((e) => {
        if (!cancelled) setLoadErr(e.response?.data?.message || 'Không tải được thông tin mua khóa học');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    if (user) {
      api.get('/auth/account').then((r) => {
        if (cancelled) return;
        const u = r.data?.user;
        if (!u) return;
        setForm((prev) => ({
          ...prev,
          student_name: prev.student_name || u.full_name || '',
          parent_phone: prev.parent_phone || u.parent_phone || '',
          email: prev.email || u.email || (u.username?.includes('@') ? u.username : ''),
        }));
      }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, [course.id, user]);

  const selectedClass = sale?.classes.find((c) => c.id === classId) || null;

  const setField = (k: keyof typeof EMPTY_FORM, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k]) setErrors((e) => { const n = { ...e }; delete n[k]; return n; });
  };

  const validateStep2 = () => {
    const e: Record<string, string> = {};
    if (!form.student_name.trim()) e.student_name = 'Nhập họ tên học sinh';
    else if (form.student_name.trim().length > 80) e.student_name = 'Họ tên học sinh tối đa 80 ký tự';
    if (!form.parent_name.trim()) e.parent_name = 'Nhập họ tên phụ huynh';
    else if (form.parent_name.trim().length > 80) e.parent_name = 'Họ tên phụ huynh tối đa 80 ký tự';
    if (!form.parent_phone.trim()) e.parent_phone = 'Nhập số điện thoại phụ huynh';
    else if (!isValidPhone(form.parent_phone)) e.parent_phone = 'Số điện thoại gồm 9–11 chữ số, bắt đầu bằng 0';
    if (!form.email.trim()) e.email = 'Nhập email';
    else if (!isValidEmail(form.email)) e.email = 'Email chưa đúng định dạng';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const startPay = () => {
    if (!course || !selectedClass) return;
    setPayReq({
      kind: 'course',
      course_id: course.id,
      class_id: selectedClass.id,
      student_name: form.student_name.trim(),
      parent_name: form.parent_name.trim(),
      parent_phone: cleanPhone(form.parent_phone),
      email: form.email.trim(),
      school: form.school.trim() || undefined,
      grade: form.grade.trim() || undefined,
      note: form.note.trim() || undefined,
    });
  };

  const handlePaid = () => {
    setPayReq(null);
    setPaidClass(selectedClass?.title || course?.title || '');
    api.get('/auth/account').then((r) => {
      if (r.data?.user && user) {
        updateUser({ ...user, ...r.data.user });
      }
    }).catch(() => {});
  };

  const hasDiscount = !!sale && sale.sale_price > 0 && sale.price < sale.sale_price;
  const priceTag = sale && hasDiscount
    ? (sale.vip_price != null && sale.price === sale.vip_price ? 'Giá ưu đãi VIP' : 'Giá khuyến mãi')
    : null;

  return (
    <>
      <Modal
        open={!!course && !payReq}
        onClose={onClose}
        title={paidClass ? 'Đăng ký thành công' : `Mua khóa học: ${course?.title || ''}`}
      >
        {paidClass ? (
          <div className="cbm-done">
            <CheckCircle2 size={54} color="#3A7D5C" />
            <h3 style={{ margin: '10px 0 6px', fontSize: '1.25rem', fontWeight: 800 }}>
              Bạn đã vào {/^lớp\s/i.test(paidClass) ? paidClass : `lớp ${paidClass}`}
            </h3>
            <p style={{ margin: '0 0 14px', color: '#515154', fontSize: '0.92rem', lineHeight: 1.55 }}>
              Thanh toán đã được xác nhận và tài khoản của bạn đã sẵn sàng học ngay.
              Lần sau bạn đăng nhập ở mục <b>Học sinh</b> bằng email <b>{form.email || user?.email || user?.username}</b> hoặc nút <b>Google</b> như trước.
            </p>
            <div style={{ display: 'flex', gap: 10, width: '100%', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary" style={{ flex: 1, minHeight: 44 }}
                onClick={() => { onClose(); navigate('/student/classes'); }}>
                Vào lớp học
              </button>
              <button type="button" className="btn btn-ghost" style={{ minHeight: 44 }} onClick={onClose}>
                Đóng
              </button>
            </div>
          </div>
        ) : loading ? (
          <div className="pay-loading"><Loader2 size={22} className="spin" /> Đang tải thông tin khóa học…</div>
        ) : loadErr ? (
          <div className="pay-error">{loadErr}</div>
        ) : !sale?.sale ? (
          <div className="pay-error">Khóa học này hiện chưa mở bán trực tuyến.</div>
        ) : (
          <div className="cbm-wrap">
            {/* Thanh 3 bước */}
            <div className="cbm-steps" aria-label="Các bước mua khóa học">
              {STEPS.map((s) => {
                const active = step === s.n;
                const done = step > s.n;
                return (
                  <div key={s.n} className={`cbm-step ${active ? 'active' : ''} ${done ? 'done' : ''}`}>
                    <span className="cbm-step-num">{s.n}</span>
                    <span className="cbm-step-label">{s.label}</span>
                  </div>
                );
              })}
            </div>

            {!canBuyRole && (
              <div className="cbm-warn">
                <AlertCircle size={17} />
                <span>Hãy dùng tài khoản học sinh hoặc tài khoản khách để mua khóa học.</span>
              </div>
            )}

            {/* Bước 1: Chọn lớp */}
            {step === 1 && (
              <div className="cbm-body">
                <div className="cbm-price-bar">
                  <span style={{ color: '#6E6E73', fontSize: '0.86rem' }}>Học phí</span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                    {hasDiscount && <s style={{ color: '#86868B', fontSize: '0.92rem' }}>{vnd(sale.sale_price)}</s>}
                    <strong style={{ fontSize: '1.25rem', color: '#1F5C68' }}>{vnd(sale.price)}</strong>
                    {priceTag && <span className="badge badge-orange">{priceTag}</span>}
                  </div>
                </div>

                {sale.classes.length === 0 ? (
                  <div style={{ textAlign: 'center', color: '#86868B', padding: '1.5rem 0.5rem', background: '#F7F7F9', borderRadius: 12 }}>
                    Hiện chưa có lớp nào mở đăng ký online cho khóa học này.
                  </div>
                ) : (
                  <div className="cbm-classes">
                    {sale.classes.map((cls) => {
                      const picked = classId === cls.id;
                      const availText = cls.full
                        ? 'Đã đủ'
                        : cls.remaining == null
                          ? 'Không giới hạn'
                          : `Còn ${cls.remaining} chỗ`;
                      return (
                        <button
                          key={cls.id}
                          type="button"
                          disabled={cls.full}
                          className={`cbm-class ${picked ? 'picked' : ''} ${cls.full ? 'full' : ''}`}
                          onClick={() => setClassId(cls.id)}
                        >
                          <div className="cbm-class-top">
                            <span className="cbm-class-title">{cls.title}</span>
                            <span className={`badge ${cls.full ? 'badge-gray' : 'badge-green'}`}>{availText}</span>
                          </div>
                          <div className="cbm-class-meta">
                            {cls.teacher_name && (
                              <span><GraduationCap size={14} /> GV: {cls.teacher_name}</span>
                            )}
                            {cls.schedule && (
                              <span><CalendarClock size={14} /> {cls.schedule}</span>
                            )}
                            <span><Users size={14} /> {cls.student_count}{cls.capacity ? `/${cls.capacity}` : ''} học sinh</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {!user ? (
                  <div className="cbm-login-box">
                    <div style={{ fontSize: '0.86rem', color: '#515154' }}>
                      Đăng nhập tài khoản khách hoặc học sinh để tiếp tục mua và tự động vào lớp.
                    </div>
                    <Link to={loginHref} className="btn btn-primary" style={{ width: '100%', minHeight: 44 }} onClick={onClose}>
                      <LogIn size={16} /> Đăng nhập để tiếp tục
                    </Link>
                  </div>
                ) : (
                  <div className="cbm-footer">
                    <button type="button" className="btn btn-ghost" style={{ minHeight: 42 }} onClick={onClose}>Đóng</button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ flex: 1, minHeight: 42 }}
                      disabled={!selectedClass || !canBuyRole}
                      onClick={() => setStep(2)}
                    >
                      Tiếp tục <ChevronRight size={16} />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Bước 2: Thông tin học sinh & phụ huynh */}
            {step === 2 && (
              <form
                className="cbm-body"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (validateStep2()) setStep(3);
                }}
                noValidate
              >
                <div className="cbm-form-grid">
                  <label className="form-field">
                    <span>Họ tên học sinh *</span>
                    <input className="input" maxLength={80} value={form.student_name}
                      onChange={(e) => setField('student_name', e.target.value)} placeholder="vd: Nguyễn Minh Anh" />
                    {errors.student_name && <small className="cbm-err">{errors.student_name}</small>}
                  </label>
                  <label className="form-field">
                    <span>Họ tên phụ huynh *</span>
                    <input className="input" maxLength={80} value={form.parent_name}
                      onChange={(e) => setField('parent_name', e.target.value)} placeholder="vd: Nguyễn Văn Hùng" />
                    {errors.parent_name && <small className="cbm-err">{errors.parent_name}</small>}
                  </label>
                  <label className="form-field">
                    <span>SĐT phụ huynh *</span>
                    <input className="input" type="tel" inputMode="tel" value={form.parent_phone}
                      onChange={(e) => setField('parent_phone', e.target.value)} placeholder="vd: 0912345678" />
                    {errors.parent_phone && <small className="cbm-err">{errors.parent_phone}</small>}
                  </label>
                  <label className="form-field">
                    <span>Email *</span>
                    <input className="input" type="email" value={form.email}
                      onChange={(e) => setField('email', e.target.value)} placeholder="vd: phuhuynh@gmail.com" />
                    {errors.email && <small className="cbm-err">{errors.email}</small>}
                  </label>
                  <label className="form-field">
                    <span>Trường</span>
                    <input className="input" maxLength={120} value={form.school}
                      onChange={(e) => setField('school', e.target.value)} placeholder="Không bắt buộc" />
                  </label>
                  <label className="form-field">
                    <span>Lớp đang học</span>
                    <input className="input" maxLength={40} value={form.grade}
                      onChange={(e) => setField('grade', e.target.value)} placeholder="vd: 8A1" />
                  </label>
                </div>
                <label className="form-field">
                  <span>Ghi chú</span>
                  <textarea className="input" rows={2} maxLength={300} value={form.note}
                    onChange={(e) => setField('note', e.target.value)} placeholder="Thông tin thêm cho giáo viên (không bắt buộc)" />
                </label>

                <div className="cbm-footer">
                  <button type="button" className="btn btn-ghost" style={{ minHeight: 42 }} onClick={() => setStep(1)}>
                    <ChevronLeft size={16} /> Quay lại
                  </button>
                  <button type="submit" className="btn btn-primary" style={{ flex: 1, minHeight: 42 }}>
                    Tiếp tục <ChevronRight size={16} />
                  </button>
                </div>
              </form>
            )}

            {/* Bước 3: Tóm tắt & Thanh toán */}
            {step === 3 && selectedClass && (
              <div className="cbm-body">
                <div className="cbm-summary">
                  <div className="cbm-sum-row"><span>Khóa học</span><b>{course?.title}</b></div>
                  <div className="cbm-sum-row"><span>Lớp đã chọn</span><b>{selectedClass.title}</b></div>
                  {selectedClass.teacher_name && <div className="cbm-sum-row"><span>Giáo viên</span><b>{selectedClass.teacher_name}</b></div>}
                  {selectedClass.schedule && <div className="cbm-sum-row"><span>Lịch học</span><b>{selectedClass.schedule}</b></div>}
                  <div className="cbm-sum-sep" />
                  <div className="cbm-sum-row"><span>Học sinh</span><b>{form.student_name}</b></div>
                  <div className="cbm-sum-row"><span>Phụ huynh</span><b>{form.parent_name}</b></div>
                  <div className="cbm-sum-row"><span>SĐT phụ huynh</span><b>{cleanPhone(form.parent_phone)}</b></div>
                  <div className="cbm-sum-row"><span>Email</span><b>{form.email}</b></div>
                  {form.school.trim() && <div className="cbm-sum-row"><span>Trường</span><b>{form.school.trim()}</b></div>}
                  {form.grade.trim() && <div className="cbm-sum-row"><span>Lớp đang học</span><b>{form.grade.trim()}</b></div>}
                  <div className="cbm-sum-sep" />
                  <div className="cbm-sum-row cbm-sum-total">
                    <span>Tổng thanh toán</span>
                    <div style={{ textAlign: 'right' }}>
                      {hasDiscount && (
                        <div style={{ fontSize: '0.82rem', color: '#86868B', textDecoration: 'line-through' }}>
                          {vnd(sale.sale_price)}
                        </div>
                      )}
                      <b style={{ fontSize: '1.25rem', color: '#1F5C68' }}>{vnd(sale.price)}</b>
                    </div>
                  </div>
                </div>

                <div className="cbm-footer">
                  <button type="button" className="btn btn-ghost" style={{ minHeight: 42 }} onClick={() => setStep(2)}>
                    <ChevronLeft size={16} /> Quay lại
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1, minHeight: 44 }}
                    disabled={!canBuyRole}
                    onClick={startPay}
                  >
                    <QrCode size={17} /> Thanh toán QR · {vnd(sale.price)}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <PaymentModal
        request={payReq}
        onClose={() => setPayReq(null)}
        onPaid={handlePaid}
      />
    </>
  );
}
