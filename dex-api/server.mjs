import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {validateOrder,validateUpdate,makeToken,digest,equal,services,products,formats} from './domain.mjs';
const env=process.env,port=Number(env.PORT||3000),db=env.DATABASE_URL?new Pool({connectionString:env.DATABASE_URL,max:5,connectionTimeoutMillis:5000,statement_timeout:5000}):null;
const adminConfigured=Boolean(db)&&typeof env.ADMIN_TOKEN==='string'&&env.ADMIN_TOKEN.length>=32;
const enabled=env.ENABLE_ORDERS==='1'&&env.DATA_PROCESSING_APPROVED==='1'&&env.ADMIN_TOKEN?.length>=32&&Boolean(db)&&/^https:\/\/[^/]+$/.test(env.PUBLIC_ORIGIN||'')&&Boolean(env.PRIVACY_POLICY_TEXT?.trim());
const quotesEnabled=adminConfigured&&env.ENABLE_QUOTES==='1';
let initialized=false;const limits=new Map();
const pages={'/':new URL('../it-studio/index.html',import.meta.url),'/admin':new URL('./admin.html',import.meta.url)};
const common={'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Cache-Control':'no-store'};
function send(res,status,value){res.writeHead(status,{...common,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))}
async function init(){if(!adminConfigured||initialized)return initialized;if(!db)return false;try{await db.query('CREATE TABLE IF NOT EXISTS dex_orders (id uuid PRIMARY KEY, token_hash text NOT NULL, mode text NOT NULL, topic text NOT NULL, format text NOT NULL, name text NOT NULL, contact text NOT NULL, budget text NOT NULL, details text NOT NULL, status text NOT NULL DEFAULT \'new\', customer_note text NOT NULL DEFAULT \'\', amount integer, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), consent_at timestamptz NOT NULL DEFAULT now())');await db.query('ALTER TABLE dex_orders ADD COLUMN IF NOT EXISTS anonymous_quote boolean NOT NULL DEFAULT false');initialized=true;return true}catch{return false}}
async function ready(){if(!await init())return false;try{await db.query('SELECT 1');return true}catch{return false}}
function limited(req,kind,max){const now=Date.now();for(const [key,val] of limits)if(val.until<now)limits.delete(key);const key=kind+':'+(req.socket.remoteAddress||'unknown');let v=limits.get(key);if(!v){if(limits.size>10000)return true;v={count:0,until:now+60000};limits.set(key,v)}return ++v.count>max}
function auth(req){const h=req.headers.authorization;return typeof h==='string'&&h.startsWith('Bearer ')?h.slice(7):''}
async function body(req){if(!(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))throw Error('content_type');let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>20000)throw Error('body_too_large');chunks.push(chunk)}return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
function originOk(req){const o=req.headers.origin;if(!o)return true;return typeof env.PUBLIC_ORIGIN==='string'&&o===env.PUBLIC_ORIGIN}
function publicOrder(r){return {id:r.id,topic:r.topic,mode:r.mode,format:r.format,anonymous_quote:r.anonymous_quote===true,status:r.status,note:r.customer_note,amount:r.amount,created_at:r.created_at,updated_at:r.updated_at}}
async function notify(id){if(!env.NOTIFY_WEBHOOK_URL)return;try{const url=new URL(env.NOTIFY_WEBHOOK_URL);if(url.protocol!=='https:')return;await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(env.NOTIFY_WEBHOOK_TOKEN?{Authorization:'Bearer '+env.NOTIFY_WEBHOOK_TOKEN}:{})},body:JSON.stringify({event:'dex.order.created',id}),signal:AbortSignal.timeout(5000),redirect:'error'})}catch{console.error('Order notification failed; order remains stored')}}
const server=http.createServer(async(req,res)=>{try{
const path=new URL(req.url,'http://localhost').pathname;
const quoteCors=path==='/api/ready'||path==='/api/quotes'||/^\/api\/quotes\/[0-9a-f-]{36}$/i.test(path);
const storefrontOrigin='https://dex-studio-portfolio.onrender.com';
const storefrontRequest=quoteCors&&req.headers.origin===storefrontOrigin;
if(storefrontRequest){res.setHeader('Access-Control-Allow-Origin',storefrontOrigin);res.setHeader('Vary','Origin');if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Max-Age':'600'});return res.end()}}

if(req.method==='GET'&&pages[path]){const data=await readFile(pages[path]);res.writeHead(200,{...common,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' mailto:"});return res.end(data)}
if(path==='/privacy'&&req.method==='GET'){if(!env.PRIVACY_POLICY_TEXT?.trim())return send(res,404,{error:'policy_unavailable'});res.writeHead(200,{...common,'Content-Type':'text/plain; charset=utf-8'});return res.end(env.PRIVACY_POLICY_TEXT)}
if(path==='/health'&&req.method==='GET')return send(res,200,{ok:true});
if(path==='/api/ready'&&req.method==='GET')return send(res,200,{orders:enabled&&await ready(),quotes:quotesEnabled&&await ready(),payments:false});
if(!path.startsWith('/api/'))return send(res,404,{error:'not_found'});
if(!storefrontRequest&&!originOk(req))return send(res,403,{error:'origin'});
const adminPath=path.startsWith('/api/admin/');
if(adminPath){if(!adminConfigured)return send(res,503,{error:'orders_unavailable'});if(limited(req,'admin',60))return send(res,429,{error:'rate_limit'});if(!equal(auth(req),env.ADMIN_TOKEN))return send(res,401,{error:'unauthorized'});}
const quotePath=path==='/api/quotes'||/^\/api\/quotes\/[0-9a-f-]{36}$/i.test(path);
if((!adminPath&&!(quotePath?quotesEnabled:enabled))||!await ready())return send(res,503,{error:'orders_unavailable'});
if(path==='/api/quotes'&&req.method==='POST'){
 if(limited(req,'quote-create',8))return send(res,429,{error:'rate_limit'});
 let d;try{d=await body(req)}catch{return send(res,400,{error:'invalid_quote'})}
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
 if(!d||!uuid.test(d.id)||!(/^[A-Za-z0-9_-]{43}$/).test(d.token)||!['service','buy'].includes(d.mode)||!(d.mode==='buy'?products:services).includes(d.topic)||!(d.mode==='buy'?formats.includes(d.format):d.format==='')||![0,10000,30000,50000,100000,250000,500000].includes(d.budget))return send(res,400,{error:'invalid_quote'});
 const h=digest(d.token),budget=d.budget?String(d.budget):'';
 const old=await db.query('SELECT id,topic,mode,format,status,customer_note,amount,created_at,updated_at,anonymous_quote,token_hash FROM dex_orders WHERE id=$1',[d.id]);
 if(old.rows[0])return old.rows[0].anonymous_quote&&equal(old.rows[0].token_hash,h)?send(res,200,{order:publicOrder(old.rows[0]),token:d.token}):send(res,409,{error:'conflict'});
 const {rows}=await db.query("INSERT INTO dex_orders(id,token_hash,mode,topic,format,name,contact,budget,details,anonymous_quote) SELECT $1,$2,$3,$4,$5,'Запрос без контактов','',$6,'Предварительный запрос стоимости; ответ через кабинет',true WHERE (SELECT count(*) FROM dex_orders WHERE anonymous_quote AND created_at>now()-interval '1 day')<200 ON CONFLICT(id) DO NOTHING RETURNING id,topic,mode,format,status,customer_note,amount,created_at,updated_at,anonymous_quote",[d.id,h,d.mode,d.topic,d.format,budget]);
 if(!rows[0])return send(res,429,{error:'quote_limit'});send(res,201,{order:publicOrder(rows[0]),token:d.token});void notify(d.id);return;
}
const qm=path.match(/^\/api\/quotes\/([0-9a-f-]{36})$/i);
if(qm&&req.method==='GET'){if(limited(req,'quote-lookup',90))return send(res,429,{error:'rate_limit'});const token=auth(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))return send(res,404,{error:'not_found'});const {rows}=await db.query('SELECT id,topic,mode,format,status,customer_note,amount,created_at,updated_at,anonymous_quote FROM dex_orders WHERE id=$1 AND token_hash=$2 AND anonymous_quote=true',[qm[1],digest(token)]);return rows[0]?send(res,200,{order:publicOrder(rows[0])}):send(res,404,{error:'not_found'})}

if(path==='/api/orders'&&req.method==='POST'){if(limited(req,'create',12))return send(res,429,{error:'rate_limit'});let d;try{d=validateOrder(await body(req))}catch{return send(res,400,{error:'invalid_order'})}const id=randomUUID(),token=makeToken();const {rows}=await db.query('INSERT INTO dex_orders(id,token_hash,mode,topic,format,name,contact,budget,details) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,topic,mode,format,status,customer_note,amount,created_at,updated_at',[id,digest(token),d.mode,d.topic,d.format,d.name,d.contact,d.budget,d.details]);send(res,201,{order:publicOrder(rows[0]),token});void notify(id);return}
const match=path.match(/^\/api\/orders\/([0-9a-f-]{36})$/i);
if(match&&req.method==='GET'){if(limited(req,'lookup',90))return send(res,429,{error:'rate_limit'});const token=auth(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))return send(res,404,{error:'not_found'});const {rows}=await db.query('SELECT id,topic,mode,format,status,customer_note,amount,created_at,updated_at FROM dex_orders WHERE id=$1 AND token_hash=$2',[match[1],digest(token)]);return rows[0]?send(res,200,{order:publicOrder(rows[0])}):send(res,404,{error:'not_found'})}
if(adminPath){
if(path==='/api/admin/orders'&&req.method==='GET'){const {rows}=await db.query('SELECT id,mode,topic,format,name,contact,budget,details,status,customer_note,amount,created_at,updated_at,anonymous_quote FROM dex_orders ORDER BY created_at DESC LIMIT 200');return send(res,200,{orders:rows})}
if(path==='/api/admin/stats'&&req.method==='GET'){const {rows}=await db.query('SELECT status, count(*)::int AS count FROM dex_orders GROUP BY status');return send(res,200,{counts:rows})}
const m=path.match(/^\/api\/admin\/orders\/([0-9a-f-]{36})$/i);if(m&&req.method==='PATCH'){let d;try{d=validateUpdate(await body(req))}catch{return send(res,400,{error:'invalid_update'})}const {rowCount}=await db.query('UPDATE dex_orders SET status=$2,customer_note=$3,amount=$4,updated_at=now() WHERE id=$1',[m[1],d.status,d.note,d.amount]);return send(res,rowCount?200:404,{ok:Boolean(rowCount)})}}
return send(res,404,{error:'not_found'});
}catch{if(!res.headersSent)send(res,500,{error:'internal_error'});else res.end()}});
server.requestTimeout=15000;server.headersTimeout=10000;server.maxHeadersCount=60;server.listen(port,'0.0.0.0');
process.on('SIGTERM',()=>{server.close(()=>{if(db)void db.end()})});
