"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { CheckIcon } from "@/components/icons";
import { postJson } from "@/lib/client";

export function MarkReadButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function markRead() {
    setBusy(true);
    try {
      await postJson(`/api/notifications/${id}/read`, {});
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className="button button-ghost button-sm"
      onClick={markRead}
      disabled={busy}
      title="Mark as read"
    >
      {busy ? "Saving…" : "Mark read"}
    </button>
  );
}

export function MarkAllReadButton({ disabled }: { disabled: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function markAll() {
    setBusy(true);
    try {
      await postJson("/api/notifications/read-all", {});
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className="button button-secondary button-sm" onClick={markAll} disabled={disabled || busy}>
      <CheckIcon style={{ width: 14, height: 14 }} />
      {busy ? "Marking…" : "Mark all as read"}
    </button>
  );
}
