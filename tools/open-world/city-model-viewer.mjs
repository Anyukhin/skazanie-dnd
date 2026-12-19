// Модели и текстуры встраиваются в compare.html. Никаких внешних запросов.
import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'

const {models,textures}=window.catalog
const $=q=>document.querySelector(q)
const canvas=$('canvas'),status=$('#status'),select=$('select')
const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true})
renderer.toneMapping=T.ACESFilmicToneMapping
renderer.toneMappingExposure=1.08
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFSoftShadowMap
renderer.setPixelRatio(Math.min(2,devicePixelRatio))
const scenes=[0,1].map(()=>{
  const s=new T.Scene(),sun=new T.DirectionalLight(0xffe2b2,2.4)
  sun.position.set(-4,7,3)
  sun.castShadow=true
  sun.shadow.mapSize.set(1024,1024)
  Object.assign(sun.shadow.camera,{left:-1,right:1,top:1,bottom:-1,near:1,far:16})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias=.006
  const ground=new T.Mesh(new T.PlaneGeometry(10,10),new T.ShadowMaterial({opacity:.16,color:0x58442e}))
  ground.rotation.x=-Math.PI*.5
  ground.receiveShadow=true
  ground.name='ground'
  s.add(ground,sun,new T.HemisphereLight(0xfff5e4,0xd19b79,1.43))
  return s
})
const camera=new T.OrthographicCamera(-1,1,1,-1,.1,18)
const controls=new OrbitControls(camera,canvas)
controls.enablePan=false
controls.maxPolarAngle=Math.PI*.499
controls.minZoom=.65
controls.maxZoom=3.6
controls.autoRotateSpeed=1.4
const cache=new Map()
let index=0,stamp=0,ready=false,lastW=0,lastH=0
function render(){
  const w=canvas.clientWidth/2,h=canvas.clientHeight
  if(w!==lastW||h!==lastH){
    lastW=w
    lastH=h
    renderer.setSize(2*w,h,false)
  }
  const [x,y,z]=models[index].size
  const spread=Math.hypot(x,z)
  const half=Math.min(.74,(y*.885+spread*.47)*.58/Math.max(x,y,z))
  const a=Math.max(.72,w/(h-112)*half)
  Object.assign(camera,{left:-a,right:a,top:a*h/w,bottom:-a*h/w})
  camera.updateProjectionMatrix()
  renderer.setScissorTest(true)
  scenes.forEach((s,i)=>{
    renderer.setViewport(i*w,0,w,h)
    renderer.setScissor(i*w,0,w,h)
    renderer.render(s,camera)
  })
}
function reset(){
  camera.position.set(1.82,2.34,4)
  camera.zoom=1
  controls.target.set(0,0,0)
  controls.update()
  render()
}
controls.addEventListener('change',()=>{if(ready)render()})
new ResizeObserver(()=>{if(ready)render()}).observe(canvas)
async function load(item,version){
  const bytes=Uint8Array.from(atob(version.data),ch=>ch.charCodeAt(0))
  const {scene}=await new GLTFLoader().parseAsync(bytes.buffer,'')
  const box=new T.Box3().setFromObject(scene)
  const dim=new T.Vector3(...item.size)
  dim.divideScalar(Math.max(...item.size))
  const scale=dim.clone().divide(box.getSize(new T.Vector3()))
  scene.scale.copy(scale)
  scene.position.copy(box.getCenter(new T.Vector3())).multiply(scale).negate()
  const wrap=new T.Group()
  wrap.add(scene)
  wrap.name='item'
  if(item.key.startsWith('kenney_town_banner'))wrap.rotation.y=-Math.PI/2
  const pending=[]
  scene.traverse(n=>{
    if(!n.isMesh)return
    n.castShadow=n.receiveShadow=true
    for(const m of [n.material].flat()){
      const texture=textures[m.name.slice(4)]
      if(!m.map&&texture)pending.push(new T.TextureLoader().loadAsync('data:image/jpeg;base64,'+texture).then(t=>{
        t.flipY=false;t.colorSpace=T.SRGBColorSpace;t.wrapS=t.wrapT=T.RepeatWrapping;m.map=t
      }))
    }
  })
  await Promise.all(pending)
  return [wrap,dim.y]
}
async function choose(i){
  const request=++stamp
  index=(i+models.length)%models.length
  select.selectedIndex=index
  const item=models[index]
  status.textContent='Загружаем модели…'
  if(!cache.has(index))cache.set(index,Promise.all(item.versions.map(v=>load(item,v))))
  const pair=await cache.get(index)
  if(request!==stamp)return
  const counts=document.querySelectorAll('.labels span')
  pair.forEach(([object,height],j)=>{
    const scene=scenes[j]
    scene.getObjectByName('item')?.removeFromParent()
    scene.getObjectByName('ground').position.y=-height*.5-.001
    scene.add(object)
    counts[j].textContent=item.versions[j].triangles.toLocaleString('ru')+' тр.'
  })
  $('#title').textContent=item.title
  $('#counter').textContent=(index+1)+' из '+models.length+' · В городе и порту — '+item.count+' шт.'
  ready=true
  reset()
  status.textContent=''
}
models.forEach(m=>select.add(new Option(m.title)))
function show(i){choose(i).catch(e=>{status.textContent='Не удалось показать модель. '+e.message})}
select.onchange=()=>show(select.selectedIndex)
$('#prev').onclick=()=>show(index-1)
$('#next').onclick=()=>show(index+1)
$('#reset').onclick=reset
$('#turn').onclick=()=>{
  controls.autoRotate=!controls.autoRotate
  $('#turn').textContent=controls.autoRotate?'Остановить':'Вращать'
  renderer.setAnimationLoop(controls.autoRotate?()=>controls.update():null)
}
show(0)
