import { hideTitle, type AmbushView } from './ambush'
import { RibbonGlyph } from './RibbonGlyph'
import './ambush.css'

// В ленте нужен сам button: она дополняет его горячими клавишами и перетаскиванием.
export function hideActionTile(view: AmbushView, hidden: boolean, blocked: boolean, reason: string | undefined, hide: () => void) {
  const name = hidden ? 'Скрыт' : 'Спрятаться'
  const title = hideTitle(view, hidden, reason)
  return <button key="hide" type="button" className="action-tile feature-action hide-action"
    data-hidden={hidden} aria-label={name} aria-keyshortcuts="C"
    title={title} disabled={hidden || blocked || !!reason} onClick={hide}>
    <RibbonGlyph id="hide" kind="action" hint={name} />
    <strong>{name}</strong><i className="action-cost action">действие</i>
  </button>
}
