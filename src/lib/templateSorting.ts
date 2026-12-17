import type { Template } from '../types/database.ts'

export type TemplateSortMode = 'newest' | 'oldest' | 'title_asc' | 'title_desc' | 'slides_desc'
export type TemplateScopeFilter = 'all' | 'mine' | 'featured' | 'platform'

export function filterAndSortTemplates(
  templates: Template[],
  options: {
    query?: string
    category?: string
    scope?: TemplateScopeFilter
    sort?: TemplateSortMode
    userId?: string | null
  } = {}
): Template[] {
  const q = (options.query ?? '').trim().toLowerCase()
  const cat = options.category ?? 'All'
  const scope = options.scope ?? 'all'
  const sort = options.sort ?? 'newest'
  const userId = options.userId ?? null

  const filtered = templates.filter((tpl) => {
    if (cat !== 'All' && tpl.category !== cat) return false
    if (scope === 'mine' && (!userId || tpl.creator_id !== userId)) return false
    if (scope === 'featured' && !tpl.is_featured) return false
    if (
      scope === 'platform' &&
      Boolean(tpl.creator_id) &&
      !tpl.is_platform_approved &&
      !(Array.isArray(tpl.tags) && tpl.tags.some((t) => t.startsWith('seed-override:')))
    ) {
      return false
    }
    if (!q) return true
    return (
      tpl.title.toLowerCase().includes(q) ||
      tpl.category.toLowerCase().includes(q) ||
      (tpl.description || '').toLowerCase().includes(q)
    )
  })

  const timeValue = (tpl: Template): number => {
    const raw = tpl.updated_at || tpl.created_at || ''
    const ms = Date.parse(raw)
    return Number.isNaN(ms) ? 0 : ms
  }

  return [...filtered].sort((a, b) => {
    if (sort === 'title_asc') {
      const cmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
      return cmp !== 0 ? cmp : timeValue(b) - timeValue(a)
    }
    if (sort === 'title_desc') {
      const cmp = b.title.localeCompare(a.title, undefined, { sensitivity: 'base' })
      return cmp !== 0 ? cmp : timeValue(b) - timeValue(a)
    }
    if (sort === 'oldest') {
      const diff = timeValue(a) - timeValue(b)
      return diff !== 0 ? diff : a.title.localeCompare(b.title)
    }
    if (sort === 'slides_desc') {
      const diff = (b.slide_count || 0) - (a.slide_count || 0)
      return diff !== 0 ? diff : a.title.localeCompare(b.title)
    }
    // newest (time descending)
    const diff = timeValue(b) - timeValue(a)
    return diff !== 0 ? diff : a.title.localeCompare(b.title)
  })
}
