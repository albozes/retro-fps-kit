/** Moves a share toward 0 or 1 at an even speed. `length`: the seconds from 0 to 1. */
export function toward(share: number, on: boolean, seconds: number, length: number): number {
  return on ? Math.min(1, share + seconds / length) : Math.max(0, share - seconds / length);
}

/** Slow at the start and at the end. */
export const ease = (share: number): number => share * share * (3 - 2 * share);
