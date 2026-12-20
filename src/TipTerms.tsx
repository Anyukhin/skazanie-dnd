import { tipTerms } from './hud-tip-model'
import './hud-tip-guide.css'

export function TipTerms({ text, costKind }: { text: string; costKind?: string }) {
  const terms = tipTerms(text, costKind)
  if (!terms.length) return null
  return <div className="hud-tip-guide">{terms.map(({ title, body }) =>
    <details key={title}><summary>{title}</summary><p>{body}</p></details>
  )}</div>
}
