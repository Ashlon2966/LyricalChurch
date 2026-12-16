import { useEffect, useState } from 'react'
import { Briefcase, ExternalLink, Globe, Loader2, Mail, Phone, Share2, Video, X } from 'lucide-react'
import { fetchPublicCreatorContacts, isValidHttpUrl } from '../../services/communityStore'
import type { PublicCreatorContactView } from '../../types/database'

export function ContactCreatorModal({
  creatorId,
  creatorName,
  onClose,
}: {
  creatorId: string
  creatorName: string
  onClose: () => void
}) {
  const [contacts, setContacts] = useState<PublicCreatorContactView | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    fetchPublicCreatorContacts(creatorId)
      .then((res) => {
        if (active) setContacts(res)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [creatorId])

  const hasPhone = Boolean(contacts?.phone_number)
  const hasEmail = Boolean(contacts?.contact_email)
  const hasLinkedin = Boolean(contacts?.linkedin_url && isValidHttpUrl(contacts.linkedin_url))
  const hasWebsite = Boolean(contacts?.website_url && isValidHttpUrl(contacts.website_url))
  const hasInstagram = Boolean(contacts?.instagram_url && isValidHttpUrl(contacts.instagram_url))
  const hasYoutube = Boolean(contacts?.youtube_url && isValidHttpUrl(contacts.youtube_url))
  const validOtherLinks = (contacts?.other_links ?? []).filter(
    (l) => l.isPublic !== false && l.url && isValidHttpUrl(l.url)
  )

  const hasAny =
    hasPhone || hasEmail || hasLinkedin || hasWebsite || hasInstagram || hasYoutube || validOtherLinks.length > 0

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="lc-card max-w-md w-full p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-bold text-base">Contact {creatorName}</h2>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              Only contact details explicitly published by this creator are shown.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close contact dialog" className="p-1">
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--lc-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin text-[#C4A5FF]" />
            Loading contact methods...
          </div>
        ) : !hasAny ? (
          <div className="rounded-xl border border-dashed border-[var(--lc-border)] py-8 px-4 text-center text-xs text-[var(--lc-text-muted)]">
            No contact information found.
          </div>
        ) : (
          <div className="space-y-2.5 text-xs">
            {hasPhone && contacts?.phone_number ? (
              <a
                href={`tel:${(contacts.phone_country_code || '') + contacts.phone_number.replace(/[^0-9+]/g, '')}`}
                className="flex items-center justify-between rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] px-3.5 py-2.5 transition"
              >
                <span className="inline-flex items-center gap-2.5 font-medium">
                  <Phone className="h-4 w-4 text-[#C4A5FF]" />
                  <span>
                    {contacts.phone_country_code ? `${contacts.phone_country_code} ` : ''}
                    {contacts.phone_number}
                  </span>
                </span>
                <span className="text-[11px] text-[#C4A5FF]">Call</span>
              </a>
            ) : null}

            {hasEmail && contacts?.contact_email ? (
              <a
                href={`mailto:${contacts.contact_email}`}
                className="flex items-center justify-between rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] px-3.5 py-2.5 transition"
              >
                <span className="inline-flex items-center gap-2.5 font-medium break-all">
                  <Mail className="h-4 w-4 text-[#C4A5FF] shrink-0" />
                  <span>{contacts.contact_email}</span>
                </span>
                <span className="text-[11px] text-[#C4A5FF] shrink-0">Email</span>
              </a>
            ) : null}

            {hasWebsite && contacts?.website_url ? (
              <a
                href={contacts.website_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] px-3.5 py-2.5 transition"
              >
                <span className="inline-flex items-center gap-2.5 font-medium truncate">
                  <Globe className="h-4 w-4 text-[#C4A5FF] shrink-0" />
                  <span className="truncate">{contacts.website_url}</span>
                </span>
                <ExternalLink className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              </a>
            ) : null}

            {hasLinkedin && contacts?.linkedin_url ? (
              <a
                href={contacts.linkedin_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] px-3.5 py-2.5 transition"
              >
                <span className="inline-flex items-center gap-2.5 font-medium truncate">
                  <Briefcase className="h-4 w-4 text-[#C4A5FF] shrink-0" />
                  <span>LinkedIn Profile</span>
                </span>
                <ExternalLink className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              </a>
            ) : null}

            {hasInstagram && contacts?.instagram_url ? (
              <a
                href={contacts.instagram_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] px-3.5 py-2.5 transition"
              >
                <span className="inline-flex items-center gap-2.5 font-medium truncate">
                  <Share2 className="h-4 w-4 text-[#C4A5FF] shrink-0" />
                  <span>Instagram</span>
                </span>
                <ExternalLink className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              </a>
            ) : null}

            {hasYoutube && contacts?.youtube_url ? (
              <a
                href={contacts.youtube_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] px-3.5 py-2.5 transition"
              >
                <span className="inline-flex items-center gap-2.5 font-medium truncate">
                  <Video className="h-4 w-4 text-[#C4A5FF] shrink-0" />
                  <span>YouTube Channel</span>
                </span>
                <ExternalLink className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              </a>
            ) : null}

            {validOtherLinks.map((link, idx) => (
              <a
                key={`${link.url}-${idx}`}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] px-3.5 py-2.5 transition"
              >
                <span className="inline-flex items-center gap-2.5 font-medium truncate">
                  <Globe className="h-4 w-4 text-[#C4A5FF] shrink-0" />
                  <span className="truncate">{link.label || link.url}</span>
                </span>
                <ExternalLink className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
