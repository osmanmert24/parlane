"use client";

import { useEffect, useState } from "react";
import { GitMerge, KeyRound, RefreshCw, Settings2, X } from "lucide-react";
import type { AccountsResult, Agent, AiReviewerTarget, AiReviewMode, CheckCommandInfo, CliEngine, EngineAccount, LanguageId, ThemeId, WorkspaceInfo } from "@/types";
import { LOGIN_COMMANDS, cliLabel, sidebarModelLabel } from "@/lib/agentOptions";
import { REVIEW_ENGINES, engineReady } from "@/lib/aiReview";
import { LANGUAGES, locale, tx } from "@/lib/i18n";

// Ayarlar (2026-10-29, kullanıcı isteği: "sade, anlaşılır, önemli şeyler").
// Solda bölümler, sağda gruplanmış kartlar. Eski penceredeki Workspace bölümü
// kaldırıldı — kenar çubuğu aynı işi yapıyor (proje ekleme, git init); rol
// kartlarındaki araç adı çipleri de (okunmuyordu) tek satırlık özete indi.
// 2026-11-09: görünüm seçeneği eklendi (eskiden sadece koyu). Üçü de siyah+sarı
// kimliği taşır; terminaller her görünümde koyu kalır.
// 2026-11-18: "Başlangıç sekmesi" kalktı — Chat sekmesi kaldırıldı, tek görünüm.
// 2026-11-23: "Hesaplar" — CLI'ların bu bilgisayardaki giriş durumu
// (main/accounts.js, kullanıcı isteği: bilgi PC'den okunur, ürün saklamaz).
// 2026-11-30: arayüz dili (İngilizce varsayılan, Türkçe seçilebilir; lib/i18n.ts).
// 2026-12-05: "Roller" bölümü kalktı — roller üründen çıktı (kullanıcı kararı).
// 2026-12-05: Birleştirme'ye "Yapay zekâ kod denetimi":
// mod (Elle varsayılan — sürpriz kota yok), varsayılan inceleyici, oto-düzeltme.

type SectionKey = "general" | "accounts" | "merge";

const SECTIONS: { key: SectionKey; label: string; icon: typeof Settings2; title: string; subtitle: string }[] = [
  { key: "general", get label() { return tx("Genel"); }, icon: Settings2, get title() { return tx("Genel"); }, get subtitle() { return tx("Dil, görünüm, açılış ve sürüm."); } },
  { key: "accounts", get label() { return tx("Hesaplar"); }, icon: KeyRound, get title() { return tx("Hesaplar"); }, get subtitle() { return tx("Bu bilgisayardaki CLI'lar ve giriş durumu."); } },
  { key: "merge", get label() { return tx("Birleştirme"); }, icon: GitMerge, get title() { return tx("Birleştirme"); }, get subtitle() { return tx("Ajanların işi ana koda nasıl girer."); } },
];

// Örnek renkler `data-theme` ile aynı anda değişemeyeceği için sınıf değil,
// globals.css'teki tema bloklarının sabit tonları (tek istisna bu önizleme).
const THEME_OPTIONS: { key: ThemeId; label: string; description: string; page: string; card: string }[] = [
  { key: "night", get label() { return tx("Siyah"); }, get description() { return tx("Tam siyah zemin"); }, page: "#000000", card: "#141414" },
  { key: "graphite", get label() { return tx("Grafit"); }, get description() { return tx("Biraz daha açık, yumuşak koyu"); }, page: "#141417", card: "#2a2a30" },
  { key: "cream", get label() { return tx("Krem"); }, get description() { return tx("Açık tema, terminaller koyu"); }, page: "#e3ddcf", card: "#fcf9f2" },
];

interface SettingsModalProps {
  sidebarOpenDefault: boolean;
  onChangeSidebarOpenDefault: (value: boolean) => void;
  autoMerge: boolean;
  onChangeAutoMerge: (value: boolean) => void;
  checkBeforeApprove: boolean;
  onChangeCheckBeforeApprove: (value: boolean) => void;
  aiReviewMode: AiReviewMode;
  onChangeAiReviewMode: (mode: AiReviewMode) => void;
  aiReviewDefaultTarget: AiReviewerTarget;
  onChangeAiReviewDefaultTarget: (target: AiReviewerTarget) => void;
  aiReviewAutoFix: boolean;
  onChangeAiReviewAutoFix: (value: boolean) => void;
  /** Aktif projenin ajanları (varsayılan inceleyici listesi). */
  agents: Agent[];
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
  language: LanguageId;
  onChangeLanguage: (language: LanguageId) => void;
  /** Kontrol komutu proje başına — aktif proje. */
  workspace: WorkspaceInfo | null;
  /** null = açılış kontrolü sürüyor. */
  accounts: AccountsResult | null;
  onRefreshAccounts: () => Promise<void>;
  onClose: () => void;
}

export function SettingsModal(props: SettingsModalProps) {
  const [section, setSection] = useState<SectionKey>("general");
  const current = SECTIONS.find((s) => s.key === section)!;

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center modal-scrim">
      <div onClick={props.onClose} className="absolute inset-0" />
      <div className="modal-card relative flex h-[min(560px,calc(100dvh-48px))] w-[min(760px,calc(100vw-48px))] overflow-hidden">
        <nav className="flex w-[180px] flex-none flex-col gap-[2px] border-r border-line-soft p-[10px]">
          <span className="px-[8px] pt-[6px] pb-[10px] font-display text-[11.5px] font-semibold tracking-[.11em] text-fg-subtle uppercase">{tx("Ayarlar")}</span>
          {SECTIONS.map((s) => {
            const on = s.key === section;
            const Icon = s.icon;
            return (
              <button
                key={s.key}
                onClick={() => setSection(s.key)}
                aria-current={on ? "page" : undefined}
                className="flex items-center gap-[9px] rounded-[5px] px-[9px] py-[7px] text-left text-[12.5px] transition-colors"
                style={on ? { background: "var(--color-hover-strong)", color: "var(--color-fg-strong)" } : { color: "var(--color-fg-muted)" }}
              >
                <Icon size={13} strokeWidth={1.8} style={{ color: on ? "var(--color-accent)" : "var(--color-fg-subtle)" }} />
                {s.label}
              </button>
            );
          })}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-none items-start gap-[10px] px-[22px] pt-[20px] pb-[14px]">
            <div className="flex flex-col gap-[3px]">
              <span className="font-display text-[16px] font-semibold text-fg-strong">{current.title}</span>
              <span className="text-[11.5px] text-fg-faint">{current.subtitle}</span>
            </div>
            <span className="flex-1" />
            <button onClick={props.onClose} aria-label={tx("Kapat")} className="flex h-[26px] w-[26px] items-center justify-center rounded-[5px] transition-colors hover:bg-hover-strong">
              <X size={12} strokeWidth={2.2} className="text-fg-subtle" />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto px-[22px] pb-[22px]">
            {section === "general" && <GeneralSection {...props} />}
            {section === "accounts" && <AccountsSection {...props} />}
            {section === "merge" && <MergeSection {...props} />}
          </div>
        </div>
      </div>
    </div>
  );
}

function GeneralSection({ sidebarOpenDefault, onChangeSidebarOpenDefault, theme, onChangeTheme, language, onChangeLanguage }: SettingsModalProps) {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    window.api.invoke("app:version").then(setVersion);
  }, []);

  return (
    <>
      <Group label={tx("Dil")}>
        {/* Dil adları kendi dillerinde yazılır, çevrilmez. */}
        <Row title={tx("Arayüz dili")} description={tx("Ajanların cevap dili bundan etkilenmez.")}>
          <div className="flex rounded-[6px] border border-line p-[2px]">
            {LANGUAGES.map((l) => {
              const on = language === l.id;
              return (
                <button
                  key={l.id}
                  onClick={() => onChangeLanguage(l.id)}
                  aria-pressed={on}
                  className={`rounded-[4px] px-[10px] py-[3px] text-[12px] transition-colors ${on ? "bg-accent-tint font-medium text-accent-soft" : "text-fg-muted hover:text-fg"}`}
                >
                  {l.label}
                </button>
              );
            })}
          </div>
        </Row>
      </Group>

      <Group label={tx("Görünüm")}>
        <div className="grid grid-cols-3 gap-[8px] p-[10px]">
          {THEME_OPTIONS.map((t) => {
            const on = theme === t.key;
            return (
              <button
                key={t.key}
                onClick={() => onChangeTheme(t.key)}
                aria-pressed={on}
                className={`flex flex-col gap-[7px] rounded-[7px] border p-[7px] text-left transition-colors ${on ? "border-accent bg-accent-tint" : "border-line-soft hover:border-line-strong"}`}
              >
                <span className="relative flex h-[52px] items-end gap-[4px] overflow-hidden rounded-[4px] p-[5px]" style={{ background: t.page }}>
                  <span className="h-full flex-1 rounded-[3px]" style={{ background: t.card }} />
                  <span className="h-full flex-[1.4] rounded-[3px] bg-term" />
                  <span className="absolute top-[9px] left-[9px] h-[5px] w-[14px] rounded-full bg-accent" />
                </span>
                <span className="flex flex-col gap-px px-[2px]">
                  <span className={`text-[12px] font-medium ${on ? "text-accent-soft" : "text-fg"}`}>{t.label}</span>
                  <span className="text-[10.5px] leading-[1.3] text-fg-faint">{t.description}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Group>

      <Group label={tx("Açılış")}>
        <Row title={tx("Kenar çubuğu açık başlasın")} description={tx("Soldaki proje ve ajan listesi.")}>
          <Toggle checked={sidebarOpenDefault} onChange={onChangeSidebarOpenDefault} label={tx("Kenar çubuğu açık başlasın")} />
        </Row>
      </Group>

      <Group label={tx("Sürüm")}>
        <Row title={`Parlane ${version ?? ""}`} description={tx("Geliştirme sürümü.")} />
      </Group>
    </>
  );
}

function AccountsSection({ accounts, onRefreshAccounts }: SettingsModalProps) {
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    try {
      await onRefreshAccounts();
    } finally {
      setRefreshing(false);
    }
  }

  const checkedAt = accounts && new Date(accounts.checkedAt).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  const busy = refreshing || !accounts;

  return (
    <>
      <Group label={tx("Motorlar")}>
        {!accounts ? <Row title={tx("Kontrol ediliyor…")} /> : accounts.accounts.map((a) => <AccountRow key={a.cli} account={a} />)}
      </Group>
      <div className="flex items-start gap-[12px]">
        <span className="flex-1 text-[11px] leading-[1.45] text-fg-faint">
          {tx("Bilgiler her seferinde bilgisayarındaki CLI'lardan okunur; Parlane e-posta, token ya da anahtar saklamaz. Uygulama açılırken bir kez kontrol edilir.")}
          {checkedAt && ` ${tx("Son kontrol: {time}.", { time: checkedAt })}`}
        </span>
        <button
          onClick={refresh}
          disabled={busy}
          className="flex flex-none items-center gap-[6px] rounded-[4px] border border-line bg-raised px-[10px] py-[5px] text-[11px] text-fg-soft transition-colors hover:bg-hover-strong disabled:opacity-50"
        >
          <RefreshCw size={11} strokeWidth={2} className={busy ? "animate-spin" : undefined} />
          {tx("Yeniden kontrol et")}
        </button>
      </div>
    </>
  );
}

function AccountRow({ account: a }: { account: EngineAccount }) {
  const title = a.version ? `${cliLabel(a.cli)} ${a.version}` : cliLabel(a.cli);
  const login = LOGIN_COMMANDS[a.cli];
  const description = !a.installed
    ? tx("Bu bilgisayarda kurulu değil.")
    : a.loggedIn
      ? [a.method, a.email, a.plan && `plan: ${a.plan}`, a.note].filter(Boolean).join(" · ")
      : [a.note ?? tx("Giriş yapılmamış."), login && tx("Terminalde `{cmd}` ile giriş yapabilirsin.", { cmd: login })].filter(Boolean).join(" ");
  const state = !a.installed
    ? { label: tx("Kurulu değil"), color: "var(--color-fg-subtle)", border: "var(--color-line)" }
    : a.loggedIn
      ? { label: tx("Bağlı"), color: "var(--color-ok)", border: "var(--color-ok-line)" }
      : { label: tx("Bağlı değil"), color: "var(--color-danger)", border: "var(--color-danger-line)" };
  return (
    <Row title={title} description={description}>
      <span className="rounded-[4px] border px-[7px] py-[2px] text-[10.5px] font-medium" style={{ color: state.color, borderColor: state.border }}>
        {state.label}
      </span>
    </Row>
  );
}

function MergeSection(props: SettingsModalProps) {
  const { autoMerge, onChangeAutoMerge, checkBeforeApprove, onChangeCheckBeforeApprove, workspace } = props;
  return (
    <>
      <Group label={tx("Onay")}>
        <Row
          title={tx("Otomatik birleştir")}
          description={tx("Ajan durunca (turu bitti, bir şey sormuyor) iş 15 sn sonra onay beklemeden ana koda girer; kartta geri sayım ve “Bekle” görünür, sonra “Geri al”. Board görevinde ajan görevi kanıtla kapatınca hemen girer. Çakışırsa iş ajana gider, çözünce yine kendiliğinden girer.")}
        >
          <Toggle checked={autoMerge} onChange={onChangeAutoMerge} label={tx("Otomatik birleştir")} />
        </Row>
        <Row
          title={tx("Onaydan önce kontrol")}
          description={tx("İş ana koda birleşince projenin kontrol komutu (typecheck, test) çalışır. Kırılırsa birleştirme geri alınır, iş incelemede kalır; hatayı ajana gönderebilir ya da yine de onaylayabilirsin. Otomatik birleştirmede de çalışır. En fazla 5 dakika.")}
        >
          <Toggle checked={checkBeforeApprove} onChange={onChangeCheckBeforeApprove} label={tx("Onaydan önce kontrol")} />
        </Row>
      </Group>
      {/* Proje değişince düzenleme kutusu sıfırlansın. */}
      {checkBeforeApprove && workspace && <CheckCommandGroup key={workspace.path} workspace={workspace} />}
      <AiReviewGroup {...props} />
    </>
  );
}

const AI_REVIEW_MODES: { id: AiReviewMode; label: () => string }[] = [
  { id: "manual", label: () => tx("Elle (önerilen)") },
  { id: "auto", label: () => tx("Otomatik") },
];

// Varsayılan inceleyicinin <select> değeri: "auto", "agent:<id>", "engine:<cli>".
function targetValue(t: AiReviewerTarget): string {
  return t.kind === "auto" ? "auto" : t.kind === "agent" ? `agent:${t.agentId}` : `engine:${t.cli}`;
}

function parseTargetValue(value: string): AiReviewerTarget {
  if (value.startsWith("agent:")) return { kind: "agent", agentId: value.slice(6) };
  if (value.startsWith("engine:")) return { kind: "engine", cli: value.slice(7) as CliEngine };
  return { kind: "auto" };
}

function AiReviewGroup({ aiReviewMode, onChangeAiReviewMode, aiReviewDefaultTarget, onChangeAiReviewDefaultTarget, aiReviewAutoFix, onChangeAiReviewAutoFix, agents, accounts }: SettingsModalProps) {
  const value = targetValue(aiReviewDefaultTarget);
  // Kayıtlı ajan bu projede yoksa (silindi ya da başka projede) yine seçili görünsün.
  const missingAgent = aiReviewDefaultTarget.kind === "agent" && !agents.some((a) => a.id === aiReviewDefaultTarget.agentId);
  return (
    <Group label={tx("Yapay zekâ kod denetimi")}>
      <Row
        title={tx("Denetim modu")}
        description={tx("Elle: Takip'te ve inceleme penceresinde “Denetle” ile. Otomatik: ajan işini bitirince kendiliğinden denetlenir; kritik sorun bulunursa otomatik birleştirme durur. Her denetim inceleyici motorun aboneliğinden kısa bir çağrı harcar.")}
      >
        <div className="flex rounded-[6px] border border-line p-[2px]">
          {AI_REVIEW_MODES.map((m) => {
            const on = aiReviewMode === m.id;
            return (
              <button
                key={m.id}
                onClick={() => onChangeAiReviewMode(m.id)}
                aria-pressed={on}
                className={`rounded-[4px] px-[10px] py-[3px] text-[12px] whitespace-nowrap transition-colors ${on ? "bg-accent-tint font-medium text-accent-soft" : "text-fg-muted hover:text-fg"}`}
              >
                {m.label()}
              </button>
            );
          })}
        </div>
      </Row>
      <Row
        title={tx("Varsayılan inceleyici")}
        description={tx("Otomatik: varsa farklı motordaki bir ajan, yoksa başka bir ajan (aynı motor da olur), o da yoksa taze oturum. İnceleyici salt okunur çalışır, dosyalara dokunmaz.")}
      >
        <select
          value={value}
          onChange={(e) => onChangeAiReviewDefaultTarget(parseTargetValue(e.target.value))}
          aria-label={tx("Varsayılan inceleyici")}
          className="h-[28px] max-w-[220px] rounded-[6px] border border-line bg-field px-[8px] text-[12px] text-fg outline-none focus:border-accent-line"
        >
          <option value="auto">{tx("Otomatik")}</option>
          {(agents.length > 0 || missingAgent) && (
            <optgroup label={tx("Projedeki ajanlar")}>
              {missingAgent && <option value={value}>{tx("Silinmiş ajan")}</option>}
              {agents.map((a) => (
                <option key={a.id} value={`agent:${a.id}`}>
                  {a.name} · {sidebarModelLabel(a)}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label={tx("Doğrudan motor (taze oturum)")}>
            {REVIEW_ENGINES.map((cli) => (
              <option key={cli} value={`engine:${cli}`} disabled={engineReady(accounts?.accounts, cli) === false}>
                {engineReady(accounts?.accounts, cli) === false ? tx("{cli} (bağlı değil)", { cli: cliLabel(cli) }) : cliLabel(cli)}
              </option>
            ))}
          </optgroup>
        </select>
      </Row>
      {aiReviewMode === "auto" && (
        <Row title={tx("Otomatik düzeltme")} description={tx("Kritik sorun çıkarsa bulgular yazan ajana en fazla 1 tur kendiliğinden gönderilir; ikinci turda yine çıkarsa seni bekler.")}>
          <Toggle checked={aiReviewAutoFix} onChange={onChangeAiReviewAutoFix} label={tx("Otomatik düzeltme")} />
        </Row>
      )}
    </Group>
  );
}

// Kontrol komutu proje başına (main/check.js): package.json'dan bulunan
// önerilir, kullanıcı düzeltebilir; boş bırakılırsa bulunana döner.
function CheckCommandGroup({ workspace }: { workspace: WorkspaceInfo }) {
  const [info, setInfo] = useState<CheckCommandInfo | null>(null);
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    window.api.invoke("check:commandInfo", workspace.path).then((next) => {
      setInfo(next);
      setValue(next.command ?? "");
    });
  }, [workspace.path]);

  async function save() {
    await window.api.invoke("check:setCommand", workspace.path, value);
    const next = await window.api.invoke("check:commandInfo", workspace.path);
    setInfo(next);
    setValue(next.command ?? "");
    setSaved(true);
  }

  const dirty = !!info && value.trim() !== (info.command ?? "");
  const hint = !info
    ? tx("Yükleniyor…")
    : info.customCommand
      ? tx("Elle girildi. Otomatik bulunan: {cmd} (boş bırakıp kaydet → ona döner)", { cmd: info.detectedCommand ?? tx("yok") })
      : info.detectedCommand
        ? tx("package.json'dan otomatik bulundu.")
        : tx("package.json'da typecheck/test/lint bulunamadı — komut yazılmazsa bu projede kontrol atlanır.");

  return (
    <Group label={tx("Kontrol komutu — {name}", { name: workspace.name })}>
      <div className="flex flex-col gap-[6px] px-[14px] py-[11px]">
        <div className="flex items-center gap-[6px]">
          <input
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setSaved(false);
            }}
            onKeyDown={(e) => e.key === "Enter" && dirty && save()}
            placeholder="npm run typecheck && npm test"
            spellCheck={false}
            className="min-w-0 flex-1 rounded-[4px] border border-line-soft bg-sunken px-[8px] py-[5px] font-mono text-[11px] text-fg outline-none focus:border-accent-line"
          />
          <button
            onClick={save}
            disabled={!dirty}
            className="flex-none rounded-[4px] bg-accent px-[10px] py-[5px] text-[11px] font-semibold text-accent-text transition-colors hover:bg-accent-hover disabled:opacity-40"
          >
            {tx("Kaydet")}
          </button>
        </div>
        <span className="text-[10.5px] leading-[1.45] text-fg-faint">{saved && !dirty ? `${tx("Kaydedildi.")} ` : ""}
          {hint}</span>
      </div>
    </Group>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-[8px]">
      <span className="text-[11px] font-medium text-fg-subtle">{label}</span>
      <div className="flex flex-col overflow-hidden rounded-[5px] border border-line bg-field">{children}</div>
    </div>
  );
}

function Row({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-[14px] border-b border-line-soft px-[14px] py-[11px] last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="text-[12.5px] font-medium text-fg">{title}</span>
        {description && <span className="text-[11px] leading-[1.45] text-fg-faint">{description}</span>}
      </div>
      {children && <div className="flex-none">{children}</div>}
    </div>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="relative h-[20px] w-[36px] rounded-full border transition-colors"
      style={{
        background: checked ? "var(--color-accent)" : "var(--color-raised)",
        borderColor: checked ? "var(--color-accent)" : "var(--color-line-strong)",
      }}
    >
      <span
        className="absolute top-[2px] h-[14px] w-[14px] rounded-full transition-all"
        style={{ left: checked ? 18 : 2, background: checked ? "var(--color-accent-text)" : "var(--color-fg-subtle)" }}
      />
    </button>
  );
}
