import { useState, type ComponentProps } from 'react'
import { itemImageFor, starterItemPresentationFor } from './item-images'
import type { InventoryItem } from './types'
import { CombatIcon } from './CombatIcon'
import { ribbonGlyphAtlas } from './ribbon-glyph-atlas'
import { indexRibbonSheets, ribbonCell, ribbonStone, type RibbonIdentity } from './ribbon-glyphs'

const cells = indexRibbonSheets(ribbonGlyphAtlas)

export function RibbonGlyph(props: ComponentProps<typeof CombatIcon> & RibbonIdentity) {
  const [failed, setFailed] = useState<string>()
  const cell = ribbonCell(cells, props)
  if (!cell || failed === cell.src) return <CombatIcon {...props} />

  const { size, priority } = props
  return <span className="ribbon-glyph" data-stone={ribbonStone(props)} aria-hidden="true"
    style={size === undefined ? undefined : { width: size, height: size }}>
    <span className="ribbon-glyph-face">
      <img key={cell.src} className="ribbon-glyph-art" src={cell.src} alt="" draggable={false}
        style={cell.style} loading={priority ? 'eager' : 'lazy'} onError={() => setFailed(cell.src)} />
    </span>
  </span>
}

// Вещь сохраняет иллюстрацию из инвентаря, включая пользовательскую.
// Приём от этой вещи отображается отдельно через RibbonGlyph.
export function RibbonItemArt({ item, size }: { item: InventoryItem; size?: number }) {
  const [failed, setFailed] = useState<string>()
  const image = itemImageFor(item)
  const position = item.imagePosition ?? (!item.image ? starterItemPresentationFor(item)?.imagePosition : undefined)
  const atlas = !item.imageCustom && image?.includes('item-atlas')
  return <span className="ribbon-glyph ribbon-item-art item-rarity-art" data-rarity={item.rarity} aria-hidden="true"
    style={size === undefined ? undefined : { width: size, height: size }}>
    {!image || image === failed ? item.name.slice(0, 1)
      : atlas ? <span className="item-atlas-crop" style={{ backgroundImage: `url("${image}")`, backgroundPosition: position ?? '0% 0%' }} />
      : <img src={image} alt="" draggable={false} style={{ objectPosition: item.imageCustom ? 'center' : position }}
          onError={() => setFailed(image)} />}
  </span>
}
