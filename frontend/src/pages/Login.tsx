import { useEffect, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import type { Portal } from '../contexts/AuthContext';
import { Eye, EyeOff, ArrowRight } from 'lucide-react';
import { toast } from '../components/Toast';
import api, { fileUrl } from '../lib/api';
import { useBrandName } from '../lib/brand';
import GoogleSignInButton from '../components/GoogleSignInButton';
import { safeNext, homeAfterLogin } from '../lib/navigation';

// Bản demo: server trả danh sách tài khoản thử (database thật trả null → không hiện gì)
type DemoAccounts = {
  password: string;
  teacher: { username: string; password: string; label: string }[];
  guest?: string[];
  classes: { title: string; students: string[] }[];
};

type LoginAd = {
  id: number;
  image_path: string;
  title?: string;
  link?: string;
};

type ChooseRole = {
  choices: ('student' | 'parent')[];
  message: string;
};

// Đăng nhập 2 cột trên desktop (trái: ảnh trung tâm mờ dần, phải: một form chung tự nhận vai trò).
export default function Login() {
  const brand = useBrandName();
  const [params] = useSearchParams();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [usernameError, setUsernameError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [choose, setChoose] = useState<ChooseRole | null>(null);
  const [demo, setDemo] = useState<DemoAccounts | null>(null);
  const [demoRole, setDemoRole] = useState<'student' | 'parent'>('student');

  // Slideshow ảnh trung tâm cột trái
  const [ads, setAds] = useState<LoginAd[]>([]);
  const [failedIds, setFailedIds] = useState<number[]>([]);
  const [slideIdx, setSlideIdx] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );

  const { login, loginWithGoogle } = useAuth();
  const navigate = useNavigate();
  const next = safeNext(params.get('next'));
  const goAfterLogin = (role: string) => navigate(next || homeAfterLogin(role));

  useEffect(() => {
    api.get('/public/demo-accounts').then((r) => setDemo(r.data)).catch(() => { /* không có thì thôi */ });
    // Điện thoại / máy tính bảng không hiện cột ảnh → không tải ảnh (khớp media query .login-hero trong index.css)
    if (!window.matchMedia?.('(min-width: 960px) and (hover: hover) and (pointer: fine)').matches) return;
    api.get('/public/ads', { params: { placement: 'login' } })
      .then((r) => { if (Array.isArray(r.data)) setAds(r.data); })
      .catch(() => { /* dùng nền mặc định */ });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const visibleAds = ads.filter((a) => !failedIds.includes(a.id));

  useEffect(() => {
    if (slideIdx >= visibleAds.length && visibleAds.length > 0) setSlideIdx(0);
  }, [visibleAds.length, slideIdx]);

  useEffect(() => {
    if (visibleAds.length <= 1 || heroPaused || reducedMotion) return;
    const timer = setInterval(() => setSlideIdx((i) => (i + 1) % visibleAds.length), 5000);
    return () => clearInterval(timer);
  }, [visibleAds.length, heroPaused, reducedMotion]);

  const onGoogle = async (credential: string) => {
    setLoading(true);
    try {
      const user = await loginWithGoogle(credential);
      goAfterLogin(user.role);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Đăng nhập Google không thành công');
    } finally {
      setLoading(false);
    }
  };

  const doLogin = async (u: string, p: string, portal?: Portal) => {
    setUsernameError('');
    setPasswordError('');
    if (!u || !p) { toast.error('Vui lòng nhập đầy đủ thông tin'); return; }
    setLoading(true);
    try {
      const user = await login(u.trim(), p, portal);
      setChoose(null);
      goAfterLogin(user.role);
    } catch (err: any) {
      const status = err.response?.status;
      const data = err.response?.data;
      const field = data?.field;
      const message = data?.message || 'Đăng nhập thất bại';
      // Trùng mật khẩu giữa học sinh và phụ huynh → cho người dùng chọn vai trò
      if (status === 409 && field === 'choose') {
        setChoose({
          choices: Array.isArray(data?.choices) ? data.choices : ['student', 'parent'],
          message,
        });
      } else if (field === 'username') {
        setChoose(null);
        setUsernameError(message);
      } else if (field === 'password' || field === 'portal') {
        setChoose(null);
        setPasswordError(message);
      } else {
        setChoose(null);
        toast.error(message);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    doLogin(username, password);
  };

  // Bấm 1 tài khoản demo: điền sẵn vào ô và đăng nhập luôn
  const tryAccount = (u: string, p: string, portal?: Portal) => {
    setUsername(u);
    setPassword(p);
    setChoose(null);
    doLogin(u, p, portal);
  };

  const field = (err: string): CSSProperties => ({
    minHeight: 54,
    fontSize: '1.02rem',
    padding: '0.85rem 1rem',
    borderRadius: 14,
    borderColor: err ? '#B04A2A' : undefined,
  });

  const currentAd = visibleAds[slideIdx];

  return (
    <div className="login-split">
      {/* Cột trái: slideshow ảnh trung tâm (desktop ≥ 960px) */}
      <aside
        className="login-hero"
        aria-label={`Hình ảnh ${brand}`}
        onMouseEnter={() => setHeroPaused(true)}
        onMouseLeave={() => setHeroPaused(false)}
      >
        {visibleAds.length > 0 ? (
          visibleAds.map((ad, i) => (
            <div key={ad.id} className={`login-hero-slide ${i === slideIdx ? 'active' : ''}`}>
              <img
                src={fileUrl(`/uploads/ads/${ad.image_path}`)}
                alt={ad.title || brand}
                loading={i === 0 ? 'eager' : 'lazy'}
                onError={() => setFailedIds((prev) => (prev.includes(ad.id) ? prev : [...prev, ad.id]))}
              />
            </div>
          ))
        ) : (
          <div className="login-hero-fallback">
            <img src="/logo-192.png" alt={brand} />
          </div>
        )}

        <div className="login-hero-overlay">
          {currentAd?.title && <p className="login-hero-caption">{currentAd.title}</p>}
          <h2 className="login-hero-brand">{brand}</h2>
          <p className="login-hero-tagline">
            Học Toán cùng {brand} — mọi bài giảng, bài tập và điểm số ở một nơi.
          </p>
          {visibleAds.length > 1 && (
            <div className="login-hero-dots" role="tablist" aria-label="Chọn ảnh">
              {visibleAds.map((a, i) => (
                <button
                  key={a.id}
                  type="button"
                  aria-label={`Ảnh ${i + 1}`}
                  aria-selected={i === slideIdx}
                  className={`login-hero-dot ${i === slideIdx ? 'active' : ''}`}
                  onClick={() => setSlideIdx(i)}
                />
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Cột phải: header + form đăng nhập + chân trang */}
      <div className="login-panel">
        <header className="login-header">
          <div className="login-header-inner">
            <Link to="/" className="login-brand">
              <img src="/logo-192.png" alt="" /> {brand}
            </Link>
            <Link to="/" className="login-home-link">Trang chủ</Link>
          </div>
        </header>

        <main className="login-main fade-in">
          <div className="login-card">
            <h1 className="login-title">Đăng nhập</h1>
            <p className="login-sub">Chào mừng bạn đến với {brand}</p>

            <GoogleSignInButton onCredential={onGoogle} />
            <div className="auth-divider">hoặc đăng nhập bằng tài khoản</div>

            <form onSubmit={handleSubmit} data-tour="login-form">
              <div className="form-group">
                <input
                  className="input"
                  style={field(usernameError)}
                  placeholder="Tên đăng nhập hoặc email"
                  aria-label="Tên đăng nhập hoặc email"
                  value={username}
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoFocus
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (usernameError) setUsernameError('');
                    if (choose) setChoose(null);
                  }}
                />
                {usernameError && <p style={{ color: '#B04A2A', fontSize: '0.84rem', margin: '6px 4px 0' }}>{usernameError}</p>}
              </div>

              <div className="form-group">
                <div style={{ position: 'relative' }}>
                  <input
                    className="input"
                    type={showPw ? 'text' : 'password'}
                    style={{ ...field(passwordError), paddingRight: 52 }}
                    placeholder="Mật khẩu"
                    aria-label="Mật khẩu"
                    value={password}
                    autoComplete="current-password"
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (passwordError) setPasswordError('');
                      if (choose) setChoose(null);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw(!showPw)}
                    title={showPw ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    className="icon-btn"
                    style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)' }}
                  >
                    {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {passwordError && <p style={{ color: '#B04A2A', fontSize: '0.84rem', margin: '6px 4px 0' }}>{passwordError}</p>}
              </div>

              {choose ? (
                <div className="login-choose" role="region" aria-live="polite">
                  <p className="login-choose-msg">{choose.message}</p>
                  <div className="login-choose-actions">
                    {choose.choices.includes('student') && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={loading}
                        onClick={() => doLogin(username, password, 'student')}
                      >
                        Tôi là học sinh
                      </button>
                    )}
                    {choose.choices.includes('parent') && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={loading}
                        onClick={() => doLogin(username, password, 'parent')}
                      >
                        Tôi là phụ huynh
                      </button>
                    )}
                  </div>
                  <div className="login-choose-back">
                    <button type="button" onClick={() => setChoose(null)}>Quay lại</button>
                  </div>
                </div>
              ) : (
                <button type="submit" className="btn btn-primary btn-lg" disabled={loading} style={{ width: '100%', marginTop: 8, minHeight: 52 }}>
                  {loading ? 'Đang đăng nhập…' : <>Đăng nhập <ArrowRight size={18} /></>}
                </button>
              )}
            </form>

            <div className="login-hints">
              <p>Phụ huynh: dùng tên đăng nhập của con và mật khẩu phụ huynh.</p>
              <p data-tour="login-register">
                Chưa có tài khoản?{' '}
                <Link to={`/dang-ky${next ? `?next=${encodeURIComponent(next)}` : ''}`} className="link" style={{ fontWeight: 600 }}>
                  Đăng ký miễn phí
                </Link>
              </p>
            </div>

            {demo && (
              <section className="demo-box" aria-label="Tài khoản dùng thử">
                <div className="demo-box-head">
                  <span className="demo-box-title">Tài khoản dùng thử</span>
                  <span className="demo-box-pass">Mật khẩu <code>{demo.password}</code></span>
                </div>
                <p className="demo-box-note">Bấm một tài khoản để đăng nhập ngay.</p>

                {demo.teacher.length > 0 && (
                  <div>
                    <div className="demo-box-group">Giáo viên</div>
                    <div className="demo-box-list">
                      {demo.teacher.map((a) => (
                        <button
                          key={a.username}
                          type="button"
                          className="demo-acc"
                          disabled={loading}
                          onClick={() => tryAccount(a.username, a.password)}
                        >
                          {a.username}<span>{a.label} · mật khẩu {a.password}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {!!demo.guest?.length && (
                  <div>
                    <div className="demo-box-group">Khách (tự đăng ký)</div>
                    <div className="demo-box-list">
                      {demo.guest.map((u) => (
                        <button key={u} type="button" className="demo-acc" disabled={loading} onClick={() => tryAccount(u, demo.password)}>
                          {u}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {demo.classes.length > 0 && (
                  <>
                    <div className="demo-role-row">
                      <span className="demo-role-label">Vào với vai trò:</span>
                      <div className="demo-role-switch" role="group" aria-label="Vai trò dùng thử">
                        <button
                          type="button"
                          className={demoRole === 'student' ? 'active' : ''}
                          onClick={() => setDemoRole('student')}
                        >
                          Học sinh
                        </button>
                        <button
                          type="button"
                          className={demoRole === 'parent' ? 'active' : ''}
                          onClick={() => setDemoRole('parent')}
                        >
                          Phụ huynh
                        </button>
                      </div>
                    </div>
                    {demo.classes.map((c) => (
                      <div key={c.title}>
                        <div className="demo-box-group">{c.title}</div>
                        <div className="demo-box-list">
                          {c.students.map((u) => (
                            <button
                              key={u}
                              type="button"
                              className="demo-acc"
                              disabled={loading}
                              onClick={() => tryAccount(u, demo.password, demoRole)}
                            >
                              {u}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </section>
            )}
          </div>
        </main>

        <footer className="login-footer">
          © {new Date().getFullYear()} {brand}
        </footer>
      </div>
    </div>
  );
}
