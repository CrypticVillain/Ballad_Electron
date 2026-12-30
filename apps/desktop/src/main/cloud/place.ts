/** place.ts — what the website's /api/where answers, checked, as the suite's label_sign_in takes it. */
export type Place = { p_city: string | null; p_region: string | null; p_country: string };

export function placeFrom(said: unknown): Place | null {
  if (typeof said !== 'object' || !said) return null;
  const { city, region, country } = said as Record<string, unknown>;
  if (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country)) return null;
  const text = (value: unknown, most: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, most) : null);
  return { p_city: text(city, 80), p_region: text(region, 10), p_country: country };
}
