(function(){
const iso=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const T=iso(new Date()); const H={lat:19.64691,lon:-99.118062};
const S=window.__S={km:0,stops:[],route:[],tracking:false,calls:{track:0,route:0},rows:[]};
const st=JSON.parse(localStorage.getItem("__sim")||"null"); if(st) Object.assign(S,st);
const keep=()=>localStorage.setItem("__sim",JSON.stringify({days:S.days,state:S.state,rows:S.rows,stops:S.stops,km:S.km,route:S.route,tracking:S.tracking}));
let cfg={registered:true,userKey:"k1",sheetUrl:"x",employee:"65071932",email:"x@x",scriptUrl:"https://s/exec",token:"t",name:"Asbai",plates:"LGG190A",startAt:480,endAt:1080,workDays:0,stopMinutes:7,stopRadius:150,autoStart:false,armed:false,home:{lat:H.lat,lon:H.lon,address:"Bosques de Arrayanes 11, Coacalco"},departedAt:0,lastKm:57000,perms:{location:true,notifications:true,battery:true,exactAlarm:true,media:true,background:true}};
const cb=(id,o)=>setTimeout(()=>window.__cb(id,JSON.stringify(o)),30);
const server=(a,p)=>{
 if(a==="read") return {ok:true,state:S.state||null,owner:true,header:{mes:"Diciembre",usuario:"Asbai",placas:"LGG190A",tag:""},rows:S.rows.slice(),lastKm:null,capacity:60};
 if(a==="save"){ let r=p.row; if(!r){ r=9+S.rows.length; } let x=S.rows.find(y=>y.r===r); if(!x){x={r,factura:"",fCarga:"",importe:"",litros:"",ticket:""};S.rows.push(x);} const e=p.entry; Object.assign(x,{fTras:e.fTras,kmIni:e.kmIni===""||e.kmIni==null?"":+e.kmIni,kmFin:e.kmFin===""||e.kmFin==null?"":+e.kmFin,asunto:e.asunto||"",de:e.de||"",deC:e.deC||"",a:e.a||"",aC:e.aC||""}); if("importe" in e) Object.assign(x,{factura:e.factura||"",fCarga:e.fCarga||"",importe:e.importe===""?"":+e.importe,litros:e.litros===""?"":+e.litros,ticket:e.ticket||""}); S.rows.sort((a,b)=>a.r-b.r); keep(); return {ok:true,row:r}; }
 if(a==="saveMany"){ const rows=p.items.map(it=>server("save",{row:it.row,entry:it.entry}).row); return {ok:true,rows}; }
 if(a==="state"){ if(p.state){S.state=p.state; keep(); return {ok:true};} return {ok:true,state:S.state||null}; }
 if(a==="save") S.calls.save=(S.calls.save||0)+1;
 if(a==="saveDay"){
   if(p.replace) S.rows=S.rows.filter(y=>y.fTras!==p.date);
   S.rows.sort((x,y)=>x.r-y.r); S.rows.forEach((y,i)=>y.r=9+i);
   let at=S.rows.filter(y=>y.fTras&&y.fTras<=p.date).length;          // después del último con fecha <= día
   const nuevos=p.entries.map(e=>({fTras:p.date,kmIni:e.kmIni===""?"":+e.kmIni,kmFin:e.kmFin===""?"":+e.kmFin,asunto:e.asunto||"",de:e.de||"",deC:e.deC||"",a:e.a||"",aC:e.aC||"",factura:"",fCarga:"",importe:"",litros:"",ticket:""}));
   S.rows.splice(at,0,...nuevos); S.rows.forEach((y,i)=>y.r=9+i); keep();
   return {ok:true,rows:nuevos.map(y=>y.r),shifted:at<S.rows.length-nuevos.length};
 }
 if(a==="carga"){ const c=p.carga; let x=S.rows.find(y=>y.r===p.row); if(!x) return {ok:false,error:"sin fila"}; Object.assign(x,{factura:c.factura||"",fCarga:c.fCarga,importe:+c.importe,litros:+c.litros,ticket:c.folio||""}); keep(); return {ok:true,row:x.r,evidenceTab:"1a Evidencia"}; }
 if(a==="insert"){ S.rows.sort((x,y)=>x.r-y.r); const e=p.entry; const at=S.rows.findIndex(y=>y.r>=p.before); const x={fTras:e.fTras,kmIni:e.kmIni===""?"":+e.kmIni,kmFin:e.kmFin===""?"":+e.kmFin,asunto:e.asunto||"",de:e.de||"",deC:e.deC||"",a:e.a||"",aC:e.aC||"",factura:"",fCarga:"",importe:"",litros:"",ticket:""}; S.rows.splice(at<0?S.rows.length:at,0,x); S.rows.forEach((y,i)=>y.r=9+i); keep(); return {ok:true,row:x.r,shifted:true}; }
 if(a==="delete"){ S.rows=S.rows.filter(y=>y.r!==p.row); S.rows.sort((x,y)=>x.r-y.r).forEach((y,i)=>y.r=9+i); keep(); return {ok:true,shifted:true}; }
 if(a==="rest"){ const r=9+S.rows.length; S.rows.push({r,fTras:p.date,kmIni:p.km,kmFin:p.km,asunto:"DÍA DE DESCANSO",de:"",deC:"",a:"",aC:""}); keep(); return {ok:true,row:r}; }
 return {ok:true};
};
window.Android={
 config:()=>JSON.stringify(Object.assign(cfg,window.__cfgPatch||{})), setConfig:j=>{Object.assign(cfg,JSON.parse(j))}, setDay:()=>{},
 call:(id,a,j)=>{S.calls[a]=(S.calls[a]||0)+1; cb(id,server(a,JSON.parse(j||"{}")))},
 track:d=>{ if(S.days&&S.days[d]) return JSON.stringify({date:d,points:100,km:S.days[d].km,stops:S.days[d].stops,active:false,trackDate:d}); if(d<T) return JSON.stringify({date:d,points:0,km:0,stops:[],active:false,trackDate:d}); S.calls.track++; let x=0; for(let i=0;i<3e5;i++)x+=Math.sqrt(i); return JSON.stringify({date:d,points:S.route.length,km:S.km,first:0,last:S.route.length?{t:Date.now(),lat:S.route[S.route.length-1][0],lon:S.route[S.route.length-1][1]}:null,stops:S.stops,active:S.tracking,trackDate:T})},
 route:()=>{S.calls.route++; return JSON.stringify(S.route)},
 trackKm:(d,f,t)=>{ const D=(S.days||{})[d]; if(!D) return S.km; const pts=D.kmAt||[]; let k=0; pts.forEach(p=>{ if(p[0]<=t) k=p[1]; }); return k; },
 monthDays:m=>JSON.stringify(Object.keys(S.days||{}).filter(d=>d.startsWith(m)).map(d=>({date:d,km:S.days[d].km,stops:S.days[d].stops.length}))),
 startTracking:id=>{S.tracking=true;keep();cb(id,{ok:true})}, stopTracking:()=>{S.tracking=false;keep()},
 exportTrack:(id)=>cb(id,{ok:true}), location:id=>cb(id,{ok:true,lat:H.lat,lon:H.lon,address:"Casa"}),
 photo:(id,slot)=>cb(id,{ok:true,slot,preview:"",km:window.__nextOdo||"",cands:[]}), permissions:id=>cb(id,cfg.perms),
 geocode:(id,lat,lon)=>cb(id,{ok:true,address:"Calle "+lat.toFixed(3)}), pickTimeline:id=>cb(id,window.__timeline||{ok:false,cancelled:true}), addStop:(id)=>cb(id,{ok:true}),
 arm:()=>{},disarm:()=>{},clearPhoto:()=>{},stashSlots:()=>"{}",testAlert:()=>{},earthScope:()=>"",openUrl:u=>{S.lastUrl=u},battery:()=>{},exactAlarms:()=>{},appSettings:()=>{},backgroundLocation:()=>{}
};
})();
