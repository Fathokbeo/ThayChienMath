import { useEffect, useRef, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { buildStudentReview, ERROR_TAGS, LEVELS, levelOf, type ErrorTag, type Level } from '../lib/feedbackSummary';
import useIsMobile from '../lib/useIsMobile';
import { toast } from './Toast';
import { savePdf } from '../lib/native';

// Mục "Nhận xét" ở trang chi tiết bài tập: bản NHẬN XÉT GỬI PHỤ HUYNH. Phần đầu theo mẫu báo cáo của thầy:
// băng tiêu đề + ô lớp, 4 ô số liệu, thanh phổ điểm; dưới là nhận xét từng học sinh (LÀM TỐT – CẦN SỬA – GỢI Ý + nhãn lỗi).
// Mức tính theo tỉ lệ trên thang của bài (thang 10: Tốt 8–10, Khá 6,5–7,75, Đạt 5–6,25, Chưa đạt dưới 5).
// Tải được ra file PDF A4, chân trang "Nhận xét lớp X · Trang n/N", không cắt ngang dòng học sinh.
// Trang dùng thử (không có lớp) truyền brand trung tính; chân trang/tên file dùng tên đề thay cho lớp.

// color: chữ; bar: mảng màu trên thanh (phải phân biệt được khi đứng cạnh nhau ở thanh phổ điểm)
const LEVEL_COLOR: Record<Level['key'], { color: string; bar: string }> = {
  good: { color: '#15803D', bar: '#16A34A' },
  fair: { color: '#1D4ED8', bar: '#3B82F6' },
  pass: { color: '#B45309', bar: '#F59E0B' },
  low: { color: '#DC2626', bar: '#EF4444' },
};
const TAG_COLOR: Record<ErrorTag, { color: string; bg: string }> = {
  TT: { color: '#1D4ED8', bg: '#DBEAFE' },
  KT: { color: '#B91C1C', bg: '#FEE2E2' },
  LL: { color: '#6D28D9', bg: '#EDE9FE' },
  YC: { color: '#92400E', bg: '#FEF3C7' },
  DK: { color: '#166534', bg: '#DCFCE7' },
  BT: { color: '#475569', bg: '#E2E8F0' },
};
const BLOCKS = [
  { key: 'good', label: 'Làm tốt', color: '#3A7D5C' },
  { key: 'fix', label: 'Cần sửa', color: '#B04A2A' },
  { key: 'tip', label: 'Gợi ý', color: '#1F5C68' },
] as const;

const fmt = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
// Ngưỡng mức theo thang của bài, làm tròn 0,25
const at = (ratio: number, max: number) => Math.round(ratio * max * 4) / 4;
const TAG_SHORT: Record<ErrorTag, string> = Object.fromEntries(ERROR_TAGS.map((t) => [t.key, t.short])) as Record<ErrorTag, string>;

// "Lớp 6A" → "6A" (ô LỚP và chân trang đã có chữ "lớp")
const classShort = (t: any) => String(t || '').replace(/^\s*lớp\s+/i, '').trim();
const testDate = (hw: any): Date | null => {
  const d = hw.due_date || hw.created_at;
  return d ? new Date(d) : null;
};
const schoolYear = (d: Date) => { const y = d.getFullYear(); return d.getMonth() >= 7 ? `${y}–${y + 1}` : `${y - 1}–${y}`; };
const dmy = (d: Date, sep: string) => [d.getDate(), d.getMonth() + 1].map((x) => String(x).padStart(2, '0')).concat(String(d.getFullYear())).join(sep);

function levelRanges(max: number) {
  const step = max === 10 ? 0.25 : 0.01;
  return LEVELS.map((l, i) => {
    if (i === 0) return `${l.label} (${fmt(at(l.min, max))}–${fmt(max)})`;
    if (l.min === 0) return `${l.label} (dưới ${fmt(at(LEVELS[i - 1].min, max))})`;
    return `${l.label} (${fmt(at(l.min, max))}–${fmt(at(LEVELS[i - 1].min, max) - step)})`;
  });
}

function TagChip({ tag }: { tag: ErrorTag }) {
  return <span style={{ fontSize: '0.68rem', fontWeight: 700, borderRadius: 5, padding: '1px 6px', color: TAG_COLOR[tag].color, background: TAG_COLOR[tag].bg }}>{TAG_SHORT[tag]}</span>;
}

// Tiêu đề mục có vạch màu bên trái
function SectionTitle({ children }: { children: React.ReactNode }) {
  return <div style={{ borderLeft: '5px solid #16A34A', paddingLeft: 10, fontWeight: 800, fontSize: '1.05rem', lineHeight: 1.35 }}>{children}</div>;
}

// Bỏ dấu tiếng Việt + ký tự lạ để đặt tên file
const slug = (t: unknown) => String(t || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
  .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

// Có lớp: "Nhan_xet_gui_phu_huynh_9A1_03-12-2026.pdf"; không có lớp (trang dùng thử): "Nhan_xet_<ten_de>_03-12-2026.pdf"
function pdfFileName(hw: any) {
  const d = testDate(hw) || new Date();
  if (!classShort(hw.class_title)) return `Nhan_xet_${slug(hw.title) || 'bai_kiem_tra'}_${dmy(d, '-')}.pdf`;
  const cls = slug(classShort(hw.class_title)) || 'lop';
  return `Nhan_xet_gui_phu_huynh_${cls}_${dmy(d, '-')}.pdf`;
}

// Nhãn chân trang PDF: có lớp → "Nhận xét lớp X"; không có lớp → "Nhận xét · <tên đề>"
function footerLabel(hw: { class_title?: unknown; title?: unknown }) {
  const cls = classShort(hw.class_title);
  return cls ? `Nhận xét lớp ${cls}` : `Nhận xét · ${String(hw.title || '').trim()}`.replace(/ · $/, '');
}

// Chụp bản nhận xét thành ảnh rồi chia trang A4; chỉ ngắt trang ở ranh giới đánh dấu data-pdf-break
// (không cắt đôi một dòng học sinh). Chân trang vẽ bằng canvas để giữ đúng dấu tiếng Việt.
async function exportPdf(node: HTMLElement, filename: string, footerLabel: string) {
  const [{ toCanvas }, { jsPDF }] = await Promise.all([import('html-to-image'), import('jspdf')]);
  const canvas = await toCanvas(node, { pixelRatio: 2, backgroundColor: '#ffffff' });
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const margin = 8;
  const footerH = 8;
  const imgW = 210 - margin * 2;
  const pxPerMm = canvas.width / imgW;
  const pageHpx = Math.floor((297 - margin * 2 - footerH) * pxPerMm);
  const ratio = canvas.width / node.offsetWidth;
  const top = node.getBoundingClientRect().top;
  const cuts = Array.from(node.querySelectorAll('[data-pdf-break]'))
    .map((el) => Math.round((el.getBoundingClientRect().bottom - top) * ratio));

  const pages: [number, number][] = [];
  let y = 0;
  while (y < canvas.height - 2) {
    let end = Math.min(y + pageHpx, canvas.height);
    if (end < canvas.height) {
      const fit = cuts.filter((c) => c > y + 20 && c <= end);
      if (fit.length) end = fit[fit.length - 1];
    }
    pages.push([y, end]);
    y = end;
  }

  const font = getComputedStyle(node).fontFamily || 'sans-serif';
  pages.forEach(([from, to], i) => {
    const slice = document.createElement('canvas');
    slice.width = canvas.width;
    slice.height = to - from;
    slice.getContext('2d')!.drawImage(canvas, 0, from, canvas.width, to - from, 0, 0, canvas.width, to - from);
    if (i) pdf.addPage();
    pdf.addImage(slice.toDataURL('image/jpeg', 0.92), 'JPEG', margin, margin, imgW, (to - from) / pxPerMm);

    const foot = document.createElement('canvas');
    foot.width = canvas.width;
    foot.height = Math.round(6 * pxPerMm);
    const ctx = foot.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, foot.width, foot.height);
    ctx.fillStyle = '#86868B';
    ctx.font = `${Math.round(3 * pxPerMm)}px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${footerLabel} · Trang ${i + 1}/${pages.length}`, foot.width / 2, foot.height / 2);
    pdf.addImage(foot.toDataURL('image/jpeg', 0.92), 'JPEG', margin, 297 - margin - 6, imgW, 6);
  });
  await savePdf(pdf, filename); // web: tải về; app: mở bảng Chia sẻ
}

type CardProps = {
  hw: any;
  roster: any[];
  isMobile: boolean;
  forPdf?: boolean;
  downloading?: boolean;
  onDownload?: () => void;
  brand: string;
  emptyText: string;
};

function ReportCard({ hw, roster, isMobile, forPdf = false, downloading = false, onDownload, brand, emptyText }: CardProps) {
  const max = hw.max_score > 0 ? hw.max_score : 10;
  const date = testDate(hw);
  const ranges = levelRanges(max);
  const rows = roster.map((s) => ({ s, review: buildStudentReview(s, hw) }));
  const meta = [
    hw.title,
    date ? `Ngày ${dmy(date, '/')}` : '',
    `Điểm tối đa ${fmt(max)}`,
  ].filter(Boolean).join(' · ');
  // Số liệu cả lớp (chỉ tính bài đã có điểm)
  const scores = rows.flatMap(({ review }) => (review.kind === 'graded' ? [review.score] : []));
  const n = scores.length;
  const missing = rows.filter(({ review }) => review.kind === 'missing').length;
  const pending = rows.length - n - missing;
  const best = n ? Math.max(...scores) : 0;
  const bestCount = scores.filter((x) => x === best).length;
  const highCount = scores.filter((x) => levelOf(x / max).key === 'good').length;
  const levelCounts = LEVELS.map((l) => scores.filter((x) => levelOf(x / max).key === l.key).length);
  const tiles = [
    { label: 'Có kết quả', value: `${n}/${rows.length}`, color: '#1E3A8A',
      sub: [missing ? `${missing} HS không có bài` : '', pending ? `${pending} HS chưa chấm` : ''].filter(Boolean).join(' · ') || 'Đủ cả lớp' },
    { label: 'Điểm trung bình', value: n ? fmt(scores.reduce((a, b) => a + b, 0) / n) : '–', color: '#1D4ED8', sub: `trên thang ${fmt(max)}` },
    { label: 'Điểm cao nhất', value: n ? fmt(best) : '–', color: '#15803D', sub: n ? `${bestCount} HS đạt mức này` : 'Chưa có điểm' },
    { label: `Từ ${fmt(at(LEVELS[0].min, max))} điểm trở lên`, value: `${highCount} HS`, color: '#B45309', sub: n ? `${Math.round((highCount / n) * 100)}% HS có điểm` : 'Chưa có điểm' },
  ];
  const cols = '40px minmax(140px, 1.1fr) minmax(118px, 0.8fr) minmax(0, 2.9fr)';

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden', ...(forPdf ? { boxShadow: 'none', borderRadius: 0 } : {}) }}>
      {/* Băng tiêu đề */}
      <div data-pdf-break style={{ background: 'linear-gradient(120deg, #1E3A8A, #2563EB)', color: 'white', padding: isMobile ? '1rem 1.1rem' : '1.25rem 1.5rem', display: 'flex', alignItems: 'center', gap: 16, borderRadius: forPdf ? 16 : 0 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '0.72rem', letterSpacing: '0.14em', textTransform: 'uppercase', opacity: 0.85, fontWeight: 700 }}>
            ✓ {brand} · Năm học {schoolYear(date || new Date())} · Môn Toán
          </div>
          <div style={{ fontSize: isMobile ? '1.25rem' : '1.6rem', fontWeight: 800, margin: '4px 0 2px' }}>{hw.time_limit_minutes ? `Kết quả kiểm tra ${hw.time_limit_minutes} phút` : 'Kết quả bài kiểm tra'}</div>
          <div style={{ fontSize: '0.85rem', opacity: 0.92, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: forPdf || isMobile ? 'normal' : 'nowrap' }}>{meta}</div>
        </div>
        <div style={{ flexShrink: 0, maxWidth: '40%', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}>
          {hw.class_title && (
            <div style={{ background: 'white', color: '#1E3A8A', borderRadius: 12, padding: '0.4rem 1.1rem', textAlign: 'center', minWidth: 0, maxWidth: '100%' }}>
              <div style={{ fontSize: '0.66rem', letterSpacing: '0.14em', fontWeight: 700, opacity: 0.85 }}>LỚP</div>
              <div style={{ fontSize: isMobile ? '1.05rem' : '1.35rem', fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{classShort(hw.class_title)}</div>
            </div>
          )}
          {!forPdf && onDownload && (
            <button className="btn btn-sm" onClick={onDownload} disabled={downloading} title="Tải bản nhận xét gửi phụ huynh (PDF)"
              style={{ background: 'white', color: '#1E3A8A', border: 'none', fontWeight: 700 }}>
              {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} {downloading ? 'Đang tạo...' : 'Tải PDF'}
            </button>
          )}
        </div>
      </div>

      <div style={{ padding: isMobile ? '1rem' : '1.25rem 1.5rem', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {rows.length > 0 && (
          <>
            <div data-pdf-break style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, minmax(0, 1fr))', gap: 12 }}>
              {tiles.map((t) => (
                <div key={t.label} style={{ background: '#F1F5FB', borderTop: `4px solid ${t.color}`, borderRadius: 12, padding: '0.6rem 0.9rem 0.7rem', minWidth: 0 }}>
                  <div style={{ fontSize: '0.78rem', color: '#515154' }}>{t.label}</div>
                  <div style={{ fontSize: isMobile ? '1.45rem' : '1.75rem', fontWeight: 800, lineHeight: 1.2, color: t.color }}>{t.value}</div>
                  <div style={{ fontSize: '0.74rem', color: '#6E6E73' }}>{t.sub}</div>
                </div>
              ))}
            </div>
            <div data-pdf-break style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
              <SectionTitle>Phổ điểm</SectionTitle>
              <div style={{ display: 'flex', gap: 2, height: 12, borderRadius: 99, overflow: 'hidden', background: '#EDEDF0' }}>
                {LEVELS.map((l, i) => levelCounts[i] > 0 && <div key={l.key} style={{ flex: levelCounts[i], background: LEVEL_COLOR[l.key].bar }} />)}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 20px', fontSize: '0.82rem' }}>
                {LEVELS.map((l, i) => (
                  <span key={l.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap', color: LEVEL_COLOR[l.key].color }}>
                    <span style={{ width: 9, height: 9, borderRadius: 99, background: LEVEL_COLOR[l.key].bar }} />{ranges[i]} <strong>{levelCounts[i]} HS</strong>
                  </span>
                ))}
              </div>
            </div>
          </>
        )}

        <div data-pdf-break style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
          <SectionTitle>Nhận xét từng học sinh</SectionTitle>
          <div style={{ fontSize: '0.78rem', color: '#515154', display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center' }}>
            <strong>Nhãn lỗi:</strong>
            {ERROR_TAGS.map((t) => <span key={t.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><TagChip tag={t.key} />{t.label}</span>)}
          </div>
        </div>

        <div style={{ borderBottom: '1px solid #E2E8F0' }}>
          {!isMobile && (
            <div data-pdf-break style={{ display: 'grid', gridTemplateColumns: cols, gap: 12, padding: '0.6rem 1rem', background: '#1E3A8A', fontSize: '0.72rem', fontWeight: 700, color: 'white', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
              <span>STT</span><span>Họ và tên</span><span>Điểm</span><span>Nhận xét</span>
            </div>
          )}
          {rows.map(({ s, review }, i) => {
            const graded = review.kind === 'graded';
            const level = graded ? levelOf(review.score / max) : null;
            const c = level ? LEVEL_COLOR[level.key] : null;
            const nameCell = (
              <div style={{ minWidth: 0 }}>
                <strong style={{ fontSize: '0.92rem' }}>{s.full_name}</strong>
                {level && (
                  <div style={{ fontSize: '0.78rem', fontWeight: 600, color: c!.color }}>{level.label}</div>
                )}
              </div>
            );
            const scoreCell = graded ? (
              <div>
                <div style={{ fontSize: '1.55rem', fontWeight: 800, lineHeight: 1.1, color: c!.color }}>{fmt(review.score)}</div>
                <div style={{ height: 5, background: '#EDEDF0', borderRadius: 99, overflow: 'hidden', margin: '5px 0 7px' }}>
                  <div style={{ width: `${Math.min(100, (review.score / max) * 100)}%`, height: '100%', background: c!.bar, borderRadius: 99 }} />
                </div>
                {review.tags.length > 0 && (
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {review.tags.map((t) => <TagChip key={t} tag={t} />)}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#A1A1A6' }}>–</div>
            );
            const comment = graded ? (
              review.customFeedback ? (
                <div style={{ fontSize: '0.84rem', lineHeight: 1.5, color: '#2C2C2E', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {review.customFeedback}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {BLOCKS.map((b) => (
                    <div key={b.key} style={{ display: 'grid', gridTemplateColumns: '68px minmax(0, 1fr)', gap: 8, alignItems: 'baseline' }}>
                      <span style={{ fontSize: '0.66rem', fontWeight: 800, letterSpacing: '0.08em', color: b.color, textTransform: 'uppercase' }}>{b.label}</span>
                      <span style={{ fontSize: '0.84rem', lineHeight: 1.5, color: '#2C2C2E' }}>{review[b.key]}</span>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div style={{ fontSize: '0.86rem', color: '#86868B' }}>{review.text}</div>
            );
            return isMobile ? (
              <div key={s.student_id} data-pdf-break style={{ padding: '0.8rem 0.9rem', borderTop: i ? '1px solid #E2E8F0' : 'none' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 8 }}>
                  <span style={{ fontSize: '0.78rem', color: '#86868B', width: 20, paddingTop: 2 }}>{i + 1}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>{nameCell}</div>
                  <div style={{ width: 100 }}>{scoreCell}</div>
                </div>
                {comment}
              </div>
            ) : (
              <div key={s.student_id} data-pdf-break style={{ display: 'grid', gridTemplateColumns: cols, gap: 12, alignItems: 'start', padding: '0.7rem 1rem', borderTop: '1px solid #E2E8F0' }}>
                <span style={{ fontSize: '0.85rem', color: '#86868B' }}>{i + 1}</span>
                {nameCell}
                {scoreCell}
                {comment}
              </div>
            );
          })}
          {rows.length === 0 && <div style={{ padding: '1.5rem', textAlign: 'center', color: '#86868B' }}>{emptyText}</div>}
        </div>
      </div>
    </div>
  );
}

type ReportProps = {
  hw: any;
  roster: any[];
  /** Chữ ở băng tiêu đề (mặc định tên trung tâm) */
  brand?: string;
  /** Dòng hiện khi danh sách trống */
  emptyText?: string;
};

export default function HomeworkReport({ hw, roster, brand = 'Trạm Toán Aplus', emptyText = 'Lớp chưa có học sinh' }: ReportProps) {
  const isMobile = useIsMobile();
  const [exporting, setExporting] = useState(false);
  const pdfRef = useRef<HTMLDivElement>(null);

  // Bấm "Tải PDF" → dựng 1 bản ẩn ngoài màn hình (bố cục máy tính, rộng cố định) rồi chụp bản đó
  useEffect(() => {
    if (!exporting) return;
    let cancelled = false;
    // Hủy khung hình đã hẹn nếu effect bị dọn trước khi chạy (StrictMode chạy effect 2 lần ở bản dev)
    const frame = requestAnimationFrame(async () => {
      try {
        if (!pdfRef.current) throw new Error('no node');
        await exportPdf(pdfRef.current, pdfFileName(hw), footerLabel(hw));
        if (!cancelled) toast.success('Đã tải file PDF');
      } catch {
        if (!cancelled) toast.error('Không tạo được file PDF');
      } finally {
        if (!cancelled) setExporting(false);
      }
    });
    return () => { cancelled = true; cancelAnimationFrame(frame); };
  }, [exporting]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <ReportCard hw={hw} roster={roster} isMobile={isMobile} downloading={exporting} onDownload={() => setExporting(true)} brand={brand} emptyText={emptyText} />
      {exporting && (
        <div style={{ position: 'fixed', left: -100000, top: 0, width: 900, pointerEvents: 'none' }} aria-hidden>
          <div ref={pdfRef} style={{ width: 900, background: 'white' }}>
            <ReportCard hw={hw} roster={roster} isMobile={false} forPdf brand={brand} emptyText={emptyText} />
          </div>
        </div>
      )}
    </>
  );
}
