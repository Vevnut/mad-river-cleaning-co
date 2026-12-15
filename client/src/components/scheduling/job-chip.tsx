import { cn } from "@/lib/utils";
import { useJobCrew } from "@/lib/job-crew";
import { formatTime } from "@/lib/cleaner";
import { textOn } from "@/lib/colors";
import { useEarlyCheckIn } from "@/lib/early-check-in";
import type { Job, Staff } from "@shared/schema";

const CHIP_STYLES: Record<Job["status"], string> = {
  scheduled: "bg-status-scheduled-bg border-status-scheduled/30",
  in_progress: "bg-status-in-progress-bg border-status-in-progress/30",
  completed: "bg-status-completed-bg border-status-completed/30",
  invoiced: "bg-status-invoiced-bg border-status-invoiced/30",
  canceled: "bg-status-canceled-bg border-status-canceled/30 opacity-60",
};
const STATUS_WORD: Partial<Record<Job["status"], string>> = { in_progress: "In progress", completed: "Done", invoiced: "Invoiced", canceled: "Canceled" };
const NO_COLOR = "hsl(var(--muted-foreground))";
const UNASSIGNED = "hsl(var(--status-partial))";

/**
 * One job on the schedule, built for scanning: the property name first, then time and cleaner.
 * The left stripe (and the month view's initials dot) is the cleaner's color; orange = nobody assigned.
 */
export function JobChip({
  job,
  propertyName,
  onClick,
  compact,
}: {
  job: Job;
  staff?: Staff;
  propertyName?: string;
  onClick?: () => void;
  compact?: boolean;
}) {
  const { crewName, colorOf, initialsOf } = useJobCrew();
  const crew = crewName(job);
  const assigned = crew !== "Unassigned";
  const color = colorOf(job);
  const place = propertyName ?? `Property #${job.propertyId}`;
  const status = STATUS_WORD[job.status];
  const early = useEarlyCheckIn()(job);
  const title = `${place}\n${formatTime(job.scheduledTime)} · ${job.jobType.replace("_", " ")}\n${crew}${status ? ` · ${status}` : ""}`
    + (early ? `\nGuests arrive early: ${formatTime(early.time)}${early.overlaps ? " (clean runs past this)" : ""}` : "");

  if (compact) {
    return (
      <button
        onClick={onClick}
        className={cn("flex w-full items-center gap-1 rounded border px-1 py-0.5 text-left text-[11px] leading-tight hover-elevate", CHIP_STYLES[job.status])}
        data-testid={`chip-job-${job.id}`}
        title={title}
      >
        <span
          className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-0.5 text-[8px] font-bold"
          style={{ backgroundColor: assigned ? color ?? NO_COLOR : UNASSIGNED, color: assigned && color ? textOn(color) : "#fff" }}
          aria-label={crew}
        >
          {assigned ? initialsOf(job) : "?"}
        </span>
        <span className={cn("truncate font-semibold text-foreground", job.status === "canceled" && "line-through")}>{place}</span>
        {early && <span className={cn("ml-auto shrink-0 font-bold", early.overlaps ? "text-status-overdue" : "text-status-partial")} aria-label={`Guests arrive early at ${formatTime(early.time)}`}>{early.overlaps ? "!" : "E"}</span>}
      </button>
    );
  }

  return (
    <button
      onClick={onClick}
      className={cn("w-full rounded-md border border-l-4 py-1 pl-1.5 pr-1 text-left text-[11px] leading-tight transition-colors hover-elevate", CHIP_STYLES[job.status])}
      style={{ borderLeftColor: assigned ? color ?? NO_COLOR : UNASSIGNED }}
      data-testid={`chip-job-${job.id}`}
      title={title}
    >
      <p className={cn("line-clamp-2 break-words text-xs font-semibold text-foreground", job.status === "canceled" && "line-through")}>{place}</p>
      <p className="mt-0.5 truncate text-muted-foreground tabular-nums">
        {formatTime(job.scheduledTime)}{status ? ` · ${status}` : ""}
      </p>
      <p className={cn("truncate font-medium", assigned ? "text-foreground/90" : "text-status-partial")}>{assigned ? crew : "Unassigned"}</p>
      {early && <p className={cn("truncate font-semibold", early.overlaps ? "text-status-overdue" : "text-status-partial")} data-testid={`text-early-checkin-${job.id}`}>
        {early.overlaps ? "⚠ " : ""}Early in {formatTime(early.time)}
      </p>}
    </button>
  );
}
