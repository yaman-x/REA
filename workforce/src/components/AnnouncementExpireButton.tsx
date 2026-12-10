"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { postJson } from "@/lib/client";

export function AnnouncementExpireButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function expire() {
    if (!window.confirm("Expire this announcement now? It disappears from employee feeds.")) return;
    setBusy(true);
    try {
      await postJson(`/api/manage/announcements/${id}/expire`, {});
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className="button button-ghost button-sm" onClick={expire} disabled={busy}>
      {busy ? "Expiring…" : "Expire now"}
    </button>
  );
}
