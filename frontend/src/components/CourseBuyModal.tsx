import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, CalendarClock, Loader2, User } from 'lucide-react';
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

type SaleClass = { id: number; title: string; teacher_name?: string | null; schedule?: string | null; remaining: number | null; full: boolean };
type SaleInfo = { sale: boolean; price: number | null; classes: SaleClass[] };

export default function CourseBuyModal({ course, onClose }: { course: BuyCourseTarget | null; onClose: () => void }) {
  if (!course) return null;
  return <CourseBuyModalInner key={course.id} course={course} onClose={onClose} />;
}

function CourseBuyModalInner({ course, onClose }: { course: BuyCourseTarget; onClose: () => void }) {
  const { user, updateUser } = useAuth();
  const navigate = useNavigate();

  const canBuyRole = !!user && (user.role === 'guest' || user.role === 'student');

  useEffect(() => {
    if (!user) {
      onClose();
      navigate(`/login?next=/courses/${course.id}`);
    }
  }, [user, course.id, navigate, onClose]);

  // Khóa chia lớp có từ 2 lớp đang nhận: người mua chọn lớp trước. Khóa không chia lớp / chỉ 1 lớp: ra mã QR luôn.
  const [sale, setSale] = useState<SaleInfo | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<number | null>(null);
  const [classId, setClassId] = useState<number | null>(null);
  useEffect(() => {
    if (!canBuyRole) return;
    let stop = false;
    api.get(`/public/courses/${course.id}/sale`)
      .then((r) => { if (!stop) setSale(r.data); })
      .catch((e) => { if (!stop) setError(e.response?.data?.message || 'Không tải được thông tin khóa học'); });
    return () => { stop = true; };
  }, [course.id, canBuyRole]);
  const open = (sale?.classes || []).filter((c) => !c.full);
  const mustPick = open.length > 1 && classId === null;

  const payReq = useMemo<CourseOrderRequest>(
    () => ({ kind: 'course', course_id: course.id, ...(classId ? { class_id: classId } : {}) }),
    [course.id, classId],
  );

  const handlePaid = useCallback(async () => {
    try {
      const r = await api.get('/auth/account');
      if (r.data?.user && user) {
        updateUser({ ...user, ...r.data.user });
      }
    } catch {
      // ignore
    }
    onClose();
    navigate(`/student/courses/${course.id}`);
  }, [course.id, navigate, onClose, updateUser, user]);

  if (!user) return null;

  if (!canBuyRole) {
    return (
      <Modal
        open
        onClose={onClose}
        title={`Mua khóa học: ${course.title}`}
        footer={<button type="button" className="btn btn-ghost" onClick={onClose}>Đóng</button>}
      >
        <div className="cbm-warn">
          <AlertCircle size={17} />
          <span>Dùng tài khoản học sinh hoặc khách để mua.</span>
        </div>
      </Modal>
    );
  }

  if (!sale || !sale.sale || mustPick) {
    return (
      <Modal
        open
        onClose={onClose}
        title={mustPick && sale?.sale ? 'Chọn lớp' : `Mua khóa học: ${course.title}`}
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose}>Đóng</button>
            {sale?.sale && <button type="button" className="btn btn-primary" disabled={!picked} onClick={() => setClassId(picked)}>Tiếp tục thanh toán</button>}
          </>
        )}
      >
        {error ? <div className="pay-error">{error}</div>
          : !sale ? <div className="pay-loading"><Loader2 size={22} className="spin" /> Đang tải thông tin khóa học…</div>
            : !sale.sale ? <div className="pay-error">Khóa học này hiện chưa nhận mua. Vui lòng liên hệ trung tâm.</div>
              : (
                <div className="cbm-body">
                  <div className="cbm-price-bar">
                    <span style={{ fontWeight: 600 }}>{course.title}</span>
                    <strong style={{ fontSize: '1.2rem', color: '#1F5C68' }}>{vnd(sale.price)}</strong>
                  </div>
                  <div className="cbm-classes" role="radiogroup" aria-label="Chọn lớp">
                    {sale.classes.map((c) => (
                      <button key={c.id} type="button" role="radio" aria-checked={picked === c.id} disabled={c.full}
                        className={`cbm-class ${picked === c.id ? 'picked' : ''} ${c.full ? 'full' : ''}`} onClick={() => setPicked(c.id)}>
                        <div className="cbm-class-top">
                          <span className="cbm-class-title">{c.title}</span>
                          {(c.full || c.remaining != null) && <span className={`badge ${c.full ? 'badge-gray' : 'badge-green'}`}>{c.full ? 'Đã đủ chỗ' : `Còn ${c.remaining} chỗ`}</span>}
                        </div>
                        {(c.schedule || c.teacher_name) && (
                          <div className="cbm-class-meta">
                            {c.schedule && <span><CalendarClock size={13} /> {c.schedule}</span>}
                            {c.teacher_name && <span><User size={13} /> {c.teacher_name}</span>}
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
      </Modal>
    );
  }

  return (
    <PaymentModal
      request={payReq}
      onClose={onClose}
      onPaid={handlePaid}
    />
  );
}
