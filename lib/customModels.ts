import { useSyncExternalStore } from "react";
import { checkModelName } from "@/lib/agentOptions";

// Kullanıcının elle eklediği Claude modelleri (2026-12-01). Claude CLI model
// listesi vermiyor; yeni bir sürüm çıkınca ürün güncellenmeden adı yazılıp
// eklenir, bütün ajanların model seçiminde görünür. Kalıcı yer settings
// tablosu (`claudeCustomModels`, JSON dizi) — localStorage yasak (Kısıt #8).
// Liste ilk kullanıldığında bir kez okunur; birden çok pano aynı listeyi görür.
const KEY = "claudeCustomModels";
const EMPTY: string[] = [];

let models: string[] = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function load() {
  if (loaded) return;
  loaded = true;
  window.api
    .invoke("settings:list")
    .then((settings) => {
      const parsed: unknown = JSON.parse(settings[KEY] ?? "[]");
      // Elle bozulmuş bir kayıt PTY'ye gitmesin: aynı kuraldan geçmeyen ad düşer.
      if (!Array.isArray(parsed)) return;
      const valid: string[] = [];
      for (const name of parsed) {
        if (typeof name === "string" && "value" in checkModelName(name, valid)) valid.push(name.trim());
      }
      models = valid;
      emit();
    })
    .catch(() => {});
}

function save(next: string[]) {
  models = next;
  emit();
  window.api.invoke("settings:set", KEY, JSON.stringify(next));
}

export function useCustomModels(): string[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      load();
      return () => listeners.delete(cb);
    },
    () => models,
    () => EMPTY
  );
}

/** Adı listeye ekler; geçersizse ya da zaten varsa hata metni döner. */
export function addCustomModel(raw: string): { value: string } | { error: string } {
  const checked = checkModelName(raw, models);
  if ("value" in checked) save([...models, checked.value]);
  return checked;
}

/** Listeden çıkarır. Bu modeli seçmiş ajanlar onu korur (çipte yine görünür). */
export function removeCustomModel(name: string) {
  save(models.filter((m) => m !== name));
}
