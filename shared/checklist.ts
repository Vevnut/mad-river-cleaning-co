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
