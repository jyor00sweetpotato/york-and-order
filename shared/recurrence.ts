import { addDays, getDate, getDay, getDaysInMonth, isBefore, startOfDay } from "date-fns";

/**
 * Repeat rules for recurring tasks, stored as text on todos.repeat_rule:
 *   "daily"         every day
 *   "weekdays"      Monday to Friday
 *   "weekly:<0-6>"  one weekday (0 = Sunday ... 6 = Saturday)
 *   "monthly:<1-31>" one day of the month (short months use their last day)
 */
export const REPEAT_RULE_PATTERN = /^(daily|weekdays|weekly:[0-6]|monthly:([1-9]|[12]\d|3[01]))$/;

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export type RepeatRule =
  | { kind: "daily" }
  | { kind: "weekdays" }
  | { kind: "weekly"; weekday: number }
  | { kind: "monthly"; day: number };

export function parseRepeatRule(rule: string | null | undefined): RepeatRule | null {
  if (!rule || !REPEAT_RULE_PATTERN.test(rule)) return null;
  if (rule === "daily") return { kind: "daily" };
  if (rule === "weekdays") return { kind: "weekdays" };
  const [kind, n] = rule.split(":");
  return kind === "weekly" ? { kind: "weekly", weekday: Number(n) } : { kind: "monthly", day: Number(n) };
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
}

/** "Weekly on Wednesday", "Every weekday", "Monthly on the 15th", ... */
export function describeRepeatRule(rule: string | null | undefined): string | null {
  const r = parseRepeatRule(rule);
  if (!r) return null;
  switch (r.kind) {
    case "daily": return "Every day";
    case "weekdays": return "Every weekday";
    case "weekly": return `Weekly on ${WEEKDAY_NAMES[r.weekday]}`;
    case "monthly": return `Monthly on the ${ordinal(r.day)}`;
  }
}

function matches(r: RepeatRule, date: Date): boolean {
  switch (r.kind) {
    case "daily": return true;
    case "weekdays": return getDay(date) >= 1 && getDay(date) <= 5;
    case "weekly": return getDay(date) === r.weekday;
    case "monthly": return getDate(date) === Math.min(r.day, getDaysInMonth(date));
  }
}

/**
 * The first date matching the rule that is after `after` and not before `notBefore`.
 * Dates are walked in whole days from `after`, so its time of day is kept
 * (deadlines are stored as the local midnight they were picked at).
 */
export function nextOccurrence(rule: string, after: Date, notBefore: Date): Date | null {
  const r = parseRepeatRule(rule);
  if (!r) return null;
  const floor = startOfDay(notBefore);
  for (let i = 1; i <= 800; i++) {
    const d = addDays(after, i);
    if (!isBefore(startOfDay(d), floor) && matches(r, d)) return d;
  }
  return null;
}

/** The first date matching the rule on or after `from` (e.g. today), at local midnight. */
export function firstOccurrence(rule: string, from: Date): Date | null {
  const start = startOfDay(from);
  return nextOccurrence(rule, addDays(start, -1), start);
}
