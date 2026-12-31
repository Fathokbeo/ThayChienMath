import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { CircleHelp, X } from 'lucide-react';
import { openGuide } from '../lib/guideEvent';

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  size?: 'default' | 'lg' | 'xl';
  footer?: ReactNode;
  guide?: string; // mã hướng dẫn (lib/tours.ts) → hiện nút "Hướng dẫn" cạnh tiêu đề, chỉ dẫn các ô trong hộp này
  disableClose?: boolean;
}

export default function Modal({ open, onClose, title, children, size = 'default', footer, guide, disableClose }: Props) {
  useEffect(() => {
    if (open) document.body.style.overflow = 'hidden';
    else document.body.style.overflow = '';
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  // Lần đầu mở hộp này: hướng dẫn các ô tự hiện
  useEffect(() => { if (open && guide) openGuide(guide, true); }, [open, guide]);

  if (!open) return null;

  return (
    <div className="modal-overlay" onClick={(e) => { if (!disableClose && e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${size === 'lg' ? 'modal-lg' : size === 'xl' ? 'modal-xl' : ''}`}>
        <div className="modal-header">
          <span className="modal-title">{title}</span>
          {guide && (
            <button type="button" className="modal-guide" onClick={() => openGuide(guide)}><CircleHelp size={16} /> Hướng dẫn</button>
          )}
          <button type="button" className="modal-close" aria-label="Đóng" disabled={disableClose} style={disableClose ? { opacity: 0.4, cursor: 'not-allowed' } : undefined} onClick={() => { if (!disableClose) onClose(); }}><X size={18} /></button>
        </div>
        <div>{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
