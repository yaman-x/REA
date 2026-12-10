import { jsonOk, withErrorHandling } from "@/lib/api";
import { destroyCurrentSession } from "@/lib/auth";

export const POST = withErrorHandling(async () => {
  await destroyCurrentSession();
  return jsonOk({ signedOut: true });
});
