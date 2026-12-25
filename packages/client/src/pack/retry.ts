// A game file that fails on a weak line loads again before the game shows an error.

/** The waits before the second and the third try. */
export const RETRY_DELAYS_MS: readonly number[] = [300, 1000];

/** An answer of the server that can be different on the next try. */
export function isPassing(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * Runs a load, and runs it again when it fails: a lost connection (the load throws) or a passing server error.
 * After the last try, it gives the last answer or throws the last error. A stopped request does not try again.
 */
export async function withRetry(load: () => Promise<Response>, delays = RETRY_DELAYS_MS, wait = sleep): Promise<Response> {
  for (const delay of delays) {
    try {
      const answer = await load();
      if (!isPassing(answer.status)) return answer;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
    }
    await wait(delay);
  }
  return load();
}
