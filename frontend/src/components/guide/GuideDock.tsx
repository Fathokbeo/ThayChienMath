import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronDown, CircleHelp, Crown, Phone } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../lib/api';
import { canAuto, formTour, guideMenu, inAutoArea, needsIds, pageTour, withIds, type Tour, type TourIds, type TourStep } from '../../lib/tours';
import { GUIDE_EVENT, type GuideRequest } from '../../lib/guideEvent';
import { IS_NATIVE } from '../../lib/native';
import { VIP_CHANGED, type VipPlan, type VipStatus } from '../../lib/payments';
import { homeTitlesFrom } from '../../lib/publicSite';
import { toast } from '../Toast';
import TourOverlay, { type TourResult } from './TourOverlay';

// Nút nổi góc phải dưới: "Hướng dẫn" + số điện thoại hỗ trợ (lấy ở Thông tin trang).
// Tài khoản khách chưa có VIP: thêm nút "Nâng cấp VIP" (chọn gói và thanh toán ngay tại trang đang xem).
// Bấm Hướng dẫn = chỉ dẫn đúng trang đang mở; ở trang Tổng quan / trang chủ thì hiện danh sách theo thanh menu.
// Mở trang (hoặc hộp thoại) nào lần đầu thì hướng dẫn của trang đó tự hiện một lần (vai trò nào, trang nào: canAuto, inAutoArea).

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

const autoShown = new Set<string>(); // "tài khoản|trang" đã tự mở trong phiên này (phòng khi máy chủ chưa kịp ghi nhớ)
// Chưa đăng nhập: nhớ "đã xem" ngay trên máy này
const GUEST_KEY = 'tours_seen';
const localSeen = (): string[] => { try { return JSON.parse(localStorage.getItem(GUEST_KEY) || '[]'); } catch { return []; } };
const BUSY = '.modal-overlay, .safe-screen, .palette-overlay';

// Số bước đang có ô để chỉ (trang tải xong dữ liệu chưa)
const readyCount = (steps: TourStep[]) => steps.filter((s) => s.target && !s.form
  && [s.target].flat().some((sel) => document.querySelector(sel)?.getClientRects().length)).length;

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

const QuickVipModal = lazy(() => import('../quick/QuickVipModal'));

export default function GuideDock() {
  const { user, loading, updateUser } = useAuth();
  const { pathname } = useLocation();
  const [phone, setPhone] = useState<{ display: string; tel: string } | null>(null);
  const [opened, setOpened] = useState<{ tour: Tour; userId?: number } | null>(null);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<string | null>(null); // mục menu đang bung các trang con
  const [menuAt, setMenuAt] = useState<string | null>(null); // trang đang mở danh sách hướng dẫn (đổi trang → tự đóng)
  const dockRef = useRef<HTMLDivElement>(null);
  const helpRef = useRef<HTMLButtonElement>(null);
  // Đăng xuất / đổi người dùng → hướng dẫn đang mở không còn đúng người, tự đóng
  const tour = opened && opened.userId === user?.id ? opened.tour : null;
  const menuOpen = menuAt === pathname && !tour;

  useEffect(() => {
    api.get('/public/settings').then((r) => { setSettings(r.data || {}); setPhone(parsePhone(r.data?.contact_phone)); }).catch(() => {});
  }, []);

  // Mời nâng cấp VIP: chỉ tài khoản khách, trên web (app không được mời mua), khi trung tâm đã bật thanh toán và có gói
  const guestId = !IS_NATIVE && user?.role === 'guest' ? user.id : null;
  const [vipFor, setVipFor] = useState<number | null>(null); // tài khoản đang được mời
  const [vipOpen, setVipOpen] = useState<boolean | null>(null); // null: chưa bấm lần nào → chưa tải hộp gói VIP
  useEffect(() => {
    if (guestId == null) return;
    let off = false;
    const load = () => {
      Promise.all([api.get<{ enabled: boolean; vip_plans: VipPlan[] }>('/payments/config'), api.get<VipStatus>('/payments/me')])
        .then(([c, me]) => { if (!off) setVipFor(c.data.enabled && c.data.vip_plans.length > 0 && !me.data.vip ? guestId : null); })
        .catch(() => {});
    };
    load();
    window.addEventListener(VIP_CHANGED, load);
    return () => { off = true; window.removeEventListener(VIP_CHANGED, load); };
  }, [guestId]);

  const start = async (t: Tour) => {
    setMenuAt(null);
    const ready = needsIds(t) ? withIds(t, await findIds(user?.role, pathname)) : t;
    if (!ready) {
      toast.info(user?.role === 'teacher' ? 'Phần này cần có sẵn một lớp hoặc bài tập. Hãy xem mục Khóa học trước.' : 'Chưa có lớp học nào để giới thiệu phần này.');
      return;
    }
    setOpened({ tour: ready, userId: user?.id });
  };

  const autoFor = (id: string) => {
    const seen = user ? user.tours_seen : localSeen();
    return canAuto(user?.role, id) && !!seen && !seen.includes(id) && !autoShown.has(`${user?.id}|${id}`);
  };

  // Tự hiện ở lần đầu mở mỗi trang trong khu của vai trò và trang Tài khoản. Chờ dữ liệu trang tải xong (số ô chỉ được không đổi nữa),
  // đang có hộp thoại / màn hình khác thì chờ đóng rồi mới mở.
  useEffect(() => {
    if (loading || tour || !inAutoArea(user?.role, pathname)) return;
    const first = pageTour(user?.role, pathname);
    if (first.id === 'other' || (first.id !== 'trial-gate' && !autoFor(first.id))) return;
    let last = 0;
    const t = setInterval(() => {
      if (document.querySelector(BUSY)) return;
      const page = pageTour(user?.role, pathname); // tính lại mỗi lượt: phần Chấm bài có thể vừa mở khóa
      if (!autoFor(page.id) || (page.ready && !document.querySelector(page.ready))) return;
      const n = readyCount(page.steps);
      if (!n || n !== last) { last = n; return; }
      clearInterval(t);
      autoShown.add(`${user?.id}|${page.id}`);
      void start(page);
    }, 500);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- autoFor chỉ đọc user
  }, [loading, user, pathname, tour]);

  // Hướng dẫn trong hộp thoại (vd Thêm bài tập): bấm nút của hộp, hoặc tự hiện ở lần đầu mở hộp
  useEffect(() => {
    const onOpen = (e: Event) => {
      const { id, auto } = (e as CustomEvent<GuideRequest>).detail;
      const t = formTour(id);
      if (!t || document.querySelector('dialog.tour')) return; // hộp do chính hướng dẫn mở ra
      if (auto) {
        if (!autoFor(t.id)) return;
        autoShown.add(`${user?.id}|${t.id}`);
      }
      setOpened({ tour: t, userId: user?.id });
    };
    window.addEventListener(GUIDE_EVENT, onOpen);
    return () => window.removeEventListener(GUIDE_EVENT, onOpen);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- autoFor chỉ đọc user
  }, [user]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => { if (!dockRef.current?.contains(e.target as Node)) setMenuAt(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenuAt(null); helpRef.current?.focus(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [menuOpen]);

  const close = ({ empty, form }: TourResult) => {
    if (tour && empty) toast.info('Trang này chưa có dữ liệu để hướng dẫn. Có dữ liệu rồi hãy bấm lại nhé.');
    if (tour && !empty && canAuto(user?.role, tour.id)) {
      const ids = [tour.id, ...(form && tour.form ? [`form:${tour.form}`] : [])];
      const seen = (user ? user.tours_seen : localSeen()) || [];
      const all = [...new Set([...seen, ...ids])];
      if (all.length > seen.length) {
        if (user) {
          updateUser({ ...user, tours_seen: all });
          api.post('/auth/tour-done', { ids }).catch(() => {});
        } else try { localStorage.setItem(GUEST_KEY, JSON.stringify(all)); } catch { /* trình duyệt chặn lưu → chỉ nhớ trong phiên này */ }
      }
    }
    setOpened(null);
  };

  if (loading) return null;
  const isAdmin = user?.role === 'admin';
  const menu = guideMenu(user?.role, pathname, homeTitlesFrom(settings));

  const onHelp = () => {
    if (menu) { setExpanded(null); setMenuAt(menuOpen ? null : pathname); return; }
    const page = pageTour(user?.role, pathname);
    // Đang ở tab có ô chưa lưu (thanh lưu nổi) → không chuyển tab / mở hộp thoại (kẻo mất chữ đang sửa)
    void start(document.querySelector('.gf-savebar')
      ? { ...page, steps: page.steps.filter((s) => !s.form && (!s.press || document.querySelector(s.press)?.classList.contains('active'))) }
      : page);
  };

  return (
    <>
      <div ref={dockRef} className={`guide-dock${isAdmin ? ' is-admin' : ''}`} data-tour="guide-dock">
        {menuOpen && menu && (
          <div className="guide-menu" role="group" aria-label="Chọn mục muốn xem hướng dẫn">
            <div className="guide-menu-head">Chọn mục muốn xem hướng dẫn</div>
            {menu.map(({ label, tours }) => (tours.length === 1 ? (
              <button key={label} type="button" className="guide-menu-item" onClick={() => start(tours[0])}>{label}</button>
            ) : (
              <div key={label}>
                <button type="button" className="guide-menu-item" aria-expanded={expanded === label} onClick={() => setExpanded(expanded === label ? null : label)}>
                  {label} <ChevronDown size={16} />
                </button>
                {expanded === label && (
                  <div className="guide-menu-sub">
                    {tours.map((t) => <button key={t.id} type="button" className="guide-menu-item" onClick={() => start(t)}>{t.label}</button>)}
                  </div>
                )}
              </div>
            )))}
          </div>
        )}
        {guestId != null && vipFor === guestId && (
          <button type="button" className="guide-btn vip-btn" aria-label="Nâng cấp VIP" title="Nâng cấp VIP" onClick={() => setVipOpen(true)}>
            <Crown size={18} />
            <span className="guide-label">Nâng cấp VIP</span>
          </button>
        )}
        <button ref={helpRef} type="button" className="guide-btn guide-help" data-tour="guide-help" aria-label="Xem hướng dẫn dùng web"
          title="Hướng dẫn" aria-expanded={menu ? menuOpen : undefined} onClick={onHelp}>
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
      {guestId != null && vipOpen !== null && (
        <Suspense fallback={null}><QuickVipModal open={vipOpen} onClose={() => setVipOpen(false)} onPaid={() => {}} /></Suspense>
      )}
    </>
  );
}
