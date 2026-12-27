import { useRef, useState } from 'react';
import { Users, Pencil, Trash2, FileSpreadsheet, Download, Check, X, Plus } from 'lucide-react';
import api from '../../lib/api';
import { saveWorkbook } from '../../lib/native';
import { normalizeVietnamese } from '../../lib/vietnameseName';
import { toast } from '../Toast';
import { errMsg, toastTrialError, type TrialStudent } from './shared';

type Props = { students: TrialStudent[]; onChange: (list: TrialStudent[]) => void; reload: () => void };

// Dòng tiêu đề hay gặp trong file Excel / khi dán danh sách
const isHeader = (s: string) => /^(stt|tt|so thu tu|ho( va)? ten( hoc sinh)?|ten|ten hoc sinh|hoc sinh|danh sach( hoc sinh)?|full ?name|name)$/.test(normalizeVietnamese(s).trim());

// Khung "Danh sách học sinh" của phần dùng thử (chỉ là danh sách tên để trải nghiệm)
export default function TrialStudents({ students, onChange, reload }: Props) {
  const [name, setName] = useState('');
  const [bulk, setBulk] = useState('');
  const [showBulk, setShowBulk] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const addNames = async (names: string[]) => {
    const clean = names.map((n) => n.trim()).filter((n) => n && !isHeader(n));
    if (!clean.length) { toast.error('Chưa có tên nào để thêm'); return false; }
    setBusy(true);
    try {
      const { data } = await api.post<TrialStudent[]>('/trial/students', { names: clean });
      onChange(data);
      toast.success(`Đã thêm ${clean.length} học sinh`);
      return true;
    } catch (e) { toastTrialError(e, 'Không thêm được'); return false; } finally { setBusy(false); }
  };

  const saveEdit = async (s: TrialStudent) => {
    const v = editName.trim();
    if (!v) { toast.error('Tên không được để trống'); return; }
    try {
      const { data } = await api.put<TrialStudent>(`/trial/students/${s.id}`, { full_name: v });
      onChange(students.map((x) => (x.id === s.id ? { ...x, ...data } : x)));
      setEditId(null);
    } catch (e) { toast.error(errMsg(e)); }
  };

  const remove = async (s: TrialStudent) => {
    if (!window.confirm(`Xóa "${s.full_name}" khỏi danh sách? Bài làm đã tải lên của em này cũng bị xóa.`)) return;
    try { await api.delete(`/trial/students/${s.id}`); onChange(students.filter((x) => x.id !== s.id)); reload(); } catch (e) { toast.error(errMsg(e)); }
  };

  const downloadTemplate = async () => {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet([['Họ và tên'], ['Nguyễn Văn An'], ['Trần Thị Bình'], ['Lê Minh Châu']]);
    ws['!cols'] = [{ wch: 28 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Danh sách');
    await saveWorkbook(XLSX, wb, 'Mau danh sach cham thu.xlsx');
  };

  // Đọc cột tên đầu tiên (cột có chữ, bỏ cột STT toàn số), bỏ dòng tiêu đề
  const importExcel = async (file: File) => {
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer());
      const ws = wb.Sheets[wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '' });
      const rows = aoa.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').trim()) : []));
      // Ưu tiên cột có tiêu đề "Họ tên"/"Tên"; không có thì lấy cột đầu tiên chứa chữ
      let col = -1;
      for (const r of rows.slice(0, 10)) {
        const i = r.findIndex((c) => /^(ho( va)? ten( hoc sinh)?|ten|ten hoc sinh|hoc sinh|full ?name|name)$/.test(normalizeVietnamese(c)));
        if (i >= 0) { col = i; break; }
      }
      if (col < 0) {
        const width = Math.max(0, ...rows.map((r) => r.length));
        for (let i = 0; i < width && col < 0; i++) if (rows.some((r) => /[^\d\s.,/-]/.test(r[i] || '') && !isHeader(r[i] || ''))) col = i;
      }
      if (col < 0) { toast.error('Không tìm thấy cột tên trong file'); return; }
      const names = rows.map((r) => r[col] || '').filter((n) => n && !isHeader(n) && !/^\d+$/.test(n));
      if (!names.length) { toast.error('File không có tên nào'); return; }
      await addNames(names);
    } catch {
      toast.error('Không đọc được file. Hãy chọn file Excel (.xlsx, .xls)');
    }
  };

  return (
    <div className="card" data-tour="pg-tb-students" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h3 style={{ margin: 0, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: 8 }}><Users size={18} /> Danh sách học sinh ({students.length})</h3>
      <div style={{ fontSize: '0.8rem', color: '#6E6E73', lineHeight: 1.5, background: '#F5F5F7', borderRadius: 10, padding: '8px 10px' }}>
        Đây chỉ là danh sách tên để bạn trải nghiệm chấm bài — không liên quan tới học sinh hay lớp học của trung tâm.
      </div>

      <form onSubmit={async (e) => { e.preventDefault(); if (await addNames([name])) setName(''); }} style={{ display: 'flex', gap: 8 }}>
        <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Nhập tên học sinh" style={{ flex: 1, minWidth: 0 }} />
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !name.trim()}><Plus size={14} /> Thêm</button>
      </form>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowBulk(!showBulk)}>Dán nhiều dòng</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => fileRef.current?.click()}><FileSpreadsheet size={14} /> Nhập từ Excel</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={downloadTemplate}><Download size={14} /> File mẫu</button>
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importExcel(f); }} />
      </div>

      {showBulk && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <textarea className="input" value={bulk} onChange={(e) => setBulk(e.target.value)} placeholder={'Mỗi dòng một tên, ví dụ:\nNguyễn Văn An\nTrần Thị Bình'} />
          <button type="button" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }} disabled={busy || !bulk.trim()}
            onClick={async () => { if (await addNames(bulk.split(/\r?\n/))) { setBulk(''); setShowBulk(false); } }}>Thêm các tên này</button>
        </div>
      )}

      {!students.length ? <div style={{ color: '#86868B', fontSize: '0.88rem' }}>Chưa có học sinh nào.</div> : (
        <div style={{ display: 'flex', flexDirection: 'column', maxHeight: 360, overflowY: 'auto' }}>
          {students.map((s, i) => (
            <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 0', borderBottom: '1px solid #F0F0F3', fontSize: '0.88rem' }}>
              <span style={{ width: 24, color: '#86868B', fontSize: '0.78rem', flexShrink: 0 }}>{i + 1}.</span>
              {editId === s.id ? (
                <form onSubmit={(e) => { e.preventDefault(); saveEdit(s); }} style={{ display: 'flex', gap: 4, flex: 1, minWidth: 0 }}>
                  <input className="input" value={editName} maxLength={80} autoFocus onChange={(e) => setEditName(e.target.value)} style={{ flex: 1, minWidth: 0, minHeight: 32 }} />
                  <button type="submit" className="btn btn-primary btn-sm" aria-label="Lưu tên"><Check size={14} /></button>
                  <button type="button" className="btn btn-ghost btn-sm" aria-label="Hủy" onClick={() => setEditId(null)}><X size={14} /></button>
                </form>
              ) : (
                <>
                  <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{s.full_name}</span>
                  <button type="button" className="btn btn-ghost btn-sm" aria-label={`Sửa tên ${s.full_name}`} onClick={() => { setEditId(s.id); setEditName(s.full_name); }}><Pencil size={13} /></button>
                  <button type="button" className="btn btn-ghost btn-sm" style={{ color: '#B04A2A' }} aria-label={`Xóa ${s.full_name}`} onClick={() => remove(s)}><Trash2 size={13} /></button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
