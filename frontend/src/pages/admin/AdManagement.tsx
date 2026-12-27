import { useState, useEffect, useRef } from 'react';
import api, { fileUrl } from '../../lib/api';
import Modal from '../../components/Modal';
import { toast } from '../../components/Toast';
import { Plus, Trash2, Edit, Eye, EyeOff, Upload, Image } from 'lucide-react';

type Placement = 'home' | 'login';

interface Ad {
  id: number;
  image_path: string;
  title: string;
  link: string;
  ad_order: number;
  active: number;
  placement?: Placement | null;
}

export default function AdManagement() {
  const [ads, setAds] = useState<Ad[]>([]);
  const [placement, setPlacement] = useState<Placement>('home');
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<Ad | null>(null);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({ title: '', link: '', order: '0' });
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const isLoginTab = placement === 'login';
  const filteredAds = ads.filter((a) => (a.placement || 'home') === placement);

  useEffect(() => { fetchAds(); }, []);

  const fetchAds = async () => {
    const { data } = await api.get('/admin/ads');
    setAds(data);
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ title: '', link: '', order: String(filteredAds.length) });
    setFile(null);
    setPreview('');
    setModal(true);
  };

  const openEdit = (a: Ad) => {
    setEditing(a);
    setForm({ title: a.title || '', link: a.link || '', order: String(a.ad_order) });
    setFile(null);
    setPreview(fileUrl(`/uploads/ads/${a.image_path}`));
    setModal(true);
  };

  const handleFile = (f: File) => {
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };

  const handleSave = async () => {
    if (!editing && !file) { toast.error('Vui lòng chọn ảnh'); return; }
    setLoading(true);
    try {
      if (editing) {
        await api.put(`/admin/ads/${editing.id}`, {
          title: form.title,
          link: isLoginTab ? '' : form.link,
          order: form.order,
        });
        toast.success('Đã cập nhật');
      } else {
        const body = new FormData();
        body.append('image', file!);
        body.append('title', form.title);
        body.append('link', isLoginTab ? '' : form.link);
        body.append('order', form.order);
        body.append('placement', placement);
        await api.post('/admin/ads', body);
        toast.success(isLoginTab ? 'Đã thêm ảnh trung tâm' : 'Đã thêm quảng cáo');
      }
      setModal(false);
      fetchAds();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi');
    } finally {
      setLoading(false);
    }
  };

  const toggleActive = async (a: Ad) => {
    await api.put(`/admin/ads/${a.id}`, { active: !a.active });
    fetchAds();
  };

  const deleteAd = async (a: Ad) => {
    if (!confirm(isLoginTab ? 'Xóa ảnh này?' : 'Xóa quảng cáo này?')) return;
    await api.delete(`/admin/ads/${a.id}`);
    toast.success('Đã xóa');
    fetchAds();
  };

  return (
    <div className="fade-in">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', flexWrap: 'wrap', gap: 12 }}>
        <h1 className="page-title" style={{ margin: 0 }}>Ảnh quảng cáo</h1>
        <button className="btn btn-primary" data-tour="ad-ads-add" onClick={openCreate}>
          <Plus size={16} /> {isLoginTab ? 'Thêm ảnh trung tâm' : 'Thêm quảng cáo'}
        </button>
      </div>

      {/* Chọn vị trí hiển thị: trang chủ hoặc cột trái trang đăng nhập */}
      <div style={{ marginBottom: '1.25rem' }}>
        <div className="segmented" data-tour="ad-ads-place" role="tablist" aria-label="Vị trí hiển thị">
          <button
            type="button"
            role="tab"
            aria-selected={placement === 'home'}
            className={placement === 'home' ? 'active' : ''}
            onClick={() => setPlacement('home')}
          >
            Trang chủ
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={placement === 'login'}
            className={placement === 'login' ? 'active' : ''}
            onClick={() => setPlacement('login')}
          >
            Trang đăng nhập
          </button>
        </div>
        {isLoginTab && (
          <p style={{ margin: '8px 2px 0', fontSize: '0.86rem', color: '#6E6E73' }}>
            Ảnh hiện ở cột trái trang đăng nhập, tự chuyển 5 giây/ảnh.
          </p>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: isLoginTab ? 'repeat(auto-fill, minmax(220px, 1fr))' : 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
        {filteredAds.map((a, i) => (
          <div key={a.id} data-tour={i === 0 ? 'ad-ads-first' : undefined} style={{
            background: 'white', borderRadius: 12, overflow: 'hidden',
            boxShadow: '0 2px 8px rgba(0,0,0,0.07)',
            opacity: a.active ? 1 : 0.6,
          }}>
            <div style={{ position: 'relative' }}>
              <img
                src={fileUrl(`/uploads/ads/${a.image_path}`)}
                alt={a.title}
                style={{
                  width: '100%',
                  aspectRatio: isLoginTab ? '4 / 5' : '3 / 1',
                  objectFit: 'cover',
                  display: 'block',
                }}
              />
              {!a.active && (
                <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <span className="badge badge-gray">Đã ẩn</span>
                </div>
              )}
            </div>
            <div style={{ padding: '0.75rem' }}>
              {a.title && <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 4 }}>{a.title}</div>}
              {!isLoginTab && a.link && (
                <div style={{ fontSize: '0.78rem', color: '#6E6E73', marginBottom: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {a.link}
                </div>
              )}
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: '0.75rem', color: '#86868B', flex: 1 }}>Thứ tự: {a.ad_order}</span>
                <button className="btn btn-ghost btn-sm btn-icon" onClick={() => toggleActive(a)} title={a.active ? 'Ẩn' : 'Hiện'}>
                  {a.active ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button className="btn btn-ghost btn-sm btn-icon" onClick={() => openEdit(a)} title="Sửa" aria-label="Sửa quảng cáo"><Edit size={14} /></button>
                <button className="btn btn-ghost btn-sm btn-icon" style={{ color: '#B04A2A' }} onClick={() => deleteAd(a)} title="Xóa" aria-label="Xóa quảng cáo"><Trash2 size={14} /></button>
              </div>
            </div>
          </div>
        ))}
        {filteredAds.length === 0 && (
          <div style={{ gridColumn: '1/-1', textAlign: 'center', color: '#86868B', padding: '3rem', background: 'white', borderRadius: 12 }}>
            <Image size={40} style={{ margin: '0 auto 12px', opacity: 0.3 }} />
            <div>{isLoginTab ? 'Chưa có ảnh trung tâm nào' : 'Chưa có quảng cáo nào'}</div>
          </div>
        )}
      </div>

      <Modal guide="/admin/ads"
        open={modal}
        onClose={() => setModal(false)}
        title={
          editing
            ? (isLoginTab ? 'Chỉnh sửa ảnh trung tâm' : 'Chỉnh sửa quảng cáo')
            : (isLoginTab ? 'Thêm ảnh trung tâm' : 'Thêm quảng cáo mới')
        }
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setModal(false)}>Hủy</button>
            <button className="btn btn-primary" onClick={handleSave} disabled={loading}>
              {loading ? 'Đang lưu...' : 'Lưu'}
            </button>
          </>
        }
      >
        <div className="form-group" data-tour="ad-ads-form-image">
          <label className="label">
            {isLoginTab ? 'Ảnh trung tâm' : 'Ảnh quảng cáo'} {!editing && '*'}{' '}
            <span style={{ fontWeight: 400, color: '#86868B' }}>
              {isLoginTab
                ? '— nên dùng ảnh dọc khoảng 1200×1500 — ảnh lớp học, cơ sở, học sinh'
                : '— nên dùng ảnh 1920×640 (tỉ lệ 3:1)'}
            </span>
          </label>
          <div
            className="dropzone"
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('drag-over'); }}
            onDragLeave={(e) => e.currentTarget.classList.remove('drag-over')}
            onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove('drag-over'); const f = e.dataTransfer.files[0]; if (f) handleFile(f); }}
          >
            {preview ? (
              <img src={preview} alt="preview" style={{ maxHeight: 200, borderRadius: 8, objectFit: 'contain' }} />
            ) : (
              <div>
                <Upload size={24} style={{ margin: '0 auto 8px' }} />
                <div style={{ fontSize: '0.9rem' }}>Kéo thả hoặc click để chọn ảnh</div>
              </div>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }} />
        </div>
        <div className="form-group" data-tour="ad-ads-form-title">
          <label className="label">{isLoginTab ? 'Chú thích' : 'Tiêu đề'}</label>
          <input
            className="input"
            placeholder={isLoginTab ? 'Chú thích ngắn hiện trên ảnh (không bắt buộc)' : 'Tiêu đề quảng cáo'}
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
        </div>
        {!isLoginTab && (
          <div className="form-group">
            <label className="label">Đường dẫn (link)</label>
            <input className="input" placeholder="https://..." value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} />
          </div>
        )}
        <div className="form-group" data-tour="ad-ads-form-order">
          <label className="label">Thứ tự hiển thị</label>
          <input className="input" type="number" min={0} value={form.order} onChange={(e) => setForm({ ...form, order: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
