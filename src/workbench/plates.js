// Coordinates are in the central leaf's local print space.
export const editions=[
 ['nocturne','Nocturne','#090c14','#fff4dd','#ffad74','#a21c42','#101d34','#fff6dd','#134747','#7ce9ce'],
 ['orchid','Wild Orchid','#100b17','#fff3eb','#ff9299','#5627a0','#2e1536','#fff5ec','#81203d','#bfb4ff'],
 ['lagoon','Deep Lagoon','#051316','#fff4db','#ffc664','#006963','#06292a','#ffffee','#18345a','#8fe7ff'],
 ['saffron','Saffron Ink','#14100f','#fff1db','#ff9552','#b83f10','#241e24','#fff4dc','#492450','#d8b5ff'],
 ['jade','Jade & Silk','#081512','#f8eedb','#ebbb74','#006044','#f4e5c9','#192826','#94b8a4','#8d2441',true],
 ['petal','Rose Quartz','#180e18','#fff0f1','#ff9caa','#861939','#ffddd4','#2d142a','#aa9bd2','#5b2a83',true]
].map(([id,name,paper,ink,accent,cloth,tint,print,edge,foil,pale])=>({id,name,paper,ink,accent,cloth,tint,print,edge,foil,pale}))

export function plate(c,i,p){
 c.save()
 c.translate(470,140);c.scale(4/3,4/3)
 const a=p.pale?p.foil:p.accent,b=p.id==='workshop'?'#153847':p.pale?'#005353':p.foil
 const label=(s,x,y,size,color=p.print,weight=650)=>{
  c.fillStyle=color;c.font=weight+' '+size+'px Arial, sans-serif'
  c.textAlign='center';c.textBaseline='middle';c.fillText(s,x,y)
 }
 const line=(points,color=a,w=1.65)=>{
  c.beginPath();points.forEach(([x,y])=>c.lineTo(x,y));c.strokeStyle=color;c.lineWidth=w;c.stroke()
 }
 const dot=(x,y,r=4,color=b)=>{
  c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=color;c.fill()
 }
 const node=(s,x,y,width,color=b)=>{
  c.beginPath();c.roundRect(x-width/2,y-17,width,34,6);c.strokeStyle=color;c.lineWidth=1.5;c.stroke()
  label(s,x,y+1,16)
 }
 c.lineJoin=c.lineCap='round'
 label(['Query plan','Skill tree','Git history'][i],248,116,29)
 line([[143,142],[354,142]],a,1.4)
 if(i===0){
  line([[249,194],[249,212],[185,212],[185,231]],a)
  line([[249,212],[312,212],[312,231]],a)
  dot(249,212,4,a)
  node('JOIN',249,177,98)
  node('users',185,248,86);node('posts',312,248,86)
  line([[185,265],[185,281],[312,281],[312,265]],a)
  line([[249,281],[249,301]],a);dot(249,281,4,a)
  node('GROUP BY',249,318,141,a)
  label('COUNT',247,360,16,b)
 }else if(i===1){
  node('Core skills',248,177,123)
  line([[174,232],[174,213],[319,213],[319,232]],a)
  line([[248,194],[248,213]],a);dot(248,213,4,a)
  node('Python',174,249,89);node('SQL',319,249,78)
  line([[174,266],[174,288],[319,288],[319,266]],a)
  line([[248,288],[248,312]],a);dot(248,288,4,a)
  node('Skill gaps',248,329,132,a)
  label('Roadmap',239,372,17,b)
 }else{
  for(let j=0;j<3;j++){
   let y=178+j*63,x=145+j*17
   line([[x,y],[355-j*10,y]],j===1?a:b,2.5)
   if(j)line([[x+22,y-63],[x+50,y]],a,2)
   for(let k=0;k<4;k++)dot(x+(355-j*10-x)*k/3,y,5,j===1?a:b)
   label(['main','feature','fix'][j],246,y-17,16)
  }
  label('Contributors',240,348,18)
  for(let n=0;n<5;n++)dot(195+n*20,373,5,n%2?a:b)
 }
 c.restore()
}
