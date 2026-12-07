export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[\u0980-\u09FF]+/g, '') // strip non-Latin scripts rather than produce empty words
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

export function uniqueSlug(base: string, suffix: string | number): string {
  const s = slugify(base) || 'item';
  return `${s}-${suffix}`.slice(0, 140);
}

/** PKR/BDT phone normalisation: keeps digits and a leading +, strips spaces/dashes. */
export function normalizePhone(phone: string): string {
  return phone.replace(/[\s()\-]/g, '').replace(/^\+?88/, '');
}

export function isValidBdPhone(phone: string): boolean {
  const p = normalizePhone(phone);
  return /^01[3-9]\d{8}$/.test(p);
}
