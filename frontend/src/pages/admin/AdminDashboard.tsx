import { useState, useEffect } from 'react';
import AiUsageCard from '../../components/AiUsageCard';
import TrialGradingAdminCard from '../../components/TrialGradingAdminCard';
import api from '../../lib/api';
import { Users, BookOpen, School, ClipboardList, FileCheck, GraduationCap, ChevronRight, ClipboardCheck, FileStack } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import TeachingOverview from '../../components/TeachingOverview';
import { PageHeader, SectionHeader, greeting, todayLabel } from '../../components/ui';

export default function AdminDashboard() {
  const { user } = useAuth();
  const [stats, setStats] = useState<any>(null);
  const [newRegs, setNewRegs] = useState(0); // đơn đăng ký học chưa xử lý

  useEffect(() => {
    api.get('/admin/stats').then((r) => setStats(r.data));
    api.get('/admin/site/registrations/new-count').then((r) => setNewRegs(r.data.count)).catch(() => {});
  }, []);

  const cards = stats ? [
    { label: 'Học sinh', value: stats.totalStudents, icon: Users, color: '#1F5C68', link: '/admin/users?role=student' },
    { label: 'Giáo viên', value: stats.totalTeachers, icon: GraduationCap, color: '#2F6F82', link: '/admin/users?role=teacher' },
    { label: 'Khóa học', value: stats.totalCourses, icon: BookOpen, color: '#3A7D5C', link: '/admin/courses' },
    { label: 'Lớp học', value: stats.totalClasses, icon: School, color: '#B8673E', link: '/admin/courses' },
    { label: 'Bài tập', value: stats.totalHomework, icon: ClipboardList, color: '#6E5A94', link: '' },
    { label: 'Bài nộp', value: stats.totalSubmissions, icon: FileCheck, color: '#2E6B60', link: '' },
  ] : [];

  const shortcuts = [
    { to: '/admin/registrations', icon: ClipboardCheck, title: 'Đăng ký & Thanh toán', sub: 'Đơn đăng ký, ca thi thử đầu vào, đơn mua và gói VIP' },
    { to: '/admin/courses', icon: BookOpen, title: 'Khóa học', sub: 'Khóa học, lớp học và giáo viên phụ trách' },
    { to: '/admin/exams', icon: FileStack, title: 'Trang web', sub: 'Đề thi, tin tức, ảnh quảng cáo, thông tin liên hệ, thanh toán & VIP' },
    { to: '/admin/users', icon: Users, title: 'Tài khoản', sub: 'Tạo, sửa, khóa tài khoản giáo viên và học sinh' },
  ];

  return (
    <div>
      <PageHeader eyebrow={todayLabel()} title={`${greeting()}, ${user?.full_name}`} subtitle="Toàn cảnh trung tâm và những việc cần xử lý." />

      {newRegs > 0 && (
        <Link to="/admin/registrations" data-tour="ad-dash-newreg" className="card" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '0.95rem 1.15rem', marginBottom: '1.5rem', textDecoration: 'none', color: 'inherit', background: '#FBEEE6' }}>
          <span style={{ width: 38, height: 38, borderRadius: 11, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <ClipboardCheck size={19} color="#B8673E" />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, color: '#8A4B2A' }}>Có {newRegs} đơn đăng ký học mới</div>
            <div style={{ fontSize: '0.85rem', color: '#9A6448' }}>Phụ huynh đăng ký từ trang chủ — gọi xác nhận lịch thi thử đầu vào</div>
          </div>
          <ChevronRight size={18} color="#B8673E" />
        </Link>
      )}

      <div className="stat-grid" data-tour="ad-dash-stats" style={{ marginBottom: '2.25rem' }}>
        {cards.map(({ label, value, icon: Icon, color, link }) => {
          const inner = (
            <div className="stat-card" style={{ height: '100%' }}>
              <div className="stat-icon"><Icon style={{ color }} /></div>
              <div>
                <div className="stat-value">{value ?? '—'}</div>
                <div className="stat-label" style={{ color }}>{label}</div>
              </div>
            </div>
          );
          return link ? <Link key={label} to={link} style={{ textDecoration: 'none', color: 'inherit' }}>{inner}</Link> : <div key={label}>{inner}</div>;
        })}
      </div>

      {/* Lối tắt quản trị lên trước danh sách lớp — việc admin làm nhiều nhất */}
      <SectionHeader title="Quản trị" />
      <div className="list" data-tour="ad-dash-shortcuts" style={{ marginBottom: '2.25rem' }}>
        {shortcuts.map(({ to, icon: Icon, title, sub }) => (
          <Link key={to} to={to} className="list-row">
            <span style={{ width: 36, height: 36, borderRadius: 10, background: '#E6F0F2', color: '#1F5C68', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Icon size={18} />
            </span>
            <div className="list-row-main">
              <div className="list-row-title">{title}</div>
              <div className="list-row-sub">{sub}</div>
            </div>
            <ChevronRight size={18} color="#C7C7CC" />
          </Link>
        ))}
      </div>

      <AiUsageCard />
      <TrialGradingAdminCard />

      {/* Danh sách lớp (trang admin không hiện "Hôm nay" / "Sắp đến hạn") */}
      <TeachingOverview showDeadlines={false} />

    </div>
  );
}
