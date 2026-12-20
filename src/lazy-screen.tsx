import { lazy, type ComponentType } from 'react'

// Старая вкладка после обновления сервера может запросить уже снятый файл.
// Отказ загрузки одного раздела не должен сбрасывать всю игровую сессию.
export function LoadFailure() {
  return <div className="modal-backdrop">
    <div className="modal" role="alert">
      <p>Не удалось загрузить раздел. Проверьте соединение и обновите страницу.</p>
      <button type="button" className="primary game-action is-primary" onClick={() => location.reload()}>Обновить страницу</button>
    </div>
  </div>
}

export function lazyScreen<Props>(load: () => Promise<ComponentType<Props>>) {
  return lazy(async (): Promise<{ default: ComponentType<Props> }> => {
    try { return { default: await load() } }
    catch { return { default: LoadFailure } }
  })
}
