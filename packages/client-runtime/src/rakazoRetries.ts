import {
  BACKOFF_RESET_AFTER_MS,
  retryDelayMs,
  sessionLossRetryDelayMs,
} from "./connection/retryDelay.ts";
import { wallClock } from "./rakazo.ts";

export function rakazoRetries() {
  let failures = 0;
  let connectedAt: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => clearTimeout(timer);
  return {
    cancel,
    connected() {
      connectedAt ??= wallClock();
    },
    reset() {
      cancel();
      failures = 0;
      connectedAt = null;
    },
    schedule(attempt: () => void) {
      cancel();
      if (connectedAt !== null && wallClock() - connectedAt >= BACKOFF_RESET_AFTER_MS) failures = 0;
      const firstLoss = connectedAt !== null && failures === 0;
      // oxlint-disable-next-line effecttsgo/global-random -- this reader is plain promises, without an Effect runtime
      const random = Math.random();
      const delay = firstLoss ? sessionLossRetryDelayMs(random) : retryDelayMs(failures, random);
      connectedAt = null;
      failures += 1;
      // oxlint-disable-next-line effecttsgo/global-timers -- this reader is plain promises, without an Effect runtime
      timer = setTimeout(attempt, delay);
    },
  };
}
