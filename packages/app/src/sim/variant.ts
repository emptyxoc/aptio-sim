import type { Variant } from '@aptio/contracts';

/** "Granite Ridge (Zen 5)" and "Kaby Lake / Coffee Lake" as plain names. The hardware uses "Granite Ridge". */
export function familyNames(families: readonly string[]): string[] {
  return families.flatMap((f) => f.replace(/\([^)]*\)/g, ' ').split('/')).map((f) => f.trim().replace(/\s+/g, ' ').toLowerCase()).filter((f) => f !== '');
}

/** The setup variant a processor activates (plan 6.5), or null when that is not known for certain. */
export function variantFor(variants: readonly Variant[], cpuFamily: string): string | null {
  const [family] = familyNames([cpuFamily]);
  const hits = variants.filter((v) => family !== undefined && familyNames(v.cpuFamilies ?? []).includes(family));
  return hits.length === 1 ? hits[0]!.id : null;
}
