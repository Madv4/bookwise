import { Prisma } from '@bookwise/db';
import { ConflictError } from '@bookwise/shared';

// Leave room for a burst to acquire a pooled connection without the 2s default.
// Bound both acquisition and execution so stalled transactions release resources.
export const transactionOptions = { maxWait: 10_000, timeout: 15_000 };

export async function retryTransaction<T>(
  run: () => Promise<T>,
  conflict = () =>
    new ConflictError('SLOT_TAKEN', 'This time is no longer available. Please choose another.'),
): Promise<T> {
  for (let retry = 0; ; retry++) {
    try {
      return await run();
    } catch (error) {
      const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
      // Exclusion violations may be wrapped in a Prisma unknown-request error.
      const exclusion =
        error instanceof Error &&
        (('code' in error && error.code === '23P01') ||
          /appointment_no_overlap|23P01/.test(error.message));
      if (exclusion) throw conflict();
      if (code !== 'P2034' && code !== 'P2028') throw error;
      if (retry >= 3) throw conflict();
      // Retry the entire rolled-back transaction, never an individual statement.
      await new Promise((resolve) =>
        setTimeout(resolve, 25 * 2 ** retry + Math.floor(Math.random() * 75)),
      );
    }
  }
}
