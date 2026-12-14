// Terminalin yazı tipi uygulamanın kendi kimliğinin parçası — kullanıcı
// ayarından SEÇİLMİYOR (kullanıcı kararı, 2026-09-09).
//
// 2026-10-26 güncellemesi (kullanıcı geri bildirimi: "terminal içindeki yazılar
// çok büyük, sade daha küçük okunabilir bir yazı tipi olsun, normal terminalin
// birebir aynısı olmasın"): JetBrains Mono 13.5px / 1.5 satır aralığı yerine
// Geist Mono — daha yuvarlak, daha az "klasik terminal" hissi veren bir mono.
// Boyut artık sabit tek değer değil, grid yoğunluğuna göre küçülüyor: 16 pano
// yan yana dururken 12px okunmaz hâle geliyor, tek pano varken 11px gereksiz
// küçük kalıyor.
//
// 2026-11-02 (kullanıcı: "klasik claude terminaliyle aynı, daha küçük daha
// profesyonel bir font"): dört fontun örnek ekranı karşılaştırıldı, IBM Plex
// Mono seçildi ve boyut bir kademe küçüldü (12/11.5/11 → 11/10.5/10).
// app/layout.tsx'te --font-terminal olarak yükleniyor; arayüzün geri kalanı
// Geist Mono'da kaldı.
export const TERMINAL_LINE_HEIGHT = 1.2;

export function terminalFontSizeFor(paneCount: number): number {
  if (paneCount <= 4) return 11;
  if (paneCount <= 9) return 10.5;
  return 10;
}

// xterm.js `fontFamily`'i bir Canvas2D `ctx.font` string'ine gidiyor — canvas
// API'si CSS `var(...)` özel property'lerini çözemez (DOM/cascade context'i
// yok), o yüzden next/font'un enjekte ettiği gerçek çözülmüş font adı burada
// elle okunuyor. Font henüz enjekte edilmemişse sistem monospace'ine düşer.
export function resolveTerminalFontFamily(): string {
  const resolved = getComputedStyle(document.documentElement).getPropertyValue("--font-terminal").trim();
  return resolved ? `${resolved}, monospace` : "Menlo, Consolas, monospace";
}
