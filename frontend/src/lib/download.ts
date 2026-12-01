import api from './api';
import { IS_NATIVE, shareGeneratedFile } from './native';
import { toast } from '../components/Toast';

// Tải file do máy chủ tạo (vd PDF bài chấm) qua API có đăng nhập: web tải về, app mở bảng Chia sẻ.
// Tên file lấy theo máy chủ (Content-Disposition), không có thì dùng fallbackName.
export async function downloadFromApi(path: string, fallbackName: string): Promise<boolean> {
  try {
    const res = await api.get(path, { responseType: 'blob', timeout: 10 * 60 * 1000 });
    const cd = String(res.headers['content-disposition'] || '');
    const m = /filename\*=UTF-8''([^;]+)/i.exec(cd) || /filename="([^"]+)"/i.exec(cd);
    const name = m ? decodeURIComponent(m[1]) : fallbackName;
    const blob: Blob = res.data;
    if (IS_NATIVE) {
      const b64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] || '');
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
      });
      await shareGeneratedFile(name, b64);
    } else {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
    return true;
  } catch (err: any) {
    // Lỗi trả về dạng blob (JSON) → đọc ra câu thông báo
    let msg = 'Không tải được file';
    try { const t = await err?.response?.data?.text?.(); if (t) msg = JSON.parse(t).message || msg; } catch { /* ignore */ }
    toast.error(msg);
    return false;
  }
}
