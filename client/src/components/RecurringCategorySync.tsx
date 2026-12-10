import { useEffect, useRef } from "react";
import { getSuggestedCategory } from "@shared/deadline-validation";
import { useTodos, useUpdateTodo } from "@/hooks/use-todos";

/**
 * Keeps recurring tasks in the right priority as their due date approaches
 * (Next Week -> This Week -> Today), so they move between Home's panels on their
 * own instead of landing in "Tasks To Review". Uses the browser's local date.
 */
export function RecurringCategorySync() {
  const { data: todos } = useTodos({ status: "pending" });
  const updateTodo = useUpdateTodo();
  const inFlight = useRef(new Set<number>());

  useEffect(() => {
    const now = new Date();
    for (const todo of todos ?? []) {
      if (!todo.repeatRule || !todo.deadline || inFlight.current.has(todo.id)) continue;
      const category = getSuggestedCategory(new Date(todo.deadline), now);
      if (category === todo.category) continue;
      inFlight.current.add(todo.id);
      updateTodo.mutate({ id: todo.id, category }, { onSettled: () => inFlight.current.delete(todo.id) });
    }
  }, [todos]);

  return null;
}
