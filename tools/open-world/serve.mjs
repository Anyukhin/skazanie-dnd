import {blenderReplacements} from '../../vite.replacements.mjs'
import {createServer} from 'node:http'
import {realpath,readFile} from 'node:fs/promises'
import {resolve,sep,extname} from 'node:path'
const host='127.0.0.1', port=process.argv.includes('--mittlayd')?18964:18945
const site=await realpath(resolve(import.meta.dirname,process.argv.includes('--mittlayd')?'../../tmp/open-world/mitt/site':'../../tmp/open-world/site'))
const assets=await realpath(resolve(import.meta.dirname,'../../public/assets'))
const types={'.html':'text/html; charset=utf-8','.json':'application/json','.js':'text/javascript','.css':'text/css','.ogg':'audio/ogg','.mp3':'audio/mpeg','.wav':'audio/wav','.glb':'model/gltf-binary','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.woff2':'font/woff2','.svg':'image/svg+xml','.ktx2':'image/ktx2'}
let model
blenderReplacements('game').configureServer({middlewares:{use:handler=>{model=handler}}})
createServer(async(req,res)=>{
 try{
 if(req.headers.host!==host+':'+port||!['GET','HEAD'].includes(req.method))throw Error()
 const url=decodeURIComponent(req.url.split('?')[0])
 const path=url==='/'?'/index.html':url
 if(!/^\/(?:(?:index|cellar)\.html|records\.json|(?:app|assets)\/[\w.\/-]+)$/.test(path)||path.includes('..')||!types[extname(path)])throw Error()
 if(path.startsWith('/assets/models/blender/'))return model(req,res,()=>res.writeHead(404).end())
 const asset=path.startsWith('/assets/'),root=asset?assets:site
 const file=await realpath(resolve(root,path.slice(asset?8:1)))
 if(!file.startsWith(root+sep))throw Error()
 const data=await readFile(file)
 res.writeHead(200,{'Content-Type':types[extname(path)],'Cache-Control':asset?'private,max-age=3600':'no-store','Content-Security-Policy':"default-src 'self'; connect-src 'self' blob:; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",'X-Content-Type-Options':'nosniff'})
 res.end(req.method==='HEAD'?undefined:data)
 }catch{res.writeHead(404).end()}
}).listen(port,host,()=>console.log('http://'+host+':'+port+'/'))
