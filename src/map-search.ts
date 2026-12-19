const normalize = (text: string) => text.toLowerCase().replaceAll('ё', 'е').trim()

export function mapMatch(query: string, ...words: (string | undefined)[]) {
  const text = normalize(words.join(' '))
  return normalize(query).split(/\s+/u).every(word => text.includes(word))
}

export function mapBearing(dx: number, dz: number) {
  if (!dx && !dz) return 'На месте'
  const octant = Math.round(Math.atan2(dx, -dz) * 4 / Math.PI)
  return ['Север', 'Северо-восток', 'Восток', 'Юго-восток', 'Юг', 'Юго-запад', 'Запад', 'Северо-запад'][(octant + 8) % 8]
}
