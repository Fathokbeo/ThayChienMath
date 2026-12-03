// CHẤM TRÊN BÀI LÀM: giáo viên viết bút đỏ, gõ chữ, đóng dấu "đ" / ✓ / ✗ / điểm (kèm "Bằng chữ") ngay trên
// ảnh bài nộp của học sinh — giống chấm giấy. Khi lưu:
//  - nét chấm dạng vector (marks) để lần sau mở ra sửa tiếp;
//  - ảnh từng trang đã vẽ nét (JPEG) để học sinh / phụ huynh xem từ giờ mở đáp án.
// Toạ độ mọi nét chuẩn hoá theo CHIỀU RỘNG trang (x: 0..1, y: 0..cao/rộng) → không lệch khi phóng to/thu nhỏ.
import { useEffect, useRef, useState } from 'react';
import api from '../lib/api';
import { loadPdfjs } from '../lib/pdfjs';
import { toast } from './Toast';
import { formatScore, scoreToWords } from '../lib/scoreWords';
import { Pen, Type, Check, X, Eraser, Move, Undo2, Redo2, ZoomIn, ZoomOut, Save, Award, Trash2, Loader2, RotateCw } from 'lucide-react';

export type MarkItem =
  | { t: 'pen'; c: string; w: number; p: number[] } // p: x0,y0,x1,y1,...
  | { t: 'text'; c: string; s: number; x: number; y: number; text: string; b?: 1; i?: 1 } // x,y: góc trên trái; i: chữ nghiêng (bút đỏ AI)
  | { t: 'tick' | 'cross'; c: string; s: number; x: number; y: number }; // x,y: tâm
type Pages = MarkItem[][];
type Tool = 'pen' | 'text' | 'd' | 'tick' | 'cross' | 'score' | 'erase' | 'move';
interface PageImg { img: CanvasImageSource; w: number; h: number; src: number } // src: chỉ số file bài nộp gốc
// Bố cục trang do máy chủ tính (xoay ảnh ngang + sắp thứ tự, xem backend services/submissionPdf.js)
interface Layout { order: number[]; rot: number[] }
interface Editing { page: number; idx: number | null; x: number; y: number; s: number; c: string; b?: 1; i?: 1; value: string }

const COLORS = [{ c: '#E0241B', label: 'Đỏ' }, { c: '#1D4ED8', label: 'Xanh' }];
const PEN_SIZES = [0.0025, 0.0042, 0.007];
const TEXT_SIZES = [0.022, 0.03, 0.042];
const SIZE_LABELS = ['Nhỏ', 'Vừa', 'To'];
const FONT = '"Times New Roman", Times, serif';
const LINE = 1.2;
const OUT_MAX_W = 1600; // chiều rộng tối đa ảnh trang lưu lên máy chủ
const MAX_CANVAS_W = 2800; // giới hạn điểm ảnh canvas khi phóng to (tránh tốn bộ nhớ)
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
const isPdf = (url: string) => url.split('?')[0].toLowerCase().endsWith('.pdf');
const r4 = (v: number) => Math.round(v * 10000) / 10000;

// ── Vẽ ──────────────────────────────────────────────────────────────
const fontOf = (it: { s: number; b?: 1; i?: 1 }, k: number) => `${it.i ? 'italic ' : ''}${it.b ? 'bold ' : ''}${it.s * k}px ${FONT}`;

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(text: string, s: number, b?: 1, i?: 1): number {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * s * 0.5;
  measureCtx.font = fontOf({ s, b, i }, 1000);
  return measureCtx.measureText(text).width / 1000;
}
function textBox(it: Extract<MarkItem, { t: 'text' }>) {
  const lines = it.text.split('\n');
  const w = Math.max(...lines.map((l) => textWidth(l, it.s, it.b, it.i)), it.s * 0.4);
  return { x0: it.x, y0: it.y, x1: it.x + w, y1: it.y + lines.length * it.s * LINE };
}

function drawItem(ctx: CanvasRenderingContext2D, it: MarkItem, k: number) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (it.t === 'pen') {
    const p = it.p;
    ctx.strokeStyle = it.c;
    ctx.lineWidth = Math.max(1, it.w * k);
    ctx.beginPath();
    ctx.moveTo(p[0] * k, p[1] * k);
    if (p.length <= 2) ctx.lineTo(p[0] * k + 0.1, p[1] * k + 0.1); // chấm 1 điểm
    // Làm mượt: cong qua trung điểm các đoạn
    for (let i = 2; i < p.length - 2; i += 2) {
      ctx.quadraticCurveTo(p[i] * k, p[i + 1] * k, ((p[i] + p[i + 2]) / 2) * k, ((p[i + 1] + p[i + 3]) / 2) * k);
    }
    if (p.length >= 4) ctx.lineTo(p[p.length - 2] * k, p[p.length - 1] * k);
    ctx.stroke();
  } else if (it.t === 'text') {
    ctx.fillStyle = it.c;
    ctx.font = fontOf(it, k);
    ctx.textBaseline = 'top';
    it.text.split('\n').forEach((line, i) => ctx.fillText(line, it.x * k, (it.y + i * it.s * LINE) * k));
  } else {
    const { x, y, s } = it;
    ctx.strokeStyle = it.c;
    ctx.lineWidth = Math.max(1.5, s * 0.13 * k);
    ctx.beginPath();
    if (it.t === 'tick') {
      ctx.moveTo((x - 0.45 * s) * k, (y + 0.02 * s) * k);
      ctx.lineTo((x - 0.12 * s) * k, (y + 0.38 * s) * k);
      ctx.lineTo((x + 0.5 * s) * k, (y - 0.45 * s) * k);
    } else {
      ctx.moveTo((x - 0.36 * s) * k, (y - 0.36 * s) * k);
      ctx.lineTo((x + 0.36 * s) * k, (y + 0.36 * s) * k);
      ctx.moveTo((x + 0.36 * s) * k, (y - 0.36 * s) * k);
      ctx.lineTo((x - 0.36 * s) * k, (y + 0.36 * s) * k);
    }
    ctx.stroke();
  }
  ctx.restore();
}

// Vẽ 1 trang (ảnh gốc + nét chấm) vào canvas có chiều rộng pxW điểm ảnh
function paintPage(cv: HTMLCanvasElement, pg: PageImg, items: MarkItem[], pxW: number) {
  const pxH = Math.round((pxW * pg.h) / pg.w);
  if (cv.width !== pxW) cv.width = pxW;
  if (cv.height !== pxH) cv.height = pxH;
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, pxW, pxH);
  ctx.drawImage(pg.img, 0, 0, pxW, pxH);
  items.forEach((it) => drawItem(ctx, it, pxW));
}

function pageBlob(pg: PageImg, items: MarkItem[]): Promise<Blob> {
  const w = Math.min(pg.w, OUT_MAX_W);
  const cv = document.createElement('canvas');
  paintPage(cv, pg, items, Math.round(w));
  return new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Không xuất được ảnh trang'))), 'image/jpeg', 0.85));
}

// ── Chạm trúng nét nào ───────────────────────────────────────────────
function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function hits(it: MarkItem, x: number, y: number, tol: number): boolean {
  if (it.t === 'pen') {
    const p = it.p;
    if (p.length <= 2) return Math.hypot(x - p[0], y - p[1]) < it.w / 2 + tol;
    for (let i = 0; i < p.length - 2; i += 2) {
      if (distToSeg(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) < it.w / 2 + tol) return true;
    }
    return false;
  }
  if (it.t === 'text') {
    const b = textBox(it);
    return x > b.x0 - tol && x < b.x1 + tol && y > b.y0 - tol && y < b.y1 + tol;
  }
  return Math.abs(x - it.x) < it.s * 0.55 + tol && Math.abs(y - it.y) < it.s * 0.55 + tol;
}
function topHit(items: MarkItem[], x: number, y: number, tol: number): number {
  for (let i = items.length - 1; i >= 0; i--) if (hits(items[i], x, y, tol)) return i;
  return -1;
}
function shifted(it: MarkItem, dx: number, dy: number): MarkItem {
  if (it.t === 'pen') return { ...it, p: it.p.map((v, i) => r4(v + (i % 2 ? dy : dx))) };
  return { ...it, x: r4(it.x + dx), y: r4(it.y + dy) };
}

// Ngắt dòng theo từ cho vừa maxW (đơn vị chiều rộng trang)
function wrapText(text: string, s: number, maxW: number, b?: 1): string {
  const words = text.split(' ');
  const lines: string[] = [];
  let cur = '';
  words.forEach((w) => {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && textWidth(next, s, b) > maxW) { lines.push(cur); cur = w; } else cur = next;
  });
  if (cur) lines.push(cur);
  return lines.join('\n');
}

// Xoay 1 trang theo chiều kim đồng hồ (90/180/270) → trang mới vẽ trên canvas
function rotatePage(pg: PageImg, deg: number): PageImg {
  const d = ((deg % 360) + 360) % 360;
  if (!d) return pg;
  const side = d === 180 ? { w: pg.w, h: pg.h } : { w: pg.h, h: pg.w };
  const cv = document.createElement('canvas');
  cv.width = side.w; cv.height = side.h;
  const ctx = cv.getContext('2d')!;
  ctx.translate(side.w / 2, side.h / 2);
  ctx.rotate((d * Math.PI) / 180);
  ctx.drawImage(pg.img, -pg.w / 2, -pg.h / 2, pg.w, pg.h);
  return { img: cv, w: side.w, h: side.h, src: pg.src };
}

// Sắp trang theo bố cục: thứ tự file + độ xoay từng file (trang PDF nhiều trang đi liền nhau)
function arrangePages(raw: PageImg[], layout: Layout | null, nFiles: number): PageImg[] {
  if (!layout || layout.order.length !== nFiles) return raw;
  return layout.order.flatMap((src) => raw.filter((p) => p.src === src).map((p) => rotatePage(p, layout.rot[src] || 0)));
}

// ── Nạp ảnh trang bài làm (ảnh chụp / PDF) ──────────────────────────
async function loadPages(urls: string[], objectUrls: string[]): Promise<PageImg[]> {
  const out: PageImg[] = [];
  for (const [src, url] of urls.entries()) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Không tải được bài làm (${res.status})`);
    if (isPdf(url)) {
      const pdfjs: any = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: await res.arrayBuffer() }).promise;
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const vp1 = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(3, OUT_MAX_W / vp1.width) });
        const cv = document.createElement('canvas');
        cv.width = Math.round(viewport.width);
        cv.height = Math.round(viewport.height);
        const ctx = cv.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, cv.width, cv.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        out.push({ img: cv, w: cv.width, h: cv.height, src });
      }
      doc.destroy?.();
    } else {
      // Tải về dạng blob rồi mới vẽ → canvas không bị "nhiễm" khi ảnh ở tên miền khác (bản app)
      const obj = URL.createObjectURL(await res.blob());
      objectUrls.push(obj);
      const img = new Image();
      img.src = obj;
      await img.decode();
      out.push({ img, w: img.naturalWidth, h: img.naturalHeight, src });
    }
  }
  return out;
}

interface Props {
  submissionId: number;
  files: string[]; // URL file bài làm gốc của học sinh
  studentName: string;
  maxScore: number;
  score: string; // điểm đang nhập ở form chấm
  feedback: string;
  onClose: () => void;
  onSaved: (r: { score: number | null; feedback: string | null; marked: boolean }) => void;
  apiBase?: string; // gốc API bài nộp (mặc định '/submissions'; trang chấm thử dùng '/trial/submissions')
}

type Gesture =
  | { kind: 'pen'; page: number; pts: number[] }
  | { kind: 'erase'; page: number; snapped: boolean }
  | { kind: 'drag'; page: number; idx: number; last: { x: number; y: number }; snapped: boolean }
  | { kind: 'pan'; sx: number; sy: number; sl: number; st: number }
  | { kind: 'tap'; page: number; sx: number; sy: number; pt: { x: number; y: number } };

export default function MarkSubmissionEditor({ submissionId, files, studentName, maxScore, score: initialScore, feedback, onClose, onSaved, apiBase = '/submissions' }: Props) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errMsg, setErrMsg] = useState('');
  const [pageImgs, setPageImgs] = useState<PageImg[]>([]);
  const [pages, setPagesState] = useState<Pages>([]);
  const pagesRef = useRef<Pages>([]);
  const setPages = (next: Pages) => { pagesRef.current = next; setPagesState(next); };
  const hist = useRef<{ undo: Pages[]; redo: Pages[] }>({ undo: [], redo: [] });
  const [histLen, setHistLen] = useState({ undo: 0, redo: 0 });
  const syncHist = () => setHistLen({ undo: hist.current.undo.length, redo: hist.current.redo.length });
  const [hadSaved, setHadSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  // Bố cục trang hiện tại (thứ tự + độ xoay từng file); layoutDirty = giáo viên vừa xoay trang, cần lưu
  const layoutRef = useRef<Layout | null>(null);
  const [layoutDirty, setLayoutDirty] = useState(false);

  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState(COLORS[0].c);
  const [penSize, setPenSize] = useState(1);
  const [textSize, setTextSize] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [score, setScore] = useState(initialScore);
  const [editing, setEditingState] = useState<Editing | null>(null);
  const editingRef = useRef<Editing | null>(null);
  const setEditing = (v: Editing | null) => { editingRef.current = v; setEditingState(v); };

  const scrollRef = useRef<HTMLDivElement>(null);
  const [availW, setAvailW] = useState(0);
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const drawnRef = useRef<{ items: MarkItem[] | null; w: number; hide: number }[]>([]);
  const gesture = useRef<Gesture | null>(null);

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const baseW = Math.max(240, Math.min(availW - 24, 920));
  const cssW = Math.round(baseW * zoom);
  const pxW = Math.min(Math.round(cssW * dpr), MAX_CANVAS_W);

  // ── Nạp bài làm + nét chấm đã lưu ──
  // Theo DANH SÁCH file (chuỗi), không theo mảng: trang cha tự làm mới định kỳ tạo mảng mới mỗi lần —
  // nạp lại lúc đó sẽ xóa mất nét đang chấm dở.
  const filesKey = files.join('\n');
  useEffect(() => {
    const urls = filesKey.split('\n').filter(Boolean);
    let cancelled = false;
    const objectUrls: string[] = [];
    (async () => {
      try {
        const [imgs, saved] = await Promise.all([
          loadPages(urls, objectUrls),
          api.get(`${apiBase}/${submissionId}/marks`).then((r) => r.data).catch(() => null),
        ]);
        if (cancelled) return;
        const savedPages: Pages = Array.isArray(saved?.marks?.pages) ? saved.marks.pages : [];
        const lay: Layout | null = saved?.layout && Array.isArray(saved.layout.order) ? { order: saved.layout.order, rot: saved.layout.rot || [] } : null;
        layoutRef.current = lay && lay.order.length === urls.length ? lay : { order: urls.map((_, i) => i), rot: urls.map(() => 0) };
        const arranged = arrangePages(imgs, layoutRef.current, urls.length);
        setPageImgs(arranged);
        setPages(arranged.map((_, i) => (Array.isArray(savedPages[i]) ? savedPages[i] : [])));
        setHadSaved(!!saved?.marked_files?.length);
        setStatus('ready');
      } catch (e: any) {
        if (cancelled) return;
        setErrMsg(e?.message || 'Không mở được bài làm');
        setStatus('error');
      }
    })();
    return () => { cancelled = true; objectUrls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [submissionId, filesKey, apiBase]);

  // Chiều rộng vùng xem (đổi khi xoay màn hình / đổi cỡ cửa sổ)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAvailW(el.clientWidth));
    ro.observe(el);
    setAvailW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Khóa cuộn trang nền khi đang mở màn chấm
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  // ── Vẽ lại trang nào đổi ──
  useEffect(() => {
    if (status !== 'ready' || !availW) return;
    pageImgs.forEach((pg, i) => {
      const cv = canvasRefs.current[i];
      if (!cv) return;
      const hide = editing && editing.page === i && editing.idx !== null ? editing.idx : -1;
      const d = drawnRef.current[i];
      if (d && d.items === pages[i] && d.w === pxW && d.hide === hide) return;
      paintPage(cv, pg, hide >= 0 ? pages[i].filter((_, k) => k !== hide) : pages[i], pxW);
      drawnRef.current[i] = { items: pages[i], w: pxW, hide };
    });
  }, [pages, pageImgs, pxW, status, availW, editing]);

  // ── Lịch sử (hoàn tác / làm lại) ──
  const pushHistory = (prev: Pages) => {
    hist.current.undo.push(prev);
    if (hist.current.undo.length > 100) hist.current.undo.shift();
    hist.current.redo = [];
    syncHist();
  };
  const commit = (next: Pages) => { pushHistory(pagesRef.current); setPages(next); setDirty(true); };
  const replacePage = (all: Pages, i: number, items: MarkItem[]) => all.map((p, k) => (k === i ? items : p));
  const undo = () => {
    const prev = hist.current.undo.pop();
    if (!prev) return;
    hist.current.redo.push(pagesRef.current);
    setPages(prev); setDirty(true); syncHist();
  };
  const redo = () => {
    const next = hist.current.redo.pop();
    if (!next) return;
    hist.current.undo.push(pagesRef.current);
    setPages(next); setDirty(true); syncHist();
  };

  // ── Ô gõ chữ ──
  const commitEditing = () => {
    const ed = editingRef.current;
    if (!ed) return;
    setEditing(null);
    const cur = pagesRef.current;
    const text = ed.value.replace(/\s+$/, '');
    const items = [...cur[ed.page]];
    if (!text.trim()) {
      if (ed.idx !== null) { items.splice(ed.idx, 1); commit(replacePage(cur, ed.page, items)); }
      return;
    }
    const item: MarkItem = { t: 'text', c: ed.c, s: ed.s, x: r4(ed.x), y: r4(ed.y), text, ...(ed.b ? { b: 1 as const } : {}), ...(ed.i ? { i: 1 as const } : {}) };
    if (ed.idx !== null) {
      const old = items[ed.idx];
      if (old && old.t === 'text' && old.text === text) return; // không đổi gì
      items[ed.idx] = item;
    } else items.push(item);
    commit(replacePage(cur, ed.page, items));
  };

  // Phím tắt: Ctrl+Z / Ctrl+Y (khi không đang gõ chữ)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editingRef.current) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ── Đặt dấu / chữ khi chạm ──
  const scoreNum = (() => {
    const t = score.trim().replace(',', '.');
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) && n >= 0 ? n : NaN;
  })();

  const placeAt = (i: number, pt: { x: number; y: number }) => {
    const ts = TEXT_SIZES[textSize];
    const cur = pagesRef.current;
    if (tool === 'text') {
      const hit = topHit(cur[i], pt.x, pt.y, 0.006);
      const it = hit >= 0 ? cur[i][hit] : null;
      if (it && it.t === 'text') setEditing({ page: i, idx: hit, x: it.x, y: it.y, s: it.s, c: it.c, b: it.b, i: it.i, value: it.text });
      else setEditing({ page: i, idx: null, x: pt.x, y: pt.y - ts * 0.6, s: ts, c: color, value: '' });
      return;
    }
    let add: MarkItem[] = [];
    if (tool === 'd') {
      const s = ts * 1.3;
      add = [{ t: 'text', c: color, s: r4(s), x: r4(pt.x - s * 0.25), y: r4(pt.y - s * 0.6), text: 'đ', b: 1 }];
    } else if (tool === 'tick' || tool === 'cross') {
      add = [{ t: tool, c: color, s: r4(ts * 1.6), x: r4(pt.x), y: r4(pt.y) }];
    } else if (tool === 'score') {
      if (scoreNum === null || Number.isNaN(scoreNum)) { toast.error('Nhập điểm vào ô "Điểm" ở thanh trên trước'); return; }
      const big = 0.06;
      const small = 0.028;
      const x = Math.min(pt.x, 0.7);
      add = [
        { t: 'text', c: color, s: big, x: r4(x), y: r4(pt.y - big * 0.6), text: `${formatScore(scoreNum)}/${formatScore(maxScore)}`, b: 1 },
        { t: 'text', c: color, s: small, x: r4(x), y: r4(pt.y - big * 0.6 + big * 1.25), text: wrapText(`Bằng chữ: ${scoreToWords(scoreNum)}`, small, Math.max(0.25, 0.97 - x), 1), b: 1 },
      ];
    }
    if (add.length) commit(replacePage(cur, i, [...cur[i], ...add]));
  };

  // ── Con trỏ / ngón tay / bút cảm ứng ──
  const normPt = (e: React.PointerEvent, cv: HTMLCanvasElement) => {
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.width };
  };
  const tolerance = () => 10 / cssW; // ~10px trên màn hình

  const eraseAt = (g: Extract<Gesture, { kind: 'erase' }>, pt: { x: number; y: number }) => {
    const cur = pagesRef.current;
    const idx = topHit(cur[g.page], pt.x, pt.y, tolerance());
    if (idx < 0) return;
    if (!g.snapped) { pushHistory(cur); g.snapped = true; }
    const next = replacePage(cur, g.page, cur[g.page].filter((_, k) => k !== idx));
    setPages(next); setDirty(true);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>, i: number) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (editingRef.current) { commitEditing(); if (tool === 'text') return; } // chạm ra ngoài = xong ô chữ
    const cv = e.currentTarget;
    const pt = normPt(e, cv);
    if (tool === 'pen') {
      cv.setPointerCapture(e.pointerId);
      gesture.current = { kind: 'pen', page: i, pts: [r4(pt.x), r4(pt.y)] };
    } else if (tool === 'erase') {
      cv.setPointerCapture(e.pointerId);
      const g: Gesture = { kind: 'erase', page: i, snapped: false };
      gesture.current = g;
      eraseAt(g, pt);
    } else if (tool === 'move') {
      cv.setPointerCapture(e.pointerId);
      const idx = topHit(pagesRef.current[i], pt.x, pt.y, tolerance());
      const sc = scrollRef.current;
      gesture.current = idx >= 0
        ? { kind: 'drag', page: i, idx, last: pt, snapped: false }
        : { kind: 'pan', sx: e.clientX, sy: e.clientY, sl: sc?.scrollLeft || 0, st: sc?.scrollTop || 0 };
    } else {
      gesture.current = { kind: 'tap', page: i, sx: e.clientX, sy: e.clientY, pt };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const g = gesture.current;
    if (!g) return;
    const cv = e.currentTarget;
    if (g.kind === 'pen') {
      const pt = normPt(e, cv);
      const n = g.pts.length;
      const lx = g.pts[n - 2], ly = g.pts[n - 1];
      if (Math.hypot(pt.x - lx, pt.y - ly) < 0.0012) return;
      g.pts.push(r4(pt.x), r4(pt.y));
      // Vẽ ngay đoạn mới (chưa làm mượt); thả tay ra mới vẽ lại cả nét cho mượt
      const ctx = cv.getContext('2d');
      if (ctx) {
        const k = cv.width;
        ctx.save();
        ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, PEN_SIZES[penSize] * k); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(lx * k, ly * k); ctx.lineTo(pt.x * k, pt.y * k); ctx.stroke();
        ctx.restore();
      }
    } else if (g.kind === 'erase') {
      eraseAt(g, normPt(e, cv));
    } else if (g.kind === 'drag') {
      const pt = normPt(e, cv);
      const dx = pt.x - g.last.x, dy = pt.y - g.last.y;
      if (!dx && !dy) return;
      const cur = pagesRef.current;
      if (!g.snapped) { pushHistory(cur); g.snapped = true; }
      g.last = pt;
      const items = [...cur[g.page]];
      items[g.idx] = shifted(items[g.idx], dx, dy);
      const next = replacePage(cur, g.page, items);
      setPages(next); setDirty(true);
    } else if (g.kind === 'pan') {
      const sc = scrollRef.current;
      if (sc) { sc.scrollLeft = g.sl - (e.clientX - g.sx); sc.scrollTop = g.st - (e.clientY - g.sy); }
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (g.kind === 'pen') {
      const cur = pagesRef.current;
      commit(replacePage(cur, g.page, [...cur[g.page], { t: 'pen', c: color, w: PEN_SIZES[penSize], p: g.pts }]));
    } else if (g.kind === 'tap') {
      if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 10) placeAt(g.page, g.pt);
    }
  };

  const onPointerCancel = () => {
    const g = gesture.current;
    gesture.current = null;
    if (g && g.kind === 'pen') { drawnRef.current[g.page] = { items: null, w: 0, hide: -1 }; setPages([...pagesRef.current]); }
  };

  // ── Lưu ──
  const initialNum = initialScore.trim() === '' ? null : Number(initialScore.replace(',', '.'));
  // Xoay 1 trang 90° (cả file đó, nếu là PDF nhiều trang). Chỉ khi các trang của file đó CHƯA có nét chấm —
  // nét chấm gắn theo toạ độ trang, xoay sau khi chấm sẽ lệch.
  const rotateSrc = (src: number) => {
    const lay = layoutRef.current;
    if (!lay) return;
    if (pagesRef.current.some((items, i) => pageImgs[i]?.src === src && items.length > 0)) {
      toast.error('Trang này đã có nét chấm — xóa nét chấm trên trang trước khi xoay');
      return;
    }
    lay.rot[src] = ((lay.rot[src] || 0) + 90) % 360;
    setPageImgs(pageImgs.map((p, i) => {
      if (p.src !== src) return p;
      drawnRef.current[i] = { items: null, w: 0, hide: -1 }; // vẽ lại trang này
      return rotatePage(p, 90);
    }));
    setLayoutDirty(true);
    setDirty(true);
  };

  const save = async () => {
    commitEditing();
    if (Number.isNaN(scoreNum)) { toast.error('Điểm không hợp lệ'); return; }
    if (scoreNum !== null && scoreNum > maxScore) { toast.error(`Điểm tối đa là ${maxScore}`); return; }
    const cur = pagesRef.current;
    const sendScore = scoreNum !== null && scoreNum !== initialNum;
    setSaving(true);
    try {
      if (layoutDirty && layoutRef.current) {
        await api.put(`${apiBase}/${submissionId}/layout`, layoutRef.current);
        setLayoutDirty(false);
      }
      if (cur.every((p) => p.length === 0)) {
        // Không còn nét nào → bỏ bài chấm trên ảnh (nếu đã có)
        if (hadSaved) await api.delete(`${apiBase}/${submissionId}/marks`);
        let r = { score: initialNum, feedback: feedback || null };
        if (sendScore) {
          await api.put(`${apiBase}/${submissionId}/grade`, { score: scoreNum, feedback });
          r = { score: scoreNum, feedback: feedback || null };
        }
        toast.success(hadSaved ? 'Đã bỏ nét chấm trên bài' : sendScore ? 'Đã lưu điểm' : layoutDirty ? 'Đã lưu chiều xoay trang' : 'Chưa có nét chấm nào');
        setDirty(false);
        onSaved({ ...r, marked: false });
        return;
      }
      const fd = new FormData();
      for (let i = 0; i < pageImgs.length; i++) fd.append('pages', await pageBlob(pageImgs[i], cur[i]), `trang-${i + 1}.jpg`);
      fd.append('marks', JSON.stringify({ v: 1, pages: cur }));
      if (sendScore) { fd.append('score', String(scoreNum)); fd.append('feedback', feedback || ''); }
      const { data } = await api.put(`${apiBase}/${submissionId}/marks`, fd);
      toast.success(data.message || 'Đã lưu bài chấm');
      setDirty(false);
      onSaved({ score: data.score ?? null, feedback: data.feedback ?? null, marked: true });
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || 'Lỗi lưu bài chấm');
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if ((dirty || editingRef.current) && !window.confirm('Bài chấm chưa lưu. Thoát và bỏ các nét vừa chấm?')) return;
    onClose();
  };

  const clearAll = () => {
    if (pagesRef.current.every((p) => p.length === 0)) return;
    if (!window.confirm('Xóa hết nét chấm trên tất cả các trang? (Có thể bấm Hoàn tác để lấy lại)')) return;
    commit(pagesRef.current.map(() => []));
  };

  const zoomStep = (dir: 1 | -1) => {
    const i = ZOOMS.findIndex((z) => Math.abs(z - zoom) < 0.01);
    const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (i < 0 ? 2 : i) + dir))];
    setZoom(next);
  };

  const tools: { key: Tool; label: string; icon: React.ReactNode; title: string }[] = [
    { key: 'pen', label: 'Bút', icon: <Pen size={16} />, title: 'Viết / gạch tay trên bài' },
    { key: 'text', label: 'Chữ', icon: <Type size={16} />, title: 'Chạm để gõ nhận xét (chạm vào chữ cũ để sửa)' },
    { key: 'd', label: 'đ', icon: <span style={{ fontFamily: FONT, fontWeight: 700, fontSize: 18, lineHeight: '16px' }}>đ</span>, title: 'Đóng dấu "đ" (đúng)' },
    { key: 'tick', label: 'Đúng', icon: <Check size={16} />, title: 'Dấu tích' },
    { key: 'cross', label: 'Sai', icon: <X size={16} />, title: 'Dấu sai' },
    { key: 'score', label: 'Điểm', icon: <Award size={16} />, title: 'Ghi điểm + điểm bằng chữ lên bài' },
    { key: 'erase', label: 'Tẩy', icon: <Eraser size={16} />, title: 'Chạm / kéo qua nét cần xóa' },
    { key: 'move', label: 'Kéo', icon: <Move size={16} />, title: 'Kéo nét / chữ để dời chỗ; kéo chỗ trống để cuộn trang' },
  ];
  const usesTextSize = tool === 'text' || tool === 'd' || tool === 'tick' || tool === 'cross';
  const hint: Record<Tool, string> = {
    pen: 'Kéo trên bài để viết. Dùng "Kéo" để cuộn trang khi chấm bằng tay trên điện thoại.',
    text: 'Chạm vào chỗ cần ghi rồi gõ (Enter xuống dòng). Chạm ra ngoài là xong. Chạm vào chữ cũ để sửa.',
    d: 'Chạm vào chỗ cần đóng dấu "đ".',
    tick: 'Chạm để đánh dấu đúng.',
    cross: 'Chạm để đánh dấu sai.',
    score: 'Nhập điểm ở ô "Điểm" rồi chạm vào chỗ muốn ghi điểm (thường là góc trên trang 1).',
    erase: 'Chạm hoặc kéo qua nét / chữ / dấu cần xóa.',
    move: 'Kéo nét, chữ hay dấu để dời chỗ. Kéo chỗ trống để cuộn trang.',
  };
  const touchAction = tool === 'pen' || tool === 'erase' || tool === 'move' ? 'none' : 'manipulation';

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: '#3A4549', display: 'flex', flexDirection: 'column' }}>
      {/* Thanh trên: tên, điểm, hoàn tác, lưu */}
      <div style={{ background: '#fff', paddingTop: 'calc(var(--sa-top, 0px) + 8px)', borderBottom: '1px solid #E0E0E6', boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px 8px', flexWrap: 'wrap' }}>
          <div style={{ fontWeight: 700, fontSize: '0.95rem', flex: '1 1 160px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Chấm trên bài: {studentName}
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: '0.85rem', color: '#515154' }}>
            Điểm
            <input className="input" value={score} onChange={(e) => setScore(e.target.value)} inputMode="decimal" placeholder="—"
              style={{ width: 64, padding: '4px 6px', textAlign: 'center', fontWeight: 700, color: '#E0241B' }} />
            /{maxScore}
          </label>
          <button className="btn btn-ghost btn-sm" onClick={undo} disabled={!histLen.undo} title="Hoàn tác (Ctrl+Z)" aria-label="Hoàn tác"><Undo2 size={15} /></button>
          <button className="btn btn-ghost btn-sm" onClick={redo} disabled={!histLen.redo} title="Làm lại (Ctrl+Y)" aria-label="Làm lại"><Redo2 size={15} /></button>
          <button className="btn btn-ghost btn-sm" onClick={clearAll} title="Xóa hết nét chấm" aria-label="Xóa hết nét chấm"><Trash2 size={15} /></button>
          <button className="btn btn-ghost btn-sm" onClick={close}>Đóng</button>
          <button className="btn btn-primary btn-sm" onClick={save} disabled={saving || status !== 'ready'}>
            {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />} {saving ? 'Đang lưu...' : 'Lưu bài chấm'}
          </button>
        </div>

        {/* Công cụ */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 12px 8px', overflowX: 'auto' }}>
          {tools.map((t) => (
            <button key={t.key} type="button" title={t.title} onClick={() => { commitEditing(); setTool(t.key); }}
              style={{
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, minWidth: 46, padding: '5px 6px', borderRadius: 10, cursor: 'pointer',
                border: tool === t.key ? '1.5px solid #1F5C68' : '1.5px solid transparent', background: tool === t.key ? '#E6F0F3' : '#F4F4F6',
                color: tool === t.key ? '#1F5C68' : '#3A3A3C', fontFamily: 'inherit', fontSize: '0.7rem', flexShrink: 0,
              }}>
              {t.icon}{t.label}
            </button>
          ))}
          <span style={{ width: 1, alignSelf: 'stretch', background: '#E0E0E6', margin: '0 4px', flexShrink: 0 }} />
          {COLORS.map((c) => (
            <button key={c.c} type="button" title={c.label} aria-label={`Màu ${c.label}`} onClick={() => setColor(c.c)}
              style={{ width: 26, height: 26, borderRadius: '50%', background: c.c, cursor: 'pointer', flexShrink: 0, border: color === c.c ? '3px solid #fff' : '3px solid transparent', boxShadow: color === c.c ? `0 0 0 2px ${c.c}` : 'none' }} />
          ))}
          {(tool === 'pen' || usesTextSize) && (
            <>
              <span style={{ width: 1, alignSelf: 'stretch', background: '#E0E0E6', margin: '0 4px', flexShrink: 0 }} />
              {SIZE_LABELS.map((l, k) => {
                const active = tool === 'pen' ? penSize === k : textSize === k;
                return (
                  <button key={l} type="button" onClick={() => (tool === 'pen' ? setPenSize(k) : setTextSize(k))}
                    style={{ padding: '4px 8px', borderRadius: 8, fontSize: '0.75rem', cursor: 'pointer', flexShrink: 0, fontFamily: 'inherit', border: active ? '1.5px solid #1F5C68' : '1.5px solid #E0E0E6', background: active ? '#E6F0F3' : '#fff', color: active ? '#1F5C68' : '#515154' }}>
                    {l}
                  </button>
                );
              })}
            </>
          )}
          <span style={{ width: 1, alignSelf: 'stretch', background: '#E0E0E6', margin: '0 4px', flexShrink: 0 }} />
          <button className="btn btn-ghost btn-sm" onClick={() => zoomStep(-1)} disabled={zoom <= ZOOMS[0]} aria-label="Thu nhỏ"><ZoomOut size={15} /></button>
          <span style={{ fontSize: '0.75rem', color: '#6E6E73', minWidth: 36, textAlign: 'center', flexShrink: 0 }}>{Math.round(zoom * 100)}%</span>
          <button className="btn btn-ghost btn-sm" onClick={() => zoomStep(1)} disabled={zoom >= ZOOMS[ZOOMS.length - 1]} aria-label="Phóng to"><ZoomIn size={15} /></button>
        </div>
        <div style={{ padding: '0 12px 8px', fontSize: '0.75rem', color: '#6E6E73' }}>{hint[tool]}</div>
      </div>

      {/* Các trang bài làm */}
      <div ref={scrollRef} style={{ flex: 1, overflow: 'auto', padding: '12px 0 calc(var(--sa-bottom, 0px) + 24px)' }}>
        {status === 'loading' && <div style={{ color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '3rem' }}><Loader2 size={20} className="spin" /> Đang mở bài làm...</div>}
        {status === 'error' && <div style={{ color: '#FFD9D0', textAlign: 'center', padding: '3rem' }}>{errMsg}</div>}
        {status === 'ready' && availW > 0 && pageImgs.map((pg, i) => {
          const h = Math.round((cssW * pg.h) / pg.w);
          const ed = editing && editing.page === i ? editing : null;
          return (
            <div key={i} style={{ width: cssW, margin: '0 auto 14px', position: 'relative' }}>
              <div style={{ position: 'absolute', top: 6, left: -2, transform: 'translateX(-100%)', color: '#C9D1D3', fontSize: '0.72rem', paddingRight: 6, whiteSpace: 'nowrap' }}>
                {availW > cssW + 80 ? `Trang ${i + 1}` : ''}
              </div>
              {pages[i]?.length === 0 && (
                <button type="button" onClick={() => rotateSrc(pg.src)} title="Xoay trang 90° (khi ảnh bị chụp ngang / ngược)" aria-label={`Xoay trang ${i + 1}`}
                  style={{ position: 'absolute', top: 8, right: 8, zIndex: 2, display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 9px', borderRadius: 99, border: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.74rem', fontWeight: 600, color: '#fff', background: 'rgba(29,29,31,0.62)' }}>
                  <RotateCw size={13} /> Xoay
                </button>
              )}
              <canvas ref={(el) => { canvasRefs.current[i] = el; if (!el) drawnRef.current[i] = { items: null, w: 0, hide: -1 }; }}
                onPointerDown={(e) => onPointerDown(e, i)} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
                style={{ width: cssW, height: h, display: 'block', background: '#fff', boxShadow: '0 4px 16px rgba(0,0,0,0.3)', touchAction, userSelect: 'none', WebkitUserSelect: 'none', cursor: tool === 'move' ? 'grab' : tool === 'text' ? 'text' : 'crosshair' }} />
              {ed && (
                <textarea autoFocus value={ed.value}
                  onChange={(e) => setEditing({ ...ed, value: e.target.value })}
                  onBlur={commitEditing}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setEditing(null);
                    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commitEditing(); }
                  }}
                  rows={Math.max(1, ed.value.split('\n').length)}
                  placeholder="Gõ nhận xét..."
                  style={{
                    position: 'absolute', left: ed.x * cssW, top: ed.y * cssW, margin: 0, padding: 0, resize: 'none', overflow: 'hidden',
                    font: fontOf(ed, cssW), lineHeight: LINE, color: ed.c, background: 'rgba(255,255,255,0.75)',
                    border: `1px dashed ${ed.c}`, outline: 'none', borderRadius: 2,
                    width: Math.min(cssW * (1 - ed.x) - 4, Math.max(cssW * 0.3, (Math.max(...ed.value.split('\n').map((l) => textWidth(l, ed.s, ed.b, ed.i))) + ed.s) * cssW)),
                  }} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
