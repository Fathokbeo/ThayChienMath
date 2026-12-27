import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { CircleHelp, Phone } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../lib/api';
import { AUTO_ROLES, firstTour, formTour, needsIds, toursFor, withIds, type Tour, type TourIds } from '../../lib/tours';
import { GUIDE_EVENT } from '../../lib/guideEvent';
import { toast } from '../Toast';
import TourOverlay from './TourOverlay';

// Nút nổi góc phải dưới: "Hướng dẫn" (chọn phần muốn xem: trang đang mở hoặc phần khác) + số điện thoại hỗ trợ (lấy ở Thông tin trang).
// Giáo viên / học sinh / phụ huynh lần đầu đăng nhập thì hướng dẫn tự mở, dù vào trang nào của mình.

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
const BUSY = '.modal-overlay, .safe-screen, .palette-overlay';

// Lớp / khóa / bài để minh họa: ưu tiên cái đang mở, không thì lấy cái đầu tiên của tài khoản
async function findIds(role: string | undefined, pathname: string): Promise<TourIds> {
  const at = (re: RegExp) => pathname.match(re)?.[1];
  const ids: TourIds = {};
  try {
    if (role === 'teacher' || role === 'admin') {
      const { data } = await api.get('/teacher/homework');
      const classes: { id: number; course_id: number }[] = data.classes || [];
      const hw: { id: number; class_id: number }[] = data.homework || [];
      const first = classes.find((c) => hw.some((h) => h.class_id === c.id)) || classes[0];
      ids.course = first?.course_id; ids.class = first?.id; ids.hw = (hw.find((h) => h.class_id === first?.id) || hw[0])?.id;
    } else if (role === 'student') {
      ids.class = (await api.get('/student/my-classes')).data[0]?.id;
    } else if (role === 'parent') {
      const child = new URLSearchParams(window.location.search).get('con') || (await api.get('/parent/children')).data[0]?.id;
      if (child) ids.class = (await api.get(`/parent/children/${child}/overview`)).data.classes[0]?.id;
    }
  } catch { /* không lấy được → các bước cần lớp sẽ được bỏ qua */ }
  ids.course = at(/^\/teacher\/courses\/(\d+)/) || ids.course;
  ids.class = at(/^\/teacher\/classes\/(\d+)/) || at(/^\/student\/classes\/(\d+)/) || at(/^\/parent\/lop\/(\d+)/) || ids.class;
  ids.hw = at(/^\/teacher\/homework\/(\d+)/) || ids.hw;
  return ids;
}

export default function GuideDock() {
  const { user, loading, updateUser } = useAuth();
  const { pathname } = useLocation();
  const [phone, setPhone] = useState<{ display: string; tel: string } | null>(null);
  const [opened, setOpened] = useState<{ tour: Tour; userId?: number } | null>(null);
  const [menuAt, setMenuAt] = useState<string | null>(null); // trang đang mở danh sách hướng dẫn (đổi trang → tự đóng)
  const dockRef = useRef<HTMLDivElement>(null);
  const helpRef = useRef<HTMLButtonElement>(null);
  // Đăng xuất / đổi người dùng → hướng dẫn đang mở không còn đúng người, tự đóng
  const tour = opened && opened.userId === user?.id ? opened.tour : null;
  const menuOpen = menuAt === pathname && !tour;

  useEffect(() => {
    api.get('/public/settings').then((r) => setPhone(parsePhone(r.data?.contact_phone))).catch(() => {});
  }, []);

  const start = async (t: Tour) => {
    setMenuAt(null);
    const ready = needsIds(t) ? withIds(t, await findIds(user?.role, pathname)) : t;
    if (!ready.steps.length) {
      toast.info(user?.role === 'teacher' ? 'Phần này cần có sẵn một lớp hoặc bài tập. Hãy xem Tạo khóa học và lớp trước.' : 'Chưa có lớp học nào để giới thiệu phần này.');
      return;
    }
    setOpened({ tour: ready, userId: user?.id });
  };

  // Tự mở lần đầu: ở bất kỳ trang nào trong khu của vai trò (đăng nhập xong có thể được đưa thẳng về trang đang xem dở).
  // Đang có hộp thoại/màn hình khác thì chờ đóng rồi mới mở.
  useEffect(() => {
    if (loading || !user || tour) return;
    const inArea = pathname === `/${user.role}` || pathname.startsWith(`/${user.role}/`);
    if (!AUTO_ROLES.includes(user.role) || user.tour_done !== false || !inArea || autoShown.has(user.id)) return;
    const t = setInterval(() => {
      if (document.querySelector(BUSY)) return;
      clearInterval(t);
      autoShown.add(user.id);
      setOpened({ tour: firstTour(user.role), userId: user.id });
    }, 700);
    return () => clearInterval(t);
  }, [loading, user, pathname, tour]);

  // Nút "Hướng dẫn" trong hộp thoại (vd Thêm bài tập)
  useEffect(() => {
    const onOpen = (e: Event) => {
      const t = formTour((e as CustomEvent<string>).detail);
      if (t) setOpened({ tour: t, userId: user?.id });
    };
    window.addEventListener(GUIDE_EVENT, onOpen);
    return () => window.removeEventListener(GUIDE_EVENT, onOpen);
  }, [user?.id]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => { if (!dockRef.current?.contains(e.target as Node)) setMenuAt(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenuAt(null); helpRef.current?.focus(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [menuOpen]);

  const close = () => {
    if (tour?.remember && user) {
      updateUser({ ...user, tour_done: true });
      api.post('/auth/tour-done').catch(() => {});
    }
    setOpened(null);
  };

  if (loading) return null;
  const isAdmin = user?.role === 'admin';
  const { here, others } = toursFor(user?.role, pathname);

  const onHelp = () => {
    // Đang ở tab có ô chưa lưu (thanh lưu nổi) → chỉ xem phần của tab này, không chuyển tab / mở hộp thoại (kẻo mất chữ đang sửa)
    if (here && document.querySelector('.gf-savebar')) {
      void start({ ...here, steps: here.steps.filter((s) => !s.form && (!s.press || document.querySelector(s.press)?.classList.contains('active'))) });
    } else if (here && !others.length) void start(here);
    else setMenuAt(menuOpen ? null : pathname);
  };

  return (
    <>
      <div ref={dockRef} className={`guide-dock${isAdmin ? ' is-admin' : ''}`} data-tour="guide-dock">
        {menuOpen && (
          <div className="guide-menu" role="group" aria-label="Chọn phần hướng dẫn">
            {here && <>
              <div className="guide-menu-head">Trang đang mở</div>
              <button type="button" className="guide-menu-item is-here" onClick={() => start(here)}>{here.label}</button>
            </>}
            <div className="guide-menu-head">{here ? 'Phần khác' : 'Chọn phần muốn xem'}</div>
            {others.map((t) => (
              <button key={t.id} type="button" className="guide-menu-item" onClick={() => start(t)}>{t.label}</button>
            ))}
          </div>
        )}
        <button ref={helpRef} type="button" className="guide-btn guide-help" data-tour="guide-help" aria-label="Xem hướng dẫn dùng web"
          title="Hướng dẫn" aria-expanded={menuOpen} onClick={onHelp}>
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
      {tour && <TourOverlay key={tour.id} steps={tour.steps} onClose={close} />}
    </>
  );
}
