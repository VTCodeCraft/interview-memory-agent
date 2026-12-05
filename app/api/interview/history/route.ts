import { NextResponse } from "next/server";
import { errorResponse, ok } from "@/lib/utils/api";
import { listReports } from "@/services/report.service";
import { requireUserId, getOrCreateDBUser, AuthError } from "@/services/auth.service";

export async function GET(request: Request) {
  try {
    const clerkId = await requireUserId();
    const user = await getOrCreateDBUser(clerkId);
    const memoryOnly = new URL(request.url).searchParams.get("source") === "memory";
    return NextResponse.json(ok(await listReports(user.id, memoryOnly ? user.cogneeMemoryResetAt : null)));
  } catch (reason) {
    if (reason instanceof AuthError) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    return errorResponse(reason, "history error");
  }
}
