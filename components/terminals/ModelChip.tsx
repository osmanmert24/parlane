"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Lock, Plus, X } from "lucide-react";
import type { Agent, AgentEffort, LiveModelApplyResult, LivePermissionMode, ClaudeModelOption, SessionId } from "@/types";
import type { AgentModelPatch } from "@/lib/useAgentWorkspace";
import {
  MODEL_OPTIONS,
  PERMISSION_OPTIONS,
  PLAN_OPTION,
  agentEffort,
  claudeModelOptions,
  cliLabel,
  engineFeatures,
  familyOf,
  groupEffortVariants,
  livePermissionLabel,
  modelLabel,
  pickEffortVariant,
} from "@/lib/agentOptions";
import { addCustomModel, removeCustomModel, useCustomModels } from "@/lib/customModels";
import { EFFORT_LEVELS, EffortBars, EffortDefaultButton, EffortScale, PERMISSION_ICONS, effortLevel } from "@/components/modals/AgentFormFields";
import { AgentGlyph } from "./AgentGlyph";
import { MODE_CYCLE, setLiveMode, switchLiveMode, useLiveMode } from "@/lib/liveMode";
import { useEngineModels } from "@/lib/useEngineModels";
import { tx } from "@/lib/i18n";

interface ModelChipProps {
  agent: Agent;
  /** Ajanın açık oturumu var mı — varsa model/efor ona da anlık uygulanır. */
  live: boolean;
  /** Açık oturumun id'si — izin modunu canlı değiştirmek için; oturum yoksa undefined. */
  sessionId?: SessionId;
  /** Ajan bir onay/soru bekliyor: bu sırada Shift+Tab onay penceresini cevaplardı, mod geçişi kilitli. */
  locked?: boolean;
  onChange: (patch: AgentModelPatch) => Promise<LiveModelApplyResult>;
}

const RESULT_NOTE: Record<LiveModelApplyResult, string | null> = {
  get applied() { return tx("Açık oturuma uygulandı."); },
  get pending() { return tx("Ajan şu an çalışıyor — işi bitince geçecek."); },
  "no-session": null,
  get "next-session"() { return tx("Varsayılana dönüş bir sonraki oturumda geçerli."); },
};

// Terminal panosunun başlığındaki ajan ayarları (2026-10-28; 2026-10-29'da
// yeniden tasarlandı ve sağ tık → "Agent ayarları" penceresinin yerini aldı —
// izin modu da burada). Seçim ajana kaydedilir (yeni oturum --model/--effort/
// --permission-mode ile açılır); açık oturum varsa model/efor CLI'ın kendi
// /model, /effort komutlarıyla anlık uygulanır (main.js applyModelToSession —
// CLI bunu kullanıcının genel varsayılanı olarak da kaydeder, kabul edildi).
// İzin modu açık oturumda Shift+Tab gönderilerek geçilir (lib/liveMode.ts);
// plan modu sadece bu yolla seçilebilir, ajana kaydedilmez.
// 2026-11-18: efor ölçeği ve izin ikonları ajan ekleme penceresiyle ortak
// (AgentFormFields) — iki yer aynı dili konuşsun.
// 2026-11-30: Codex/Gemini panolarında da var. Model listesi CLI'ın kendisinden
// (useEngineModels), efor sadece destekleyen motorda, izin modu motorun
// kendi ayarında sabit. Bu motorlarda açık oturuma anlık geçiş yok (liveSwitch) — seçim
// kaydedilir, bir sonraki oturumda geçerli olur.
// 2026-12-01: Claude'da sabit sürümlerin altında "Hep en yeni" (takma adlar,
// CLI en yeni sürüme yönlendirir) ve "Eklediklerin" (yeni çıkan modelin adı
// elle yazılır, bütün ajanlarda görünür — lib/customModels).
// 2026-12-02: Gemini'de aynı modelin efor sürümleri (gemini-4-neon-low/…/xhigh)
// tek satır; efor ölçeği sürümün tam kimliğini seçer (effortInModel).
// 2026-12-04: Gemini'de de açık oturuma anlık geçiş (`/model <kimlik>`); sadece
// "Varsayılan"a dönüş bir sonraki oturumu bekler (next-session).
export function ModelChip({ agent, live, sessionId, locked = false, onChange }: ModelChipProps) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<LiveModelApplyResult | null>(null);
  const [permissionNote, setPermissionNote] = useState<string | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [anchor, setAnchor] = useState<{ top: number; right: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const features = engineFeatures(agent.cli);
  const isClaude = features.models === "claude";
  // Menü her açıldığında liste CLI'dan yeniden istenir (main önbelleği CLI
  // güncellenince yenilenir); sayaç sadece açılışta artar.
  const [openCount, setOpenCount] = useState(0);
  const cliModels = useEngineModels(agent.cli, openCount);
  const model = agent.model ?? "";
  const effort = agentEffort(agent);
  const permissionMode = agent.permissionMode ?? "";
  const liveMode = useLiveMode(live ? sessionId : undefined);
  // Canlı geçiş: açık oturum, bilinen mevcut mod ve bekleyen bir onay yok.
  const canSwitchLive = features.liveSwitch && live && !!sessionId && !!liveMode && !locked;
  // Açık oturumda gerçek durum izlenen mod; yoksa ajanın kayıtlı ayarı.
  const shownMode: LivePermissionMode | "" = live && liveMode ? liveMode : permissionMode;
  const level = effortLevel(effort); // 0 = varsayılan
  const isPrevious = isClaude && MODEL_OPTIONS.some((o) => o.previous && o.value === model);
  const [showPrevious, setShowPrevious] = useState(isPrevious);
  const customModels = useCustomModels();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [addError, setAddError] = useState<string | null>(null);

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

  // Pano `panel-card` (overflow: hidden) — menü düğmenin konumuna göre fixed açılır.
  function toggle(e: React.MouseEvent) {
    e.stopPropagation();
    if (open) {
      setOpen(false);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setAnchor({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) });
    setResult(null);
    setPermissionNote(null);
    setCalibrating(false);
    setShowPrevious(isPrevious);
    setAdding(false);
    setDraft("");
    setAddError(null);
    setOpenCount((n) => n + 1);
    setOpen(true);
  }

  async function chooseModel(patch: { model?: string; effort?: AgentEffort | "" }) {
    const applied = await onChange(patch);
    setResult(applied);
    // Anlık geçişi olmayan motorda açık oturum eski ayarla sürer.
    if (!features.liveSwitch) setPermissionNote(live ? tx("Yeni ayar bir sonraki oturumda geçerli.") : null);
  }

  // Eklenen model bu ajana da seçilir — yeni sürümü eklemenin amacı ona geçmek.
  async function submitCustom() {
    const added = addCustomModel(draft);
    if ("error" in added) {
      setAddError(added.error);
      return;
    }
    setAdding(false);
    setDraft("");
    setAddError(null);
    await chooseModel({ model: added.value });
  }

  async function choosePermission(value: LivePermissionMode | "") {
    // Plan ajana kaydedilmez (main kabul etmez), sadece canlı geçilir.
    if (value !== "plan") await onChange({ permissionMode: value });
    if (value && canSwitchLive && sessionId) {
      await switchLiveMode(sessionId, value);
      setPermissionNote(tx("Açık oturumda mod değişti."));
    } else {
      setPermissionNote(live ? tx("Mod yeni oturumda geçerli olur.") : null);
    }
  }

  function permissionRow(o: { value: LivePermissionMode | ""; label: string; hint: string }) {
    const on = o.value === shownMode;
    // Plan sadece canlı geçilebilir; diğerleri her zaman kaydedilebilir.
    // Onay beklerken canlı oturumda hiçbir seçim yapılmaz (Shift+Tab onayı etkiler).
    const disabled = (o.value === "plan" && !canSwitchLive) || (live && locked);
    const Icon = PERMISSION_ICONS[o.value];
    return (
      <button
        key={o.value || "default"}
        onClick={() => choosePermission(o.value)}
        disabled={disabled}
        aria-pressed={on}
        className="flex w-full items-start gap-[8px] rounded-[4px] px-[8px] py-[5px] text-left transition-colors enabled:hover:bg-hover-strong disabled:opacity-45"
        style={on ? { background: "var(--color-accent-tint)" } : undefined}
      >
        <Icon size={13} strokeWidth={1.8} className="mt-[2px] flex-none" style={{ color: on ? "var(--color-accent)" : "var(--color-fg-subtle)" }} />
        <span className="min-w-0 flex-1">
          <span className={`block text-[12px] leading-[1.35] ${on ? "font-medium text-fg-strong" : "text-fg-soft"}`}>{o.label}</span>
          <span className="block text-[10.5px] leading-[1.35] text-fg-faint">{o.hint}</span>
        </span>
        {on && <Check size={12} strokeWidth={2.6} className="mt-[2px] flex-none text-accent" />}
      </button>
    );
  }

  // Codex/Gemini: liste CLI'dan, uydurulmaz (AgentModelFields'teki kural).
  // Gemini'de satır = modelin efor sürümleri; satırın değeri, ona geçince
  // seçilecek sürüm (seçili satırda ajanın kendi modeli).
  const families = features.effortInModel ? groupEffortVariants(cliModels) : undefined;
  const family = families && familyOf(families, model);
  const cliRows = families
    ? families.map((f) => ({ value: f === family ? model : pickEffortVariant(f, effort), label: f.label }))
    : cliModels.map((m) => ({ value: m.value, label: m.label }));
  const options: ClaudeModelOption[] = isClaude
    ? claudeModelOptions(customModels)
    : [{ value: "", label: tx("Varsayılan"), hint: tx("Senin {cli} ayarın", { cli: cliLabel(agent.cli) }) }, ...cliRows];
  const current = options.filter((o) => !o.previous && !o.latest && !o.custom);
  const latest = options.filter((o) => o.latest);
  const custom = options.filter((o) => o.custom);
  const previous = options.filter((o) => o.previous);
  const label = isClaude ? modelLabel(model) : (options.find((o) => o.value === model)?.label ?? model);
  // Eski kayıtlardan kalan bir alias (opus, sonnet…) ya da CLI listesinde artık
  // olmayan bir model seçili olarak gösterilir.
  const legacy = model && !options.some((o) => o.value === model) ? [{ value: model, label }] : [];
  // Codex: seçili modelin desteklediği efor seviyeleri; Gemini: modelin sürümleri.
  const supportedEfforts = isClaude ? undefined : families ? family?.variants.map((v) => v.effort) : cliModels.find((m) => m.value === model)?.efforts;
  const allowedEfforts = supportedEfforts?.length ? supportedEfforts : undefined;
  // Gemini'de ölçek sadece seçili modelin sürümleri varsa çizilir.
  const effortScale = !features.effortInModel || !!family?.variants.length;

  function chooseEffort(value: AgentEffort | "") {
    if (!features.effortInModel) return chooseModel({ effort: value });
    const variant = family?.variants.find((v) => v.effort === value);
    if (variant) return chooseModel({ model: variant.value });
  }
  const effortLabel = level ? EFFORT_LEVELS[level - 1].label : tx("Varsayılan");
  const note = (result && RESULT_NOTE[result]) || permissionNote;

  function modelRow(o: { value: string; label: string; hint?: string; custom?: boolean }) {
    const on = o.value === model;
    return (
      <div
        key={o.value || "default"}
        className="group flex h-[28px] w-full items-center rounded-[4px] transition-colors hover:bg-hover-strong"
        style={on ? { background: "var(--color-accent-tint)" } : undefined}
      >
        <button onClick={() => chooseModel({ model: o.value })} aria-pressed={on} className="flex h-full min-w-0 flex-1 items-center gap-[8px] px-[8px] text-left">
          <span className="flex w-[12px] flex-none justify-center">{on && <Check size={12} strokeWidth={2.6} className="text-accent" />}</span>
          <span className={`flex-1 truncate text-[12px] ${on ? "font-medium text-fg-strong" : "text-fg-soft"}`}>{o.label}</span>
          {o.hint && <span className="max-w-[55%] flex-none truncate text-[10.5px] text-fg-faint">{o.hint}</span>}
        </button>
        {o.custom && (
          <button
            onClick={() => removeCustomModel(o.value)}
            title={tx("Listeden çıkar — seçmiş ajanlar korur")}
            aria-label={tx("Listeden çıkar")}
            className="mr-[4px] flex h-[20px] w-[20px] flex-none items-center justify-center rounded-[4px] text-fg-faint opacity-0 transition-opacity group-hover:opacity-100 hover:text-fg-muted focus-visible:opacity-100"
          >
            <X size={11} strokeWidth={2.2} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div ref={wrapRef} className="min-w-0 flex-none">
      <button
        ref={buttonRef}
        onClick={toggle}
        onMouseDown={(e) => e.stopPropagation()}
        aria-expanded={open}
        title={
          features.effort
            ? tx("{cli} · Model: {model} · Efor: {effort}", { cli: cliLabel(agent.cli), model: label, effort: effortLabel })
            : tx("{cli} · Model: {model}", { cli: cliLabel(agent.cli), model: label })
        }
        className="flex h-[20px] max-w-[170px] items-center gap-[6px] rounded-[4px] border px-[7px] whitespace-nowrap transition-colors hover:border-accent-line hover:bg-raised"
        style={open ? { borderColor: "var(--color-accent-line)", background: "var(--color-accent-tint)" } : { borderColor: "var(--color-line)", background: "var(--color-field)" }}
      >
        {!isClaude && <span className="model-label flex-none text-[10px] text-fg-faint">{cliLabel(agent.cli)}</span>}
        <span className={`model-label truncate text-[11px] font-medium ${open ? "text-accent-soft" : "text-fg-soft"}`}>{label}</span>
        {features.effort && <EffortBars level={level} />}
        <ChevronDown size={10} strokeWidth={2.2} className="flex-none text-fg-subtle" />
      </button>

      {open && anchor && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="popover-card fixed z-50 flex w-[330px] flex-col overflow-y-auto"
          style={{ top: anchor.top, right: anchor.right, maxHeight: `calc(100dvh - ${anchor.top + 12}px)` }}
        >
          <div className="flex flex-none items-center gap-[10px] border-b border-line-soft px-[12px] py-[10px]">
            <AgentGlyph size={28} state={live ? "live" : "offline"} />
            <span className="flex min-w-0 flex-col gap-[1px]">
              <span className="truncate text-[12.5px] font-semibold text-fg-strong">{agent.name}</span>
              <span className="truncate text-[10.5px] text-fg-faint">
                {cliLabel(agent.cli)}
              </span>
            </span>
            <span className="flex-1" />
            {live && (
              <span className="flex flex-none items-center gap-[5px] rounded-[4px] bg-ok-tint px-[6px] py-[2px] text-[10px] font-medium text-ok-soft">
                <span className="h-[5px] w-[5px] rounded-full bg-ok" />
                {tx("canlı")}
              </span>
            )}
          </div>

          <Section label="Model">
            {current.map(modelRow)}
            {latest.length > 0 && (
              <>
                <GroupLabel label={tx("Hep en yeni")} hint={tx("Yeni sürüm çıkınca kendiliğinden ona geçer")} />
                {latest.map(modelRow)}
              </>
            )}
            {custom.length > 0 && (
              <>
                <GroupLabel label={tx("Eklediklerin")} />
                {custom.map(modelRow)}
              </>
            )}
            {legacy.map(modelRow)}
            {!isClaude && cliModels.length === 0 && (
              <span className="block px-[8px] pt-[2px] pb-[4px] text-[10.5px] leading-[1.4] text-fg-faint">{tx("{cli} model listesi vermedi — sadece varsayılan", { cli: cliLabel(agent.cli) })}</span>
            )}
            {previous.length > 0 && (
              <button
                onClick={() => setShowPrevious((v) => !v)}
                aria-expanded={showPrevious}
                className="flex h-[26px] w-full items-center gap-[6px] rounded-[4px] px-[8px] text-[11px] text-fg-subtle transition-colors hover:bg-hover-strong hover:text-fg-muted"
              >
                <ChevronRight size={11} strokeWidth={2.2} className="transition-transform" style={{ transform: showPrevious ? "rotate(90deg)" : undefined }} />
                {tx("Önceki sürümler")}
              </button>
            )}
            {showPrevious && previous.map(modelRow)}
            {isClaude &&
              (adding ? (
                <div className="px-[8px] pt-[4px] pb-[2px]">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitCustom();
                    }}
                    className="flex gap-[6px]"
                  >
                    <input
                      autoFocus
                      value={draft}
                      onChange={(e) => {
                        setDraft(e.target.value);
                        setAddError(null);
                      }}
                      placeholder="claude-opus-6"
                      spellCheck={false}
                      aria-label={tx("Model adı")}
                      className="h-[26px] min-w-0 flex-1 rounded-[4px] border border-line bg-field px-[8px] font-mono text-[11.5px] text-fg outline-none placeholder:text-fg-ghost focus:border-accent-line"
                    />
                    <button type="submit" className="h-[26px] flex-none rounded-[4px] border border-line px-[10px] text-[11px] text-fg-soft transition-colors hover:border-accent-line hover:bg-hover-strong">
                      {tx("Ekle")}
                    </button>
                  </form>
                  <span className={`block pt-[4px] text-[10.5px] leading-[1.4] ${addError ? "text-danger" : "text-fg-faint"}`}>
                    {addError ?? tx("Anthropic'in duyurduğu tam adı yaz. Bütün ajanlarda seçilebilir olur.")}
                  </span>
                </div>
              ) : (
                <button
                  onClick={() => setAdding(true)}
                  className="flex h-[26px] w-full items-center gap-[6px] rounded-[4px] px-[8px] text-[11px] text-fg-subtle transition-colors hover:bg-hover-strong hover:text-fg-muted"
                >
                  <Plus size={11} strokeWidth={2.2} />
                  {tx("Model ekle…")}
                </button>
              ))}
          </Section>

          {features.effort && (
            // Gemini'de "Varsayılan" efor yok: her sürüm ayrı model, varsayılan modelin satırında.
            <Section label={tx("Efor")} aside={features.effortInModel ? undefined : <EffortDefaultButton value={effort} onChange={chooseEffort} />}>
              {effortScale ? (
                <div className="px-[4px] pb-[2px]">
                  <EffortScale value={effort} onChange={chooseEffort} inlineDefault={false} allowed={allowedEfforts} />
                </div>
              ) : (
                <span className="block px-[8px] pb-[4px] text-[10.5px] leading-[1.4] text-fg-faint">
                  {family ? tx("Bu modelin efor seçeneği yok") : tx("Efor, listeden bir model seçince ayarlanır")}
                </span>
              )}
            </Section>
          )}

          {features.permission ? (
            <Section
              label={tx("İzin modu")}
              aside={
                live && sessionId ? (
                  <button
                    onClick={() => setCalibrating((v) => !v)}
                    title={tx("Terminalin alt çubuğundaki mod farklıysa buradan düzelt")}
                    className="rounded-[4px] px-[6px] py-[1px] text-[10.5px] text-fg-subtle transition-colors hover:text-fg-muted"
                  >
                    {liveMode ? tx("Şu an: {mode}", { mode: livePermissionLabel(liveMode) }) : tx("Mevcut mod bilinmiyor")}
                  </button>
                ) : undefined
              }
            >
              {live && sessionId && (calibrating || !liveMode) && (
                <div className="mx-[8px] mb-[6px] rounded-[4px] border border-line-soft bg-field px-[8px] py-[6px]">
                  <div className="pb-[5px] text-[10.5px] leading-[1.4] text-fg-faint">
                    {liveMode ? tx("Terminalin alt çubuğunda yazan mod:") : tx("Oturum varsayılan modla açıldı. Terminalin alt çubuğunda yazan modu işaretle, sonra geçiş yapılabilir:")}
                  </div>
                  <div className="grid grid-cols-2 gap-[4px]">
                    {MODE_CYCLE.map((m) => (
                      <button
                        key={m}
                        onClick={() => {
                          setLiveMode(sessionId, m);
                          setCalibrating(false);
                        }}
                        className="h-[22px] truncate rounded-[4px] border border-line text-[11px] text-fg-soft transition-colors hover:border-accent-line hover:bg-hover-strong"
                        style={m === liveMode ? { borderColor: "var(--color-accent-line)", background: "var(--color-accent-tint)" } : undefined}
                      >
                        {livePermissionLabel(m)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {PERMISSION_OPTIONS.map(permissionRow)}
              {permissionRow(PLAN_OPTION)}
            </Section>
          ) : (
            <Section label={tx("İzin modu")}>
              <div className="mx-[8px] mb-[2px] flex items-start gap-[8px] text-[11px] leading-[1.4] text-fg-muted">
                <Lock size={12} strokeWidth={1.8} className="mt-[2px] flex-none text-fg-subtle" />
                {tx("Sabit; sınırın dışındaki her adım onay sorar.")}
              </div>
            </Section>
          )}

          <div className="flex-none border-t border-line-soft px-[12px] py-[8px] text-[10.5px] leading-[1.4]">
            {note ? (
              <span className={result === "applied" ? "text-ok-soft" : "text-accent-soft"}>{note}</span>
            ) : (
              <span className="text-fg-faint">
                {!features.liveSwitch
                  ? tx("Ajanın bir sonraki oturumunda geçerli.")
                  : live && locked
                    ? tx("Ajan onay bekliyor — izin modu önce cevaplanınca değişir.")
                    : live
                      ? features.permission
                        ? tx("Model, efor ve izin modu açık oturuma anında geçer.")
                        : tx("Model ve efor açık oturuma anında geçer.")
                      : tx("Ajanın bir sonraki oturumunda geçerli.")}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function GroupLabel({ label, hint }: { label: string; hint?: string }) {
  return (
    <div className="flex items-baseline gap-[8px] px-[8px] pt-[6px] pb-[3px]">
      <span className="flex-none text-[10px] font-medium text-fg-subtle">{label}</span>
      {hint && <span className="truncate text-[10px] text-fg-faint">{hint}</span>}
    </div>
  );
}

function Section({ label, aside, children }: { label: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-none flex-col border-b border-line-soft px-[4px] pt-[8px] pb-[6px] last:border-b-0">
      <div className="flex items-center px-[8px] pb-[5px]">
        <span className="flex-1 text-[10.5px] font-semibold tracking-[.06em] text-fg-subtle uppercase">{label}</span>
        {aside}
      </div>
      {children}
    </div>
  );
}
