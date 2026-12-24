import api from './api';
import { IS_NATIVE, shareGeneratedFile } from './native';
import { toast } from '../components/Toast';

// Gọi API trả về file dạng blob và lấy tên từ Content-Disposition; lỗi → báo toast và trả null.
export async function fetchFileFromApi(path: string, fallbackName: string): Promise<{ blob: Blob; name: string } | null> {
  try {
    const res = await api.get<Blob>(path, { responseType: 'blob', timeout: 10 * 60 * 1000 });
    const cd = String(res.headers['content-disposition'] || '');
    const m = /filename\*=UTF-8''([^;]+)/i.exec(cd) || /filename="([^"]+)"/i.exec(cd);
    const name = m ? decodeURIComponent(m[1]) : fallbackName;
    return { blob: res.data, name };
  } catch (err: unknown) {
    // Lỗi trả về dạng blob (JSON) → đọc ra câu thông báo
    let msg = 'Không tải được file';
    try {
      const data = (err as { response?: { data?: { text?: () => Promise<string> } } })?.response?.data;
      const t = await data?.text?.();
      if (t) {
        const parsed = JSON.parse(t) as { message?: string };
        if (parsed.message) msg = parsed.message;
      }
    } catch { /* ignore */ }
    toast.error(msg);
    return null;
  }
}

// Lưu blob ra máy: web tải file về, app mở bảng Chia sẻ.
export async function saveBlob(blob: Blob, name: string): Promise<void> {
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
}

// Tải file do máy chủ tạo (vd PDF bài chấm) qua API có đăng nhập: web tải về, app mở bảng Chia sẻ.
// Tên file lấy theo máy chủ (Content-Disposition), không có thì dùng fallbackName.
export async function downloadFromApi(path: string, fallbackName: string): Promise<boolean> {
  const file = await fetchFileFromApi(path, fallbackName);
  if (!file) return false;
  try {
    await saveBlob(file.blob, file.name);
    return true;
  } catch {
    toast.error('Không lưu được file');
    return false;
  }
}
