/**
 * Обломанные стены развалин — общий профиль для 2D- и 3D-доски (образец
 * владельца — «разрушенная крепость»).
 *
 * Развалины узнаются по теме, месту, этажу и подписи зоны — тем же словам,
 * по которым 3D-доска ставит руинные арки и углы. Высота обломка — шум по
 * координате вдоль линии стены: соседние рёбра одной стены сходятся без
 * ступеньки, а кадр от прогона к прогону одинаков. Ниже `min` стена не
 * опускается: правила видят на ребре стену, и рисунок не обещает прохода.
 * Только представление — рёбра карты и их правила не меняются.
 */

export const RUIN_CONTEXT = /ruin|руин|развалин|разрушен|заброшен/u

/** `parts` — уступов на ребро, `wavelength` — длина волны высоты в клетках. */
export const RUINED_WALL = { min: .4, parts: 3, jitter: .07, wavelength: 2.6, rubble: 2 } as const

/** Детерминированный шум 0–1 по целым координатам. */
export function ruinNoise(x: number, y: number, salt = 0) {
  const value = Math.sin(x * 127.1 + y * 311.7 + salt * 74.7) * 43758.5453
  return value - Math.floor(value)
}

function smoothNoise(t: number, salt: number) {
  const base = Math.floor(t), fraction = t - base
  const blend = fraction * fraction * (3 - 2 * fraction)
  return ruinNoise(base, salt, 91) * (1 - blend) + ruinNoise(base + 1, salt, 91) * blend
}

/** Координата вдоль линии стены и номер линии для ребра. Ребро «s» лежит вдоль x, «e» — вдоль y. */
export function ruinedWallLine(edge: { x: number; y: number; dir: string }) {
  return edge.dir === 's'
    ? { along: edge.x, line: edge.y + .5 }
    : { along: edge.y, line: edge.x + 1000.5 }
}

/** Высота обломка в долях целой стены в точке `along` линии `line`. */
export function ruinedWallShare(along: number, line: number, part = 0): number {
  const wave = smoothNoise(along / RUINED_WALL.wavelength, line)
  const jag = (ruinNoise(Math.floor(along * RUINED_WALL.parts), line, 93 + part) - .5) * 2 * RUINED_WALL.jitter
  return Math.max(RUINED_WALL.min, Math.min(1, RUINED_WALL.min + (1 - RUINED_WALL.min) * wave + jag))
}
