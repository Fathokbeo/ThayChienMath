import { Component, type ReactNode } from 'react';

// Một phần của trang bị lỗi (mất mạng khi đang tải trang, lỗi hiển thị...) → hiện thông báo thay vì trắng cả màn hình.
// fallback: thứ hiện thay thế (vd null cho phần phụ như nút Hướng dẫn)
export default class ErrorBoundary extends Component<{ children: ReactNode; fallback?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return (
      <div role="alert" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24, textAlign: 'center' }}>
        <h1 style={{ margin: 0, fontSize: '1.3rem' }}>Chưa mở được trang này</h1>
        <p style={{ margin: 0, color: '#6E6E73' }}>Kiểm tra mạng rồi bấm Tải lại trang.</p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Tải lại trang</button>
      </div>
    );
  }
}
