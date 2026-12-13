// Отдаём только статические файлы автономной прогулки.
import { createServer } from 'node:http'
import { readFile, realpath } from 'node:fs/promises'
import { extname, join, sep } from 'node:path'
import { spawn } from 'node:child_process'

const host = '127.0.0.1'
const port = 18849
const url = 'http://' + host + ':' + port + '/'
const site = await realpath(join(import.meta.dirname, 'site'))
const mime = { '.json': 'application/json', '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html',
  '.glb': 'model/gltf-binary', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.jpg': 'image/jpeg' }
async function getFile(root, key) {
  const absolute = await realpath(join(root, key))
  if (!absolute.startsWith(root + sep)) throw Error()
  return readFile(absolute)
}
const server = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  try {
    if (req.headers.host !== host + ':' + port || !['HEAD', 'GET'].includes(req.method)) throw Error()
    if (!req.url.startsWith('/')) throw Error()
    const request = req.url.split('?')[0].slice(1)
    // Сохранённые ссылки на предварительный просмотр открывают текущую сборку.
    const path = !request || request === 'app/preview.html' ? 'index.html' : request
    const type = mime[extname(path)]
    if (!type || !/^(?:index\.html|app\/maps\.json|app\/[\w-]+\.(?:js|css|woff2)|assets\/[a-zA-Z0-9._/-]+)$/.test(path) || path.includes('..')) throw Error()
    const data = await getFile(site, path)
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': path.startsWith('assets/') ? 'private, max-age=3600' : 'no-store' })
    res.end(req.method === 'HEAD' ? undefined : data)
  } catch {
    res.writeHead(404).end()
  }
})
function openBrowser() {
  if (process.argv.includes('--open')) spawn('explorer.exe', [url], { windowsHide: true, stdio: 'ignore' }).unref()
}
server.on('error', async error => {
  if (error.code === 'EADDRINUSE') {
    const page = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(2500) }).catch(() => null)
    if (page?.ok && (await page.text()).includes('id="walk-maps"')) return openBrowser()
  }
  throw error
})
server.listen(port, host, () => { console.log(url); openBrowser() })
