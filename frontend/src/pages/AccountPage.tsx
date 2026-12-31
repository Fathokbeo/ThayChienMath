import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  BookOpen, Check, Crown, Eye, EyeOff, FileText, FileType2, KeyRound,
  LayoutDashboard, Loader2, LogOut, Mail, Receipt, Save, School, Trash2, User as UserIcon,
} from 'lucide-react';
import api from '../lib/api';
import PublicLayout from '../components/PublicLayout';
import Modal from '../components/Modal';
import PaymentModal from '../components/PaymentModal';
import { VipPlansModal } from '../components/ExamDownloads';
import { GoogleLinkPanel } from '../components/GoogleLink';
import { toast } from '../components/Toast';
import { useAuth } from '../contexts/AuthContext';
import { PAGE_MAX } from '../lib/layout';
import { ENTER_LABEL, ROLE_LABEL, roleColors } from '../lib/navigation';
import useIsMobile from '../lib/useIsMobile';
import { IS_NATIVE } from '../lib/native';
import { fmtDate, vnd, type OrderRequest, type VipPlan, type VipStatus } from '../lib/payments';

type AccountData = {
  user: {
    id: number;
    username: string;
    full_name: string;
    email?: string | null;
    role: 'admin' | 'teacher' | 'student' | 'parent' | 'guest';
    avatar_url?: string | null;
    created_at?: string;
    parent_phone?: string | null;
  };
  google: { linked: boolean; email: string | null };
  password: { has_plain: boolean; plain: string | null };
  vip: VipStatus;
  files: { exam_id: number; title: string; kind: 'pdf' | 'docx'; source: string; created_at: string; docx_is_ppt?: number }[];
  courses: { course_id: number; course_title: string; class_id: number; class_title: string | null; enrolled_at?: string }[];
  orders: {
    code: string;
    kind: 'vip' | 'file' | 'course';
    title: string;
    amount: number;
    status: 'pending' | 'paid' | 'cancelled';
    created_at: string;
    paid_at?: string | null;
  }[];
};

const ORDER_STATUS: Record<'pending' | 'paid' | 'cancelled', { label: string; cls: string }> = {
  paid: { label: 'Đã thanh toán', cls: 'badge-green' },
  pending: { label: 'Chờ thanh toán', cls: 'badge-orange' },
  cancelled: { label: 'Đã hủy', cls: 'badge-gray' },
};

const fmtDateTime = (s?: string | null) => {
  if (!s) return '—';
  const d = new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
};

const errMsg = (err: unknown, fallback: string) =>
  (err as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

export default function AccountPage() {
  const { user, updateUser, logout } = useAuth();
  const isMobile = useIsMobile();
  const navigate = useNavigate();

  const [data, setData] = useState<AccountData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');

  // Profile edit
  const [fullName, setFullName] = useState('');
  const [savingName, setSavingName] = useState(false);

  // Password
  const [showPlain, setShowPlain] = useState(false);
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwErr, setPwErr] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  // VIP upgrade
  const [payCfg, setPayCfg] = useState<{ enabled: boolean; vip_plans: VipPlan[] } | null>(null);
  const [choosingVip, setChoosingVip] = useState(false);
  const [payReq, setPayReq] = useState<OrderRequest | null>(null);

  const loadAccount = useCallback(async () => {
    try {
      const r = await api.get('/auth/account');
      const d: AccountData = r.data;
      setData(d);
      setFullName(d.user.full_name || '');
      setLoadErr('');
    } catch (e: unknown) {
      setLoadErr(errMsg(e, 'Không tải được thông tin tài khoản'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    api.get('/auth/account')
      .then((r) => {
        if (cancelled) return;
        const d: AccountData = r.data;
        setData(d);
        setFullName(d.user.full_name || '');
        setLoadErr('');
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadErr(errMsg(e, 'Không tải được thông tin tài khoản'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    api.get('/payments/config').then((r) => { if (!cancelled) setPayCfg(r.data); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const canBuyVip = !IS_NATIVE && !!payCfg?.enabled && payCfg.vip_plans.length > 0;

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = fullName.trim();
    if (!trimmed || trimmed.length > 80) {
      toast.error('Họ tên từ 1 đến 80 ký tự');
      return;
    }
    setSavingName(true);
    try {
      const { data: res } = await api.put('/auth/account/profile', { full_name: trimmed });
      if (res.user && user) updateUser({ ...user, ...res.user });
      setData((prev) => (prev ? { ...prev, user: { ...prev.user, full_name: trimmed } } : prev));
      toast.success(res.message || 'Đã cập nhật họ tên');
    } catch (err: unknown) {
      toast.error(errMsg(err, 'Không cập nhật được họ tên'));
    } finally {
      setSavingName(false);
    }
  };

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwErr('');
    if (newPw.length < 6 || newPw.length > 100) {
      setPwErr('Mật khẩu mới cần từ 6 đến 100 ký tự');
      return;
    }
    if (newPw !== confirmPw) {
      setPwErr('Nhập lại mật khẩu chưa khớp');
      return;
    }
    setSavingPw(true);
    try {
      const { data: res } = await api.put('/auth/account/password', { new_password: newPw });
      toast.success(res.message || 'Đã cập nhật mật khẩu');
      setNewPw('');
      setConfirmPw('');
      loadAccount();
    } catch (err: unknown) {
      setPwErr(errMsg(err, 'Không đổi được mật khẩu'));
    } finally {
      setSavingPw(false);
    }
  };

  if (!user) return null;

  const u = data?.user || user;
  const [avBg, avFg] = roleColors(u.role);
  const roleLabel = ROLE_LABEL[u.role] || u.role;
  const isStaff = u.role === 'teacher' || u.role === 'admin'; // không mua file, không học khóa nào → ẩn VIP, file, khóa học, thanh toán
  const inviteVip = u.role === 'guest' && canBuyVip && !!data && !data.vip.vip; // ô mời nâng cấp ở đầu trang của khách
  const nameChanged = fullName.trim() !== (data?.user.full_name || user.full_name || '');

  return (
    <PublicLayout>
      <section style={{ maxWidth: PAGE_MAX, margin: '0 auto', padding: isMobile ? '1.25rem 14px 2.5rem' : '2.25rem 22px 3.5rem' }}>
        {/* Header card */}
        <div className="acc-hero">
          {u.avatar_url ? (
            <img src={u.avatar_url} alt="" referrerPolicy="no-referrer" className="acc-avatar" />
          ) : (
            <span className="acc-avatar acc-avatar-fallback" style={{ background: avBg, color: avFg }}>
              {u.full_name?.[0] || 'U'}
            </span>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="badge badge-blue">{roleLabel}</span>
              {!isStaff && data?.vip?.vip && <span className="vip-badge"><Crown size={11} /> VIP</span>}
            </div>
            <h1 style={{ margin: '4px 0 4px', fontSize: isMobile ? '1.35rem' : '1.7rem', fontWeight: 800, letterSpacing: '-0.02em', wordBreak: 'break-word' }}>
              {u.full_name}
            </h1>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#6E6E73', fontSize: '0.88rem', wordBreak: 'break-all' }}>
              <Mail size={14} style={{ flexShrink: 0 }} /> {u.email || u.username}
            </div>
          </div>
          <div className="acc-hero-actions">
            {u.role !== 'guest' && (
              <Link to={`/${u.role}`} data-tour="acc-enter" className="btn btn-primary" style={{ minHeight: 42 }}>
                <LayoutDashboard size={16} /> {ENTER_LABEL[u.role] || 'Vào hệ thống'}
              </Link>
            )}
            <button type="button" data-tour="acc-logout" className="btn btn-ghost" style={{ color: '#B04A2A', minHeight: 42 }} onClick={() => { logout(); navigate('/'); }}>
              <LogOut size={16} /> Đăng xuất
            </button>
          </div>
        </div>

        {inviteVip && (
          <div className="acc-invite" data-tour="acc-upgrade">
            <span className="myvip-icon"><Crown size={24} /></span>
            <div className="acc-invite-text">
              <h2>Nâng cấp tài khoản VIP</h2>
              <p>Tải các đề dành cho VIP, thêm lượt tải file Word và lượt AI chấm bài. Chỉ từ {vnd(Math.min(...payCfg!.vip_plans.map((p) => p.price)))}.</p>
            </div>
            <button type="button" className="btn vip-btn" onClick={() => setChoosingVip(true)}><Crown size={16} /> Xem các gói VIP</button>
          </div>
        )}

        {loading ? (
          <div className="acc-card" style={{ marginTop: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, color: '#6E6E73', minHeight: 160 }}>
            <Loader2 size={20} className="spin" /> Đang tải thông tin tài khoản…
          </div>
        ) : loadErr ? (
          <div className="acc-card" style={{ marginTop: 16, color: '#B04A2A' }}>{loadErr}</div>
        ) : data && (
          <div className="acc-grid">
            {/* 1. Thông tin tài khoản */}
            <div className="acc-card">
              <h2 className="acc-card-title"><UserIcon size={18} /> Thông tin tài khoản</h2>
              <form data-tour="acc-name" onSubmit={saveProfile} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <label className="form-field">
                  <span>Họ và tên</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input className="input" maxLength={80} value={fullName} onChange={(e) => setFullName(e.target.value)} />
                    <button type="submit" className="btn btn-primary" disabled={savingName || !nameChanged} style={{ flexShrink: 0, minHeight: 42 }}>
                      <Save size={15} /> {savingName ? 'Lưu…' : 'Lưu'}
                    </button>
                  </div>
                </label>
              </form>
              <div className="acc-kv-list" data-tour="acc-info">
                <div className="acc-kv"><span>Email</span><b>{data.user.email || '—'}</b></div>
                <div className="acc-kv"><span>Tên đăng nhập</span><b style={{ fontFamily: 'monospace' }}>{data.user.username}</b></div>
                <div className="acc-kv"><span>Vai trò</span><b>{roleLabel}</b></div>
                {data.user.parent_phone && <div className="acc-kv"><span>SĐT phụ huynh</span><b>{data.user.parent_phone}</b></div>}
              </div>
            </div>

            {/* 2. Mật khẩu */}
            <div className="acc-card">
              <h2 className="acc-card-title"><KeyRound size={18} /> Mật khẩu</h2>
              <div className="acc-pw-current" data-tour="acc-pw-now">
                <span style={{ fontSize: '0.82rem', color: '#6E6E73' }}>Mật khẩu hiện tại</span>
                {data.password.has_plain && data.password.plain ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                    <code className="acc-pw-box">{showPlain ? data.password.plain : '••••••••'}</code>
                    <button type="button" className="btn btn-ghost btn-sm" style={{ minHeight: 40 }}
                      onClick={() => setShowPlain((v) => !v)} aria-label={showPlain ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}>
                      {showPlain ? <EyeOff size={16} /> : <Eye size={16} />} {showPlain ? 'Ẩn' : 'Xem'}
                    </button>
                  </div>
                ) : (
                  <div style={{ fontSize: '0.86rem', color: '#86868B', marginTop: 4 }}>
                    {data.user.role === 'admin'
                      ? 'Tài khoản quản trị không lưu mật khẩu dạng chữ.'
                      : 'Chưa lưu — đặt mật khẩu mới để xem lại được.'}
                  </div>
                )}
              </div>

              <form data-tour="acc-pw-new" onSubmit={savePassword} style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14 }}>
                <label className="form-field">
                  <span>Mật khẩu mới (tối thiểu 6 ký tự)</span>
                  <input className="input" type="password" autoComplete="new-password" minLength={6} maxLength={100}
                    value={newPw} onChange={(e) => { setNewPw(e.target.value); if (pwErr) setPwErr(''); }} placeholder="Nhập mật khẩu mới" />
                </label>
                <label className="form-field">
                  <span>Nhập lại mật khẩu mới</span>
                  <input className="input" type="password" autoComplete="new-password" minLength={6} maxLength={100}
                    value={confirmPw} onChange={(e) => { setConfirmPw(e.target.value); if (pwErr) setPwErr(''); }} placeholder="Nhập lại mật khẩu mới" />
                </label>
                {pwErr && <div style={{ color: '#B04A2A', fontSize: '0.84rem' }}>{pwErr}</div>}
                <button type="submit" className="btn btn-primary" disabled={savingPw || !newPw || !confirmPw} style={{ alignSelf: 'flex-start', minHeight: 42 }}>
                  <Check size={16} /> {savingPw ? 'Đang lưu…' : 'Đặt mật khẩu mới'}
                </button>
              </form>
            </div>

            {/* 3. Liên kết Google */}
            <div className="acc-card" data-tour="acc-google">
              <h2 className="acc-card-title">Liên kết Google</h2>
              <GoogleLinkPanel />
            </div>

            {!isStaff && <>
            {/* 4. Gói VIP */}
            <div data-tour="acc-vip" className={`acc-card ${data.vip.vip ? 'acc-vip-on' : ''}`}>
              <h2 className="acc-card-title"><Crown size={18} color="#B8673E" /> Gói VIP</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <span className="myvip-icon"><Crown size={22} /></span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: '1.02rem' }}>
                    {data.vip.vip ? 'Đang là thành viên VIP' : 'Tài khoản thường'}
                  </div>
                  <div style={{ fontSize: '0.86rem', color: '#6E6E73', marginTop: 2 }}>
                    {data.vip.vip
                      ? `Hạn dùng đến ${fmtDate(data.vip.vip_until)} · còn ${data.vip.word_quota} lượt tải Word${data.vip.grade_left != null ? `, ${data.vip.grade_left} lượt chấm bài` : ''}`
                      : IS_NATIVE
                        ? 'Các quyền đã mở khóa sẽ hiển thị tại đây.'
                        : 'Nâng cấp VIP để tải đề dành cho VIP và nhận giá ưu đãi khi mua file / khóa học.'}
                  </div>
                </div>
              </div>
              {canBuyVip && !inviteVip && (
                <button type="button" className="btn vip-btn" style={{ marginTop: 14, minHeight: 42 }} onClick={() => setChoosingVip(true)}>
                  <Crown size={16} /> {data.vip.vip ? 'Gia hạn / thêm lượt' : 'Nâng cấp VIP'}
                </button>
              )}
            </div>

            {/* 5. File đã mua */}
            <div className="acc-card" data-tour="acc-files">
              <h2 className="acc-card-title"><FileText size={18} /> File đã mua ({data.files.length})</h2>
              {data.files.length === 0 ? (
                <div className="acc-empty">
                  Chưa có file nào. <Link to="/de-thi" className="link">Xem kho đề</Link>
                </div>
              ) : (
                <div className="acc-list">
                  {data.files.map((f) => (
                    <Link key={`${f.exam_id}-${f.kind}-${f.created_at}`} to={`/de-thi/${f.exam_id}`} className="myvip-row">
                      {f.kind === 'pdf' ? <FileText size={16} color="#1F5C68" /> : <FileType2 size={16} color="#6E5A94" />}
                      <span>
                        <b>{f.title}</b>
                        <small style={{ display: 'block' }}>
                          {f.kind === 'pdf' ? 'PDF' : f.docx_is_ppt ? 'PowerPoint' : 'Word'} · {f.source === 'buy' ? (IS_NATIVE ? 'đã mở khóa' : 'đã mua') : 'lượt VIP'} · {fmtDate(f.created_at)}
                        </small>
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* 6. Khóa học đang học */}
            <div className="acc-card" data-tour="acc-courses">
              <h2 className="acc-card-title"><BookOpen size={18} /> Khóa học đang học ({data.courses.length})</h2>
              {data.courses.length === 0 ? (
                <div className="acc-empty">
                  Chưa tham gia khóa học nào. <Link to="/#khoa-hoc" className="link">Xem các khóa học</Link>
                </div>
              ) : (
                <div className="acc-list">
                  {data.courses.map((c) => (
                    <Link
                      key={`${c.course_id}-${c.class_id}`}
                      to={u.role === 'student' ? `/student/classes/${c.class_id}` : `/courses/${c.course_id}`}
                      className="myvip-row"
                    >
                      <School size={16} color="#3A7D5C" />
                      <span>
                        <b>{c.course_title}</b>
                        <small style={{ display: 'block' }}>
                          {[c.class_title && `Lớp: ${c.class_title}`, c.enrolled_at && `Vào học ${fmtDate(c.enrolled_at)}`].filter(Boolean).join(' · ')}
                        </small>
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* 7. Lịch sử thanh toán */}
            <div className="acc-card acc-full" data-tour="acc-orders">
              <h2 className="acc-card-title"><Receipt size={18} /> Lịch sử thanh toán ({data.orders.length})</h2>
              {data.orders.length === 0 ? (
                <div className="acc-empty">Chưa có giao dịch thanh toán nào.</div>
              ) : isMobile ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {data.orders.map((o) => {
                    const st = ORDER_STATUS[o.status] || ORDER_STATUS.pending;
                    return (
                      <div key={o.code} className="acc-order-card">
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <b className="pay-code">{o.code}</b>
                          <span className={`badge ${st.cls}`}>{st.label}</span>
                        </div>
                        <div style={{ fontWeight: 600, fontSize: '0.92rem', marginTop: 4 }}>{o.title}</div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6, fontSize: '0.84rem', color: '#6E6E73' }}>
                          <span>{fmtDateTime(o.paid_at || o.created_at)}</span>
                          <b style={{ color: '#1D1D1F', fontSize: '0.95rem' }}>{vnd(o.amount)}</b>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Mã đơn</th>
                        <th>Nội dung</th>
                        <th>Số tiền</th>
                        <th>Trạng thái</th>
                        <th>Thời gian</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.orders.map((o) => {
                        const st = ORDER_STATUS[o.status] || ORDER_STATUS.pending;
                        return (
                          <tr key={o.code}>
                            <td><b className="pay-code">{o.code}</b></td>
                            <td>{o.title}</td>
                            <td style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{vnd(o.amount)}</td>
                            <td><span className={`badge ${st.cls}`}>{st.label}</span></td>
                            <td style={{ color: '#6E6E73', whiteSpace: 'nowrap' }}>{fmtDateTime(o.paid_at || o.created_at)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            </>}

            {/* 8. Xóa tài khoản (chỉ dành cho khách) */}
            {data.user.role === 'guest' && <DeleteGuestAccountCard />}
          </div>
        )}
      </section>

      {payCfg && (
        <VipPlansModal
          open={choosingVip}
          plans={payCfg.vip_plans}
          vip={data?.vip || null}
          onClose={() => setChoosingVip(false)}
          onPick={(p) => { setChoosingVip(false); setPayReq({ kind: 'vip', plan_id: p.id }); }}
        />
      )}
      <PaymentModal request={payReq} onClose={() => { setPayReq(null); loadAccount(); }} onPaid={loadAccount} />
    </PublicLayout>
  );
}

function DeleteGuestAccountCard() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const ok = ['XÓA', 'XOA'].includes(typed.trim().toUpperCase());

  const close = () => { setOpen(false); setTyped(''); };
  const doDelete = async () => {
    setBusy(true);
    try {
      await api.post('/auth/delete-account', { confirm: true });
      logout();
      navigate('/', { replace: true });
      toast.success('Đã xóa tài khoản và dữ liệu của bạn');
    } catch (err: unknown) {
      toast.error(errMsg(err, 'Xóa tài khoản không thành công, vui lòng thử lại'));
      setBusy(false);
    }
  };

  return (
    <div className="acc-card acc-full" data-tour="acc-delete">
      <h2 className="acc-card-title" style={{ color: '#B04A2A' }}><Trash2 size={18} /> Xóa tài khoản</h2>
      <p style={{ margin: '0 0 12px', color: '#6E6E73', fontSize: '0.9rem', lineHeight: 1.55 }}>
        Xóa vĩnh viễn tài khoản khách này cùng dữ liệu gắn với nó (họ tên, email, liên kết Google, các khóa học bạn đã xem).
        Không thể khôi phục. Đơn đăng ký học đã gửi được xử lý riêng — liên hệ trung tâm nếu muốn xóa.
      </p>
      <button type="button" className="btn btn-ghost" style={{ color: '#B04A2A', minHeight: 42 }} onClick={() => setOpen(true)}>
        <Trash2 size={16} /> Xóa tài khoản
      </button>
      <Modal
        open={open}
        onClose={close}
        title="Xóa tài khoản vĩnh viễn?"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>Thôi</button>
            <button type="button" className="btn btn-primary" style={{ background: '#B04A2A' }} disabled={!ok || busy} onClick={doDelete}>
              {busy ? 'Đang xóa…' : 'Xóa vĩnh viễn'}
            </button>
          </>
        }
      >
        <p style={{ margin: '0 0 10px', fontSize: '0.92rem', lineHeight: 1.5 }}>
          Tài khoản và dữ liệu sẽ bị xóa ngay, không khôi phục được. Gõ <b>XÓA</b> vào ô dưới để xác nhận.
        </p>
        <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="XÓA" aria-label="Gõ XÓA để xác nhận" autoFocus />
      </Modal>
    </div>
  );
}
