const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export type ValidationResult<T = string> = { ok: true; value: T } | { ok: false; error: string }

export function isValidEmail(raw: string): boolean {
  const clean = raw.trim()
  return clean.length > 0 && clean.length <= 254 && EMAIL_REGEX.test(clean)
}

export function validateEmailAddress(raw: string, fieldLabel = 'Email address'): ValidationResult<string> {
  const clean = raw.trim()
  if (!clean) {
    return { ok: false, error: `${fieldLabel} is required.` }
  }
  if (!isValidEmail(clean)) {
    return { ok: false, error: `Please enter a valid ${fieldLabel.toLowerCase()}.` }
  }
  return { ok: true, value: clean.toLowerCase() }
}

export function validateRequiredText(
  raw: string,
  fieldLabel: string,
  options: { minLength?: number; maxLength?: number } = {}
): ValidationResult<string> {
  const trimmed = raw.trim()
  const min = options.minLength ?? 1
  const max = options.maxLength ?? 5000

  if (!trimmed) {
    return { ok: false, error: `${fieldLabel} cannot be empty or whitespace only.` }
  }
  if (trimmed.length < min) {
    return { ok: false, error: `${fieldLabel} must be at least ${min} characters.` }
  }
  if (trimmed.length > max) {
    return { ok: false, error: `${fieldLabel} must be ${max} characters or fewer.` }
  }
  return { ok: true, value: trimmed }
}

export function validateNumericRange(
  raw: string | number | null | undefined,
  fieldLabel: string,
  min: number,
  max: number,
  options: { optional?: boolean } = {}
): ValidationResult<number | null> {
  const str = raw === null || raw === undefined ? '' : String(raw).trim()
  if (!str) {
    if (options.optional) return { ok: true, value: null }
    return { ok: false, error: `${fieldLabel} is required.` }
  }
  const num = Number(str)
  if (!Number.isFinite(num)) {
    return { ok: false, error: `${fieldLabel} must be a valid number.` }
  }
  if (num < min || num > max) {
    return { ok: false, error: `${fieldLabel} must be between ${min} and ${max}.` }
  }
  return { ok: true, value: num }
}

export function validatePasswordPair(
  password: string,
  confirmPassword: string,
  minLength = 6
): ValidationResult<string> {
  if (!password || !password.trim()) {
    return { ok: false, error: 'Password cannot be empty or whitespace only.' }
  }
  if (password.length < minLength) {
    return { ok: false, error: `Password must be at least ${minLength} characters.` }
  }
  if (password !== confirmPassword) {
    return { ok: false, error: 'Password confirmation does not match.' }
  }
  return { ok: true, value: password }
}

export function validateEmailChangeInputs(
  currentEmail: string | null | undefined,
  newEmail: string,
  confirmEmail: string
): ValidationResult<string> {
  const validNew = validateEmailAddress(newEmail, 'New email address')
  if (!validNew.ok) return validNew

  const cleanConfirm = confirmEmail.trim().toLowerCase()
  if (cleanConfirm !== validNew.value) {
    return { ok: false, error: 'New email and confirmation email do not match.' }
  }

  if (currentEmail && currentEmail.trim().toLowerCase() === validNew.value) {
    return { ok: false, error: 'New email address matches your current email.' }
  }

  return validNew
}

export class SubmitGuard {
  private inFlight = false

  isBusy(): boolean {
    return this.inFlight
  }

  async run<T>(task: () => Promise<T>): Promise<{ executed: boolean; result?: T }> {
    if (this.inFlight) return { executed: false }
    this.inFlight = true
    try {
      const result = await task()
      return { executed: true, result }
    } finally {
      this.inFlight = false
    }
  }
}
