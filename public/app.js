const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const K='fundingdesk.v2',OLD='fundingdesk.v1',FLAG=K+'.signedin';
const f=n=>(n<0?'-':'')+'$'+Math.abs(Math.round(n)).toLocaleString();
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const row=(a,b)=>'<div class="k"><span>'+a+'</span><b>'+b+'</b></div>';
const day=()=>new Date(Date.now()-new Date().getTimezoneOffset()*6e4).toISOString().slice(0,10);
const cap=m=>m.charAt(0)+m.slice(1).toLowerCase();
const cl=v=>Math.max(0,Math.min(1,v));
const IC={h:'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',c:'M7 3h10a3 3 0 013 3v12a3 3 0 01-3 3H7a3 3 0 01-3-3V6a3 3 0 013-3zM8 7h8M8 12h2M14 12h2M8 16h2M14 16h2',j:'M6 4h9a3 3 0 013 3v13H9a3 3 0 01-3-3V4zM10 9h5M10 13h5',p:'M4 20V10M10 20V4M16 20v-7M22 20H2',a:'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0',e:'M12 4v11M7 11l5 5 5-5M5 20h14'};
const ic=k=>'<svg class="ic" viewBox="0 0 24 24"><path d="'+IC[k]+'"/></svg>';
const PV={EURUSD:10,GBPUSD:10,AUDUSD:10,NZDUSD:10,USDJPY:6.5,USDCAD:7.3,USDCHF:11,XAUUSD:10,US30:1,NAS100:1};
const CK=['The setup matches my written plan','My stop loss is placed before entry','No high-impact news inside my trade window','This risk fits inside today\'s plan'];
const EMO=['Calm','Confident','Fear of missing out','Revenge','Fearful','Bored'];

/* ---------- state ---------- */
const read=k=>{try{return localStorage.getItem(k)}catch(e){return null}};
const write=(k,v)=>{try{v===null?localStorage.removeItem(k):localStorage.setItem(k,v)}catch(e){}};
const guestRaw=()=>{for(const k of [K,OLD]){try{const v=JSON.parse(read(k));if(v&&typeof v=='object')return v}catch(e){}}return null};
const def=()=>({plan:Plan.defaultPlan(),t:[]});
const num=(v,d,lo,hi)=>{const n=v===null||v===''?NaN:+v;return Number.isFinite(n)?Math.min(hi,Math.max(lo,n)):d};
const str=(v,max)=>String(v==null?'':v).slice(0,max);
const isDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&!isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v&&v>='1970-01-01';
/* Every value from storage, a backup file or the server passes through here. Ranges match netlify/lib/validate.mjs. */
function clean(raw){
 const o=raw&&typeof raw=='object'?raw:{},ids=new Set();let next=Date.now();
 const t=(Array.isArray(o.t)?o.t:[]).filter(x=>x&&typeof x=='object').map(x=>{
  let id=Math.floor(+x.id);if(!Number.isSafeInteger(id)||id<1||ids.has(id)){while(ids.has(next))next++;id=next}ids.add(id);
  return{id,date:isDate(x.date)?x.date:day(),pair:str(x.pair,20)||'Other',dir:x.dir==='Sell'?'Sell':'Buy',emo:EMO.includes(x.emo)?x.emo:'Calm',
   risk:num(x.risk,0,0,1e12),pnl:num(x.pnl,0,-1e12,1e12),plan:!!x.plan,note:str(x.note,2000)}});
 return{plan:Plan.cleanPlan(o.plan),t};
}
const FLAGGED=!!read(FLAG);
/* mode: guest (saved in this browser), user (saved to the account), wait (signed in but not loaded yet) */
let mode=FLAGGED?'wait':'guest',me=null,editing=null,sent='',timer=0,pending=0,PY=null;
let S=FLAGGED?def():clean(guestRaw());
let G={B:null,n:0,cur:null};
const open=new Set();
const cfg=()=>({plan:S.plan});
const save=()=>{
 if(mode=='guest')write(K,JSON.stringify(S));
 else if(mode=='user'&&JSON.stringify(cfg())!==sent){clearTimeout(timer);timer=setTimeout(flush,800)}
};
const sorted=()=>S.t.slice().sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:a.id-b.id);
const go=id=>{$$('section').forEach(s=>s.classList.toggle('on',s.id==id));$$('nav button').forEach(b=>b.classList.toggle('on',b.dataset.go==id));scrollTo(0,0)};

/* ---------- home ---------- */
function dash(){
 const B=G.B=Plan.build(S.plan),T=sorted(),n=T.length,N=B.steps.length,P=S.plan;G.n=n;
 const fin=N>0&&n>=N,z={year:0,month:'',d:0,md:0,equity:0,riskPct:0,risk:0,profitPct:0,profit:0,lot:0,wd:0,end:0,step:0},cur=N?B.steps[fin?N-1:n]:z;G.cur=cur;
 if(PY===null||!P.years[PY])PY=P.years[cur.year]?cur.year:+Object.keys(P.years).sort()[0];
 const pnl=T.reduce((s,x)=>s+x.pnl,0),yr=B.years.find(y=>y.year===cur.year);
 $('#hs').textContent=!N?'No plan days yet':fin?'Plan complete':cur.year+' · '+cur.month+' · day '+cur.d+' of '+cur.md;
 $('#bal').textContent=f(fin?cur.end:cur.equity);
 $('#seg').innerHTML=B.years.map(y=>'<i style="--f:'+cl((n-y.first)/(y.days||1))*100+'%"></i>').join('');
 $('#ds').textContent=n+' of '+N+' trading days logged';
 $('#dd').textContent=f(cur.risk);$('#dd2').textContent=cur.riskPct+'% of equity · '+cur.lot.toFixed(2)+' lots';
 $('#dm').textContent=f(cur.profit);$('#dm2').textContent=cur.profitPct+'% of equity'+(cur.risk>0?' · 1:'+(cur.profit/cur.risk).toFixed(1):'')+(cur.wd>0?' · withdraw '+f(cur.wd):'');
 const dn=yr?Math.max(0,Math.min(yr.days,n-yr.first)):0,pr=yr&&yr.days?dn/yr.days:0;
 $('#rg').setAttribute('stroke-dasharray',(pr*264)+' 264');$('#rp').textContent=Math.round(pr*100)+'%';
 $('#dn').textContent=yr?dn+' of '+yr.days+' trading days of '+yr.year+'. By year end the plan has '+f(yr.withdrawn)+' withdrawn and '+f(yr.final)+' left in the account.':'Add months in the Plan tab.';
 const planP=B.steps.slice(0,Math.min(n,N)).reduce((s,x)=>s+x.profit,0),diff=pnl-planP;
 $('#vs').innerHTML=row('Trades logged',n+' of '+N)+row('Your result',f(pnl))+row('Plan profit for the same days',f(planP))+row('Difference','<span class="'+(diff>=0?'gain':'loss')+'">'+f(diff)+'</span>');
 /* profit this year: plan against your trades */
 const rs=yr?B.steps.slice(yr.first,yr.first+yr.days):[],pp=[0].concat(rs.map(r=>r.cumProfit)),ac=[0];
 if(yr)T.slice(yr.first,yr.first+yr.days).forEach(x=>ac.push(ac[ac.length-1]+x.pnl));
 const H=Math.max(1,...pp,...ac),Lo=Math.min(0,...pp,...ac),sy=v=>96-(v-Lo)/(H-Lo||1)*92,sx=i=>6+i*288/Math.max(1,pp.length-1);
 const line=(a,c,d)=>a.length>1?'<polyline fill="none" stroke="'+c+'" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"'+(d?' stroke-dasharray="5 4"':'')+' points="'+a.map((v,i)=>sx(i).toFixed(1)+','+sy(v).toFixed(1)).join(' ')+'"/>':'';
 $('#eq').innerHTML='<line x1="0" x2="300" y1="'+sy(0)+'" y2="'+sy(0)+'" stroke="#D3DBE6"/>'+line(pp,'#7BC62D',1)+line(ac,'#0B6B47',0)+(ac.length<2?'<text x="150" y="52" text-anchor="middle" font-size="11" fill="#6B7A72">Your line appears after your first trade of the year</text>':'');
 $('#es').innerHTML='<div class="tbl"><table style="min-width:0"><thead><tr><th>Year</th><th>Net amount</th><th>Your '+P.share+'%</th></tr></thead><tbody>'+B.years.map(y=>'<tr><td>'+y.year+'</td><td>'+f(y.net)+'</td><td>'+f(y.net*P.share/100)+'</td></tr>').join('')+'<tr><td><b>Total</b></td><td><b>'+f(B.total)+'</b></td><td><b>'+f(B.total*P.share/100)+'</b></td></tr></tbody></table></div>';
 /* your edge */
 const W=T.filter(x=>x.pnl>0),L=T.filter(x=>x.pnl<0),gw=W.reduce((s,x)=>s+x.pnl,0),gl=-L.reduce((s,x)=>s+x.pnl,0),rr=cur.risk>0?cur.profit/cur.risk:0;
 const R=T.filter(x=>x.risk>0).map(x=>x.pnl/x.risk),ar=R.length?R.reduce((s,x)=>s+x,0)/R.length:0,fo=T.filter(x=>x.plan).length;
 const E={};T.forEach(x=>(E[x.emo]=E[x.emo]||[]).push(x.pnl));
 const ev=Object.entries(E).map(([q,v])=>[q,v.reduce((s,x)=>s+x,0)/v.length]).sort((x,y)=>x[1]-y[1])[0];
 $('#st').innerHTML=n?row('Trades logged',n)+row('Win rate',Math.round(W.length/n*100)+'%'+(rr>0?' (break-even at 1:'+rr.toFixed(1)+' is '+Math.round(100/(1+rr))+'%)':''))+row('Average result',ar.toFixed(2)+' R')+row('Profit factor',gl?(gw/gl).toFixed(2):gw?'no losses yet':'none')+row('Followed the plan',Math.round(fo/n*100)+'%')+(ev&&ev[1]<0?row('Costliest state of mind',esc(ev[0])+', '+f(ev[1])+' per trade'):''):'<p class="note" style="margin:0">Save your first trade in the Journal and your win rate, average R and plan discipline appear here.</p>';
}

/* ---------- lot size ---------- */
function usePlan(){
 const c=G.cur||{},P=S.plan;
 $('#kb').value=Math.round(c.equity||0);$('#kr').value=c.riskPct||0;$('#ks').value=P.pips;$('#kp').value=P.pipValue;$('#kx').value=c.risk>0?+(c.profit/c.risk).toFixed(1):0;
}
function calc(){
 const b=+$('#kb').value,r=+$('#kr').value,sl=+$('#ks').value,pv=+$('#kp').value,rr=+$('#kx').value,n=Math.min(1000,Math.max(1,Math.round(+$('#kn').value)||1));
 const risk=b*r/100,raw=sl>0&&pv>0?risk/(sl*pv):0,L=Math.floor(raw*100)/100,real=L*sl*pv,today=G.cur?G.cur.risk:0;
 $('#ko').innerHTML='<small>Position size on each account</small><div class="big">'+L.toFixed(2)+' lots</div><div class="m">unrounded '+raw.toFixed(3)+'</div>'+
  row('Risk budget',f(risk))+row('Risk at this size',f(real)+' ('+(b?(real/b*100).toFixed(2):'0')+'%)')+row('Take profit',(sl*rr).toFixed(1)+' pips')+row('Reward if it hits',f(real*rr))+
  (n>1?row('Total lots across '+n+' accounts',(L*n).toFixed(2))+row('Loss if all '+n+' stop out',f(real*n)):'')+
  (today>0&&real>today*1.0001?'<p class="note loss">This risk is larger than today\'s plan risk ('+f(today)+').</p>':'')+
  '<button class="pb lime" id="kl">Log this trade</button>';
 $('#kl').onclick=()=>{$('#ji').value=$('#ki').value;$('#jr').value=Math.round(real);go('j');$('#jp').focus()};
}

/* ---------- journal ---------- */
function renderJ(){
 const T=sorted(),B=G.B,at=new Map(T.map((x,i)=>[x.id,B.steps[i]]));
 $('#jl').innerHTML=T.length?T.slice().reverse().map(x=>{const r=x.risk>0?' ('+(x.pnl/x.risk).toFixed(2)+' R)':'',s=at.get(x.id);
  return '<div class="card tr"><div class="ic2 '+(x.pnl<0?'ls':'')+'">'+(x.pnl<0?'−':'+')+'</div><div class="tx"><b>'+esc(x.pair)+' '+esc(x.dir)+'</b><small>'+esc(x.date)+', '+esc(x.emo)+(x.plan?', on plan':', off plan')+'</small>'+
  (s?'<small>Plan day: '+s.year+' '+cap(s.month)+', day '+s.d+'</small>':'')+(x.note?'<small>'+esc(x.note)+'</small>':'')+
  '<div class="chips" style="margin-top:8px"><button class="s" data-edit="'+x.id+'">Edit</button><button class="s" data-del="'+x.id+'">Delete</button></div></div><b class="'+(x.pnl>=0?'gain':'loss')+'">'+f(x.pnl)+r+'</b></div>'}).join(''):'<p class="note" style="padding:6px 4px">No trades yet. Save one above and your journal builds here.</p>';
}

/* ---------- plan ---------- */
function renderPlan(){
 const P=S.plan,B=G.B,n=G.n;
 $('#pe').value=P.share;$('#pp').value=P.pips;$('#pv').value=P.pipValue;
 const ys=Object.keys(P.years).sort();
 $('#py').innerHTML=ys.map(y=>'<button class="s'+(+y==PY?' on':'')+'" data-year="'+y+'">'+y+'</button>').join('');
 const Y=P.years[PY],by=B.years.find(y=>y.year===PY);
 if(!Y||!by){$('#yb').innerHTML='';return}
 const missing=Plan.MONTHS.filter(m=>!Y.months.some(x=>x.m===m));
 $('#yb').innerHTML='<div class="grid" style="margin:12px 0">'+
  '<label class="w">Start equity ($)<input type="number" inputmode="decimal" data-y="start" value="'+Y.start+'"></label>'+
  '<label class="w">Next-year start-up ($, can be negative)<input type="number" inputmode="decimal" data-y="carry" value="'+Y.carry+'"></label></div>'+
  row('Trading days',by.days)+row('Final equity',f(by.final))+row('Withdrawn in total',f(by.withdrawn))+row('Gross equity',f(by.gross))+row('Start-up adjustment',f(by.carry))+row('Net equity',f(by.net))+
  '<div style="margin-top:12px">'+by.months.map((m,i)=>{
   const key=PY+'-'+m.m,done=m.rows.filter(r=>r.step<n).length,last=m.rows[m.rows.length-1],
    state=done>=m.rows.length?' · done':done>0?' · '+done+' of '+m.rows.length+' done':'';
   const fld=(k,label,step)=>'<label class="w">'+label+'<input type="number" inputmode="decimal" step="'+step+'" data-mi="'+i+'" data-k="'+k+'" value="'+m[k]+'"></label>';
   return '<details data-mo="'+key+'"'+(open.has(key)?' open':'')+'><summary><span>'+cap(m.m)+'<small>'+m.days+' days · risk '+m.risk+'% · profit '+m.profit+'%'+(m.wd>0?' · withdraw '+m.wd+'% from day '+m.from:' · no withdrawals')+state+'</small></span><b>'+f(last.end)+'</b></summary>'+
   '<div class="grid">'+fld('days','Trading days',1)+fld('risk','Risk per day (% of equity)',0.01)+fld('profit','Profit target per day (%)',0.01)+fld('wd','Withdraw (% of that day\'s profit)',1)+fld('from','Withdraw from day',1)+'</div>'+
   '<button class="s rm" data-rmm="'+i+'">Remove '+cap(m.m)+'</button>'+
   '<div class="tbl"><table><thead><tr><th>Day</th><th>Equity</th><th>Risk</th><th>Profit</th><th>Lots</th><th>Withdraw</th><th>End</th></tr></thead><tbody>'+
   m.rows.map(r=>'<tr class="'+(r.step<n?'dn':r.step==n?'now':'')+'"><td>'+r.d+'</td><td>'+f(r.equity)+'</td><td>'+f(r.risk)+'</td><td>'+f(r.profit)+'</td><td>'+r.lot.toFixed(2)+'</td><td>'+(r.wd?f(r.wd):'')+'</td><td>'+f(r.end)+'</td></tr>').join('')+'</tbody></table></div></details>'}).join('')+'</div>'+
  (missing.length?'<div class="add"><select id="pam" aria-label="Month to add">'+missing.map(m=>'<option value="'+m+'">'+cap(m)+'</option>').join('')+'</select><button class="s" data-addm>Add month</button></div>':'');
}
function commit(){S.plan=Plan.cleanPlan(S.plan);save();all()}

const all=()=>{dash();renderJ();renderPlan();calc()};
function init(){
 const o=Object.keys(PV).map(q=>'<option>'+q+'</option>').join('');
 $('#ki').innerHTML=o;$('#ji').innerHTML=o+'<option>Other</option>';
 $('#nv').innerHTML=[['d','h','Home'],['c','c','Lot size'],['j','j','Journal'],['p','p','Plan'],['a','a','Account']].map(([g,i,l])=>'<button data-go="'+g+'" aria-label="'+l+'"'+(g=='d'?' class="on"':'')+'>'+ic(i)+'</button>').join('');
 $('#tl').innerHTML=[['go','c','c','Lot size'],['go','j','j','Journal'],['go','p','p','Plan'],['act','ex','e','Backup']].map(([t,v,i,l])=>'<button data-'+t+'="'+v+'"><span>'+ic(i)+'</span>'+l+'</button>').join('');
 $('#jd').value=day();
 $('#ck').innerHTML=CK.map(c=>'<label class="chk"><input type="checkbox" class="ck"> '+c+'</label>').join('');
 dash();usePlan();
}

document.addEventListener('click',e=>{const b=e.target.closest('[data-go],[data-del],[data-edit],[data-pre],[data-act],[data-year],[data-addm],[data-rmm]');if(!b)return;const d=b.dataset;
 if(d.go)go(d.go);
 if(d.act)$('#'+d.act).click();
 if(d.del)removeTrade(+d.del,b);
 if(d.edit)startEdit(+d.edit);
 if(d.pre){usePlan();calc()}
 if(d.year){PY=+d.year;renderPlan()}
 if(d.addm!==undefined){const m=$('#pam')&&$('#pam').value;if(m){const Y=S.plan.years[PY],l=Y.months[Y.months.length-1]||{};Y.months.push({m,days:10,risk:l.risk??2,profit:l.profit??4,wd:l.wd??50,from:1});open.add(PY+'-'+m);commit()}}
 if(d.rmm!==undefined){const Y=S.plan.years[PY],i=+d.rmm;if(Y.months.length>1&&confirm('Remove '+cap(Y.months[i].m)+' '+PY+' from the plan?')){Y.months.splice(i,1);commit()}}
});
document.addEventListener('change',e=>{const t=e.target,d=t.dataset||{};
 if(t.classList.contains('ck'))$('#cv').textContent=$$('.ck').every(c=>c.checked)?'All clear. Take the trade at the size above.':'Tick every box before you enter.';
 if(d.p!==undefined){S.plan[d.p]=+t.value;commit()}
 else if(d.y!==undefined){S.plan.years[PY][d.y]=+t.value;commit()}
 else if(d.k!==undefined){S.plan.years[PY].months[+d.mi][d.k]=+t.value;commit()}
});
/* keep each month open or closed when the table redraws (the toggle event does not bubble, so listen while capturing) */
document.addEventListener('toggle',e=>{const k=e.target.dataset&&e.target.dataset.mo;if(k)e.target.open?open.add(k):open.delete(k)},true);
$('#c').addEventListener('input',calc);
$('#ki').onchange=()=>{$('#kp').value=PV[$('#ki').value];calc()};

/* ---------- server ---------- */
let busy=0;
const spin=on=>{busy+=on?1:-1;$('#ld').hidden=busy<=0};
let tt=0;
function toast(msg,bad){const t=$('#to');t.textContent=msg;t.className='toast'+(bad?' err':'');t.hidden=false;clearTimeout(tt);tt=setTimeout(()=>t.hidden=true,bad?7000:3500)}
async function api(method,url,body){
 spin(true);
 try{
  let res;
  try{res=await fetch(url,{method,credentials:'same-origin',headers:{'X-Requested-With':'fundingdesk',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)})}
  catch(e){throw Object.assign(new Error('Could not reach the server. Check your connection and try again.'),{status:0})}
  const out=await res.json().catch(()=>null);
  if(!res.ok||!out)throw Object.assign(new Error(res.status==429?'Too many requests. Wait a minute and try again.':(out&&out.error)||'The server did not respond properly. Try again.'),{status:res.status||500});
  return out;
 }finally{spin(false)}
}
/* Data calls: an expired session drops back to the signed-out view. */
async function data(method,path,body){
 try{return await api(method,'/api/data'+path,body)}
 catch(e){if(e.status==401){signedOut();e.message='Your session ended. Sign in again.'}throw e}
}
async function flush(){
 clearTimeout(timer);
 if(mode!='user')return;
 const body=JSON.stringify(cfg());
 if(body===sent)return;
 pending++;
 try{await data('PUT','/settings',JSON.parse(body));sent=body}
 catch(e){toast('Plan not saved. '+e.message,true)}
 finally{pending--}
}
const canWrite=()=>{if(mode!='wait')return true;toast('Your account has not loaded yet, so nothing can be saved.',true);return false};
const when=()=>mode=='user'?' to your account':' on this device';

function resetForm(){editing=null;$('#jp').value='';$('#jr').value='';$('#jn').value='';$('#jf').checked=true;$('#jd').value=day();$('#ja').textContent='Save trade';$('#jx').hidden=true}
function startEdit(id){
 const x=S.t.find(t=>t.id===id);if(!x)return;
 editing=id;
 if(![...$('#ji').options].some(o=>o.value===x.pair))$('#ji').add(new Option(x.pair,x.pair));
 $('#jd').value=x.date;$('#ji').value=x.pair;$('#jt').value=x.dir;$('#je').value=x.emo;$('#jr').value=x.risk||'';$('#jp').value=x.pnl;$('#jn').value=x.note;$('#jf').checked=x.plan;
 $('#ja').textContent='Update trade';$('#jx').hidden=false;go('j');
}
$('#jx').onclick=resetForm;
$('#ja').onclick=async()=>{
 if(!canWrite())return;
 const v=$('#jp').value;if(v===''||isNaN(+v)){$('#jp').placeholder='Enter the result first';$('#jp').focus();return}
 const id=editing||Date.now();
 const x=clean({t:[{id,date:$('#jd').value||day(),pair:$('#ji').value,dir:$('#jt').value,emo:$('#je').value,risk:+$('#jr').value||0,pnl:+v,plan:$('#jf').checked,note:$('#jn').value.trim()}]}).t[0];
 const btn=$('#ja'),edit=editing!==null;
 btn.disabled=true;
 try{
  if(mode=='user')await data(edit?'PUT':'POST',edit?'/trades/'+id:'/trades',x);
  const i=S.t.findIndex(t=>t.id===id);if(i<0)S.t.push(x);else S.t[i]=x;
  const date=$('#jd').value;resetForm();$('#jd').value=date;save();all();
  toast((edit?'Trade updated':'Trade saved')+when()+'.');
 }catch(e){toast('Trade not saved. '+e.message,true)}
 finally{btn.disabled=false}
};
async function removeTrade(id,btn){
 if(!canWrite()||!confirm('Delete this trade?'))return;
 btn.disabled=true;
 try{
  if(mode=='user')await data('DELETE','/trades/'+id);
  S.t=S.t.filter(x=>x.id!==id);if(editing===id)resetForm();save();all();toast('Trade deleted.');
 }catch(e){btn.disabled=false;toast('Trade not deleted. '+e.message,true)}
}

/* ---------- backup, restore, reset ---------- */
$('#ex').onclick=()=>{if(!canWrite())return;const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(S)],{type:'application/json'}));a.download='funding-desk-'+day()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)};
async function replaceAll(next){
 if(mode=='user'){clearTimeout(timer);await data('PUT','',next)}
 S=next;sent=JSON.stringify(cfg());resetForm();save();init();all();
}
$('#im').onchange=e=>{
 const file=e.target.files[0];e.target.value='';
 if(!file||!canWrite())return;
 const r=new FileReader();
 r.onload=async()=>{
  let o;
  try{o=JSON.parse(r.result);if(!o||!(o.plan||Array.isArray(o.t)))throw 0}catch(x){return toast('That file is not a Funding Desk backup.',true)}
  const next=clean(o);
  if(!confirm('Replace everything saved'+when()+' with this backup ('+next.t.length+' trades and the plan in the file)?'))return;
  try{await replaceAll(next);toast('Backup imported.')}catch(x){toast('Import failed. '+x.message,true)}
 };
 r.readAsText(file);
};
$('#rs').onclick=async()=>{
 if(!canWrite()||!confirm('Delete every trade and reset the plan'+when()+'?'))return;
 try{
  if(mode=='user'){clearTimeout(timer);await data('DELETE','')}
  S=def();sent=mode=='user'?'':JSON.stringify(cfg());resetForm();save();init();all();toast('All data deleted.');
 }catch(e){toast('Reset failed. '+e.message,true)}
};

/* ---------- accounts ---------- */
const hasGuestData=()=>{const g=guestRaw();if(!g)return false;const c=clean(g);return c.t.length>0||JSON.stringify(c.plan)!==JSON.stringify(def().plan)};
function account(view,msg){
 const text={guest:'You can use the app without an account. Sign in to keep your plan and trades safe and see them on every device.',user:'Signed in as '+(me&&me.email)+'. Your plan and trades are saved to your account.',reset:'Choose a new password.',wait:'Loading your account…',down:'Could not load your account. Nothing will be saved until it loads.',off:'Accounts are not available right now. Your data is saved in this browser.'};
 $('#am').textContent=msg||text[view];
 $('#af').hidden=view!='guest';$('#pf').hidden=view!='reset';$('#au').hidden=view!='user';$('#ar').hidden=view!='down';
 $('#amv').hidden=!(view=='user'&&hasGuestData());
 $('#who').textContent=view=='user'?'Account':view=='guest'||view=='off'?'Sign in':'…';
 $('#bk').textContent=mode=='guest'?'Your data lives in this browser only. Export a backup after each payout.':'Your data is saved to your account. You can still export a copy after each payout.';
}
async function load(){
 const out=await data('GET','');
 S=clean({plan:out.settings&&out.settings.plan,t:out.trades});
 sent=out.settings?JSON.stringify(cfg()):'';
 return out;
}
async function moveGuest(){
 await data('POST','/merge',clean(guestRaw()));
 write(K,null);write(OLD,null);
}
async function signedIn(user){
 me=user;mode='wait';write(FLAG,'1');account('wait');
 try{
  let out=await load();
  if(hasGuestData()){
   const n=clean(guestRaw()).t.length;
   if(confirm(n?'Copy the '+n+' trade'+(n>1?'s':'')+' and plan saved on this device into your account?':'Copy the plan saved on this device into your account?')){await moveGuest();out=await load()}
  }
  mode='user';resetForm();init();all();account('user');
 }catch(e){if(e.status!=401){account('down');toast(e.message,true)}}
}
function signedOut(){
 clearTimeout(timer);me=null;mode='guest';sent='';write(FLAG,null);
 S=clean(guestRaw());resetForm();init();all();account('guest');
}
async function submit(form,fn){
 const buttons=[...form.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);
 try{await fn()}catch(e){toast(e.message,true)}finally{buttons.forEach(b=>b.disabled=false)}
}
const creds=()=>{
 const email=$('#ae').value.trim(),password=$('#aw').value;
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('Enter a valid email address.');
 if(password.length<8)throw new Error('The password needs at least 8 characters.');
 return{email,password};
};
$('#af').onsubmit=e=>{e.preventDefault();submit(e.target,async()=>{const out=await api('POST','/api/auth/signin',creds());$('#aw').value='';await signedIn(out.user)})};
$('#aup').onclick=()=>submit($('#af'),async()=>{
 const out=await api('POST','/api/auth/signup',creds());$('#aw').value='';
 if(out.user)await signedIn(out.user);else{account('guest','Check your email for a confirmation link, then sign in. If you already have an account, sign in or reset your password.');toast('Check your email.')}
});
$('#afp').onclick=()=>submit($('#af'),async()=>{
 const email=$('#ae').value.trim();if(!email)throw new Error('Enter your email first.');
 await api('POST','/api/auth/recover',{email});toast('If that address has an account, a reset link is on its way.');
});
$('#apw').onclick=()=>{account('reset');$('#pw').focus()};
$('#pwx').onclick=()=>{$('#pw').value='';account('user')};
$('#pf').onsubmit=e=>{e.preventDefault();submit(e.target,async()=>{
 const password=$('#pw').value;if(password.length<8)throw new Error('The password needs at least 8 characters.');
 await api('POST','/api/auth/password',{password});$('#pw').value='';account('user');toast('Password updated.');
})};
$('#aout').onclick=()=>submit($('#au'),async()=>{await flush();await api('POST','/api/auth/signout');signedOut();toast('Signed out.')});
$('#amv').onclick=()=>submit($('#au'),async()=>{await moveGuest();await load();resetForm();init();all();account('user');toast('Copied to your account.')});
$('#art').onclick=()=>boot();

/* Email links (confirm sign-up, reset password) return here with tokens after the #. */
async function fromEmailLink(){
 if(!location.hash)return null;
 const h=new URLSearchParams(location.hash.slice(1));
 if(!h.get('access_token')&&!h.get('error_description'))return null;
 history.replaceState(null,'',location.pathname);
 if(h.get('error_description')){go('a');toast(h.get('error_description'),true);return null}
 const out=await api('POST','/api/auth/session',{access_token:h.get('access_token'),refresh_token:h.get('refresh_token')});
 /* Ask first, so that a link someone else sends cannot quietly sign you in to their account. */
 if(!confirm('Continue as '+out.user.email+'?')){await api('POST','/api/auth/signout');return null}
 return{user:out.user,recovery:h.get('type')=='recovery'};
}
(function(){
 const w=document.getElementById('wl'),x=document.getElementById('wlx');
 if(w&&!read('fundingdesk.welcome')){w.hidden=false;x.addEventListener('click',()=>{write('fundingdesk.welcome','1');w.hidden=true})}
 if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));
})();
async function boot(){
 account(mode=='wait'?'wait':'guest');
 try{
  const link=await fromEmailLink();
  const user=link?link.user:(await api('GET','/api/auth/me')).user;
  if(user){await signedIn(user);if(link&&link.recovery&&mode=='user'){go('a');account('reset')}}
  else if(mode=='wait'){signedOut();toast('Your session ended. Sign in again.',true)}
 }catch(e){
  if(mode=='wait')account('down');else account(e.status==503||e.status==404?'off':'guest');
  if(location.hash||mode=='wait')toast(e.message,true);
 }
}
/* Pick up trades added on another device, and send any plan changes still waiting. */
document.addEventListener('visibilitychange',async()=>{
 if(mode!='user')return;
 if(document.visibilityState=='hidden')return flush();
 if(pending||busy)return;
 try{const out=await data('GET','');S.t=clean({t:out.trades}).t;all()}catch(e){}
});

init();all();boot();
