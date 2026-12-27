// Mở hướng dẫn từ bất kỳ đâu (vd nút "Hướng dẫn" trong hộp thoại) — GuideDock lắng nghe.
export const GUIDE_EVENT = 'tc-open-guide';
export const openGuide = (id: string) => window.dispatchEvent(new CustomEvent<string>(GUIDE_EVENT, { detail: id }));
