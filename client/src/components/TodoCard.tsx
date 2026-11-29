import { useState } from "react";
import { format } from "date-fns";
import { type Todo } from "@shared/schema";
import { useUpdateTodo, useDeleteTodo, useTodos } from "@/hooks/use-todos";
import { useTaskRelationships, useTaskDiscussionLinks } from "@/hooks/use-relationships";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Trash2, Calendar, Clock, Link2, ArrowRight, ArrowLeft, MessageSquare, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { motion } from "framer-motion";
import { TaskDetailDialog } from "./TaskDetailDialog";
import { impactLabel, formatHours, impactTileClass } from "@/lib/task-sizing";

const categoryColors: Record<string, { bg: string; text: string }> = {
  // Yellow now means strategic impact (tile color), so category badges stay neutral.
  "ASAP": { bg: "bg-walden-rust-wash", text: "text-walden-rust" },
  "Today": { bg: "bg-card ring-1 ring-inset ring-walden-ink", text: "text-walden-ink" },
  "This Week": { bg: "bg-card ring-1 ring-inset ring-walden-line", text: "text-walden-ink" },
  "Next Week": { bg: "bg-card ring-1 ring-inset ring-walden-line", text: "text-walden-ink" },
  "Eventually": { bg: "bg-card ring-1 ring-inset ring-walden-line", text: "text-walden-grey-700" },
  "Parking Lot": { bg: "bg-card ring-1 ring-inset ring-walden-line", text: "text-walden-grey-700" },
};

interface TodoCardProps {
  todo: Todo;
  needsReview?: boolean;
}

export function TodoCard({ todo, needsReview = false }: TodoCardProps) {
  const [detailOpen, setDetailOpen] = useState(false);
  const updateTodo = useUpdateTodo();
  const deleteTodo = useDeleteTodo();
  const { data: allTodos } = useTodos();
  const { data: relationships } = useTaskRelationships(todo.id);
  const { data: discussionLinks } = useTaskDiscussionLinks(todo.id);

  const handleToggle = () => {
    updateTodo.mutate({
      id: todo.id,
      isCompleted: !todo.isCompleted,
    });
  };

  const catColor = categoryColors[todo.category] || categoryColors["Today"];
  // Grey text is too faint on the yellow impact tiles; use tints of the ink there instead.
  const onYellow = !todo.isCompleted && impactLabel(todo.strategicImpact) !== null;

  const getRelatedTaskName = (taskId: number) => {
    return allTodos?.find(t => t.id === taskId)?.title || `Task #${taskId}`;
  };

  const getRelationshipInfo = (rel: { sourceTaskId: number; targetTaskId: number; relationshipType: string }) => {
    const isSource = rel.sourceTaskId === todo.id;
    const relatedTaskId = isSource ? rel.targetTaskId : rel.sourceTaskId;
    const relatedTaskName = getRelatedTaskName(relatedTaskId);
    
    let label = "";
    let Icon = Link2;
    if (rel.relationshipType === 'blocks') {
      label = isSource ? "Blocks" : "Blocked by";
      Icon = isSource ? ArrowRight : ArrowLeft;
    } else if (rel.relationshipType === 'blocked_by') {
      label = isSource ? "Blocked by" : "Blocks";
      Icon = isSource ? ArrowLeft : ArrowRight;
    } else {
      label = "Related";
      Icon = Link2;
    }
    
    return { label, Icon, relatedTaskName };
  };

  const hasRelationships = (relationships && relationships.length > 0) || (discussionLinks && discussionLinks.length > 0);

  const handleCardClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('[role="checkbox"]') || target.tagName === 'BUTTON') {
      return;
    }
    setDetailOpen(true);
  };

  return (
    <>
    <motion.div
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={{ duration: 0.2 }}
      data-testid={`card-todo-${todo.id}`}
      onClick={handleCardClick}
      className={cn(
        "group relative p-5 rounded-2xl border transition-all duration-300 cursor-pointer",
        todo.isCompleted 
          ? "bg-secondary/30 border-transparent opacity-75" 
          : cn(impactTileClass(todo.strategicImpact), "hover:shadow-xl hover:shadow-primary/5")
      )}
    >
      <div className="flex items-start gap-4">
        <div className="pt-1">
          <Checkbox 
            data-testid={`checkbox-todo-${todo.id}`}
            checked={todo.isCompleted} 
            onCheckedChange={handleToggle}
            className="w-5 h-5 rounded-md border-2 border-muted-foreground/30 data-[state=checked]:border-primary data-[state=checked]:bg-primary transition-all"
          />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <h3 className={cn(
              "font-display font-semibold text-lg truncate",
              todo.isCompleted && "line-through text-muted-foreground"
            )}>
              {todo.title}
            </h3>
            {todo.isCompleted && (
              <Badge variant="secondary" className="text-xs bg-walden-grey-100 text-walden-ink hover:bg-walden-grey-100">
                Done
              </Badge>
            )}
            {needsReview && (
              <Badge variant="secondary" className="text-xs bg-card ring-1 ring-inset ring-walden-ink text-walden-ink hover:bg-card flex items-center gap-1">
                <RefreshCw className="w-3 h-3" />
                Needs Review
              </Badge>
            )}
          </div>

          {todo.description && (
            <p className={cn(
              "text-sm line-clamp-2 mb-3",
              onYellow ? "text-walden-ink/80" : "text-muted-foreground",
              todo.isCompleted && "line-through opacity-60"
            )}>
              {todo.description}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 mt-3">
            <Badge variant="outline" className={cn(
              "rounded-lg px-2 py-1 text-xs font-medium border-0",
              catColor.bg, catColor.text
            )}>
              {todo.category}
            </Badge>


            {impactLabel(todo.strategicImpact) && (
              <Badge variant="outline" className="rounded-lg px-2 py-1 text-xs font-medium border-walden-ink text-walden-ink" data-testid={`badge-impact-${todo.id}`}>
                {impactLabel(todo.strategicImpact)} impact
              </Badge>
            )}

            {todo.estimatedHours != null && (
              <span className="text-xs font-medium text-walden-ink px-1" data-testid={`text-hours-${todo.id}`}>
                Est. {formatHours(todo.estimatedHours)}
              </span>
            )}

            {todo.deadline && (
              <div className={cn(
                "flex items-center text-xs px-2 py-1 rounded-lg",
                new Date(todo.deadline) < new Date() && !todo.isCompleted
                  ? "bg-walden-rust-wash text-walden-rust font-medium" 
                  : onYellow ? "text-walden-ink/80 bg-card/70" : "text-muted-foreground bg-secondary/50"
              )}>
                <Calendar className="w-3 h-3 mr-1.5" />
                {format(new Date(todo.deadline), "MMM d, yyyy")}
              </div>
            )}
            
            <div className={cn("text-xs flex items-center ml-auto", onYellow ? "text-walden-ink/70" : "text-muted-foreground/60")}>
              <Clock className="w-3 h-3 mr-1" />
              Created {format(new Date(todo.createdAt), "MMM d")}
            </div>
          </div>

          {hasRelationships && (
            <div className="mt-3 pt-3 border-t border-border/50 space-y-1.5">
              {relationships?.map((rel) => {
                const { label, Icon, relatedTaskName } = getRelationshipInfo(rel);
                return (
                  <div key={rel.id} className="flex items-center gap-2 text-xs text-muted-foreground" data-testid={`relation-${rel.id}`}>
                    <Icon className="w-3 h-3" />
                    <span className="font-medium">{label}:</span>
                    <span className="truncate">{relatedTaskName}</span>
                  </div>
                );
              })}
              {discussionLinks?.map((link) => (
                <div key={link.id} className="flex items-center gap-2 text-xs text-muted-foreground" data-testid={`discussion-link-${link.id}`}>
                  <MessageSquare className="w-3 h-3" />
                  <span className="font-medium">Discussion:</span>
                  <span className="truncate">#{link.discussionItemId}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <Button
          variant="ghost"
          size="icon"
          data-testid={`button-delete-${todo.id}`}
          className="absolute top-4 right-4 text-muted-foreground/40 hover:text-walden-rust hover:bg-walden-rust-wash rounded-xl opacity-0 group-hover:opacity-100 transition-all"
          onClick={() => deleteTodo.mutate(todo.id)}
        >
          <Trash2 className="w-4 h-4" />
        </Button>
      </div>
    </motion.div>
    
    <TaskDetailDialog
      todo={todo}
      open={detailOpen}
      onOpenChange={setDetailOpen}
    />
    </>
  );
}
