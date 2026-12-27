import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { CircleHelp, Phone } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../lib/api';
import { tourFor, AUTO_ROLES, type Tour } from '../../lib/tours';
import TourOverlay from './TourOverlay';

// Nút nổi góc phải dưới: "Hướng dẫn" (mở lại hướng dẫn dùng web) + số điện thoại hỗ trợ (lấy ở Thông tin trang).
// Giáo viên / học sinh / phụ huynh lần đầu vào trang chủ của mình thì hướng dẫn tự mở.

const SAMPLE_PHONE = '0123456789'; // số mẫu khi admin chưa nhập số thật → không hiện

// Lấy số điện thoại đầu tiên trong chuỗi; 10 số thì hiện kiểu "0943 480 099"
function parsePhone(raw: unknown): { display: string; tel: string } | null {
  const m = String(raw ?? '').match(/\+?\d(?:[\s.-]?\d){7,}/);
  if (!m) return null;
  const digits = m[0].replace(/\D/g, '');
  if (digits === SAMPLE_PHONE) return null;
  const display = digits.length === 10 && !m[0].startsWith('+')
    ? `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`
    : m[0].trim();
  return { display, tel: (m[0].startsWith('+') ? '+' : '') + digits };
}

const autoShown = new Set<number>(); // tài khoản đã tự mở hướng dẫn trong phiên này

export default function GuideDock() {
  const { user, loading, updateUser } = useAuth();
  const { pathname } = useLocation();
  const [phone, setPhone] = useState<{ display: string; tel: string } | null>(null);
  const [opened, setOpened] = useState<{ tour: Tour; userId?: number } | null>(null);
  // Đăng xuất / đổi người dùng → hướng dẫn đang mở không còn đúng người, tự đóng
  const tour = opened && opened.userId === user?.id ? opened.tour : null;

  useEffect(() => {
    api.get('/public/settings').then((r) => setPhone(parsePhone(r.data?.contact_phone))).catch(() => {});
  }, []);

  // Tự mở lần đầu: đúng trang chủ của vai trò, sau 700ms, khi không có hộp thoại/màn hình nào đang mở
  useEffect(() => {
    if (loading || !user || tour) return;
    if (!AUTO_ROLES.includes(user.role) || user.tour_done !== false || pathname !== `/${user.role}` || autoShown.has(user.id)) return;
    const t = setTimeout(() => {
      if (document.querySelector('.modal-overlay, .safe-screen, .palette-overlay')) return;
      autoShown.add(user.id);
      setOpened({ tour: tourFor(user.role, pathname), userId: user.id });
    }, 700);
    return () => clearTimeout(t);
  }, [loading, user, pathname, tour]);

  const close = () => {
    if (tour?.remember && user) {
      updateUser({ ...user, tour_done: true });
      api.post('/auth/tour-done').catch(() => {});
    }
    setOpened(null);
  };

  if (loading) return null;
  const isAdmin = user?.role === 'admin';

  return (
    <>
      <div className={`guide-dock${isAdmin ? ' is-admin' : ''}`} data-tour="guide-dock">
        <button type="button" className="guide-btn guide-help" data-tour="guide-help" aria-label="Xem hướng dẫn dùng web"
          title="Hướng dẫn" onClick={() => setOpened({ tour: tourFor(user?.role, pathname), userId: user?.id })}>
          <CircleHelp size={18} />
          {!isAdmin && <span className="guide-label">Hướng dẫn</span>}
        </button>
        {!isAdmin && phone && (
          <a className="guide-btn guide-phone" href={`tel:${phone.tel}`} aria-label={`Gọi hỗ trợ ${phone.display}`}>
            <Phone size={17} />
            <span className="guide-label">{phone.display}</span>
          </a>
        )}
      </div>
      {tour && <TourOverlay steps={tour.steps} onClose={close} />}
    </>
  );
}
