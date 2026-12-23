import { useNavigate } from 'react-router-dom';

type Props = {
  active: 'class' | 'quick';
};

// Thanh chuyển giữa "Theo lớp" và "Chấm nhanh" dùng chung cho mục Chấm bài
export default function GradingTabs({ active }: Props) {
  const navigate = useNavigate();

  return (
    <div className="quick-tabs-wrap">
      <div className="segmented quick-tabs" role="tablist" aria-label="Chế độ chấm bài">
        <button
          type="button"
          role="tab"
          aria-selected={active === 'class'}
          className={active === 'class' ? 'active' : ''}
          onClick={() => { if (active !== 'class') navigate('/teacher/homework'); }}
        >
          Theo lớp
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={active === 'quick'}
          className={active === 'quick' ? 'active' : ''}
          onClick={() => { if (active !== 'quick') navigate('/teacher/homework/cham-nhanh'); }}
        >
          Chấm nhanh
        </button>
      </div>
    </div>
  );
}
