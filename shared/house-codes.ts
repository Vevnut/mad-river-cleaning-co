import { z } from "zod";

/**
 * Extra codes kept for a house beyond the entry instructions: garage, lockbox, owner's closet,
 * alarm, gate… Stored on the property as JSON text (properties.house_codes) and shown to the
 * cleaner on their jobs there.
 */
export type HouseCode = { label: string; code: string };
export const MAX_HOUSE_CODES = 20;

export const houseCodeSchema = z.object({
  label: z.string().trim().min(1, "Name each code (for example Garage).").max(60),
  code: z.string().trim().min(1, "Enter the code.").max(120),
});

/** The stored text as a list. Anything unreadable comes back as no codes rather than an error. */
export function parseHouseCodes(text: string | null | undefined): HouseCode[] {
  if (!text) return [];
  try {
    const list = JSON.parse(text);
    if (!Array.isArray(list)) return [];
    return list.flatMap(c => {
      const r = houseCodeSchema.safeParse(c);
      return r.success ? [r.data] : [];
    }).slice(0, MAX_HOUSE_CODES);
  } catch {
    return [];
  }
}

/** A list as the stored text: null when empty, so a house with no codes stays NULL. */
export function serializeHouseCodes(codes: HouseCode[]): string | null {
  const clean = codes.map(c => ({ label: c.label.trim(), code: c.code.trim() })).filter(c => c.label && c.code);
  return clean.length ? JSON.stringify(clean.slice(0, MAX_HOUSE_CODES)) : null;
}

/** For the property schema: the stored text, which must be a valid list (or null). */
export const houseCodesText = z.string().max(8000).nullable().optional().refine(
  v => {
    if (v == null || v === "") return true;
    try {
      const list = JSON.parse(v);
      return Array.isArray(list) && list.length <= MAX_HOUSE_CODES && list.every(c => houseCodeSchema.safeParse(c).success);
    } catch {
      return false;
    }
  },
  `Each code needs a name and a code (up to ${MAX_HOUSE_CODES}).`,
);
