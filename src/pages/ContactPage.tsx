import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Award,
  BookOpenCheck,
  Crown,
  ExternalLink,
  HeartHandshake,
  Lock,
  Mail,
  Quote,
  Scale,
  Shield,
  ShieldCheck,
  Sparkles,
  User,
  Users,
} from 'lucide-react'
import { getContactSectionPresentationProps } from '../components/admin/ContactPageManager'
import { ContactCreatorModal } from '../components/community/ContactCreatorModal'
import { useAuth } from '../contexts/AuthContext'
import {
  DEFAULT_CONTACT_PAGE_CONFIG,
  buildLeadershipHierarchyTree,
  fetchContactPageConfig,
  type ContactPageConfig,
  type LeadershipSpotInfo,
} from '../lib/platformUiSettings'
import { fetchAdminUsers, fetchPublicContactGovernance, fetchSuperadminSlots } from '../services/adminStore'
import { fetchPublicCreatorByUsername } from '../services/communityStore'
import type { PublicCreatorProfile } from '../types/database'

export function ContactPage() {
  const { user, isPlatformAdmin } = useAuth()
  const [config, setConfig] = useState<ContactPageConfig>(() => ({ ...DEFAULT_CONTACT_PAGE_CONFIG }))
  const [ownerPublicProfile, setOwnerPublicProfile] = useState<PublicCreatorProfile | null>(null)
  const [ownerAvatarFailed, setOwnerAvatarFailed] = useState(false)
  const [contactOwnerOpen, setContactOwnerOpen] = useState(false)
  const [liveSlots, setLiveSlots] = useState<
    Array<{
      slot_number: number
      user_id: string | null
      display_name?: string
      username?: string
      role_title?: string
      church_name?: string
      bio?: string
      avatar_url?: string
    }>
  >([])
  const [liveAdmins, setLiveAdmins] = useState<
    Array<{
      id: string
      display_name: string
      username?: string | null
      role_title?: string
      church_name?: string
      bio?: string
      avatar_url?: string
      role?: 'admin' | 'moderator'
    }>
  >([])
  const [selectedSeat, setSelectedSeat] = useState<LeadershipSpotInfo | null>(null)

  const infoBoxRef = useRef<HTMLDivElement | null>(null)

  const loadContactData = useCallback(async (isActive: () => boolean) => {
    try {
      const cfg = await fetchContactPageConfig()
      if (!isActive()) return
      setConfig(cfg)
      setOwnerAvatarFailed(false)

      if (cfg.ownerUsername) {
        const pub = await fetchPublicCreatorByUsername(cfg.ownerUsername).catch(() => null)
        if (isActive() && pub) {
          setOwnerPublicProfile(pub)
        }
      }

      const publicGov = await fetchPublicContactGovernance().catch(() => null)
      if (isActive() && publicGov) {
        if (publicGov.owner) {
          setOwnerPublicProfile((prev) => ({
            id: publicGov.owner!.id,
            username: publicGov.owner!.username || prev?.username || '',
            display_name: publicGov.owner!.display_name || prev?.display_name || 'Ashlon',
            avatar_url: publicGov.owner!.avatar_url || prev?.avatar_url || '',
            church_name: publicGov.owner!.church_name || prev?.church_name || '',
            role_title: publicGov.owner!.role_title || prev?.role_title || '',
            bio: publicGov.owner!.bio || prev?.bio || '',
            country_region: prev?.country_region || '',
            ministry_interests: prev?.ministry_interests || [],
            is_public: true,
            created_at: prev?.created_at || new Date().toISOString(),
          }))
        }
        if (Array.isArray(publicGov.superadmin_slots) && publicGov.superadmin_slots.length > 0) {
          setLiveSlots(publicGov.superadmin_slots)
        }
        if (Array.isArray(publicGov.admins) && publicGov.admins.length > 0) {
          setLiveAdmins(publicGov.admins)
        }
      }

      if (isPlatformAdmin) {
        const [slotsRes, usersRes] = await Promise.all([
          fetchSuperadminSlots().catch(() => ({ slots: [], error: null })),
          fetchAdminUsers().catch(() => ({ users: [], error: null })),
        ])
        if (!isActive()) return
        const byId = new Map(usersRes.users.map((u) => [u.profile.id, u]))
        const ownerRecord = usersRes.users.find((u) => u.roles.includes('owner'))
        if (ownerRecord) {
          setOwnerPublicProfile((prev) => ({
            id: ownerRecord.profile.id,
            username: ownerRecord.profile.username || prev?.username || '',
            display_name: ownerRecord.profile.display_name || ownerRecord.profile.full_name || prev?.display_name || 'Ashlon',
            avatar_url: ownerRecord.profile.avatar_url || prev?.avatar_url || '',
            church_name: ownerRecord.profile.church_name || prev?.church_name || '',
            role_title: ownerRecord.profile.role_title || prev?.role_title || '',
            bio: ownerRecord.profile.bio || prev?.bio || '',
            country_region: ownerRecord.profile.country_region || prev?.country_region || '',
            ministry_interests: ownerRecord.profile.ministry_interests || prev?.ministry_interests || [],
            is_public: ownerRecord.profile.is_public,
            created_at: ownerRecord.profile.created_at,
          }))
        }
        setLiveSlots(
          slotsRes.slots.map((s) => {
            const match = s.user_id ? byId.get(s.user_id) : undefined
            return {
              slot_number: s.slot_number,
              user_id: s.user_id,
              display_name: match?.profile.display_name || '',
              username: match?.profile.username || '',
              role_title: match?.profile.role_title || '',
              church_name: match?.profile.church_name || '',
              bio: match?.profile.bio || '',
              avatar_url: match?.profile.avatar_url || '',
            }
          })
        )
        const adminRows = usersRes.users
          .filter((u) => u.roles.includes('admin') || u.roles.includes('moderator'))
          .map((u) => ({
            id: u.profile.id,
            display_name: u.profile.display_name || 'Administrator',
            username: u.profile.username,
            role_title: u.profile.role_title,
            church_name: u.profile.church_name,
            bio: u.profile.bio,
            avatar_url: u.profile.avatar_url,
            role: (u.roles.includes('admin') ? 'admin' : 'moderator') as 'admin' | 'moderator',
          }))
        setLiveAdmins(adminRows)
      }
    } catch {
      // Gracefully keep defaults / cached config if offline or unauthenticated
    }
  }, [isPlatformAdmin])

  useEffect(() => {
    let active = true
    void loadContactData(() => active)
    const onUpdated = () => {
      void loadContactData(() => active)
    }
    window.addEventListener('lc:ui-config-updated', onUpdated)
    window.addEventListener('lc-profile-updated', onUpdated)
    return () => {
      active = false
      window.removeEventListener('lc:ui-config-updated', onUpdated)
      window.removeEventListener('lc-profile-updated', onUpdated)
    }
  }, [loadContactData])

  // Close the active seat inspector box whenever clicking anywhere outside it or pressing Escape
  useEffect(() => {
    if (!selectedSeat) return
    const handleOutsidePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (infoBoxRef.current && infoBoxRef.current.contains(target)) return
      if (target.closest('[data-leadership-node="true"]')) return
      setSelectedSeat(null)
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedSeat(null)
    }
    document.addEventListener('mousedown', handleOutsidePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleOutsidePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [selectedSeat])

  const tree = useMemo(
    () =>
      buildLeadershipHierarchyTree({
        contactConfig: config,
        occupiedSlots: liveSlots,
        admins: liveAdmins,
        ownerProfile: ownerPublicProfile,
      }),
    [config, liveSlots, liveAdmins, ownerPublicProfile]
  )

  const handleToggleSeat = (seat: LeadershipSpotInfo) => {
    setSelectedSeat((cur) => (cur?.id === seat.id ? null : seat))
  }

  const heroProps = getContactSectionPresentationProps(config.heroStyle)
  const storyProps = getContactSectionPresentationProps(config.storyStyle)
  const quoteProps = getContactSectionPresentationProps(config.quoteStyle)
  const treeProps = getContactSectionPresentationProps(config.treeStyle)

  const ownerAvatarSrc = tree.owner.avatarUrl
  const ownerContactTargetId = ownerPublicProfile?.id || config.ownerUserId

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      {/* Header (Independently Customizable Hero) */}
      <section
        style={heroProps.containerStyle}
        className={`relative overflow-hidden rounded-3xl border p-6 sm:p-10 text-white shadow-2xl ${heroProps.animClass} ${
          config.heroStyle.mode === 'default'
            ? 'border-[#8B5CF6]/30 bg-gradient-to-br from-[#1B1230] via-[#171522] to-[#121118]'
            : ''
        }`}
      >
        {heroProps.hasCustomBg ? (
          <>
            <img
              src={config.heroStyle.imageUrl}
              alt=""
              aria-hidden="true"
              style={heroProps.imageStyle}
              className="pointer-events-none select-none absolute inset-0 h-full w-full object-cover"
            />
            <div style={heroProps.overlayStyle} className="pointer-events-none absolute inset-0" />
          </>
        ) : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-20 right-0 h-72 w-72 rounded-full bg-[#8B5CF6]/20 blur-3xl"
          />
        )}

        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-8 space-y-4">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C4A5FF]/35 bg-[#7041A5]/30 px-3 py-1 text-[11px] font-semibold text-[#E2D4FF]">
              <HeartHandshake className="h-3.5 w-3.5" />
              Ministry Leadership, Story &amp; Platform Governance
            </span>
            <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight">
              Meet the Founder &amp; Worship Governance Team
            </h1>
            <p className="text-sm sm:text-base text-zinc-200/90 leading-relaxed max-w-2xl">
              {config.ownerDescription}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {tree.owner.username ? (
                <Link
                  to={`/creator/${tree.owner.username}`}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2.5 text-xs font-semibold shadow-lg hover:brightness-110 transition"
                >
                  <User className="h-4 w-4" />
                  View Owner Profile (@{tree.owner.username})
                </Link>
              ) : null}

              {user ? (
                ownerContactTargetId ? (
                  <button
                    type="button"
                    onClick={() => setContactOwnerOpen(true)}
                    className="inline-flex items-center gap-2 rounded-xl border border-amber-400/50 bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 px-4 py-2.5 text-xs font-semibold transition"
                  >
                    <Mail className="h-4 w-4" />
                    Contact Owner
                  </button>
                ) : null
              ) : (
                <Link
                  to="/auth?redirect=%2Fcontact"
                  className="inline-flex items-center gap-2 rounded-xl border border-[#C4A5FF]/45 bg-white/10 hover:bg-white/20 text-white px-4 py-2.5 text-xs font-semibold transition"
                >
                  <Lock className="h-3.5 w-3.5 text-[#C4A5FF]" />
                  Sign In to Contact Owner
                </Link>
              )}

              <span className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-medium text-[#E2D4FF]">
                <Sparkles className="h-4 w-4 text-[#C4A5FF]" />
                {config.motto}
              </span>

              {isPlatformAdmin ? (
                <Link
                  to="/admin?tab=contact"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 hover:bg-white/15 px-3.5 py-2.5 text-xs font-semibold text-white transition"
                >
                  Edit Story &amp; Contact Page
                </Link>
              ) : null}
            </div>
          </div>

          {/* Owner Identity Box (Synced from Profile Settings, always links cleanly to Owner's public profile) */}
          <div className="lg:col-span-4 rounded-2xl border border-amber-400/35 bg-black/35 backdrop-blur-md p-5 space-y-3">
            <Link
              to={`/creator/${tree.owner.username || 'ashlon-braganca'}`}
              className="flex items-center gap-3 group rounded-xl p-1 -m-1 hover:bg-white/5 transition"
            >
              {ownerAvatarSrc && !ownerAvatarFailed ? (
                <img
                  src={ownerAvatarSrc}
                  alt={tree.owner.displayName}
                  onError={() => setOwnerAvatarFailed(true)}
                  className="h-14 w-14 rounded-2xl object-cover border border-amber-400/50 shrink-0"
                />
              ) : (
                <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-amber-500/30 to-[#7041A5]/45 border border-amber-400/40 flex items-center justify-center text-amber-200 shrink-0">
                  <Crown className="h-6 w-6" />
                </div>
              )}
              <div className="min-w-0">
                <span className="inline-block rounded-md bg-amber-500/20 text-amber-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide">
                  Permanent Owner
                </span>
                <h2 className="font-bold text-lg truncate group-hover:text-[#C4A5FF] transition">
                  {tree.owner.displayName}
                </h2>
                <p className="text-xs text-zinc-300 truncate">
                  @{tree.owner.username || 'ashlon-braganca'} • {tree.owner.roleTitle}
                </p>
              </div>
            </Link>
            {config.contactEmailNote ? (
              <p className="text-[11px] text-zinc-300/90 leading-relaxed flex items-start gap-2 pt-2 border-t border-white/10">
                <Mail className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0 mt-0.5" />
                <span>{config.contactEmailNote}</span>
              </p>
            ) : null}
          </div>
        </div>
      </section>

      {/* Why Built + Motto + Quote (Independently Customizable Sections) */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div
          style={storyProps.containerStyle}
          className={`lc-card lc-hover-card relative overflow-hidden p-6 space-y-2.5 md:col-span-2 ${storyProps.animClass}`}
        >
          {storyProps.hasCustomBg ? (
            <>
              <img
                src={config.storyStyle.imageUrl}
                alt=""
                aria-hidden="true"
                style={storyProps.imageStyle}
                className="pointer-events-none absolute inset-0 h-full w-full object-cover"
              />
              <div style={storyProps.overlayStyle} className="pointer-events-none absolute inset-0" />
            </>
          ) : null}
          <div className="relative z-10 space-y-2.5">
            <h2 className="font-bold text-base flex items-center gap-2">
              <BookOpenCheck className="h-4 w-4 text-[#C4A5FF]" />
              Why LyricalChurch Was Built
            </h2>
            <p className="text-xs sm:text-sm text-[var(--lc-text-muted)] leading-relaxed">
              {config.whyBuilt}
            </p>
            <div className="pt-2 flex flex-wrap gap-2 text-[11px]">
              <span className="rounded-lg bg-[#7041A5]/20 text-[#C4A5FF] px-2.5 py-1 font-semibold">
                Motto: {config.motto}
              </span>
            </div>
          </div>
        </div>

        <div
          style={quoteProps.containerStyle}
          className={`lc-card lc-hover-card relative overflow-hidden p-6 space-y-2.5 flex flex-col justify-between ${quoteProps.animClass}`}
        >
          {quoteProps.hasCustomBg ? (
            <>
              <img
                src={config.quoteStyle.imageUrl}
                alt=""
                aria-hidden="true"
                style={quoteProps.imageStyle}
                className="pointer-events-none absolute inset-0 h-full w-full object-cover"
              />
              <div style={quoteProps.overlayStyle} className="pointer-events-none absolute inset-0" />
            </>
          ) : null}
          <div className="relative z-10 space-y-2">
            <h2 className="font-bold text-base flex items-center gap-2">
              <Quote className="h-4 w-4 text-[#C4A5FF]" />
              Guiding Verse &amp; Quote
            </h2>
            {config.ownerQuote ? (
              <blockquote className="font-serif italic text-sm sm:text-base leading-relaxed text-[var(--lc-text)]">
                {config.ownerQuote}
              </blockquote>
            ) : (
              <p className="text-xs text-[var(--lc-text-muted)]">
                Dedicated to faithful worship music, scripture meditation, and sanctuary team unity.
              </p>
            )}
          </div>
          <p className="relative z-10 text-[11px] text-[var(--lc-text-muted)] pt-2 border-t border-[var(--lc-border)]">
            — {tree.owner.displayName}, {tree.owner.roleTitle}
          </p>
        </div>
      </section>

      {/* Interactive Hierarchical Leadership Tree */}
      <section
        style={treeProps.containerStyle}
        className={`lc-card p-6 sm:p-8 space-y-6 relative overflow-hidden ${treeProps.animClass}`}
      >
        {treeProps.hasCustomBg ? (
          <>
            <img
              src={config.treeStyle.imageUrl}
              alt=""
              aria-hidden="true"
              style={treeProps.imageStyle}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
            <div style={treeProps.overlayStyle} className="pointer-events-none absolute inset-0" />
          </>
        ) : null}

        <div className="relative z-10 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold flex items-center gap-2">
                <Users className="h-5 w-5 text-[#C4A5FF]" />
                Governance &amp; Admin Leadership Tree
              </h2>
              <p className="text-xs text-[var(--lc-text-muted)]">
                Click any node (including empty seats) to inspect seat info and profile links. Click anywhere outside the box to close.
              </p>
            </div>
            <div className="flex items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 px-2.5 py-0.5 font-semibold">
                Occupied Seat
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--lc-bg)] border border-dashed border-[var(--lc-border)] text-[var(--lc-text-muted)] px-2.5 py-0.5 font-semibold">
                Empty / Open Spot
              </span>
            </div>
          </div>

          {/* Selected Node Centered Info Box Overlay */}
          {selectedSeat ? (
            <div
              onClick={() => setSelectedSeat(null)}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
            >
              <div
                ref={infoBoxRef}
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label={`${selectedSeat.seatTitle} details`}
                className="w-full max-w-md rounded-2xl border-2 border-[#8B5CF6] bg-[var(--lc-surface)] p-5 shadow-2xl space-y-3 ring-4 ring-[#8B5CF6]/20"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    {selectedSeat.avatarUrl ? (
                      <img
                        src={selectedSeat.avatarUrl}
                        alt={selectedSeat.displayName}
                        className="h-10 w-10 rounded-xl object-cover border border-[#8B5CF6]/45 shrink-0"
                      />
                    ) : (
                      <div
                        className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                          selectedSeat.level === 'owner'
                            ? 'bg-amber-500/20 text-amber-300'
                            : selectedSeat.occupied
                              ? 'bg-[#7041A5]/25 text-[#C4A5FF]'
                              : 'bg-white/5 text-[var(--lc-text-muted)] border border-dashed border-[var(--lc-border)]'
                        }`}
                      >
                        {selectedSeat.level === 'owner' ? (
                          <Crown className="h-5 w-5" />
                        ) : selectedSeat.level === 'superadmin' ? (
                          <ShieldCheck className="h-5 w-5" />
                        ) : (
                          <Shield className="h-5 w-5" />
                        )}
                      </div>
                    )}
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#C4A5FF]">
                        {selectedSeat.seatTitle}
                      </p>
                      <h3 className="font-bold text-base leading-tight">
                        {selectedSeat.occupied ? selectedSeat.displayName : 'Empty Leadership Spot'}
                      </h3>
                      <p className="text-[11px] text-[var(--lc-text-muted)]">{selectedSeat.roleTitle}</p>
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      selectedSeat.occupied
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-white/5 text-[var(--lc-text-muted)] border border-dashed border-[var(--lc-border)]'
                    }`}
                  >
                    {selectedSeat.occupied ? 'Assigned' : 'Empty Spot'}
                  </span>
                </div>

                <p className="text-xs text-[var(--lc-text-muted)] leading-relaxed">{selectedSeat.bio}</p>

                {selectedSeat.churchName ? (
                  <p className="text-[11px] text-[var(--lc-text-muted)]">
                    Ministry / Fellowship: <strong className="text-[var(--lc-text)]">{selectedSeat.churchName}</strong>
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--lc-border)] text-xs">
                  {selectedSeat.username ? (
                    <Link
                      to={`/creator/${selectedSeat.username}`}
                      onClick={() => setSelectedSeat(null)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-3.5 py-2 font-semibold"
                    >
                      Open Profile (@{selectedSeat.username})
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  ) : (
                    <span className="text-[11px] text-[var(--lc-text-muted)]">
                      {selectedSeat.occupied
                        ? 'Public creator profile handle not yet published.'
                        : 'Available seat for Owner/governance appointment.'}
                    </span>
                  )}
                  <span className="text-[10px] text-[var(--lc-text-muted)]">Click anywhere outside to close</span>
                </div>
              </div>
            </div>
          ) : null}

          {/* Level 1: Permanent Owner */}
          <div className="flex flex-col items-center">
            <button
              type="button"
              data-leadership-node="true"
              onClick={() => handleToggleSeat(tree.owner)}
              className={`w-full max-w-xs rounded-2xl border-2 p-4 text-left transition ${
                selectedSeat?.id === tree.owner.id
                  ? 'border-amber-400 bg-amber-500/15 shadow-lg'
                  : 'border-amber-400/50 bg-[var(--lc-bg)] hover:border-amber-400'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase text-amber-300">
                <span className="inline-flex items-center gap-1">
                  <Crown className="h-3.5 w-3.5" /> Tier 1 • Permanent Owner
                </span>
                <span>Active</span>
              </div>
              <div className="flex items-center gap-2.5 mt-1.5">
                {tree.owner.avatarUrl && !ownerAvatarFailed ? (
                  <img
                    src={tree.owner.avatarUrl}
                    alt={tree.owner.displayName}
                    className="h-9 w-9 rounded-xl object-cover border border-amber-400/40 shrink-0"
                  />
                ) : null}
                <div className="min-w-0">
                  <p className="font-bold text-sm truncate">{tree.owner.displayName}</p>
                  <p className="text-[11px] text-[var(--lc-text-muted)] truncate">{tree.owner.roleTitle}</p>
                </div>
              </div>
            </button>

            <div className="h-6 w-0.5 bg-[#8B5CF6]/45" aria-hidden="true" />
            <div className="hidden md:block w-4/5 h-0.5 bg-[#8B5CF6]/35" aria-hidden="true" />
          </div>

          {/* Level 2: Dynamic Superadmin Slots */}
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-center text-[#C4A5FF]">
              Tier 2 • Ranked Superadmin Slots (1–{tree.superadminSlots.length})
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {tree.superadminSlots.map((slot) => {
                const isActive = selectedSeat?.id === slot.id
                return (
                  <button
                    key={slot.id}
                    type="button"
                    data-leadership-node="true"
                    onClick={() => handleToggleSeat(slot)}
                    className={`rounded-2xl p-3.5 text-left transition ${
                      slot.occupied
                        ? `border ${isActive ? 'border-[#8B5CF6] bg-[#7041A5]/20 shadow-md' : 'border-[#8B5CF6]/40 bg-[var(--lc-bg)] hover:border-[#8B5CF6]'}`
                        : `border border-dashed ${isActive ? 'border-[#C4A5FF] bg-[#7041A5]/10' : 'border-[var(--lc-border)] bg-[var(--lc-bg)]/50 hover:border-[#8B5CF6]/55 opacity-85'}`
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-bold uppercase">
                      <span className="text-[#C4A5FF] inline-flex items-center gap-1">
                        <Award className="h-3 w-3" /> Slot {slot.slotNumber}
                      </span>
                      <span className={slot.occupied ? 'text-emerald-300' : 'text-[var(--lc-text-muted)]'}>
                        {slot.occupied ? 'Filled' : 'Empty'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 mt-1.5">
                      {slot.avatarUrl ? (
                        <img
                          src={slot.avatarUrl}
                          alt={slot.displayName}
                          className="h-7 w-7 rounded-lg object-cover shrink-0 border border-[#8B5CF6]/40"
                        />
                      ) : null}
                      <div className="min-w-0">
                        <p className="font-bold text-xs truncate">{slot.displayName}</p>
                        <p className="text-[11px] text-[var(--lc-text-muted)] truncate">{slot.roleTitle}</p>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex flex-col items-center">
            <div className="h-5 w-0.5 bg-[#8B5CF6]/35" aria-hidden="true" />
          </div>

          {/* Level 3: Dynamic Admin & Steward Spots */}
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-center text-[var(--lc-text-muted)]">
              Tier 3 • Ministry Admins, Reviewers &amp; Open Steward Spots ({tree.adminSeats.length} Capacity)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {tree.adminSeats.map((adminSeat) => {
                const isActive = selectedSeat?.id === adminSeat.id
                return (
                  <button
                    key={adminSeat.id}
                    type="button"
                    data-leadership-node="true"
                    onClick={() => handleToggleSeat(adminSeat)}
                    className={`rounded-2xl p-3.5 text-left transition ${
                      adminSeat.occupied
                        ? `border ${isActive ? 'border-[#8B5CF6] bg-[#7041A5]/20 shadow-md' : 'border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6]'}`
                        : `border border-dashed ${isActive ? 'border-[#C4A5FF] bg-[#7041A5]/10' : 'border-[var(--lc-border)] bg-[var(--lc-bg)]/45 hover:border-[#8B5CF6]/55 opacity-80'}`
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-bold uppercase">
                      <span className="text-[#C4A5FF] inline-flex items-center gap-1">
                        <Shield className="h-3 w-3" /> {adminSeat.seatTitle}
                      </span>
                      <span className={adminSeat.occupied ? 'text-emerald-300' : 'text-[var(--lc-text-muted)]'}>
                        {adminSeat.occupied ? 'Active' : 'Empty'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      {adminSeat.avatarUrl ? (
                        <img
                          src={adminSeat.avatarUrl}
                          alt={adminSeat.displayName}
                          className="h-7 w-7 rounded-lg object-cover shrink-0 border border-[#8B5CF6]/40"
                        />
                      ) : null}
                      <div className="min-w-0">
                        <p className="font-bold text-xs truncate">{adminSeat.displayName}</p>
                        <p className="text-[11px] text-[var(--lc-text-muted)] truncate">{adminSeat.roleTitle}</p>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Website Rights & Licensing Note (Uses section, leaving AppShell's single global footer sticky at bottom) */}
      <section className="lc-card p-5 text-xs text-[var(--lc-text-muted)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Scale className="h-4 w-4 text-[#C4A5FF] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h3 className="font-bold uppercase tracking-wide text-[var(--lc-text)]">Website Rights</h3>
            <p className="leading-relaxed">{config.rightsStatement}</p>
          </div>
        </div>
        <Link
          to="/"
          className="shrink-0 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3.5 py-2 font-semibold text-[var(--lc-text)]"
        >
          Back to Home
        </Link>
      </section>

      {contactOwnerOpen && user && ownerContactTargetId ? (
        <ContactCreatorModal
          creatorId={ownerContactTargetId}
          creatorName={tree.owner.displayName}
          onClose={() => setContactOwnerOpen(false)}
        />
      ) : null}
    </div>
  )
}
