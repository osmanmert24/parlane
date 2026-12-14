"use client";

import { useState } from "react";
import { Check, TerminalSquare, Undo2 } from "lucide-react";
import type { AgentQuestion, ApprovalResponse, Attention, AttentionKind } from "@/types";
import { tx } from "@/lib/i18n";

// Eskiden board kartının (LiveTaskCard) içindeydi; Takip paneli (2026-10-28)
// aynısını ajan kartında kullanıyor.

export const ATTENTION_STYLE: Record<AttentionKind, { text: string; bg: string; border: string; label: string }> = {
  permission: { text: "var(--color-accent-hover)", bg: "var(--color-accent-tint)", border: "var(--color-accent-line)", get label() { return tx("İzin istiyor"); } },
  question: { text: "var(--color-accent-hover)", bg: "var(--color-accent-tint)", border: "var(--color-accent-line)", get label() { return tx("Soru soruyor"); } },
  plan: { text: "var(--color-accent-hover)", bg: "var(--color-accent-tint)", border: "var(--color-accent-line)", get label() { return tx("Plan onayı"); } },
  waiting: { text: "var(--color-accent-hover)", bg: "var(--color-accent-tint)", border: "var(--color-accent-line)", get label() { return tx("Seni bekliyor"); } },
  api_error: { text: "var(--color-danger-soft)", bg: "var(--color-danger-tint)", border: "var(--color-danger-line)", get label() { return tx("API hatası"); } },
};

// 2026-12-04 sadeleştirme: tek yükseklik, yumuşak köşe; ikincil düğme
// çerçeveli değil ince halkalı, üzerine gelince zemin değişir (sarı kenar yok).
const btnBase = "inline-flex h-[24px] flex-none items-center justify-center gap-[5px] rounded-[6px] px-[9px] text-[11.5px] font-medium whitespace-nowrap transition-colors disabled:cursor-default disabled:opacity-50";
export const btnPrimary = `${btnBase} bg-accent text-accent-text hover:bg-accent-hover`;
export const btnGhost = `${btnBase} text-fg-soft shadow-[inset_0_0_0_1px_var(--color-line)] hover:bg-hover-strong hover:text-fg-strong`;

export function stop(fn: () => void) {
  return (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };
}

// İzin/soru/plan panelden cevaplanabilir (main/hooks.js); terminaldeki pencere
// de açık kalıyor — hangisi önce cevaplanırsa o geçerli. Bir kez basılınca
// düğmeler kilitlenir; durum hook olayıyla kendiliğinden kalkar.
export function AttentionPanel({
  attention,
  canRespond,
  onRespond,
  onReply,
  onFocusAgent,
}: {
  attention: Attention;
  canRespond: boolean;
  onRespond: (response: ApprovalResponse) => void;
  /** "Seni bekliyor": serbest metin cevabı ajanın terminaline yazılır (tur bitmiş, terminal boşta). */
  onReply?: (text: string) => void;
  onFocusAgent: () => void;
}) {
  const [sent, setSent] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [reply, setReply] = useState("");
  const sendReply = () => {
    const text = reply.trim();
    if (!text || !onReply) return;
    setSent(true);
    onReply(text);
  };
  const send = (response: ApprovalResponse) => {
    setSent(true);
    onRespond(response);
  };
  // Gemini (agy) sorusu terminale tuşla cevaplanır: çoklu seçimin tuşları
  // bilinmiyor, o soru terminalde kalır (main/engines/gemini.js).
  const canAnswer = canRespond && !(attention.answerByKeys && attention.questions?.some((q) => q.multiSelect));
  // Tek soru + tek seçim panelden cevaplanır; çoklu soru/seçim terminalde.
  const question = attention.questions?.length === 1 && !attention.questions[0].multiSelect ? attention.questions[0] : undefined;
  // Çok soru / çoklu seçim formu: sorular formda yazıyor, üst satır kısa başlık olur.
  const questionForm = attention.kind === "question" && !question && attention.questions?.length && canAnswer ? attention.questions : undefined;

  return (
    <div className="notice-card">
      <div className="flex items-start gap-[9px]">
        <i className="status-dot mt-[6px]" data-tone={attention.kind === "api_error" ? "danger" : "attention"} aria-hidden />
        <span className="selectable line-clamp-4 text-[12.5px] leading-[1.5] font-medium text-fg-strong">
          {questionForm ? (questionForm.length > 1 ? tx("Ajanın {n} sorusu var", { n: questionForm.length }) : tx("Ajan seçim bekliyor")) : attention.message}
        </span>
      </div>

      {attention.kind === "question" && question && canAnswer && (
        <div className="flex flex-col gap-[6px] pl-[15px]">
          {question.options.map((o) => (
            <button
              key={o.label}
              disabled={sent}
              onClick={stop(() => send({ kind: "answer", answers: { [question.question]: o.label } }))}
              title={o.description}
              className="flex flex-col items-start gap-[2px] rounded-[6px] border border-line-soft px-[11px] py-[8px] text-left transition-colors hover:border-line-strong hover:bg-hover disabled:opacity-50"
            >
              <span className="text-[12px] font-medium text-fg-strong">{o.label}</span>
              {o.description && <span className="line-clamp-2 text-[11.5px] text-fg-subtle">{o.description}</span>}
            </button>
          ))}
        </div>
      )}

      {questionForm && (
        <QuestionForm questions={questionForm} allowOther={!attention.answerByKeys} disabled={sent} onSubmit={(answers) => send({ kind: "answer", answers })} />
      )}

      {attention.kind === "plan" && attention.plan && (
        <div
          onClick={stop(() => setPlanOpen((v) => !v))}
          className="cursor-pointer overflow-y-auto rounded-[6px] border border-line-soft bg-sunken p-[10px_12px] selectable font-mono text-[11px] leading-[1.55] whitespace-pre-wrap text-fg-soft"
          style={{ maxHeight: planOpen ? 320 : 96 }}
          title={planOpen ? tx("Daralt") : tx("Tamamını göster")}
        >
          {attention.plan}
        </div>
      )}

      {attention.kind === "waiting" && canRespond && onReply && (
        <div onClick={(e) => e.stopPropagation()} className="flex items-center gap-[5px]">
          <input
            value={reply}
            disabled={sent}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") sendReply();
            }}
            placeholder={tx("Cevabını yaz…")}
            className="h-[28px] min-w-0 flex-1 rounded-[6px] border border-line bg-sunken px-[10px] text-[12px] text-fg outline-none placeholder:text-fg-ghost focus:border-line-strong disabled:opacity-50"
          />
          <button disabled={sent || !reply.trim()} onClick={stop(sendReply)} className={btnPrimary}>
            {sent ? tx("Gönderildi") : tx("Gönder")}
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-[6px] pl-[15px]">
        {/* toolUseId yoksa durum sadece bildirimden türemiş — cevaplanacak istek yok. */}
        {attention.kind === "permission" && canRespond && attention.toolUseId && (
          <>
            <button disabled={sent} onClick={stop(() => send({ kind: "allow" }))} className={btnPrimary}>
              {tx("İzin ver")}
            </button>
            <button disabled={sent} onClick={stop(() => send({ kind: "deny" }))} className={btnGhost}>
              {tx("Reddet")}
            </button>
          </>
        )}
        {attention.kind === "plan" && canRespond && (
          <button disabled={sent} onClick={stop(() => send({ kind: "plan" }))} className={btnPrimary}>
            {tx("Planı onayla")}
          </button>
        )}
        <button onClick={stop(onFocusAgent)} className={btnGhost}>
          <TerminalSquare size={12} strokeWidth={1.8} />
          {attention.kind === "plan" ? tx("Değişiklik iste") : tx("Terminale git")}
        </button>
      </div>
    </div>
  );
}

// Birden fazla soru ya da çoklu seçim (AskUserQuestion) — "navbarda hangi
// linkler olsun" gibi. Her soru: tek seçimde tek işaret, çoklu seçimde
// kutucuklar, ayrıca Claude Code'daki gibi serbest "Diğer" cevabı. Hepsi
// cevaplanınca Gönder. Cevap biçimi {soru metni: cevap}; çoklu seçimde
// etiketler ", " ile birleştirilir (gerçek CLI ile doğrulandı).
function QuestionForm({
  questions,
  allowOther,
  disabled,
  onSubmit,
}: {
  questions: AgentQuestion[];
  /** Serbest "Diğer" cevabı (Gemini'de yok: cevap terminale tuşla gidiyor). */
  allowOther: boolean;
  disabled: boolean;
  onSubmit: (answers: Record<string, string>) => void;
}) {
  const [picked, setPicked] = useState<Record<number, string[]>>({});
  const [other, setOther] = useState<Record<number, string>>({});

  const answerOf = (i: number) => {
    const labels = [...(picked[i] ?? [])];
    const custom = other[i]?.trim();
    if (custom) labels.push(custom);
    return labels.join(", ");
  };
  const complete = questions.every((_, i) => answerOf(i));

  function toggle(i: number, label: string, multi: boolean) {
    setPicked((s) => {
      const cur = s[i] ?? [];
      if (!multi) return { ...s, [i]: cur[0] === label ? [] : [label] };
      return { ...s, [i]: cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label] };
    });
    // Tek seçimde bir seçenek işaretlenince "Diğer" metni geçersiz olur.
    if (!multi) setOther((s) => ({ ...s, [i]: "" }));
  }

  return (
    <div onClick={(e) => e.stopPropagation()} className="flex flex-col gap-[10px]">
      {questions.map((q, i) => (
        <div key={i} className="flex flex-col gap-[4px]">
          <div className="flex items-baseline gap-[6px]">
            {q.header && (
              <span className="flex-none rounded-[3px] bg-raised px-[5px] py-px text-[9.5px] font-semibold text-fg-subtle uppercase">{q.header}</span>
            )}
            <span className="text-[11px] leading-[1.35] font-medium text-fg">{q.question}</span>
          </div>
          {q.multiSelect && <span className="text-[10px] text-fg-faint">{tx("Birden fazla seçebilirsin")}</span>}
          {q.options.map((o) => {
            const on = (picked[i] ?? []).includes(o.label);
            return (
              <button
                key={o.label}
                disabled={disabled}
                onClick={() => toggle(i, o.label, q.multiSelect)}
                className={`flex items-start gap-[7px] rounded-[4px] border px-[8px] py-[5px] text-left transition-colors disabled:opacity-50 ${
                  on ? "border-accent bg-accent-tint" : "border-line-strong bg-raised hover:border-line-strong hover:bg-hover"
                }`}
              >
                <span
                  className={`mt-[2px] flex h-[11px] w-[11px] flex-none items-center justify-center border ${q.multiSelect ? "rounded-[2px]" : "rounded-full"} ${
                    on ? "border-accent bg-accent" : "border-fg-ghost"
                  }`}
                >
                  {on && <Check size={8} strokeWidth={3.2} className="text-accent-text" />}
                </span>
                <span className="flex min-w-0 flex-col gap-px">
                  <span className={`text-[10.5px] font-medium ${on ? "text-accent-soft" : "text-fg"}`}>{o.label}</span>
                  {o.description && <span className="line-clamp-2 text-[10px] text-fg-subtle">{o.description}</span>}
                </span>
              </button>
            );
          })}
          {allowOther && (
            <input
              value={other[i] ?? ""}
              disabled={disabled}
              onChange={(e) => {
                const value = e.target.value;
                setOther((s) => ({ ...s, [i]: value }));
                if (!q.multiSelect && value) setPicked((s) => ({ ...s, [i]: [] }));
              }}
              placeholder={tx("Diğer…")}
              className="rounded-[4px] border border-line bg-sunken px-[8px] py-[4px] text-[10.5px] text-fg outline-none placeholder:text-fg-ghost focus:border-accent disabled:opacity-50"
            />
          )}
        </div>
      ))}
      <button
        disabled={disabled || !complete}
        onClick={() => onSubmit(Object.fromEntries(questions.map((q, i) => [q.question, answerOf(i)])))}
        className={`${btnPrimary} self-start`}
      >
        {disabled ? tx("Gönderildi") : tx("Gönder")}
      </button>
    </div>
  );
}

// İki tıklamalı onay düğmesi — geri dönüşü zor işlemler (geri al, değişiklikleri at).
export function ConfirmButton({ label, confirmLabel, onConfirm, icon }: { label: string; confirmLabel: string; onConfirm: () => void; icon?: boolean }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <button
      onClick={stop(() => (confirming ? onConfirm() : setConfirming(true)))}
      onMouseLeave={() => setConfirming(false)}
      className={btnGhost}
      style={confirming ? { boxShadow: "inset 0 0 0 1px var(--color-danger-line)", color: "var(--color-danger-soft)" } : undefined}
    >
      {icon && <Undo2 size={10} strokeWidth={2} />}
      {confirming ? confirmLabel : label}
    </button>
  );
}
