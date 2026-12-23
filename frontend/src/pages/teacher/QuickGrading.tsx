import { PageHeader } from '../../components/ui';
import GradingTabs from '../../components/quick/GradingTabs';
import QuickGradingBody from '../../components/quick/QuickGradingBody';

// Trang danh sách + tạo đợt Chấm nhanh dành cho giáo viên
export default function QuickGrading() {
  return (
    <div className="fade-in">
      <PageHeader
        eyebrow="Chấm bài"
        title="Chấm nhanh"
        subtitle="Tải đáp án và ảnh bài làm, AI tự chia theo học sinh rồi chấm. Không cần tạo lớp."
      />
      <GradingTabs active="quick" />
      <QuickGradingBody base="/teacher/homework/cham-nhanh" />
    </div>
  );
}
