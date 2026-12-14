/**
 * Panel/pano başlığından sürükle-bırak (2026-11-09). Fare birkaç piksel
 * oynamadan başlamaz: başlığa tek/çift tıklama sürükleme sayılmaz. Düğme ve
 * girdilerden başlamaz. Sürüklerken takip eden küçük etiket doğrudan DOM'da
 * taşınır — her fare hareketinde React ağacı yeniden çizilmesin diye.
 * Boyutlandırmayla aynı `is-resizing` sınıfı: metin seçimi ve iframe fareyi
 * yutmaz (lib/dragResize.ts).
 */
const START_THRESHOLD_PX = 5;

interface PointerDragOptions {
  label: string;
  onStart: () => void;
  onMove: (x: number, y: number) => void;
  /** Esc ile iptal edilirse çağrılmaz. */
  onDrop: () => void;
  /** Bırakma ya da iptalden sonra, her durumda. */
  onEnd: () => void;
}

/** İki öğenin yeri değişmiş kopya; biri listede yoksa liste aynen döner. */
export function swapById<T extends { id: string }>(list: T[], pair: [string, string] | null): T[] {
  const a = pair && list.find((item) => item.id === pair[0]);
  const b = pair && list.find((item) => item.id === pair[1]);
  return a && b ? list.map((item) => (item === a ? b : item === b ? a : item)) : list;
}

export function startPointerDrag(e: React.MouseEvent, opts: PointerDragOptions) {
  if (e.button !== 0) return;
  if ((e.target as HTMLElement).closest("button, input, textarea, select, a, [data-no-drag]")) return;

  const startX = e.clientX;
  const startY = e.clientY;
  let ghost: HTMLDivElement | null = null;

  const place = (x: number, y: number) => {
    if (ghost) ghost.style.transform = `translate(${x + 14}px, ${y + 12}px)`;
  };

  const activate = () => {
    document.body.classList.add("is-resizing", "is-dragging");
    ghost = document.createElement("div");
    ghost.className = "drag-ghost";
    ghost.textContent = opts.label;
    document.body.appendChild(ghost);
    opts.onStart();
  };

  const move = (ev: MouseEvent) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < START_THRESHOLD_PX) return;
      activate();
    }
    place(ev.clientX, ev.clientY);
    opts.onMove(ev.clientX, ev.clientY);
  };

  const finish = () => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
    window.removeEventListener("keydown", key, { capture: true });
    document.body.classList.remove("is-resizing", "is-dragging");
    ghost?.remove();
  };

  const up = () => {
    const wasDragging = !!ghost;
    finish();
    if (!wasDragging) return;
    // Bırakmanın ardından gelen tıklama altındaki öğeyi tetiklemesin.
    const swallow = (ev: MouseEvent) => ev.stopPropagation();
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
    opts.onDrop();
    opts.onEnd();
  };

  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    const wasDragging = !!ghost;
    if (wasDragging) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    finish();
    if (wasDragging) opts.onEnd();
  };

  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
  // Yakalama evresinde: odak terminaldeyken xterm tuşu yutar, Esc iptal etmek
  // yerine çalışan CLI'ya giderdi.
  window.addEventListener("keydown", key, { capture: true });
}
