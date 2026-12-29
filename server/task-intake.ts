import { storage } from "./storage";
import { insertTodoSchema, type StrategicImpact, type Todo, type Colleague } from "@shared/schema";
import { describeRepeatRule, firstOccurrence } from "@shared/recurrence";
import { getSuggestedCategory } from "@shared/deadline-validation";

/**
 * Shared rules for tasks and 1:1 topics that arrive from outside the web app:
 * the Claude connector (mcp.ts) and email intake (inbound-email.ts).
 */

// Due dates are calendar days in Joe's timezone, stored as that day's local midnight,
// the same way the web app stores dates picked in the browser.
export const TIMEZONE = process.env.APP_TIMEZONE || "America/New_York";
export const DATE = /^\d{4}-\d{2}-\d{2}$/;

function tzOffsetMs(at: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: TIMEZONE, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(at).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** "2026-12-16" -> the instant of local midnight on that day in TIMEZONE. */
export function localMidnight(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  // Estimate with the offset at UTC midnight, then use the offset at that estimate (exact across DST changes).
  const estimate = guess - tzOffsetMs(new Date(guess));
  return new Date(guess - tzOffsetMs(new Date(estimate)));
}

/** A Date whose UTC fields read as the wall-clock time in TIMEZONE (the server runs in UTC). */
export function wallClock(at: Date): Date {
  return new Date(at.getTime() + tzOffsetMs(at));
}

export function ymd(at: Date): string {
  return wallClock(at).toISOString().slice(0, 10);
}

export function suggestedCategory(deadline: Date): string {
  return getSuggestedCategory(wallClock(deadline), wallClock(new Date()));
}

export function formatDay(at: Date): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: TIMEZONE, weekday: "short", month: "short", day: "numeric" }).format(at);
}

export function describeTodo(t: Todo): string {
  const bits = [t.category];
  if (t.deadline) bits.push(`due ${formatDay(new Date(t.deadline))}`);
  if (t.strategicImpact) bits.push(`${t.strategicImpact} impact`);
  if (t.estimatedHours != null) bits.push(`~${t.estimatedHours}h`);
  const repeat = describeRepeatRule(t.repeatRule);
  if (repeat) bits.push(repeat.toLowerCase());
  if (t.isCompleted && t.completedAt) bits.push(`done ${formatDay(new Date(t.completedAt))}`);
  return `#${t.id} ${t.title} (${bits.join(", ")})`;
}

export async function categories(): Promise<string[]> {
  return (await storage.getSettings("todo_category")).map((s) => s.value);
}

export async function findColleague(nameOrSlug: string): Promise<Colleague | string> {
  const all = await storage.getColleagues();
  const q = nameOrSlug.trim().toLowerCase();
  const found = all.find((c) => c.slug === q) ?? all.find((c) => c.name.toLowerCase() === q)
    ?? (all.filter((c) => c.name.toLowerCase().startsWith(q)).length === 1 ? all.find((c) => c.name.toLowerCase().startsWith(q)) : undefined);
  return found ?? `No colleague matches "${nameOrSlug}". Colleagues: ${all.map((c) => c.name).join(", ")}.`;
}


/** Validated input for a new task; every field but title is optional. */
export type NewTask = {
  title: string;
  description?: string;
  priority?: string;
  dueDate?: string; // YYYY-MM-DD in TIMEZONE
  impact?: StrategicImpact;
  hours?: number;
  repeat?: string;
};

/**
 * Creates a task with the same rules everywhere tasks arrive from outside the web app
 * (Claude connector, email): the due date becomes local midnight; a repeating task with
 * no date gets its first occurrence; priority comes from the date when missing, defaults
 * to This Week, and is corrected when it conflicts with the date (ASAP and Parking Lot
 * are kept). `note` explains any correction.
 */
export async function createTask(input: NewTask, defaultDescription: string):
  Promise<{ ok: true; todo: Todo; note?: string } | { ok: false; error: string }> {
  const valid = await categories();
  if (input.priority && !valid.includes(input.priority)) {
    return { ok: false, error: `Unknown priority "${input.priority}". Use one of: ${valid.join(", ")}.` };
  }

  let deadline = input.dueDate ? localMidnight(input.dueDate) : undefined;
  if (!deadline && input.repeat) {
    const first = firstOccurrence(input.repeat, wallClock(new Date()));
    if (first) deadline = localMidnight(first.toISOString().slice(0, 10));
  }

  let category = input.priority ?? (deadline ? suggestedCategory(deadline) : "This Week");
  let note: string | undefined;
  if (deadline && input.priority && !["ASAP", "Parking Lot"].includes(input.priority)) {
    const fits = suggestedCategory(deadline);
    if (fits !== input.priority) {
      category = fits;
      note = `Priority set to ${fits} to match the due date.`;
    }
  }

  const parsed = insertTodoSchema.safeParse({
    title: input.title,
    description: input.description?.trim() || defaultDescription,
    type: "professional",
    category,
    deadline,
    strategicImpact: input.impact ?? null,
    estimatedHours: input.hours ?? null,
    repeatRule: input.repeat ?? null,
  });
  if (!parsed.success) return { ok: false, error: parsed.error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ") };

  const todo = await storage.createTodo(parsed.data);
  return { ok: true, todo, note };
}
