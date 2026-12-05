import type { Prisma } from "@prisma/client";

export function interviewsAfterMemoryReset(resetAt: Date | null): Prisma.InterviewWhereInput {
  return resetAt ? { OR: [
    { endedAt: { gt: resetAt } },
    { endedAt: null, createdAt: { gt: resetAt } },
  ] } : {};
}
