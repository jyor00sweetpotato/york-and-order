import express, { type Express, type Request, type Response } from "express";
import { timingSafeEqual } from "crypto";
import { storage } from "./storage";
import { STRATEGIC_IMPACTS, type StrategicImpact, type InboundItemResult } from "@shared/schema";
import { REPEAT_RULE_PATTERN, WEEKDAY_NAMES } from "@shared/recurrence";
import { DATE, categories, createTask, findColleague, localMidnight, type NewTask } from "./task-intake";

/**
 * Email intake: the work app emails tasks in the line format of the spec
 * ("Joe's List email task format" doc), Postmark turns each email into a JSON POST to
 * /inbound/email/<INBOUND_EMAIL_SECRET>, and this creates the tasks and 1:1 topics.
 *
 * An email is accepted only if all of these hold:
 *  - the webhook URL carries INBOUND_EMAIL_SECRET (else 404, nothing recorded)
 *  - it was sent to <inbound hash>+<INBOUND_MAILBOX_SECRET>@... (Postmark's MailboxHash)
 *  - its sender is in INBOUND_ALLOWED_SENDERS (comma-separated)
 *  - Postmark's checks show SPF or aligned DKIM passed and it isn't spam
 *    (INBOUND_REQUIRE_SENDER_AUTH=false skips the SPF/DKIM part)
 * Every email that reaches the secret URL is logged in inbound_emails, by MessageID, so a
 * redelivered email is processed once. Rejections answer 403, which stops Postmark retrying.
 */

const MAX_ITEMS = 25;
const KNOWN_KEYS = new Set(["TASK", "NOTES", "DUE", "PRIORITY", "IMPACT", "HOURS", "REPEAT", "TOPIC", "WITH"]);
const CONTINUES = new Set(["TASK", "NOTES", "TOPIC"]); // wrapped long lines are joined back onto these
const MAX_WARNINGS = 10;

export type ParsedItem = { kind: "task" | "topic"; line: number; fields: Record<string, string> };

/** Splits an email body into items per the spec. Pure: no database access. */
export function parseEmailBody(body: string): { items: ParsedItem[]; warnings: string[] } {
  const items: ParsedItem[] = [];
  const warnings: string[] = [];
  const warn = (w: string) => { if (warnings.length < MAX_WARNINGS) warnings.push(w); };
  let current: ParsedItem | null = null;
  let lastKey: string | null = null;

  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n].replace(/\u00a0/g, " ").trim().replace(/^[-*\u2022]\s+(?=\S)/, "");
    if (/^END$/i.test(line)) break;
    if (/^-{3,}$/.test(line)) { current = null; lastKey = null; continue; }
    if (line === "") { lastKey = null; continue; }

    const m = /^([A-Za-z]+)\s*:\s*(.*)$/.exec(line);
    const key = m?.[1].toUpperCase();
    if (m && key && KNOWN_KEYS.has(key)) {
      const value = m[2].trim();
      if (key === "TASK" || key === "TOPIC") {
        current = { kind: key === "TASK" ? "task" : "topic", line: n + 1, fields: { [key]: value } };
        items.push(current);
      } else if (!current) {
        warn(`Line ${n + 1}: ${key} appears before any TASK or TOPIC and was ignored.`);
        continue;
      } else {
        current.fields[key] = value;
      }
      lastKey = key;
    } else if (current && lastKey && CONTINUES.has(lastKey)) {
      current.fields[lastKey] = `${current.fields[lastKey]} ${line}`.trim();
    } else {
      warn(`Line ${n + 1} was ignored: "${line.length > 60 ? line.slice(0, 57) + "..." : line}"`);
    }
  }
  return { items, warnings };
}

function realDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** "weekly:wednesday", "Weekly:Wed", "weekly:3", "Weekdays" -> the stored rule, or null. */
export function normalizeRepeat(value: string): string | null {
  const v = value.trim().toLowerCase().replace(/\s+/g, "");
  const weekly = /^weekly:([a-z]+)$/.exec(v);
  if (weekly) {
    const i = WEEKDAY_NAMES.findIndex((d) => d.toLowerCase() === weekly[1] || d.toLowerCase().slice(0, 3) === weekly[1]);
    return i >= 0 ? `weekly:${i}` : null;
  }
  return REPEAT_RULE_PATTERN.test(v) ? v : null;
}

/** Turns a parsed task item into createTask input, dropping invalid optional fields with a warning. */
export function toNewTask(item: ParsedItem, priorities: string[]): { task?: NewTask; error?: string; warnings: string[] } {
  const f = item.fields;
  const warnings: string[] = [];
  let title = (f.TASK ?? "").trim();
  if (!title) return { error: "TASK is empty.", warnings };
  if (title.length > 200) { title = title.slice(0, 200); warnings.push("TASK was cut to 200 characters."); }

  const task: NewTask = { title };
  if (f.NOTES !== undefined && f.NOTES.trim()) {
    task.description = f.NOTES.trim().slice(0, 2000);
    if (f.NOTES.trim().length > 2000) warnings.push("NOTES was cut to 2,000 characters.");
  }
  if (f.DUE !== undefined) {
    if (realDate(f.DUE)) task.dueDate = f.DUE;
    else warnings.push(`DUE "${f.DUE}" isn't a valid date (YYYY-MM-DD) and was ignored.`);
  }
  if (f.PRIORITY !== undefined) {
    const p = priorities.find((x) => x.toLowerCase() === f.PRIORITY.trim().toLowerCase());
    if (p) task.priority = p;
    else warnings.push(`PRIORITY "${f.PRIORITY}" isn't one of ${priorities.join(", ")} and was ignored.`);
  }
  if (f.IMPACT !== undefined) {
    const i = f.IMPACT.trim().toLowerCase();
    if ((STRATEGIC_IMPACTS as readonly string[]).includes(i)) task.impact = i as StrategicImpact;
    else warnings.push(`IMPACT "${f.IMPACT}" isn't High, Medium or Low and was ignored.`);
  }
  if (f.HOURS !== undefined) {
    const h = /^(\d+(?:\.\d+)?)\s*h?$/i.exec(f.HOURS.trim());
    const n = h ? Number(h[1]) : NaN;
    if (n > 0 && n <= 999) task.hours = n;
    else warnings.push(`HOURS "${f.HOURS}" isn't a number above 0 and up to 999 and was ignored.`);
  }
  if (f.REPEAT !== undefined) {
    const r = normalizeRepeat(f.REPEAT);
    if (r) task.repeat = r;
    else warnings.push(`REPEAT "${f.REPEAT}" isn't daily, weekdays, weekly:<day> or monthly:<1-31> and was ignored.`);
  }
  for (const k of ["TOPIC", "WITH"]) if (f[k] !== undefined) warnings.push(`${k} doesn't apply to a TASK and was ignored.`);
  return { task, warnings };
}

const normalizeTitle = (t: string) => t.trim().replace(/\s+/g, " ").toLowerCase();

async function processItems(items: ParsedItem[]): Promise<InboundItemResult[]> {
  const results: InboundItemResult[] = [];
  const priorities = await categories();
  const pendingTitles = new Map<string, number>();
  for (const t of await storage.getTodos({ status: "pending" })) pendingTitles.set(normalizeTitle(t.title), t.id);

  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const label = (item.fields.TASK ?? item.fields.TOPIC ?? "").trim() || `(item at line ${item.line})`;
    if (index >= MAX_ITEMS) {
      results.push({ kind: item.kind, title: label, outcome: "skipped", reason: `More than ${MAX_ITEMS} items in one email.` });
      continue;
    }

    if (item.kind === "topic") {
      const f = item.fields;
      const warnings: string[] = [];
      const topic = (f.TOPIC ?? "").trim().slice(0, 500);
      if (!topic) { results.push({ kind: "topic", title: label, outcome: "skipped", reason: "TOPIC is empty." }); continue; }
      if (!f.WITH?.trim()) { results.push({ kind: "topic", title: topic, outcome: "skipped", reason: "WITH is missing." }); continue; }
      const colleague = await findColleague(f.WITH);
      if (typeof colleague === "string") { results.push({ kind: "topic", title: topic, outcome: "skipped", reason: colleague }); continue; }
      const open = await storage.getDiscussionItems({ colleagueId: colleague.id, archived: false });
      const same = open.find((d) => normalizeTitle(d.description) === normalizeTitle(topic));
      if (same) { results.push({ kind: "topic", title: `${topic} (with ${colleague.name})`, outcome: "skipped", reason: `Already on ${colleague.name}'s agenda as #${same.id}.` }); continue; }
      let dueDate: Date | null = null;
      if (f.DUE !== undefined) {
        if (realDate(f.DUE)) dueDate = localMidnight(f.DUE);
        else warnings.push(`DUE "${f.DUE}" isn't a valid date (YYYY-MM-DD) and was ignored.`);
      }
      const created = await storage.createDiscussionItem({ colleagueId: colleague.id, description: topic, status: "To Discuss", dueDate });
      results.push({ kind: "topic", title: `${topic} (with ${colleague.name})`, outcome: "created", id: created.id, warnings });
      continue;
    }

    const { task, error, warnings } = toNewTask(item, priorities);
    if (!task) { results.push({ kind: "task", title: label, outcome: "skipped", reason: error, warnings }); continue; }
    const dup = pendingTitles.get(normalizeTitle(task.title));
    if (dup) { results.push({ kind: "task", title: task.title, outcome: "skipped", reason: `Already on the list as #${dup}.`, warnings }); continue; }
    const created = await createTask(task, "Added by email.");
    if (!created.ok) { results.push({ kind: "task", title: task.title, outcome: "skipped", reason: created.error, warnings }); continue; }
    if (created.note) warnings.push(created.note);
    pendingTitles.set(normalizeTitle(task.title), created.todo.id);
    results.push({ kind: "task", title: task.title, outcome: "created", id: created.todo.id, warnings });
  }
  return results;
}

// --- the Postmark webhook -------------------------------------------------------

type Address = { Email?: string; MailboxHash?: string };
type PostmarkInbound = {
  MessageID?: string;
  From?: string;
  FromFull?: Address;
  ToFull?: Address[];
  CcFull?: Address[];
  BccFull?: Address[];
  MailboxHash?: string;
  Subject?: string;
  TextBody?: string;
  HtmlBody?: string;
  Headers?: { Name?: string; Value?: string }[];
};

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function header(p: PostmarkInbound, name: string): string {
  return p.Headers?.find((h) => h.Name?.toLowerCase() === name.toLowerCase())?.Value ?? "";
}

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

/** Why the email isn't accepted, or null if it is. */
function rejection(p: PostmarkInbound, mailboxSecret: string, senders: string[], requireAuth: boolean): string | null {
  const hashes = [p.MailboxHash, ...[...(p.ToFull ?? []), ...(p.CcFull ?? []), ...(p.BccFull ?? [])].map((a) => a.MailboxHash)];
  if (!hashes.some((h) => typeof h === "string" && same(h, mailboxSecret))) return "Sent to the intake address without the right +secret.";
  const from = (p.FromFull?.Email ?? "").trim().toLowerCase();
  if (!senders.includes(from)) return `Sender ${from || "(none)"} isn't allowed.`;
  if (/^yes/i.test(header(p, "X-Spam-Status"))) return "Postmark marked it as spam.";
  if (requireAuth) {
    const tests = header(p, "X-Spam-Tests");
    if (!/\bSPF_PASS\b/.test(tests) && !/\bDKIM_VALID_AU\b/.test(tests)) return "Sender checks (SPF/DKIM) didn't pass.";
  }
  return null;
}

export function registerInboundEmail(app: Express, log: (msg: string) => void = console.log) {
  const urlSecret = process.env.INBOUND_EMAIL_SECRET;
  const mailboxSecret = process.env.INBOUND_MAILBOX_SECRET;
  const senders = (process.env.INBOUND_ALLOWED_SENDERS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const requireAuth = process.env.INBOUND_REQUIRE_SENDER_AUTH !== "false";
  if (!urlSecret || urlSecret.length < 32 || !mailboxSecret || mailboxSecret.length < 16 || senders.length === 0) {
    log("Email intake is off: set INBOUND_EMAIL_SECRET (32+), INBOUND_MAILBOX_SECRET (16+) and INBOUND_ALLOWED_SENDERS");
    return;
  }

  // Postmark posts the whole email as JSON, attachments included, so allow more than the app's 100kb default.
  app.post("/inbound/email/:secret", express.json({ limit: "35mb" }), async (req: Request, res: Response) => {
    if (!same(String(req.params.secret), urlSecret)) { res.status(404).json({ message: "Not found" }); return; }
    const p = (req.body ?? {}) as PostmarkInbound;
    const messageId = typeof p.MessageID === "string" ? p.MessageID.trim() : "";
    if (!messageId) { res.status(403).json({ message: "Not a Postmark inbound payload (no MessageID)." }); return; }

    const row = await storage.startInboundEmail({
      messageId,
      fromAddress: (p.FromFull?.Email ?? p.From ?? "").slice(0, 320) || null,
      subject: (p.Subject ?? "").slice(0, 500) || null,
      status: "processing",
    });
    if (!row) { res.status(200).json({ status: "duplicate" }); return; }

    const reason = rejection(p, mailboxSecret, senders, requireAuth);
    if (reason) {
      await storage.finishInboundEmail(row.id, { status: "rejected", reason });
      log(`Email intake rejected message ${row.id}: ${reason}`);
      res.status(403).json({ status: "rejected", reason });
      return;
    }

    try {
      const body = p.TextBody?.trim() ? p.TextBody : htmlToText(p.HtmlBody ?? "");
      const { items, warnings } = parseEmailBody(body);
      const results = await processItems(items);
      const createdCount = results.filter((r) => r.outcome === "created").length;
      await storage.finishInboundEmail(row.id, {
        status: "processed",
        reason: items.length === 0 ? "No TASK or TOPIC lines found." : null,
        createdCount,
        skippedCount: results.length - createdCount,
        results: { items: results, warnings },
      });
      log(`Email intake processed message ${row.id}: ${createdCount} created, ${results.length - createdCount} skipped`);
      res.status(200).json({ status: "processed", created: createdCount, skipped: results.length - createdCount });
    } catch (err) {
      // Answer 200 so Postmark doesn't redeliver: some items may already have been created.
      console.error("Email intake failed:", err);
      await storage.finishInboundEmail(row.id, { status: "failed", reason: err instanceof Error ? err.message.slice(0, 500) : "Unknown error" });
      res.status(200).json({ status: "failed" });
    }
  });
  log("Email intake is on at /inbound/email/<secret>");
}
