import fs from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const BIBLE_PDF_STREAM_FILES: Record<string, string> = {
  '/api/bible-pdf/povitr-pustok': 'public/bible/pdfs/povitr-pustok.pdf',
  '/api/bible-pdf/the-holy-bible': 'public/bible/pdfs/the-holy-bible.pdf',
}

function attachBiblePdfStreamMiddleware(
  middlewares: { use: (fn: (req: { url?: string; method?: string; headers: Record<string, string | string[] | undefined> }, res: { statusCode: number; setHeader: (k: string, v: string | number) => void; end: (data?: unknown) => void }, next: () => void) => void) => void }
) {
  middlewares.use((req, res, next) => {
    const cleanUrl = (req.url || '').split('?')[0]
    const relPath = BIBLE_PDF_STREAM_FILES[cleanUrl]
    if (!relPath || (req.method !== 'GET' && req.method !== 'HEAD')) {
      next()
      return
    }
    const absPath = path.resolve(process.cwd(), relPath)
    if (!fs.existsSync(absPath)) {
      res.statusCode = 404
      res.end('PDF not found')
      return
    }
    const stat = fs.statSync(absPath)
    const total = stat.size
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : ''

    // Serve as application/octet-stream + Range 206 so browser download extensions never hijack the PDF stream
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Disposition', 'inline')
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')

    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
      if (!m) {
        res.statusCode = 416
        res.setHeader('Content-Range', `bytes */${total}`)
        res.end()
        return
      }
      const start = m[1] ? Number(m[1]) : 0
      const end = m[2] ? Math.min(total - 1, Number(m[2])) : Math.min(total - 1, start + 262143)
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
        res.statusCode = 416
        res.setHeader('Content-Range', `bytes */${total}`)
        res.end()
        return
      }
      res.statusCode = 206
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`)
      res.setHeader('Content-Length', end - start + 1)
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      fs.createReadStream(absPath, { start, end }).pipe(res as unknown as NodeJS.WritableStream)
      return
    }

    res.statusCode = 200
    res.setHeader('Content-Length', total)
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    fs.createReadStream(absPath).pipe(res as unknown as NodeJS.WritableStream)
  })
}

function biblePdfStreamPlugin(): Plugin {
  return {
    name: 'lyricalchurch-bible-pdf-stream',
    configureServer(server) {
      attachBiblePdfStreamMiddleware(server.middlewares)
    },
    configurePreviewServer(server) {
      attachBiblePdfStreamMiddleware(server.middlewares)
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), biblePdfStreamPlugin()],
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/pdfjs-dist')) return 'vendor-pdfjs'
          if (id.includes('node_modules/jspdf') || id.includes('node_modules/html2canvas')) return 'vendor-pdf-export'
          if (id.includes('node_modules/jszip')) return 'vendor-zip'
          if (id.includes('node_modules/@supabase')) return 'vendor-supabase'
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom') || id.includes('node_modules/react-router')) {
            return 'vendor-react'
          }
          return undefined
        },
      },
    },
  },
})
