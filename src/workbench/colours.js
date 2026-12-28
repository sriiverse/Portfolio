import { editions, plate } from "./plates.js";

export function installColours(ctx) {
  const imagesRef = ctx.imagesRef;
  const thumbnail = ctx.thumbnail;
  const clamp = ctx.clamp;
  const mix = ctx.mix;
  const paint = (...args) => ctx.paint(...args);
  const getPos = () => ctx.getPos();
const palettes=[
 ['cobalt','Cobalt & White','#ffffff','#09090b','#0734ed','#0521c6'],
 ['wine','Burgundy & Ivory','#fbf5e9','#281619','#921334','#89112d'],
 ['forest','Forest & Linen','#f1f2e5','#142720','#036044','#00563e'],
 ['scarlet','Scarlet & Blush','#fff0e9','#311716','#c1270a','#df3012'],
 ['plum','Plum & Lilac','#f3eefc','#27142e','#70248f','#68158c'],
 ['noir','Graphite & Gold','#181816','#fff7e4','#f4cb7a','#dca950'],
 ['inferno','Blood Moon','#0e0709','#ffede4','#ff3937','#cc0717','#61101b'],
 ['ember','Hellfire','#120b08','#ffe2b8','#ff842e','#f74608','#6c2811'],
 ['venom','Venom','#080b09','#e5f3db','#b4f53c','#78af03','#324124'],
 ['abyss','Dark Ritual','#0e0915','#f4e6ff','#d389ff','#9823db','#422255'],
 ['eclipse','Red Eclipse','#09090c','#fff5ed','#ff354f','#ae001e','#302b37','#fff4de','#620820'],
 ['phantom','Phantom','#090716','#f5edff','#c58aff','#6511c9','#30234f','#87ffec','#142e52'],
 ['tiger','Black Tiger','#0d0c09','#fff3d9','#ff8a24','#bc4000','#322e27','#ffeb97','#702306'],
 ['arctic','Frostbite','#050e12','#e7ffff','#3ad9fa','#007188','#153d44','#f0ffff','#113056']
].map(([id,name,paper,ink,accent,cloth,tint,print,edge])=>({id,name,paper,ink,accent,cloth,tint,print,edge}))
palettes.push(...editions)
let palette=palettes[0]
function rgb(hex){return hex.slice(1).match(/../g).map(v=>parseInt(v,16))}
function setupColours(){
 if(thumbnail)document.documentElement.style.overflow='hidden';
 const desk=document.body.classList.contains("desk")
 const bake=new URLSearchParams(location.search).has('bake')
 if(desk&&!bake){
  palette={id:"workshop",paper:"#171513",ink:"#fff6dc",accent:"#fe682a",cloth:"#d8470a",tint:"#fff0ce",print:"#201b18",edge:"#c4ad8b",foil:"#ac3308",pale:true}
  document.body.dataset.edition=palette.id
  document.body.classList.add("hell")
  document.body.classList.add("loaded")
  paint(getPos())
  return
 }
 const original=imagesRef.list.slice(),pixels=original.map(c=>c.getContext('2d').getImageData(0,0,c.width,c.height))
 const toned=original.map(c=>{let sheet=document.createElement('canvas');sheet.width=c.width;sheet.height=c.height;return sheet})
 function recolour(i){
 if(palette===palettes[0]){imagesRef.list[i]=original[i];return}
 const paper=rgb(palette.paper),cloth=rgb(palette.cloth),dark=palette.id==='noir'
 const paletteInk=rgb(palette.ink),tint=palette.tint&&rgb(palette.tint),accent=rgb(palette.accent)
 const ink=palette.print&&rgb(palette.print),rim=ink&&rgb(palette.edge)
 const foil=palette.foil&&rgb(palette.foil)
 const layer=toned[i].getContext('2d'),out=layer.createImageData(1672,941),d=out.data,s=pixels[i].data
 for(let n=0;n<s.length;n+=4){
 const r=s[n],g=s[n+1],b=s[n+2],k=Math.max(0,b-(r*.72+g*.28)-2),neutral=(r*.68+g*.32),amount=k/180
 d[n+3]=s[n+3]
 if(tint){
 const x=n/4%1672,y=Math.floor(n/6688)
 const base=x<351?624+x*.68:x<640?863-(x-351)*.19:809-(x-640)*.16
 const light=neutral/255,signal=Math.min(1,k/88)
 const fall=Math.max(0,Math.min(1,(base-y+4)/12))
 const inside=fall*Math.min(1,Math.max(0,(y-154)/45))
 if(foil){
 if(window.mode)d[n+3]*=inside
 const u=(x-470)*.75,v=(y-140)*.75
 const expansion=i===1?clamp((v-210)/60)*clamp((370-v)/45):0
 const left=78+.19*(v-140)-17*expansion
 const right=Math.min(421,425-.175*(v-75)-.0022*Math.max(0,v-270)**2)+16*expansion
 const center=clamp(Math.min(u-left,right-u,v-45,442-v)/9)
 const outer=clamp((u-362+(v-100)*.23)/245)
 const clothMix=clamp((y-257-x*.79)/13)*clamp((y-365)/9)
 const amountInk=clamp((k-10)/72)
 const density=(1-center)*amountInk*amountInk*(3-2*amountInk)
 const fibre=((x*3917^y*3371)%101-50)*.00024
 const shade=mix(light,.94+.035*Math.sin((u-80)*.014)+.013*Math.cos(v*.016)+fibre,center)
 const fan=clamp((x-1150+y*.32)/240)
 const edgeMix=clamp((y-736+Math.max(0,x-680)*.19)/48)
 for(let j=0;j<3;j++){
 const baseTone=mix(tint[j],rim[j],outer)
 const tone=palette.pale?baseTone*shade:baseTone*shade*shade+7*shade
 const marking=palette.pale?ink[j]:mix(foil[j],ink[j],.45+fan*.4)
 const binding=cloth[j]*amount*.96+light*paletteInk[j]
 let page=mix(tone,marking,density)
 if(!palette.pale)page=mix(page,accent[j]*light*.75,edgeMix*.6)
 d[n+j]=mix(paper[j],mix(page,binding,clothMix),inside)
 }
 continue
 }
 const weave=amount*.95+light*.25
 for(let j=0;j<3;j++){
 let material=light*light*(tint[j]*.78+14)+signal*(accent[j]*.92+paletteInk[j]*.14)
 if(ink){
 const distance=Math.abs(x-660+(y-650)*.24)
 const border=Math.min(1,Math.max(0,(distance-280)/530))
 const pigment=Math.min(1,Math.max(0,(k-11)/78))
 const luminous=pigment*pigment*(3-2*pigment)
 const surface=light*light*(tint[j]*(1-border)+rim[j]*border+6)
 material=surface+(ink[j]*(1-.55*border)+accent[j]*.55*border-surface)*luminous
 }
 const thread=cloth[j]*weave+light*paletteInk[j]
 const clothMix=Math.min(1,Math.max(0,(y-259-x*.79)/18))*Math.min(1,Math.max(0,(y-369)/12))
 d[n+j]=paper[j]*(1-inside)+inside*(material*(1-clothMix)+thread*clothMix)
 }
 }else if(dark){
 const l=1-neutral/255
 for(let j=0;j<3;j++)d[n+j]=paper[j]+l*94+amount*(cloth[j]-100)
 }else{
 d[n]=neutral*paper[0]/255+amount*cloth[0]
 d[n+1]=neutral*paper[1]/255+amount*cloth[1]
 d[n+2]=neutral*paper[2]/255+amount*cloth[2]
 }
 }
 layer.putImageData(out,0,0);if(foil)plate(layer,i,palette);imagesRef.list[i]=toned[i]
 }
 const panel=document.querySelector('#editions')
 const options=desk?[]:palettes.map(p=>{
 const b=document.createElement('button')
 b.type='button';b.title=p.name;b.setAttribute('aria-label',p.name);b.style.setProperty('--swatch',p.accent);b.style.setProperty('--base',p.paper)
 if(p.foil){
 b.style.setProperty('--tri','linear-gradient(125deg,'+p.cloth+' 33%,'+p.tint+' 33% 65%,'+p.accent+' 65%)')
 panel.append(b)
 }b.onclick=()=>choose(p,true);return b})
 if(!desk&&panel)panel.insertAdjacentHTML('beforeend','<a href="./compare.html">All colours</a>')
 function choose(p,save){
 palette=p
 document.body.dataset.edition=p.id;document.body.classList.toggle("hell",!!p.tint)
 if(!desk)for(const [key,value] of Object.entries({paper:p.paper,ink:p.ink,blue:p.accent}))document.body.style.setProperty('--'+key,value)
 const edition=document.querySelector('#edition')
 if(edition)edition.textContent=p.name
 options.forEach((b,i)=>b.setAttribute('aria-pressed',p===palettes[i]))
 imagesRef.list.forEach((_,i)=>recolour(i));paint(getPos())
 if(save){let url=new URL(location.href);url.searchParams.set('edition',p.id);history.replaceState(null,'',url)}
 }
 if(document.body.classList.contains("desk")){choose({id:"workshop",paper:"#171513",ink:"#fff6dc",accent:"#fe682a",cloth:"#d8470a",tint:"#fff0ce",print:"#201b18",edge:"#c4ad8b",foil:"#ac3308",pale:true},false);document.body.classList.add("loaded");return}
 if(window.mode){window.updateBook=()=>choose(palettes.find(p=>p.id===({vault:'nocturne',folio:'jade',signal:'saffron'})[document.body.className]),false);updateBook();return}
 choose(palettes.find(p=>p.id===new URLSearchParams(location.search).get('edition'))||editions[0],false)
}

  return {
    setupColours,
    rgb,
    getPalette: () => palette,
  };
}
