export type View = { id: string; name: string; x: number; z: number; yaw: number; pitch: number; zoom: number; level?: number }
export type Note = { key: string; created: string; view: View; text: string; image: string }

// Один снимок на запись. Успех запроса ещё не означает, что транзакция поместилась на диске.
export async function openJournal() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('astohan-walk-notes', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('notes', { keyPath: 'key' })
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  db.onversionchange = () => db.close()
  function transaction<T>(mode: IDBTransactionMode, apply: (store: IDBObjectStore) => IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction('notes', mode)
      tx.onabort = () => reject(tx.error)
      const request = apply(tx.objectStore('notes'))
      tx.oncomplete = () => resolve(request.result)
    })
  }
  return {
    all: (): Promise<Note[]> => transaction('readonly', store => store.getAll()),
    save: (note: Note) => transaction('readwrite', store => store.put(note)),
    remove: (key: string) => transaction('readwrite', store => store.delete(key)),
  }
}

export function coordinates(view: View) {
  const { x, z, yaw, pitch, zoom } = view
  const degrees = 180 / Math.PI
  const bearing = ((Math.round(yaw * degrees) % 360) + 360) % 360
  return [
    ...(view.level === undefined ? [] : ['Ярус ' + (view.level + 1)]),
    `X ${x.toFixed(2)}   Z ${z.toFixed(2)}   •   Камера ${zoom.toFixed(2)} кл.`,
    `Азимут ${bearing}°   •   Наклон ${(pitch * degrees).toFixed(1)}°`,
  ]
}

function details(note: Note) {
  const { x, z, yaw, pitch, zoom } = note.view
  const floor = note.view.level === undefined ? '' : 'Ярус ' + (note.view.level + 1) + '\n'
  return floor + `X = ${x}, Z = ${z}, расстояние = ${zoom} кл.\nyaw = ${yaw} рад, pitch = ${pitch} рад\n${note.created}`
}

export function markdown(notes: Note[]) {
  // Текст замечания остаётся блоком кода, включая возможную разметку и ссылки.
  return notes.map(note => `## ${note.view.name} (${note.view.id})\n${details(note)}\n\n    ${note.text.replace(/\r\n?|\n/g, '\n    ')}`).join('\n\n')
}

export function illustrated(notes: Note[]) {
  const root = document.createElement('main')
  for (const note of notes) {
    const row = document.createElement('article')
    const title = document.createElement('h2')
    title.textContent = `${note.view.name} (${note.view.id})`
    const meta = document.createElement('small')
    meta.textContent = details(note)
    const body = document.createElement('p')
    body.textContent = note.text
    if (note.image) {
      const img = new Image()
      img.src = note.image
      img.alt = 'Вид с места заметки'
      row.append(img)
    }
    row.append(title, meta, body)
    root.append(row)
  }
  return `<!doctype html><html lang="ru"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Асстоханские равнины — заметки</title>
<style>body{max-width:980px;margin:auto;padding:2vw;font:18px/1.45 Georgia,serif;color:#382611}
article{display:flow-root;padding:1em 0;border-top:1px solid #bc9561;break-inside:avoid;overflow-wrap:anywhere}
h2{font-size:21px;margin:0}small,p{white-space:pre-wrap}img{float:right;max-width:100%;margin:0 0 1em 1em}
@media(max-width:720px){img{float:none;margin-left:0}}</style>
<h1>Асстоханские равнины — заметки</h1>${root.outerHTML}</html>`
}
