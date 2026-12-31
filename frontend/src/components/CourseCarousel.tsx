import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BookOpen, ClipboardCheck, ChevronLeft, ChevronRight, Sparkles, ShoppingBag, Phone } from 'lucide-react';
import { fileUrl } from '../lib/api';
import { gradeLabel } from '../lib/publicSite';
import { vnd, coursePrice } from '../lib/payments';
import { IS_NATIVE } from '../lib/native';
import { useAuth } from '../contexts/AuthContext';
import CourseBuyModal from './CourseBuyModal';

export type PublicCourse = {
  id: number; title: string; description?: string | null; thumbnail?: string | null; price?: string | null;
  course_type?: 'offline' | 'online';
  open_registration?: number; match?: number; fit_grades?: string[];
  sale?: boolean; sale_price_effective?: number | null;
};

// Khóa học dạng băng chuyền: kéo/vuốt ngang hoặc bấm mũi tên trái/phải, mỗi lần trượt 1 thẻ.
// Khóa phù hợp với đề khách hay xem (match > 0) có nhãn "Phù hợp với bạn".
export default function CourseCarousel({ courses, onRegister, personalized }: { courses: PublicCourse[]; onRegister: (c: PublicCourse) => void; personalized?: boolean }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const track = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const [buying, setBuying] = useState<PublicCourse | null>(null);
  const isBlockedRole = !!user && user.role !== 'guest' && user.role !== 'student';

  const update = () => {
    const el = track.current; if (!el) return;
    setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8 });
  };
  useEffect(() => { update(); const el = track.current; el?.addEventListener('scroll', update, { passive: true }); window.addEventListener('resize', update);
    return () => { el?.removeEventListener('scroll', update); window.removeEventListener('resize', update); }; }, [courses]);

  const slide = (dir: 1 | -1) => {
    const el = track.current; if (!el) return;
    const card = el.querySelector<HTMLElement>('.course-slide');
    el.scrollBy({ left: dir * ((card?.offsetWidth || 300) + 18), behavior: 'smooth' });
  };

  return (
    <div className="course-carousel">
      {!edge.start && <button type="button" className="course-nav prev" aria-label="Khóa trước" onClick={() => slide(-1)}><ChevronLeft size={22} /></button>}
      {!edge.end && <button type="button" className="course-nav next" aria-label="Khóa tiếp" onClick={() => slide(1)}><ChevronRight size={22} /></button>}
      <div ref={track} className="course-track">
        {courses.map((c) => {
          // Nút theo dữ liệu, không theo loại khóa: đang bán → Mua (nút chính); nhận đăng ký → Đăng ký; không có gì → Liên hệ
          const canRegister = !!c.open_registration;
          const canBuy = !IS_NATIVE && !!c.sale;
          const askToBuy = !IS_NATIVE && !c.sale && !canRegister;
          return (
          <div key={c.id} className="course-slide">
            <Link to={`/courses/${c.id}`} style={{ display: 'block', position: 'relative' }}>
              {c.thumbnail ? (
                <img src={fileUrl(`/uploads/courses/${c.thumbnail}`)} alt={c.title} style={{ width: '100%', aspectRatio: '16 / 10', objectFit: 'cover', display: 'block' }} />
              ) : (
                <div style={{ aspectRatio: '16 / 10', background: 'linear-gradient(135deg, #1F5C68, #2F6F82)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <BookOpen size={36} color="rgba(255,255,255,0.7)" />
                </div>
              )}
              {personalized && !!c.match && c.match >= 6 && <span className="course-fit"><Sparkles size={12} /> Phù hợp với bạn</span>}
            </Link>
            <div style={{ padding: '1rem', display: 'flex', flexDirection: 'column', flex: 1 }}>
              {!!c.fit_grades?.length && (
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
                  {c.fit_grades.map((g) => <span key={g} className="badge badge-green" style={{ fontSize: '0.7rem' }}>Dành cho {gradeLabel(g).toLowerCase()}</span>)}
                </div>
              )}
              <h3 style={{ margin: '0 0 6px', fontSize: '1.05rem', fontWeight: 700, color: '#1D1D1F' }}>{c.title}</h3>
              {c.description && <p className="clamp-3" style={{ margin: '0 0 10px', fontSize: '0.85rem', color: '#6E6E73', lineHeight: 1.5 }}>{c.description}</p>}
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginTop: 'auto', paddingTop: 4 }}>
                <span style={{ fontSize: '0.8rem', color: '#86868B' }}>Học phí</span>
                <span style={{ fontWeight: 800, fontSize: '1.08rem', color: c.price ? '#B8673E' : '#86868B' }}>{coursePrice(c.price) || 'Liên hệ'}</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                {canBuy && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={isBlockedRole}
                    title={isBlockedRole ? 'Dùng tài khoản học sinh hoặc khách để mua' : undefined}
                    style={{
                      width: '100%', justifyContent: 'center', minHeight: 40,
                      ...(isBlockedRole ? { opacity: 0.55, cursor: 'not-allowed' } : {}),
                    }}
                    onClick={() => {
                      if (isBlockedRole) return;
                      if (!user) { navigate(`/login?next=/courses/${c.id}`); return; }
                      setBuying(c);
                    }}
                  >
                    <ShoppingBag size={14} /> Mua khóa học{c.sale_price_effective ? ` · ${vnd(c.sale_price_effective)}` : ''}
                  </button>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: canRegister || askToBuy ? '1fr 1fr' : '1fr', gap: 8 }}>
                  <Link to={`/courses/${c.id}`} className="btn btn-outline btn-sm" style={{ justifyContent: 'center' }}>Chi tiết</Link>
                  {canRegister && (
                    <button
                      type="button"
                      className={canBuy ? 'btn btn-ghost btn-sm' : 'btn btn-primary btn-sm'}
                      style={{ justifyContent: 'center', ...(canBuy ? { border: '1px solid #DCDCE1' } : {}) }}
                      onClick={() => onRegister(c)}
                    >
                      <ClipboardCheck size={14} /> Đăng ký
                    </button>
                  )}
                  {askToBuy && (
                    <a href="#contact" className="btn btn-ghost btn-sm" style={{ justifyContent: 'center', border: '1px solid #DCDCE1' }}>
                      <Phone size={14} /> Liên hệ
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
          );
        })}
      </div>
      <CourseBuyModal course={buying} onClose={() => setBuying(null)} />
    </div>
  );
}
