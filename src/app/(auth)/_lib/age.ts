import { site } from "@/config/site";

/** A date of birth as typed. It is checked and then dropped: never stored, logged or sent anywhere else. */
export interface BirthDate {
  year: number;
  month: number;
  day: number;
}

export type AgeVerdict = "ok" | "under_age" | "invalid";

const OLDEST = 120;
/** Counts birthdays in the last time zone to reach them, so nobody passes a day early. */
const LATEST_ZONE_MS = 12 * 60 * 60 * 1000;

function isRealDate({ year, month, day }: BirthDate): boolean {
  if (![year, month, day].every(Number.isInteger) || year < 1000) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export function checkAge(birth: BirthDate, now: Date = new Date()): AgeVerdict {
  if (!isRealDate(birth)) return "invalid";
  if (Date.UTC(birth.year, birth.month - 1, birth.day) > now.getTime() + 14 * 60 * 60 * 1000) {
    return "invalid";
  }
  const today = new Date(now.getTime() - LATEST_ZONE_MS);
  const month = today.getUTCMonth() + 1;
  const hadBirthday = month > birth.month || (month === birth.month && today.getUTCDate() >= birth.day);
  const age = today.getUTCFullYear() - birth.year - (hadBirthday ? 0 : 1);
  if (age > OLDEST) return "invalid";
  return age >= site.minimumAge ? "ok" : "under_age";
}
