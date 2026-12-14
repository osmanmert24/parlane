"use client";

import { useEffect } from "react";
import { ChevronDown, Folder, Info, Plus, TriangleAlert, X } from "lucide-react";
import { CLI_OPTIONS, EFFORT_OPTIONS, LOGIN_COMMANDS, PERMISSION_OPTIONS, claudeModelOptions, cliLabel, engineFeatures, modelLabel } from "@/lib/agentOptions";
import { useCustomModels } from "@/lib/customModels";
import type { AgentEffort, AgentPermissionMode, ClaudeModelOption, CliEngine, EngineAccount, NewAgentForm } from "@/types";
import { tx, txRich } from "@/lib/i18n";
import { shortcutLabel } from "@/lib/platform";

interface AddAgentModalProps {
  form: NewAgentForm;
  /** Ajanın ekleneceği proje — ajan sonradan başka projeye taşınmaz. */
  workspaceName: string;
  error: string | null;
  /** CLI hesap durumu (main/accounts.js); henüz okunmadıysa boş — uyarı çıkmaz. */
  accounts: EngineAccount[];
  onChange: (patch: Partial<NewAgentForm>) => void;
  onCreate: () => void;
  onClose: () => void;
}

const NAME_MAX = 40;

// 2026-12-08 sadeleştirme (kullanıcı isteği: "alt tarafı bir agent ekliyoruz,
// bu kadar karmaşık olmasına gerek yok"): 900px'lik iki sütunlu pencere —
// numaralı adımlar, önizleme, "ne yapabilir" listesi, kart kart izinler —
// tek sütunlu küçük bir forma indi: ad, motor, sonra Claude için üç açılır
// liste. Hepsi boş bırakılabilir (CLI'ın kendi ayarı) ve sonradan terminal
// panosundaki model çipinden değişir; motor sabittir. Codex/Gemini'de model
// eklerken seçilmez (2026-11-30 kararı): liste her açılışta çipte CLI'dan
// okunur. "Yakında" motorlar seçilemediği için listede gösterilmez.
export function AddAgentModal({ form, workspaceName, error, accounts, onChange, onCreate, onClose }: AddAgentModalProps) {
  const canCreate = form.name.trim().length > 0;
  const engineIssue = engineIssueOf(accounts, form.cli);
  const features = engineFeatures(form.cli);
  const permission = PERMISSION_OPTIONS.find((o) => o.value === form.permissionMode);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canCreate) onCreate();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canCreate, onCreate, onClose]);

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center modal-scrim">
      <div onClick={onClose} className="absolute inset-0" />
      <div className="modal-card relative flex max-h-[calc(100dvh-48px)] w-[min(460px,calc(100vw-48px))] flex-col overflow-hidden">
        <header className="flex flex-none items-center gap-[10px] border-b border-line-soft px-[18px] py-[14px]">
          <div className="flex min-w-0 flex-col gap-[3px]">
            <span className="font-display text-[15px] font-semibold tracking-[-0.01em] text-fg-strong">{tx("Yeni agent")}</span>
            <span className="flex min-w-0 items-center gap-[5px] text-[11.5px] text-fg-faint">
              <Folder size={11} strokeWidth={1.9} className="flex-none" />
              <span className="truncate">
                {txRich("{name} projesine eklenecek", { name: <span className="text-fg-muted">{workspaceName}</span> })}
              </span>
            </span>
          </div>
          <span className="flex-1" />
          <button onClick={onClose} aria-label={tx("Kapat")} className="flex h-[26px] w-[26px] flex-none items-center justify-center rounded-control transition-colors hover:bg-hover-strong">
            <X size={12} strokeWidth={2.2} className="text-fg-subtle" />
          </button>
        </header>

        <div className="flex min-h-0 flex-col gap-[16px] overflow-y-auto p-[18px]">
          <Field label={tx("Ad")}>
            <input
              autoFocus
              aria-label={tx("Ad")}
              value={form.name}
              onChange={(e) => onChange({ name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && canCreate) onCreate();
              }}
              placeholder={tx("örn. Elif")}
              maxLength={NAME_MAX}
              className="h-[34px] rounded-control border border-line bg-field px-[11px] text-[13px] text-fg-strong outline-none transition-colors placeholder:text-fg-ghost hover:border-line-strong focus:border-accent"
            />
          </Field>

          <Field label={tx("Motor")}>
            <div className="grid grid-cols-3 gap-[2px] rounded-control border border-line bg-field p-[2px]">
              {CLI_OPTIONS.filter((c) => !c.soon).map((c) => {
                const on = form.cli === c.key;
                const issue = engineIssueOf(accounts, c.key);
                return (
                  <button
                    key={c.key}
                    onClick={() => onChange({ cli: c.key, model: "", effort: "", permissionMode: "" })}
                    aria-pressed={on}
                    className={`flex h-[28px] min-w-0 items-center justify-center gap-[7px] rounded-[4px] px-[8px] text-[12px] transition-colors ${on ? "bg-raised font-semibold text-fg-strong shadow-[inset_0_0_0_1px_var(--color-line-strong)]" : "text-fg-muted hover:text-fg"}`}
                  >
                    <span className="h-[6px] w-[6px] flex-none rounded-full" style={{ background: c.hue, opacity: on ? 1 : 0.6 }} />
                    <span className="truncate">{c.name}</span>
                    {issue && (
                      <span title={issue === "missing" ? tx("Kurulu değil") : tx("Bağlı değil")} className="flex flex-none">
                        <TriangleAlert size={11} strokeWidth={2} className="text-danger-soft" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {engineIssue && <EngineWarning cli={form.cli} issue={engineIssue} />}
          </Field>

          {features.models === "claude" ? (
            <>
              <div className="grid grid-cols-2 gap-[10px]">
                <Field label="Model">
                  <ClaudeModelSelect value={form.model} onChange={(model) => onChange({ model })} />
                </Field>
                <Field label={tx("Efor")}>
                  <Select value={form.effort} onChange={(effort) => onChange({ effort: effort as AgentEffort | "" })} label={tx("Efor")}>
                    {EFFORT_OPTIONS.map((o) => (
                      <option key={o.value || "default"} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label={tx("İzinler")} hint={permission?.hint}>
                <Select value={form.permissionMode} onChange={(mode) => onChange({ permissionMode: mode as AgentPermissionMode | "" })} label={tx("İzinler")}>
                  {PERMISSION_OPTIONS.map((o) => (
                    <option key={o.value || "default"} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          ) : (
            <div className="flex items-start gap-[9px] rounded-control border border-line-soft bg-field px-[11px] py-[9px] text-[11.5px] leading-[1.5] text-fg-muted">
              <Info size={12} strokeWidth={1.9} className="mt-[3px] flex-none text-fg-subtle" />
              <span>{tx("CLI'ın varsayılan modeliyle başlar; model ve efor eklendikten sonra terminaldeki model çipinden seçilir. İzinler sabit: sınırın dışındaki her adım onay sorar.")}</span>
            </div>
          )}
        </div>

        <footer className="flex flex-none items-center gap-[8px] border-t border-line-soft px-[18px] py-[12px]">
          {error ? (
            <span className="flex min-w-0 items-center gap-[7px] text-[11.5px] text-danger-soft" title={error}>
              <TriangleAlert size={12} strokeWidth={2} className="flex-none" />
              <span className="truncate">{error}</span>
            </span>
          ) : (
            <span className="flex items-center gap-[6px] text-[11px] text-fg-faint">
              <Kbd>{shortcutLabel("↵")}</Kbd>
              {tx("oluştur")}
            </span>
          )}
          <span className="flex-1" />
          <button
            onClick={onClose}
            className="flex h-[30px] flex-none items-center rounded-control border border-line px-[12px] text-[12px] font-medium text-fg-muted transition-colors hover:border-line-strong hover:text-fg"
          >
            {tx("Vazgeç")}
          </button>
          <button
            onClick={onCreate}
            disabled={!canCreate}
            title={canCreate ? undefined : tx("Önce ajana bir ad ver")}
            className="flex h-[30px] flex-none items-center gap-[6px] rounded-control bg-accent px-[14px] text-[12px] font-semibold text-accent-text transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus size={13} strokeWidth={2.4} />
            {tx("Agent oluştur")}
          </button>
        </footer>
      </div>
    </div>
  );
}

type EngineIssue = "missing" | "signedOut";

// Sadece uyarı (kullanıcı kararı 2026-12-13): ajan yine eklenir, CLI sonra
// kurulup giriş yapılabilir. Durum okunmadıysa (açılışta okuma sürüyor) sessiz.
function engineIssueOf(accounts: EngineAccount[], cli: CliEngine): EngineIssue | null {
  const account = accounts.find((a) => a.cli === cli);
  if (!account) return null;
  if (!account.installed) return "missing";
  return account.loggedIn ? null : "signedOut";
}

function EngineWarning({ cli, issue }: { cli: CliEngine; issue: EngineIssue }) {
  const login = LOGIN_COMMANDS[cli];
  const text =
    issue === "missing"
      ? tx("{engine} bu bilgisayarda kurulu değil — ajan eklenir ama oturumu açılmaz. Kurduktan sonra Parlane'i yeniden aç.", { engine: cliLabel(cli) })
      : login
        ? tx("{engine} hesabına giriş yapılmamış. Terminalde `{cmd}` ile giriş yap; ajan yine eklenir.", { engine: cliLabel(cli), cmd: login })
        : tx("{engine} hesabına giriş yapılmamış; ajan yine eklenir.", { engine: cliLabel(cli) });
  return (
    <div className="flex items-start gap-[9px] rounded-control border border-danger-line bg-danger-tint px-[11px] py-[8px] text-[11.5px] leading-[1.5] text-danger-soft">
      <TriangleAlert size={12} strokeWidth={2} className="mt-[3px] flex-none" />
      <span className="select-text">{text}</span>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-[6px]">
      <span className="text-[11.5px] font-medium text-fg-subtle">{label}</span>
      {children}
      {hint && <span className="text-[10.5px] leading-[1.4] text-fg-faint">{hint}</span>}
    </div>
  );
}

function Select({ value, onChange, label, children }: { value: string; onChange: (v: string) => void; label: string; children: React.ReactNode }) {
  return (
    <span className="relative flex">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className="h-[32px] w-full min-w-0 appearance-none truncate rounded-control border border-line bg-field pr-[28px] pl-[10px] text-[12.5px] text-fg outline-none transition-colors hover:border-line-strong focus:border-accent"
      >
        {children}
      </select>
      <ChevronDown size={13} strokeWidth={2} className="pointer-events-none absolute top-1/2 right-[9px] -translate-y-1/2 text-fg-subtle" />
    </span>
  );
}

// Sürümler üstte; "Hep en yeni" takma adları ve elle eklenenler ayrı grupta
// ("Opus" ile "Opus 5.5" karışmasın). Önceki nesil sadece çipte — seçili olan
// (ya da eski kayıttan kalan bir ad) burada da görünür.
function ClaudeModelSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const all = claudeModelOptions(useCustomModels());
  const pinned = all.filter((o) => !o.latest && !o.custom && (!o.previous || o.value === value));
  if (value && !all.some((o) => o.value === value)) pinned.push({ value, label: modelLabel(value) });
  const option = (o: ClaudeModelOption) => (
    <option key={o.value || "default"} value={o.value}>
      {o.label}
    </option>
  );
  return (
    <Select value={value} onChange={onChange} label="Model">
      {pinned.map(option)}
      <optgroup label={tx("Hep en yeni")}>{all.filter((o) => o.latest).map(option)}</optgroup>
      {all.some((o) => o.custom) && <optgroup label={tx("Eklediklerin")}>{all.filter((o) => o.custom).map(option)}</optgroup>}
    </Select>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-[4px] border border-line bg-raised px-[5px] py-px font-mono text-[10px] text-fg-subtle">{children}</kbd>;
}
