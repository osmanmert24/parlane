"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { ChevronRight, Folder, FolderPlus, Info, PanelLeftClose, Pencil, Pin, Plus, Settings, Square, Trash2, TriangleAlert, X } from "lucide-react";
import type { Agent, WorkspaceInfo, WorkspaceLightInfo } from "@/types";
import { agentModelLabel, sidebarModelLabel } from "@/lib/agentOptions";
import { tx } from "@/lib/i18n";
import { StatusMark } from "./StatusMark";
import { WorkspaceLight } from "./WorkspaceLight";

interface TerminalsSidebarProps {
  /** Açık workspace'lerin tamamı. Aktif olan `workspace`. */
  workspaces: WorkspaceInfo[];
  workspace: WorkspaceInfo | null;
  workspaceLights: WorkspaceLightInfo[];
  onAddWorkspace: () => void;
  onActivateWorkspace: (path: string) => void;
  onRemoveWorkspace: (path: string) => void;
  onInitWorkspaceGit: () => void;
  /** Bilgisayarda git yok: üstte uyarı, "git init" çipi gizli. */
  gitMissing: boolean;
  onOpenSettings: () => void;
  /** TÜM projelerin ajanları — her biri kendi workspace'inin altında listelenir. */
  agents: Agent[];
  activeAgentId: string;
  onSelectAgent: (id: string) => void;
  /** Çift tıklama — agent'a özel detay modalını açar. */
  onOpenAgentDetail: (id: string) => void;
  /**
   * Sağ tık → Yeniden adlandır (yerinde). Model/efor/izin modu terminal
   * panosundaki çipte. Main reddederse (boş/aynı ad) mesaj döner.
   */
  onRenameAgent: (id: string, name: string) => Promise<string | null>;
  onAddAgent: () => void;
  onDeleteAgent: (id: string) => void;
  /** Ajanın açık (kapanmamış) bir oturumu var mı — sağ tık menüsündeki "Oturumu kapat" için. */
  isSessionLive: (agentId: string) => boolean;
  /** Sadece oturumu kapatır; ajan, görevleri ve terminaldeki son çıktı kalır. */
  onStopSession: (agentId: string) => void;
  /** Ölçülemiyorsa undefined — satır "—" gösterir, sahte $0 yazılmaz (Kısıt #6). */
  costForAgent: (agentId: string) => number | undefined;
  /** Oturumun hook'tan bildirdiği model (ajana model seçilmemişse gösterilir); bilinmiyorsa undefined. */
  liveModelFor: (agentId: string) => string | undefined;
  /** Kapalıyken fareyle açılan süzülen hâl: alanı kendisi belirler, düğme "sabitle" olur. */
  floating?: boolean;
  /** Başlıktaki düğme: açıkken kenar çubuğunu daraltır, süzülürken sabitler (açık bırakır). */
  onToggleDock: () => void;
}

// Görünüm (2026-11-30 revizyonu, kullanıcı isteği: "daha profesyonel, okunaklı,
// daha az karışık"): tek yazı ailesi (Geist, başlıklarda da) ve iki boy — satır
// adı 13px, başlık/model gibi ikincil bilgi 11px. Seçili ajan sarı kutu yerine
// sakin bir zeminle ve ağaç çizgisindeki sarı işaretle belirir; "Agent ekle"
// satırı sadece aktif ya da boş projede, öbürlerinde proje satırının üstüne
// gelince çıkan `+` düğmesinde.
//
// Hizalama ızgarası (2026-11-07): çalışma alanı satırında [ok 16px][klasör 14px]
// ad; ajan satırında klasörün altına oturan 14px'lik tek bir ışık hücresi
// [durum] ad. İkisinin adı aynı x'te başlar. Okun ortasından inen ince çizgi
// bir projenin ajanlarını birbirine bağlar (ağaç görünümü gibi).
//
// 2026-12-05: ajan listesi çizginin sağında
// ayrı kapsayıcıda (çizgi onun sol kenarlığı) — hover/seçili zemini çizgiyi
// kesmez, seçili işaret satırın sol kenarında. Projeler arasında ince ayırıcı,
// aktif projenin satırı zeminli. Sağ kenar (ışık, model etiketi) tek eksende.
const ICON_CELL = 14;
const ROW_PAD = 6;
const ROW_GAP = 6;
const ROW_PAD_RIGHT = 8;
// Ajan satırının iç boşluğu: kapsayıcının girintisiyle birlikte durum hücresi
// klasör ikonunun altına (6 + 16 + 6 = 28px) oturur.
const AGENT_PAD = 8;

// Satır içi küçük ikon düğmeleri (başlık, proje satırı) aynı ölçüde.
const ICON_BTN = "flex flex-none items-center justify-center rounded-[5px] text-fg-faint transition-colors hover:bg-line hover:text-fg-soft";

export function TerminalsSidebar({
  workspaces,
  workspace,
  workspaceLights,
  onAddWorkspace,
  onActivateWorkspace,
  onRemoveWorkspace,
  onInitWorkspaceGit,
  gitMissing,
  onOpenSettings,
  agents,
  activeAgentId,
  onSelectAgent,
  onOpenAgentDetail,
  onRenameAgent,
  onAddAgent,
  onDeleteAgent,
  isSessionLive,
  onStopSession,
  costForAgent,
  liveModelFor,
  floating = false,
  onToggleDock,
}: TerminalsSidebarProps) {
  // Kullanıcının kapattığı workspace'ler. Varsayılan hepsi açık ve her biri
  // bağımsız: birden fazla projenin ajanları aynı anda takip edilebilsin
  // (2026-11-02, kullanıcı isteği — eskiden sadece aktif olanın listesi
  // görünüyordu, başkasını açınca öbürü kapanıyordu).
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  // Silme geri alınamaz — ayrı bir onay modalı açmak yerine düğmenin kendisi
  // iki tıklamalık bir onaya dönüşüyor (tıkla → "emin misin" kırmızı hâli birkaç
  // saniye bekler → tekrar tıklanırsa gerçekten silinir), süresi geçince sıfırlanır.
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const confirmTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function onTrashClick(e: React.MouseEvent, agentId: string) {
    e.stopPropagation();
    if (confirmingId === agentId) {
      if (confirmTimeoutRef.current) clearTimeout(confirmTimeoutRef.current);
      setConfirmingId(null);
      onDeleteAgent(agentId);
      return;
    }
    setConfirmingId(agentId);
    if (confirmTimeoutRef.current) clearTimeout(confirmTimeoutRef.current);
    confirmTimeoutRef.current = setTimeout(() => setConfirmingId(null), 2500);
  }

  // Sağ tık menüsü: hangi ajan, ekranın neresinde.
  const [menu, setMenu] = useState<{ agentId: string; x: number; y: number } | null>(null);
  // Yerinde yeniden adlandırılan ajan; main reddettiyse mesajı.
  // draft: hatada kutu yeniden açılınca yazılan metin kaybolmasın.
  const [renaming, setRenaming] = useState<{ agentId: string; error: string | null; draft?: string } | null>(null);
  const cancelRenameRef = useRef(false);

  async function commitRename(agent: Agent, value: string) {
    const name = value.trim();
    if (!name || name === agent.name) return setRenaming(null);
    const error = await onRenameAgent(agent.id, name);
    setRenaming(error ? { agentId: agent.id, error, draft: value } : null);
  }

  const lightByPath = new Map(workspaceLights.map((l) => [l.path, l]));

  return (
    // Boyut sarmalayıcıda (TerminalsView): docked'da geçişli genişlik, süzülürken sabit.
    <div className="panel-card flex min-h-0 flex-1 flex-col">
      {/* Başlık kaymaz; liste altında kayar. Sol kenarı proje okuyla aynı hizada. */}
      <div className="flex h-[40px] flex-none items-center gap-[2px] border-b border-line-soft px-[12px]">
        <span className="text-[11px] font-semibold tracking-[.08em] text-fg-faint uppercase">{tx("Çalışma alanları")}</span>
        <span className="flex-1" />
        <button onClick={onAddWorkspace} title={tx("Proje klasörü ekle")} aria-label={tx("Proje klasörü ekle")} className={`${ICON_BTN} h-[24px] w-[24px]`}>
          <FolderPlus size={14} strokeWidth={1.8} />
        </button>
        <button
          onClick={onToggleDock}
          title={floating ? tx("Açık tut") : tx("Kenar çubuğunu daralt")}
          aria-label={floating ? tx("Kenar çubuğunu sabitle") : tx("Kenar çubuğunu daralt")}
          className={`${ICON_BTN} h-[24px] w-[24px]`}
        >
          {floating ? <Pin size={13} strokeWidth={1.8} /> : <PanelLeftClose size={14} strokeWidth={1.8} />}
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-[10px] overflow-y-auto px-[8px] pt-[8px] pb-[10px]">
        {gitMissing && (
          <div className="flex items-start gap-[8px] rounded-[7px] border border-danger-line bg-danger-tint px-[10px] py-[8px] text-[12px] leading-[17px] text-danger-soft">
            <TriangleAlert size={14} strokeWidth={1.8} className="mt-[1.5px] flex-none" />
            <span>
              {tx("Git bulunamadı. Ajanlar kendi git çalışma kopyasında çalışır, git olmadan başlatılamaz. Kurduktan sonra Parlane'i yeniden aç.")}{" "}
              <a href="https://git-scm.com/downloads" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-fg-strong">
                {tx("Git'i indir")}
              </a>
            </span>
          </div>
        )}

        {workspaces.length === 0 && (
          <button
            onClick={onAddWorkspace}
            className="flex items-center gap-[8px] rounded-[7px] border border-dashed border-line px-[10px] py-[9px] text-left text-[13px] text-fg-faint transition-colors hover:border-line-strong hover:bg-hover hover:text-fg-soft"
          >
            <FolderPlus size={14} strokeWidth={1.8} className="flex-none" />
            {tx("Bir proje klasörü seç")}
          </button>
        )}

        {workspaces.map((w, wi) => {
          const isActive = workspace?.path === w.path;
          const isOpen = !collapsed[w.path];
          const wsAgents = agents.filter((a) => a.workspacePath === w.path);
          const toggleOpen = () => setCollapsed((c) => ({ ...c, [w.path]: isOpen }));
          // Ajan aktif projeye eklenir — önce bu projeye geçilir.
          const addAgentHere = () => {
            if (!isActive) onActivateWorkspace(w.path);
            if (!isOpen) toggleOpen();
            onAddAgent();
          };
          const showAddRow = isOpen && (isActive || wsAgents.length === 0);

          return (
            <div key={w.path} className={`flex flex-col gap-[2px] ${wi > 0 ? "border-t border-line-soft pt-[10px]" : ""}`}>
              <div
                // Başka projenin satırı: o projeye geçer (listesi kapalıysa
                // açar). Aktif projenin satırı: listesini açar/kapar. Ok her
                // zaman sadece açar/kapar — projeye geçmeden takip için.
                onClick={() => {
                  if (isActive) return toggleOpen();
                  onActivateWorkspace(w.path);
                  if (!isOpen) toggleOpen();
                }}
                title={w.path}
                className={`group flex h-[32px] cursor-pointer items-center rounded-[6px] transition-colors hover:bg-hover ${isActive ? "bg-raised/70" : ""}`}
                style={{ gap: ROW_GAP, paddingLeft: ROW_PAD, paddingRight: ROW_PAD_RIGHT }}
              >
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleOpen();
                  }}
                  title={isOpen ? tx("Ajan listesini gizle") : tx("Ajan listesini göster")}
                  className={`${ICON_BTN} h-[16px] w-[16px] rounded-[4px]`}
                >
                  <ChevronRight
                    size={12}
                    strokeWidth={2}
                    className="transition-transform duration-150"
                    style={{ transform: isOpen ? "rotate(90deg)" : "rotate(0deg)" }}
                  />
                </button>
                <Folder size={ICON_CELL} strokeWidth={1.8} className={`flex-none ${isActive ? "text-fg-soft" : "text-fg-faint"}`} />
                <span className={`min-w-0 truncate text-[13px] ${isActive ? "font-semibold text-fg-strong" : "font-medium text-fg-muted"}`}>{w.name}</span>
                {!w.isGitRepo && <span className="h-[5px] w-[5px] flex-none rounded-full bg-danger" title={tx("git deposu değil")} />}
                <span className="flex-1" />
                <span className="relative flex flex-none items-center" style={{ gap: ROW_GAP }}>
                  {/* Üstüne gelince çıkan eylemler adın sonunun üstüne biner, yer
                      kaplamaz: ad, git init çipi ve ışık kaymaz (ışık hep en sağda). */}
                  <span
                    className="absolute inset-y-0 right-full my-auto hidden h-[20px] items-center gap-[2px] bg-hover pl-[2px] group-hover:flex"
                    style={{ boxShadow: "-8px 0 8px var(--color-hover)" }}
                  >
                    {!showAddRow && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          addAgentHere();
                        }}
                        title={tx("Bu projeye agent ekle")}
                        aria-label={tx("Bu projeye agent ekle")}
                        className={`${ICON_BTN} h-[20px] w-[20px]`}
                      >
                        <Plus size={12} strokeWidth={2} />
                      </button>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveWorkspace(w.path);
                      }}
                      title={tx("Listeden çıkar (diskteki hiçbir şey silinmez)")}
                      aria-label={tx("Listeden çıkar")}
                      className={`${ICON_BTN} h-[20px] w-[20px]`}
                    >
                      <X size={12} strokeWidth={2} />
                    </button>
                  </span>
                  {!w.isGitRepo && isActive && !gitMissing && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onInitWorkspaceGit();
                      }}
                      title={tx("Bu klasörde git deposu başlat")}
                      className="flex-none rounded-[5px] border border-accent-line bg-accent-tint px-[6px] text-[11px] leading-[17px] font-medium text-accent-soft transition-colors hover:border-accent"
                    >
                      git init
                    </button>
                  )}
                  {/* Durum ışığı — workspace kapalıyken de görünür, asıl amacı bu. */}
                  <span className="flex w-[12px] flex-none justify-center">
                    <WorkspaceLight light={lightByPath.get(w.path)} />
                  </span>
                </span>
              </div>

              {/* Her ajan tek bir workspace'e ait (2026-10-26). Arka plandaki
                  projenin ajanına tıklamak o projeye geçirir (hook:
                  selectAgentFromSidebar). Seçim vurgusu sadece aktif projede. */}
              {isOpen && (wsAgents.length > 0 || showAddRow) && (
                <div className="ml-[13px] flex flex-col gap-[2px] border-l border-line-soft pt-[3px] pb-[2px] pl-[6px]">
                  {wsAgents.map((a) => {
                    const active = isActive && a.id === activeAgentId;
                    const modelText = agentModelLabel(a, liveModelFor(a.id));
                    const modelShort = sidebarModelLabel(a, liveModelFor(a.id));
                    const cost = costForAgent(a.id);
                    const costTitle = cost === undefined ? tx("bu oturum için maliyet ölçülemedi") : `$${cost.toFixed(2)}`;
                    const isRenaming = renaming?.agentId === a.id;
                    const renameError = isRenaming ? renaming.error : null;
                    const confirming = confirmingId === a.id;
                    return (
                      <Fragment key={a.id}>
                      <div
                        onClick={() => onSelectAgent(a.id)}
                        onDoubleClick={() => onOpenAgentDetail(a.id)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          onSelectAgent(a.id);
                          setMenu({ agentId: a.id, x: e.clientX, y: e.clientY });
                        }}
                        title={tx("{name} · {model} · {cost} — detay için çift tıkla, ad değiştirmek için sağ tıkla", { name: a.name, model: modelText, cost: costTitle })}
                        className={`group relative flex h-[30px] cursor-pointer items-center rounded-[6px] transition-colors ${active ? "bg-hover-strong" : "hover:bg-hover"}`}
                        style={{ gap: ROW_GAP, paddingLeft: AGENT_PAD, paddingRight: ROW_PAD_RIGHT }}
                      >
                        {active && <span aria-hidden className="absolute top-[7px] bottom-[7px] left-0 w-[2px] rounded-full bg-accent" />}
                        <span className="flex flex-none items-center justify-center" style={{ width: ICON_CELL }}>
                          <StatusMark status={a.status} live={isSessionLive(a.id)} size={8} />
                        </span>
                        {isRenaming ? (
                          <input
                            // Hata gelince yeniden mount olup odağı geri alır.
                            key={renaming.error ?? ""}
                            autoFocus
                            defaultValue={renaming.draft ?? a.name}
                            onFocus={(e) => e.currentTarget.select()}
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => e.stopPropagation()}
                            // Kaydetme tek yerde (blur): Enter odağı bırakır; Esc
                            // kutu kaybolurken gelen blur'ü kaydetmeden geçer.
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.currentTarget.blur();
                              if (e.key === "Escape") {
                                cancelRenameRef.current = true;
                                setRenaming(null);
                              }
                            }}
                            onBlur={(e) => {
                              if (cancelRenameRef.current) {
                                cancelRenameRef.current = false;
                                return;
                              }
                              commitRename(a, e.currentTarget.value);
                            }}
                            title={renaming.error ?? tx("Enter: kaydet · Esc: vazgeç")}
                            className="h-[22px] min-w-0 flex-1 rounded-[5px] border bg-field px-[6px] text-[13px] text-fg outline-none"
                            style={{ borderColor: renaming.error ? "var(--color-danger)" : "var(--color-accent-line)" }}
                          />
                        ) : (
                          <span
                            className={`min-w-0 flex-1 truncate text-[12.5px] ${active ? "font-medium text-fg-strong" : isActive ? "text-fg-soft" : "text-fg-muted"}`}
                          >
                            {a.name}
                          </span>
                        )}
                        {/* Model terminal açmadan görülsün (kullanıcı isteği, 2026-11-23).
                            Sağda, mono mikro etiket (kısa ad, tamamı title'da); ad
                            için yer bırakır (en fazla satırın %42'si). Çöp kutusu
                            aynı yerde belirir — satır üstüne gelince kaymaz. Silme
                            onayı beklerken sabit kalır. */}
                        {!isRenaming && (
                          <span className="relative ml-[2px] flex max-w-[42%] min-w-[20px] flex-none justify-end">
                            <span
                              className={`min-w-0 truncate rounded-[4px] border border-line-soft bg-field px-[5px] font-mono text-[10px] leading-[16px] tracking-[-0.01em] text-fg-subtle tabular-nums transition-opacity duration-150 ${confirming ? "opacity-0" : "group-hover:opacity-0"}`}
                            >
                              {modelShort}
                            </span>
                            <button
                              onClick={(e) => onTrashClick(e, a.id)}
                              title={confirming ? tx("Emin misin? Tekrar tıkla") : tx("Agent'ı sil")}
                              aria-label={tx("Agent'ı sil")}
                              className={`absolute inset-y-0 right-0 my-auto flex h-[20px] w-[20px] items-center justify-center rounded-[5px] transition-opacity duration-150 ${
                                confirming ? "bg-danger-line text-danger-soft opacity-100" : "text-fg-faint opacity-0 group-hover:opacity-100 hover:bg-line hover:text-fg-soft"
                              }`}
                            >
                              <Trash2 size={12} strokeWidth={1.8} />
                            </button>
                          </span>
                        )}
                      </div>
                      {renameError && (
                        <div className="pr-[8px] pb-[4px] text-[11px] leading-[1.4] text-danger-soft" style={{ paddingLeft: AGENT_PAD + ICON_CELL + ROW_GAP }}>
                          {renameError}
                        </div>
                      )}
                      </Fragment>
                    );
                  })}
                  {showAddRow && (
                    <div
                      onClick={addAgentHere}
                      className="group flex h-[28px] cursor-pointer items-center rounded-[6px] text-fg-faint transition-colors hover:bg-hover hover:text-fg-soft"
                      style={{ gap: ROW_GAP, paddingLeft: AGENT_PAD, paddingRight: ROW_PAD_RIGHT }}
                    >
                      <span className="flex flex-none items-center justify-center" style={{ width: ICON_CELL }}>
                        <Plus size={12} strokeWidth={2} className="text-fg-ghost transition-colors group-hover:text-accent" />
                      </span>
                      <span className="text-[12px]">{tx("Agent ekle")}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {menu && (
        <AgentContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          onRename={() => setRenaming({ agentId: menu.agentId, error: null })}
          onDetail={() => onOpenAgentDetail(menu.agentId)}
          onStopSession={isSessionLive(menu.agentId) ? () => onStopSession(menu.agentId) : undefined}
          onDelete={() => onDeleteAgent(menu.agentId)}
        />
      )}

      <div className="flex-none border-t border-line-soft p-[8px]">
        <div
          onClick={onOpenSettings}
          className="flex h-[32px] cursor-pointer items-center gap-[8px] rounded-[6px] text-fg-muted transition-colors hover:bg-hover hover:text-fg-soft"
          style={{ paddingLeft: ROW_PAD, paddingRight: ROW_PAD }}
        >
          <Settings size={15} strokeWidth={1.8} className="flex-none text-fg-faint" />
          <span className="text-[13px] font-medium">{tx("Ayarlar")}</span>
        </div>
      </div>
    </div>
  );
}

// Sağ tık menüsü. Dışarı tıklama, Esc ya da kaydırma kapatır. "Sil" geri
// alınamaz — satırdaki çöp kutusuyla aynı iki tıklamalık onay deseni.
// "Oturumu kapat" (2026-11-30): sadece açık oturum varken. Silmek ajanın
// görevlerini de siliyor (main/agents.js), oturumu bitirmek için ona
// başvurulmasın — kapatınca ajan ve geçmişi kalır, terminal son çıktıyla durur.
function AgentContextMenu({
  x,
  y,
  onClose,
  onRename,
  onDetail,
  onStopSession,
  onDelete,
}: {
  x: number;
  y: number;
  onClose: () => void;
  onRename: () => void;
  onDetail: () => void;
  /** Açık oturum yoksa undefined — satır gösterilmez. */
  onStopSession?: () => void;
  onDelete: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    function onPointer(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) onClose();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onClose, { passive: true });
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onClose);
    };
  }, [onClose]);

  function run(action: () => void) {
    onClose();
    action();
  }

  const item = "flex h-[30px] w-full cursor-pointer items-center gap-[9px] rounded-[5px] px-[9px] text-left text-[13px] transition-colors";
  return (
    <div
      ref={ref}
      className="popover-card fixed z-50 w-[188px] p-[4px]"
      style={{ left: Math.min(x, window.innerWidth - 198), top: Math.min(y, window.innerHeight - (onStopSession ? 146 : 116)) }}
    >
      <button onClick={() => run(onRename)} className={`${item} text-fg hover:bg-hover-strong`}>
        <Pencil size={13} strokeWidth={1.8} className="text-fg-faint" />
        {tx("Yeniden adlandır")}
      </button>
      <button onClick={() => run(onDetail)} className={`${item} text-fg hover:bg-hover-strong`}>
        <Info size={13} strokeWidth={1.8} className="text-fg-faint" />
        {tx("Detaylar")}
      </button>
      {onStopSession && (
        <button onClick={() => run(onStopSession)} title={tx("Ajan ve geçmişi kalır; terminal son çıktıyla durur")} className={`${item} text-fg hover:bg-hover-strong`}>
          <Square size={12} strokeWidth={2} className="text-fg-faint" />
          {tx("Oturumu kapat")}
        </button>
      )}
      <div className="mx-[6px] my-[4px] h-px bg-line-soft" />
      <button
        onClick={() => (confirmDelete ? run(onDelete) : setConfirmDelete(true))}
        className={`${item} ${confirmDelete ? "bg-danger-line text-danger-soft" : "text-danger-soft hover:bg-hover-strong"}`}
      >
        <Trash2 size={13} strokeWidth={1.8} />
        {confirmDelete ? tx("Emin misin? Tekrar tıkla") : tx("Sil")}
      </button>
    </div>
  );
}
