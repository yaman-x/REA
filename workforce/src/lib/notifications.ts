/**
 * Notification and communication service.
 *
 * Design notes:
 * - No event bus. Actions call this service directly inside their existing
 *   transaction, so the notification commits or rolls back with the action.
 * - Duplicate prevention is a database unique constraint
 *   (`NotificationDedupKey`), inserted with ON CONFLICT DO NOTHING. The
 *   application-level preference check is convenience, not correctness.
 * - Delivery is provider-independent. `InAppChannel` is the only channel.
 *   Email/SMS/push would implement the same interface; no external service is
 *   integrated.
 * - Anything not caused by a direct user action (reminders, missing clock-out
 *   scans) runs from `scripts/notify-worker.ts`, which is a plain DB-backed
 *   job. There is no queue library and no Redis.
 */
import { createHash, randomUUID } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";

import { prisma } from "./db";
import { NOTIFICATION_TYPES, ROLES } from "./domain";
import { formatISODateMedium, formatTime } from "./time";

type DbClient = PrismaClient | Prisma.TransactionClient;

export const MAX_DELIVERY_ATTEMPTS = 5;
/** Seconds to wait before each retry: 1m, 5m, 15m, 1h, 4h. */
export const RETRY_BACKOFF_SECONDS = [60, 300, 900, 3600, 14400];

/**
 * Types a user may not silence. They are tied to an action the user must see
 * (a decision, a schedule change, a rejected timesheet).
 */
export const CRITICAL_NOTIFICATION_TYPES = new Set<string>([
  NOTIFICATION_TYPES.SHIFT_ASSIGNED,
  NOTIFICATION_TYPES.SCHEDULE_PUBLISHED,
  NOTIFICATION_TYPES.SHIFT_CHANGED,
  NOTIFICATION_TYPES.SHIFT_CANCELLED,
  NOTIFICATION_TYPES.TIME_OFF_APPROVED,
  NOTIFICATION_TYPES.TIME_OFF_REJECTED,
  NOTIFICATION_TYPES.SWAP_UPDATE,
  NOTIFICATION_TYPES.TIMESHEET_APPROVED,
  NOTIFICATION_TYPES.TIMESHEET_REJECTED,
  NOTIFICATION_TYPES.TIMESHEET_FLAGGED,
  NOTIFICATION_TYPES.ATTENDANCE_CORRECTION,
  NOTIFICATION_TYPES.ATTENDANCE_MISSING_CLOCK_OUT,
]);

export const OPTIONAL_NOTIFICATION_TYPES = new Set<string>([
  NOTIFICATION_TYPES.SHIFT_REMINDER,
  NOTIFICATION_TYPES.ANNOUNCEMENT,
  NOTIFICATION_TYPES.ATTENDANCE_CLOCK_IN,
  NOTIFICATION_TYPES.ATTENDANCE_CLOCK_OUT,
  NOTIFICATION_TYPES.ATTENDANCE_LATE,
  NOTIFICATION_TYPES.ATTENDANCE_EXCEPTION,
  NOTIFICATION_TYPES.TIME_OFF_SUBMITTED,
  NOTIFICATION_TYPES.SWAP_REQUESTED,
]);

export type DeliveryResult = { ok: true } | { ok: false; error: string };

export type NotificationRow = {
  id: string;
  organizationId: string;
  employeeId: string;
  type: string;
  title: string;
  body: string;
  href: string | null;
};

/** Provider-independent channel contract. */
export interface NotificationChannel {
  name: string;
  send(notification: NotificationRow): Promise<DeliveryResult>;
}

/**
 * In-app delivery. The notification row is the message; "delivery" means the
 * row is marked delivered. A failure here is a database/write failure, not
 * "the user did not open the app".
 */
export const inAppChannel: NotificationChannel = {
  name: "IN_APP",
  async send() {
    return { ok: true };
  },
};

export function dedupeVersionHash(type: string, relatedEntityId: string, version: string | number): string {
  return createHash("sha256").update(`${type}:${relatedEntityId}:${version}`).digest("hex").slice(0, 40);
}

export type CreateNotificationInput = {
  organizationId: string;
  employeeId: string;
  type: string;
  title: string;
  body: string;
  href?: string | null;
  payload?: Prisma.InputJsonValue;
  relatedEntityType?: string | null;
  relatedEntityId?: string | null;
  /** Changes when the underlying event changes (revision, status, date). */
  version?: string | number;
  /** Set false only for deliberately repeatable messages. */
  dedupe?: boolean;
};

export type CreateNotificationResult =
  | { created: true; notification: NotificationRow }
  | { created: false; reason: "duplicate" | "preference" | "no_recipient" };

/**
 * Create one notification inside the caller's transaction.
 *
 * The dedup key insert is the concurrency guard: two transactions that race
 * both attempt the same unique row, PostgreSQL lets exactly one win, and the
 * loser sees `count === 0`.
 */
export async function createNotification(
  client: DbClient,
  input: CreateNotificationInput,
): Promise<CreateNotificationResult> {
  const employee = await client.employee.findFirst({
    where: { id: input.employeeId, organizationId: input.organizationId },
    select: { id: true, userId: true },
  });
  if (!employee) return { created: false, reason: "no_recipient" };

  const recipientUserId = employee.userId ?? employee.id;
  const critical = CRITICAL_NOTIFICATION_TYPES.has(input.type);

  if (!critical) {
    const preference = await client.notificationPreference.findUnique({
      where: {
        userId_notificationType: { userId: recipientUserId, notificationType: input.type },
      },
    });
    if (preference && !preference.inAppEnabled) {
      return { created: false, reason: "preference" };
    }
  }

  const relatedEntityId = input.relatedEntityId ?? "";
  const version = input.version ?? "1";
  const hash = dedupeVersionHash(input.type, relatedEntityId, version);
  const dedupe = input.dedupe !== false;

  if (dedupe) {
    const inserted = await client.notificationDedupKey.createMany({
      data: [
        {
          recipientUserId,
          type: input.type,
          relatedEntityId,
          versionHash: hash,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count === 0) return { created: false, reason: "duplicate" };
  }

  const notification = await client.notification.create({
    data: {
      organizationId: input.organizationId,
      employeeId: employee.id,
      type: input.type,
      title: input.title,
      body: input.body,
      href: input.href ?? null,
      payload: input.payload,
      relatedEntityType: input.relatedEntityType ?? null,
      relatedEntityId: input.relatedEntityId ?? null,
      dedupeHash: dedupe ? hash : null,
      deliveryStatus: "PENDING",
    },
    select: {
      id: true,
      organizationId: true,
      employeeId: true,
      type: true,
      title: true,
      body: true,
      href: true,
    },
  });

  if (dedupe) {
    await client.notificationDedupKey.updateMany({
      where: {
        recipientUserId,
        type: input.type,
        relatedEntityId,
        versionHash: hash,
      },
      data: { notificationId: notification.id },
    });
  }

  return { created: true, notification };
}

/**
 * Create many notifications in a fixed number of queries.
 *
 * The per-row `createNotification` costs four queries per message because each
 * row looks up its recipient, claims its dedup key, inserts the message and
 * links the key. Publishing a 4,000-shift schedule would issue ~16,000 queries.
 * This helper does the same work with one query per phase:
 *   1. resolve all recipients
 *   2. load preferences for optional types
 *   3. claim all dedup keys in one insert (unique index still picks one winner)
 *   4. read back the keys this transaction won
 *   5. insert the winning messages
 * A loser of a dedup race creates no message, exactly like the per-row path.
 */
export async function createNotificationsBulk(
  client: DbClient,
  inputs: CreateNotificationInput[],
): Promise<{ created: number }> {
  if (inputs.length === 0) return { created: 0 };
  const organizationIds = new Set(inputs.map((input) => input.organizationId));
  if (organizationIds.size !== 1) {
    throw new Error("createNotificationsBulk requires one organization per batch");
  }
  const organizationId = inputs[0].organizationId;

  const employees = await client.employee.findMany({
    where: { organizationId, id: { in: [...new Set(inputs.map((input) => input.employeeId))] } },
    select: { id: true, userId: true },
  });
  const userByEmployee = new Map(employees.map((row) => [row.id, row.userId ?? row.id]));

  const optionalUserIds = [
    ...new Set(
      inputs
        .filter((input) => !CRITICAL_NOTIFICATION_TYPES.has(input.type))
        .map((input) => userByEmployee.get(input.employeeId))
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const preferences =
    optionalUserIds.length === 0
      ? []
      : await client.notificationPreference.findMany({
          where: { userId: { in: optionalUserIds }, inAppEnabled: false },
        });
  const silenced = new Set(preferences.map((row) => `${row.userId}:${row.notificationType}`));

  const planned = inputs.flatMap((input) => {
    const recipientUserId = userByEmployee.get(input.employeeId);
    if (!recipientUserId) return [];
    if (silenced.has(`${recipientUserId}:${input.type}`)) return [];
    const relatedEntityId = input.relatedEntityId ?? "";
    const version = input.version ?? "1";
    return [
      {
        input,
        notificationId: randomUUID(),
        recipientUserId,
        relatedEntityId,
        versionHash: dedupeVersionHash(input.type, relatedEntityId, version),
        dedupe: input.dedupe !== false,
      },
    ];
  });
  if (planned.length === 0) return { created: 0 };

  const deduped = planned.filter((row) => row.dedupe);
  let winners = planned;
  if (deduped.length > 0) {
    await client.notificationDedupKey.createMany({
      data: deduped.map((row) => ({
        recipientUserId: row.recipientUserId,
        type: row.input.type,
        relatedEntityId: row.relatedEntityId,
        versionHash: row.versionHash,
        notificationId: row.notificationId,
      })),
      skipDuplicates: true,
    });
    const claimed = await client.notificationDedupKey.findMany({
      where: { notificationId: { in: deduped.map((row) => row.notificationId) } },
      select: { notificationId: true },
    });
    const claimedIds = new Set(claimed.map((row) => row.notificationId));
    winners = planned.filter((row) => !row.dedupe || claimedIds.has(row.notificationId));
  }
  if (winners.length === 0) return { created: 0 };

  const inserted = await client.notification.createMany({
    data: winners.map((row) => ({
      id: row.notificationId,
      organizationId,
      employeeId: row.input.employeeId,
      type: row.input.type,
      title: row.input.title,
      body: row.input.body,
      href: row.input.href ?? null,
      payload: row.input.payload,
      relatedEntityType: row.input.relatedEntityType ?? null,
      relatedEntityId: row.input.relatedEntityId ?? null,
      dedupeHash: row.dedupe ? row.versionHash : null,
      deliveryStatus: "PENDING",
    })),
  });
  return { created: inserted.count };
}

/** Notify every active manager/admin in the organization. */
export async function notifyManagers(
  client: DbClient,
  organizationId: string,
  input: Omit<CreateNotificationInput, "organizationId" | "employeeId">,
): Promise<number> {
  const managers = await client.employee.findMany({
    where: {
      organizationId,
      status: { not: "TERMINATED" },
      user: { role: { in: [ROLES.MANAGER, ROLES.ADMIN] } },
    },
    select: { id: true },
  });
  let created = 0;
  for (const manager of managers) {
    const result = await createNotification(client, {
      ...input,
      organizationId,
      employeeId: manager.id,
    });
    if (result.created) created += 1;
  }
  return created;
}

/**
 * Pure retry policy. Attempt `n` failing produces a retry delay; attempt
 * MAX_DELIVERY_ATTEMPTS failing is terminal. Exposed for tests.
 */
export function nextDeliveryState(
  currentAttempts: number,
  outcome: { ok: boolean; error?: string },
  now = new Date(),
): { attempts: number; status: "DELIVERED" | "PENDING" | "FAILED"; nextAttemptAt: Date | null; error: string | null } {
  const attempts = currentAttempts + 1;
  if (outcome.ok) {
    return { attempts, status: "DELIVERED", nextAttemptAt: null, error: null };
  }
  const exhausted = attempts >= MAX_DELIVERY_ATTEMPTS;
  const backoff = RETRY_BACKOFF_SECONDS[Math.min(attempts - 1, RETRY_BACKOFF_SECONDS.length - 1)];
  return {
    attempts,
    status: exhausted ? "FAILED" : "PENDING",
    nextAttemptAt: exhausted ? null : new Date(now.getTime() + backoff * 1000),
    error: outcome.error ?? "Delivery failed.",
  };
}

/**
 * Deliver one notification through a channel. Retries use exponential backoff.
 * A failure never deletes the row: it becomes FAILED after the last attempt and
 * stays visible in the manager failure view.
 */
export async function deliverNotification(
  notificationId: string,
  channel: NotificationChannel = inAppChannel,
): Promise<{ status: "DELIVERED" | "FAILED" | "RETRYING"; attempts: number }> {
  const notification = await prisma.notification.findUnique({ where: { id: notificationId } });
  if (!notification) return { status: "FAILED", attempts: 0 };
  if (notification.deliveryStatus === "DELIVERED") {
    return { status: "DELIVERED", attempts: notification.attempts };
  }

  let attempt = notification.attempts + 1;
  try {
    const result = await channel.send(notification);
    if (!result.ok) throw new Error(result.error);
    await prisma.$transaction([
      prisma.notification.update({
        where: { id: notification.id },
        data: {
          deliveryStatus: "DELIVERED",
          deliveredAt: new Date(),
          attempts: attempt,
          lastError: null,
          nextAttemptAt: null,
        },
      }),
      prisma.notificationDeliveryLog.create({
        data: { notificationId: notification.id, attemptNumber: attempt, status: "DELIVERED" },
      }),
    ]);
    return { status: "DELIVERED", attempts: attempt };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "Delivery failed.";
    const next = nextDeliveryState(notification.attempts, { ok: false, error: message });
    attempt = next.attempts;
    await prisma.$transaction([
      prisma.notification.update({
        where: { id: notification.id },
        data: {
          deliveryStatus: next.status === "DELIVERED" ? "DELIVERED" : next.status,
          attempts: next.attempts,
          lastError: next.error,
          nextAttemptAt: next.nextAttemptAt,
        },
      }),
      prisma.notificationDeliveryLog.create({
        data: {
          notificationId: notification.id,
          attemptNumber: attempt,
          status: "FAILED",
          errorMessage: message,
        },
      }),
    ]);
    return { status: next.status === "FAILED" ? "FAILED" : "RETRYING", attempts: next.attempts };
  }
}

/** Deliver a batch after its transaction committed. Best effort; the queue retries. */
export async function deliverNotifications(ids: string[]): Promise<void> {
  for (const id of ids) {
    try {
      await deliverNotification(id);
    } catch {
      // The row stays PENDING and the worker retries it.
    }
  }
}

export async function processNotificationQueue(
  options: { limit?: number; now?: Date; organizationId?: string } = {},
) {
  const now = options.now ?? new Date();
  const limit = options.limit ?? 100;
  const rows = await prisma.notification.findMany({
    where: {
      deliveryStatus: "PENDING",
      ...(options.organizationId ? { organizationId: options.organizationId } : {}),
      OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
    },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });

  let delivered = 0;
  let retrying = 0;
  let failed = 0;
  for (const row of rows) {
    const result = await deliverNotification(row.id);
    if (result.status === "DELIVERED") delivered += 1;
    else if (result.status === "FAILED") failed += 1;
    else retrying += 1;
  }
  return { processed: rows.length, delivered, retrying, failed };
}

/** Manual retry from the manager failure view. Resets the attempt counter. */
export async function retryNotification(organizationId: string, id: string) {
  const notification = await prisma.notification.findFirst({
    where: { id, organizationId },
  });
  if (!notification) return null;
  const updated = await prisma.notification.update({
    where: { id: notification.id },
    data: { deliveryStatus: "PENDING", attempts: 0, nextAttemptAt: null, lastError: null },
  });
  const result = await deliverNotification(updated.id);
  return { id: updated.id, status: result.status, attempts: result.attempts };
}

/* ─── Reminders and attendance scans (background) ─────────────────────────── */

export function reminderLeadHours(): number[] {
  const raw = process.env.SHIFT_REMINDER_LEAD_HOURS ?? "24,2";
  const hours = raw
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value) && value > 0 && value <= 168);
  return hours.length > 0 ? [...new Set(hours)].sort((a, b) => b - a) : [24, 2];
}

/**
 * Create reminders for shifts that start inside a lead window. Dedupe is per
 * shift and lead time, so running the job twice (or every five minutes) sends
 * each reminder once.
 */
export async function runUpcomingShiftReminders(now = new Date(), organizationId?: string) {
  const leads = reminderLeadHours();
  const maxLead = Math.max(...leads);
  const shifts = await prisma.shift.findMany({
    where: {
      status: "SCHEDULED",
      ...(organizationId ? { organizationId } : {}),
      startAt: { gt: now, lte: new Date(now.getTime() + maxLead * 3_600_000) },
    },
    include: { location: { select: { name: true } } },
    take: 500,
  });

  let created = 0;
  let skipped = 0;
  for (const shift of shifts) {
    const hoursUntil = (shift.startAt.getTime() - now.getTime()) / 3_600_000;
    for (const lead of leads) {
      if (hoursUntil > lead) continue;
      const result = await createNotification(prisma, {
        organizationId: shift.organizationId,
        employeeId: shift.employeeId,
        type: NOTIFICATION_TYPES.SHIFT_REMINDER,
        title: `Shift in ${lead} hours`,
        body: `${formatISODateMedium(shift.businessDate)} at ${formatTime(shift.startAt, shift.timezone)} · ${shift.location.name}`,
        href: `/app/shifts/${shift.id}`,
        relatedEntityType: "SHIFT",
        relatedEntityId: shift.id,
        version: `reminder-${lead}h`,
        payload: { shiftId: shift.id, leadHours: lead, startAt: shift.startAt.toISOString() },
      });
      if (result.created) created += 1;
      else skipped += 1;
    }
  }
  return { shifts: shifts.length, created, skipped };
}

/**
 * Flag open attendance sessions that passed the organization's missing
 * clock-out window. One alert per session, deduped.
 */
export async function runMissingClockOutAlerts(now = new Date(), organizationId?: string) {
  const policies = await prisma.attendancePolicy.findMany(
    organizationId ? { where: { organizationId } } : undefined,
  );
  const policyByOrg = new Map(policies.map((policy) => [policy.organizationId, policy]));
  const open = await prisma.attendanceRecord.findMany({
    where: { clockOutAt: null, ...(organizationId ? { organizationId } : {}) },
    include: { employee: { select: { firstName: true, lastName: true } } },
    take: 500,
  });

  let created = 0;
  for (const record of open) {
    const policy = policyByOrg.get(record.organizationId);
    const threshold = policy?.missingClockOutMinutes ?? 90;
    if (now.getTime() - record.clockInAt.getTime() < threshold * 60_000) continue;
    const count = await notifyManagers(prisma, record.organizationId, {
      type: NOTIFICATION_TYPES.ATTENDANCE_MISSING_CLOCK_OUT,
      title: "Missing clock-out",
      body: `${record.employee.firstName} ${record.employee.lastName} clocked in on ${record.businessDate} and has not clocked out.`,
      href: "/app/manage/attendance",
      relatedEntityType: "ATTENDANCE",
      relatedEntityId: record.id,
      version: `missing-out-${record.revision}`,
      payload: { attendanceId: record.id, businessDate: record.businessDate },
    });
    created += count;
  }
  return { openSessions: open.length, created };
}

/* ─── Announcements ───────────────────────────────────────────────────────── */

export type AnnouncementTargetType = "ALL" | "ROLE" | "LOCATION";

export function validateTarget(
  targetType: unknown,
  targetValue: unknown,
): { targetType: AnnouncementTargetType; targetValue: string | null } {
  const type = String(targetType ?? "ALL");
  if (type !== "ALL" && type !== "ROLE" && type !== "LOCATION") {
    throw new Error("Target must be ALL, ROLE or LOCATION.");
  }
  if (type === "ALL") return { targetType: "ALL", targetValue: null };
  const value = typeof targetValue === "string" ? targetValue.trim() : "";
  if (!value) throw new Error("Choose a role or a location for this target.");
  if (type === "ROLE" && !Object.values(ROLES).includes(value as never)) {
    throw new Error("Unknown role.");
  }
  return { targetType: type, targetValue: value };
}

/** Resolve the audience server-side. Never trust a client-provided list. */
export async function resolveAnnouncementAudience(
  client: DbClient,
  organizationId: string,
  targetType: AnnouncementTargetType,
  targetValue: string | null,
): Promise<string[]> {
  if (targetType === "ALL") {
    const rows = await client.employee.findMany({
      where: { organizationId, status: { not: "TERMINATED" } },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }
  if (targetType === "ROLE") {
    const rows = await client.employee.findMany({
      where: {
        organizationId,
        status: { not: "TERMINATED" },
        user: { role: targetValue ?? "" },
      },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }
  const rows = await client.employee.findMany({
    where: {
      organizationId,
      status: { not: "TERMINATED" },
      OR: [
        { primaryLocationId: targetValue ?? "" },
        { locations: { some: { locationId: targetValue ?? "" } } },
      ],
    },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

export async function createAnnouncement(
  session: { user: { id: string; name: string }; employee: { organizationId: string } },
  input: { title: unknown; body: unknown; targetType: unknown; targetValue: unknown; expiresAt?: unknown },
) {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (title.length < 3 || title.length > 120) throw new Error("Title must be 3 to 120 characters.");
  if (body.length < 3 || body.length > 2000) throw new Error("Body must be 3 to 2000 characters.");
  const target = validateTarget(input.targetType, input.targetValue);
  const expiresAt =
    typeof input.expiresAt === "string" && input.expiresAt
      ? new Date(`${input.expiresAt}T23:59:59.999Z`)
      : null;
  if (expiresAt && Number.isNaN(expiresAt.getTime())) throw new Error("Invalid expiry date.");

  if (target.targetType === "LOCATION") {
    const location = await prisma.location.findFirst({
      where: { id: target.targetValue ?? "", organizationId: session.employee.organizationId },
    });
    if (!location) throw new Error("Location not found in this organization.");
  }

  const result = await prisma.$transaction(async (tx) => {
    const announcement = await tx.announcement.create({
      data: {
        organizationId: session.employee.organizationId,
        authorId: session.user.id,
        authorName: session.user.name,
        title,
        body,
        targetType: target.targetType,
        targetValue: target.targetValue,
        locationId: target.targetType === "LOCATION" ? target.targetValue : null,
        expiresAt,
      },
    });
    const audience = await resolveAnnouncementAudience(
      tx,
      session.employee.organizationId,
      target.targetType,
      target.targetValue,
    );
    const ids: string[] = [];
    for (const employeeId of audience) {
      const created = await createNotification(tx, {
        organizationId: session.employee.organizationId,
        employeeId,
        type: NOTIFICATION_TYPES.ANNOUNCEMENT,
        title,
        body,
        href: "/app/notifications",
        relatedEntityType: "ANNOUNCEMENT",
        relatedEntityId: announcement.id,
        version: "v1",
        payload: { announcementId: announcement.id, targetType: target.targetType },
      });
      if (created.created) ids.push(created.notification.id);
    }
    return { announcement, audience: audience.length, notificationIds: ids };
  });

  await deliverNotifications(result.notificationIds);
  return { announcement: result.announcement, recipients: result.audience };
}

export async function updateAnnouncement(
  session: { user: { id: string; name: string }; employee: { organizationId: string } },
  id: string,
  input: { title?: unknown; body?: unknown; targetType?: unknown; targetValue?: unknown; expiresAt?: unknown },
) {
  const existing = await prisma.announcement.findFirst({
    where: { id, organizationId: session.employee.organizationId },
  });
  if (!existing) return null;

  const title = typeof input.title === "string" ? input.title.trim() : existing.title;
  const body = typeof input.body === "string" ? input.body.trim() : existing.body;
  if (title.length < 3 || title.length > 120) throw new Error("Title must be 3 to 120 characters.");
  if (body.length < 3 || body.length > 2000) throw new Error("Body must be 3 to 2000 characters.");
  const target = validateTarget(
    input.targetType ?? existing.targetType,
    input.targetValue ?? existing.targetValue,
  );
  const expiresAt =
    input.expiresAt === undefined
      ? existing.expiresAt
      : typeof input.expiresAt === "string" && input.expiresAt
        ? new Date(`${input.expiresAt}T23:59:59.999Z`)
        : null;

  if (target.targetType === "LOCATION") {
    const location = await prisma.location.findFirst({
      where: { id: target.targetValue ?? "", organizationId: session.employee.organizationId },
    });
    if (!location) throw new Error("Location not found in this organization.");
  }

  const result = await prisma.$transaction(async (tx) => {
    const announcement = await tx.announcement.update({
      where: { id: existing.id },
      data: {
        title,
        body,
        targetType: target.targetType,
        targetValue: target.targetValue,
        locationId: target.targetType === "LOCATION" ? target.targetValue : null,
        expiresAt,
      },
    });
    const audience = await resolveAnnouncementAudience(
      tx,
      session.employee.organizationId,
      target.targetType,
      target.targetValue,
    );
    const ids: string[] = [];
    for (const employeeId of audience) {
      const created = await createNotification(tx, {
        organizationId: session.employee.organizationId,
        employeeId,
        type: NOTIFICATION_TYPES.ANNOUNCEMENT,
        title,
        body,
        href: "/app/notifications",
        relatedEntityType: "ANNOUNCEMENT",
        relatedEntityId: announcement.id,
        version: `edit-${announcement.updatedAt.getTime()}`,
        payload: { announcementId: announcement.id, targetType: target.targetType },
      });
      if (created.created) ids.push(created.notification.id);
    }
    return { announcement, audience: audience.length, notificationIds: ids };
  });

  await deliverNotifications(result.notificationIds);
  return { announcement: result.announcement, recipients: result.audience };
}

export async function expireAnnouncement(
  session: { employee: { organizationId: string } },
  id: string,
) {
  const existing = await prisma.announcement.findFirst({
    where: { id, organizationId: session.employee.organizationId },
  });
  if (!existing) return null;
  return prisma.announcement.update({
    where: { id: existing.id },
    data: { expiresAt: new Date() },
  });
}

/* ─── Preferences ─────────────────────────────────────────────────────────── */

export async function getNotificationPreferences(session: {
  user: { id: string };
  employee: { organizationId: string };
}) {
  const rows = await prisma.notificationPreference.findMany({
    where: { userId: session.user.id },
  });
  const byType = new Map(rows.map((row) => [row.notificationType, row]));
  return Object.values(NOTIFICATION_TYPES).map((type) => ({
    type,
    inAppEnabled: byType.get(type)?.inAppEnabled ?? true,
    critical: CRITICAL_NOTIFICATION_TYPES.has(type),
  }));
}

export async function setNotificationPreference(
  session: { user: { id: string } },
  type: unknown,
  enabled: unknown,
) {
  const notificationType = String(type ?? "");
  if (!Object.values(NOTIFICATION_TYPES).includes(notificationType as never)) {
    throw new Error("Unknown notification type.");
  }
  if (CRITICAL_NOTIFICATION_TYPES.has(notificationType) && enabled === false) {
    throw new Error("This notification is tied to a required action and cannot be turned off.");
  }
  return prisma.notificationPreference.upsert({
    where: {
      userId_notificationType: { userId: session.user.id, notificationType },
    },
    create: {
      userId: session.user.id,
      notificationType,
      inAppEnabled: enabled !== false,
    },
    update: { inAppEnabled: enabled !== false },
  });
}

/* ─── Manager failure view ────────────────────────────────────────────────── */

export async function getNotificationFailures(session: { employee: { organizationId: string } }) {
  const rows = await prisma.notification.findMany({
    where: { organizationId: session.employee.organizationId, deliveryStatus: "FAILED" },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      employee: { select: { firstName: true, lastName: true, employeeCode: true } },
      deliveryLog: { orderBy: { attemptedAt: "desc" }, take: 5 },
    },
  });
  const pending = await prisma.notification.count({
    where: { organizationId: session.employee.organizationId, deliveryStatus: "PENDING" },
  });
  return { rows, pending };
}

/** Employee announcement feed, filtered by target and expiry server-side. */
export async function getVisibleAnnouncements(session: {
  employee: { id: string; organizationId: string; primaryLocationId: string | null };
  user: { role: string };
  today: string;
}) {
  const rows = await prisma.announcement.findMany({
    where: {
      organizationId: session.employee.organizationId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const locationIds = new Set(
    (
      await prisma.employeeLocation.findMany({
        where: { employeeId: session.employee.id },
        select: { locationId: true },
      })
    ).map((row) => row.locationId),
  );
  if (session.employee.primaryLocationId) locationIds.add(session.employee.primaryLocationId);

  return rows.filter((row) => {
    if (row.targetType === "ALL") return true;
    if (row.targetType === "ROLE") return row.targetValue === session.user.role;
    if (row.targetType === "LOCATION") return row.targetValue ? locationIds.has(row.targetValue) : false;
    return false;
  });
}


