import { useEffect, useState } from "react";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/billing-fields";
import { formatDate } from "@/lib/format";

/**
 * Emails a quote from the owner's own mailbox: opens a filled-in Gmail (or mail app) message with
 * the customer link. The app has no mail service of its own, and this way replies come back to
 * the business's inbox. Nothing is sent until they press Send there.
 */
export function EmailQuoteDialog({ quote, link, business, open, onOpenChange }: {
  quote: any; link: string; business?: any; open: boolean; onOpenChange: (v: boolean) => void;
}) {
  const name = business?.businessName || "Mad River Cleaning Co.";
  const greeting = (quote.attention || quote.prospectName || quote.customerName || "").split(" ")[0];
  const draft = () => ({
    to: quote.customerEmail || "",
    subject: `Quote ${quote.quoteNumber} from ${name}`,
    body: [
      `Hi${greeting ? ` ${greeting}` : ""},`,
      "",
      `Here is your cleaning quote${quote.propertyAddress ? ` for ${quote.propertyAddress.split("\n")[0]}` : ""}. You can view it, download a PDF, and accept or decline it here:`,
      "",
      link,
      "",
      `These rates are good through ${formatDate(quote.validUntil)}. Just reply to this email with any questions.`,
      "",
      "Thank you,",
      name,
      business?.businessPhone || "",
    ].join("\n").trim(),
  });
  const [m, setM] = useState(draft);
  useEffect(() => { if (open) setM(draft()); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = (s: string) => encodeURIComponent(s);
  // authuser picks the business's Gmail account when several are signed in.
  const gmail = `https://mail.google.com/mail/?view=cm&fs=1${business?.businessEmail ? `&authuser=${q(business.businessEmail)}` : ""}&to=${q(m.to)}&su=${q(m.subject)}&body=${q(m.body)}`;
  const mailto = `mailto:${q(m.to)}?subject=${q(m.subject)}&body=${q(m.body)}`;
  const ready = m.to.trim() && m.body.includes(link);

  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-lg">
    <DialogHeader>
      <DialogTitle>Email quote</DialogTitle>
      <DialogDescription>Opens the email in your own mailbox, ready to send. It goes from your address, so replies come back to you.</DialogDescription>
    </DialogHeader>
    <div className="space-y-3">
      <Field label="To"><Input type="email" aria-label="Recipient email" placeholder="customer@example.com" value={m.to} onChange={e => setM({ ...m, to: e.target.value })} data-testid="input-quote-email-to" /></Field>
      {!quote.customerEmail && <p className="text-xs text-muted-foreground">No email on file for this customer. Type it here; it isn't saved to their record.</p>}
      <Field label="Subject"><Input aria-label="Email subject" value={m.subject} onChange={e => setM({ ...m, subject: e.target.value })} /></Field>
      <Field label="Message"><Textarea aria-label="Email message" rows={10} value={m.body} onChange={e => setM({ ...m, body: e.target.value })} /></Field>
      {!m.body.includes(link) && <p className="text-xs text-destructive">The quote link is missing from the message. Put it back so they can open the quote.</p>}
      <div className="flex flex-wrap gap-2">
        <Button asChild={!!ready} disabled={!ready} data-testid="button-open-gmail">
          {ready ? <a href={gmail} target="_blank" rel="noreferrer" onClick={() => onOpenChange(false)}><Mail className="h-4 w-4 mr-2" />Open in Gmail</a> : <span><Mail className="h-4 w-4 mr-2" />Open in Gmail</span>}
        </Button>
        <Button variant="outline" asChild={!!ready} disabled={!ready}>
          {ready ? <a href={mailto} onClick={() => onOpenChange(false)}>Use my email app</a> : <span>Use my email app</span>}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">On a phone, "Use my email app" opens Gmail or Mail. Press Send there to send it.</p>
    </div>
  </DialogContent></Dialog>;
}
