"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { ApiClientError, postJson } from "@/lib/client";

export function CancelButton({
  url,
  label = "Cancel request",
  confirmText = "Cancel this request? This cannot be undone.",
  onError,
}: {
  url: string;
  label?: string;
  confirmText?: string;
  onError?: (message: string) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function cancel() {
    if (!window.confirm(confirmText)) return;
    setBusy(true);
    try {
      await postJson(url, {});
      router.refresh();
    } catch (caught) {
      const message =
        caught instanceof ApiClientError ? caught.message : "Unable to cancel right now. Please try again.";
      if (onError) onError(message);
      else window.alert(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className="button button-ghost button-sm"
      onClick={cancel}
      disabled={busy}
      style={{ color: "var(--danger)" }}
    >
      {busy ? "Cancelling…" : label}
    </button>
  );
}
