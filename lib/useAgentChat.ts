"use client";

import { useEffect, useState } from "react";
import type { ChatMessage } from "@/types";

// Detay panelindeki sohbet: seçili ajanın transcript'ten okunan tam mesajları
// (main "chat:messages"). Ayrı bir zamanlayıcı yok — ajanın canlı durumu
// (activity.updatedAt) her değiştiğinde tazelenir. CLI transcript'e hook'tan
// biraz SONRA yazdığı için (bkz. main/activity.js pollNarration) her değişimde
// bir kez de gecikmeli okunur.
export function useAgentChat(agentId: string, refreshKey: string): ChatMessage[] {
  const [loaded, setLoaded] = useState<{ agentId: string; messages: ChatMessage[] }>({ agentId, messages: [] });

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      window.api
        .invoke("chat:messages", agentId)
        .then((messages) => {
          if (!cancelled) setLoaded({ agentId, messages });
        })
        .catch(() => {});
    const timers = [setTimeout(load, 150), setTimeout(load, 1500)];
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, [agentId, refreshKey]);

  // Başka ajana geçildiyse öncekinin mesajları bir an bile görünmesin.
  return loaded.agentId === agentId ? loaded.messages : [];
}
