import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { MousePointerClick, X } from 'lucide-react';
import type { TourStep } from '../../lib/tours';
import { tryFor } from '../../lib/tourTry';

// Hướng dẫn dùng web: phủ tối cả trang, chỉ "khoét" sáng ô/nút đang giới thiệu, kèm hộp chú thích.
// Bấm vào ô đang sáng (hoặc nút Bấm thử): web mở thật cho xem, bấm Tiếp tục thì trả trang về như cũ rồi sang bước kế.
// Dùng <dialog> showModal(): nằm trên mọi lớp khác, giữ focus bên trong, Esc = bỏ qua.

// empty: trang không có ô nào để chỉ (khác với người dùng tự đóng sớm); form: đã chỉ tới các ô trong hộp thoại
export type TourResult = { empty: boolean; form: boolean };

type Hole = { x: number; y: number; w: number; h: number };
type View = { hole: Hole | null; vw: number; vh: number };

const PAD = 6; // khoét rộng hơn đích
const EDGE = 4; // cách mép khung nhìn
const GAP = 12; // hộp cách đích / cách mép
const POLL = 80;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isVisible(el: Element) {
  if (!el.getClientRects().length) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
}

const histIdx = () => (window.history.state as { idx?: number } | null)?.idx ?? 0; // react-router đặt sẵn
const isOn = (tab: Element) => tab.getAttribute('aria-pressed') === 'true' || tab.getAttribute('aria-selected') === 'true' || tab.classList.contains('active');

// Phần tử đích HIỂN THỊ đầu tiên (bỏ qua chính hộp hướng dẫn)
function findTarget(target: TourStep['target'], skip: Element | null): HTMLElement | null {
  if (!target) return null;
  for (const sel of Array.isArray(target) ? target : [target]) {
    let els: NodeListOf<HTMLElement>;
    try { els = document.querySelectorAll<HTMLElement>(sel); } catch { continue; }
    for (let i = 0; i < els.length; i++) if (!skip?.contains(els[i]) && isVisible(els[i])) return els[i];
  }
  return null;
}

export default function TourOverlay({ steps, onClose }: { steps: TourStep[]; onClose: (r: TourResult) => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const [list, setList] = useState<TourStep[]>([]);
  const [idx, setIdx] = useState(-1); // bước đang hiện hộp (-1: chưa sẵn sàng)
  const [pending, setPending] = useState(true); // đang chờ đích của bước kế → tắt tạm nút
  const [activeKey, setActiveKey] = useState(0); // tăng mỗi lần một bước vừa hiện → cuộn + focus
  const [view, setView] = useState<View>({ hole: null, vw: window.innerWidth, vh: window.innerHeight });
  const [cardH, setCardH] = useState(0);
  const [canTry, setCanTry] = useState(false); // ô của bước này bấm thử được
  const [trying, setTrying] = useState(false); // đang xem thử thứ vừa mở ra (tạm bỏ phần phủ tối)

  // Ref cho các xử lý bất đồng bộ (không bị giá trị cũ của closure)
  const listRef = useRef<TourStep[]>([]);
  const idxRef = useRef(-1);
  const opRef = useRef(0); // mỗi lượt đổi bước một mã; mã đổi = lượt cũ dừng lại
  const closedRef = useRef(false);
  const formRef = useRef<string | null>(null); // nút đã bấm để mở hộp thoại cho hướng dẫn (null: không mở gì)
  const resultRef = useRef<TourResult>({ empty: false, form: false });
  const tabRef = useRef<HTMLElement | null>(null); // tab người dùng đang mở trước khi hướng dẫn bấm sang tab khác → xong thì trả lại
  const undoRef = useRef<(() => void) | null>(null); // trả trang về như trước khi bấm thử
  const openedRef = useRef<HTMLElement[]>([]); // các phần hướng dẫn đã mở ra → xong thì gập lại
  const slowRef = useRef(false); // vừa trả trang về → chờ dữ liệu tải lại lâu hơn
  const locRef = useRef(location);
  const navRef = useRef(navigate);
  const onCloseRef = useRef(onClose);
  const [startAddr] = useState(() => location.pathname + location.search + location.hash); // địa chỉ lúc bắt đầu
  useLayoutEffect(() => { locRef.current = location; navRef.current = navigate; onCloseRef.current = onClose; });

  const go2 = (path: string) => { void navRef.current(path, { replace: true }); };

  // Hộp thoại do hướng dẫn tự mở thì tự đóng (hộp người dùng đang mở thì không đụng tới)
  const closeForm = () => {
    if (!formRef.current) return;
    formRef.current = null;
    document.querySelector<HTMLElement>('.modal-overlay .modal-close')?.click();
  };

  // Chuẩn bị trang cho bước: đóng/mở hộp thoại, chuyển trang, bấm tab. Trả false nếu lượt này đã bị hủy.
  const prepare = async (step: TourStep, op: number) => {
    let changed = slowRef.current;
    slowRef.current = false;
    if (formRef.current && formRef.current !== step.form) { closeForm(); await sleep(POLL); changed = true; }
    if (op !== opRef.current) return false;
    const here = locRef.current;
    if (step.to && step.to !== here.pathname + (/\?/.test(step.to) || /\?lop=/.test(here.search) ? here.search : '')) { go2(step.to); changed = true; }
    if (step.press && await waitFor(step.press, changed ? 3000 : 400, op)) {
      const tab = findTarget(step.press, dialogRef.current);
      if (tab && !isOn(tab)) {
        if (!tabRef.current?.isConnected) tabRef.current = Array.from(tab.parentElement?.children || []).find(isOn) as HTMLElement | undefined || null;
        tab.click(); changed = true;
      }
    }
    if (op !== opRef.current) return false;
    // Mở phần đang gập (chương → danh sách bài) chứa ô cần chỉ
    if (step.open && !findTarget(step.target, dialogRef.current)) {
      if (changed) await waitFor([step.open[0], step.open[0].replace('"false"', '"true"')], 3000, op);
      for (const sel of step.open) {
        const box = findTarget(sel, dialogRef.current);
        if (!box) continue;
        box.click();
        openedRef.current.push(box);
        await sleep(POLL);
        if (op !== opRef.current) return false;
      }
    }
    if (step.form && !formRef.current && await waitFor(step.form, changed ? 3000 : 400, op)) {
      formRef.current = step.form;
      findTarget(step.form, dialogRef.current)?.click();
      changed = true;
    }
    return op === opRef.current && { wait: changed ? 3000 : 400 };
  };

  // Bấm thử ô đang giới thiệu
  const tryIt = () => {
    const step = listRef.current[idxRef.current];
    const loc = locRef.current;
    const act = tryFor(step, step ? findTarget(step.target, dialogRef.current) : null, loc.pathname);
    if (!act || pending || trying) return;
    const addr = loc.pathname + loc.search + loc.hash;
    const at = histIdx();
    const keep = !!act.toggle && !!listRef.current[idxRef.current + 1]?.open; // bước sau chỉ vào bên trong → để mở luôn
    const el = act.el;
    const tab = el && !act.toggle && !el.matches('a') ? Array.from(el.parentElement?.children || []).find(isOn) as HTMLElement | undefined : undefined;
    undoRef.current = () => {
      const box = document.querySelector<HTMLElement>('.modal-overlay, .palette-overlay');
      const now = locRef.current;
      if (box?.matches('.palette-overlay')) box.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      else if (box) (box.querySelector<HTMLElement>('.modal-close') || box).click();
      if (now.pathname + now.search + now.hash !== addr) {
        if (histIdx() === at + 1) void navRef.current(-1); // lùi đúng một trang, không để lại trang thừa trong lịch sử
        else go2(addr);
      } else if (!box && act.toggle && el?.isConnected) { if (keep) openedRef.current.push(el); else el.click(); }
      else if (!box && tab?.isConnected && !isOn(tab)) tab.click();
    };
    setTrying(true);
    if (act.go) void navRef.current(act.go);
    else el?.click();
    // Mở ngay trong trang (đổi tab, bung danh sách) → kéo phần vừa mở lên cho thấy
    setTimeout(() => {
      const now = locRef.current;
      if (undoRef.current && el?.isConnected && now.pathname === loc.pathname && !document.querySelector('.modal-overlay, .palette-overlay')) {
        window.scrollBy({ top: el.getBoundingClientRect().top - 84, behavior: 'smooth' });
      }
    }, 250);
  };
  const undoTry = () => {
    if (!undoRef.current) return false;
    undoRef.current();
    undoRef.current = null;
    slowRef.current = true;
    setTrying(false);
    return true;
  };
  const resume = async () => {
    if (!undoTry()) return;
    setPending(true);
    await sleep(POLL); // chờ hộp thoại đóng / trang đổi xong
    if (!closedRef.current) void move(1);
  };

  const finish = () => {
    if (closedRef.current) return;
    undoTry();
    closedRef.current = true;
    opRef.current++;
    closeForm();
    for (const box of openedRef.current.reverse()) if (box.isConnected && box.dataset.open === 'true') box.click();
    if (locRef.current.pathname !== startAddr.split(/[?#]/)[0]) go2(startAddr);
    else if (/[?]lop=/.test(startAddr + locRef.current.search) && startAddr !== locRef.current.pathname + locRef.current.search + locRef.current.hash) go2(startAddr);
    else if (tabRef.current?.isConnected && !isOn(tabRef.current)) tabRef.current.click();
    onCloseRef.current(resultRef.current);
  };

  const waitFor = async (target: TourStep['target'], ms: number, op: number) => {
    const end = Date.now() + ms;
    for (;;) {
      if (findTarget(target, dialogRef.current)) return true;
      if (Date.now() >= end) return false;
      await sleep(POLL);
      if (op !== opRef.current) return false;
    }
  };

  // Đi tới bước kế (dir 1) hoặc bước trước (dir -1); bước nào không tìm thấy đích thì bỏ hẳn
  const move = async (dir: 1 | -1) => {
    const op = ++opRef.current;
    setPending(true);
    let i = idxRef.current + dir;
    for (;;) {
      const cur = listRef.current;
      if (i < 0) { setPending(false); return; } // lùi hết → ở lại bước hiện tại
      if (i >= cur.length) { resultRef.current.empty = !cur.length; finish(); return; }
      const step = cur[i];
      let ok = !step.need || !!document.querySelector(step.need); // bước của loại khóa khác: bỏ ngay, không chờ
      if (ok) {
        const ready = await prepare(step, op);
        if (!ready) return;
        ok = !step.target || await waitFor(step.target, ready.wait, op);
        if (op !== opRef.current) return;
      }
      if (ok) {
        idxRef.current = i;
        resultRef.current.form ||= !!step.form;
        setIdx(i);
        setPending(false);
        setActiveKey((k) => k + 1);
        return;
      }
      const rest = cur.filter((_, k) => k !== i);
      listRef.current = rest;
      setList(rest);
      if (i < idxRef.current) { idxRef.current--; setIdx(idxRef.current); } // giữ hộp của bước cũ đúng chỗ
      if (dir === -1) i--; // đi tới: bước sau đã dồn lên vị trí i
    }
  };

  // Mở dialog (lớp trên cùng) khi mount, đóng khi unmount
  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
    return () => { if (d?.open) d.close(); };
  }, []);

  // Bắt đầu: bỏ trước các bước thuộc trang đang mở mà không có đích (chờ tối đa 1500ms cho dữ liệu tải xong)
  useEffect(() => {
    const op = ++opRef.current;
    closedRef.current = false;
    (async () => {
      await sleep(0); // StrictMode chạy effect 2 lần: lượt đầu bị hủy trước khi làm gì
      if (op !== opRef.current) return;
      const path = locRef.current.pathname;
      let page: string | undefined;
      // Trang của mỗi bước = `to` gần nhất tính tới bước đó (bước không `to` giữ trang của bước trước)
      const check = steps.map((s) => { if (s.to) page = s.to; return !!s.target && !s.press && !s.form && !s.open && (!page || page === path); });
      const kindShown = () => !!document.querySelector('[data-course-kind]');
      const has = (s: TourStep, k: number) => (s.need && kindShown() ? !!document.querySelector(s.need) : true)
        && (!check[k] || !!findTarget(s.target, dialogRef.current));
      const end = Date.now() + 1500;
      const wrongKind = (s: TourStep) => !!s.need && kindShown() && !document.querySelector(s.need);
      while (!steps.every((s, k) => wrongKind(s) || has(s, k)) && Date.now() < end) {
        await sleep(POLL);
        if (op !== opRef.current) return;
      }
      const first = steps.filter(has);
      listRef.current = first;
      setList(first);
      idxRef.current = -1;
      void move(1);
    })();
    return () => { opRef.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Theo dõi vị trí đích mỗi khung hình; chỉ setState khi số đo (làm tròn px) thay đổi
  useEffect(() => {
    const step = idx >= 0 ? list[idx] : undefined;
    let el: HTMLElement | null = null;
    let raf = 0;
    const tick = () => {
      if (step?.target && !(el && el.isConnected && isVisible(el))) el = findTarget(step.target, dialogRef.current);
      setCanTry(!!tryFor(step, el, locRef.current.pathname));
      const vw = window.innerWidth, vh = window.innerHeight;
      let hole: Hole | null = null;
      if (el) {
        const r = el.getBoundingClientRect();
        const x1 = Math.round(Math.max(EDGE, r.left - PAD)), y1 = Math.round(Math.max(EDGE, r.top - PAD));
        const x2 = Math.round(Math.min(vw - EDGE, r.right + PAD)), y2 = Math.round(Math.min(vh - EDGE, r.bottom + PAD));
        if (x2 > x1 && y2 > y1) hole = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
      }
      setView((p) => {
        const same = p.vw === vw && p.vh === vh && (p.hole === hole || (p.hole !== null && hole !== null
          && p.hole.x === hole.x && p.hole.y === hole.y && p.hole.w === hole.w && p.hole.h === hole.h));
        return same ? p : { hole, vw, vh };
      });
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [list, idx]);

  // Đo chiều cao thật của hộp
  useLayoutEffect(() => {
    const h = cardRef.current?.offsetHeight ?? 0;
    if (h !== cardH) setCardH(h);
  });

  // Bước vừa hiện: cuộn đích vào tầm nhìn (luôn 'instant') rồi focus nút "Tiếp"
  useEffect(() => {
    if (!activeKey) return;
    const step = listRef.current[idxRef.current];
    const el = step && findTarget(step.target, dialogRef.current);
    if (el) {
      if (el.closest('.topnav, .tabbar, .pub-bar, .guide-dock')) {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      } else {
        const r = el.getBoundingClientRect();
        const top = 76, bottom = window.innerHeight - 90;
        if (r.left < 0 || r.right > window.innerWidth) el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' }); // dải tab vuốt ngang
        if (r.top < top || r.bottom > bottom) {
          if (r.height > bottom - top) {
            // Đích cao hơn vùng nhìn: mép trên cách đỉnh 84px
            const old = el.style.scrollMarginTop;
            el.style.scrollMarginTop = '84px';
            el.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
            el.style.scrollMarginTop = old;
          } else {
            el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
          }
        }
      }
    }
    nextRef.current?.focus({ preventScroll: true });
  }, [activeKey]);

  // Bàn phím: Esc = bỏ qua, → = tiếp, ← = lùi
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    if (trying) { if (e.key === 'Escape' || e.key === 'ArrowRight') { e.preventDefault(); void resume(); } return; }
    if (e.key === 'Escape') { e.preventDefault(); finish(); }
    else if (e.key === 'ArrowRight' && !pending && idx >= 0) { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowLeft' && !pending && idx > 0) { e.preventDefault(); move(-1); }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyRef.current(e);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // ── Vị trí hộp chú thích ──
  const { hole: found, vw, vh } = view;
  let hole = found;
  const step = idx >= 0 ? list[idx] : undefined;
  const last = idx === list.length - 1;
  const W = Math.min(340, vw - 24);
  const H = cardH;
  const clampX = (x: number) => Math.max(GAP, Math.min(x, vw - GAP - W));
  let left: number, top: number;
  if (!hole) {
    left = (vw - W) / 2; top = (vh - H) / 2;
  } else if (hole.y + hole.h + GAP + H + GAP <= vh) { // dưới đích
    left = clampX(hole.x + hole.w / 2 - W / 2); top = hole.y + hole.h + GAP;
  } else if (hole.y - GAP - H >= GAP) { // trên đích
    left = clampX(hole.x + hole.w / 2 - W / 2); top = hole.y - GAP - H;
  } else if (vw - (hole.x + hole.w) - GAP - W >= GAP) { // bên phải
    left = hole.x + hole.w + GAP; top = hole.y + hole.h / 2 - H / 2;
  } else if (hole.x - GAP - W >= GAP) { // bên trái
    left = hole.x - GAP - W; top = hole.y + hole.h / 2 - H / 2;
  } else { // ghim sát đáy
    left = clampX((vw - W) / 2); top = vh;
    // Đích quá cao: thu vùng sáng lại, phần sáng dừng ngay trên hộp để hộp không che lên nó
    const room = vh - GAP * 2 - H - hole.y;
    if (H && room >= 80) hole = { ...hole, h: Math.min(hole.h, room) };
  }
  // Kẹp trong khung nhìn, chừa vùng tai thỏ / thanh điều hướng của máy
  const topCss = `clamp(calc(${GAP}px + var(--sa-top, 0px)), ${Math.round(top)}px, calc(100dvh - ${GAP}px - var(--sa-bottom, 0px) - ${H}px))`;

  const holeStyle = hole
    ? { left: hole.x, top: hole.y, width: hole.w, height: hole.h }
    : { left: vw / 2, top: vh / 2, width: 0, height: 0 };

  return createPortal(
    <dialog ref={dialogRef} className="tour" aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); if (trying) void resume(); else finish(); }}>
      {!trying && <div className={`tour-hole ${hole ? '' : 'is-empty'}${canTry ? ' is-try' : ''}`} style={holeStyle} onClick={canTry ? tryIt : undefined} />}
      <div ref={cardRef} className="tour-card" hidden={trying}
        style={{ width: W, left: Math.round(left), top: topCss, visibility: step ? 'visible' : 'hidden' }}>
        <button type="button" className="tour-x" aria-label="Bỏ qua hướng dẫn" title="Bỏ qua hướng dẫn" onClick={finish}><X size={18} /></button>
        <div className="tour-count">{idx + 1}/{list.length}</div>
        <h2 id={titleId} className="tour-title">{step?.title}</h2>
        <p className="tour-text" aria-live="polite">{step?.text}</p>
        {canTry && (
          <button type="button" className="tour-try" disabled={pending} onClick={tryIt}>
            <MousePointerClick size={18} /> <span>Bấm thử để xem mở ra gì</span>
          </button>
        )}
        <div className="tour-actions">
          {!last && <button type="button" className="btn btn-secondary tour-skip" onClick={finish}>Bỏ qua hướng dẫn</button>}
          <div className="tour-nav">
            {idx > 0 && <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => move(-1)}>Quay lại</button>}
            <button ref={nextRef} type="button" className="btn btn-primary" disabled={pending} onClick={() => move(1)}>
              {last ? 'Xong' : 'Tiếp'}
            </button>
          </div>
        </div>
      </div>
      {trying && (
        <div className="tour-bar" role="status">
          <span>Đang xem thử: <b>{step?.title}</b></span>
          <div className="tour-actions">
            <button type="button" className="btn btn-secondary tour-skip" onClick={finish}>Bỏ qua hướng dẫn</button>
            <button type="button" className="btn btn-primary" autoFocus onClick={resume}>{last ? 'Quay lại, xong' : 'Tiếp tục hướng dẫn'}</button>
          </div>
        </div>
      )}
    </dialog>,
    document.body,
  );
}
