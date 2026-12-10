/**
 * Notification worker.
 *
 * No queue library, no Redis: the notification table is the queue. Run this
 * from cron/systemd every few minutes, or with `--watch` in development:
 *
 *   npm run notify:run
 *   npm run notify:run -- --watch
 *
 * It delivers pending notifications, sends upcoming-shift reminders (deduped)
 * and raises missing clock-out alerts.
 */
import { prisma } from "../src/lib/db";
import {
  processNotificationQueue,
  runMissingClockOutAlerts,
  runUpcomingShiftReminders,
} from "../src/lib/notifications";

async function runOnce(): Promise<void> {
  const queue = await processNotificationQueue({ limit: 200 });
  const reminders = await runUpcomingShiftReminders();
  const missing = await runMissingClockOutAlerts();
  console.log(
    `[notify] queue ${queue.processed} (${queue.delivered} delivered, ${queue.retrying} retrying, ${queue.failed} failed) · ` +
      `reminders ${reminders.created} new / ${reminders.skipped} duplicate · ` +
      `missing clock-out ${missing.created} new`,
  );
}

async function main(): Promise<void> {
  const watch = process.argv.includes("--watch");
  await runOnce();
  if (!watch) {
    await prisma.$disconnect();
    return;
  }
  console.log("[notify] watching; press Ctrl+C to stop");
  setInterval(() => {
    runOnce().catch((error) => console.error("[notify] run failed", error));
  }, 60_000);
}

main().catch(async (error) => {
  console.error("[notify] worker failed", error);
  await prisma.$disconnect();
  process.exit(1);
});
