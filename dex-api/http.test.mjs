import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import net from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
const local=net.createServer();await new Promise(r=>local.listen(0,'127.0.0.1',r));const port=local.address().port;await new Promise(r=>local.close(r));
test('HTTP smoke: public storefront, admin shell, safe unavailable orders',async t=>{
  const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PORT:String(port),ENABLE_ORDERS:'0',DATA_PROCESSING_APPROVED:'0',DATABASE_URL:'',ADMIN_TOKEN:'',PUBLIC_ORIGIN:'',PRIVACY_POLICY_TEXT:''},stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',x=>output+=x);child.stderr.on('data',x=>output+=x);
  t.after(async()=>{if(child.exitCode===null){child.kill('SIGTERM');await once(child,'exit')}});
  const base='http://127.0.0.1:'+port;let health;for(let i=0;i<60;i++){try{health=await fetch(base+'/health');if(health.ok)break}catch{}if(child.exitCode!==null)break;await delay(100)}
  assert.ok(health?.ok,output);assert.deepEqual(await health.json(),{ok:true});
  const root=await fetch(base+'/');assert.equal(root.status,200);assert.match(await root.text(),/DEX Studio/);assert.equal(root.headers.get('x-content-type-options'),'nosniff');
  const admin=await fetch(base+'/admin');assert.equal(admin.status,200);assert.match(await admin.text(),/Управление заказами/);
  const ready=await fetch(base+'/api/ready');assert.deepEqual(await ready.json(),{orders:false,payments:false});
  const create=await fetch(base+'/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(create.status,503);
  const dashboard=await fetch(base+'/api/admin/orders');assert.equal(dashboard.status,503);
  const cross=await fetch(base+'/api/orders',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://example.invalid'},body:'{}'});assert.equal(cross.status,403);
  const policy=await fetch(base+'/privacy');assert.equal(policy.status,404);
});
