import type { Express, Request, Response } from "express";
import { timingSafeEqual } from "crypto";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { storage } from "./storage";
import { insertTodoSchema, STRATEGIC_IMPACTS, type Todo, type Colleague } from "@shared/schema";
import { REPEAT_RULE_PATTERN, describeRepeatRule, firstOccurrence } from "@shared/recurrence";
import { getSuggestedCategory } from "@shared/deadline-validation";

/**
 * MCP endpoint so Claude (as a custom connector) can add and manage tasks and 1:1 topics.
 *
 * Served at POST /mcp/<MCP_SECRET>. The secret in the URL is the only credential, so
 * the endpoint is off unless MCP_SECRET is set (32+ characters), and any other path
 * under /mcp gets a plain 404. Stateless: a fresh server per request.
 */

// Due dates are calendar days in Joe's timezone, stored as that day's local midnight,
// the same way the web app stores dates picked in the browser.
const TIMEZONE = process.env.APP_TIMEZONE || "America/New_York";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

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
function localMidnight(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  // Estimate with the offset at UTC midnight, then use the offset at that estimate (exact across DST changes).
  const estimate = guess - tzOffsetMs(new Date(guess));
  return new Date(guess - tzOffsetMs(new Date(estimate)));
}

/** A Date whose UTC fields read as the wall-clock time in TIMEZONE (the server runs in UTC). */
function wallClock(at: Date): Date {
  return new Date(at.getTime() + tzOffsetMs(at));
}

function ymd(at: Date): string {
  return wallClock(at).toISOString().slice(0, 10);
}

function suggestedCategory(deadline: Date): string {
  return getSuggestedCategory(wallClock(deadline), wallClock(new Date()));
}

function formatDay(at: Date): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: TIMEZONE, weekday: "short", month: "short", day: "numeric" }).format(at);
}

function describeTodo(t: Todo): string {
  const bits = [t.category];
  if (t.deadline) bits.push(`due ${formatDay(new Date(t.deadline))}`);
  if (t.strategicImpact) bits.push(`${t.strategicImpact} impact`);
  if (t.estimatedHours != null) bits.push(`~${t.estimatedHours}h`);
  const repeat = describeRepeatRule(t.repeatRule);
  if (repeat) bits.push(repeat.toLowerCase());
  if (t.isCompleted && t.completedAt) bits.push(`done ${formatDay(new Date(t.completedAt))}`);
  return `#${t.id} ${t.title} (${bits.join(", ")})`;
}

function todoJson(t: Todo) {
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    priority: t.category,
    due_date: t.deadline ? ymd(new Date(t.deadline)) : null,
    strategic_impact: t.strategicImpact,
    estimated_hours: t.estimatedHours,
    repeat: t.repeatRule,
    completed: t.isCompleted,
    completed_at: t.completedAt,
  };
}

const text = (s: string, data?: unknown) => ({
  content: [{ type: "text" as const, text: data === undefined ? s : `${s}\n\n${JSON.stringify(data, null, 2)}` }],
});
const fail = (s: string) => ({ content: [{ type: "text" as const, text: s }], isError: true });

const zDate = z.string().regex(DATE, "Use YYYY-MM-DD");
const zImpact = z.enum(STRATEGIC_IMPACTS);
const zHours = z.number().positive().max(999);
const zRepeat = z.string().regex(REPEAT_RULE_PATTERN, "Use daily, weekdays, weekly:<0-6> or monthly:<1-31>");
const REPEAT_HELP =
  "Repeat rule: 'daily', 'weekdays' (Mon-Fri), 'weekly:<0-6>' (0=Sunday ... 3=Wednesday ... 6=Saturday), or 'monthly:<1-31>'. " +
  "Completing a repeating task automatically adds the next one.";

async function categories(): Promise<string[]> {
  return (await storage.getSettings("todo_category")).map((s) => s.value);
}

async function findColleague(nameOrSlug: string): Promise<Colleague | string> {
  const all = await storage.getColleagues();
  const q = nameOrSlug.trim().toLowerCase();
  const found = all.find((c) => c.slug === q) ?? all.find((c) => c.name.toLowerCase() === q)
    ?? (all.filter((c) => c.name.toLowerCase().startsWith(q)).length === 1 ? all.find((c) => c.name.toLowerCase().startsWith(q)) : undefined);
  return found ?? `No colleague matches "${nameOrSlug}". Colleagues: ${all.map((c) => c.name).join(", ")}.`;
}

function buildServer(): McpServer {
  const server = new McpServer(
    { name: "joes-list", version: "1.0.0" },
    {
      instructions:
        "Joe's List is Joe's work to-do list and 1:1 meeting agendas (york-list.com). " +
        "Use add_task for action items Joe asks to capture; check list_tasks first if a similar task may already exist. " +
        `Dates are calendar days in ${TIMEZONE}. Priorities are time horizons (ASAP, Today, This Week, Next Week, Eventually, Parking Lot); ` +
        "if a due date is given, the priority is set to match it. Use add_one_on_one_topic for things to raise with a colleague.",
    },
  );

  server.registerTool("add_task", {
    title: "Add a task",
    description:
      "Add a task to Joe's to-do list. Give a short, action-oriented title. If due_date is given and priority is not, " +
      "the priority is derived from the date. Without either, the task goes to This Week. " + REPEAT_HELP,
    inputSchema: {
      title: z.string().trim().min(1).max(200).describe("Short action, e.g. 'Send Q4 budget memo to Charley'"),
      description: z.string().max(2000).optional().describe("Details or context from the conversation"),
      priority: z.string().optional().describe("ASAP, Today, This Week, Next Week, Eventually or Parking Lot"),
      due_date: zDate.optional().describe("YYYY-MM-DD"),
      strategic_impact: zImpact.optional(),
      estimated_hours: zHours.optional(),
      repeat: zRepeat.optional().describe(REPEAT_HELP),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (args) => {
    const valid = await categories();
    if (args.priority && !valid.includes(args.priority)) return fail(`Unknown priority "${args.priority}". Use one of: ${valid.join(", ")}.`);

    let deadline = args.due_date ? localMidnight(args.due_date) : undefined;
    if (!deadline && args.repeat) {
      const first = firstOccurrence(args.repeat, wallClock(new Date()));
      if (first) deadline = localMidnight(first.toISOString().slice(0, 10));
    }

    let category = args.priority ?? (deadline ? suggestedCategory(deadline) : "This Week");
    let note = "";
    if (deadline && args.priority && !["ASAP", "Parking Lot"].includes(args.priority)) {
      const fits = suggestedCategory(deadline);
      if (fits !== args.priority) {
        category = fits;
        note = ` Priority set to ${fits} to match the due date.`;
      }
    }

    const parsed = insertTodoSchema.safeParse({
      title: args.title,
      description: args.description?.trim() || "Added from a Claude conversation.",
      type: "professional",
      category,
      deadline,
      strategicImpact: args.strategic_impact ?? null,
      estimatedHours: args.estimated_hours ?? null,
      repeatRule: args.repeat ?? null,
    });
    if (!parsed.success) return fail(parsed.error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; "));

    const todo = await storage.createTodo(parsed.data);
    return text(`Added ${describeTodo(todo)}.${note}`, todoJson(todo));
  });

  server.registerTool("list_tasks", {
    title: "List tasks",
    description: "List tasks on Joe's to-do list. Defaults to pending tasks. Use before adding to avoid duplicates, or to find a task's id.",
    inputSchema: {
      status: z.enum(["pending", "completed"]).optional().describe("Default: pending"),
      priority: z.string().optional(),
      search: z.string().optional().describe("Case-insensitive match on title or description"),
      completed_since: zDate.optional().describe("With status=completed: only tasks completed on or after this day"),
      limit: z.number().int().min(1).max(200).optional().describe("Default 50"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async (args) => {
    const status = args.status ?? "pending";
    let todos = await storage.getTodos({
      status,
      category: args.priority,
      completedFrom: status === "completed" && args.completed_since ? localMidnight(args.completed_since) : undefined,
    });
    if (args.search) {
      const q = args.search.toLowerCase();
      todos = todos.filter((t) => t.title.toLowerCase().includes(q) || (t.description ?? "").toLowerCase().includes(q));
    }
    const total = todos.length;
    todos = todos.slice(0, args.limit ?? 50);
    if (total === 0) return text(`No ${status} tasks match.`);
    return text(
      `${total} ${status} task${total === 1 ? "" : "s"}${total > todos.length ? ` (showing ${todos.length})` : ""}:\n` +
        todos.map((t) => `- ${describeTodo(t)}`).join("\n"),
      todos.map(todoJson),
    );
  });

  server.registerTool("update_task", {
    title: "Update a task",
    description:
      "Change fields on an existing task (find its id with list_tasks). Only the fields you pass change; " +
      "pass null to clear due_date, strategic_impact, estimated_hours or repeat. Changing due_date without priority re-derives the priority. " +
      REPEAT_HELP,
    inputSchema: {
      id: z.number().int().positive(),
      title: z.string().trim().min(1).max(200).optional(),
      description: z.string().trim().min(1).max(2000).optional(),
      priority: z.string().optional(),
      due_date: zDate.nullable().optional(),
      strategic_impact: zImpact.nullable().optional(),
      estimated_hours: zHours.nullable().optional(),
      repeat: zRepeat.nullable().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (args) => {
    const existing = await storage.getTodo(args.id);
    if (!existing) return fail(`No task #${args.id}.`);
    const valid = await categories();
    if (args.priority && !valid.includes(args.priority)) return fail(`Unknown priority "${args.priority}". Use one of: ${valid.join(", ")}.`);

    const updates: Record<string, unknown> = {};
    if (args.title !== undefined) updates.title = args.title;
    if (args.description !== undefined) updates.description = args.description;
    if (args.strategic_impact !== undefined) updates.strategicImpact = args.strategic_impact;
    if (args.estimated_hours !== undefined) updates.estimatedHours = args.estimated_hours;
    if (args.repeat !== undefined) updates.repeatRule = args.repeat;
    if (args.priority !== undefined) updates.category = args.priority;
    if (args.due_date !== undefined) {
      updates.deadline = args.due_date ? localMidnight(args.due_date) : null;
      if (args.due_date && args.priority === undefined) updates.category = suggestedCategory(updates.deadline as Date);
    }
    if (Object.keys(updates).length === 0) return fail("Nothing to change.");

    // The task schema has no "clear the date" value, so validate the rest and add the date back.
    const { deadline, ...rest } = updates;
    const parsed = insertTodoSchema.partial().safeParse(rest);
    if (!parsed.success) return fail(parsed.error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; "));
    const data = { ...parsed.data, ...(deadline !== undefined ? { deadline } : {}) } as Parameters<typeof storage.updateTodo>[1];
    const todo = await storage.updateTodo(args.id, data);
    return text(`Updated ${describeTodo(todo!)}.`, todoJson(todo!));
  });

  server.registerTool("complete_task", {
    title: "Mark a task done",
    description: "Mark a task done (find its id with list_tasks). For a repeating task, the next one is added automatically.",
    inputSchema: { id: z.number().int().positive() },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ id }) => {
    const existing = await storage.getTodo(id);
    if (!existing) return fail(`No task #${id}.`);
    if (existing.isCompleted) return text(`#${id} ${existing.title} was already done.`);
    const done = await storage.updateTodo(id, { isCompleted: true });
    let next = "";
    if (done?.repeatRule && done.seriesId != null) {
      const pending = (await storage.getTodos({ status: "pending" })).find((t) => t.seriesId === done.seriesId);
      if (pending) next = ` Next one added: ${describeTodo(pending)}.`;
    }
    return text(`Marked done: #${id} ${existing.title}.${next}`);
  });

  server.registerTool("list_colleagues", {
    title: "List 1:1 colleagues",
    description: "List the colleagues Joe has 1:1 agendas with.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    const all = await storage.getColleagues();
    return text(all.map((c) => `- ${c.name} (/one-on-ones/${c.slug})`).join("\n") || "No colleagues yet.");
  });

  server.registerTool("list_one_on_one_topics", {
    title: "List 1:1 topics",
    description: "List open (not yet discussed) agenda topics for Joe's 1:1 with a colleague.",
    inputSchema: {
      colleague: z.string().min(1).describe("Colleague name, e.g. 'Charley'"),
      include_discussed: z.boolean().optional().describe("Also list topics marked Discussed"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ colleague, include_discussed }) => {
    const c = await findColleague(colleague);
    if (typeof c === "string") return fail(c);
    const items = await storage.getDiscussionItems({ colleagueId: c.id, archived: include_discussed ? undefined : false });
    if (items.length === 0) return text(`No open topics for ${c.name}.`);
    return text(
      `${c.name}: ${items.length} topic${items.length === 1 ? "" : "s"}\n` +
        items.map((i) => `- #${i.id} [${i.status}] ${i.description}${i.dueDate ? ` (due ${formatDay(new Date(i.dueDate))})` : ""}`).join("\n"),
    );
  });

  server.registerTool("add_one_on_one_topic", {
    title: "Add a 1:1 topic",
    description: "Add a topic to Joe's agenda for his next 1:1 with a colleague.",
    inputSchema: {
      colleague: z.string().min(1).describe("Colleague name, e.g. 'Charley'"),
      topic: z.string().trim().min(1).max(500),
      due_date: zDate.optional().describe("YYYY-MM-DD, if it must be raised by a certain day"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ colleague, topic, due_date }) => {
    const c = await findColleague(colleague);
    if (typeof c === "string") return fail(c);
    const item = await storage.createDiscussionItem({
      colleagueId: c.id,
      description: topic,
      status: "To Discuss",
      dueDate: due_date ? localMidnight(due_date) : null,
    });
    return text(`Added to ${c.name}'s agenda: #${item.id} ${item.description}${due_date ? ` (due ${formatDay(item.dueDate!)})` : ""}.`);
  });

  return server;
}

function secretMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function registerMcp(app: Express, log: (msg: string) => void = console.log) {
  const secret = process.env.MCP_SECRET;
  if (!secret || secret.length < 32) {
    log("Claude connector (MCP) is off: MCP_SECRET is not set or is shorter than 32 characters");
    return;
  }

  app.all("/mcp/:secret", async (req: Request, res: Response) => {
    if (!secretMatches(String(req.params.secret), secret)) {
      res.status(404).json({ message: "Not found" });
      return;
    }
    if (req.method !== "POST") {
      res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
      return;
    }
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("MCP request failed:", err);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  });
  log("Claude connector (MCP) is on at /mcp/<secret>");
}
