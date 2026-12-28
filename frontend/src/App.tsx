import { Suspense, useEffect, type ReactElement } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import ToastContainer from './components/Toast';
import GoogleLinkModal from './components/GoogleLink';
import Layout from './components/Layout';
import ErrorBoundary from './components/ErrorBoundary';
import Home from './pages/Home';
import { lazyPage } from './lib/lazyPage';
import { NavTracker } from './lib/backNav';
import { safeNext, homeAfterLogin } from './lib/navigation';

// Trang chủ nằm sẵn trong file đầu tiên; các trang khác tải khi mở. Mỗi khu (admin, giáo viên...) tải một lần cả khu.
const GuideDock = lazyPage(() => import('./components/guide/GuideDock'), 'default');
const Login = lazyPage(() => import('./pages/Login'), 'default');
const Register = lazyPage(() => import('./pages/Register'), 'default');
const AccountPage = lazyPage(() => import('./pages/AccountPage'), 'default');
const CourseDetail = lazyPage(() => import('./pages/public/CourseDetail'), 'default');
const ExamList = lazyPage(() => import('./pages/public/ExamList'), 'default');
const ExamDetail = lazyPage(() => import('./pages/public/ExamDetail'), 'default');
const NewsList = lazyPage(() => import('./pages/public/NewsList'), 'default');
const NewsDetail = lazyPage(() => import('./pages/public/NewsDetail'), 'default');
const PrivacyPolicy = lazyPage(() => import('./pages/public/PrivacyPolicy'), 'default');
const TrialGrading = lazyPage(() => import('./pages/public/TrialGrading'), 'default');
const NewsEditor = lazyPage(() => import('./pages/admin/NewsEditor'), 'default');
const ExamManagement = lazyPage(() => import('./pages/admin/ExamManagement'), 'default');

const areas = {
  admin: () => import('./pages/admin'),
  teacher: () => import('./pages/teacher'),
  student: () => import('./pages/student'),
  parent: () => import('./pages/parent'),
};
const AdminDashboard = lazyPage(areas.admin, 'AdminDashboard');
const UserManagement = lazyPage(areas.admin, 'UserManagement');
const AdManagement = lazyPage(areas.admin, 'AdManagement');
const CourseManagement = lazyPage(areas.admin, 'CourseManagement');
const AdminCourseDetail = lazyPage(areas.admin, 'AdminCourseDetail');
const SiteContent = lazyPage(areas.admin, 'SiteContent');
const SiteInfo = lazyPage(areas.admin, 'SiteInfo');
const PaymentsAdmin = lazyPage(areas.admin, 'PaymentsAdmin');
const Registrations = lazyPage(areas.admin, 'Registrations');
const TeacherDashboard = lazyPage(areas.teacher, 'TeacherDashboard');
const TeacherCourses = lazyPage(areas.teacher, 'TeacherCourses');
const TeacherCourseDetail = lazyPage(areas.teacher, 'TeacherCourseDetail');
const ClassDetail = lazyPage(areas.teacher, 'ClassDetail');
const HomeworkDetail = lazyPage(areas.teacher, 'HomeworkDetail');
const StudentManagement = lazyPage(areas.teacher, 'StudentManagement');
const TeacherHomework = lazyPage(areas.teacher, 'TeacherHomework');
const QuickGrading = lazyPage(areas.teacher, 'QuickGrading');
const QuickGradingDetail = lazyPage(areas.teacher, 'QuickGradingDetail');
const StudentDashboard = lazyPage(areas.student, 'StudentDashboard');
const StudentClasses = lazyPage(areas.student, 'StudentClasses');
const StudentCourseDetail = lazyPage(areas.student, 'StudentCourseDetail');
const StudentClassDetail = lazyPage(areas.student, 'StudentClassDetail');
const ParentDashboard = lazyPage(areas.parent, 'ParentDashboard');
const ParentClassDetail = lazyPage(areas.parent, 'ParentClassDetail');
const ParentNotifications = lazyPage(areas.parent, 'ParentNotifications');

const Loading = () => (
  <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6E6E73', flexDirection: 'column', gap: 12 }}>
    <div style={{ width: 36, height: 36, border: '3px solid #EDEDF0', borderTopColor: '#1F5C68', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
    Đang tải...
  </div>
);

function ProtectedRoute({ children, role }: { children: ReactElement; role?: string | string[] }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!user) {
    const next = location.pathname + location.search;
    return <Navigate to={next && next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login'} replace />;
  }
  if (role) {
    const roles = Array.isArray(role) ? role : [role];
    if (!roles.includes(user.role)) return <Navigate to={`/${user.role}`} replace />;
  }
  return children;
}

// Đã đăng nhập mà còn ở trang đăng nhập/đăng ký → về đúng trang ?next= (vd /cham-thu) nếu có, không thì trang theo vai trò
function AfterLogin({ role }: { role: string }) {
  const next = safeNext(new URLSearchParams(useLocation().search).get('next'));
  return <Navigate to={next || homeAfterLogin(role)} replace />;
}

function AppRoutes() {
  const { user } = useAuth();
  const role = user?.role;
  // Đã biết vai trò → tải sẵn khu của người đó, bấm vào là có ngay
  useEffect(() => { if (role && role in areas) areas[role as keyof typeof areas]().catch(() => {}); }, [role]);
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      {/* Các mục giới thiệu nằm ngay trên trang chủ: giữ đường dẫn cũ, chuyển hướng về đúng mục */}
      <Route path="/hoc-sinh" element={<Navigate to="/#khoa-hoc" replace />} />
      <Route path="/giao-vien" element={<Navigate to="/#giao-vien" replace />} />
      <Route path="/khoa-hoc" element={<Navigate to="/#khoa-hoc" replace />} />
      <Route path="/kinh-nghiem" element={<Navigate to="/" replace />} />
      <Route path="/courses/:id" element={<CourseDetail />} />
      <Route path="/de-thi" element={<ExamList />} />
      <Route path="/de-thi/:id" element={<ExamDetail />} />
      <Route path="/tin-tuc" element={<NewsList />} />
      <Route path="/tin-tuc/:id" element={<NewsDetail />} />
      <Route path="/chinh-sach-bao-mat" element={<PrivacyPolicy />} />
      <Route path="/cham-thu" element={<Navigate to="/cham-thu/cham-nhanh" replace />} />
      <Route path="/cham-thu/cham-nhanh/:batchId" element={<TrialGrading />} />
      <Route path="/cham-thu/:tab" element={<TrialGrading />} />
      <Route path="/login" element={user ? <AfterLogin role={user.role} /> : <Login />} />
      <Route path="/dang-ky" element={user ? <AfterLogin role={user.role} /> : <Register />} />
      <Route path="/tai-khoan" element={<ProtectedRoute><AccountPage /></ProtectedRoute>} />
      <Route path="/guest" element={<Navigate to="/tai-khoan" replace />} />

      {/* Admin */}
      <Route path="/admin" element={<ProtectedRoute role="admin"><Layout /></ProtectedRoute>}>
        <Route index element={<AdminDashboard />} />
        <Route path="users" element={<UserManagement />} />
        <Route path="courses" element={<CourseManagement />} />
        <Route path="courses/:courseId" element={<AdminCourseDetail />} />
        <Route path="classes" element={<Navigate to="/admin/courses" replace />} /> {/* lớp học đã nằm trong từng khóa học */}
        <Route path="content" element={<SiteContent />} />
        <Route path="info" element={<SiteInfo />} />
        <Route path="payments" element={<PaymentsAdmin />} />
        <Route path="news/:id" element={<NewsEditor />} />
        <Route path="ads" element={<AdManagement />} />
        <Route path="registrations" element={<Registrations />} />
        <Route path="exams" element={<ExamManagement />} />
      </Route>

      {/* Teacher (admin cũng vào được) */}
      <Route path="/teacher" element={<ProtectedRoute role={['teacher', 'admin']}><Layout /></ProtectedRoute>}>
        <Route index element={<TeacherDashboard />} />
        <Route path="courses" element={<TeacherCourses />} />
        <Route path="courses/:courseId" element={<TeacherCourseDetail />} />
        <Route path="classes/:id" element={<ClassDetail />} />
        <Route path="homework/cham-nhanh" element={<QuickGrading />} />
        <Route path="homework/cham-nhanh/:id" element={<QuickGradingDetail />} />
        <Route path="homework/:id" element={<HomeworkDetail />} />
        <Route path="homework" element={<TeacherHomework />} />
        <Route path="students" element={<StudentManagement />} />
        <Route path="exams" element={<ExamManagement />} /> {/* giáo viên đăng đề cho khách; chỉ thấy và sửa đề mình đăng */}
      </Route>

      {/* Student */}
      <Route path="/student" element={<ProtectedRoute role="student"><Layout /></ProtectedRoute>}>
        <Route index element={<StudentDashboard />} />
        <Route path="courses/:courseId" element={<StudentCourseDetail />} />
        <Route path="classes" element={<StudentClasses />} />
        <Route path="classes/:id" element={<StudentClassDetail />} />
      </Route>

      <Route path="/parent" element={<ProtectedRoute role="parent"><Layout /></ProtectedRoute>}>
        <Route index element={<ParentDashboard />} />
        <Route path="lop/:id" element={<ParentClassDetail />} />
        <Route path="thong-bao" element={<ParentNotifications />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastContainer />
        <GoogleLinkModal />
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        <NavTracker />
        <ErrorBoundary><Suspense fallback={<Loading />}><AppRoutes /></Suspense></ErrorBoundary>
        <ErrorBoundary fallback={null}><Suspense fallback={null}><GuideDock /></Suspense></ErrorBoundary>
      </AuthProvider>
    </BrowserRouter>
  );
}
