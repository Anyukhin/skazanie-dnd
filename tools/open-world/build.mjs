import {build} from 'vite'
import {existsSync} from 'node:fs'
import {copyFile,readFile,writeFile,readdir} from 'node:fs/promises'
import {blenderReplacements} from '../../vite.replacements.mjs'
import {resolve} from 'node:path'
const game=process.argv.includes('--game')
const gameDir=process.argv.includes('--staged')?'../../tmp/open-world/integration/dist':'../../dist'
const root=import.meta.dirname, outDir=resolve(root,game?gameDir+'/tools/open-world':process.argv.includes('--mittlayd')?'../../tmp/open-world/mitt/site':'../../tmp/open-world/site')
const archive=resolve(outDir,'../before-storm')
const compare=!game&&existsSync(resolve(archive,'index.html'))
const {define}=blenderReplacements('game').config()
await build({configFile:false,root,base:game?'/tools/open-world/':'/',publicDir:false,envDir:false,define:{...define,__STORM_COMPARE__:JSON.stringify(compare)},
 build:{outDir,rollupOptions:{input:game?resolve(root,'index.html'):[resolve(root,'index.html'),resolve(root,'cellar.html')]},assetsDir:'app',emptyOutDir:false,chunkSizeWarningLimit:3200}})
// Снимок хранится отдельно от игры. Хеши ресурсов позволяют открыть обе версии на одном порту.
if(compare){
 const old=await readFile(resolve(archive,'index.html'),'utf8')
 for(const entry of await readdir(resolve(archive,'app'))){
  if(/^[\w-]+\.(?:glb|js|css)$/.test(entry))await copyFile(resolve(archive,'app',entry),resolve(outDir,'app',entry))
 }
 await writeFile(resolve(outDir,'app/before.html'),old.replace('<title>','<title>До · ').replace('<nav>',`<nav><a style="color:#ffe8b9;background:#21180fec;border:1px solid #bd935c;padding:7px 12px;text-decoration:none" href="/">Показать после</a>`))
}
