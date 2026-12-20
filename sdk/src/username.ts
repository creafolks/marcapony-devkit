/**
 * The platform's username rule, so an app can check a name before it asks the
 * platform. The platform applies the same rule again (and the account's own
 * reserved names, such as the business name), so a name this accepts can
 * still be refused: `auth.usernameAvailable()` gives the final answer.
 */

/** Why a username is refused. */
export type UsernameProblem = 'length' | 'characters' | 'reserved'

export type UsernameCheck = { ok: true; value: string } | { ok: false; reason: UsernameProblem }

export const USERNAME_MIN_LENGTH = 3
export const USERNAME_MAX_LENGTH = 24

/**
 * Names no account can take, compared after `foldUsername()`. The platform
 * also refuses the business's own name.
 */
export const RESERVED_USERNAMES: readonly string[] = [
  'admin',
  'administrator',
  'support',
  'destek',
  'yonetici',
  'moderator',
  'marcapony',
  'system',
  'root',
]

const TURKISH_FOLD: Record<string, string> = {
  ç: 'c',
  ğ: 'g',
  ı: 'i',
  ö: 'o',
  ş: 's',
  ü: 'u',
}

/**
 * The loose form the reserved check compares: lower case, accents and the
 * separators `_ . -` removed, Turkish letters folded, so `Yönetici`, `ADMİN`
 * and `ad.min` all meet the list.
 */
export function foldUsername(value: string): string {
  return value
    .normalize('NFC')
    .toLowerCase()
    .replace(/[çğıöşü]/g, (letter) => TURKISH_FOLD[letter] ?? letter)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
}

// Letters of any script, decimal digits, `_`, `.` and `-`.
const ALLOWED = /^[\p{L}\p{Nd}_.-]+$/u
const EDGE = /^[.-]|[.-]$/

/**
 * Checks a username and gives the value the platform stores: trimmed and
 * NFC-normalised, with its case kept. Uniqueness ignores case, so `Ada` and
 * `ada` are the same name.
 */
export function validateUsername(input: string): UsernameCheck {
  const value = input.trim().normalize('NFC')
  const length = [...value].length
  if (length < USERNAME_MIN_LENGTH || length > USERNAME_MAX_LENGTH) {
    return { ok: false, reason: 'length' }
  }
  if (!ALLOWED.test(value) || EDGE.test(value)) return { ok: false, reason: 'characters' }
  if (RESERVED_USERNAMES.includes(foldUsername(value))) return { ok: false, reason: 'reserved' }
  return { ok: true, value }
}
