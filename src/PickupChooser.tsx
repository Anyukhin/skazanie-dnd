import { useEffect, useRef } from 'react'
import type { PickupChoice } from './pickup-choices'
import './pickup-chooser.css'

export function PickupChooser({ choices, pick, close, distance, actionSpent }: {
  choices: PickupChoice[]
  pick: (choice: PickupChoice) => void
  close: () => void
  distance: (feet: number) => string
  actionSpent: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog ref={dialog} className="pickup-chooser" aria-label="Подобрать"
    onCancel={close} onClick={event => { if (event.target === event.currentTarget) close() }}>
    <strong>Подобрать</strong>
    {choices.map(choice => <button key={choice.instanceId} type="button" data-instance-id={choice.instanceId}
      disabled={actionSpent && choice.cost === 'action'} onClick={() => pick(choice)}>
      {choice.name}
      <small>{[choice.feet == null ? '' : distance(choice.feet),
        choice.cost === 'action' ? 'действие' : choice.cost ? 'взаимодействие' : ''].filter(Boolean).join(' · ')}</small>
    </button>)}
    <button type="button" onClick={close}>Отмена · Esc</button>
  </dialog>
}
