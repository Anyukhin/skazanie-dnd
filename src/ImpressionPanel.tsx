import type { CombatAction, Scene } from './types'

export function ImpressionPanel({ impressions, ready, choose }: {
  impressions: NonNullable<Scene['impressions']>
  ready: (action: CombatAction) => boolean
  choose: (action: CombatAction) => void
}) {
  return <section className="truce-panel" aria-label="На месте действия">
    {impressions.map(item => <section key={item.id}>
      <strong>{item.label}{item.recognized && ' · иллюзия'}</strong>
      {item.detail && <p>{item.detail}</p>}
      {item.check && <p role="status">Расследование · {item.check.total} · {item.check.success ? 'Успех' : 'Неудача'}</p>}
      {item.actions.map(option => {
        const action: CombatAction = { ...option, category: 'common' }
        return <button className="game-action is-compact" key={action.id} type="button" disabled={!ready(action)}
          title={action.description} onClick={() => choose(action)}>{action.name}</button>
      })}
    </section>)}
  </section>
}
