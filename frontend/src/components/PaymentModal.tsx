import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, Download, Loader2, Smartphone } from 'lucide-react';
import api from '../lib/api';
import Modal from './Modal';
import { VIP_CHANGED, vnd, type OrderRequest, type PaymentOrder } from '../lib/payments';

const POLL_MS = 3000;

// Hộp thanh toán: tạo đơn → hiện mã QR VietQR (đã điền sẵn số tiền + nội dung) → hỏi máy chủ mỗi 3 giây
// xem ngân hàng đã báo tiền về chưa → báo thành công và gọi onPaid (mở quyền tải / VIP ngay, không cần tải lại trang).
export default function PaymentModal({ request, onClose, onPaid }: { request: OrderRequest | null; onClose: () => void; onPaid?: (o: PaymentOrder) => void }) {
  const [order, setOrder] = useState<PaymentOrder | null>(null);
  const [error, setError] = useState('');
  const [qrImg, setQrImg] = useState('');
  const paidRef = useRef(false);

  // Tạo (hoặc lấy lại) đơn khi mở hộp
  useEffect(() => {
    setOrder(null); setError(''); setQrImg(''); paidRef.current = false;
    if (!request) return;
    api.post('/payments/orders', request).then((r) => setOrder(r.data))
      .catch((e) => setError(e.response?.data?.message || 'Không tạo được đơn thanh toán'));
  }, [request]);

  // Vẽ mã QR từ chuỗi VietQR máy chủ trả về
  useEffect(() => {
    if (!order?.qr) return;
    QRCode.toDataURL(order.qr, { width: 520, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1D1D1F', light: '#FFFFFF' } })
      .then(setQrImg).catch(() => setQrImg(''));
  }, [order?.qr]);

  // Chờ ngân hàng báo tiền về
  useEffect(() => {
    if (!order || order.status !== 'pending') return;
    const t = setInterval(() => {
      api.get(`/payments/orders/${order.code}`).then((r) => {
        const o: PaymentOrder = r.data;
        if (o.status !== 'pending') setOrder(o);
        if (o.status === 'paid' && !paidRef.current) { paidRef.current = true; onPaid?.(o); window.dispatchEvent(new Event(VIP_CHANGED)); }
      }).catch(() => {});
    }, POLL_MS);
    return () => clearInterval(t);
  }, [order, onPaid]);

  const paid = order?.status === 'paid';

  return (
    <Modal open={!!request} onClose={onClose} title={paid ? 'Thanh toán thành công' : 'Thanh toán bằng mã QR'}
      footer={<button className="btn btn-ghost" onClick={onClose}>{paid ? 'Xong' : 'Đóng'}</button>}>
      {error ? (
        <div className="pay-error">{error}</div>
      ) : !order ? (
        <div className="pay-loading"><Loader2 size={22} className="spin" /> Đang tạo mã thanh toán…</div>
      ) : paid ? (
        <div className="pay-done">
          <CheckCircle2 size={56} color="#3A7D5C" />
          <div className="pay-done-title">Đã nhận {vnd(order.amount)}</div>
          <div className="pay-done-sub">{order.title}</div>
          <div className="pay-done-sub">
            {order.kind === 'vip'
              ? 'Tài khoản của bạn đã lên VIP.'
              : order.kind === 'course'
                ? 'Bạn đã được thêm vào khóa học.'
                : 'Bạn đã tải được file này — bấm nút tải ở trang đề.'}
          </div>
        </div>
      ) : (
        <div className="pay-box">
          <div className="pay-item">{order.title}</div>
          <div className="pay-amount">{vnd(order.amount)}</div>
          <div className="pay-qr">
            {qrImg ? <img src={qrImg} alt={`Mã QR chuyển ${vnd(order.amount)}`} /> : <Loader2 size={26} className="spin" />}
          </div>
          {qrImg && <a href={qrImg} download={`QR-${order.code}.png`} className="btn btn-outline btn-sm pay-save"><Download size={14} /> Lưu ảnh QR</a>}
          <div className="pay-hint"><Smartphone size={15} /> Mở app ngân hàng → <b>Quét mã QR</b> → kiểm tra rồi xác nhận chuyển</div>
          <div className="pay-rows">
            <div className="pay-row"><span>Ngân hàng</span><b>{order.bank.name || order.bank.bin}</b></div>
            <div className="pay-row"><span>Số tài khoản</span><b>{order.bank.account}</b></div>
            <div className="pay-row"><span>Chủ tài khoản</span><b>{order.bank.account_name}</b></div>
          </div>
          <div className="pay-wait"><span className="pay-dot" /> Đang chờ thanh toán — trang tự cập nhật khi tiền về</div>
          <div className="pay-note"><b style={{ color: '#B04A2A' }}>Bắt buộc thanh toán bằng mã QR</b> để hệ thống tự nhận tiền. Đang dùng điện thoại: bấm “Lưu ảnh QR”, rồi chọn ảnh đó trong mục quét QR của app ngân hàng.</div>
        </div>
      )}
    </Modal>
  );
}
