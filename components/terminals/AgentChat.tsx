"use client";

import { memo, useEffect, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { MessageSquareText } from "lucide-react";
import type { ChatMessage } from "@/types";
import { locale, tx } from "@/lib/i18n";
import { AgentGlyph } from "./AgentGlyph";

interface AgentChatProps {
  messages: ChatMessage[];
  /** Oturum hiç açılmamışsa boş durum metni farklı. */
  hasSession: boolean;
  /** Ajan mesajlarının başlığında görünür. */
  agentName: string;
  /** "tab": tam alan sekmesi — okuma sütunu ortalanır ve sınırlanır (uzun satırlar okunmaz). */
  variant?: "panel" | "tab";
}

// Alttan bu kadar piksel içindeyse "sondayım" sayılır; yeni mesaj gelince
// kullanıcı yukarıda eski bir mesajı okuyorsa aşağı zıplatılmaz.
const STICK_THRESHOLD = 80;
// Aynı kişinin bu süre içindeki ardışık mesajları tek başlık altında toplanır.
const GROUP_GAP_MS = 5 * 60_000;
// Görev istemleri uzun olabiliyor; bu sınırı aşan istem katlı açılır.
const USER_CLAMP_LINES = 8;
const USER_CLAMP_CHARS = 600;

interface Group {
  role: ChatMessage["role"];
  at: string;
  messages: ChatMessage[];
}

function timeOf(at: string) {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
}

function groupMessages(messages: ChatMessage[]): Group[] {
  const groups: Group[] = [];
  for (const m of messages) {
    const last = groups[groups.length - 1];
    const prevAt = last ? Date.parse(last.messages[last.messages.length - 1].at) : NaN;
    if (last && last.role === m.role && Date.parse(m.at) - prevAt < GROUP_GAP_MS) last.messages.push(m);
    else groups.push({ role: m.role, at: m.at, messages: [m] });
  }
  return groups;
}

// Ajanın yazdıkları ve senin istemlerin, tam metin. Okunurluk için (2026-11-07,
// kullanıcı isteği) baloncuk yerine akış: herkesin mesajı sola hizalı, başlıkta
// kim + saat, ajan mesajları markdown olarak (Belge sekmesiyle aynı
// react-markdown, ham HTML çalıştırılmaz), senin istemlerin düz metin.
// 2026-11-20 (kullanıcı isteği: "daha temiz yazılar, bir tık büyük, renkler
// daha iyi"): gövde 12.5 → 13.5px ve bir ton parlak, ajan başlığında ajan
// işareti, senin istemin sarı kutu yerine solda vurgu çizgili sakin yüzey.
// 2026-11-30 ("daha sade, profesyonel"): sol sarı çizgi de kalktı, istem düz
// yükseltilmiş yüzey; "Sen" yazısı sarı değil — sarı sadece yanındaki noktada.
export function AgentChat({ messages, hasSession, agentName, variant = "panel" }: AgentChatProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  if (messages.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-[10px] px-[20px] text-center">
        <MessageSquareText size={22} strokeWidth={1.6} className="text-fg-ghost" />
        <span className="max-w-[260px] text-[12.5px] leading-[1.6] text-fg-faint">
          {hasSession ? tx("Henüz mesaj yok. Ajan yazdıkça burada tam metniyle görünür.") : tx("Bu ajanın henüz bir oturumu yok.")}
        </span>
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD;
      }}
      className="min-h-0 flex-1 overflow-y-auto px-[16px] py-[16px]"
    >
      <div className={`flex flex-col gap-[24px] ${variant === "tab" ? "mx-auto max-w-[780px] px-[8px] py-[8px]" : ""}`}>
      {groupMessages(messages).map((g) => (
        <section key={g.messages[0].id} className="flex flex-col gap-[8px]">
          <div className="flex items-center gap-[7px]">
            {g.role === "user" ? (
              <span className="h-[6px] w-[6px] flex-none rounded-full bg-accent" />
            ) : (
              <AgentGlyph size={16} />
            )}
            <span className="text-[12.5px] font-semibold text-fg-strong">
              {g.role === "user" ? tx("Sen") : agentName}
            </span>
            <span className="font-mono text-[10.5px] text-fg-faint">{timeOf(g.at)}</span>
          </div>
          <div className="flex flex-col gap-[12px]">
            {g.messages.map((m) => (m.role === "user" ? <UserMessage key={m.id} text={m.text} /> : <AgentMessage key={m.id} text={m.text} />))}
          </div>
        </section>
      ))}
      </div>
    </div>
  );
}

function UserMessage({ text }: { text: string }) {
  const long = text.split("\n").length > USER_CLAMP_LINES || text.length > USER_CLAMP_CHARS;
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-card border border-line-soft bg-raised px-[12px] py-[9px]">
      <div className={`selectable text-[13.5px] leading-[1.65] break-words whitespace-pre-wrap text-fg ${long && !open ? "line-clamp-8" : ""}`}>{text}</div>
      {long && (
        <button onClick={() => setOpen((o) => !o)} className="mt-[6px] text-[11.5px] font-medium text-accent-soft transition-colors hover:text-accent">
          {open ? tx("Daralt") : tx("Devamını göster")}
        </button>
      )}
    </div>
  );
}

// Dizi her tazelenişte yeniden geliyor; metin aynıysa markdown yeniden çözülmez.
const AgentMessage = memo(function AgentMessage({ text }: { text: string }) {
  return (
    <div className="selectable text-[13.5px] leading-[1.7] break-words text-fg">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={CHAT_MARKDOWN}>
        {text}
      </ReactMarkdown>
    </div>
  );
});

// Dar panel için Belge sekmesinin (DocViewer) sıkı hâli: başlıklar metinden
// biraz büyük, boşluklar kısa. Bağlantı: http(s) varsayılan tarayıcıda (main'in
// setWindowOpenHandler'ı), gerisi düz metin. Dış resim yüklenmez.
const CHAT_MARKDOWN: Components = {
  h1: ({ children }) => <h3 className="mt-[16px] mb-[7px] font-display text-[16px] leading-[1.35] font-semibold text-fg-strong first:mt-0">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-[16px] mb-[7px] font-display text-[15px] leading-[1.35] font-semibold text-fg-strong first:mt-0">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-[14px] mb-[6px] font-display text-[14px] font-semibold text-fg-strong first:mt-0">{children}</h4>,
  h4: ({ children }) => <h4 className="mt-[12px] mb-[5px] text-[13.5px] font-semibold text-fg-strong first:mt-0">{children}</h4>,
  p: ({ children }) => <p className="my-[8px] first:mt-0 last:mb-0">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-fg-strong">{children}</strong>,
  ul: ({ className, children }) => (
    <ul className={`my-[7px] pl-[18px] marker:text-fg-faint first:mt-0 last:mb-0 ${className?.includes("contains-task-list") ? "list-none pl-[2px]" : "list-disc"}`}>{children}</ul>
  ),
  ol: ({ children }) => <ol className="my-[7px] list-decimal pl-[20px] marker:text-fg-faint first:mt-0 last:mb-0">{children}</ol>,
  li: ({ children }) => <li className="my-[4px] pl-[2px] [&>ol]:my-[3px] [&>ul]:my-[3px]">{children}</li>,
  blockquote: ({ children }) => <blockquote className="my-[8px] border-l-2 border-accent-line py-[1px] pl-[10px] text-fg-muted">{children}</blockquote>,
  hr: () => <hr className="my-[12px] border-line-soft" />,
  pre: ({ children }) => (
    <pre className="my-[10px] overflow-x-auto rounded-[6px] border border-line-soft bg-sunken px-[12px] py-[10px] font-mono text-[12px] leading-[1.6] text-fg-soft [&_code]:border-0 [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-inherit">
      {children}
    </pre>
  ),
  code: ({ children }) => <code className="rounded-[3px] border border-line-soft bg-field px-[4px] py-[0.5px] font-mono text-[12.5px] text-accent-soft">{children}</code>,
  table: ({ children }) => (
    <div className="my-[8px] overflow-x-auto">
      <table className="w-full border-collapse text-[12.5px] leading-[1.55]">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border border-line bg-raised px-[8px] py-[5px] text-left font-semibold text-fg">{children}</th>,
  td: ({ children }) => <td className="border border-line-soft px-[8px] py-[5px] align-top">{children}</td>,
  input: ({ checked }) => <input type="checkbox" checked={!!checked} readOnly disabled className="mr-[6px] translate-y-[1px] accent-[var(--color-accent)]" />,
  a: ({ href, children }) =>
    href && /^https?:\/\//.test(href) ? (
      <a href={href} target="_blank" rel="noreferrer" title={href} className="text-accent underline decoration-accent-line underline-offset-2 hover:text-accent-hover">
        {children}
      </a>
    ) : (
      <span title={href} className="text-fg">
        {children}
      </span>
    ),
  img: ({ alt, src }) => <span className="text-fg-faint italic">[{tx("resim: {name}", { name: alt || String(src ?? "") })}]</span>,
};
