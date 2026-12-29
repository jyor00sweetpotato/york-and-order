import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ChevronRight, Loader2, Mail } from "lucide-react";
import { api } from "@shared/routes";
import type { InboundEmail } from "@shared/schema";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const STATUS: Record<string, { label: string; className: string }> = {
  processed: { label: "Processed", className: "bg-walden-grey-100 text-walden-ink" },
  rejected: { label: "Rejected", className: "bg-walden-rust-wash text-walden-rust" },
  failed: { label: "Failed", className: "bg-walden-rust-wash text-walden-rust" },
  processing: { label: "Processing", className: "bg-walden-sun-wash text-walden-ink" },
};

/** The last 50 emails received by email intake, with what each created or skipped. */
export function EmailImportsList() {
  const { data, isLoading, error } = useQuery<InboundEmail[]>({
    queryKey: [api.inboundEmails.list.path],
    queryFn: async () => {
      const res = await fetch(api.inboundEmails.list.path, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load email imports");
      return res.json();
    },
  });

  return (
    <Card className="rounded-2xl" data-testid="card-email-imports">
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-xl bg-walden-grey-100 text-walden-ink">
            <Mail className="w-5 h-5" />
          </div>
          <div>
            <CardTitle className="text-lg">Email imports</CardTitle>
            <CardDescription>The last 50 emails sent to your task intake address, and what each one created.</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
        ) : error ? (
          <p className="text-sm text-walden-rust">{(error as Error).message}</p>
        ) : !data?.length ? (
          <p className="text-sm text-muted-foreground">No emails received yet.</p>
        ) : (
          <ul className="divide-y divide-walden-grey-100">
            {data.map((e) => <EmailImportRow key={e.id} email={e} />)}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function EmailImportRow({ email }: { email: InboundEmail }) {
  const [open, setOpen] = useState(false);
  const status = STATUS[email.status] ?? STATUS.processing;
  const items = email.results?.items ?? [];
  const warnings = email.results?.warnings ?? [];
  const summary = email.status === "processed"
    ? `${email.createdCount} created${email.skippedCount ? `, ${email.skippedCount} skipped` : ""}`
    : email.reason ?? "";

  return (
    <li data-testid={`row-email-import-${email.id}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center gap-3 py-3 text-left hover:bg-walden-sun-wash px-1"
      >
        <ChevronRight className={cn("w-4 h-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <span className="w-32 shrink-0 text-xs text-muted-foreground tabular-nums">{format(new Date(email.receivedAt), "MMM d, h:mm a")}</span>
        <span className="min-w-0 flex-1 truncate text-sm">{email.subject || "(no subject)"}</span>
        <span className="hidden sm:block text-xs text-muted-foreground truncate max-w-[40%]">{summary}</span>
        <span className={cn("shrink-0 text-xs font-medium px-2 py-0.5 rounded", status.className)}>{status.label}</span>
      </button>
      {open && (
        <div className="pl-8 pb-4 space-y-2 text-sm">
          <p className="text-xs text-muted-foreground">From {email.fromAddress || "(unknown)"}{email.reason ? ` · ${email.reason}` : ""}</p>
          {items.length > 0 && (
            <ul className="space-y-1.5">
              {items.map((r, i) => (
                <li key={i}>
                  <span className={r.outcome === "created" ? "text-foreground" : "text-walden-rust"}>
                    {r.outcome === "created" ? "Created" : "Skipped"} {r.kind === "topic" ? "1:1 topic" : "task"}
                    {r.id ? ` #${r.id}` : ""}:
                  </span>{" "}
                  {r.title}
                  {r.reason && <span className="text-muted-foreground"> · {r.reason}</span>}
                  {r.warnings?.map((w, j) => <div key={j} className="text-xs text-muted-foreground pl-4">{w}</div>)}
                </li>
              ))}
            </ul>
          )}
          {warnings.map((w, i) => <p key={i} className="text-xs text-muted-foreground">{w}</p>)}
        </div>
      )}
    </li>
  );
}
