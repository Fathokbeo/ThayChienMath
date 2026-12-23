import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { ClipboardCheck, FileText, PenLine, MessageSquareText, Sparkles, ShieldCheck, Crown, LogIn, Zap } from 'lucide-react';
import PublicLayout from '../../components/PublicLayout';
import GoogleSignInButton from '../../components/GoogleSignInButton';
import { GoogleLinkPanel } from '../../components/GoogleLink';
import { toast } from '../../components/Toast';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../lib/api';
import { PAGE_MAX } from '../../lib/layout';
import useIsMobile from '../../lib/useIsMobile';
import TrialAssignments from '../../components/trial/TrialAssignments';
import TrialGradingTab from '../../components/trial/TrialGradingTab';
import TrialFeedbackTab from '../../components/trial/TrialFeedbackTab';
import TrialSupplementTab from '../../components/trial/TrialSupplementTab';
import QuickGradingBody from '../../components/quick/QuickGradingBody';
import QuickGradingDetailBody from '../../components/quick/QuickGradingDetailBody';
import QuickVipModal from '../../components/quick/QuickVipModal';
import { errMsg, type TrialAssignment, type TrialStatus, type TrialStudent } from '../../components/trial/shared';

const TABS = [
  { slug: 'cham-nhanh', label: 'Chấm nhanh', Icon: Zap },
  { slug: 'de-cham', label: 'Đề chấm', Icon: FileText },
  { slug: 'but-do', label: 'Chấm bút đỏ', Icon: PenLine },
  { slug: 'nhan-xet', label: 'Nhận xét', Icon: MessageSquareText },
  { slug: 'bt-ca-nhan-hoa', label: 'BT cá nhân hóa', Icon: Sparkles },
] as const;

type TabSlug = (typeof TABS)[number]['slug'];

const VALID_TABS = new Set<string>(TABS.map((t) => t.slug));

// Trang công khai "Chấm bài AI — Dùng thử" (/cham-thu/:tab và /cham-thu/cham-nhanh/:batchId)
export default function TrialGrading() {
  const { tab, batchId } = useParams<{ tab?: string; batchId?: string }>();
  const location = useLocation();
  const isMobile = useIsMobile();
  const { user, loading: authLoading, loginWithGoogle } = useAuth();

  const [status, setStatus] = useState<TrialStatus | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [vipOpen, setVipOpen] = useState(false);
  const [vipTick, setVipTick] = useState(0);

  const [assignments, setAssignments] = useState<TrialAssignment[] | null>(null);
  const [students, setStudents] = useState<TrialStudent[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const loadStatus = useCallback(() => {
    if (!user) return;
    api.get<TrialStatus>('/trial/status')
      .then((r) => { setStatus(r.data); setStatusError(false); })
      .catch(() => setStatusError(true));
  }, [user]);

  const loadAssignments = useCallback(() => {
    api.get<TrialAssignment[]>('/trial/assignments')
      .then((r) => setAssignments(r.data))
      .catch(() => setAssignments([]));
  }, []);

  // Tải trạng thái khi đăng nhập hoặc khi vừa liên kết Google (user.google đổi)
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    api.get<TrialStatus>('/trial/status')
      .then((r) => { if (!cancelled) { setStatus(r.data); setStatusError(false); } })
      .catch(() => { if (!cancelled) setStatusError(true); });
    return () => { cancelled = true; };
  }, [user, user?.google]);

  const activeStatus = user ? status : null;
  const canUse = !!(activeStatus && (activeStatus.linked || activeStatus.is_admin));

  useEffect(() => {
    if (!canUse) return;
    let cancelled = false;
    api.get<TrialAssignment[]>('/trial/assignments')
      .then((r) => { if (!cancelled) setAssignments(r.data); })
      .catch(() => { if (!cancelled) setAssignments([]); });
    api.get<TrialStudent[]>('/trial/students')
      .then((r) => { if (!cancelled) setStudents(r.data); })
      .catch(() => { if (!cancelled) setStudents([]); });
    return () => { cancelled = true; };
  }, [canUse]);

  const resolvedTab = batchId ? 'cham-nhanh' : tab;
  if (!resolvedTab || !VALID_TABS.has(resolvedTab)) {
    return <Navigate to="/cham-thu/cham-nhanh" replace />;
  }

  const activeTab = resolvedTab as TabSlug;
  const isStaff = user?.role === 'teacher' || user?.role === 'admin';
  // Lượt của VIP là tổng cố định, mua thêm không cộng lượt chấm → đang VIP mà hết lượt thì không mời mua nữa
  const openVip = () => {
    if (activeStatus?.vip) toast.info('Bạn đã dùng hết lượt chấm của gói VIP. Liên hệ trung tâm để có thêm lượt.');
    else setVipOpen(true);
  };
  const handleVipPaid = () => {
    loadStatus();
    setVipTick((t) => t + 1);
  };
  const nextUrl = encodeURIComponent(`${location.pathname}${location.search}`);

  const handleGoogleSignIn = async (credential: string) => {
    setGoogleBusy(true);
    try {
      await loginWithGoogle(credential);
      toast.success('Đăng nhập thành công');
    } catch (e) {
      toast.error(errMsg(e, 'Đăng nhập Google không thành công'));
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <PublicLayout>
      <section style={{ maxWidth: PAGE_MAX, margin: '0 auto', padding: isMobile ? '1.5rem 16px 2.5rem' : '2.5rem 22px 3.5rem' }}>
        {/* Tiêu đề + ô lượt dùng thử */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap', marginBottom: 14 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#1F5C68', fontWeight: 600, fontSize: '0.9rem' }}>
              <ClipboardCheck size={18} /> Trải nghiệm chấm bài
            </div>
            <h1 style={{ margin: '6px 0 4px', fontSize: 'clamp(1.55rem, 3.4vw, 2.2rem)', fontWeight: 700, letterSpacing: '-0.03em' }}>
              Chấm bài AI — Dùng thử
            </h1>
            <p style={{ margin: 0, color: '#6E6E73', fontSize: '0.9rem' }}>
              1 lượt = AI chấm 1 bài (kèm sửa bút đỏ lên bài; BT cá nhân hóa của đề được soạn miễn phí). Dữ liệu dùng thử tách biệt hoàn toàn với hệ thống lớp học.
            </p>
          </div>

          {user && activeStatus && (
            <div className="card" style={{ padding: '10px 14px', minWidth: isMobile ? '100%' : 240, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 700, fontSize: '0.95rem', color: '#1F5C68' }}>
                  {activeStatus.is_admin || activeStatus.quota == null
                    ? 'Không giới hạn lượt'
                    : `Còn ${activeStatus.remaining ?? 0}/${activeStatus.quota} lượt chấm`}
                </span>
                {activeStatus.quota != null && <span style={{ fontSize: '0.84rem', color: '#6E6E73' }}>· mỗi học sinh 1 lượt</span>}
                {activeStatus.is_admin && <span className="badge badge-green">Admin</span>}
                {!activeStatus.is_admin && activeStatus.vip && (
                  <span className="badge badge-orange" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Crown size={11} /> VIP
                  </span>
                )}
              </div>
              {!activeStatus.ai_ready && (
                <div style={{ fontSize: '0.78rem', color: '#B04A2A' }}>AI chấm bài hiện đang tạm tắt</div>
              )}
            </div>
          )}
        </div>

        {/* Tab điều hướng */}
        <nav className="trial-tabs" aria-label="Các mục chấm bài dùng thử">
          {TABS.map(({ slug, label, Icon }) => (
            <Link key={slug} to={`/cham-thu/${slug}`} className={`ph-chip ${activeTab === slug ? 'active' : ''}`}>
              <Icon size={15} /> {label}
            </Link>
          ))}
        </nav>

        {/* Nội dung chính theo trạng thái đăng nhập & liên kết Google */}
        {authLoading ? (
          <div className="card" style={{ color: '#86868B', textAlign: 'center', padding: '2.5rem' }}>Đang tải…</div>
        ) : !user ? (
          <div className="card" style={{ maxWidth: 560, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h2 style={{ margin: 0, fontSize: '1.2rem' }}>Đăng nhập để trải nghiệm chấm bài AI</h2>
            <p style={{ margin: 0, color: '#515154', fontSize: '0.92rem', lineHeight: 1.55 }}>
              Tải lên đề thi, đáp án và bài làm của học sinh để AI tự động chấm điểm theo barem, nhận xét từng câu,
              chấm bút đỏ trực tiếp trên ảnh bài làm và soạn bài tập cá nhân hóa theo lỗi sai.
            </p>
            <div style={{ opacity: googleBusy ? 0.55 : 1, pointerEvents: googleBusy ? 'none' : undefined }}>
              <GoogleSignInButton onCredential={handleGoogleSignIn} text="continue_with" />
            </div>
            <div style={{ textAlign: 'center', fontSize: '0.88rem', color: '#6E6E73' }}>
              Đã có tài khoản trung tâm?{' '}
              <Link to={`/login?next=${nextUrl}`} className="link" style={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <LogIn size={14} /> Đăng nhập bằng tài khoản
              </Link>
            </div>
          </div>
        ) : statusError ? (
          <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <span style={{ color: '#B04A2A', fontSize: '0.92rem' }}>Không tải được trạng thái dùng thử.</span>
            <button type="button" className="btn btn-outline btn-sm" onClick={loadStatus}>Thử lại</button>
          </div>
        ) : !activeStatus ? (
          <div className="card" style={{ color: '#86868B', textAlign: 'center', padding: '2.5rem' }}>Đang kiểm tra trạng thái…</div>
        ) : !canUse ? (
          <div className="card" style={{ maxWidth: 560, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: '1.08rem', color: '#1F5C68' }}>
              <ShieldCheck size={20} /> Liên kết tài khoản Google để dùng thử
            </div>
            <p style={{ margin: 0, color: '#515154', fontSize: '0.9rem', lineHeight: 1.55 }}>
              Để chống lạm dụng lượt AI miễn phí, tài khoản cần được liên kết với Google trước khi sử dụng tính năng Chấm bài dùng thử.
              Liên kết xong trang sẽ tự động mở ngay.
            </p>
            <GoogleLinkPanel />
          </div>
        ) : activeTab === 'cham-nhanh' ? (
          batchId ? (
            <QuickGradingDetailBody
              batchId={Number(batchId)}
              base="/cham-thu/cham-nhanh"
              isTrial={!isStaff}
              onQuotaChange={loadStatus}
              onOpenVip={openVip}
              vipRefreshTick={vipTick}
            />
          ) : (
            <QuickGradingBody
              base="/cham-thu/cham-nhanh"
              isTrial={!isStaff}
              onQuotaChange={loadStatus}
              onOpenVip={openVip}
            />
          )
        ) : activeTab === 'de-cham' ? (
          <TrialAssignments assignments={assignments} reload={loadAssignments} />
        ) : activeTab === 'but-do' ? (
          <TrialGradingTab
            assignments={assignments || []}
            students={students}
            onStudentsChange={setStudents}
            selectedId={selectedId}
            onSelectId={setSelectedId}
            onReloadAssignments={loadAssignments}
            onStatus={setStatus}
            reloadStatus={loadStatus}
          />
        ) : activeTab === 'nhan-xet' ? (
          <TrialFeedbackTab assignments={assignments || []} students={students} selectedId={selectedId} onSelectId={setSelectedId} />
        ) : (
          <TrialSupplementTab
            assignments={assignments || []}
            selectedId={selectedId}
            onSelectId={setSelectedId}
            onStatus={setStatus}
            reloadStatus={loadStatus}
            onReloadAssignments={loadAssignments}
          />
        )}
      </section>
      {user && canUse && (
        <QuickVipModal
          open={vipOpen}
          gradeQuota={activeStatus?.vip_quota}
          onClose={() => setVipOpen(false)}
          onPaid={handleVipPaid}
        />
      )}
    </PublicLayout>
  );
}
