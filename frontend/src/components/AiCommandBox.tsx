import { useId, type ReactNode } from 'react';
import type { NoteScope } from '../lib/aiCommand';

export type { NoteScope };

export type AiCommandBoxProps = {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  scope: NoteScope;
  onScopeChange: (scope: NoteScope) => void;
  disabled?: boolean;
  rows?: number;
  hint?: ReactNode;
  autoFocus?: boolean;
};

const PLACEHOLDER =
  'VD: Sai đơn vị trừ 0,25đ. Ý đúng đánh dấu tích, không ghi điểm từng ý. Nhận xét 3 câu, xưng thầy gọi em. Không tự xoay trang.';

export default function AiCommandBox({
  id,
  value,
  onChange,
  scope,
  onScopeChange,
  disabled = false,
  rows = 3,
  hint,
  autoFocus = false,
}: AiCommandBoxProps) {
  const radioName = useId();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      <textarea
        id={id}
        className="input"
        rows={rows}
        maxLength={2000}
        disabled={disabled}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={PLACEHOLDER}
      />

      <div style={{ fontSize: '0.76rem', color: '#6E6E73', lineHeight: 1.45 }}>
        Ra lệnh được về cách chấm điểm, bút đỏ, xoay trang và lời nhận xét. Câu lệnh được ưu tiên hơn cách chấm mặc định, phần không nhắc tới vẫn theo mặc định.
      </div>

      {hint && (
        <div style={{ fontSize: '0.76rem', color: '#6E6E73', lineHeight: 1.45 }}>
          {hint}
        </div>
      )}

      <fieldset
        disabled={disabled}
        style={{ border: 'none', padding: 0, margin: '2px 0 0', minWidth: 0 }}
      >
        <legend style={{ fontSize: '0.78rem', fontWeight: 600, color: '#424245', padding: 0, marginBottom: 4 }}>
          Áp dụng cho
        </legend>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: '0.84rem',
              fontWeight: 400,
              color: '#1D1D1F',
              cursor: disabled ? 'default' : 'pointer',
              minHeight: 28,
            }}
          >
            <input
              type="radio"
              name={radioName}
              value="this"
              checked={scope === 'this'}
              disabled={disabled}
              onChange={() => onScopeChange('this')}
              style={{ margin: 0, accentColor: '#1F5C68', flexShrink: 0 }}
            />
            <span>Chỉ bài này</span>
          </label>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: '0.84rem',
              fontWeight: 400,
              color: '#1D1D1F',
              cursor: disabled ? 'default' : 'pointer',
              minHeight: 28,
            }}
          >
            <input
              type="radio"
              name={radioName}
              value="all"
              checked={scope === 'all'}
              disabled={disabled}
              onChange={() => onScopeChange('all')}
              style={{ margin: 0, accentColor: '#1F5C68', flexShrink: 0 }}
            />
            <span>Bài này và mọi bài về sau</span>
          </label>
        </div>

        {scope === 'all' && (
          <div style={{ fontSize: '0.75rem', color: '#6E6E73', lineHeight: 1.45, marginTop: 6 }}>
            Chỉ lưu trong tài khoản của bạn, không ảnh hưởng tài khoản khác. Các bài đã tạo trước đó giữ nguyên.
            {!value.trim() && (
              <div style={{ color: '#9C5F33', marginTop: 2 }}>
                Để trống và lưu sẽ bỏ câu lệnh chung đang có.
              </div>
            )}
          </div>
        )}
      </fieldset>
    </div>
  );
}
