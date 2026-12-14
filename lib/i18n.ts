import { Fragment, createElement, type ReactNode } from "react";
import type { LanguageId } from "@/types";
import { EN } from "@/lib/i18n-en";

// Arayüz dili (2026-11-30, kullanıcı kararı: ürün İngilizce, Türkçe Ayarlar'dan
// seçilebilir). gettext deseni: kaynak metin Türkçe yazılır ve anahtarın
// kendisidir, `tx("Agent ekle")`; İngilizce karşılığı `lib/i18n-en.ts`'te.
// Karşılığı olmayan metin Türkçe kalır (geliştirmede konsola uyarı düşer) —
// yeni bir yazı eklerken sözlüğe de eklenir. Değişken: `tx("{n} agent çalışıyor", { n })`;
// İngilizce çoğul `|` ile: "{n} agent working|{n} agents working" (n === 1 → ilki).
//
// Dil modül değişkeninde; `useDockLayout` kökteki state'le birlikte değiştirir,
// ağaç yeniden çizilince her çağrı yeni dili okur. Modül düzeyindeki sabitler
// (seçenek listeleri, durum etiketleri) bu yüzden `tx`'i getter içinde çağırır.
// Fonksiyonun adı `t` değil: ajan/görev döngülerinde `t` zaten değişken adı.

let current: LanguageId = "en";

export const LANGUAGES: { id: LanguageId; label: string }[] = [
  { id: "en", label: "English" },
  { id: "tr", label: "Türkçe" },
];

export function setLanguage(lang: LanguageId) {
  current = lang;
  if (typeof document !== "undefined") document.documentElement.lang = lang;
}

export function getLanguage(): LanguageId {
  return current;
}

/** Tarih/saat biçimi için (`toLocaleString(locale(), …)`). */
export function locale(): string {
  return current === "tr" ? "tr-TR" : "en-US";
}

const warned = new Set<string>();

export function tx(text: string, vars?: Record<string, string | number>): string {
  let out = text;
  if (current === "en") {
    const en = EN[text];
    // İngilizcede sayıya göre çoğul: "{n} file|{n} files" → n === 1 ise ilki.
    if (en !== undefined) out = en.includes("|") ? en.split("|")[vars?.n === 1 ? 0 : 1] : en;
    else if (process.env.NODE_ENV !== "production" && !warned.has(text)) {
      warned.add(text);
      console.warn("[i18n] İngilizce karşılığı yok:", text);
    }
  }
  return vars ? out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : out;
}

/**
 * Veriden gelen metin (motorun üretici adı gibi): sözlükte varsa çevrilir,
 * yoksa olduğu gibi kalır ve uyarı düşmez — kullanıcının kendi tanımladığı
 * adlar sözlükte olmaz.
 */
export function txKnown(text: string): string {
  return current === "en" ? (EN[text] ?? text) : text;
}

/**
 * Cümlenin bir parçası ayrı stilliyse (vurgulu ad, kod): `{ad}` yer tutucusuna
 * React öğesi konur, kelime sırası çeviride değişse de stil yerinde kalır.
 * `txRich("{name} projesine eklenecek", { name: <b>{ws}</b> })`
 */
export function txRich(text: string, nodes: Record<string, ReactNode>): ReactNode[] {
  return tx(text)
    .split(/(\{\w+\})/)
    .filter(Boolean)
    .map((part, i) => {
      const key = /^\{(\w+)\}$/.exec(part)?.[1];
      return createElement(Fragment, { key: i }, key && key in nodes ? nodes[key] : part);
    });
}
