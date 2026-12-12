import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import assert from 'node:assert/strict'

// Записываем видимое окно Chrome с подсказками. Время рендера каждого
// кадра не влияет на шаг физики, управление только мышью и клавиатурой.
export function recorder(output, name, page, key, state, advance) {
  const encoder = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'image2pipe', '-framerate', '20', '-vcodec', 'mjpeg', '-i', 'pipe:0',
    '-an', '-c:v', 'libx264', '-crf', '17', '-preset', 'fast', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', join(output, name)], { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] })
  const finished = once(encoder, 'exit')
  let frames = 0
  async function shoot(count, controls = [], dx = 0, dy = 0) {
    for (const code of controls) await key(code, true)
    const mouse = (type, x, y, buttons) => page.command('Input.dispatchMouseEvent', { type, x, y, buttons, button: 'left' })
    if (dx || dy) {
      await mouse('mouseMoved', 640, 360, 0)
      await mouse('mousePressed', 640, 360, 1)
    }
    for (let i = 1; i <= count; i++) {
      if (dx || dy) {
        const t = i / count, u = t * t * (3 - 2 * t)
        await mouse('mouseMoved', 640 + Math.round(dx * u), 360 + Math.round(dy * u), 1)
      }
      await advance(1)
      const { data } = await page.command('Page.captureScreenshot', { format: 'jpeg', quality: 95, fromSurface: true })
      if (!encoder.stdin.write(Buffer.from(data, 'base64'))) await once(encoder.stdin, 'drain')
      frames++
    }
    if (dx || dy) await mouse('mouseReleased', 640 + dx, 360 + dy, 0)
    for (const code of controls) await key(code, false)
    const s = await state()
    console.log(frames, s.room, s.x.toFixed(2), s.z.toFixed(2))
  }
  async function finish() {
    encoder.stdin.end()
    assert.equal((await finished)[0], 0)
  }
  return { shoot, finish }
}

export async function movie(output, page, key, state, drag, advance) {
  const { shoot, finish } = recorder(output, 'walk.mp4', page, key, state, advance)
  async function press(code) { await key(code, true); await key(code, false) }
  try {
    await shoot(13)
    await shoot(20, ['KeyW', 'KeyA'])
    await shoot(51, ['KeyW'])
    await press('KeyE')
    await shoot(46, [], 52, -18)
    await press('KeyR')
    // Второй план. Двумя проходами показываем направление распахивания.
    await key('KeyD', true)
    await advance(8)
    await key('KeyD', false)
    await key('KeyS', true)
    await advance(16)
    await key('KeyS', false)
    await drag(628)
    await shoot(8)
    await press('KeyE')
    await shoot(15)
    assert.equal((await state()).doors[2], false)
    await press('KeyE')
    await shoot(12)
    await shoot(44, ['KeyW'])
    await shoot(31, [], -628)
    assert.equal((await state()).room, 'Входная галерея')
    await press('KeyE')
    await shoot(14)
    await press('KeyE')
    await shoot(12)
    assert.ok((await state()).leaves[2][0] > 1.56)
    await shoot(44, ['KeyW'])
    await shoot(11)
    assert.equal((await state()).room, 'Королевская галерея')
    // Третий план. Путь от ворот к гавани.
    await press('KeyR')
    await drag(628, -45)
    await key('KeyW', true)
    await advance(8)
    await shoot(34)
    await shoot(65, ['ShiftLeft'])
    await key('KeyW', false)
    assert.ok((await state()).z > 21)
    await shoot(25, [], -207)
    await shoot(29, [], 351)
    await shoot(20, [], -144, 14)
    await shoot(61, ['KeyW', 'ShiftLeft'])
    await shoot(25, [], -46)
    assert.ok((await state()).z > 29)
  } finally { await finish() }
}
