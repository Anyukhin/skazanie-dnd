import { useEffect, useRef, type ReactNode } from 'react'

export function FateDialog({ scene, title, onCancel, children }: {
  scene: 'road' | 'fallen' | 'down' | 'ending' | 'defeat'
  title: string
  onCancel: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = ref.current!
    element.showModal()
    element.querySelector<HTMLElement>('.fate-content')?.focus({ preventScroll: true })
    return () => element.close()
  }, [])
  return <dialog ref={ref} className={`fate-view fate-view-${scene}`} aria-label={title}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); onCancel() }}>
    <section className="fate-content" tabIndex={-1}>{children}</section>
  </dialog>
}
