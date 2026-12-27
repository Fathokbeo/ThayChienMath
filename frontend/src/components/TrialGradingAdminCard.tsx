import { useEffect, useState } from 'react';
import { ClipboardCheck, Crown, RotateCcw, Save } from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../lib/api';
import type { VipPlan } from '../lib/payments';
import { toast } from './Toast';

type TrialUser = { id: number; full_name: string; email: string | null; role: string; vip: boolean; used: number; quota: number | null; last_used_at: string | null };
type Report = { quota_normal: number; quota_vip: number; users: TrialUser[] };

const muted: React.CSSProperties = { fontSize: '0.8rem', color: '#6E6E73' };
const errMsg = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Lỗi';
const fmtTime = (s: string | null) => {
  if (!s) return '—';
  const d = new Date(s.includes('T') || s.endsWith('Z') ? s : s.replace(' ', 'T') + 'Z');
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
};

// Trang Tổng quan admin — hạn mức "Chấm bài dùng thử" (tài khoản thường / VIP) và lượt đã dùng của từng người;
// sửa nhanh từng gói VIP (lượt AI chấm, lượt tải file Word, giá). Thêm/xóa gói, đổi tên, số ngày: trang Đăng ký & Thanh toán.
export default function TrialGradingAdminCard() {
  const [r, setR] = useState<Report | null>(null);
  const [normal, setNormal] = useState('');
  const [vip, setVip] = useState('');
  const [saving, setSaving] = useState(false);
  const [edits, setEdits] = useState<Record<number, string>>({});

  const [plans, setPlans] = useState<VipPlan[] | null>(null);
  const [savedPlans, setSavedPlans] = useState('');
  const [savingPlans, setSavingPlans] = useState(false);
  const takePlans = (list: VipPlan[]) => { setPlans(list); setSavedPlans(JSON.stringify(list)); };
  useEffect(() => { api.get('/admin/site/payments').then((res) => takePlans(res.data.config.vip_plans)).catch(() => {}); }, []);
  const setPlan = (id: string, key: 'grade_quota' | 'word_quota' | 'price', v: string) =>
    setPlans((list) => list && list.map((p) => (p.id === id ? { ...p, [key]: Number(v.replace(/\D/g, '').slice(0, 9)) } : p)));
  const savePlans = async () => {
    if (!plans) return;
    if (plans.some((p) => !(p.price > 0))) { toast.error('Giá mỗi gói phải lớn hơn 0'); return; }
    if (plans.some((p) => p.grade_quota > 10000)) { toast.error('Lượt AI chấm tối đa 10000 mỗi gói'); return; }
    setSavingPlans(true);
    try {
      const res = await api.put('/admin/site/payments/config', { vip_plans: plans });
      takePlans(res.data.config.vip_plans);
      toast.success('Đã lưu các gói VIP');
    } catch (e) { toast.error(errMsg(e)); } finally { setSavingPlans(false); }
  };

  const load = () => api.get<Report>('/admin/trial-grading').then((res) => {
    setR(res.data);
    setNormal(String(res.data.quota_normal));
    setVip(String(res.data.quota_vip));
    setEdits({});
  }).catch(() => {});
  useEffect(() => { load(); }, []);
  if (!r) return null;

  const saveSettings = async () => {
    const qn = Number(normal), qv = Number(vip);
    if (![qn, qv].every((n) => Number.isInteger(n) && n >= 0 && n <= 10000)) { toast.error('Hạn mức là số nguyên từ 0 đến 10000'); return; }
    setSaving(true);
    try {
      await api.put('/admin/trial-grading/settings', { quota_normal: qn, quota_vip: qv });
      toast.success('Đã lưu hạn mức dùng thử');
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setSaving(false); }
  };

  const setUsed = async (u: TrialUser, used: number) => {
    if (!Number.isInteger(used) || used < 0) { toast.error('Số lượt đã dùng là số nguyên ≥ 0'); return; }
    try {
      await api.put(`/admin/trial-grading/users/${u.id}`, { used });
      toast.success(used === 0 ? `Đã đặt lại lượt của ${u.full_name}` : 'Đã cập nhật');
      load();
    } catch (e) { toast.error(errMsg(e)); }
  };

  return (
    <div className="card" style={{ padding: '1rem 1.15rem', marginBottom: '2rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ width: 36, height: 36, borderRadius: 10, background: '#E6F0F3', color: '#1F5C68', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><ClipboardCheck size={19} /></span>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <div style={{ fontWeight: 700 }}>Chấm bài AI — dùng thử</div>
          <div style={muted}>1 lượt = AI chấm 1 bài hoặc soạn BT cá nhân hóa cho 1 đề. Khách phải liên kết Google mới dùng được; admin không giới hạn. Mỗi lần mua gói VIP được cộng thêm lượt theo từng gói bên dưới.</div>
        </div>
      </div>

      <form data-tour="ad-dash-trial" onSubmit={(e) => { e.preventDefault(); saveSettings(); }} style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 12 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.85rem', fontWeight: 600 }}>
          Tài khoản thường
          <input className="input" type="number" min={0} max={10000} step={1} value={normal} onChange={(e) => setNormal(e.target.value)} style={{ width: 120, minHeight: 36 }} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.85rem', fontWeight: 600 }}>
          VIP (tối thiểu)
          <input className="input" type="number" min={0} max={10000} step={1} value={vip} onChange={(e) => setVip(e.target.value)} style={{ width: 120, minHeight: 36 }} />
        </label>
        <button type="submit" className="btn btn-primary btn-sm" disabled={saving}><Save size={14} /> {saving ? 'Đang lưu…' : 'Lưu'}</button>
      </form>

      {plans && (
        <form data-tour="ad-dash-plans" onSubmit={(e) => { e.preventDefault(); savePlans(); }} style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #EDEDF0' }}>
          <h4 style={{ margin: '0 0 2px', fontSize: '0.92rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><Crown size={16} color="#B8673E" /> Từng gói VIP</h4>
          <div style={{ ...muted, marginBottom: 10 }}>Áp dụng cho lần mua sau, lượt khách đã mua giữ nguyên. <Link to="/admin/payments" className="link">Thêm gói, đổi tên, số ngày</Link></div>
          {plans.map((p) => (
            <fieldset key={p.id} className="plan-quick">
              <legend>{p.name} <span>· {p.days} ngày</span></legend>
              <label>Lượt AI chấm<input className="input" inputMode="numeric" value={p.grade_quota} onChange={(e) => setPlan(p.id, 'grade_quota', e.target.value)} /></label>
              <label>Lượt tải file Word<input className="input" inputMode="numeric" value={p.word_quota} onChange={(e) => setPlan(p.id, 'word_quota', e.target.value)} /></label>
              <label>Giá (đồng)<input className="input" inputMode="numeric" value={p.price ? p.price.toLocaleString('vi-VN') : ''} onChange={(e) => setPlan(p.id, 'price', e.target.value)} /></label>
            </fieldset>
          ))}
          {!plans.length ? <div style={muted}>Chưa có gói VIP nào.</div> : (
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingPlans || JSON.stringify(plans) === savedPlans}><Save size={14} /> {savingPlans ? 'Đang lưu…' : 'Lưu các gói'}</button>
          )}
        </form>
      )}

      <div data-tour="ad-dash-trial-users" style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #EDEDF0' }}>
        <h4 style={{ margin: '0 0 8px', fontSize: '0.92rem', fontWeight: 700 }}>Người đã dùng thử ({r.users.length})</h4>
        {!r.users.length ? <div style={muted}>Chưa có ai dùng thử.</div> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="trial-table" style={{ minWidth: 640 }}>
              <thead>
                <tr><th>Tên</th><th>Email</th><th>VIP</th><th>Đã dùng / hạn mức</th><th>Lần cuối</th><th>Sửa “đã dùng”</th></tr>
              </thead>
              <tbody>
                {r.users.map((u) => {
                  const val = edits[u.id] ?? String(u.used);
                  return (
                    <tr key={u.id}>
                      <td style={{ fontWeight: 600 }}>{u.full_name}</td>
                      <td style={{ overflowWrap: 'anywhere' }}>{u.email || '—'}</td>
                      <td>{u.vip ? <span className="badge badge-orange">VIP</span> : '—'}</td>
                      <td>{u.used} / {u.quota == null ? '∞' : u.quota}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtTime(u.last_used_at)}</td>
                      <td>
                        <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                          <input className="input" type="number" min={0} step={1} value={val} aria-label={`Số lượt đã dùng của ${u.full_name}`}
                            onChange={(e) => setEdits({ ...edits, [u.id]: e.target.value })} style={{ width: 76, minHeight: 32 }} />
                          {val !== String(u.used) && <button type="button" className="btn btn-primary btn-sm" onClick={() => setUsed(u, Number(val))}>Lưu</button>}
                          <button type="button" className="btn btn-ghost btn-sm" disabled={u.used === 0} onClick={() => setUsed(u, 0)}><RotateCcw size={13} /> Đặt lại 0</button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
