/**
 * Basit mouse-sürükle-yeniden-boyutlandır yardımcı fonksiyonu (panel
 * genişlik/yükseklik için).
 *
 * Sürükleme sırasında `body`'ye global cursor + `user-select: none` uygular —
 * aksi halde mouse xterm.js paneli üstünden geçerken terminal içeriği metin
 * olarak seçilmeye başlıyor (mavi highlight birden fazla panelin üstüne
 * yayılıyor), kullanıcı bunu "terminaller birbirine giriyor, boyutu
 * ayarlayamıyoruz" diye bildirdi — asıl sorun resize mantığı değil, sürükleme
 * sırasında metin seçiminin engellenmemesiydi.
 */
export function dragResize<T>(
  getStart: (e: React.MouseEvent) => T,
  apply: (e: MouseEvent, start: T) => void,
  cursor: "col-resize" | "row-resize" = "col-resize"
) {
  return (e: React.MouseEvent) => {
    e.preventDefault();
    const start = getStart(e);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = cursor;
    document.body.style.userSelect = "none";
    // Önizleme iframe'i fare olaylarını kendine alıyor — üstünden geçerken
    // sürükleme dururdu (globals.css `body.is-resizing iframe`).
    document.body.classList.add("is-resizing");
    const move = (ev: MouseEvent) => apply(ev, start);
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.classList.remove("is-resizing");
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
}
