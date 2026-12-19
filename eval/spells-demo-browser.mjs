// Управление настоящей страницей в отдельном профиле и запись кадров Chromium.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { wait } from '../.agent-tasks/browser.mjs'

export function demoBrowser(page, dir) {
  const frames = []
  const capture = process.argv.includes('--record')
  const hover = (x, y) => page.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  async function find(name, selector = 'button') {
    const pick = (name, selector) => {
      const shown = Array.from(document.querySelectorAll(selector)).filter(el => !el.disabled && el.getBoundingClientRect().width > 0)
      const labels = el => [el.innerText, el.title, el.ariaLabel]
      const el = shown.find(b => labels(b).some(v => v?.trim() === name)) ?? shown.find(b => labels(b).some(v => v?.includes(name)))
      if (!el) return false
      el.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      const box = el.getBoundingClientRect()
      return [box.x + box.width / 2, box.y + box.height / 2]
    }
    await page.waitFor(pick, {args: [name, selector], label: name, timeoutMs: 20000})
    const [x, y] = await page.evaluate(pick, name, selector)
    await hover(x, y)
    await wait(150)
    for (const type of ['mousePressed', 'mouseReleased']) {
      await page.command('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
    }
    await wait(300)
  }
  async function snap(name) {
    await wait(450)
    await page.screenshot(resolve(dir, name + '.png'), { fullPage: false })
    console.log(name)
    return page.evaluate(() => document.body.innerText)
  }
  async function start() {
    if (!capture) return
    page.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      void page.command('Page.screencastFrameAck', { sessionId }).catch(() => {})
      if (frames.length && metadata.timestamp - frames.at(-1) < .04) return
      writeFileSync(resolve(dir, frames.length + '.jpg'), Buffer.from(data, 'base64'))
      frames.push(metadata.timestamp)
    })
    await page.command('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 1600, maxHeight: 960 })
  }
  async function finish(filename) {
    if (!capture) return
    await page.command('Page.stopScreencast')
    if (frames.length < 2) throw new Error('В записи недостаточно кадров')
    const timeline = frames.map((t, i) => 'file ' + i + '.jpg\nduration ' + (i === frames.length - 1 ? .08 : Math.max(.001, frames[i + 1] - t)).toFixed(6))
    writeFileSync(resolve(dir, 'demo.ffconcat'), 'ffconcat version 1.0\n' + timeline.join('\n') + '\n')
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-i', 'demo.ffconcat', '-an', '-vf', 'fps=24', '-c:v', 'libx264', '-threads', '3', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', filename], { cwd: dir, windowsHide: true })
  }
  return { hover, find, snap, start, finish }
}
