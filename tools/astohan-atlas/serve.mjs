// После сборки и проверки всех карт для работы достаточно каталога site.
import { createServer } from 'node:http'
import { readFile, realpath } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { spawn } from 'node:child_process'

const host = '127.0.0.1'
const port = 18847
const url = 'http://' + host + ':' + port + '/'
const site = await realpath(join(import.meta.dirname, 'site'))
// Только при первой проверке сборки. Из рабочего дерева доступны лишь публичные ресурсы графики.
const publicAssets = process.argv[2] === '--assets' ? await realpath(resolve(process.argv[3])) : null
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
    const path = req.url.split('?')[0].slice(1) || 'index.html'
    const type = mime[extname(path)]
    if (!type || !/^(?:index\.html|atlas\.json|(?:app|assets)\/[a-zA-Z0-9._/-]+)$/.test(path) || path.includes('..')) throw Error()
    const asset = path.startsWith('assets/') && publicAssets
    const data = await getFile(asset || site, asset ? path.slice(7) : path)
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': asset || path.startsWith('assets/') ? 'private, max-age=3600' : 'no-store' })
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
    const page = await fetch(url, { redirect: 'error' }).catch(() => null)
    if (page?.ok && (await page.text()).includes('id="astohan-atlas"')) return openBrowser()
  }
  throw error
})
server.listen(port, host, () => { console.log(url); openBrowser() })
