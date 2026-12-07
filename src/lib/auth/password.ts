import 'server-only';
import bcrypt from 'bcryptjs';

/**
 * Password hashing — bcrypt with a work factor of 12.
 *
 * bcryptjs is used (pure JS) because Hostinger shared hosting may not have a C++
 * toolchain available at install time. Cost 12 ≈ 250ms on typical shared CPUs, which is
 * a reasonable balance for a small business application and well above the bcrypt
 * default of 10.
 */
const COST = 12;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, COST);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

/** Password policy shared by the API, the UI and the seed script. */
export function checkPasswordStrength(password: string): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  if (password.length < 10) problems.push('must be at least 10 characters');
  if (!/[a-z]/.test(password)) problems.push('must contain a lowercase letter');
  if (!/[A-Z]/.test(password)) problems.push('must contain an uppercase letter');
  if (!/[0-9]/.test(password)) problems.push('must contain a digit');
  if (/^(password|admin|123456|qwerty)/i.test(password)) problems.push('must not be a common password');
  return { ok: problems.length === 0, problems };
}
