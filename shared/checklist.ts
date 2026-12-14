/** Checklist items grouped by room ("section"), rooms in the order they first appear. "" = no room. */
export function groupByRoom<T extends { section?: string | null }>(items: T[]): { section: string; items: T[] }[] {
  const groups: { section: string; items: T[] }[] = [];
  for (const it of items) {
    const section = (it.section ?? "").trim();
    let g = groups.find(x => x.section === section);
    if (!g) groups.push(g = { section, items: [] });
    g.items.push(it);
  }
  return groups;
}

export type TemplateItem = { label: string; section: string };
/** A job template's checklist: plain strings (older templates) or { label, section } with a room. Bad JSON = empty. */
export function templateChecklist(json: string | null | undefined): TemplateItem[] {
  try {
    return (JSON.parse(json || "[]") as unknown[])
      .map(x => (typeof x === "string" ? { label: x, section: "" } : { label: String((x as any)?.label ?? ""), section: String((x as any)?.section ?? "") }))
      .map(x => ({ label: x.label.trim(), section: x.section.trim() }))
      .filter(x => x.label);
  } catch { return []; }
}

/** A starting point for a generic turnover between guests. The office edits it before saving. */
export const STANDARD_DEPARTURE_CLEAN: TemplateItem[] = Object.entries({
  Kitchen: ["Empty and wipe out the fridge", "Clean the microwave inside and out", "Wipe counters, stovetop and backsplash", "Run and empty the dishwasher, put dishes away", "Clean the sink", "Restock coffee, paper towels and dish soap"],
  Bathrooms: ["Clean and sanitize toilets", "Scrub showers, tubs and glass", "Clean sinks, counters and mirrors", "Fresh towels and bath mats", "Restock toilet paper, soap and shampoo"],
  Bedrooms: ["Strip and remake beds with fresh linens", "Check under beds and in drawers for left items", "Dust nightstands and surfaces"],
  "Living areas": ["Dust surfaces, TV and remotes", "Wipe light switches and door handles", "Straighten pillows and throws"],
  "Floors & finish": ["Vacuum carpets and rugs", "Mop hard floors", "Empty all trash and replace liners", "Set the thermostat, lights off, windows and doors locked"],
}).flatMap(([section, labels]) => labels.map(label => ({ label, section })));
