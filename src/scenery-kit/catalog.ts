export type SceneryAnchor = 'floor' | 'wall' | 'surface'
export type SceneryGroup = 'home' | 'market' | 'journey' | 'wilds' | 'wall' | 'table'

function entry(label: string, group: SceneryGroup, width: number, depth: number, height: number) {
  const anchor: SceneryAnchor = group === 'wall' ? 'wall' : group === 'table' ? 'surface' : 'floor'
  return { label, group, anchor, width, depth, height, variants: 2 } as const
}

/** Габариты по внешним точкам обоих вариантов в клетках. Перед смотрит вдоль +Z. */
export const SCENERY_KIT = {
  writingDesk: entry('Стол писца', 'home', 1.16, .64, .54),
  textileRack: entry('Стойка суконщика', 'home', 1.24, .52, 1.28),
  stoneSeat: entry('Садовая скамья', 'home', 1.2, .5, .52),
  flowerUrn: entry('Вазон с цветами', 'home', .76, .76, .94),
  fruitStall: entry('Фруктовая лавка', 'market', 1.8, 1.1, 1.98),
  potteryStand: entry('Гончарный развал', 'market', 1.12, .68, 1.08),
  forgeStock: entry('Запасы кузнеца', 'market', .9, .74, .6),
  ropeBales: entry('Тюки каравана', 'market', 1.02, .78, .76),
  campKettle: entry('Походная кухня', 'journey', .96, .96, 1.16),
  bedroll: entry('Дорожная постель', 'journey', .74, 1.46, .32),
  brokenWheel: entry('Сломанное колесо', 'journey', 1.14, .74, .78),
  charredBeams: entry('Обгоревшие балки', 'journey', 1.04, .76, .56),
  mossColumn: entry('Замшелая колонна', 'wilds', .86, .86, 1.08),
  forestRoots: entry('Корни старого дерева', 'wilds', 1.24, 1.04, .62),
  reedBed: entry('Заросли рогоза', 'wilds', .92, .82, 1.02),
  caveFungi: entry('Пещерные грибы', 'wilds', .8, .72, .6),
  lanternBracket: entry('Фонарь на подвесе', 'wall', .32, .48, .74),
  guildSign: entry('Вывеска ремесленника', 'wall', .22, .9, .84),
  herbRail: entry('Связки трав', 'wall', .92, .26, .64),
  wovenHanging: entry('Тканое панно', 'wall', .96, .16, 1.24),
  writingSet: entry('Письменный прибор', 'table', .64, .4, .36),
  breadBoard: entry('Доска с хлебом', 'table', .62, .36, .2),
  spiceJars: entry('Баночки пряностей', 'table', .52, .34, .28),
  starGlobe: entry('Небесная сфера', 'table', .46, .46, .6),
} as const

export type SceneryKind = keyof typeof SCENERY_KIT
