import { useState } from "react";
import { Trash2 } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/**
 * Removes a canceled job for good, after a confirm. Its checklist goes with it; invoices, notes,
 * expenses and subcontractor payments stay and just lose the link (see storage.deleteJob).
 * The server refuses when the job has photos.
 */
export function DeleteJobButton({ jobId, onDeleted, size = "sm" }: { jobId: number; onDeleted?: () => void; size?: "sm" | "default" }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    try {
      await apiRequest("DELETE", `/api/jobs/${jobId}`);
      queryClient.invalidateQueries({ predicate: q => /^\/api\/(jobs|stay-jobs|job-issues)/.test(String(q.queryKey[0])) });
      toast({ title: "Job deleted" });
      setOpen(false);
      onDeleted?.();
    } catch (err) {
      toast({ title: "Couldn't delete the job", description: (err as Error).message, variant: "destructive" });
    } finally { setBusy(false); }
  }

  return (
    <>
      <Button size={size} variant="outline" className="gap-1.5 text-destructive" onClick={() => setOpen(true)} data-testid={`button-delete-job-${jobId}`}>
        <Trash2 className="h-3.5 w-3.5" /> Delete job
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this canceled job?</AlertDialogTitle>
            <AlertDialogDescription>
              It's removed from the schedule and the Jobs list for good, along with its checklist. Any invoice or payment stays and just loses the link to this job. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); remove(); }} disabled={busy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90" data-testid="button-confirm-delete-job">
              {busy ? "Deleting…" : "Delete job"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
