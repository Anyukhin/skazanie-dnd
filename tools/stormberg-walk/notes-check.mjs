// node tools/stormberg-walk/notes-check.mjs [каталог снимков]
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { build } from 'vite'
import { withBrowser } from '../../.agent-tasks/browser.mjs'

const shots = process.argv[2]
const view = { id: 'astohan-stormberg', name: 'Штормберг', x: 11.51, z: 8.29, yaw: -6.999999, pitch: .31, zoom: 2.26 }
const other = { ...view, id: 'astohan-test', name: 'Лесная тропа', yaw: 1.57 }
const text = 'У окна нужна тень\n<script>alert(1)</script>'
const [bundle] = await build({
  configFile: false, envDir: false, publicDir: false, root: import.meta.dirname, logLevel: 'error',
  build: { write: false, lib: { entry: join(import.meta.dirname, 'notes.ts'), formats: ['es'] } },
})
const module = bundle.output.find(asset => asset.type === 'chunk').code
const styles = bundle.output.find(asset => asset.fileName.endsWith('.css')).source
const action = await readFile(join(import.meta.dirname, '../../src/action-buttons.css'), 'utf8')
const server = createServer((req, res) => {
  if (req.url === '/notes.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(module)
  res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' }).end(`<!doctype html>
    <style>body{--f-serif:Georgia,serif;background:#563d26}${action}${styles}</style>
    <button id="open">Заметки</button>
    <script type="module">
    import {createNotes} from '/notes.js'
    if (location.search) indexedDB.open = () => { throw Error() }
    const canvas = document.createElement('canvas')
    canvas.width = 360; canvas.height = 203
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#95622f'
    ctx.fillRect(0,0,360,203)
    ctx.fillStyle = '#e9c074'
    ctx.fillRect(147,50,66,103)
    window.view = ${JSON.stringify(view)}
    const notes = createNotes({
      pause: paused => window.paused = paused,
      capture: () => window.view,
      snapshot: async () => canvas.toDataURL('image/jpeg'),
      go: async point => { if (window.fail) throw Error(); window.view = point },
    })
    document.querySelector('#open').onclick = notes.toggle
    window.confirm = () => true
    HTMLAnchorElement.prototype.click = async function () {
      window.file = await (await fetch(this.href)).text()
    }
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => window.copy = text } })
    </script>`)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const url = 'http://127.0.0.1:' + server.address().port + '/'
try {
  await withBrowser({ pageCount: 1 }, async ({ pages: [page] }) => {
    const errors = []
    page.on('Runtime.exceptionThrown', e => errors.push(e.exceptionDetails.text))
    async function open() {
      await page.click('#open')
      await page.waitFor('window.paused && !document.querySelector("#ws-text").readOnly')
      assert.equal(await page.evaluate('document.activeElement.id'), 'ws-text')
    }
    async function save(content) {
      await page.type('#ws-text', content)
      await page.click('#ws-save')
      await page.waitFor('!document.querySelector("#ws-notes").inert')
    }
    await page.navigate(url)
    await open()
    await save(text)
    assert.equal(await page.evaluate('document.querySelector("#ws-list article > p").textContent'), text)
    await page.navigate(url)
    await page.evaluate(v => { window.view = v }, other)
    await open()
    await page.waitForSelector('#ws-list article img')
    await save('Тропа пересекает корни.')
    assert.equal(await page.evaluate('document.querySelectorAll("article").length'), 2)
    if (shots) await page.screenshot(join(shots, 'journal.png'))
    await page.type('#ws-search', 'ШТОРМ')
    assert.equal(await page.evaluate('document.querySelectorAll("article").length'), 1)
    await page.click('.ws-edit')
    await save(text + '!')
    await page.click('#ws-copy')
    assert.ok((await page.evaluate('window.copy')).includes('yaw = -6.999999'))
    await page.click('#ws-json')
    await page.waitFor('window.file')
    const data = JSON.parse(await page.evaluate('window.file'))
    assert.deepEqual(data.map(n => n.view), [view, other])
    assert.equal(data[0].text, text + '!')
    await page.click('#ws-html')
    await page.waitFor('window.file.startsWith("<!")')
    assert.deepEqual(await page.evaluate(() => {
      const doc = new DOMParser().parseFromString(window.file, 'text/html')
      return [doc.scripts.length, doc.images.length, doc.querySelector('p').textContent]
    }), [0, 2, text + '!'])
    await page.evaluate('window.fail = true')
    await page.click('.ws-go')
    await page.waitFor('document.querySelector("#ws-status").textContent.includes("Не удалось")')
    await page.evaluate('window.fail = false')
    await page.click('.ws-go')
    assert.deepEqual(await page.evaluate('window.view'), view)
    assert.equal(await page.evaluate('window.paused'), false)
    await open()
    await page.click('.ws-delete')
    await page.waitFor('document.querySelectorAll("article").length === 1')
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (note) {
        const request = put.call(this, note)
        this.transaction.abort()
        return request
      }
    })
    await save('Черновик')
    assert.equal(await page.evaluate('document.querySelector("#ws-text").value'), 'Черновик')
    await page.navigate(url)
    await open()
    assert.equal(await page.evaluate('document.querySelectorAll("article").length'), 1)
    assert.equal(await page.evaluate('document.querySelector("article > p").textContent'), text + '!')
    await page.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await page.waitFor('!window.paused')
    await page.command('Emulation.setDeviceMetricsOverride', { width: 360, height: 730, deviceScaleFactor: 1, mobile: false })
    await page.navigate(url + '?denied')
    await open()
    await page.waitForSelector('#ws-warning')
    await save('Временная запись')
    await page.click('#ws-close')
    await open()
    await page.waitForSelector('#ws-list article')
    if (shots) await page.screenshot(join(shots, 'temporary.png'))
    assert.ok(await page.evaluate('document.querySelector("#ws-notes").scrollWidth <= innerWidth'))
    assert.deepEqual(errors, [])
    console.log('Заметки прогулки проверены.')
  })
} finally {
  server.close()
}
