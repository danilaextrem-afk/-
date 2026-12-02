import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import net from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
const local=net.createServer();await new Promise(r=>local.listen(0,'127.0.0.1',r));const port=local.address().port;await new Promise(r=>local.close(r));
test('HTTP smoke: public storefront, admin shell, safe unavailable orders',async t=>{
  const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PORT:String(port),ENABLE_ORDERS:'0',ENABLE_QUOTES:'0',DATA_PROCESSING_APPROVED:'0',DATABASE_URL:'',ADMIN_TOKEN:'',PUBLIC_ORIGIN:'',PRIVACY_POLICY_TEXT:''},stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',x=>output+=x);child.stderr.on('data',x=>output+=x);
  t.after(async()=>{if(child.exitCode===null){child.kill('SIGTERM');await once(child,'exit')}});
  const base='http://127.0.0.1:'+port;let health;for(let i=0;i<60;i++){try{health=await fetch(base+'/health');if(health.ok)break}catch{}if(child.exitCode!==null)break;await delay(100)}
  assert.ok(health?.ok,output);assert.deepEqual(await health.json(),{ok:true});
  const root=await fetch(base+'/');assert.equal(root.status,200);assert.match(await root.text(),/DEX Studio/);assert.equal(root.headers.get('x-content-type-options'),'nosniff');
  const admin=await fetch(base+'/admin');assert.equal(admin.status,200);assert.match(await admin.text(),/Управление заказами/);
  const ready=await fetch(base+'/api/ready');assert.deepEqual(await ready.json(),{orders:false,quotes:false,payments:false});
  const create=await fetch(base+'/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(create.status,503);
  const dashboard=await fetch(base+'/api/admin/orders');assert.equal(dashboard.status,503);
  const cross=await fetch(base+'/api/orders',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://example.invalid'},body:'{}'});assert.equal(cross.status,403);
  const policy=await fetch(base+'/privacy');assert.equal(policy.status,404);
});

test('Configured admin: correct key reads database, invalid key rejected, public orders disabled',{skip:!process.env.DATABASE_URL||!process.env.ADMIN_TOKEN},async t=>{
  const sock=net.createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const p=sock.address().port;await new Promise(r=>sock.close(r));
  const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PORT:String(p),ENABLE_ORDERS:'0',DATA_PROCESSING_APPROVED:'0'},stdio:['ignore','ignore','ignore']});
  t.after(async()=>{if(child.exitCode===null){child.kill('SIGTERM');await once(child,'exit')}});
  const base='http://127.0.0.1:'+p;let h;for(let i=0;i<80;i++){try{h=await fetch(base+'/health');if(h.ok)break}catch{}await delay(100)}
  assert.ok(h?.ok);const bad=await fetch(base+'/api/admin/orders',{headers:{Authorization:'Bearer invalid'}});assert.equal(bad.status,401);
  const headers={Authorization:'Bearer '+process.env.ADMIN_TOKEN};const orders=await fetch(base+'/api/admin/orders',{headers});assert.equal(orders.status,200);assert.ok(Array.isArray((await orders.json()).orders));const stats=await fetch(base+'/api/admin/stats',{headers});assert.equal(stats.status,200);assert.ok(Array.isArray((await stats.json()).counts));const ready=await fetch(base+'/api/ready');assert.equal((await ready.json()).orders,false);
});

test('Anonymous quote lifecycle on configured database',{skip:!process.env.DATABASE_URL||!process.env.ADMIN_TOKEN},async t=>{
  const {randomUUID,randomBytes}=await import('node:crypto');
  const sock=net.createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const p=sock.address().port;await new Promise(r=>sock.close(r));
  const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PORT:String(p),ENABLE_ORDERS:'0',ENABLE_QUOTES:'1',DATA_PROCESSING_APPROVED:'0',NOTIFY_WEBHOOK_URL:''},stdio:['ignore','ignore','ignore']});
  t.after(async()=>{if(child.exitCode===null){child.kill('SIGTERM');await once(child,'exit')}});
  const base='http://127.0.0.1:'+p;let h;for(let i=0;i<80;i++){try{h=await fetch(base+'/health');if(h.ok)break}catch{}await delay(100)}
  assert.ok(h?.ok);const ready=await fetch(base+'/api/ready');assert.deepEqual(await ready.json(),{orders:false,quotes:true,payments:false});
  const id=randomUUID(),token=randomBytes(32).toString('base64url'),data={id,token,mode:'service',topic:'Другая задача',format:'',budget:0};
  const post=()=>fetch(base+'/api/quotes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const created=await post();assert.equal(created.status,201);assert.equal((await created.json()).order.id,id);
  const retry=await post();assert.equal(retry.status,200);
  const denied=await fetch(base+'/api/quotes/'+id,{headers:{Authorization:'Bearer '+randomBytes(32).toString('base64url')}});assert.equal(denied.status,404);
  const headers={Authorization:'Bearer '+process.env.ADMIN_TOKEN,'Content-Type':'application/json'};
  const patch=await fetch(base+'/api/admin/orders/'+id,{method:'PATCH',headers,body:JSON.stringify({status:'cancelled',note:'Автоматический технический тест. Не заявка клиента.',amount:null})});assert.equal(patch.status,200);
  const lookup=await fetch(base+'/api/quotes/'+id,{headers:{Authorization:'Bearer '+token}});assert.equal(lookup.status,200);assert.equal((await lookup.json()).order.status,'cancelled');
});
