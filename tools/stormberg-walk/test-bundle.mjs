import { readFile, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'

/** Проверяем другую сборку в тестовом Chrome, не перезаписывая работающую
 * страницу. Графика остаётся общей. Перехват ограничен HTML и сборкой Vite. */
export async function testBundle(page, folder) {
  const root = await realpath(join(folder, 'site'))
  const address = 'http://127.0.0.1:18849/'
  const types = { html: 'text/html;charset=utf-8', js: 'text/javascript', css: 'text/css', json: 'application/json', glb: 'model/gltf-binary', woff2: 'font/woff2' }
  const policy = (await fetch(address, { method:'HEAD' })).headers.get('content-security-policy')
  if (!policy) throw Error('Для проверки нужен запущенный локальный сервер прогулки')
  page.on('Fetch.requestPaused', async ({ requestId, request }) => {
    try {
      const file = new URL(request.url).pathname.slice(1)
      const key = !file || file === 'app/preview.html' ? 'index.html' : file
      if (!/^(index\.html|app\/[\w-]+\.(js|css|json|woff2|glb))$/.test(key)) throw Error('Неизвестный путь')
      const path = await realpath(join(root, key))
      if (!path.startsWith(root + sep)) throw Error('Ресурс вне сборки')
      const body = await readFile(path, 'base64')
      await page.command('Fetch.fulfillRequest', { requestId, responseCode:200, body, responseHeaders:[
        { name:'Content-Type', value:types[key.split('.').at(-1)] },
        { name:'Content-Security-Policy', value:policy },
        { name:'X-Content-Type-Options', value:'nosniff' },
        { name:'Cross-Origin-Resource-Policy', value:'same-origin' },
        { name:'Cache-Control', value:'no-store' },
      ] })
    } catch {
      await page.command('Fetch.failRequest', { requestId, errorReason:'Failed' }).catch(() => {})
    }
  })
  await page.command('Fetch.enable', { patterns:[{urlPattern:address}, {urlPattern:address + 'app/*'}] })
}
