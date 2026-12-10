import type { ReactNode } from "react";

import { AppShell } from "@/components/AppShell";
import { requireEmployee } from "@/lib/auth";
import { getUnreadNotificationCount } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function EmployeeAppLayout({ children }: { children: ReactNode }) {
  const session = await requireEmployee();
  const unread = await getUnreadNotificationCount(session);

  return (
    <AppShell session={session} unread={unread}>
      {children}
    </AppShell>
  );
}
