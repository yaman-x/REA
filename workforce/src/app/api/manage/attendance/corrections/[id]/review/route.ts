import {
  assert,
  jsonOk,
  readJsonObject,
  requireApiManager,
  withErrorHandling,
} from "@/lib/api";
import { reviewCorrection } from "@/lib/attendance-service";

/** Approve or reject one pending correction with an optional decision note. */
export const POST = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const body = await readJsonObject(request);

    const action = body.action;
    assert(
      action === "approve" || action === "reject",
      400,
      "Choose approve or reject.",
      "validation_failed",
    );

    const note =
      typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 500) : null;

    const result = await reviewCorrection({
      session,
      correctionId: id,
      action,
      note,
    });

    return jsonOk(result);
  },
);
