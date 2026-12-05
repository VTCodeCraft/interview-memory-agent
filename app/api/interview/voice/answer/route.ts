import { after, NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { z } from "zod";

import { prisma } from "@/lib/db/prisma";
import { isHybridVoiceEnabled } from "@/lib/interview/hybrid-voice";
import { commitHybridVoiceTurn } from "@/services/hybridVoice.service";
import { saveAnswerAndAdvance } from "@/services/voiceInterview.service";
import { processReportJobs } from "@/services/reportJob.service";

/**
 * POST /api/interview/voice/answer
 *
 * Voice Agent turn handler. Saves the transcript for the just-completed
 * question and returns the next question (or done) so the client injects it
 * into the same live agent session. Separate from the V1 `/api/interview/answer`
 * route, which stays untouched. Thin: all logic lives in the service.
 */
const legacyBody = z.object({
  version: z.undefined().optional(),
  interviewId: z.string().min(1, "interviewId is required"),
  sequence: z.number().int().positive(),
  transcript: z.string().min(1, "transcript is required"),
  durationSec: z.number().int().nonnegative().optional(),
});

const hybridBody = legacyBody.extend({
  version: z.literal(1),
  clientId: z.string().min(1).max(128),
  transcript: z.string().trim().max(32000),
  answerStatus: z.enum(["answered", "skipped", "no_response", "time_limit"]),
  proposal: z.unknown().optional(),
}).refine((data) => data.answerStatus !== "answered" || data.transcript.length > 0);

const bodySchema = z.union([legacyBody, hybridBody]);

export async function POST(request: NextRequest) {
  try {
    const { userId: clerkId } = await auth();
    if (!clerkId) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    const user = await prisma.user.findUnique({
      where: { clerkId },
      select: { id: true },
    });

    if (!user) {
      return NextResponse.json(
        { success: false, error: "User not found" },
        { status: 404 }
      );
    }

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid request body",
          details: parsed.error.format(),
        },
        { status: 400 }
      );
    }

    if (parsed.data.version === 1) {
      if (!isHybridVoiceEnabled()) {
        return NextResponse.json({ success: false, error: "Hybrid voice is unavailable" }, { status: 409 });
      }
      const result = await commitHybridVoiceTurn({ ...parsed.data, userId: user.id });
      if (result.status === "ok") {
        if (result.turn.done) {
          const interviewId = parsed.data.interviewId;
          after(async () => { await processReportJobs(interviewId); });
        }
        return NextResponse.json({ success: true, data: result.turn });
      }

      const errors = {
        not_found: { status: 404, message: "Interview not found" },
        client_mismatch: { status: 403, message: "This tab does not own the voice session" },
        conflict: { status: 409, message: "This turn is no longer active. Reconnect to resume the interview." },
      };
      const error = errors[result.status];
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }

    const result = await saveAnswerAndAdvance({
      interviewId: parsed.data.interviewId,
      userId: user.id,
      sequence: parsed.data.sequence,
      transcript: parsed.data.transcript,
      durationSec: parsed.data.durationSec,
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error: unknown) {
    if (error instanceof Error && error.message === "HYBRID_VOICE_VERSION_REQUIRED") {
      return NextResponse.json({ success: false, error: "Reconnect to continue the hybrid interview" }, { status: 409 });
    }
    if (
      error instanceof Error &&
      error.message === "INTERVIEW_NOT_FOUND"
    ) {
      return NextResponse.json(
        { success: false, error: "Interview not found" },
        { status: 404 },
      );
    }

    // Never expose internal/DB error details to the client.
    console.error("[VoiceAnswer] failed to save answer", { error });
    return NextResponse.json(
      { success: false, error: "Failed to save your answer. Please try again." },
      { status: 500 },
    );
  }
}
