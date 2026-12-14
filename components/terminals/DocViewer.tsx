"use client";

import { useEffect, useMemo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { FileText, GitBranch, Loader2, RotateCw, X } from "lucide-react";
import type { DocFile, DocRef } from "@/types";
import { docKindOf, resolveDocLink } from "@/lib/docs";
import { tx } from "@/lib/i18n";

interface DocViewerProps {
  doc: DocRef;
  /** Belge ajanın kopyasından açıldıysa ajanın adı. */
  agentName?: string;
  /** Belgenin içindeki göreli bağlantı (başka md, pdf, resim) yeni sekmede açılır. */
  onOpenDoc: (doc: DocRef) => void;
  onClose: () => void;
}

type Loaded = { file: DocFile; url?: string } | { error: string };

const iconBtn = "flex h-[22px] w-[22px] flex-none items-center justify-center rounded-[4px] transition-colors hover:bg-hover-strong";

// Belge sekmesi (2026-11-06, kullanıcı isteği: "raporları, pdf'leri uygulama
// içinde okuyup görüntüleyebileceğimiz bir alan"). Salt okunur. Markdown
// react-markdown ile (ham HTML çalıştırılmaz), PDF Chromium'un kendi
// görüntüleyicisiyle (Blob URL çerçevede — spike ile doğrulandı), resim
// doğrudan. Ajanın kopyasındaki belge onaylanmadan da okunabilir.
// Çağıran key={docKey(doc)} veriyor — belge değişince bileşen yeniden kurulur.
export function DocViewer({ doc, agentName, onOpenDoc, onClose }: DocViewerProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // Üst bileşen ajan etkinliğiyle sık yeniden çiziliyor; markdown öğeleri her
  // seferinde yeni tip olursa React belgeyi baştan kurar (resimler yeniden
  // okunur). onOpenDoc hook'ta sabit (useCallback), öğeler sadece belge değişince yenilenir.
  const components = useMemo(() => markdownComponents(doc, onOpenDoc), [doc, onOpenDoc]);

  useEffect(() => {
    let cancelled = false;
    window.api.invoke("docs:read", doc).then(
      (file) => {
        if (cancelled) return;
        const url = file.bytes ? URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.mime })) : undefined;
        setLoaded({ file, url });
      },
      (e: unknown) => {
        if (cancelled) return;
        // IPC hatası "Error invoking remote method 'docs:read': Error: …" diye
        // geliyor — kullanıcıya sadece main'in kendi mesajı.
        const message = e instanceof Error ? e.message : String(e);
        setLoaded({ error: message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [doc, reloadKey]);

  const url = loaded && "file" in loaded ? loaded.url : undefined;
  useEffect(() => {
    if (!url) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);

  return (
    <div className="panel-card flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="panel-head flex h-[34px] flex-none items-center gap-[8px] border-b border-edge px-[12px]">
        <FileText size={12} strokeWidth={1.8} className="flex-none text-fg-subtle" />
        <span className="min-w-0 truncate font-mono text-[11.5px] text-fg-soft" title={doc.path}>
          {doc.path}
        </span>
        {agentName ? (
          <span
            className="flex flex-none items-center gap-[5px] rounded-[4px] border border-accent-line bg-accent-tint px-[6px] py-[1px] text-[10.5px] text-accent-soft"
            title={tx("Ajanın kopyasından okunuyor — henüz ana koda girmedi")}
          >
            <GitBranch size={10} strokeWidth={2} />
            {agentName} · {tx("onaylanmadı")}
          </span>
        ) : (
          <span className="flex-none text-[10.5px] text-fg-faint">{tx("proje")}</span>
        )}
        <span className="flex-1" />
        {loaded && "file" in loaded && <span className="flex-none text-[10.5px] text-fg-faint">{formatSize(loaded.file.size)}</span>}
        <button onClick={() => setReloadKey((k) => k + 1)} title={tx("Yeniden oku (ajan dosyayı değiştirdiyse)")} className={iconBtn}>
          <RotateCw size={11} strokeWidth={2} className="text-fg-subtle" />
        </button>
        <button onClick={onClose} title={tx("Belgeyi kapat")} className={iconBtn}>
          <X size={11} strokeWidth={2.2} className="text-fg-subtle" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col bg-sunken">
        {loaded === null ? (
          <Empty>
            <Loader2 size={13} strokeWidth={2} className="animate-spin" /> {tx("Yükleniyor…")}
          </Empty>
        ) : "error" in loaded ? (
          <Empty>
            <span className="text-danger-soft">{loaded.error}</span>
          </Empty>
        ) : loaded.file.kind === "markdown" ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <article className="selectable mx-auto max-w-[820px] px-[32px] py-[26px] text-[13px] leading-[1.7] text-fg-soft">
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
                {loaded.file.text ?? ""}
              </ReactMarkdown>
            </article>
          </div>
        ) : loaded.file.kind === "pdf" ? (
          <iframe src={url} title={doc.path} className="min-h-0 flex-1 border-0" />
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-[20px]">
            {/* eslint-disable-next-line @next/next/no-img-element -- Blob URL, next/image optimize edemez */}
            <img src={url} alt={doc.path} className="max-h-full max-w-full object-contain" />
          </div>
        )}
      </div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center gap-[7px] p-[24px] text-center text-[12.5px] text-fg-faint">{children}</div>;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// Markdown öğeleri tasarım değişkenleriyle. Bağlantılar: projedeki göreli
// belge → yeni belge sekmesi; http(s) → varsayılan tarayıcı (target=_blank,
// main'in setWindowOpenHandler'ı); geri kalan düz metin — uygulama penceresi
// asla başka adrese gitmez.
function markdownComponents(doc: DocRef, onOpenDoc: (doc: DocRef) => void): Components {
  return {
    h1: ({ children }) => <h1 className="mt-[4px] mb-[14px] border-b border-line-soft pb-[8px] font-display text-[21px] leading-[1.3] font-semibold text-fg-strong">{children}</h1>,
    h2: ({ children }) => <h2 className="mt-[26px] mb-[10px] border-b border-line-soft pb-[6px] font-display text-[16.5px] leading-[1.35] font-semibold text-fg-strong">{children}</h2>,
    h3: ({ children }) => <h3 className="mt-[20px] mb-[8px] font-display text-[14px] font-semibold text-fg">{children}</h3>,
    h4: ({ children }) => <h4 className="mt-[16px] mb-[6px] text-[13px] font-semibold text-fg">{children}</h4>,
    p: ({ children }) => <p className="my-[10px]">{children}</p>,
    strong: ({ children }) => <strong className="font-semibold text-fg-strong">{children}</strong>,
    // GFM görev listesi (`- [x]`): madde işareti yerine sadece onay kutusu.
    ul: ({ className, children }) => (
      <ul className={`my-[10px] pl-[22px] marker:text-fg-faint ${className?.includes("contains-task-list") ? "list-none pl-[2px]" : "list-disc"}`}>{children}</ul>
    ),
    ol: ({ children }) => <ol className="my-[10px] list-decimal pl-[22px] marker:text-fg-faint">{children}</ol>,
    li: ({ children }) => <li className="my-[3px] pl-[2px]">{children}</li>,
    blockquote: ({ children }) => <blockquote className="my-[12px] border-l-2 border-accent-line bg-field py-[2px] pr-[12px] pl-[14px] text-fg-muted">{children}</blockquote>,
    hr: () => <hr className="my-[22px] border-line-soft" />,
    pre: ({ children }) => (
      <pre className="my-[12px] overflow-x-auto rounded-[5px] border border-line-soft bg-field p-[12px] font-mono text-[11.5px] leading-[1.6] text-fg-muted [&_code]:border-0 [&_code]:bg-transparent [&_code]:p-0">
        {children}
      </pre>
    ),
    code: ({ children }) => <code className="rounded-[3px] border border-line-soft bg-field px-[4px] py-[1px] font-mono text-[11.5px] text-accent-soft">{children}</code>,
    table: ({ children }) => (
      <div className="my-[14px] overflow-x-auto">
        <table className="w-full border-collapse text-[12px]">{children}</table>
      </div>
    ),
    th: ({ children }) => <th className="border border-line bg-raised px-[10px] py-[6px] text-left font-semibold text-fg">{children}</th>,
    td: ({ children }) => <td className="border border-line-soft px-[10px] py-[6px] align-top">{children}</td>,
    input: ({ checked }) => <input type="checkbox" checked={!!checked} readOnly disabled className="mr-[6px] translate-y-[1px] accent-[var(--color-accent)]" />,
    a: ({ href, children }) => {
      const target = href ? resolveDocLink(doc.path, href) : undefined;
      if (target && docKindOf(target)) {
        return (
          <button onClick={() => onOpenDoc({ ...doc, path: target })} title={target} className="text-accent underline decoration-accent-line underline-offset-2 hover:text-accent-hover">
            {children}
          </button>
        );
      }
      if (href && /^https?:\/\//.test(href)) {
        return (
          <a href={href} target="_blank" rel="noreferrer" title={href} className="text-accent underline decoration-accent-line underline-offset-2 hover:text-accent-hover">
            {children}
          </a>
        );
      }
      return (
        <span title={href} className="text-fg">
          {children}
        </span>
      );
    },
    img: ({ src, alt }) => {
      const target = typeof src === "string" ? resolveDocLink(doc.path, src) : undefined;
      if (target && docKindOf(target) === "image") return <DocImage doc={{ ...doc, path: target }} alt={alt ?? target} />;
      // Dış adresteki resim yüklenmez (izinsiz ağ isteği yok) — alt metni gösterilir.
      return <span className="text-fg-faint italic">[{tx("resim: {name}", { name: alt || String(src ?? "") })}]</span>;
    },
  };
}

// Markdown içindeki göreli resim: aynı kaynaktan (proje ya da ajanın kopyası) okunur.
function DocImage({ doc, alt }: { doc: DocRef; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let created: string | undefined;
    window.api.invoke("docs:read", doc).then(
      (file) => {
        if (cancelled || !file.bytes) return;
        created = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.mime }));
        setUrl(created);
      },
      () => !cancelled && setFailed(true),
    );
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [doc]);

  if (failed) return <span className="text-fg-faint italic">[{tx("resim bulunamadı: {path}", { path: doc.path })}]</span>;
  if (!url) return null;
  // eslint-disable-next-line @next/next/no-img-element -- Blob URL, next/image optimize edemez
  return <img src={url} alt={alt} className="my-[8px] inline-block max-w-full rounded-[4px] border border-line-soft" />;
}
