"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { SessionDataEvent, SessionExitEvent, SessionId } from "@/types";
import { noteShiftTab } from "@/lib/liveMode";
import { isMac } from "@/lib/platform";
import { TERMINAL_LINE_HEIGHT, resolveTerminalFontFamily } from "@/lib/terminalFonts";
import { tx } from "@/lib/i18n";

// Ham PTY baytlarını xterm.js'e taşır — hiç parse etmez (Kısıt #1),
// hiç durum çıkarmaz. Sadece görüntü kanalı (Kısıt #2).
//
// Artık her terminal grid'deki kendi panosunu dolduran normal bir akış
// elemanı (TerminalGrid). Eskiden tek-terminal görünümü için ayrıca bir
// "stacked" (üst üste yığılıp görünürlüğü değişen) modu vardı — grid ana ekran
// olunca (kullanıcı kararı, 2026-10-26) gereksizleşti.
interface PtyTerminalProps {
  sessionId: SessionId;
  /** Grid yoğunluğuna göre değişir (lib/terminalFonts.ts terminalFontSizeFor). */
  fontSize: number;
  /** true olunca klavye odağı bu terminale verilir (aktif pano). */
  focused: boolean;
}

// Oturum başına TEK xterm, bileşenin dışında yaşar. Pano sökülünce (başka
// workspace'e geçiş: o projenin panoları ızgaradan çıkıyor) terminal kapanmaz,
// sadece DOM'dan ayrılır; dinleyicileri çıktıyı yazmaya devam eder. Panoya
// dönünce aynı eleman yeni kutuya takılır. Eskiden her dönüşte boş bir xterm
// kuruluyordu (main eski çıktıyı yeniden göndermez) → ekran simsiyah kalıyor,
// CLI bir sebeple yeniden çizene kadar "uygulama bozuldu" gibi görünüyordu
// (2026-11-02).
interface CachedTerminal {
  term: Terminal;
  fitAddon: FitAddon;
  /** xterm'in açıldığı kendi kutusu — panolar arasında taşınan bu. */
  host: HTMLDivElement;
  fontFamily: string;
  dispose: () => void;
}

const terminals = new Map<SessionId, CachedTerminal>();

// Boyut değişimi bu kadar durulunca sığdırılır (bkz. PtyTerminal scheduleResize).
const RESIZE_SETTLE_MS = 120;
// Bundan darsa terminal görünmüyordur (Takip/sohbet tüm alana büyütüldü, orta
// alan sıfıra indi; kutunun kendi dolgusu yine birkaç piksel ölçülür) — sığdırılırsa
// PTY ~11×5'e düşer, CLI ekranı minik boyuta yeniden çizerdi.
const MIN_MEASURABLE_PX = 120;

/**
 * Artık hiçbir ajanın son oturumu olmayan (aynı ajan yeniden başlatıldı)
 * ve ekranda olmayan terminalleri kapatır — yoksa her oturumun geçmişi
 * uygulama kapanana kadar bellekte kalırdı.
 */
export function releaseTerminalsExcept(keep: Set<SessionId>) {
  for (const [id, entry] of terminals) {
    if (keep.has(id) || entry.host.isConnected) continue;
    entry.dispose();
    terminals.delete(id);
  }
}

// xterm.open bağlı olmayan elemanda karakter ölçüsünü yanlış alır — host önce
// kutuya takılır, sonra açılır.
function openTerminal(sessionId: SessionId, fontSize: number, container: HTMLDivElement): CachedTerminal {
  const host = document.createElement("div");
  host.style.width = "100%";
  host.style.height = "100%";
  container.appendChild(host);

  const resolvedFontFamily = resolveTerminalFontFamily();
  const term = new Terminal({
    scrollback: 5000,
    cursorBlink: true,
    cursorStyle: "bar",
    cursorWidth: 2,
    fontFamily: resolvedFontFamily,
    fontSize,
    fontWeight: "400",
    fontWeightBold: "600",
    lineHeight: TERMINAL_LINE_HEIGHT,
    letterSpacing: 0,
    // Klasik terminal görünümünden bilinçli olarak ayrışan, biraz daha
    // yumuşak bir palet: saf beyaz yerine kırık beyaz ön plan, kartın
    // zeminiyle aynı tonda arka plan (pano kenarı ile terminal arasında
    // ayrı bir "siyah kutu" hissi olmasın).
    theme: {
      background: "#0e0f12",
      foreground: "#d4d4d8",
      cursor: "#e3b34a",
      cursorAccent: "#141008",
      selectionBackground: "#4d3d1466",
      black: "#0a0a0a",
      red: "#d77a74",
      green: "#7fb08c",
      yellow: "#e3b34a",
      blue: "#8fb3d9",
      magenta: "#b39ddb",
      cyan: "#7fb8b0",
      white: "#d4d4d8",
      brightBlack: "#5f6068",
      brightRed: "#e8958f",
      brightGreen: "#9cc9a6",
      brightYellow: "#f5d38b",
      brightBlue: "#a8c5e6",
      brightMagenta: "#c9b8e8",
      brightCyan: "#a3d4cb",
      brightWhite: "#f4f4f5",
    },
  });
  const fitAddon = new FitAddon();
  term.loadAddon(fitAddon);
  term.open(host);

  // Windows (2026-12-06): xterm Ctrl+harfi kontrol karakterine çeviriyor —
  // Ctrl+V yapıştırmak yerine PTY'ye \x16 gidiyordu, seçili metni kopyalamanın
  // klavye yolu yoktu. Windows Terminal'in kuralı: Ctrl+V / Ctrl+Shift+V
  // tarayıcının kendi yapıştırmasına bırakılır (xterm'in paste olayı PTY'ye
  // yazar), seçim varken Ctrl+C ve her zaman Ctrl+Shift+C kopyalar; seçim
  // yokken Ctrl+C eskisi gibi CLI'ı keser. Mac'te ⌘C/⌘V zaten tarayıcıda.
  // Ctrl+K (2026-12-08, kullanıcı kararı): Mac'teki ⌘K
  // gibi terminal odaktayken de komut çubuğunu açar — xterm'e bırakılmaz,
  // pencereye kadar çıkar (lib/useAgentWorkspace.ts). CLI'daki "satır sonuna
  // kadar sil" bu yüzden terminalde yok.
  if (!isMac()) {
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown" || !e.ctrlKey || e.altKey || e.metaKey) return true;
      const key = e.key.toLowerCase();
      if (key === "v" || key === "k") return false;
      if (key === "c" && (e.shiftKey || term.hasSelection())) {
        e.preventDefault();
        const text = term.getSelection();
        if (text) navigator.clipboard.writeText(text).catch(() => {});
        term.clearSelection();
        return false;
      }
      return true;
    });
  }

  const offData = window.api.on("session:data", (payload: SessionDataEvent) => {
    if (payload.sessionId === sessionId) term.write(payload.chunk);
  });
  const offExit = window.api.on("session:exit", (payload: SessionExitEvent) => {
    if (payload.sessionId === sessionId) {
      term.write(`\r\n\x1b[90m[${tx("oturum kapandı, kod={code}", { code: payload.exitCode ?? "-" })}]\x1b[0m\r\n`);
    }
  });
  const onTermData = term.onData((data) => {
    // Çipin izin modu takibi için: elle basılan Shift+Tab da modu ilerletir.
    if (data === "\x1b[Z") noteShiftTab(sessionId);
    window.api.invoke("session:input", sessionId, data);
  });

  return {
    term,
    fitAddon,
    host,
    fontFamily: resolvedFontFamily,
    dispose: () => {
      onTermData.dispose();
      offData();
      offExit();
      term.dispose();
    },
  };
}

export function PtyTerminal({ sessionId, fontSize, focused }: PtyTerminalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

  // Layout efekti: pano sürüklenirken satır değiştirince terminal, yeni yeri
  // boyanmadan takılır; arada boş bir kare görünmez.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let entry = terminals.get(sessionId);
    if (entry) container.appendChild(entry.host);
    else {
      entry = openTerminal(sessionId, fontSize, container);
      terminals.set(sessionId, entry);
    }
    const { term, fitAddon, host, fontFamily } = entry;
    // Ayrıldığı sırada pano yoğunluğu değişmiş olabilir (aşağıdaki efekt
    // ilk render'da çalışmaz, değer aynı sanılır).
    if (term.options.fontSize !== fontSize) term.options.fontSize = fontSize;
    termRef.current = term;
    fitAddonRef.current = fitAddon;

    // Gizli (display:none) terminal ölçülmez: FitAddon gizli kutunun
    // `height: 100%` gibi hesaplanmış değerini piksel sanıp terminali ~11×5'e
    // küçültüyordu, PTY'ye de o boyut gidiyordu → CLI ekranı minik boyuta
    // yeniden çiziyor, panoya dönünce yazılar kaybolmuş görünüyordu (2026-11-02,
    // sekme/Chat-Code geçişinde). Görünür olunca ResizeObserver yine tetiklenir.
    let lastCols = 0;
    let lastRows = 0;
    const sendResize = () => {
      // Pano/panel sürüklenirken yerler canlı değişir; CLI her hedefte yeniden
      // çizmesin, boyut bırakınca bir kez bildirilir (lib/panelDrag.ts).
      if (document.body.classList.contains("is-dragging")) {
        scheduleResize();
        return;
      }
      if (container.clientWidth < MIN_MEASURABLE_PX || container.clientHeight === 0) return;
      fitAddon.fit();
      // Boyut değişmediyse CLI'ya SIGWINCH gitmesin: her gereksiz yeniden
      // çizim, yazılmakta olan istem satırını bozuyor.
      if (term.cols === lastCols && term.rows === lastRows) return;
      lastCols = term.cols;
      lastRows = term.rows;
      window.api.invoke("session:resize", sessionId, term.cols, term.rows);
    };
    // Panel açılıp kapanırken / sürüklerken ResizeObserver piksel piksel
    // tetikleniyor. Her adımda xterm'i sığdırıp PTY'yi boyutlandırmak, CLI'nın
    // (Ink) istem kutusunu aralarında yeniden çizmesine yol açıyordu: xterm
    // yeni sütun sayısına reflow ederken PTY henüz eski genişlikte çiziyor →
    // uzun istem satırları iç içe geçiyordu (2026-11-07). Hareket durunca bir kez.
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(sendResize, RESIZE_SETTLE_MS);
    };
    const resizeObserver = new ResizeObserver(scheduleResize);
    resizeObserver.observe(container);
    sendResize();

    // xterm.js canvas'a `ctx.font` string'iyle yazıyor — bu, next/font/google'ın
    // gerçek DOM metnindeki gibi bir font-loading tetiklemez, tarayıcı webfont'u
    // ancak canvas ilk karakteri çizmeye çalışınca indirmeye başlar ve o ilk
    // çizim geri düşüş (fallback) fontuyla ölçülür. Webfont indirilip
    // `document.fonts` onu "loaded" işaretledikten SONRA yeniden fit/refresh
    // edilmezse terminal sonsuza dek fallback fontta kalır. Yeniden takılan
    // terminalde de aynı refresh, ayrıyken gelen çıktıyı ekrana basar.
    let cancelled = false;
    document.fonts.load(`${fontSize}px ${fontFamily}`).finally(() => {
      if (cancelled) return;
      sendResize();
      term.refresh(0, term.rows - 1);
    });

    return () => {
      cancelled = true;
      clearTimeout(resizeTimer);
      resizeObserver.disconnect();
      // Kapatılmaz, sadece ayrılır — bkz. CachedTerminal.
      host.remove();
      termRef.current = null;
      fitAddonRef.current = null;
    };
    // fontSize bilinçli olarak bağımlılık değil — değişince terminal yeniden
    // takılmasın, aşağıdaki efekt canlı günceller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Grid'e agent eklenip yoğunluk değişince boyut canlı değişir; yeni boyutla
  // satır/sütun sayısı değiştiği için PTY'ye de bildirilir.
  useEffect(() => {
    const term = termRef.current;
    if (!term || term.options.fontSize === fontSize) return;
    term.options.fontSize = fontSize;
    // Gizliyken ölçme (bkz. sendResize) — görünür olunca ResizeObserver sığdırır.
    const container = containerRef.current;
    if (!container || container.clientWidth === 0 || container.clientHeight === 0) return;
    fitAddonRef.current?.fit();
    window.api.invoke("session:resize", sessionId, term.cols, term.rows);
  }, [fontSize, sessionId]);

  useEffect(() => {
    if (focused) termRef.current?.focus();
  }, [focused]);

  return <div ref={containerRef} className="h-full w-full px-[8px] py-[6px]" />;
}
