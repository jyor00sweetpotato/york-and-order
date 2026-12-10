import { useRef } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { format, getDate, getDay } from "date-fns";
import { firstOccurrence, nextOccurrence, parseRepeatRule, WEEKDAY_NAMES } from "@shared/recurrence";
import { getSuggestedCategory } from "@shared/deadline-validation";
import { FormItem, FormLabel } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Kind = "none" | "daily" | "weekdays" | "weekly" | "monthly";

const TRIGGER = "rounded-xl bg-secondary border-transparent";

/**
 * Repeat setting for the create and edit task forms. Writes `repeatRule`, and when a
 * repeat is chosen on a task with no deadline, fills in the first due date and the
 * matching priority so the form's deadline check passes. A date it filled in is
 * recalculated if the repeat changes (e.g. Weekly -> on Wednesday); a date the user
 * picked is left alone.
 */
export function TaskRepeatField() {
  const { control, setValue, getValues } = useFormContext();
  const rule = useWatch({ control, name: "repeatRule" }) as string | null | undefined;
  const deadline = useWatch({ control, name: "deadline" }) as Date | undefined;
  const parsed = parseRepeatRule(rule);
  const kind: Kind = parsed?.kind ?? "none";
  const anchor = deadline ?? new Date();
  const autoFilled = useRef<number | null>(null);

  const apply = (next: string | null) => {
    setValue("repeatRule", next, { shouldDirty: true });
    const current = getValues("deadline") as Date | undefined;
    const ours = current != null && current.getTime() === autoFilled.current;
    if (next && (!current || ours)) {
      const now = new Date();
      const first = firstOccurrence(next, now);
      if (first) {
        setValue("deadline", first, { shouldDirty: true });
        setValue("category", getSuggestedCategory(first, now), { shouldDirty: true });
        autoFilled.current = first.getTime();
      }
    }
  };

  const onKind = (k: Kind) =>
    apply(
      k === "none" ? null
      : k === "weekly" ? `weekly:${getDay(anchor)}`
      : k === "monthly" ? `monthly:${getDate(anchor)}`
      : k,
    );
  // Note: switching to "Does not repeat" keeps any date already filled in.

  const after = rule && deadline ? nextOccurrence(rule, deadline, new Date()) : null;

  return (
    <FormItem>
      <FormLabel className="font-semibold">Repeat</FormLabel>
      <div className="flex flex-wrap gap-2">
        <Select value={kind} onValueChange={(v) => onKind(v as Kind)}>
          <SelectTrigger data-testid="select-repeat" className={`${TRIGGER} w-[190px]`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Does not repeat</SelectItem>
            <SelectItem value="daily">Every day</SelectItem>
            <SelectItem value="weekdays">Every weekday (Mon–Fri)</SelectItem>
            <SelectItem value="weekly">Weekly</SelectItem>
            <SelectItem value="monthly">Monthly</SelectItem>
          </SelectContent>
        </Select>

        {parsed?.kind === "weekly" && (
          <Select value={String(parsed.weekday)} onValueChange={(v) => apply(`weekly:${v}`)}>
            <SelectTrigger data-testid="select-repeat-weekday" className={`${TRIGGER} w-[160px]`} aria-label="Day of the week">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WEEKDAY_NAMES.map((name, i) => (
                <SelectItem key={name} value={String(i)}>on {name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {parsed?.kind === "monthly" && (
          <Select value={String(parsed.day)} onValueChange={(v) => apply(`monthly:${v}`)}>
            <SelectTrigger data-testid="select-repeat-monthday" className={`${TRIGGER} w-[160px]`} aria-label="Day of the month">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                <SelectItem key={d} value={String(d)}>on day {d}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {rule && (
        <p className="text-xs text-muted-foreground" data-testid="text-repeat-hint">
          When you complete it, the next one is added automatically
          {after ? `, due ${format(after, "EEE, MMM d")}` : ""}.
        </p>
      )}
    </FormItem>
  );
}
