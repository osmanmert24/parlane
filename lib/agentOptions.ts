import type { Agent, AgentEffort, AgentPermissionMode, CliEngine, CliOption, EngineModel, EngineModelFamily, LivePermissionMode, ClaudeModelOption } from "@/types";
import { tx } from "@/lib/i18n";

// Ajan ekleme penceresindeki motor seçici. Codex ve Gemini: main/engines
// adaptörleri. OpenCode'un adaptörü yok — listede gösterilmez,
// seçilirse main açık hatayla reddeder.
export const CLI_OPTIONS: CliOption[] = [
  { key: "claude-code", name: "Claude Code", vendor: "Anthropic", hue: "#e3b34a" },
  { key: "codex", name: "Codex CLI", vendor: "OpenAI", hue: "#7fb08c" },
  { key: "gemini", name: "Gemini CLI", vendor: "Google", hue: "#8fa8d4" },
  { key: "opencode", name: "OpenCode CLI", vendor: "Açık kaynak", hue: "#b89ad4", soon: true },
];

// Ajan oluşturma, sağ tık → Ayarlar ve terminal panosundaki model çipinin
// ortak seçenekleri. "" = bayrak verilmez, kullanıcının kendi Claude Code
// varsayılanı. Fiyat gösterilmiyor — ölçmediğimiz bir şeyi yazmıyoruz (Kısıt #6).
//
// Tam model adları claude v2.1.308 ile doğrulandı (spike 2026-10-28, `-p
// --model <ad>`): hepsi çalıştı; Fable 5.1 Pro planda "usage credits" istiyor.
// Sürüm seçilebilsin diye tam adlar ana seçenek.
// latest (2026-12-01): Claude CLI model listesi vermiyor, bu liste üründe
// sabit — yeni model çıkınca ürün güncellenmeden geçilebilsin diye takma
// adlar da var. Spike (2026-12-01, `-p --model <ad> --output-format json`
// modelUsage): opus → claude-opus-5-5, sonnet → claude-sonnet-5-5, haiku →
// claude-haiku-5-5; fable de tanınıyor (kredi istedi). Eski kayıtlardaki
// takma adlar da böylece aynı seçeneğe düşer.
// previous: önceki nesil — sadece çipin menüsünde, ayar pencerelerinde
// kalabalık etmesin diye gizli (seçiliyse yine görünür).
export const MODEL_OPTIONS: ClaudeModelOption[] = [
  { value: "", get label() { return tx("Varsayılan"); }, get hint() { return tx("Senin Claude Code ayarın"); } },
  { value: "claude-opus-5-5", label: "Opus 5.5" },
  { value: "claude-sonnet-5-5", label: "Sonnet 5.5" },
  { value: "claude-haiku-5-5", label: "Haiku 5.5" },
  { value: "claude-fable-5-1", label: "Fable 5.1", get hint() { return tx("Planına göre kullanım kredisi ister"); } },
  { value: "opus", label: "Opus", latest: true },
  { value: "sonnet", label: "Sonnet", latest: true },
  { value: "haiku", label: "Haiku", latest: true },
  { value: "claude-opus-5", label: "Opus 5", previous: true },
  { value: "claude-sonnet-5", label: "Sonnet 5", previous: true },
  { value: "claude-haiku-4-5", label: "Haiku 4.5", previous: true },
  { value: "claude-opus-4-8", label: "Opus 4.8", previous: true },
];

const MODEL_ALIAS_LABELS: Record<string, string> = { fable: "Fable" };

export function modelLabel(model: string | undefined): string {
  if (!model) return tx("Varsayılan");
  const option = MODEL_OPTIONS.find((o) => o.value === model);
  // Listenin içinde başlık altında "Opus" yeter; çipte ve kenar çubuğunda
  // tek başına "Opus 5.5"ten ayrılsın.
  if (option?.latest) return tx("{model} (en yeni)", { model: option.label });
  return option?.label ?? MODEL_ALIAS_LABELS[model] ?? model;
}

// Elle eklenen model adı (çip → "Model ekle"). Main adı olduğu gibi
// `--model`'e ve açık oturumda `/model <ad>` diye PTY'ye yazıyor — boşluk ve
// satır sonu girerse terminale ayrı komut gider, o yüzden dar bir karakter
// kümesi (claude-opus-6, opus[1m], tam adlar). Yanlış ad CLI'da
// "unrecognized_model" verir (spike 2026-12-01), burada denenmez.
const MODEL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:@[\]-]{0,79}$/;

export function checkModelName(raw: string, existing: string[]): { value: string } | { error: string } {
  const value = raw.trim();
  if (!value) return { error: tx("Model adını yaz") };
  if (!MODEL_NAME_RE.test(value)) return { error: tx("Sadece harf, rakam ve . - _ : @ [ ] kullanılabilir") };
  if (MODEL_OPTIONS.some((o) => o.value === value) || existing.includes(value)) return { error: tx("Bu model listede zaten var") };
  return { value };
}

/** Sabit liste + elle eklenenler (lib/customModels). Eklenenin etiketi adın kendisi. */
export function claudeModelOptions(custom: string[]): ClaudeModelOption[] {
  return [...MODEL_OPTIONS, ...custom.map((value) => ({ value, label: value, custom: true }))];
}

// Kenar çubuğundaki kısa model adı. Codex/Gemini'de model boşsa "Varsayılan"
// hangi motor olduğunu söylemez — oturumun hook'tan bildirdiği model
// (liveModel, 2026-12-02: Gemini'de CLI'ın varsayılanı neyse o), o da yoksa
// (ilk mesajdan önce) motor adı yazılır; model adı CLI'ın kendi listesinden
// geldiği için (gpt-5.6-terra…) olduğu gibi.
export function agentModelLabel(agent: Pick<Agent, "cli" | "model">, liveModel?: string): string {
  if (agent.cli === "claude-code") return modelLabel(agent.model);
  return agent.model || liveModel || cliLabel(agent.cli);
}

// Kenar çubuğundaki mikro etiket (2026-12-05):
// ham CLI kimliği (gemini-4-neon-high, gpt-5.6-codex-preview) satırın yarısını
// yiyip kesiliyordu. Efor eki, sağlayıcı öneki ve teknik sonekler (-preview,
// -latest, -exp, tarih) atılır, kalan sözcükler başlık harfiyle: "Gemini 4
// Neon", "GPT-5.6". Tam ad satırın title'ında agentModelLabel'dan kalır.
const MODEL_NOISE = /^(preview|latest|exp|experimental|\d{4}-?\d{2}-?\d{2}|\d{4})$/i;

export function sidebarModelLabel(agent: Pick<Agent, "cli" | "model">, liveModel?: string): string {
  if (agent.cli === "claude-code") return modelLabel(agent.model);
  const raw = agent.model || liveModel;
  if (!raw) return cliLabel(agent.cli);
  const id = raw.slice(raw.lastIndexOf("/") + 1);
  const base = splitEffortSuffix(id)?.base ?? id;
  const words: string[] = [];
  for (const w of base.split(/[-_\s]+/)) {
    // -preview-06-05 gibi: teknik ekten sonrası da gürültü.
    if (MODEL_NOISE.test(w)) break;
    // Sürüm parçaları birleşir: claude-sonnet-5-5 → "5.5".
    if (/^\d+$/.test(w) && /^\d+(\.\d+)*$/.test(words[words.length - 1] ?? "")) words[words.length - 1] += `.${w}`;
    else if (w) words.push(w);
  }
  if (words.length === 0) return cliLabel(agent.cli);
  if (/^gpt$/i.test(words[0]) && words[1]) {
    // Codex motorunda "codex" eki bilgi taşımaz: gpt-5.6-codex → GPT-5.6.
    return [`GPT-${words[1]}`, ...words.slice(2).filter((w) => !/^codex$/i.test(w)).map(titleWord)].join(" ");
  }
  return words.map(titleWord).join(" ");
}

const titleWord = (w: string) => (/^[a-z]+$/.test(w) ? w[0].toUpperCase() + w.slice(1) : w);

export const EFFORT_OPTIONS: { value: AgentEffort | ""; label: string }[] = [
  { value: "", get label() { return tx("Varsayılan"); } },
  { value: "low", get label() { return tx("Düşük"); } },
  { value: "medium", get label() { return tx("Orta"); } },
  { value: "high", get label() { return tx("Yüksek"); } },
  { value: "xhigh", get label() { return tx("Çok yüksek"); } },
  { value: "max", get label() { return tx("Maks"); } },
];

// Gemini (agy) eforu ayrı bayrakla değil modelin kimliğiyle seçiyor: `agy
// models` her seviyeyi ayrı model veriyor ("gemini-4-neon-high<TAB>Gemini 4
// Neon (High)", agy 1.5.21, 2026-12-02). Kullanıcı isteği (2026-12-02): aynı
// model tek seçenek, efor ölçekten. Satırlar burada toplanır; ajana yine CLI
// listesindeki tam kimlik kaydedilir (`--model gemini-4-neon-high`, main'de
// değişiklik yok). Hem kimlikte hem adda aynı ek varsa sürüm sayılır —
// "Orchestrator (Neon)" gibi adlar tek model kalır.
const EFFORT_ORDER: AgentEffort[] = ["low", "medium", "high", "xhigh", "max"];
const EFFORT_ID_SUFFIX = /-(low|medium|high|xhigh|max)$/i;
const EFFORT_LABEL_SUFFIX = /\s*\((low|medium|high|xhigh|max)\)$/i;

/** Kimliğin efor eki: "gemini-4-neon-high" → { base: "gemini-4-neon", effort: "high" }. */
export function splitEffortSuffix(model: string): { base: string; effort: AgentEffort } | undefined {
  const m = model.match(EFFORT_ID_SUFFIX);
  if (!m || m.index === undefined || m.index === 0) return undefined;
  return { base: model.slice(0, m.index), effort: m[1].toLowerCase() as AgentEffort };
}

export function groupEffortVariants(models: EngineModel[]): EngineModelFamily[] {
  const families: EngineModelFamily[] = [];
  const byBase = new Map<string, EngineModelFamily>();
  for (const m of models) {
    const id = splitEffortSuffix(m.value);
    const label = m.label.match(EFFORT_LABEL_SUFFIX);
    if (!id || !label || label[1].toLowerCase() !== id.effort) {
      families.push({ label: m.label, value: m.value, variants: [] });
      continue;
    }
    let family = byBase.get(id.base);
    if (!family) {
      family = { label: m.label.slice(0, label.index).trim() || id.base, value: m.value, variants: [] };
      byBase.set(id.base, family);
      families.push(family);
    }
    if (!family.variants.some((v) => v.effort === id.effort)) family.variants.push({ effort: id.effort, value: m.value });
  }
  for (const f of families) f.variants.sort((a, b) => EFFORT_ORDER.indexOf(a.effort) - EFFORT_ORDER.indexOf(b.effort));
  return families;
}

export function familyOf(families: EngineModelFamily[], model: string): EngineModelFamily | undefined {
  if (!model) return undefined;
  return families.find((f) => (f.variants.length ? f.variants.some((v) => v.value === model) : f.value === model));
}

/**
 * Satıra geçerken eldeki efor korunur; o modelde yoksa en yakını (eşitlikte
 * düşük olan — daha ucuz). Efor yoksa CLI listesinde ilk gelen sürüm.
 */
export function pickEffortVariant(family: EngineModelFamily, effort: AgentEffort | ""): string {
  if (!effort || !family.variants.length) return family.value;
  const want = EFFORT_ORDER.indexOf(effort);
  let best = family.variants[0];
  for (const v of family.variants) {
    if (Math.abs(EFFORT_ORDER.indexOf(v.effort) - want) < Math.abs(EFFORT_ORDER.indexOf(best.effort) - want)) best = v;
  }
  return best.value;
}

/** Ajanın görünen eforu: Gemini'de modelin kimliğinden, diğerlerinde kayıtlı ayardan. */
export function agentEffort(agent: Pick<Agent, "cli" | "model" | "effort">): AgentEffort | "" {
  const features = engineFeatures(agent.cli);
  if (!features.effort) return "";
  if (features.effortInModel) return splitEffortSuffix(agent.model ?? "")?.effort ?? "";
  return agent.effort ?? "";
}

// claude --permission-mode (v2.1.308 --help). "" = bayrak verilmez,
// kullanıcının kendi Claude Code ayarı geçerli. Hangisi seçilirse seçilsin onay
// soruları board'dan da cevaplanabiliyor; araç listesi (--tools) her modda geçerli.
export const PERMISSION_OPTIONS: { value: AgentPermissionMode | ""; label: string; hint: string }[] = [
  { value: "", get label() { return tx("Varsayılan"); }, get hint() { return tx("Senin Claude Code ayarın"); } },
  { value: "manual", get label() { return tx("Her şeyi sor"); }, get hint() { return tx("İzin listesi dışındaki her adımda sorar"); } },
  { value: "acceptEdits", get label() { return tx("Düzenlemeleri kabul et"); }, get hint() { return tx("Dosya düzenlemelerini sormaz, komutlarda sorar"); } },
  { value: "auto", get label() { return tx("Otomatik"); }, get hint() { return tx("Claude riskli gördüğünde sorar"); } },
];

// Plan modu ajana kaydedilmez (main yalnızca yukarıdaki üçünü kabul eder); sadece
// açık oturumda Shift+Tab ile geçilir — çipin izin modu bölümünde ayrıca listelenir.
export const PLAN_OPTION: { value: LivePermissionMode; label: string; hint: string } = {
  value: "plan",
  get label() { return tx("Plan modu"); },
  get hint() { return tx("Dosya değiştirmeden plan çıkarır — sadece açık oturumda"); },
};

export function livePermissionLabel(mode: LivePermissionMode): string {
  return mode === "plan" ? PLAN_OPTION.label : (PERMISSION_OPTIONS.find((o) => o.value === mode)?.label ?? mode);
}

const CLI_LABELS: Record<CliEngine, string> = { "claude-code": "Claude Code", codex: "Codex", gemini: "Gemini", opencode: "OpenCode" };

export function cliLabel(cli: CliEngine): string {
  return CLI_LABELS[cli] ?? cli;
}

// Giriş yapılmamışsa kullanıcının terminalde çalıştıracağı komut (Ayarlar →
// Hesaplar ve ajan ekleme penceresi).
export const LOGIN_COMMANDS: Partial<Record<CliEngine, string>> = {
  "claude-code": "claude auth login",
  codex: "codex login",
  // Gemini motoru Antigravity CLI (2026-12-01): ilk açılışta Google girişi.
  gemini: "agy",
};

// Motor başına ayarlar (main/engines adaptörleriyle aynı):
// - models: "claude" = yukarıdaki sabit liste; "cli" = CLI'ın kendi listesi
//   (engines:models — Codex ~/.codex/models_cache.json, Gemini = Antigravity
//   CLI `agy models`)
// - effort: efor seçimi (Codex: modelin desteklediği seviyeler)
// - effortInModel: efor modelin kimliğinde (Gemini/agy) — ölçek aynı modelin
//   başka sürümünü seçer, `agent.effort` kullanılmaz (groupEffortVariants)
// - permission: izin modu (Codex/Gemini'de sandbox/onay modu sabit)
// - liveSwitch: açık oturumda /model ile anlık geçiş (Claude, Gemini; Codex'te
//   yeni ayar bir sonraki oturumda geçerli)
// - planFirst: "Önce plan" (Gemini'nin kendi plan modu var, Codex'in yok)
// - boardApproval: onay isteği Takip'ten cevaplanabilir mi (Gemini: terminalden)
export interface EngineFeatures {
  models: "claude" | "cli" | false;
  effort: boolean;
  effortInModel: boolean;
  permission: boolean;
  liveSwitch: boolean;
  planFirst: boolean;
  boardApproval: boolean;
}

const ENGINE_FEATURES: Record<CliEngine, EngineFeatures> = {
  "claude-code": { models: "claude", effort: true, effortInModel: false, permission: true, liveSwitch: true, planFirst: true, boardApproval: true },
  codex: { models: "cli", effort: true, effortInModel: false, permission: false, liveSwitch: false, planFirst: false, boardApproval: true },
  gemini: { models: "cli", effort: true, effortInModel: true, permission: false, liveSwitch: true, planFirst: true, boardApproval: false },
  opencode: { models: false, effort: false, effortInModel: false, permission: false, liveSwitch: false, planFirst: false, boardApproval: false },
};

export function engineFeatures(cli: CliEngine): EngineFeatures {
  return ENGINE_FEATURES[cli] ?? ENGINE_FEATURES.opencode;
}
