#!/usr/bin/env node
/**
 * Временные портреты врагов — детерминированная заглушка без модели.
 *
 * Запись бестиария SRD 5.2.1 обязана указывать локальный портрет
 * (`tools/audit-content-presentation.mjs`, тест `content-presentation`), а
 * платная и модельная генерация картинок для этой записи не разрешена
 * владельцем. Пока настоящего портрета нет, инструмент рисует силуэт простыми
 * фигурами по сиду из имени файла: тот же запуск — тот же PNG байт в байт.
 *
 * Чужие портреты под новое существо не подставляются. Заменить заглушку —
 * положить настоящий файл с тем же именем и перерегистрировать хеш:
 *   node tools/register-asset-rights.mjs enemies/giant-crocodile.png
 *
 * Запуск: node tools/generate-placeholder-enemy-portraits.mjs [--force]
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { encodePng } from './png-codec.mjs'

const SIDE = 512
const OUTPUT = fileURLToPath(new URL('../public/assets/enemies/', import.meta.url))

/** Р29: гигантский крокодил — «Морской змей» Озера Двух Отражений. */
const KEYS = Object.freeze(['giant-crocodile'])

const PALETTES = Object.freeze({
  // Тёмная вода, тина, шкура, светлое брюхо.
  'giant-crocodile': ['#0f1a1b', '#24453f', '#4f6b3c', '#c9c08a'],
})

function rgb(value) {
  const hex = value.slice(1)
  return [Number.parseInt(hex.slice(0, 2), 16), Number.parseInt(hex.slice(2, 4), 16), Number.parseInt(hex.slice(4, 6), 16), 255]
}

function hash32(value) {
  return Number.parseInt(createHash('sha256').update(value).digest('hex').slice(0, 8), 16) >>> 0
}

function canvas(key) {
  const data = new Uint8Array(SIDE * SIDE * 4)
  const colors = PALETTES[key].map(rgb)
  let seed = hash32(key)
  const random = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5
    return (seed >>> 0) / 0xffffffff
  }
  for (let y = 0; y < SIDE; y += 1) {
    for (let x = 0; x < SIDE; x += 1) {
      const radial = Math.min(1, Math.hypot(x - 256, y - 256) / 360)
      // Рябь воды: полосы по синусу поверх шума.
      const ripple = Math.sin((y + Math.sin(x / 37) * 9) / 11) * 6
      const noise = Math.floor((random() - .5) * 24)
      const index = (y * SIDE + x) * 4
      for (let channel = 0; channel < 3; channel += 1) {
        const base = colors[0][channel] * (1 - radial * .4) + (y > 300 ? colors[1][channel] * .25 : 0)
        data[index + channel] = Math.max(0, Math.min(255, base + ripple + noise))
      }
      data[index + 3] = 255
    }
  }
  return { width: SIDE, height: SIDE, data, colors, random }
}

function blend(image, x, y, color, alpha = 1) {
  const ix = Math.round(x); const iy = Math.round(y)
  if (ix < 0 || iy < 0 || ix >= SIDE || iy >= SIDE) return
  const at = (iy * SIDE + ix) * 4
  for (let channel = 0; channel < 3; channel += 1) image.data[at + channel] = Math.round(image.data[at + channel] * (1 - alpha) + color[channel] * alpha)
}

function ellipse(image, cx, cy, rx, ry, color, alpha = 1) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y += 1) for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x += 1) {
    const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2
    if (d <= 1) blend(image, x, y, color, alpha * Math.min(1, (1 - d) * 6))
  }
}

function circle(image, cx, cy, radius, color, alpha = 1) {
  ellipse(image, cx, cy, radius, radius, color, alpha)
}

function line(image, x1, y1, x2, y2, width, color, alpha = 1) {
  const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1))
  for (let step = 0; step <= steps; step += 1) {
    const at = step / Math.max(1, steps)
    circle(image, x1 + (x2 - x1) * at, y1 + (y2 - y1) * at, width / 2, color, alpha)
  }
}

/** Крокодил в профиль над водой: морда влево, хвост изгибом вправо. */
function crocodile(image) {
  const [, dark, skin, belly] = image.colors
  // Хвост: сужающаяся дуга.
  for (let step = 0; step <= 60; step += 1) {
    const t = step / 60
    const x = 330 + t * 140
    const y = 285 - Math.sin(t * Math.PI) * 55 + t * 20
    circle(image, x, y, 34 * (1 - t) + 5, skin)
    if (step % 6 === 0) circle(image, x, y - 30 * (1 - t) - 4, 7 * (1 - t) + 2, dark)
  }
  // Лапы.
  for (const [x, lean] of [[200, -14], [250, 10], [320, -10], [360, 12]]) {
    line(image, x, 300, x + lean, 352, 20, dark)
    ellipse(image, x + lean + 8, 356, 16, 7, dark)
  }
  // Тело и брюхо.
  ellipse(image, 270, 285, 118, 50, skin)
  ellipse(image, 268, 312, 100, 20, belly, .55)
  // Голова и длинная морда.
  ellipse(image, 150, 262, 48, 34, skin)
  ellipse(image, 88, 270, 66, 17, skin)
  ellipse(image, 88, 283, 62, 9, belly, .5)
  line(image, 34, 276, 140, 278, 3, dark, .9)
  for (let x = 44; x <= 128; x += 12) line(image, x, 271, x + 3, 281, 4, belly)
  // Глаз и ноздря.
  circle(image, 158, 240, 11, dark)
  circle(image, 160, 238, 6, rgb('#d6a63a'))
  circle(image, 161, 238, 2.5, rgb('#101010'))
  circle(image, 34, 262, 5, dark)
  // Гребень на спине.
  for (let x = 180; x <= 360; x += 15) circle(image, x, 238 + Math.abs(x - 270) * .08, 8, dark)
  // Чешуя пятнами.
  for (let index = 0; index < 140; index += 1) {
    const x = 170 + image.random() * 200
    const y = 255 + image.random() * 50
    circle(image, x, y, 3 + image.random() * 3, dark, .35)
  }
  // Кромка воды поверх лап.
  for (let x = 0; x < SIDE; x += 1) {
    const y = 330 + Math.sin(x / 23) * 4
    for (let dy = 0; dy < 6; dy += 1) blend(image, x, y + dy, rgb('#8fb3a8'), .25)
  }
}

const DRAW = Object.freeze({ 'giant-crocodile': crocodile })

mkdirSync(OUTPUT, { recursive: true })
const written = []
for (const key of KEYS) {
  const file = `${OUTPUT}${key}.png`
  if (existsSync(file) && !process.argv.includes('--force')) continue
  const image = canvas(key)
  DRAW[key](image)
  writeFileSync(file, encodePng({ width: image.width, height: image.height, data: image.data }))
  written.push(`enemies/${key}.png`)
}
process.stdout.write(`${JSON.stringify({ written, directory: OUTPUT }, null, 2)}\n`)
