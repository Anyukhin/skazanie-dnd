import { useRef, type ButtonHTMLAttributes } from 'react'

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'onDoubleClick'> & {
  available: number
  quantity: number
  select: (count:number) => void
  takeOne: () => void
}

/** Оба щелчка относятся к одной вещи. Панель не отправляет весь отмеченный набор. */
export function LootItemButton({ available, quantity, select, takeOne, title, ...props }: Props) {
  const prior = useRef(0)
  return <button {...props} type="button" aria-pressed={quantity>0} aria-keyshortcuts="Shift+Enter"
    title={[title,'Двойной щелчок или Shift + Enter — забрать одну штуку'].filter(Boolean).join('\n')}
    onClick={event=>{
      if(event.detail>1)return
      prior.current=quantity
      select(quantity>0?0:available)
    }}
    onDoubleClick={event=>{
      if(event.button!==0||props.disabled||available<1)return
      event.preventDefault()
      // Если команда будет отклонена, останется выбор до первого щелчка.
      select(Math.min(prior.current,available))
      takeOne()
    }}
    onKeyDown={event=>{
      if(event.key!=='Enter'||!event.shiftKey)return
      event.preventDefault()
      if(!event.repeat && !props.disabled && available>0)takeOne()
    }}/>
}
