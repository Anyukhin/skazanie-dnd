import { useEffect, useRef, useState } from 'react'
import { Check, ImagePlus, RotateCcw, X } from 'lucide-react'
import { customImageKey, prepareCustomImage, type PreparedCustomImage } from './custom-images'
import './custom-image-picker.css'

/**
 * Своя картинка (этап В5): выбрать файл → предпросмотр на месте картинки →
 * «Поставить» или «Отмена»; «Вернуть прежнюю», когда своя уже стоит. Отказ
 * сервера или браузера — строкой у кнопок, а не общим тостом.
 *
 * Предпросмотр рисует родитель: `onPreview` отдаёт ему адрес выбранного файла
 * (или `null`), и он показывает его там, где стоит портрет или картинка вещи.
 */
export function CustomImagePicker({ label, hasCustom, disabled = false, compact = false, onPreview, onUpload, onReset }: {
  label: string
  hasCustom: boolean
  disabled?: boolean
  compact?: boolean
  onPreview: (url: string | null) => void
  onUpload: (blob: Blob, key: string) => Promise<void>
  onReset: (key: string) => Promise<void>
}) {
  const input = useRef<HTMLInputElement>(null)
  const [prepared, setPrepared] = useState<PreparedCustomImage | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Итог своего действия помнит, к какому состоянию он относится: если другой
  // игрок или ведущий потом сменит картинку, старое «поставлена» не висит.
  const [done, setDone] = useState<{ text: string; custom: boolean } | null>(null)

  // При потере ответа следующий клик повторяет тот же запрос.
  const retryKey = useRef<string | null>(null)
  const operation = useRef(0)
  const previewRef = useRef(onPreview)
  previewRef.current = onPreview

  useEffect(() => () => { if (prepared) URL.revokeObjectURL(prepared.previewUrl) }, [prepared])
  // Ушли с вещи или закрыли лист — предпросмотр не должен остаться висеть.
  useEffect(() => () => {
    operation.current += 1
    previewRef.current(null)
  }, [])

  const clear = () => {
    retryKey.current = null
    setPrepared(null)
    onPreview(null)
  }

  const choose = async (file?: File) => {
    if (input.current) input.current.value = ''
    if (!file) return
    retryKey.current = null
    const request = ++operation.current
    setBusy(true)
    setError('')
    setDone(null)
    try {
      const next = await prepareCustomImage(file)
      if (request !== operation.current) {
        URL.revokeObjectURL(next.previewUrl)
        return
      }
      setPrepared(next)
      onPreview(next.previewUrl)
    } catch (reason) {
      if (request !== operation.current) return
      clear()
      setError(reason instanceof Error ? reason.message : 'Файл не подошёл')
    } finally {
      if (request === operation.current) setBusy(false)
    }
  }

  const run = async (action: (key: string) => Promise<void>, success: string, custom: boolean) => {
    const request = ++operation.current
    setBusy(true)
    setError('')
    setDone(null)
    try {
      retryKey.current ??= customImageKey()
      await action(retryKey.current)
      if (request !== operation.current) return
      clear()
      setDone({ text: success, custom })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Сервер не принял картинку')
    } finally {
      setBusy(false)
    }
  }

  return <div className={`custom-image-picker${compact ? ' compact' : ''}`}>
    <input ref={input} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { void choose(event.target.files?.[0]) }} />
    <div className="custom-image-picker-actions">
      {prepared ? <>
        <button type="button" className="primary game-action is-primary is-compact" disabled={busy || disabled} onClick={() => { void run((key) => onUpload(prepared.blob, key), 'Картинку видит весь отряд.', true) }}><Check size={14} />{busy ? 'Отправляем…' : 'Поставить'}</button>
        <button className="game-action is-compact" type="button" disabled={busy} onClick={clear}><X size={14} />Отмена</button>
      </> : <>
        <button className="game-action is-compact" type="button" disabled={busy || disabled} onClick={() => input.current?.click()}><ImagePlus size={14} />{label}</button>
        {hasCustom && <button className="game-action is-compact" type="button" disabled={busy || disabled} onClick={() => { void run(onReset, 'Возвращена прежняя картинка.', false) }}><RotateCcw size={14} />Вернуть прежнюю</button>}
      </>}
    </div>
    {prepared && !error && <p className="custom-image-picker-note" role="status">Предпросмотр {prepared.width}×{prepared.height}. После загрузки увидит весь отряд.</p>}
    {error && <p className="custom-image-picker-error" role="alert">{error}</p>}
    {!error && !prepared && done?.custom === hasCustom && <p className="custom-image-picker-note" role="status">{done.text}</p>}
  </div>
}
