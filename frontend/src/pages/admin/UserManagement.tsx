import { useState, useEffect } from 'react';
import api from '../../lib/api';
import Modal from '../../components/Modal';
import { toast } from '../../components/Toast';
import { Plus, Edit, Trash2, Search, UserCheck, UserX, Eye, EyeOff, Crown, X } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { fmtDate } from '../../lib/payments';

interface ClassRef { id: number; title: string; course_title: string | null; }
interface User {
  id: number;
  username: string;
  email?: string | null;
  full_name: string;
  parent_phone: string;
  role: string;
  active: number;
  created_at: string;
  plain_password: string | null;
  vip_until?: string | null;
  vip_word_quota?: number | null;
  classes?: ClassRef[];
  children?: { id: number; username: string; full_name: string }[]; // phụ huynh: các con đang theo dõi
}

function isoToVnDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(d);
}

function isVipActive(u: Pick<User, 'vip_until'>): boolean {
  return !!u.vip_until && new Date(u.vip_until).getTime() > Date.now();
}

export default function UserManagement() {
  const [users, setUsers] = useState<User[]>([]);
  const [filtered, setFiltered] = useState<User[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [classFilter, setClassFilter] = useState('all');
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({ username: '', password: '', full_name: '', parent_phone: '', role: 'student', vip_until: '', vip_word_quota: '0' });
  const [searchParams] = useSearchParams();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [showPw, setShowPw] = useState(false);
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const [expandedClasses, setExpandedClasses] = useState<Set<number>>(new Set());

  const toggleClasses = (id: number) => {
    setExpandedClasses((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  useEffect(() => {
    const r = searchParams.get('role');
    if (r) setRoleFilter(r);
    fetchUsers();
    api.get('/admin/classes').then((r) => setClasses(r.data)).catch(() => {});
  }, []);

  useEffect(() => {
    let f = users;
    // Tài khoản phụ huynh (tự tạo cùng học sinh) chỉ hiện khi chọn lọc "Phụ huynh" để danh sách gọn
    f = roleFilter === 'all' ? f.filter((u) => u.role !== 'parent' && u.role !== 'guest') : f.filter((u) => u.role === roleFilter);
    // Chia học sinh theo lớp: chọn 1 lớp → chỉ hiện học sinh của lớp đó (thuận tiện xóa/thao tác hàng loạt)
    if (classFilter !== 'all') f = f.filter((u) => u.classes?.some((c) => String(c.id) === classFilter));
    if (search) f = f.filter((u) => u.full_name.toLowerCase().includes(search.toLowerCase()) || u.username.toLowerCase().includes(search.toLowerCase()));
    setFiltered(f);
    setSelected(new Set()); // reset selection khi đổi filter
  }, [users, search, roleFilter, classFilter]);

  // Lọc theo lớp chỉ áp dụng cho học sinh → khi chọn lớp, tự bỏ lọc vai trò khác học sinh
  useEffect(() => {
    if (classFilter !== 'all' && roleFilter === 'teacher') setRoleFilter('all');
  }, [classFilter]);

  const fetchUsers = async () => {
    const { data } = await api.get('/admin/users');
    setUsers(data);
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ username: '', password: '', full_name: '', parent_phone: '', role: 'student', vip_until: '', vip_word_quota: '0' });
    setModal(true);
  };

  const openEdit = (u: User) => {
    setEditing(u);
    setForm({
      username: u.username, password: '', full_name: u.full_name, parent_phone: u.parent_phone || '', role: u.role,
      vip_until: isoToVnDate(u.vip_until),
      vip_word_quota: String(u.vip_word_quota ?? 0),
    });
    setModal(true);
  };

  // Khách tự đăng ký (có email) ↔ giáo viên: chỉ các tài khoản này mới đổi được vai trò
  const canChangeRole = !!editing?.email && (editing.role === 'guest' || editing.role === 'teacher');

  const handleSave = async () => {
    if (!form.full_name || (!editing && (!form.username || !form.password))) {
      toast.error('Vui lòng điền đầy đủ thông tin');
      return;
    }
    const newRole = editing && canChangeRole && form.role !== editing.role ? form.role : null;
    if (newRole && !confirm(newRole === 'teacher'
      ? `Cấp quyền GIÁO VIÊN cho "${editing!.full_name}" (${editing!.email})?\nTài khoản này sẽ vào được trang giáo viên: chấm bài không giới hạn lượt, đăng đề thi, tạo khóa học, xem danh sách học sinh của trung tâm (kèm số điện thoại phụ huynh).`
      : `Chuyển "${editing!.full_name}" (${editing!.email}) về tài khoản KHÁCH?\nTài khoản này sẽ không vào được trang giáo viên nữa.`)) return;
    setLoading(true);
    try {
      if (editing) {
        if (newRole) await api.put(`/admin/users/${editing.id}/role`, { role: newRole });
        const payload: any = { full_name: form.full_name, parent_phone: form.parent_phone };
        if (form.password) payload.password = form.password;
        await api.put(`/admin/users/${editing.id}`, payload);
        const origDate = isoToVnDate(editing.vip_until);
        const origQuota = String(editing.vip_word_quota ?? 0);
        if (form.vip_until !== origDate || form.vip_word_quota !== origQuota) {
          await api.put(`/admin/users/${editing.id}/vip`, {
            vip_until: form.vip_until || null,
            vip_word_quota: Math.max(0, Number(form.vip_word_quota) || 0),
          });
        }
        toast.success('Đã cập nhật tài khoản');
      } else {
        await api.post('/admin/users', {
          username: form.username, password: form.password, full_name: form.full_name,
          parent_phone: form.parent_phone, role: form.role,
        });
        toast.success('Đã tạo tài khoản');
      }
      setModal(false);
      fetchUsers();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Có lỗi xảy ra');
    } finally {
      setLoading(false);
    }
  };

  const toggleActive = async (u: User) => {
    await api.put(`/admin/users/${u.id}`, { active: !u.active });
    toast.success(u.active ? 'Đã vô hiệu hóa' : 'Đã kích hoạt');
    fetchUsers();
  };

  const deleteUser = async (u: User) => {
    if (!confirm(`Xóa VĨNH VIỄN tài khoản "${u.full_name}"?\nToàn bộ dữ liệu liên quan sẽ bị xóa và không thể khôi phục.`)) return;
    try {
      await api.delete(`/admin/users/${u.id}`);
      toast.success('Đã xóa vĩnh viễn');
      fetchUsers();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi');
    }
  };

  const bulkDelete = async () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (!confirm(`Xóa VĨNH VIỄN ${ids.length} tài khoản đã chọn?\nToàn bộ dữ liệu liên quan sẽ bị xóa và không thể khôi phục.`)) return;
    try {
      const { data } = await api.post('/admin/users/bulk-delete', { ids });
      toast.success(data.message || `Đã xóa ${ids.length} tài khoản`);
      setSelected(new Set());
      fetchUsers();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi');
    }
  };

  const toggleSelect = (id: number) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelected(next);
  };

  const toggleSelectAll = () => {
    if (selected.size === filtered.length) setSelected(new Set());
    else setSelected(new Set(filtered.map((u) => u.id)));
  };

  const toggleReveal = (id: number) => {
    const next = new Set(revealed);
    next.has(id) ? next.delete(id) : next.add(id);
    setRevealed(next);
  };

  const roleLabels: any = { admin: 'Admin', teacher: 'Giáo viên', student: 'Học sinh', parent: 'Phụ huynh', guest: 'Khách' };
  const roleBadge: any = { admin: 'badge-red', teacher: 'badge-blue', student: 'badge-green', parent: 'badge-purple', guest: 'badge-gray' };

  const allChecked = filtered.length > 0 && selected.size === filtered.length;

  return (
    <div className="fade-in">
      <div className="page-head">
        <h1 className="page-title" style={{ margin: 0 }}>Quản lý tài khoản</h1>
        <button className="btn btn-primary" data-tour="ad-user-create" onClick={openCreate}>
          <Plus size={16} /> Tạo tài khoản
        </button>
      </div>

      {/* Filters */}
      <div data-tour="ad-user-filters" style={{ display: 'flex', gap: 12, marginBottom: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 200 }}>
          <Search size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#86868B' }} />
          <input className="input" style={{ paddingLeft: 32 }} placeholder="Tìm kiếm..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="input" style={{ width: 'auto', minWidth: 140 }} value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
          <option value="all">Giáo viên & học sinh</option>
          <option value="teacher">Giáo viên</option>
          <option value="student">Học sinh</option>
          <option value="parent">Phụ huynh</option>
          <option value="guest">Khách (tự đăng ký)</option>
        </select>
        <select className="input" style={{ width: 'auto', minWidth: 160, maxWidth: 260 }} value={classFilter} onChange={(e) => setClassFilter(e.target.value)} title="Lọc học sinh theo lớp">
          <option value="all">Tất cả lớp</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>{c.course_title ? `${c.course_title} · ` : ''}{c.title}</option>
          ))}
        </select>
        <button className="btn btn-outline btn-sm" data-tour="ad-user-showpw" onClick={() => setShowPw(!showPw)} title={showPw ? 'Ẩn tất cả mật khẩu' : 'Hiện tất cả mật khẩu'}>
          {showPw ? <EyeOff size={15} /> : <Eye size={15} />} {showPw ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
        </button>
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#E4EFF1', border: '1px solid #CFE2E6', borderRadius: 10, padding: '0.6rem 1rem', marginBottom: '1rem' }}>
          <span style={{ fontSize: '0.88rem', color: '#1F5C68', fontWeight: 600 }}>Đã chọn {selected.size} tài khoản</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set())}>Bỏ chọn</button>
            <button className="btn btn-primary btn-sm" style={{ background: '#B04A2A' }} onClick={bulkDelete}>
              <Trash2 size={14} /> Xóa {selected.size} tài khoản
            </button>
          </div>
        </div>
      )}

      <div className="table-wrap table-cards tc-pick" data-tour="ad-user-table">
        <table>
          <thead>
            <tr>
              <th className="tc-all" style={{ width: 40 }}>
                <input type="checkbox" checked={allChecked} onChange={toggleSelectAll} aria-label="Chọn tất cả tài khoản" style={{ cursor: 'pointer', width: 16, height: 16 }} />
              </th>
              <th>Họ tên</th>
              <th>Tên đăng nhập</th>
              <th>Mật khẩu</th>
              <th>Số điện thoại</th>
              <th>Vai trò</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((u) => {
              const isRevealed = showPw || revealed.has(u.id);
              return (
              <tr key={u.id} style={selected.has(u.id) ? { background: '#F2F7F8' } : undefined}>
                <td className="tc-check">
                  <input type="checkbox" checked={selected.has(u.id)} onChange={() => toggleSelect(u.id)} aria-label={`Chọn ${u.full_name}`} style={{ cursor: 'pointer', width: 16, height: 16 }} />
                </td>
                <td className="tc-l">
                  {u.role === 'student' ? (
                    <>
                      <strong
                        style={{ cursor: 'pointer' }}
                        title={expandedClasses.has(u.id) ? 'Ẩn danh sách lớp' : 'Xem danh sách lớp'}
                        onClick={() => toggleClasses(u.id)}
                      >
                        {u.full_name}
                      </strong>
                      {isVipActive(u) && (
                        <span className="vip-badge" style={{ marginLeft: 6 }} title={`VIP đến ${fmtDate(u.vip_until)} · ${u.vip_word_quota ?? 0} lượt Word`}>
                          <Crown size={10} /> VIP
                        </span>
                      )}
                      {expandedClasses.has(u.id) && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                          {u.classes && u.classes.length > 0 ? u.classes.map((c) => (
                            <span key={c.id} className="badge badge-blue" style={{ fontSize: '0.68rem' }}>
                              {c.course_title ? `${c.course_title} · ` : ''}{c.title}
                            </span>
                          )) : <span className="badge badge-gray" style={{ fontSize: '0.68rem' }}>Chưa có lớp</span>}
                        </div>
                      )}
                    </>
                  ) : u.role === 'parent' ? (
                    <>
                      <strong>{u.full_name}</strong>
                      {isVipActive(u) && (
                        <span className="vip-badge" style={{ marginLeft: 6 }} title={`VIP đến ${fmtDate(u.vip_until)} · ${u.vip_word_quota ?? 0} lượt Word`}>
                          <Crown size={10} /> VIP
                        </span>
                      )}
                      <div style={{ fontSize: '0.76rem', color: '#86868B', marginTop: 2 }}>
                        Đăng nhập mục Phụ huynh bằng: {(u.children || []).map((c) => c.username).join(', ') || '—'}
                      </div>
                    </>
                  ) : u.role === 'guest' ? (
                    <>
                      <strong>{u.full_name}</strong>
                      {isVipActive(u) && (
                        <span className="vip-badge" style={{ marginLeft: 6 }} title={`VIP đến ${fmtDate(u.vip_until)} · ${u.vip_word_quota ?? 0} lượt Word`}>
                          <Crown size={10} /> VIP
                        </span>
                      )}
                      {(u as any).google ? <span className="badge badge-blue" style={{ fontSize: '0.66rem', marginLeft: 6 }}>Google</span> : null}
                    </>
                  ) : (
                    <>
                      <strong>{u.full_name}</strong>
                      {isVipActive(u) && (
                        <span className="vip-badge" style={{ marginLeft: 6 }} title={`VIP đến ${fmtDate(u.vip_until)} · ${u.vip_word_quota ?? 0} lượt Word`}>
                          <Crown size={10} /> VIP
                        </span>
                      )}
                    </>
                  )}
                </td>
                <td className="tc-body" style={{ color: '#6E6E73', fontFamily: 'monospace' }}>{u.username}</td>
                <td className={u.plain_password ? 'tc-body' : 'tc-hide'} data-label="Mật khẩu" style={{ fontFamily: 'monospace', color: '#515154' }}>
                  {u.plain_password ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span>{isRevealed ? u.plain_password : '••••••'}</span>
                      {!showPw && (
                        <button className="btn btn-ghost btn-sm btn-icon" style={{ padding: 2 }} onClick={() => toggleReveal(u.id)} title={isRevealed ? 'Ẩn' : 'Hiện'}>
                          {isRevealed ? <EyeOff size={13} /> : <Eye size={13} />}
                        </button>
                      )}
                    </span>
                  ) : <span style={{ color: '#AEAEB2' }}>—</span>}
                </td>
                <td className={u.parent_phone ? 'tc-body' : 'tc-hide'} data-label="SĐT" style={{ color: '#6E6E73' }}>{u.parent_phone || '—'}</td>
                <td className="tc-l"><span className={`badge ${roleBadge[u.role]}`}>{roleLabels[u.role]}</span></td>
                <td className={u.active ? 'tc-hide' : 'tc-r'}>
                  <span className={`badge ${u.active ? 'badge-green' : 'badge-gray'}`}>
                    {u.active ? 'Hoạt động' : 'Vô hiệu'}
                  </span>
                </td>
                <td className="tc-r">
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="btn btn-ghost btn-sm btn-icon" title="Sửa" onClick={() => openEdit(u)}><Edit size={14} /></button>
                    <button className="btn btn-ghost btn-sm btn-icon" title={u.active ? 'Vô hiệu hóa' : 'Kích hoạt'} onClick={() => toggleActive(u)}>
                      {u.active ? <UserX size={14} /> : <UserCheck size={14} />}
                    </button>
                    <button className="btn btn-ghost btn-sm btn-icon" title="Xóa vĩnh viễn" style={{ color: '#B04A2A' }} onClick={() => deleteUser(u)}><Trash2 size={14} /></button>
                  </div>
                </td>
              </tr>
            )})}
            {filtered.length === 0 && (
              <tr className="tc-note"><td colSpan={8} style={{ textAlign: 'center', color: '#86868B', padding: '2rem' }}>Không có tài khoản nào</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <Modal guide="/admin/users"
        open={modal}
        onClose={() => setModal(false)}
        title={editing ? 'Chỉnh sửa tài khoản' : 'Tạo tài khoản mới'}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setModal(false)}>Hủy</button>
            <button className="btn btn-primary" onClick={handleSave} disabled={loading}>
              {loading ? 'Đang lưu...' : editing ? 'Cập nhật' : 'Tạo tài khoản'}
            </button>
          </>
        }
      >
        <div className="form-group" data-tour="ad-user-form-name">
          <label className="label">Họ và tên *</label>
          <input className="input" placeholder="Nguyễn Văn A" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
        </div>
        {!editing && (
          <div className="form-group" data-tour="ad-user-form-username">
            <label className="label">Tên đăng nhập *</label>
            <input className="input" placeholder="vd: nguyenvana" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
          </div>
        )}
        <div className="form-group" data-tour="ad-user-form-password">
          <label className="label">{editing ? 'Mật khẩu mới (để trống nếu không đổi)' : 'Mật khẩu *'}</label>
          <input className="input" type="text" placeholder="Mật khẩu" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </div>
        <div className="form-group" data-tour="ad-user-form-phone">
          <label className="label">Số điện thoại</label>
          <input className="input" type="tel" placeholder="vd: 0912 345 678" value={form.parent_phone} onChange={(e) => setForm({ ...form, parent_phone: e.target.value })} />
        </div>
        {editing && (
          <div className="form-group" style={{ background: '#FFFCF8', border: '1px solid #F0E6DA', borderRadius: 12, padding: '12px 14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: '0.9rem', color: '#8A4B2A', marginBottom: 10 }}>
              <Crown size={15} /> Gói VIP & lượt tải Word
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label className="form-field">
                <span>VIP đến ngày</span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input className="input" type="date" value={form.vip_until} onChange={(e) => setForm({ ...form, vip_until: e.target.value })} />
                  {form.vip_until && (
                    <button type="button" className="btn btn-ghost btn-sm btn-icon" title="Xóa hạn VIP" onClick={() => setForm({ ...form, vip_until: '' })}>
                      <X size={14} />
                    </button>
                  )}
                </div>
              </label>
              <label className="form-field">
                <span>Lượt tải Word còn lại</span>
                <input className="input" inputMode="numeric" value={form.vip_word_quota}
                  onChange={(e) => setForm({ ...form, vip_word_quota: e.target.value.replace(/\D/g, '') })} />
              </label>
            </div>
          </div>
        )}
        {canChangeRole && (
          <div className="form-group">
            <label className="label" htmlFor="user-role">Vai trò</label>
            <select id="user-role" className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="guest">Khách</option>
              <option value="teacher">Giáo viên</option>
            </select>
            <div style={{ fontSize: '0.78rem', color: '#6E6E73', marginTop: 5 }}>Tài khoản: {editing?.email}. Chỉ admin đổi được vai trò.</div>
          </div>
        )}
        {!editing && (
          <div className="form-group" data-tour="ad-user-form-role">
            <label className="label">Vai trò *</label>
            <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="student">Học sinh</option>
              <option value="teacher">Giáo viên</option>
            </select>
          </div>
        )}
      </Modal>
    </div>
  );
}
