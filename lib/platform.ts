// macOS / Windows farkının arayüzdeki karşılığı. Main process'e sormaya gerek
// yok: Electron'un user agent'ı işletim sistemini zaten taşıyor. Statik
// export sırasında (next build) navigator yok, o zaman Mac varsayılır.
export function isMac(): boolean {
  return typeof navigator === "undefined" || /Macintosh|Mac OS X/.test(navigator.userAgent);
}

// Kısayol etiketi: Mac'te ⌘K, Windows'ta Ctrl+K.
export function shortcutLabel(key: string): string {
  return isMac() ? `⌘${key}` : `Ctrl+${key}`;
}

// Diskteki yolun son parçası. Windows yolları `\` ile ayrılıyor
// (C:\Users\...\proje); git'ten gelen göreli yollar (lib/docs.ts) her
// platformda `/` ile geldiği için onlar burayı kullanmıyor.
export function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}
