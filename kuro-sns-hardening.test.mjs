import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { readJsonBody, readRequestBytesLimited, RealtimeHub, enforceApiWriteRateLimit } from "./kuro-sns-worker.js";

function makeRealtimeNamespace(){
 const instances=new Map();
 return{
  idFromName:name=>String(name),
  get:id=>{
   const key=String(id);
   if(!instances.has(key)){
    const values=new Map();
    const storage={
     async get(name){return values.get(name)},
     async put(name,value){values.set(name,value)},
     async delete(name){return values.delete(name)},
     async list(options={}){return new Map([...values.entries()].filter(([name])=>name.startsWith(options.prefix||"")))},
     async transaction(callback){return callback(this)}
    };
    instances.set(key,new RealtimeHub({storage},{}));
   }
   return{
    fetch:async(input,init={})=>{
     const request=input instanceof Request?input:new Request(input,init);
     return instances.get(key).fetch(request);
    }
   };
  }
 };
}

test("JSON request bodies are streamed and rejected above the configured byte limit",async()=>{
 const valid=new Request("https://example.test/api/posts",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text:"こんにちは"})});
 assert.deepEqual(await readJsonBody(valid,128),{text:"こんにちは"});

 const oversized=new Request("https://example.test/api/posts",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text:"x".repeat(1024)})});
 await assert.rejects(()=>readJsonBody(oversized,128),error=>error&&error.status===413);

 const oversizedBinary=new Request("https://example.test/api/uploads",{method:"POST",body:new Uint8Array(1024)});
 await assert.rejects(()=>readRequestBytesLimited(oversizedBinary,128),error=>error&&error.status===413);
});

test("RealtimeHub rate limit endpoint enforces an atomic fixed-window quota",async()=>{
 const storageValues=new Map();
 const storage={
  async get(name){return storageValues.get(name)},
  async put(name,value){storageValues.set(name,value)},
  async delete(name){return storageValues.delete(name)},
  async transaction(callback){return callback(this)}
 };
 const hub=new RealtimeHub({storage},{});
 const check=async()=>{
  const response=await hub.fetch(new Request("https://rate-limit.internal/rate-limit",{
   method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify({bucket:"unit-test",limit:2,windowMs:60000})
  }));
  return{status:response.status,result:await response.json()};
 };
 const first=await check(),second=await check(),third=await check();
 assert.equal(first.status,200);
 assert.equal(first.result.allowed,true);
 assert.equal(second.result.allowed,true);
 assert.equal(second.result.remaining,0);
 assert.equal(third.result.allowed,false);
 assert.ok(third.result.retryAfterSeconds>=1);
});

test("write API rate limits apply per account and return Retry-After",async()=>{
 const REALTIME=makeRealtimeNamespace();
 const env={REALTIME,RATE_LIMITS_REQUIRED:"true"};
 const request=new Request("https://example.test/api/posts",{
  method:"POST",headers:{"CF-Connecting-IP":"203.0.113.14","content-type":"application/json"},body:"{}"
 });
 for(let i=0;i<15;i++)assert.equal(await enforceApiWriteRateLimit(request,env,{id:"user-one"}),null);
 const limited=await enforceApiWriteRateLimit(request,env,{id:"user-one"});
 assert.equal(limited.status,429);
 assert.ok(Number(limited.headers.get("retry-after"))>=1);

 // A second account on the same IP has a separate account quota and remains below the IP cap.
 assert.equal(await enforceApiWriteRateLimit(request,env,{id:"user-two"}),null);
});

test("write API fails closed when rate limiting is required but its binding is missing",async()=>{
 const request=new Request("https://example.test/api/posts",{method:"POST"});
 const response=await enforceApiWriteRateLimit(request,{RATE_LIMITS_REQUIRED:"true"},{id:"user-one"});
 assert.equal(response.status,503);
});

function versionsFromLoader(source){
 const versions=new Map();
 for(const match of source.matchAll(/import\("\.\/features\/([^/"]+)\.js\?v=([^"]+)"\)/g)){
  versions.set(match[1],match[2]);
 }
 return versions;
}
function versionsFromServiceWorker(source){
 const versions=new Map();
 for(const match of source.matchAll(/["'](?:\/mobile)?\/assets\/js\/features\/([^/"]+)\.js\?v=([^"']+)["']/g)){
  versions.set(match[1],match[2]);
 }
 return versions;
}
function versionsFromFeatureDependencies(root,features){
 const versions=new Map();
 for(const feature of features.keys()){
  const source=fs.readFileSync(new URL("./"+root+"/features/"+feature+".js",import.meta.url),"utf8");
  for(const match of source.matchAll(/from\s+["']\.\/([^/"]+)\.js\?v=([^"']+)["']/g)){
   versions.set(match[1],match[2]);
  }
 }
 return versions;
}

test("desktop and mobile Service Worker precache URLs match their lazy module versions and local imports",()=>{
 const targets=[
  {loader:"assets/js/kuro-sns-feature-loader.js",root:"assets/js",worker:"sw.js",generation:"20261222-pushpermission1"},
  {loader:"mobile/assets/js/kuro-sns-feature-loader.js",root:"mobile/assets/js",worker:"mobile/mobile-sw.js",generation:"20261222-pushpermission1"}
 ];
 for(const target of targets){
  const loader=fs.readFileSync(new URL("./"+target.loader,import.meta.url),"utf8");
  const worker=fs.readFileSync(new URL("./"+target.worker,import.meta.url),"utf8");
  const expected=versionsFromLoader(loader),dependencies=versionsFromFeatureDependencies(target.root,expected),actual=versionsFromServiceWorker(worker);
  for(const [feature,version] of dependencies){
   const existing=expected.get(feature);
   assert.ok(!existing||existing===version,target.loader+" must not request conflicting versions for "+feature);
   expected.set(feature,version);
  }
  assert.equal(expected.size,9+dependencies.size,target.loader+" must define all primary modules and include their local dependencies");
  assert.equal(actual.size,expected.size,target.worker+" must precache every module dependency");
  for(const [feature,version] of expected){
   assert.equal(actual.get(feature),version,target.worker+" must use the same version for "+feature);
  }
  assert.ok(worker.includes(target.generation),target.worker+" must rotate its cache generation");
 }
});
