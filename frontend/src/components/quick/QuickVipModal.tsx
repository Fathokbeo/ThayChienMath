import { useCallback, useEffect, useState } from 'react';
import api from '../../lib/api';
import { IS_NATIVE } from '../../lib/native';
import type { OrderRequest, VipPlan, VipStatus } from '../../lib/payments';
import { VipPlansModal } from '../ExamDownloads';
import PaymentModal from '../PaymentModal';
import { toast } from '../Toast';

type Props = {
  open: boolean;
  gradeQuota?: number | null; // tổng lượt chấm khi là VIP
  onClose: () => void;
  onPaid: () => void;
};

// Hộp chọn gói VIP + thanh toán QR dùng ngay tại chỗ trong Chấm nhanh (không rời trang, giữ nguyên file đã chọn)
export default function QuickVipModal({ open, gradeQuota, onClose, onPaid }: Props) {
  const [plans, setPlans] = useState<VipPlan[] | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [vip, setVip] = useState<VipStatus | null>(null);
  const [request, setRequest] = useState<OrderRequest | null>(null);

  const loadPaymentInfo = useCallback(async () => {
    try {
      const [cfgRes, meRes] = await Promise.all([
        api.get<{ enabled: boolean; vip_plans: VipPlan[] }>('/payments/config'),
        api.get<VipStatus>('/payments/me'),
      ]);
      setEnabled(Boolean(cfgRes.data?.enabled));
      setPlans(cfgRes.data?.vip_plans || []);
      setVip(meRes.data || null);
    } catch {
      setEnabled(false);
      setPlans([]);
    }
  }, []);

  useEffect(() => {
    if (!open || IS_NATIVE || plans !== null) return;
    let cancelled = false;
    Promise.all([
      api.get<{ enabled: boolean; vip_plans: VipPlan[] }>('/payments/config'),
      api.get<VipStatus>('/payments/me'),
    ])
      .then(([cfgRes, meRes]) => {
        if (cancelled) return;
        setEnabled(Boolean(cfgRes.data?.enabled));
        setPlans(cfgRes.data?.vip_plans || []);
        setVip(meRes.data || null);
      })
      .catch(() => {
        if (cancelled) return;
        setEnabled(false);
        setPlans([]);
      });
    return () => { cancelled = true; };
  }, [open, plans]);

  if (IS_NATIVE) return null;

  const handlePick = (p: VipPlan) => {
    onClose();
    setRequest({ kind: 'vip', plan_id: p.id });
  };

  const handlePaid = () => {
    loadPaymentInfo();
    onPaid();
    toast.success('Đã cập nhật gói VIP và lượt chấm');
  };

  return (
    <>
      <VipPlansModal
        open={open}
        plans={enabled ? (plans || []) : []}
        vip={vip}
        gradeQuota={gradeQuota}
        onClose={onClose}
        onPick={handlePick}
      />
      <PaymentModal
        request={request}
        onClose={() => { setRequest(null); onPaid(); }}
        onPaid={handlePaid}
      />
    </>
  );
}
