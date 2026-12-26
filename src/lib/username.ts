export const USERNAME_DB_REGEX = /^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/

/**
 * Normalizes a candidate username consistently with PostgreSQL
 * `generate_unique_username()` and `profiles_username_format_check`.
 */
export function normalizeUsername(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
  return cleaned.slice(0, 32).replace(/[._-]+$/g, '')
}

export function validateUsernameFormat(raw: string): {
  ok: boolean
  normalized: string
  error?: string
} {
  const normalized = normalizeUsername(raw)
  if (!normalized) {
    return { ok: true, normalized: '' }
  }
  if (normalized.length < 3 || normalized.length > 32) {
    return {
      ok: false,
      normalized,
      error: 'Username must be 3–32 characters using lowercase letters, numbers, dots, hyphens, or underscores.',
    }
  }
  if (!USERNAME_DB_REGEX.test(normalized)) {
    return {
      ok: false,
      normalized,
      error: 'Username must start and end with a letter or number (only a-z, 0-9, ., _, - allowed).',
    }
  }
  return { ok: true, normalized }
}

/**
 * Generates deterministic valid username candidates from full name / display name / email local-part.
 */
export function suggestUsernameCandidates(
  seed: string,
  fallbackPrefix = 'worshipper',
  seedSalt?: string
): string[] {
  const primaryBase = normalizeUsername(seed) || normalizeUsername(fallbackPrefix) || 'worshipper'
  const safeBase =
    primaryBase.length >= 3
      ? primaryBase.slice(0, 24)
      : `${primaryBase}-worship`.slice(0, 24)
  const cleanRoot = safeBase.replace(/[._-]+$/g, '') || 'worshipper'
  const shortHex = (seedSalt || Math.random().toString(16).slice(2, 6))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 4) || '777'

  const candidates = [
    cleanRoot,
    `${cleanRoot}-${shortHex}`.slice(0, 32),
    `${cleanRoot}.worship`.slice(0, 32),
    `${cleanRoot}-${Math.floor(10 + Math.random() * 89)}`.slice(0, 32),
  ]

  return Array.from(
    new Set(candidates.map(normalizeUsername).filter((c) => USERNAME_DB_REGEX.test(c)))
  )
}
