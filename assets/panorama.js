
function paintVista(el, target, cloudCover){
 if(!el)return
 const w=el.clientWidth,h=el.clientHeight
 if(!w||!h)return
 const d=Math.min(2,Math.max(1.5,devicePixelRatio||1))
 el.width=Math.round(w*d);el.height=Math.round(h*d)
 const g=el.getContext('2d')
 g.scale(d,d)
 const small=w<700
 let seed=8301
 const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
 const stop=(grad,palette)=>{palette.forEach(([pos,c])=>grad.addColorStop(pos,c));return grad}
 const band=(y,y2,p)=>stop(g.createLinearGradient(0,y,0,y2),p)
 const glow=(x,y,r,c)=>{let f=g.createRadialGradient(x,y,0,x,y,r);f.addColorStop(0,c);f.addColorStop(1,'transparent');g.fillStyle=f;g.fillRect(x-r,y-r,r*2,r*2)}
 const dot=(x,y,r,c)=>{g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fillStyle=c;g.fill()}
 const path=(p,c)=>{g.beginPath();p.forEach(([x,y])=>g.lineTo(x,y));g.closePath();g.fillStyle=c;g.fill()}
 const line=(x,y,u,v,c,t=1)=>{g.beginPath();g.moveTo(x,y);g.lineTo(u,v);g.lineWidth=t;g.strokeStyle=c;g.stroke()}
 const coast=h*.805,mid=w*(small?.61:.72)
 g.fillStyle=band(0,coast,[[0,'#060f23'],[.34,'#132956'],[.6,'#335381'],[.82,'#7668a0'],[.945,'#efa386'],[1,'#e7a37a']])
 g.fillRect(0,0,w,h)
 g.globalCompositeOperation='lighter'
 glow(mid,coast,h*.57,'#ee895440')
 glow(mid+.14*w,.43*h,h*.44,'#177dbe40')
 for(let j=0;j<170;j++){
  let v=rand(),x=mid+(v-.44)*h*.77,y=coast*(1-v)
  glow(x+(rand()-.5)*.23*h,y,h*(.045+rand()*.11),j%4?'#5e69bb0c':'#d694b911')
 }
 for(let j=0;j<Math.min(24000,w*h*.06);j++){
  let v=rand(),y=v*coast,x=mid+(.56-v)*h*.77+(rand()+rand()+rand()-1.5)*h*.32
  dot(x,y,.15+.54*rand(),'rgba(171,197,255,'+rand()*.23+')')
 }
 for(let j=0;j<w*h/150;j++){
  const x=w*rand(),y=rand()*coast,r=.2+rand()**5*1.08
  g.globalAlpha=(.17+rand()*.7)*(1-y/coast*.65)
  dot(x,y,r,rand()>.2?'#d3e3ff':'#ffcb9b')
  if(r>1.03){glow(x,y,r*5,'#8dbbff5c');if(rand()>.6){line(x-4,y,x+4,y,'#cce0ff8c',.55);line(x,y-4,x,y+4,'#cce0ff8c',.55)}}
 }
 g.globalAlpha=1
 const objectX=small?w*.694:w*.74,objectY=h*.385
 if(target==='meteor'){
  for(const [x,y,r,a] of [[.0,.39,.41,1],[.15,.435,.19,.83],[-.15,.46,.195,.62],[.025,.19,.14,.7],[-.06,.56,.085,.73]]){
   g.save();g.translate(objectX+x*w,y*h);g.rotate(-.55)
   const len=r*h
   const grad=stop(g.createLinearGradient(0,0,len,0),[[0,'#fffde9'],[.22,'#aadfffaa'],[1,'#8ef9fd00']])
   g.globalAlpha=a;path([[0,-1.1],[len,0],[0,1.1]],grad)
   line(0,0,len,0,grad,.7);dot(0,0,1.65,'#fff');glow(0,0,13,'#7ebfffab')
   g.restore()
  }
 }else if(target==='eclipse'){
  glow(objectX,objectY,70,'#ffb37272')
  dot(objectX,objectY,24,'#ffe4a0')
  dot(objectX-4,objectY-3,23,'#101524')
 }else if(target==='moon'){
  g.save();g.translate(objectX,objectY);g.rotate(-.35)
  glow(0,0,55,'#ffce764d')
  g.beginPath();g.arc(0,0,17,-Math.PI/2,Math.PI/2);g.bezierCurveTo(11,12,11,-12,0,-17);g.fillStyle='#ffe2b2';g.fill();g.restore()
 }else if(target==='aurora'){
  for(let i=0;i<w;i+=1.5){
   const y=h*(.54+Math.sin(i*.016)*.08+.052*Math.sin(i*.032))
   line(i,y,i+h*.147,y-h*.4,band(y,y-h*.41,[[0,'#33eead00'],[.18,'#39db9877'],[.83,'#885dc32b'],[1,'#885dc300']]),2+rand()*2)
  }
 }else if(target!=='night'){
  if(target==='iss'){
   g.beginPath();g.moveTo(objectX-h*.68,objectY+h*.32);g.quadraticCurveTo(objectX,objectY-h*.1,objectX+h*.68,objectY-h*.12)
   g.setLineDash([4,6]);g.strokeStyle='#d7f7ffe0';g.lineWidth=1.1;g.stroke();g.setLineDash([])
  }
  const hue=target==='planet'?'#ff8343':target==='saturn'?'#ffd18c':'#a1dcff'
  glow(objectX,objectY,42,hue+'60');glow(objectX,objectY,13,hue);dot(objectX,objectY,3.5,hue)
 }
 g.globalCompositeOperation='source-over'
 if(cloudCover>70){
  g.fillStyle=band(0,coast,[[0,'#0d172cf5'],[.7,'#3d4864ec'],[1,'#776c82ce']])
  g.fillRect(0,0,w,coast)
  g.save();g.scale(1,.36)
  for(let i=0;i<145;i++){
   const x=rand()*w,y=rand()*h*1.93
   glow(x,y,h*(.21+rand()*.5),i%3===1?'#8ea1c344':'#0e183144')
  }
  g.restore()
 }
 function ridge(anchors,noise){
  const pts=[]
  function recur(x,y,X,Y,n){
   if(X-x<1.8){pts.push([x,y]);return}
   let a=(x+X)/2,b=(y+Y)/2+(rand()-.5)*n
   recur(x,y,a,b,n*.62);recur(a,b,X,Y,n*.62)
  }
  for(let i=1;i<anchors.length;i++){
   const [x,y]=anchors[i-1],[X,Y]=anchors[i]
   recur(x*w,y*h,X*w,Y*h,noise*h)
  }
  return [...pts,[w,anchors.at(-1)[1]*h]]
 }
 function mountain(a,c,detail=false){
  const pts=ridge(a,.046)
  path([...pts,[w,coast],[0,coast]],c)
  if(detail)for(let i=1;i<pts.length;i++){
   const [x,y]=pts[i],[X,Y]=pts[i-1]
   if(y<coast-h*.095&&y<Y)path([[x,y],[X,Y],[x-4-rand()*14,y+rand()*h*.04]],'#dfc8df40')
  }
 }
 mountain([[0,.66],[.25,.56],[.39,.66],[.48,.59],[.56,.68],[.63,.57],[.67,.62],[.72,.66],[.775,.56],[.805,.595],[.845,.485],[.91,.597],[.963,.53],[1,.56]],'#645879',true)
 mountain([[0,.51],[.33,.73],[.45,.655],[.55,.72],[.58,.69],[.68,.768],[.78,.717],[.845,.624],[.88,.655],[.97,.533],[1,.61]],'#393d61')
 function pine(x,y,size,color){
  g.fillStyle=color
  g.fillRect(x-size*.011,y-size,size*.023,size*1.04)
  for(let i=0;i<10;i++){
   let b=y-size*(1-i*.084),r=size*(.04+i*.011)
   path([[x,b-size*.07],[x-r*(.55+rand()*.45),b+size*.186],[x,b+size*.145],[x+r*(.55+rand()*.45),b+size*.19]],color)
  }
 }
 function bank(a,c,s){
  const pts=ridge(a,.012)
  path([...pts,[w,h],[0,h]],c)
  for(const [x,y] of pts)if(y<coast-.01*h||y>coast+.024*h)pine(x,y,s*h*(.15+.85*rand()**3),c)
 }
 bank([[0,.73],[.35,.68],[.58,.787],[.69,.8],[.79,.782],[.935,.699],[1,.723]],'#1e2949',.033)
 for(let i=0;i<43;i++){let x=mid+(rand()-.5)*w*.18;dot(x,coast-2-rand()*3,rand()*.94,'#f5b98a')}
 g.save();g.beginPath();g.rect(0,coast,w,h-coast);g.clip()
 g.translate(0,2*coast);g.scale(1,-1);g.globalAlpha=.79;g.drawImage(el,0,0,w,h);g.restore()
 g.fillStyle=band(coast,h,[[0,'#3244703b'],[1,'#0a172cec']]);g.fillRect(0,coast,w,h-coast)
 for(let j=0;j<w*2;j++){
  const x=rand()*w,y=coast+rand()*(h-coast)
  line(x,y,x+rand()*22,y,Math.abs(x-mid)<w*.08&&rand()>.64?'#ffba8b4a':'#c4c8ff11',rand()*1.1)
 }
 bank([[0,.58],[.17,.71],[.38,.815],[.52,.89],[.61,.963],[.72,.975],[.8,.906],[.89,.848],[1,.725]],'#0c1930',.096)
 bank([[0,.8],[.22,.83],[.51,.955],[.66,.931],[.74,.926],[.9,.899],[1,.855]],'#070f1e',.04)
 for(let i=0;i<w*.075;i++){
  let ix=rand()**1.5*.145
  pine(w*(1-ix),h*(.94-rand()*.047),h*(.055+rand()*.41*(1-ix/.152)),'#070f1e')
 }
 const tx=w*(small?.69:.772),ty=h*.916,s=h*.082
 glow(tx,ty,s*1.45,'#ff8b3440')
 path([[tx-s,ty],[tx-s*.33,ty-s*.74],[tx+s*.12,ty-s*.66],[tx+s*.8,ty]],'#e38848')
 path([[tx-s,ty],[tx-s*.33,ty-s*.74],[tx+s*.17,ty]],'#ffcf7e')
 path([[tx-s*.78,ty],[tx-s*.33,ty-s*.74],[tx-s*.1,ty]],'#67392a')
 line(tx-s*.33,ty-s*.74,tx+s*.19,ty,'#522f29',1.3)
 glow(tx-s*.25,ty,s*.55,'#ffc46342')
 g.fillStyle=band(h*.91,h,[[0,'#080f1d00'],[1,'#080f1d']]);g.fillRect(0,h*.91,w,h*.09)
}


window.addEventListener('astrotrip-panorama', event => {
 const canvas = event.detail;
 paintVista(canvas, canvas.dataset.scene, Number(canvas.dataset.cloud));
});
