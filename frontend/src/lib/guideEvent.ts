// Mở hướng dẫn từ bất kỳ đâu (vd nút "Hướng dẫn" trong hộp thoại) — GuideDock lắng nghe.
export const GUIDE_EVENT = 'tc-open-guide';
// auto: hộp thoại vừa mở, chỉ hiện nếu tài khoản này chưa xem lần nào
export type GuideRequest = { id: string; auto: boolean };
export const openGuide = (id: string, auto = false) => window.dispatchEvent(new CustomEvent<GuideRequest>(GUIDE_EVENT, { detail: { id, auto } }));
