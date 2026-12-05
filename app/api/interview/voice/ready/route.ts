import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { isVoiceSessionClockEnabled } from "@/lib/interview/voice-clock";
import { failure, success, unauthorized } from "@/lib/utils/api";
import { startVoiceInterviewClock } from "@/services/voiceInterview.service";

const bodySchema = z.object({
  interviewId: z.string().trim().min(1).max(128),
  clientId: z.string().trim().min(1).max(128),
});

export async function POST(request: Request) {
  if (!isVoiceSessionClockEnabled()) return failure("Voice clock is disabled", 404);

  try {
    const { userId: clerkId } = await auth();
    if (!clerkId) return unauthorized();

    const body = bodySchema.safeParse(await request.json().catch(() => null));
    if (!body.success) return failure("Interview and client IDs are required", 400);

    const user = await prisma.user.findUnique({ where: { clerkId }, select: { id: true } });
    if (!user) return failure("Interview not found", 404);

    const result = await startVoiceInterviewClock({ ...body.data, userId: user.id });
    switch (result.status) {
      case "not_found":
        return failure("Interview not found", 404);
      case "not_ready":
        return failure("Interview is not ready for a voice session", 409);
      case "client_mismatch":
        return failure("This tab does not own the voice session", 403);
      case "ready":
        return success(result.clock);
    }
  } catch (error) {
    console.error("[INTERVIEW_VOICE_READY_ERROR]", error);
    return failure("Failed to start the interview clock", 500);
  }
}
