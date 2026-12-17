export type UnsavedNavigationAction = 'save_and_leave' | 'discard_and_leave' | 'cancel'

export interface NavigationGuardEntry {
  id: string
  isDirty: () => boolean
  onSave: () => Promise<boolean>
  onDiscard: () => Promise<void> | void
  title?: string
  description?: string
}

export function resolveNavigationAttempt(
  guard: NavigationGuardEntry | null,
  currentLocation: string,
  targetLocation: string
): { allowed: boolean; reason?: 'unsaved_changes' } {
  if (!guard || !guard.isDirty()) {
    return { allowed: true }
  }
  if (currentLocation === targetLocation) {
    return { allowed: true }
  }
  return { allowed: false, reason: 'unsaved_changes' }
}

export function computeHistoryPopDelta(
  previousIdx: number | null | undefined,
  nextIdx: number | null | undefined
): number {
  if (typeof previousIdx === 'number' && typeof nextIdx === 'number') {
    return nextIdx - previousIdx
  }
  return -1
}

export async function executeGuardedTransition(
  guard: NavigationGuardEntry,
  action: UnsavedNavigationAction,
  proceed: () => void | Promise<void>
): Promise<{ completed: boolean; stayed: boolean; error: string | null }> {
  if (action === 'cancel') {
    return { completed: false, stayed: true, error: null }
  }

  if (action === 'discard_and_leave') {
    await guard.onDiscard()
    await proceed()
    return { completed: true, stayed: false, error: null }
  }

  try {
    const saved = await guard.onSave()
    if (!saved) {
      return {
        completed: false,
        stayed: true,
        error: 'Could not save changes. Please resolve the error or discard before leaving.',
      }
    }
    await proceed()
    return { completed: true, stayed: false, error: null }
  } catch (err) {
    return {
      completed: false,
      stayed: true,
      error: err instanceof Error ? err.message : 'Save failed before navigation.',
    }
  }
}

export function buildProfileMenuTargets(profile: { username?: string | null; is_public?: boolean } | null) {
  const cleanUsername = profile?.username?.trim()
  const hasPublicCreator = Boolean(profile?.is_public && cleanUsername)
  return {
    viewProfileTo: hasPublicCreator ? `/creator/${cleanUsername}` : '/account?section=profile#profile',
    editProfileTo: '/account?section=profile#profile',
    settingsTo: '/account?section=preferences#preferences',
    myAccountTo: '/account',
    hasPublicCreator,
  }
}
