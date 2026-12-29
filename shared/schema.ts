import { pgTable, text, serial, integer, timestamp, boolean, doublePrecision, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { REPEAT_RULE_PATTERN } from "./recurrence";

// =============================================================================
// TODOS
// =============================================================================

export const STRATEGIC_IMPACTS = ["high", "medium", "low"] as const;
export type StrategicImpact = typeof STRATEGIC_IMPACTS[number];

export const todos = pgTable("todos", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description"),
  category: text("category").notNull().default("Today"),
  type: text("type").notNull().default("professional"), // personal tasks were removed; only "professional" remains
  deadline: timestamp("deadline"),
  isCompleted: boolean("is_completed").default(false).notNull(),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  strategicImpact: text("strategic_impact"), // 'high' | 'medium' | 'low' | null
  estimatedHours: doublePrecision("estimated_hours"),
  // Recurring tasks: the rule (see shared/recurrence.ts) and the id shared by every
  // occurrence in the series (the first task's id). Completing one schedules the next.
  repeatRule: text("repeat_rule"),
  seriesId: integer("series_id"),
});

export const insertTodoSchema = createInsertSchema(todos, {
  description: z.string().min(1, "Description is required"),
  deadline: z.union([z.string(), z.date()]).optional().transform(val => 
    val ? (typeof val === 'string' ? new Date(val) : val) : undefined
  ),
  type: z.literal("professional").optional(),
  strategicImpact: z.enum(STRATEGIC_IMPACTS).nullable().optional(),
  estimatedHours: z.number()
    .positive("Estimated hours must be greater than 0")
    .max(999, "Estimated hours must be 999 or less")
    .nullable()
    .optional(),
  repeatRule: z.string().regex(REPEAT_RULE_PATTERN, "Invalid repeat rule").nullable().optional(),
}).omit({
  id: true,
  createdAt: true,
  completedAt: true,
  seriesId: true,
});

export type Todo = typeof todos.$inferSelect;
export type InsertTodo = z.infer<typeof insertTodoSchema>;

export type CreateTodoRequest = InsertTodo;
export type UpdateTodoRequest = Partial<InsertTodo>;

export type TodoStats = {
  totalCompleted: number;
  totalPending: number;
  personalCompleted: number;
  professionalCompleted: number;
  recentCompletions: Todo[];
  thisWeek: {
    total: number;
    personal: number;
    professional: number;
    avgCompletionTimeHours: number | null;
    personalAvgHours: number | null;
    professionalAvgHours: number | null;
  };
  thisMonth: {
    total: number;
    personal: number;
    professional: number;
    avgCompletionTimeHours: number | null;
    personalAvgHours: number | null;
    professionalAvgHours: number | null;
  };
  allTime: {
    total: number;
    personal: number;
    professional: number;
    avgCompletionTimeHours: number | null;
    personalAvgHours: number | null;
    professionalAvgHours: number | null;
  };
};

// =============================================================================
// COLLEAGUES (for 1:1 discussions)
// =============================================================================

export const colleagues = pgTable("colleagues", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  // URL segment for /one-on-ones/:slug. Set once on create so links survive renames.
  slug: text("slug").unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertColleagueSchema = createInsertSchema(colleagues).omit({
  id: true,
  createdAt: true,
  slug: true
});

export type Colleague = typeof colleagues.$inferSelect;
export type InsertColleague = z.infer<typeof insertColleagueSchema>;

// =============================================================================
// DISCUSSION ITEMS (for 1:1 meetings)
// =============================================================================

export const discussionItems = pgTable("discussion_items", {
  id: serial("id").primaryKey(),
  colleagueId: integer("colleague_id").notNull().references(() => colleagues.id),
  description: text("description").notNull(),
  notes: text("notes"),
  status: text("status").notNull().default("To Discuss"), // 'To Discuss' | 'Ongoing' | 'Discussed'
  dueDate: timestamp("due_date"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  discussedAt: timestamp("discussed_at"),
});

export const insertDiscussionItemSchema = createInsertSchema(discussionItems, {
  description: z.string().trim().min(1, "Topic can't be empty"),
  dueDate: z.union([z.string(), z.date()]).optional().nullable().transform(val => 
    val ? (typeof val === 'string' ? new Date(val) : val) : null
  ),
}).omit({
  id: true,
  createdAt: true,
  discussedAt: true
});

export type DiscussionItem = typeof discussionItems.$inferSelect;
export type InsertDiscussionItem = z.infer<typeof insertDiscussionItemSchema>;

// =============================================================================
// SETTINGS (for dynamic dropdown values)
// =============================================================================

export const settings = pgTable("settings", {
  id: serial("id").primaryKey(),
  group: text("group").notNull(), // 'todo_category' | 'todo_type' | 'discussion_status'
  value: text("value").notNull(),
  label: text("label").notNull(),
  color: text("color"), // Optional color for display
  sortOrder: serial("sort_order"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertSettingSchema = createInsertSchema(settings).omit({
  id: true,
  createdAt: true,
  sortOrder: true
});

export type Setting = typeof settings.$inferSelect;
export type InsertSetting = z.infer<typeof insertSettingSchema>;

// =============================================================================
// TASK RELATIONSHIPS
// =============================================================================

export const taskRelationships = pgTable("task_relationships", {
  id: serial("id").primaryKey(),
  sourceTaskId: integer("source_task_id").notNull().references(() => todos.id, { onDelete: 'cascade' }),
  targetTaskId: integer("target_task_id").notNull().references(() => todos.id, { onDelete: 'cascade' }),
  relationshipType: text("relationship_type").notNull(), // 'blocks' | 'blocked_by' | 'associated'
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertTaskRelationshipSchema = createInsertSchema(taskRelationships).omit({
  id: true,
  createdAt: true
});

export type TaskRelationship = typeof taskRelationships.$inferSelect;
export type InsertTaskRelationship = z.infer<typeof insertTaskRelationshipSchema>;

// =============================================================================
// TASK-DISCUSSION LINKS
// =============================================================================

export const taskDiscussionLinks = pgTable("task_discussion_links", {
  id: serial("id").primaryKey(),
  taskId: integer("task_id").notNull().references(() => todos.id, { onDelete: 'cascade' }),
  discussionItemId: integer("discussion_item_id").notNull().references(() => discussionItems.id, { onDelete: 'cascade' }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertTaskDiscussionLinkSchema = createInsertSchema(taskDiscussionLinks).omit({
  id: true,
  createdAt: true
});

export type TaskDiscussionLink = typeof taskDiscussionLinks.$inferSelect;
export type InsertTaskDiscussionLink = z.infer<typeof insertTaskDiscussionLinkSchema>;

// =============================================================================
// INBOUND EMAILS (email intake log: one row per email received)
// =============================================================================

export type InboundItemResult = {
  kind: "task" | "topic";
  title: string;
  outcome: "created" | "skipped";
  id?: number;
  reason?: string;
  warnings?: string[];
};

export const inboundEmails = pgTable("inbound_emails", {
  id: serial("id").primaryKey(),
  messageId: text("message_id").notNull().unique(),
  receivedAt: timestamp("received_at").defaultNow().notNull(),
  fromAddress: text("from_address"),
  subject: text("subject"),
  status: text("status").notNull(), // 'processing' | 'processed' | 'rejected' | 'failed'
  reason: text("reason"),
  createdCount: integer("created_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  results: jsonb("results").$type<{ items: InboundItemResult[]; warnings: string[] }>(),
});

export type InboundEmail = typeof inboundEmails.$inferSelect;
export type NewInboundEmail = typeof inboundEmails.$inferInsert;
