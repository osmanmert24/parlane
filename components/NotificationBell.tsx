"use client";

import { useEffect, useRef, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import type { AppNotification, NotificationKind } from "@/types";
import { tx } from "@/lib/i18n";

interface NotificationBellProps {
  notifications: AppNotification[];
  /** Bildirimin projesinin görünen adı (zil tüm projeleri gösterir). */
  workspaceNameOf: (path: string | undefined) => string | undefined;
  onOpen: (n: AppNotification) => void;
  onMarkAllRead: () => void;
}

// Durum sadece renkle anlatılmaz: kritik = kare, hata =
// üçgen, haber = daire. Ana dalla çakışma hata değil (paralel çalışmanın
// olağan bir adımı, ajan çözer) — kare.
function KindMark({ kind, read }: { kind: NotificationKind; read: boolean }) {
  const dim = read ? "opacity-40" : "";
  if (kind === "api_error" || kind === "auto_merge_failed" || kind === "check_failed" || kind === "ai_review_failed") {
    return (
      <span
        className={`mt-[5px] h-0 w-0 flex-none border-x-[4.5px] border-b-[8px] border-x-transparent border-b-danger-soft ${dim}`}
        aria-label={tx("hata")}
      />
    );
  }
  if (kind === "task_review" || kind === "auto_merged") {
    return <span className={`mt-[5px] h-[8px] w-[8px] flex-none rounded-full bg-ok ${dim}`} aria-label={tx("bilgi")} />;
  }
  return <span className={`mt-[5px] h-[8px] w-[8px] flex-none rounded-[2px] bg-accent ${dim}`} aria-label={tx("dikkat")} />;
}

function timeAgo(iso: string): string {
  const sec = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (sec < 60) return tx("şimdi");
  if (sec < 3600) return tx("{n} dk", { n: Math.floor(sec / 60) });
  if (sec < 86400) return tx("{n} sa", { n: Math.floor(sec / 3600) });
  return tx("{n} g", { n: Math.floor(sec / 86400) });
}

export function NotificationBell({ notifications, workspaceNameOf, onOpen, onMarkAllRead }: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ top: number; right: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const unread = notifications.filter((n) => !n.read);
  const criticalUnread = unread.some((n) => n.severity === "critical");

  useEffect(() => {
    if (!open) return;
    function onPointer(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Üst bar `panel-card` (overflow: hidden) — liste içine absolute konursa
  // kırpılır, bu yüzden düğmenin konumuna göre fixed açılıyor.
  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setAnchor({ top: rect.bottom + 8, right: Math.max(8, window.innerWidth - rect.right) });
    setOpen(true);
  }

  function choose(n: AppNotification) {
    setOpen(false);
    onOpen(n);
  }

  return (
    <div ref={wrapRef} className="flex-none">
      <button
        ref={buttonRef}
        onClick={toggle}
        aria-label={unread.length ? tx("Bildirimler, {n} okunmamış", { n: unread.length }) : tx("Bildirimler")}
        aria-expanded={open}
        className={`relative flex h-[26px] w-[26px] items-center justify-center rounded-[7px] transition-colors hover:bg-hover ${open ? "bg-hover" : ""}`}
      >
        <Bell size={15} strokeWidth={1.8} className={unread.length ? "text-fg" : "text-fg-subtle"} />
        {unread.length > 0 && (
          <span
            className={`absolute -right-[3px] -top-[3px] flex h-[15px] min-w-[15px] items-center justify-center rounded-full px-[4px] text-[9.5px] font-bold leading-none ${
              criticalUnread ? "bg-accent text-accent-text" : "bg-line-strong text-fg"
            }`}
          >
            {unread.length > 99 ? "99+" : unread.length}
          </span>
        )}
      </button>

      {open && anchor && (
        <div
          className="fixed z-50 flex max-h-[min(480px,calc(100vh-80px))] w-[360px] flex-col popover-card"
          style={{ top: anchor.top, right: anchor.right }}
        >
          <div className="flex h-[38px] flex-none items-center gap-[8px] border-b border-line-soft px-[12px]">
            <span className="text-[12.5px] font-semibold text-fg-strong">{tx("Bildirimler")}</span>
            {unread.length > 0 && <span className="text-[11.5px] text-fg-subtle">{tx("{n} okunmamış", { n: unread.length })}</span>}
            <div className="flex-1" />
            {unread.length > 0 && (
              <button
                onClick={onMarkAllRead}
                className="flex h-[24px] items-center gap-[5px] rounded-[6px] px-[7px] text-[11.5px] text-fg-muted transition-colors hover:bg-hover-strong hover:text-fg"
              >
                <CheckCheck size={12} strokeWidth={1.9} />
                {tx("Tümünü okundu say")}
              </button>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-[4px]">
            {notifications.length === 0 ? (
              <div className="px-[12px] py-[22px] text-center text-[12px] text-fg-faint">
                {tx("Ajan onay beklediğinde ya da bir işi bitirdiğinde burada görünür.")}
              </div>
            ) : (
              notifications.map((n) => {
                const project = workspaceNameOf(n.workspacePath);
                return (
                  <button
                    key={n.id}
                    onClick={() => choose(n)}
                    className="flex w-full items-start gap-[10px] rounded-[7px] px-[9px] py-[8px] text-left transition-colors hover:bg-hover"
                  >
                    <KindMark kind={n.kind} read={n.read} />
                    <div className="min-w-0 flex-1">
                      <div className={`truncate text-[12.5px] ${n.read ? "text-fg-subtle" : "font-medium text-fg-strong"}`}>{n.title}</div>
                      {n.body && (
                        <div className={`mt-[2px] line-clamp-2 text-[11.5px] leading-[1.4] ${n.read ? "text-fg-ghost" : "text-fg-muted"}`}>
                          {n.body}
                        </div>
                      )}
                      <div className="mt-[3px] flex items-center gap-[6px] text-[10.5px] text-fg-ghost">
                        {project && <span className="truncate">{project}</span>}
                        {project && <span>·</span>}
                        <span className="flex-none">{timeAgo(n.createdAt)}</span>
                      </div>
                    </div>
                    {!n.read && <span className="mt-[6px] h-[6px] w-[6px] flex-none rounded-full bg-accent" aria-label={tx("okunmamış")} />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
