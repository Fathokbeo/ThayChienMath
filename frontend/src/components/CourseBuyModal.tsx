import { useCallback, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import Modal from './Modal';
import PaymentModal from './PaymentModal';
import api from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { type CourseOrderRequest } from '../lib/payments';

export type BuyCourseTarget = {
  id: number;
  title: string;
  sale_price_effective?: number | null;
};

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

  const payReq = useMemo<CourseOrderRequest>(
    () => ({ kind: 'course', course_id: course.id }),
    [course.id],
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

  return (
    <PaymentModal
      request={payReq}
      onClose={onClose}
      onPaid={handlePaid}
    />
  );
}
