import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import ToastContainer from './components/Toast';
import GoogleLinkModal from './components/GoogleLink';
import Layout from './components/Layout';
import GuideDock from './components/guide/GuideDock';

import Login from './pages/Login';
import Home from './pages/Home';
import CourseDetail from './pages/public/CourseDetail';
import ExamList from './pages/public/ExamList';
import ExamDetail from './pages/public/ExamDetail';
import NewsList from './pages/public/NewsList';
import NewsDetail from './pages/public/NewsDetail';
import NewsEditor from './pages/admin/NewsEditor';
import Register from './pages/Register';
import AccountPage from './pages/AccountPage';
import PrivacyPolicy from './pages/public/PrivacyPolicy';
import TrialGrading from './pages/public/TrialGrading';

import AdminDashboard from './pages/admin/AdminDashboard';
import UserManagement from './pages/admin/UserManagement';
import AdManagement from './pages/admin/AdManagement';
import CourseManagement from './pages/admin/CourseManagement';
import AdminCourseDetail from './pages/admin/AdminCourseDetail';
import SiteContent, { SiteInfo } from './pages/admin/SiteContent';
import PaymentsAdmin from './pages/admin/PaymentsAdmin';
import Registrations from './pages/admin/Registrations';
import ExamManagement from './pages/admin/ExamManagement';

import TeacherDashboard from './pages/teacher/TeacherDashboard';
import TeacherCourses from './pages/teacher/TeacherCourses';
import TeacherCourseDetail from './pages/teacher/TeacherCourseDetail';
import ClassDetail from './pages/teacher/ClassDetail';
import HomeworkDetail from './pages/teacher/HomeworkDetail';
import StudentManagement from './pages/teacher/StudentManagement';
import { NavTracker } from './lib/backNav';
import { safeNext, homeAfterLogin } from './lib/navigation';
import TeacherHomework from './pages/teacher/TeacherHomework';
import QuickGrading from './pages/teacher/QuickGrading';
import QuickGradingDetail from './pages/teacher/QuickGradingDetail';

import StudentDashboard from './pages/student/StudentDashboard';
import StudentClasses from './pages/student/StudentClasses';
import StudentCourseDetail from './pages/student/StudentCourseDetail';
import StudentClassDetail from './pages/student/StudentClassDetail';

import ParentDashboard from './pages/parent/ParentDashboard';
import ParentClassDetail from './pages/parent/ParentClassDetail';
import ParentNotifications from './pages/parent/ParentNotifications';

function ProtectedRoute({ children, role }: { children: React.ReactElement; role?: string | string[] }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return (
    <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6E6E73', flexDirection: 'column', gap: 12 }}>
      <div style={{ width: 36, height: 36, border: '3px solid #EDEDF0', borderTopColor: '#1F5C68', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
      Đang tải...
    </div>
  );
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
        <AppRoutes />
        <GuideDock />
      </AuthProvider>
    </BrowserRouter>
  );
}
