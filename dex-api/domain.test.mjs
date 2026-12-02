import test from 'node:test';import assert from 'node:assert/strict';import {validateOrder,validateUpdate,makeToken,digest,equal} from './domain.mjs';
const request={mode:'service',topic:'Сайты и лендинги',name:'Test',contact:'test@example.invalid',budget:'10000',details:'test',consent:true};
test('valid order',()=>assert.equal(validateOrder(request).topic,request.topic));
test('consent and input limits',()=>{assert.throws(()=>validateOrder({...request,consent:false}));assert.throws(()=>validateOrder({...request,details:'x'.repeat(3001)}));assert.throws(()=>validateOrder({...request,topic:'invalid'}))});
test('purchase format',()=>{assert.throws(()=>validateOrder({...request,mode:'buy',topic:'QRonus',format:'invalid'}));assert.equal(validateOrder({...request,mode:'buy',topic:'QRonus',format:'Лицензия на использование'}).topic,'QRonus')});
test('tracking tokens',()=>{const a=makeToken(),b=makeToken();assert.equal(a.length,43);assert.notEqual(a,b);assert.equal(digest(a).length,64);assert.ok(equal(a,a));assert.ok(!equal(a,b))});
test('status updates',()=>{assert.equal(validateUpdate({status:'review',amount:1234}).amount,1234);assert.throws(()=>validateUpdate({status:'paid'}));assert.throws(()=>validateUpdate({status:'review',amount:-1}))});
