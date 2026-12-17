export interface MinimalAuthUser {
  id: string
  email?: string
  email_confirmed_at?: string | null
  updated_at?: string | null
}

/**
 * Preserves the previous user object reference when identity/core metadata have not changed
 * (for example during `TOKEN_REFRESHED`), avoiding cascading React `useEffect` reruns.
 */
export function stabilizeUserReference<T extends MinimalAuthUser>(prev: T | null, next: T | null): T | null {
  if (!next) return null
  if (!prev) return next
  if (
    prev.id === next.id &&
    prev.email === next.email &&
    prev.email_confirmed_at === next.email_confirmed_at &&
    prev.updated_at === next.updated_at
  ) {
    return prev
  }
  return next
}

/**
 * Coordinates auth profile fetches across `getSession()`, `onAuthStateChange()`,
 * token refreshes, and account switches cleanly without duplicate requests or stale overwrites.
 */
export class AuthFetchCoordinator {
  private epoch = 0
  private loadedUserId: string | null = null
  private inFlightUserId: string | null = null
  private inFlightEpoch = 0
  private inFlightPromise: Promise<void> | null = null
  private syncedUserId: string | null | undefined = undefined

  getEpoch(): number {
    return this.epoch
  }

  getLoadedUserId(): string | null {
    return this.loadedUserId
  }

  shouldSyncActiveUser(userId: string | null): boolean {
    if (this.syncedUserId === userId) return false
    this.syncedUserId = userId
    return true
  }

  /**
   * Decides whether an auth lifecycle transition should trigger a profile fetch.
   * Skips duplicate loads for the same user on `INITIAL_SESSION` / `SIGNED_IN`
   * and skips `TOKEN_REFRESHED` completely when that user's profile is already loaded.
   */
  shouldFetchProfile(
    event: 'BOOTSTRAP' | 'INITIAL_SESSION' | 'SIGNED_IN' | 'TOKEN_REFRESHED' | 'USER_UPDATED' | 'SIGNED_OUT' | 'PASSWORD_RECOVERY' | 'MANUAL_REFRESH',
    userId: string | null
  ): boolean {
    if (!userId || event === 'SIGNED_OUT') {
      return false
    }
    if (event === 'MANUAL_REFRESH' || event === 'USER_UPDATED') {
      return true
    }
    if (event === 'TOKEN_REFRESHED' && (this.loadedUserId === userId || this.inFlightUserId === userId)) {
      return false
    }
    if (this.loadedUserId === userId || (this.inFlightUserId === userId && this.inFlightPromise)) {
      return false
    }
    return true
  }

  resetForSignOut(): number {
    this.epoch += 1
    this.loadedUserId = null
    this.inFlightUserId = null
    this.inFlightPromise = null
    return this.epoch
  }

  async runProfileLoad(
    userId: string,
    loader: () => Promise<void>,
    options: { force?: boolean } = {}
  ): Promise<{ executed: boolean; stale: boolean }> {
    if (!options.force && this.inFlightUserId === userId && this.inFlightPromise) {
      await this.inFlightPromise
      return { executed: false, stale: this.epoch !== this.inFlightEpoch }
    }

    if (!options.force && this.loadedUserId === userId) {
      return { executed: false, stale: false }
    }

    // Account switch resets loaded state and bumps epoch so older account fetches cannot overwrite state
    if (this.loadedUserId && this.loadedUserId !== userId) {
      this.epoch += 1
      this.loadedUserId = null
    } else if (this.inFlightUserId && this.inFlightUserId !== userId) {
      this.epoch += 1
    }

    const startEpoch = this.epoch
    this.inFlightUserId = userId
    this.inFlightEpoch = startEpoch

    const task = (async () => {
      try {
        await loader()
        if (this.epoch === startEpoch) {
          this.loadedUserId = userId
        }
      } finally {
        if (this.inFlightUserId === userId && this.inFlightEpoch === startEpoch) {
          this.inFlightUserId = null
          this.inFlightPromise = null
        }
      }
    })()

    this.inFlightPromise = task
    await task
    return { executed: true, stale: this.epoch !== startEpoch }
  }
}
