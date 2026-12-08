import { Check } from "lucide-react";
import { CLEANER_COLORS, isHexColor, textOn } from "@/lib/colors";

/**
 * Pick a cleaner's color: a row of swatches plus "Custom" for any other color.
 * With allowNone, a "None" choice gives null (the Stays tag then uses the default blue).
 */
export function ColorPicker({ value, onChange, allowNone = false, testIdPrefix = "color" }: {
  value: string | null; onChange: (v: string | null) => void; allowNone?: boolean; testIdPrefix?: string;
}) {
  const custom = isHexColor(value) && !CLEANER_COLORS.includes(value.toLowerCase());
  const ring = (on: boolean) => (on ? "ring-2 ring-foreground ring-offset-2 ring-offset-background" : "");
  return (
    <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Color">
      {allowNone && (
        <button type="button" role="radio" aria-checked={!value} onClick={() => onChange(null)}
          className={`h-7 rounded-full border px-2 text-xs text-muted-foreground ${ring(!value)}`} data-testid={`${testIdPrefix}-none`}>None</button>
      )}
      {CLEANER_COLORS.map(c => {
        const on = value?.toLowerCase() === c;
        return (
          <button key={c} type="button" role="radio" aria-checked={on} aria-label={`Color ${c}`} onClick={() => onChange(c)}
            className={`flex h-7 w-7 items-center justify-center rounded-full ${ring(on)}`} style={{ backgroundColor: c }} data-testid={`${testIdPrefix}-${c}`}>
            {on && <Check className="h-3.5 w-3.5" style={{ color: textOn(c) }} />}
          </button>
        );
      })}
      <label className={`relative flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2 text-xs ${ring(custom)}`} title="Pick any color">
        <span className="h-4 w-4 rounded-full border" style={{ background: custom ? value! : "conic-gradient(#dc2626,#d97706,#65a30d,#0e7490,#4f46e5,#c026d3,#dc2626)" }} />
        Custom
        <input type="color" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" value={isHexColor(value) ? value : "#0e7490"}
          onChange={e => onChange(e.target.value)} aria-label="Custom color" data-testid={`${testIdPrefix}-custom`} />
      </label>
    </div>
  );
}
