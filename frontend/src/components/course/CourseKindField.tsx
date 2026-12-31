import { useId } from 'react';
import type { CourseKind } from '../../lib/courseKind';

const OPTIONS: { value: CourseKind; title: string; desc: string }[] = [
  { value: 'offline', title: 'Khóa học offline', desc: 'Chia lớp, có bài giảng và bài tập' },
  { value: 'online', title: 'Khóa học online', desc: 'Không chia lớp, chỉ có chương và bài học' },
];

// Chọn loại khóa trong hộp tạo / sửa khóa học (giáo viên và quản trị dùng chung)
export default function CourseKindField({ value, onChange, tour }: { value: CourseKind; onChange: (v: CourseKind) => void; tour?: string }) {
  const name = useId();
  return (
    <fieldset className="form-group" data-tour={tour} style={{ border: 0, padding: 0, minInlineSize: 0 }}>
      <legend className="label" style={{ padding: 0 }}>Loại khóa học</legend>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
        {OPTIONS.map((o) => {
          const on = value === o.value;
          return (
            <label key={o.value} style={{
              display: 'flex', alignItems: 'flex-start', gap: 9, padding: '11px 12px', borderRadius: 10, cursor: 'pointer',
              boxShadow: `inset 0 0 0 ${on ? 2 : 1}px ${on ? '#1F5C68' : '#DCDCE1'}`, background: on ? '#EEF6F8' : '#fff',
            }}>
              <input type="radio" name={name} checked={on} onChange={() => onChange(o.value)} style={{ marginTop: 3, accentColor: '#1F5C68' }} />
              <span>
                <span style={{ display: 'block', fontWeight: 700, fontSize: '0.92rem', color: on ? '#1F5C68' : '#1D1D1F' }}>{o.title}</span>
                <span style={{ display: 'block', fontSize: '0.78rem', color: '#6E6E73', marginTop: 2 }}>{o.desc}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
