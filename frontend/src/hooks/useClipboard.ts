"use client";

import { useCallback, useState } from "react";

export function useClipboard(resetMs = 2200) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyText = useCallback(
    async (text: string, key = "default"): Promise<boolean> => {
      try {
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const textarea = document.createElement("textarea");
          textarea.value = text;
          textarea.style.position = "fixed";
          textarea.style.opacity = "0";
          document.body.appendChild(textarea);
          textarea.focus();
          textarea.select();
          document.execCommand("copy");
          document.body.removeChild(textarea);
        }
        setCopiedKey(key);
        setTimeout(() => {
          setCopiedKey((current) => (current === key ? null : current));
        }, resetMs);
        return true;
      } catch {
        return false;
      }
    },
    [resetMs]
  );

  return { copiedKey, copyText };
}
