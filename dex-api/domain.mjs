import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
export const services=['Сайты и лендинги','Telegram-боты','Автоматизация','Доработка сайта','ИИ-интеграции','Веб-сервисы / MVP','Другая задача'];
export const products=['SellerGuard','QRonus','VeltriX','Nova AI','Realtor AI','РАЗЛОМ: ЗОНА'];
export const formats=['Полный выкуп исходного кода и прав','Лицензия на использование','Интеграция или доработка'];
export const statuses=['new','review','agreed','in_progress','delivered','closed','cancelled'];
export const digest=value=>createHash('sha256').update(value).digest('hex');
export const makeToken=()=>randomBytes(32).toString('base64url');
export function equal(a,b){if(typeof a!=='string'||typeof b!=='string')return false;return timingSafeEqual(Buffer.from(digest(a)),Buffer.from(digest(b)))}
function str(v,max,required=false){if(typeof v!=='string'||v.length>max||required&&!v.trim())throw Error('invalid_field');return v.trim()}
export function validateOrder(body){if(!body||typeof body!=='object'||Array.isArray(body)||body.consent!==true)throw Error('consent_required');if(!['service','buy'].includes(body.mode))throw Error('invalid_mode');const topic=str(body.topic,100,true);if(!(body.mode==='buy'?products:services).includes(topic))throw Error('invalid_topic');const format=body.mode==='buy'?str(body.format,100,true):'';if(body.mode==='buy'&&!formats.includes(format))throw Error('invalid_format');return {mode:body.mode,topic,format,name:str(body.name,120,true),contact:str(body.contact,150,true),budget:str(body.budget||'',100),details:str(body.details,3000,true)}}
export function validateUpdate(body){if(!body||!statuses.includes(body.status))throw Error('invalid_status');return {status:body.status,note:str(body.note||'',1000),amount:body.amount===null||body.amount===undefined?null:(Number.isSafeInteger(body.amount)&&body.amount>=0&&body.amount<=100000000?body.amount:(()=>{throw Error('invalid_amount')})())}}
