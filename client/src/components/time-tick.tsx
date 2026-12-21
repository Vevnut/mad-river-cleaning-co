import type { ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";

/** A yes/no with a time: ticked means the time box shows; unticked clears the time. */
export function TimeTick({ label, value, onChange, startAt, hint, testId }: {
  label: string; value: string; onChange: (v: string) => void; startAt: string; hint?: ReactNode; testId: string;
}) {
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Checkbox checked={!!value} onCheckedChange={v => onChange(v ? startAt : "")} data-testid={`checkbox-${testId}`} />
          {label}
        </label>
        {!!value && <Input type="time" className="h-9 w-36" value={value} onChange={e => onChange(e.target.value || startAt)} aria-label={`${label} time`} data-testid={`input-${testId}`} />}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
