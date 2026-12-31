import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link, Navigate } from 'react-router-dom';
import { BackButton, useBackLabel } from '../../lib/backNav';
import api, { fileUrl } from '../../lib/api';
import { toast } from '../../components/Toast';
import { School, BookOpen, ChevronRight, Trophy } from 'lucide-react';

// Màu huy hiệu xếp hạng: top 1 vàng, 2 bạc, 3 đồng, còn lại tím
function rankStyle(rank: number): { bg: string; color: string } {
  if (rank === 1) return { bg: '#FFF8E1', color: '#F9A825' };
  if (rank === 2) return { bg: '#F2F2F4', color: '#8E8E93' };
  if (rank === 3) return { bg: '#F8E6DF', color: '#B04A2A' };
  return { bg: '#EFEBF5', color: '#6E5A94' };
}

export default function StudentCourseDetail() {
  const { courseId } = useParams<{ courseId: string }>();
  const navigate = useNavigate();
  const [course, setCourse] = useState<any>(null);
  useBackLabel(course?.title);

  useEffect(() => {
    api.get(`/student/my-courses/${courseId}`)
      .then((r) => setCourse(r.data))
      .catch(() => { toast.error('Không thể tải khóa học'); navigate('/student'); });
  }, [courseId]);

  if (!course) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 200, color: '#86868B' }}>Đang tải...</div>
  );

  const classes: any[] = course.classes || [];

  if (course.course_type === 'online' && classes.length > 0) {
    return <Navigate to={`/student/classes/${classes[0].id}`} replace />;
  }

  return (
    <div className="fade-in">
      <BackButton fallback="/student" style={{ marginBottom: '1rem', fontSize: '0.9rem' }} />

      {/* Course header */}
      <div data-tour="pg-sc-header" style={{ background: 'white', borderRadius: 16, overflow: 'hidden', boxShadow: '0 2px 12px rgba(0,0,0,0.07)', marginBottom: '1.5rem' }}>
        {course.thumbnail ? (
          <img src={fileUrl(`/uploads/courses/${course.thumbnail}`)} alt={course.title} style={{ width: '100%', height: 180, objectFit: 'cover' }} />
        ) : (
          <div style={{ height: 140, background: 'linear-gradient(135deg, #1F5C68 0%, #2F6F82 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <BookOpen size={40} color="rgba(255,255,255,0.8)" />
          </div>
        )}
        <div style={{ padding: '1.25rem' }}>
          <h1 style={{ margin: '0 0 6px', fontSize: '1.3rem', fontWeight: 800, color: '#1D1D1F' }}>{course.title}</h1>
          {course.description && <p style={{ margin: '0 0 12px', color: '#6E6E73', fontSize: '0.9rem' }}>{course.description}</p>}
          <div style={{ display: 'flex', gap: 16, fontSize: '0.83rem', color: '#6E6E73' }}>
            <span><School size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />{classes.length} lớp học của bạn</span>
          </div>
        </div>
      </div>

      <h2 style={{ margin: '0 0 1rem', fontSize: '1rem', fontWeight: 700, color: '#1D1D1F' }}>Lớp học của bạn trong khóa này</h2>

      {classes.length === 0 ? (
        <div style={{ background: 'white', borderRadius: 12, padding: '3rem', textAlign: 'center', color: '#86868B' }}>
          <School size={36} style={{ margin: '0 auto 12px', opacity: 0.3 }} />
          <div>Bạn chưa có lớp nào trong khóa học này</div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
          {classes.map((cls: any, idx: number) => (
            <div key={cls.id} data-tour={idx === 0 ? 'pg-sc-class' : undefined} className="card" style={{ padding: '1.25rem' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 10 }}>
                <div style={{ width: 38, height: 38, background: '#E4EFF1', borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <School size={18} color="#1F5C68" />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <h3 style={{ margin: '0 0 4px', fontSize: '0.95rem', fontWeight: 700, color: '#1D1D1F' }}>{cls.title}</h3>
                  <p style={{ margin: 0, fontSize: '0.82rem', color: '#6E6E73' }}>GV: {cls.teacher_name}</p>
                </div>
              </div>
              {cls.my_rank ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.78rem', fontWeight: 700, padding: '3px 9px', borderRadius: 99, ...rankStyle(cls.my_rank) }}>
                    <Trophy size={12} /> Hạng {cls.my_rank}/{cls.rank_total}
                  </span>
                  <span style={{ fontSize: '0.78rem', color: '#B8673E', fontWeight: 700 }}>Điểm TB: {cls.my_avg ?? '—'}</span>
                </div>
              ) : (
                <div style={{ fontSize: '0.74rem', color: '#AEAEB2', marginBottom: 10 }}>Chưa có điểm tháng này</div>
              )}
              <div style={{ display: 'flex', gap: 12, fontSize: '0.78rem', color: '#6E6E73', borderTop: '1px solid #F2F2F4', paddingTop: 10, marginBottom: 12 }}>
                <span>{cls.lesson_count} bài giảng</span>
                <span>{cls.submitted_count}/{cls.homework_count} bài đã nộp</span>
              </div>
              <Link to={`/student/classes/${cls.id}`} style={{ textDecoration: 'none' }}>
                <button data-tour={idx === 0 ? 'pg-sc-enter' : undefined} className="btn btn-outline btn-sm" style={{ width: '100%', justifyContent: 'center' }}>
                  Vào lớp học <ChevronRight size={13} />
                </button>
              </Link>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
