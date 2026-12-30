import type { UploadSnapshot } from "./multipart";

/** Whole percent, held at 99 until storage has confirmed the file. */
export function uploadPercent({ loaded, total, phase }: UploadSnapshot): number {
  if (phase === "done") return 100;
  return total > 0 ? Math.min(99, Math.floor((loaded / total) * 100)) : 0;
}

/** "about 12 min left", or null when there is no sensible estimate. */
export function timeLeft({ loaded, total, bytesPerSecond }: UploadSnapshot): string | null {
  if (!bytesPerSecond || bytesPerSecond < 1000) return null;
  const seconds = (total - loaded) / bytesPerSecond;
  if (seconds < 60) return "less than a minute left";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  return `about ${hours} h ${minutes % 60} min left`;
}
