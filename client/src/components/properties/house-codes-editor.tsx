import { KeyRound, Plus, X } from "lucide-react";
import { MAX_HOUSE_CODES, type HouseCode } from "@shared/house-codes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Other codes at a house beyond the entry instructions: garage, lockbox, owner's closet, alarm…
 * Each is a name and a code; cleaners see them under "Getting in" on their jobs here.
 */
export function HouseCodesEditor({ codes, onChange }: { codes: HouseCode[]; onChange: (codes: HouseCode[]) => void }) {
  const set = (i: number, patch: Partial<HouseCode>) => onChange(codes.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className="space-y-2" data-testid="house-codes-editor">
      <p className="flex items-center gap-2 text-sm font-medium"><KeyRound className="h-4 w-4 text-primary" />Other codes</p>
      <p className="text-xs text-muted-foreground">Garage, lockbox, owner's closet, alarm, gate… anything with a code the cleaner may need.</p>
      {codes.map((c, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input className="w-2/5" value={c.label} onChange={e => set(i, { label: e.target.value })} maxLength={60} placeholder="What it's for (Garage)"
            aria-label={`Code ${i + 1} name`} data-testid={`input-house-code-label-${i}`} />
          <Input className="flex-1 font-mono" value={c.code} onChange={e => set(i, { code: e.target.value })} maxLength={120} placeholder="Code"
            aria-label={`Code ${i + 1}`} data-testid={`input-house-code-${i}`} />
          <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label={`Remove code ${c.label || i + 1}`}
            onClick={() => onChange(codes.filter((_, j) => j !== i))} data-testid={`button-remove-house-code-${i}`}><X className="h-4 w-4" /></Button>
        </div>
      ))}
      {codes.length < MAX_HOUSE_CODES && (
        <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => onChange([...codes, { label: "", code: "" }])} data-testid="button-add-house-code">
          <Plus className="h-4 w-4" />Add a code
        </Button>
      )}
    </div>
  );
}

/** A row with a name but no code (or the reverse) is a mistake worth stopping the save for. */
export const incompleteCode = (codes: HouseCode[]) => codes.find(c => !!c.label.trim() !== !!c.code.trim());
