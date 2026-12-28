import { lazy, type ComponentType } from 'react';

// Trang tải riêng khi cần (không gộp hết vào file đầu tiên).
// Web vừa cập nhật bản mới mà tab còn mở bản cũ thì file của trang không còn trên máy chủ → tải lại trang một lần để lấy bản mới.
const KEY = 'page-reload';

export function lazyPage<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  return lazy(async () => {
    try {
      const m = await load();
      return { default: m[name] };
    } catch (e) {
      if (Date.now() - Number(sessionStorage.getItem(KEY)) < 30_000) throw e; // vừa tải lại mà vẫn lỗi (mất mạng) → thôi
      sessionStorage.setItem(KEY, String(Date.now()));
      window.location.reload();
      return new Promise<never>(() => {});
    }
  });
}
