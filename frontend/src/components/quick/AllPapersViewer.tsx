import { useEffect, useRef, useState } from 'react';
import { Download, Loader2, ZoomIn, ZoomOut } from 'lucide-react';
import { fetchFileFromApi, saveBlob } from '../../lib/download';
import PdfCanvasViewer from '../PdfCanvasViewer';

type Props = {
  batchId: number;
  title: string;
  onClose: () => void;
};

type LoadedFile = { blob: Blob; name: string };
type LoadedView = LoadedFile & { url: string };

// Dùng chung request đang chạy theo batchId để React StrictMode không gọi API 2 lần chồng nhau (tránh 429)
const inFlight = new Map<number, Promise<LoadedFile | null>>();

function fetchBatchPdfOnce(batchId: number, fallbackName: string): Promise<LoadedFile | null> {
  const existing = inFlight.get(batchId);
  if (existing) return existing;
  const req = fetchFileFromApi(`/quick-grading/${batchId}/pdf`, fallbackName)
    .finally(() => { inFlight.delete(batchId); });
  inFlight.set(batchId, req);
  return req;
}

// Xem 1 file PDF gộp bài làm của mọi học sinh trong đợt (vẽ bằng pdf.js vì CSP chặn iframe blob:)
export default function AllPapersViewer({ batchId, title, onClose }: Props) {
  const [loaded, setLoaded] = useState<LoadedView | null>(null);
  const [zoom, setZoom] = useState(1);
  const [saving, setSaving] = useState(false);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Đóng bằng phím Esc
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Tải file PDF gộp khi mở, tạo object URL và thu hồi khi đóng; lỗi (trả null) → tự đóng
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    const safeTitle = (title || 'cham-nhanh').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 80) || 'cham-nhanh';
    fetchBatchPdfOnce(batchId, `${safeTitle}.pdf`).then((res) => {
      if (cancelled) return;
      if (!res) {
        onCloseRef.current();
        return;
      }
      objectUrl = URL.createObjectURL(res.blob);
      setLoaded({ ...res, url: objectUrl });
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [batchId, title]);

  const handleDownload = async () => {
    if (!loaded || saving) return;
    setSaving(true);
    try {
      await saveBlob(loaded.blob, loaded.name);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="quick-pdf-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="quick-pdf-head">
          <span className="quick-pdf-title" title={title}>{title}</span>
          <div className="quick-pdf-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!loaded || saving}
              onClick={handleDownload}
            >
              <Download size={13} /> Tải về
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              Đóng
            </button>
          </div>
        </div>

        <div className="quick-pdf-body">
          {!loaded ? (
            <div className="quick-pdf-loading" role="status" aria-live="polite">
              <Loader2 size={24} className="spin" />
              <span>Đang gộp bài của cả đợt thành 1 file…</span>
            </div>
          ) : (
            <>
              <PdfCanvasViewer url={loaded.url} zoom={zoom} onZoomChange={setZoom} />
              <div className="quick-pdf-zoom">
                <button
                  type="button"
                  className="zoom-pill-btn"
                  onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
                  disabled={zoom <= 0.5}
                  aria-label="Thu nhỏ"
                >
                  <ZoomOut size={17} />
                </button>
                <button
                  type="button"
                  className="zoom-pill-btn"
                  onClick={() => setZoom((z) => Math.min(3, z + 0.25))}
                  disabled={zoom >= 3}
                  aria-label="Phóng to"
                >
                  <ZoomIn size={17} />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
