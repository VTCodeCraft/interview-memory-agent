import "server-only";

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

/** Serialize writes and deletes for one candidate's Cognee dataset across app instances. */
export function withUserMemoryLock<T>(userId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`cognee-memory:${userId}`}, 0))`;
    return work(tx);
  }, { maxWait: 5000, timeout: 55_000 });
}
