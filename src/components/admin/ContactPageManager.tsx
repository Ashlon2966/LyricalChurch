import { useState, type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  CheckCircle2,
  Crown,
  Eye,
  HeartHandshake,
  ImagePlus,
  Loader2,
  Lock,
  Palette,
  Save,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react'
import { ImageCropperModal } from '../media/ImageCropperModal'
import { AutoResizeTextarea } from '../ui/AutoResizeTextarea'
import {
  DEFAULT_CONTACT_SECTION_STYLE,
  buildLeadershipHierarchyTree,
  type ContactPageConfig,
  type ContactSectionVisualStyle,
  type LeadershipSpotInfo,
} from '../../lib/platformUiSettings'
import { uploadPlatformBrandingImage, type AdminUserRecord } from '../../services/adminStore'
import type { Profile, SuperadminSlot } from '../../types/database'

type SectionStyleKey = 'heroStyle' | 'storyStyle' | 'quoteStyle' | 'treeStyle'

const SECTION_STYLE_META: Array<{ key: SectionStyleKey; label: string; desc: string }> = [
  { key: 'heroStyle', label: 'Hero & Owner Header', desc: 'Top banner introducing LyricalChurch and the Owner card.' },
  { key: 'storyStyle', label: 'Why Built & Motto Box', desc: 'Vision story and core platform motto card.' },
  { key: 'quoteStyle', label: 'Guiding Verse & Quote Box', desc: 'Scripture / quote panel beside the story box.' },
  { key: 'treeStyle', label: 'Leadership Tree Container', desc: 'Interactive governance & admin hierarchy panel.' },
]

export function getContactSectionPresentationProps(style: ContactSectionVisualStyle) {
  if (!style || style.mode === 'default') {
    return {
      hasCustomBg: false,
      containerStyle: {} as Record<string, string>,
      imageStyle: {} as Record<string, string>,
      overlayStyle: {} as Record<string, string>,
      animClass: '',
    }
  }
  const shadowMap = {
    none: 'none',
    soft: '0 12px 32px rgba(10, 8, 22, 0.35)',
    glow: `0 0 36px ${style.borderColor}44`,
  }
  const containerStyle: Record<string, string> = {
    borderColor: style.borderColor,
    boxShadow: shadowMap[style.shadowLevel] || shadowMap.soft,
  }
  if (style.mode === 'solid') {
    containerStyle.background = style.solidColor
  } else if (style.mode === 'gradient') {
    containerStyle.background = style.gradientCss
  }
  const animClass =
    style.animation === 'fade'
      ? 'animate-[lcAnimFadeIn_0.65s_ease-out]'
      : style.animation === 'float'
        ? 'transition-transform duration-500 hover:-translate-y-0.5'
        : ''

  return {
    hasCustomBg: style.mode === 'image' && Boolean(style.imageUrl),
    containerStyle,
    imageStyle: {
      objectPosition: style.focalPoint,
      transform: `scale(${(style.scalePct || 100) / 100})`,
      filter: style.blurPx > 0 ? `blur(${style.blurPx}px)` : 'none',
    },
    overlayStyle: {
      backgroundColor: style.overlayColor,
      opacity: String(style.overlayOpacity ?? 0.55),
    },
    animClass,
  }
}

export function ContactPageManager({
  draft,
  onChange,
  ownerAccountProfile,
  isSuperAdmin,
  busy,
  users,
  slots,
  onSave,
}: {
  draft: ContactPageConfig
  onChange: (next: ContactPageConfig) => void
  ownerAccountProfile: Profile | null
  isSuperAdmin: boolean
  busy: boolean
  users: AdminUserRecord[]
  slots: SuperadminSlot[]
  onSave: () => Promise<void>
}) {
  const [activeSectionKey, setActiveSectionKey] = useState<SectionStyleKey>('heroStyle')
  const [previewOpen, setPreviewOpen] = useState(true)
  const [cropTarget, setCropTarget] = useState<{
    file: File
    kind: 'owner_contact' | 'section_bg' | 'seat_avatar'
    sectionKey?: SectionStyleKey
    seatId?: string
  } | null>(null)
  const [uploadingKey, setUploadingKey] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)

  const userById = new Map(users.map((u) => [u.profile.id, u]))
  const previewTree = buildLeadershipHierarchyTree({
    contactConfig: draft,
    occupiedSlots: slots.map((s) => {
      const m = s.user_id ? userById.get(s.user_id) : undefined
      return {
        slot_number: s.slot_number,
        user_id: s.user_id,
        display_name: m?.profile.display_name || '',
        username: m?.profile.username || '',
        role_title: m?.profile.role_title || '',
        church_name: m?.profile.church_name || '',
        bio: m?.profile.bio || '',
        avatar_url: m?.profile.avatar_url || '',
      }
    }),
    admins: users
      .filter((u) => u.roles.includes('admin') || u.roles.includes('moderator'))
      .map((u) => ({
        id: u.profile.id,
        display_name: u.profile.display_name || 'Admin',
        username: u.profile.username,
        role_title: u.profile.role_title,
        church_name: u.profile.church_name,
        bio: u.profile.bio,
        avatar_url: u.profile.avatar_url,
        role: u.roles.includes('admin') ? 'admin' : 'moderator',
      })),
    ownerProfile: ownerAccountProfile
      ? {
          display_name: ownerAccountProfile.display_name || ownerAccountProfile.full_name,
          username: ownerAccountProfile.username,
          role_title: ownerAccountProfile.role_title,
          church_name: ownerAccountProfile.church_name,
          bio: ownerAccountProfile.bio,
          avatar_url: ownerAccountProfile.avatar_url,
        }
      : null,
  })

  const activeStyle = draft[activeSectionKey] ?? DEFAULT_CONTACT_SECTION_STYLE

  const updateSectionStyle = (key: SectionStyleKey, patch: Partial<ContactSectionVisualStyle>) => {
    onChange({
      ...draft,
      [key]: { ...draft[key], ...patch },
    })
  }

  const upsertSeatOverride = (seat: LeadershipSpotInfo, patch: Partial<LeadershipSpotInfo>) => {
    const existing = draft.customSeats.find((s) => s.id === seat.id)
    const nextSeat: LeadershipSpotInfo = existing
      ? { ...existing, ...patch }
      : { ...seat, ...patch }
    const nextList = existing
      ? draft.customSeats.map((s) => (s.id === seat.id ? nextSeat : s))
      : [...draft.customSeats, nextSeat]
    onChange({ ...draft, customSeats: nextList })
  }

  const handleFilePick = (
    e: ChangeEvent<HTMLInputElement>,
    target: { kind: 'owner_contact' | 'section_bg' | 'seat_avatar'; sectionKey?: SectionStyleKey; seatId?: string }
  ) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setUploadError(null)
    setCropTarget({ file, ...target })
  }

  const handleApplyCrop = async (croppedFile: File) => {
    if (!cropTarget) return
    const target = cropTarget
    setCropTarget(null)
    setUploadingKey(target.kind)
    setUploadError(null)
    try {
      const folder = target.kind === 'seat_avatar' ? 'seats' : 'contact'
      const res = await uploadPlatformBrandingImage(croppedFile, folder)
      if (res.error || !res.url) {
        setUploadError(res.error || 'Upload failed.')
        return
      }
      if (target.kind === 'owner_contact') {
        onChange({ ...draft, ownerContactImageUrl: res.url })
      } else if (target.kind === 'section_bg' && target.sectionKey) {
        updateSectionStyle(target.sectionKey, { mode: 'image', imageUrl: res.url })
      } else if (target.kind === 'seat_avatar' && target.seatId) {
        const seatObj =
          [...previewTree.superadminSlots, ...previewTree.adminSeats].find((s) => s.id === target.seatId)
        if (seatObj) {
          upsertSeatOverride(seatObj, { avatarUrl: res.url })
        }
      }
    } finally {
      setUploadingKey(null)
    }
  }

  const allSlotsForEditor = [...previewTree.superadminSlots, ...previewTree.adminSeats]

  return (
    <div className="space-y-6 text-xs">
      {/* Header & Save */}
      <div className="lc-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-[#8B5CF6]/35">
        <div>
          <h2 className="text-base font-bold flex items-center gap-2">
            <HeartHandshake className="h-4 w-4 text-[#C4A5FF]" />
            Contact Page &amp; Leadership Tree Management
          </h2>
          <p className="text-[var(--lc-text-muted)]">
            Customize story blocks, independent section backgrounds/effects, Contact Page imagery, and preview /contact before saving.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPreviewOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 font-semibold"
          >
            <Eye className="h-3.5 w-3.5 text-[#C4A5FF]" />
            {previewOpen ? 'Hide Live Preview' : 'Show Live Preview'}
          </button>
          <Link
            to="/contact"
            className="rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 font-semibold"
          >
            Open /contact ↗
          </Link>
          {isSuperAdmin ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Publish Contact Page
            </button>
          ) : null}
        </div>
      </div>

      {uploadError ? (
        <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-red-300">
          {uploadError}
        </div>
      ) : null}

      {/* 3.2: Read-only Synced Owner Identity Source of Truth + Contact Portrait Override */}
      <div className="lc-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <Crown className="h-4 w-4 text-amber-300" />
              Permanent Owner Identity (Source of Truth: Profile Settings)
            </h3>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              Name, @username, account email, and account avatar are read automatically from the permanent Owner profile so identity never drifts out of sync.
            </p>
          </div>
          <Link
            to="/account?section=profile#profile"
            className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 text-[#C4A5FF] px-3 py-1.5 font-semibold"
          >
            Edit Owner Identity in Profile Settings
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4">
          <div className="md:col-span-5 flex items-center gap-3">
            {previewTree.owner.avatarUrl ? (
              <img
                src={previewTree.owner.avatarUrl}
                alt={previewTree.owner.displayName}
                className="h-14 w-14 rounded-2xl object-cover border border-amber-400/50 shrink-0"
              />
            ) : (
              <div className="h-14 w-14 rounded-2xl bg-[#7041A5]/25 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
                <User className="h-6 w-6" />
              </div>
            )}
            <div className="min-w-0 space-y-0.5">
              <p className="font-bold text-sm truncate flex items-center gap-1.5">
                {previewTree.owner.displayName}
                <Lock className="h-3 w-3 text-amber-300" />
              </p>
              <p className="text-[11px] text-[#C4A5FF] font-mono">
                {previewTree.owner.username ? `@${previewTree.owner.username}` : 'No @username published yet'}
              </p>
              <p className="text-[11px] text-[var(--lc-text-muted)] truncate">{previewTree.owner.roleTitle}</p>
            </div>
          </div>

          <div className="md:col-span-7 flex flex-wrap items-center justify-between gap-2 border-t md:border-t-0 md:border-l border-[var(--lc-border)] pt-3 md:pt-0 md:pl-4">
            <div>
              <p className="font-semibold">Contact Page Portrait Image (Optional Override)</p>
              <p className="text-[11px] text-[var(--lc-text-muted)]">
                {draft.ownerContactImageUrl
                  ? 'Using custom Contact Page portrait (account avatar remains unchanged).'
                  : 'Currently mirroring Owner account profile avatar automatically.'}
              </p>
            </div>
            {isSuperAdmin ? (
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] text-white px-3 py-1.5 font-semibold cursor-pointer">
                  {uploadingKey === 'owner_contact' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
                  Upload / Crop Contact Portrait
                  <input
                    type="file"
                    accept="image/png,image/webp,image/jpeg,image/avif"
                    disabled={busy || uploadingKey !== null}
                    onChange={(e) => handleFilePick(e, { kind: 'owner_contact' })}
                    className="hidden"
                  />
                </label>
                {draft.ownerContactImageUrl ? (
                  <button
                    type="button"
                    onClick={() => onChange({ ...draft, ownerContactImageUrl: '' })}
                    className="inline-flex items-center gap-1 rounded-xl border border-red-500/35 text-red-300 px-3 py-1.5 font-semibold hover:bg-red-500/10"
                  >
                    <Trash2 className="h-3 w-3" /> Use Account Avatar
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Story, Motto, Quote, Guidance & Rights Copy */}
      <div className="lc-card p-5 space-y-4">
        <h3 className="font-bold text-sm">Story, Motto, Verse Quote &amp; Rights Copy</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1 sm:col-span-2">
            <label className="font-semibold">Motto</label>
            <input
              type="text"
              disabled={!isSuperAdmin}
              value={draft.motto}
              onChange={(e) => onChange({ ...draft, motto: e.target.value })}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label className="font-semibold">Introductory Description</label>
            <AutoResizeTextarea
              minRows={2}
              disabled={!isSuperAdmin}
              value={draft.ownerDescription}
              onChange={(e) => onChange({ ...draft, ownerDescription: e.target.value })}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label className="font-semibold">Why LyricalChurch Was Built</label>
            <AutoResizeTextarea
              minRows={2}
              disabled={!isSuperAdmin}
              value={draft.whyBuilt}
              onChange={(e) => onChange({ ...draft, whyBuilt: e.target.value })}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
            />
          </div>
          <div className="space-y-1">
            <label className="font-semibold">Verse / Quote (Optional)</label>
            <input
              type="text"
              disabled={!isSuperAdmin}
              value={draft.ownerQuote}
              onChange={(e) => onChange({ ...draft, ownerQuote: e.target.value })}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="font-semibold">Contact Guidance Note</label>
            <input
              type="text"
              disabled={!isSuperAdmin}
              value={draft.contactEmailNote}
              onChange={(e) => onChange({ ...draft, contactEmailNote: e.target.value })}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label className="font-semibold">Website Rights &amp; Attribution Statement</label>
            <AutoResizeTextarea
              minRows={2}
              disabled={!isSuperAdmin}
              value={draft.rightsStatement}
              onChange={(e) => onChange({ ...draft, rightsStatement: e.target.value })}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
            />
          </div>
        </div>
      </div>

      {/* 3.7: Independent Per-Section Visual Customization */}
      <div className="lc-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <Palette className="h-4 w-4 text-[#C4A5FF]" />
              Independent Section Backgrounds &amp; Effects
            </h3>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              Each section box is customized independently — editing one never alters the others.
            </p>
          </div>
          <button
            type="button"
            disabled={!isSuperAdmin}
            onClick={() => updateSectionStyle(activeSectionKey, { ...DEFAULT_CONTACT_SECTION_STYLE })}
            className="rounded-xl border border-[var(--lc-border)] px-3 py-1.5 hover:border-[#8B5CF6]"
          >
            Reset Selected Section
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {SECTION_STYLE_META.map((sec) => (
            <button
              key={sec.key}
              type="button"
              onClick={() => setActiveSectionKey(sec.key)}
              className={`rounded-xl px-3 py-1.5 font-semibold border transition ${
                activeSectionKey === sec.key
                  ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                  : 'border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6]'
              }`}
            >
              {sec.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div className="space-y-1">
            <label className="font-semibold">Background Mode</label>
            <select
              disabled={!isSuperAdmin}
              value={activeStyle.mode}
              onChange={(e) =>
                updateSectionStyle(activeSectionKey, {
                  mode: e.target.value as ContactSectionVisualStyle['mode'],
                })
              }
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            >
              <option value="default">Theme Default</option>
              <option value="solid">Solid Color</option>
              <option value="gradient">Custom Gradient</option>
              <option value="image">Uploaded Image Backdrop</option>
            </select>
          </div>

          {activeStyle.mode === 'solid' ? (
            <div className="space-y-1">
              <label className="font-semibold">Solid Color</label>
              <input
                type="color"
                disabled={!isSuperAdmin}
                value={activeStyle.solidColor}
                onChange={(e) => updateSectionStyle(activeSectionKey, { solidColor: e.target.value })}
                className="h-9 w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-1"
              />
            </div>
          ) : activeStyle.mode === 'gradient' ? (
            <div className="space-y-1 sm:col-span-2">
              <label className="font-semibold">CSS Gradient</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={activeStyle.gradientCss}
                onChange={(e) => updateSectionStyle(activeSectionKey, { gradientCss: e.target.value })}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 font-mono"
              />
            </div>
          ) : activeStyle.mode === 'image' ? (
            <div className="space-y-1 sm:col-span-2">
              <label className="font-semibold">Section Image</label>
              <div className="flex gap-2">
                <input
                  type="url"
                  disabled={!isSuperAdmin}
                  value={activeStyle.imageUrl}
                  onChange={(e) => updateSectionStyle(activeSectionKey, { imageUrl: e.target.value })}
                  placeholder="https://... or upload cropped image"
                  className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
                <label className="inline-flex items-center gap-1 rounded-xl bg-[#7041A5] text-white px-3 py-2 font-semibold cursor-pointer shrink-0">
                  <ImagePlus className="h-3.5 w-3.5" />
                  Crop/Upload
                  <input
                    type="file"
                    accept="image/png,image/webp,image/jpeg,image/avif"
                    disabled={!isSuperAdmin || uploadingKey !== null}
                    onChange={(e) => handleFilePick(e, { kind: 'section_bg', sectionKey: activeSectionKey })}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          ) : null}

          <div className="space-y-1">
            <label className="font-semibold">Border Accent</label>
            <input
              type="color"
              disabled={!isSuperAdmin}
              value={activeStyle.borderColor}
              onChange={(e) => updateSectionStyle(activeSectionKey, { borderColor: e.target.value })}
              className="h-9 w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-1"
            />
          </div>

          <div className="space-y-1">
            <label className="font-semibold">Shadow &amp; Effect</label>
            <select
              disabled={!isSuperAdmin}
              value={activeStyle.shadowLevel}
              onChange={(e) =>
                updateSectionStyle(activeSectionKey, {
                  shadowLevel: e.target.value as ContactSectionVisualStyle['shadowLevel'],
                })
              }
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            >
              <option value="none">Flat (None)</option>
              <option value="soft">Soft Shadow</option>
              <option value="glow">Accent Glow</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="font-semibold">Animation</label>
            <select
              disabled={!isSuperAdmin}
              value={activeStyle.animation}
              onChange={(e) =>
                updateSectionStyle(activeSectionKey, {
                  animation: e.target.value as ContactSectionVisualStyle['animation'],
                })
              }
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            >
              <option value="none">None</option>
              <option value="fade">Gentle Fade-In</option>
              <option value="float">Subtle Hover Lift</option>
            </select>
          </div>

          {activeStyle.mode === 'image' ? (
            <>
              <div className="space-y-1">
                <label className="font-semibold">Focal Position</label>
                <select
                  disabled={!isSuperAdmin}
                  value={activeStyle.focalPoint}
                  onChange={(e) =>
                    updateSectionStyle(activeSectionKey, {
                      focalPoint: e.target.value as ContactSectionVisualStyle['focalPoint'],
                    })
                  }
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                >
                  <option value="center">Center</option>
                  <option value="top">Top</option>
                  <option value="bottom">Bottom</option>
                  <option value="left">Left</option>
                  <option value="right">Right</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-semibold">Scale ({activeStyle.scalePct}%)</label>
                <input
                  type="range"
                  min={100}
                  max={150}
                  value={activeStyle.scalePct}
                  onChange={(e) => updateSectionStyle(activeSectionKey, { scalePct: Number(e.target.value) })}
                  className="w-full accent-[#8B5CF6]"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold">Blur ({activeStyle.blurPx}px)</label>
                <input
                  type="range"
                  min={0}
                  max={20}
                  value={activeStyle.blurPx}
                  onChange={(e) => updateSectionStyle(activeSectionKey, { blurPx: Number(e.target.value) })}
                  className="w-full accent-[#8B5CF6]"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold">Overlay Opacity ({Math.round(activeStyle.overlayOpacity * 100)}%)</label>
                <input
                  type="range"
                  min={10}
                  max={90}
                  value={Math.round(activeStyle.overlayOpacity * 100)}
                  onChange={(e) =>
                    updateSectionStyle(activeSectionKey, { overlayOpacity: Number(e.target.value) / 100 })
                  }
                  className="w-full accent-[#8B5CF6]"
                />
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* 3.6: Leadership Tree Slot Imagery & Labels */}
      <div className="lc-card p-5 space-y-4">
        <div>
          <h3 className="font-bold text-sm">Leadership Tree Slot Imagery &amp; Descriptions</h3>
          <p className="text-[11px] text-[var(--lc-text-muted)]">
            Reuse profile pictures or upload separate Contact Page slot images without changing users&apos; own profile avatars.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {allSlotsForEditor.map((seat) => (
            <div key={seat.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 space-y-2.5">
              <div className="flex items-center gap-2.5">
                {seat.avatarUrl ? (
                  <img
                    src={seat.avatarUrl}
                    alt={seat.displayName}
                    className="h-10 w-10 rounded-xl object-cover border border-[#8B5CF6]/45 shrink-0"
                  />
                ) : (
                  <div className="h-10 w-10 rounded-xl bg-[#7041A5]/20 flex items-center justify-center text-[#C4A5FF] shrink-0">
                    <User className="h-4 w-4" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase text-[#C4A5FF]">{seat.seatTitle}</p>
                  <p className="font-bold truncate">{seat.displayName}</p>
                </div>
              </div>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={draft.customSeats.find((s) => s.id === seat.id)?.bio ?? seat.bio}
                onChange={(e) => upsertSeatOverride(seat, { bio: e.target.value })}
                placeholder="Seat bio / ministry description..."
                className="w-full rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2.5 py-1.5 text-[11px]"
              />
              {isSuperAdmin ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <label className="inline-flex items-center gap-1 rounded-lg bg-[#7041A5]/25 hover:bg-[#7041A5]/40 text-[#C4A5FF] px-2.5 py-1 text-[11px] font-semibold cursor-pointer">
                    <ImagePlus className="h-3 w-3" /> Upload / Crop Image
                    <input
                      type="file"
                      accept="image/png,image/webp,image/jpeg,image/avif"
                      onChange={(e) => handleFilePick(e, { kind: 'seat_avatar', seatId: seat.id })}
                      className="hidden"
                    />
                  </label>
                  {draft.customSeats.find((s) => s.id === seat.id)?.avatarUrl ? (
                    <button
                      type="button"
                      onClick={() => upsertSeatOverride(seat, { avatarUrl: '' })}
                      className="rounded-lg border border-red-500/35 text-red-300 px-2 py-1 text-[10px]"
                    >
                      Use Default Avatar
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      {/* Live Preview Before Publishing */}
      {previewOpen ? (
        <div className="lc-card p-5 space-y-4 border-[#8B5CF6]/45">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-[#C4A5FF]" />
              Live /contact Page Preview
            </h3>
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" /> Unsaved changes reflected live
            </span>
          </div>

          <div className="space-y-4 rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4">
            {(() => {
              const hp = getContactSectionPresentationProps(draft.heroStyle)
              return (
                <div
                  style={hp.containerStyle}
                  className={`relative overflow-hidden rounded-2xl border p-5 ${
                    draft.heroStyle.mode === 'default'
                      ? 'border-[#8B5CF6]/30 bg-gradient-to-br from-[#1B1230] via-[#171522] to-[#121118]'
                      : ''
                  }`}
                >
                  {hp.hasCustomBg ? (
                    <>
                      <img
                        src={draft.heroStyle.imageUrl}
                        alt=""
                        aria-hidden="true"
                        style={hp.imageStyle}
                        className="absolute inset-0 h-full w-full object-cover"
                      />
                      <div style={hp.overlayStyle} className="absolute inset-0" />
                    </>
                  ) : null}
                  <div className="relative z-10 flex flex-wrap items-center justify-between gap-4 text-white">
                    <div className="space-y-1 max-w-xl">
                      <p className="text-[10px] uppercase font-bold text-[#C4A5FF]">Hero Preview</p>
                      <h4 className="font-bold text-lg">{previewTree.owner.displayName}</h4>
                      <p className="text-xs text-zinc-200/90">{draft.ownerDescription}</p>
                    </div>
                    {previewTree.owner.avatarUrl ? (
                      <img
                        src={previewTree.owner.avatarUrl}
                        alt={previewTree.owner.displayName}
                        className="h-14 w-14 rounded-2xl object-cover border border-amber-400/50"
                      />
                    ) : null}
                  </div>
                </div>
              )
            })()}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(() => {
                const sp = getContactSectionPresentationProps(draft.storyStyle)
                return (
                  <div style={sp.containerStyle} className="relative overflow-hidden rounded-xl border border-[var(--lc-border)] p-4">
                    <p className="text-[10px] uppercase font-bold text-[#C4A5FF]">Why Built &amp; Motto</p>
                    <p className="text-xs text-[var(--lc-text-muted)] mt-1 line-clamp-3">{draft.whyBuilt}</p>
                  </div>
                )
              })()}
              {(() => {
                const qp = getContactSectionPresentationProps(draft.quoteStyle)
                return (
                  <div style={qp.containerStyle} className="relative overflow-hidden rounded-xl border border-[var(--lc-border)] p-4">
                    <p className="text-[10px] uppercase font-bold text-[#C4A5FF]">Quote</p>
                    <p className="text-xs italic mt-1">{draft.ownerQuote}</p>
                  </div>
                )
              })()}
            </div>

            {(() => {
              const tp = getContactSectionPresentationProps(draft.treeStyle)
              return (
                <div style={tp.containerStyle} className="relative overflow-hidden rounded-xl border border-[var(--lc-border)] p-4">
                  <p className="text-[10px] uppercase font-bold text-[#C4A5FF]">
                    Leadership Tree ({previewTree.superadminSlots.length} Superadmin Slots, {previewTree.adminSeats.length} Admin Seats)
                  </p>
                </div>
              )
            })()}
          </div>
        </div>
      ) : null}

      {cropTarget ? (
        <ImageCropperModal
          initialFile={cropTarget.file}
          initialAspect={cropTarget.kind === 'section_bg' ? 'landscape' : 'square'}
          lockAspect
          title={cropTarget.kind === 'section_bg' ? 'Crop Section Background (16:9)' : 'Crop Portrait Image (1:1)'}
          maxDimension={cropTarget.kind === 'section_bg' ? 1600 : 768}
          onCancel={() => setCropTarget(null)}
          onApply={(res) => {
            void handleApplyCrop(res.file)
          }}
        />
      ) : null}
    </div>
  )
}
