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

/** Names no account can take. The platform also refuses the business's own name. */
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
  if (RESERVED_USERNAMES.includes(value.toLowerCase())) return { ok: false, reason: 'reserved' }
  return { ok: true, value }
}
