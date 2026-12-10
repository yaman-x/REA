"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { LogoutIcon } from "@/components/icons";
import { postJson } from "@/lib/client";

export function LogoutButton({ block = false }: { block?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function signOut() {
    setBusy(true);
    try {
      await postJson("/api/auth/logout", {});
    } catch {
      // Signing out is best-effort; the session cookie is cleared either way.
    }
    router.replace("/login");
    router.refresh();
  }

  return (
    <button
      type="button"
      className={`button button-ghost button-sm${block ? " button-block" : ""}`}
      onClick={signOut}
      disabled={busy}
      style={block ? { justifyContent: "flex-start" } : undefined}
    >
      <LogoutIcon />
      {busy ? "Signing out…" : "Sign out"}
    </button>
  );
}
