/** Colors for cleaners (staff and subcontractors): their schedule chips and their tag on the Stays timeline. */
export const CLEANER_COLORS = [
  "#0e7490", "#2563eb", "#4f46e5", "#7c3aed", "#c026d3", "#db2777",
  "#dc2626", "#ea580c", "#d97706", "#65a30d", "#059669", "#475569",
];

export const isHexColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);

/** Black or white, whichever reads better on the given background. */
export function textOn(hex: string): string {
  if (!isHexColor(hex)) return "#ffffff";
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.4 ? "#111827" : "#ffffff";
}
