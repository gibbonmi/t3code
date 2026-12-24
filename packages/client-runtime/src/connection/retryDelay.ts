export const RETRY_BASE_DELAY_MS = 1_000;
export const RETRY_MAX_DELAY_MS = 300_000;
export const BACKOFF_RESET_AFTER_MS = 30_000;
const SESSION_LOSS_RETRY_DELAY_MS = 250;

export function retryDelayMs(failureCount: number, random: number): number {
  const ceiling = Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** (failureCount + 1));
  return Math.round(ceiling / 2 + (ceiling / 2) * random);
}

export function sessionLossRetryDelayMs(random: number): number {
  return Math.round(SESSION_LOSS_RETRY_DELAY_MS * (0.5 + random / 2));
}
