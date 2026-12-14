import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { JobTemplate } from "@shared/schema";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { X, Plus } from "lucide-react";
import { groupByRoom, templateChecklist, type TemplateItem } from "@shared/checklist";

/** A new template to start from (name, type, checklist); the office sets the price and saves. */
export type TemplatePreset = { name: string; jobType: JobTemplate["jobType"]; checklist: TemplateItem[] };

export function JobTemplateDialog({
  open,
  onOpenChange,
  template,
  preset,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  template?: JobTemplate | null;
  preset?: TemplatePreset | null;
}) {
  const { toast } = useToast();
  const isEdit = !!template;
  const [name, setName] = useState("");
  const [jobType, setJobType] = useState<"turnover" | "deep_clean" | "inspection" | "one_time" | "recurring" | "custom">("turnover");
  const [defaultDurationMinutes, setDefaultDurationMinutes] = useState(90);
  const [defaultPrice, setDefaultPrice] = useState(100);
  const [description, setDescription] = useState("");
  const [checklist, setChecklist] = useState<TemplateItem[]>([]);
  const [newItem, setNewItem] = useState("");
  const [newRoom, setNewRoom] = useState("");
  const add = () => { if (newItem.trim()) { setChecklist([...checklist, { label: newItem.trim(), section: newRoom.trim() }]); setNewItem(""); } };

  useEffect(() => {
    if (open) {
      setName(template?.name ?? preset?.name ?? "");
      setJobType(template?.jobType ?? preset?.jobType ?? "turnover");
      setDefaultDurationMinutes(template?.defaultDurationMinutes ?? 90);
      setDefaultPrice(template?.defaultPrice ?? (preset ? 0 : 100));
      setDescription(template?.description ?? "");
      setChecklist(template ? templateChecklist(template.defaultChecklist) : preset?.checklist ?? []);
      setNewItem(""); setNewRoom("");
    }
  }, [open, template, preset]);

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        name, jobType, defaultDurationMinutes, defaultPrice,
        description: description || null,
        defaultChecklist: JSON.stringify(checklist.some((i) => i.section) ? checklist : checklist.map((i) => i.label)),
      };
      if (isEdit) return (await apiRequest("PATCH", `/api/job-templates/${template!.id}`, payload)).json();
      return (await apiRequest("POST", "/api/job-templates", payload)).json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/job-templates"] });
      toast({ title: isEdit ? "Template updated" : "Template created" });
      onOpenChange(false);
    },
    onError: (err: Error) => toast({ title: "Failed to save template", description: err.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" data-testid="dialog-job-template-form">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit Job Template" : "New Job Template"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label className="text-xs font-medium text-muted-foreground block mb-1">Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} data-testid="input-template-name" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs font-medium text-muted-foreground block mb-1">Job Type</Label>
              <Select value={jobType} onValueChange={(v) => setJobType(v as typeof jobType)}>
                <SelectTrigger data-testid="select-template-job-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["turnover", "deep_clean", "inspection", "one_time", "recurring", "custom"].map((t) => (
                    <SelectItem key={t} value={t} className="capitalize">{t.replace("_", " ")}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-medium text-muted-foreground block mb-1">Duration (min)</Label>
              <Input type="number" min={15} step={15} value={defaultDurationMinutes} onChange={(e) => setDefaultDurationMinutes(Number(e.target.value))} data-testid="input-template-duration" />
            </div>
          </div>
          <div>
            <Label className="text-xs font-medium text-muted-foreground block mb-1">Default Price ($)</Label>
            {preset && !isEdit && <p className="mb-1 text-xs text-muted-foreground">Set your usual price. New jobs from this template start at it; invoices already made keep their own prices.</p>}
            <Input type="number" min={0} step="1" value={defaultPrice} onChange={(e) => setDefaultPrice(Number(e.target.value))} data-testid="input-template-price" />
          </div>
          <div>
            <Label className="text-xs font-medium text-muted-foreground block mb-1">Description</Label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} data-testid="textarea-template-description" />
          </div>
          <div>
            <Label className="text-xs font-medium text-muted-foreground block mb-1">Default Checklist</Label>
            <div className="mb-2 space-y-2">
              {groupByRoom(checklist.map((item, i) => ({ ...item, i }))).map((g) => (
                <div key={g.section || "_none"}>
                  {g.section && <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.section}</p>}
                  <ul className="space-y-1">
                    {g.items.map(({ label, i }) => (
                      <li key={i} className="flex items-center gap-2 text-sm" data-testid={`row-template-checklist-${i}`}>
                        <span className="flex-1">{label}</span>
                        <button type="button" onClick={() => setChecklist(checklist.filter((_, idx) => idx !== i))} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${label}`} data-testid={`button-remove-template-checklist-${i}`}>
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <Input value={newRoom} onChange={(e) => setNewRoom(e.target.value)} placeholder="Room (optional)" aria-label="Room for the new item" className="h-8 w-36 shrink-0 text-sm" data-testid="input-new-template-room" />
              <Input
                value={newItem}
                onChange={(e) => setNewItem(e.target.value)}
                placeholder="Add checklist item..."
                className="h-8 text-sm"
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); add(); }
                }}
                data-testid="input-new-template-checklist-item"
              />
              <Button
                size="icon"
                variant="outline"
                className="h-8 w-8 shrink-0"
                disabled={!newItem.trim()}
                onClick={add}
                data-testid="button-add-template-checklist-item"
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="button-cancel-template">Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!name.trim() || save.isPending} data-testid="button-save-template">
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
