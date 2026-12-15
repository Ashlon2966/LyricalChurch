import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function formatShortDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

export const DEFAULT_MINISTRIES = [
  {
    type: 'song',
    name: 'Song Ministry',
    description: 'Worship songs, lyrics, chords, arrangements, and service setlists.',
    color: '#7041A5',
  },
  {
    type: 'dance',
    name: 'Dance Ministry',
    description: 'Dance presentations, choreography references, and performance schedules.',
    color: '#8B5CF6',
  },
  {
    type: 'media',
    name: 'Media Ministry',
    description: 'Projection slides, visual backgrounds, announcements, and templates.',
    color: '#6D28D9',
  },
  {
    type: 'music',
    name: 'Music Ministry',
    description: 'Musical keys, instrument arrangements, chord sheets, and band rosters.',
    color: '#9333EA',
  },
  {
    type: 'youth',
    name: 'Youth Ministry',
    description: 'Youth worship nights, retreats, and energetic praise collections.',
    color: '#7C3AED',
  },
  {
    type: 'prayer_adoration',
    name: 'Prayer & Adoration',
    description: 'Adoration songs, scripture slides, and reflective prayer decks.',
    color: '#5B21B6',
  },
  {
    type: 'liturgy_service',
    name: 'Liturgy & Service',
    description: 'Holy Mass songs, service order, readings, and congregational responses.',
    color: '#4C1D95',
  },
  {
    type: 'event_management',
    name: 'Event Management',
    description: 'Retreats, conferences, seasonal celebrations, and special worship events.',
    color: '#8B5CF6',
  },
] as const

export const WORSHIP_OCCASIONS = [
  'Sunday Worship',
  'Holy Mass',
  'Adoration',
  'Eucharistic Celebration',
  'Praise and Worship',
  'Prayer Meeting',
  'Youth Retreat',
  'Youth Gathering',
  'Retreat',
  'Healing Service',
  'Christmas',
  'Easter',
  'Good Friday',
  'Passion Service',
  'Wedding',
  'Funeral',
  'Evening Worship',
  'Chill Worship',
  'Night Prayer',
  'Outdoor Worship',
] as const
