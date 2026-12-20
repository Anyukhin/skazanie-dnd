import {createRoot} from 'react-dom/client'
import {WorldGraphicsSettings} from '../../src/WorldGraphicsSettings'

export function mountSettings(node:HTMLElement){
  const root=createRoot(node)
  root.render(<WorldGraphicsSettings/>)
}
