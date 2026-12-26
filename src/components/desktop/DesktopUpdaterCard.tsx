import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  Download,
  FolderOpen,
  HardDrive,
  Laptop,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Upload,
} from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import {
  DESKTOP_APP_VERSION,
  checkDesktopUpdate,
  downloadAndInstallDesktopUpdate,
  getDesktopAppVersion,
  isDesktopUpdaterAvailable,
  relaunchDesktopApp,
  type DesktopUpdateState,
} from '../../lib/desktopUpdater'
import {
  backupAccountToDesktopVault,
  getDesktopVaultStatus,
  isDesktopVaultAvailable,
  openDesktopVaultFolder,
  restoreAccountFromDesktopVaultNow,
  type DesktopVaultStatus,
} from '../../lib/desktopVault'

export function DesktopUpdaterCard() {
  const { user, profile } = useAuth()
  const userId = user?.id
  const { showToast } = useToast()
  const desktopReady = isDesktopUpdaterAvailable()
  const vaultReady = isDesktopVaultAvailable()

  const [state, setState] = useState<DesktopUpdateState>({
    status: 'idle',
    currentVersion: DESKTOP_APP_VERSION,
    update: null,
    progressPct: 0,
    downloadedBytes: 0,
    totalBytes: null,
    errorMessage: null,
    lastCheckedAt: null,
  })
  const [vaultStatus, setVaultStatus] = useState<DesktopVaultStatus | null>(null)
  const [vaultBusy, setVaultBusy] = useState(false)

  useEffect(() => {
    void getDesktopAppVersion().then((v) => {
      setState((prev) => ({ ...prev, currentVersion: v }))
    })
  }, [])

  const refreshVaultStatus = useCallback(async () => {
    if (!vaultReady || !userId) {
      setVaultStatus(null)
      return
    }
    const status = await getDesktopVaultStatus(userId)
    setVaultStatus(status)
  }, [userId, vaultReady])

  useEffect(() => {
    void refreshVaultStatus()
  }, [refreshVaultStatus])

  const handleCheck = async () => {
    setState((s) => ({ ...s, status: 'checking', errorMessage: null }))
    const res = await checkDesktopUpdate()
    setState(res)
  }

  const handleInstall = async () => {
    if (!state.update) return
    setState((s) => ({ ...s, status: 'downloading', progressPct: 0, downloadedBytes: 0, errorMessage: null }))
    const res = await downloadAndInstallDesktopUpdate(state.update, (progress) => {
      setState((s) => ({
        ...s,
        progressPct: progress.progressPct,
        downloadedBytes: progress.downloadedBytes,
        totalBytes: progress.totalBytes,
      }))
    })
    if (!res.ok) {
      setState((s) => ({
        ...s,
        status: 'error',
        progressPct: 0,
        errorMessage: res.error || 'Update installation failed.',
      }))
      return
    }
    setState((s) => ({ ...s, status: 'ready_to_restart', progressPct: 100 }))
  }

  const handleManualVaultBackup = async () => {
    if (!user?.id || vaultBusy) return
    setVaultBusy(true)
    try {
      const saved = await backupAccountToDesktopVault({
        userId: user.id,
        profile: profile as unknown as Record<string, unknown> | null,
      })
      if (!saved?.ok) {
        showToast('Could not write snapshot to Windows AppData vault.', 'error')
      } else {
        await refreshVaultStatus()
        showToast('Saved full account backup to Windows AppData vault.', 'success')
      }
    } finally {
      setVaultBusy(false)
    }
  }

  const handleManualVaultRestore = async () => {
    if (!user?.id || vaultBusy) return
    setVaultBusy(true)
    try {
      const res = await restoreAccountFromDesktopVaultNow(user.id)
      if (!res.ok) {
        showToast(res.error || 'Could not restore from Windows AppData vault.', 'error')
      } else {
        showToast('Restored user data from Windows AppData vault.', 'success')
      }
    } finally {
      setVaultBusy(false)
    }
  }

  const handleOpenFolder = async () => {
    const res = await openDesktopVaultFolder()
    if (!res.ok && res.error) {
      showToast(res.error, 'error')
    }
  }

  const downloadedMb = (state.downloadedBytes / (1024 * 1024)).toFixed(1)
  const totalMb = state.totalBytes ? (state.totalBytes / (1024 * 1024)).toFixed(1) : null

  return (
    <section id="desktop-updater" className="lc-card p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold flex items-center gap-2">
            <Laptop className="h-4 w-4 text-[#C4A5FF]" />
            Windows Desktop App &amp; Signed Auto-Updater
          </h2>
          <p className="text-[var(--lc-text-muted)] mt-0.5">
            Installed version: <strong className="font-mono text-[var(--lc-text)]">v{state.currentVersion}</strong> •{' '}
            {desktopReady
              ? 'Ed25519 signature-verified updates enabled via Tauri v2.'
              : 'Currently running in browser/PWA mode (Windows .exe updater activates inside the Tauri desktop app).'}
          </p>
        </div>

        <button
          type="button"
          disabled={state.status === 'checking' || state.status === 'downloading'}
          onClick={() => void handleCheck()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3.5 py-2 font-semibold disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${state.status === 'checking' ? 'animate-spin' : ''}`} />
          {state.status === 'checking' ? 'Checking...' : 'Check for Updates'}
        </button>
      </div>

      {state.status === 'up_to_date' ? (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>LyricalChurch v{state.currentVersion} is up to date.</span>
        </div>
      ) : null}

      {state.status === 'available' && state.update ? (
        <div className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold text-sm text-white">
              Update v{state.update.version} Available
            </p>
            <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300 font-semibold">
              <ShieldCheck className="h-3.5 w-3.5" /> Signed Manifest Ready
            </span>
          </div>
          <p className="text-[var(--lc-text-muted)] whitespace-pre-line">{state.update.notes}</p>
          <button
            type="button"
            onClick={() => void handleInstall()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold"
          >
            <Download className="h-3.5 w-3.5" /> Download &amp; Install Update
          </button>
        </div>
      ) : null}

      {state.status === 'downloading' ? (
        <div className="rounded-xl border border-[#8B5CF6]/35 bg-black/25 p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold text-[#C4A5FF]">
              Downloading and verifying Ed25519 signature...
            </p>
            <span className="font-mono text-[11px] text-[var(--lc-text-muted)]">
              {totalMb ? `${downloadedMb} / ${totalMb} MB (${state.progressPct}%)` : `${downloadedMb} MB`}
            </span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            {state.progressPct > 0 ? (
              <div className="h-full bg-[#8B5CF6] transition-all" style={{ width: `${state.progressPct}%` }} />
            ) : (
              <div className="h-full w-1/2 bg-gradient-to-r from-[#7041A5] via-[#C4A5FF] to-[#8B5CF6] animate-pulse rounded-full" />
            )}
          </div>
        </div>
      ) : null}

      {state.status === 'ready_to_restart' ? (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 p-3.5 flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-emerald-200">
            Update installed and verified. Restart to launch the new version.
          </span>
          <button
            type="button"
            onClick={() => void relaunchDesktopApp()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 font-semibold"
          >
            <RotateCw className="h-3.5 w-3.5" /> Restart Now
          </button>
        </div>
      ) : null}

      {(state.status === 'unsupported' || state.status === 'error') && state.errorMessage ? (
        <p className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-[11px] text-[var(--lc-text-muted)]">
          {state.errorMessage}
        </p>
      ) : null}

      {/* Native Windows %APPDATA% Persistent User Data Vault */}
      <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[var(--lc-text)]">
            <HardDrive className="h-4 w-4 text-[#C4A5FF]" />
            <span>Windows Persistent User Data Vault (%APPDATA%)</span>
          </div>
          {vaultReady ? (
            <span className="text-[10px] font-semibold text-emerald-300">Native OS Mirror Active</span>
          ) : (
            <span className="text-[10px] text-[var(--lc-text-muted)]">Desktop Only</span>
          )}
        </div>
        <p className="text-[var(--lc-text-muted)] leading-relaxed">
          {vaultReady
            ? 'Your drafts, Bible notes, reading progress, journals, service plans, songs, and settings are mirrored atomically outside browser cache to your Windows AppData vault and survive WebView updates.'
            : 'Inside the Windows .exe application, LyricalChurch automatically mirrors your account data to Windows AppData so drafts and notes survive updates or WebView cache resets.'}
        </p>

        {vaultReady && user ? (
          <>
            {vaultStatus ? (
              <div className="rounded-lg border border-[var(--lc-border)]/70 bg-[var(--lc-surface)] px-3 py-2 text-[11px] space-y-0.5">
                <p className="font-mono text-[10px] break-all text-[var(--lc-text)]">{vaultStatus.filePath}</p>
                <p className="text-[var(--lc-text-muted)]">
                  {vaultStatus.exists
                    ? `Snapshot size: ${(vaultStatus.byteSize / 1024).toFixed(1)} KB${
                        vaultStatus.modifiedMs
                          ? ` • Saved ${new Date(vaultStatus.modifiedMs).toLocaleString()}`
                          : ''
                      }`
                    : 'No snapshot written yet — click Backup Now or edit any content.'}
                </p>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={vaultBusy}
                onClick={() => void handleManualVaultBackup()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-1.5 font-semibold disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                Backup Now to Vault
              </button>
              <button
                type="button"
                disabled={vaultBusy || !vaultStatus?.exists}
                onClick={() => void handleManualVaultRestore()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 font-semibold disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Restore from Vault
              </button>
              <button
                type="button"
                onClick={() => void handleOpenFolder()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 font-semibold"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Open Folder
              </button>
            </div>
          </>
        ) : null}
      </div>
    </section>
  )
}
