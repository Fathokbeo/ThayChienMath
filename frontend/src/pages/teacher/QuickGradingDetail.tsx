import { useParams } from 'react-router-dom';
import QuickGradingDetailBody from '../../components/quick/QuickGradingDetailBody';

// Trang kết quả chi tiết 1 đợt Chấm nhanh dành cho giáo viên
export default function QuickGradingDetail() {
  const { id } = useParams<{ id: string }>();
  return <QuickGradingDetailBody batchId={Number(id)} base="/teacher/homework/cham-nhanh" />;
}
