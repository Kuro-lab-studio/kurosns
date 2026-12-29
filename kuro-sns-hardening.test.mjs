import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { readJsonBody, readRequestBytesLimited, RealtimeHub, enforceApiWriteRateLimit, enforceApiPublicReadRateLimit } from "./kuro-sns-worker.js";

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

test("public read APIs enforce per-IP limits for expensive anonymous endpoints",async()=>{
 const REALTIME=makeRealtimeNamespace();
 const env={REALTIME,RATE_LIMITS_REQUIRED:"true"};
 const request=new Request("https://example.test/api/hashtags/suggest?q=security",{
  headers:{"CF-Connecting-IP":"203.0.113.25"}
 });
 for(let i=0;i<20;i++)assert.equal(await enforceApiPublicReadRateLimit(request,env),null);
 const limited=await enforceApiPublicReadRateLimit(request,env);
 assert.equal(limited.status,429);
 assert.ok(Number(limited.headers.get("retry-after"))>=1);

 const profileRequest=new Request("https://example.test/api/public/users/11111111-1111-4111-8111-111111111111",{
  headers:{"CF-Connecting-IP":"203.0.113.26"}
 });
 for(let i=0;i<30;i++)assert.equal(await enforceApiPublicReadRateLimit(profileRequest,env),null);
 assert.equal((await enforceApiPublicReadRateLimit(profileRequest,env)).status,429);
});

test("public read APIs fail closed when the rate-limit service or client IP is unavailable",async()=>{
 const request=new Request("https://example.test/api/hashtags/suggest");
 assert.equal((await enforceApiPublicReadRateLimit(request,{RATE_LIMITS_REQUIRED:"true",REALTIME:makeRealtimeNamespace()})).status,503);
 const withIp=new Request(request.url,{headers:{"CF-Connecting-IP":"203.0.113.27"}});
 assert.equal((await enforceApiPublicReadRateLimit(withIp,{RATE_LIMITS_REQUIRED:"true"})).status,503);
});

test("write API fails closed when rate limiting is required but its binding is missing",async()=>{
 const request=new Request("https://example.test/api/posts",{method:"POST"});
 const response=await enforceApiWriteRateLimit(request,{RATE_LIMITS_REQUIRED:"true"},{id:"user-one"});
 assert.equal(response.status,503);
});

test("desktop and mobile Service Workers cache the shell immediately and lazy modules on demand",()=>{
 const targets=[
  {html:"index.html",loader:"assets/js/kuro-sns-feature-loader.js",worker:"sw.js",lazyPrefix:"/assets/js/features/",localApi:"/assets/js/core-local-api.js"},
  {html:"mobile/index.html",loader:"mobile/assets/js/kuro-sns-feature-loader.js",worker:"mobile/mobile-sw.js",lazyPrefix:"/mobile/assets/js/features/",localApi:"/mobile/assets/js/core-local-api.js"}
 ];
 const generations=[];
 for(const target of targets){
  const html=fs.readFileSync(new URL("./"+target.html,import.meta.url),"utf8");
  const loader=fs.readFileSync(new URL("./"+target.loader,import.meta.url),"utf8");
  const worker=fs.readFileSync(new URL("./"+target.worker,import.meta.url),"utf8");
  const shell=worker.match(/const KURO_APP_SHELL_ASSETS = \[([\s\S]*?)\];/);
  assert.ok(shell,target.worker+" must declare shell assets");
  const scripts=[...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map(match=>match[1])
    .filter(url=>/(?:core|kuro-sns-feature-loader)\.js\?v=/.test(url));
  assert.equal(scripts.length,2,target.html+" must load only the core and feature loader as shell scripts");
  for(const script of scripts){
   const url=new URL(script,target.html.startsWith("mobile/")?"https://kurosns.example/mobile/":"https://kurosns.example/");
   assert.ok(shell[1].includes(url.pathname+url.search),target.worker+" must precache "+url.pathname+url.search);
  }
  assert.doesNotMatch(shell[1],/\/features\/[^"]+\.js\?v=/,
    target.worker+" must not download feature modules during Service Worker installation");
  assert.ok(loader.includes("features/calls.js?v=20261224-teamscallui4"),target.loader+" must retain the lazy calls module");
  assert.ok(worker.includes('const KURO_LAZY_MODULE_PATH_PREFIX = "'+target.lazyPrefix+'"'),
    target.worker+" must identify lazy feature modules");
  assert.ok(worker.includes("url.pathname.startsWith(KURO_LAZY_MODULE_PATH_PREFIX)"),
    target.worker+" must cache lazy feature modules after they are requested");
  assert.ok(worker.includes('const KURO_LOCAL_API_PATH = "'+target.localApi+'"'),
    target.worker+" must identify the development-only local API bundle");
  assert.ok(worker.includes("url.pathname === KURO_LOCAL_API_PATH"),
    target.worker+" must cache the local API bundle only when it is requested");
  const generation=worker.match(/const KURO_STATIC_CACHE_NAME = KURO_STATIC_CACHE_PREFIX \+ "([^"]+)"/)?.[1];
  assert.ok(generation&&/^\d{8}-[a-z0-9-]+$/.test(generation),target.worker+" must define a dated cache generation");
  generations.push(generation);
 }
 assert.equal(generations[0],generations[1],"desktop and mobile must use the same cache generation");
});


test("desktop and mobile call screens use the responsive Teams-inspired meeting shell and participant rail",()=>{
 const targets=[
  {html:"index.html",calls:"assets/js/features/calls.js",loader:"assets/js/kuro-sns-feature-loader.js",worker:"sw.js",css:"assets/css/kuro-call-meeting.css",mobile:false},
  {html:"mobile/index.html",calls:"mobile/assets/js/features/calls.js",loader:"mobile/assets/js/kuro-sns-feature-loader.js",worker:"mobile/mobile-sw.js",css:"mobile/assets/css/kuro-call-meeting.css",mobile:true}
 ];
 for(const target of targets){
  const html=fs.readFileSync(new URL("./"+target.html,import.meta.url),"utf8");
  const calls=fs.readFileSync(new URL("./"+target.calls,import.meta.url),"utf8");
  const loader=fs.readFileSync(new URL("./"+target.loader,import.meta.url),"utf8");
  const worker=fs.readFileSync(new URL("./"+target.worker,import.meta.url),"utf8");
  const css=fs.readFileSync(new URL("./"+target.css,import.meta.url),"utf8");
  assert.ok(html.includes('class="kuro-meeting-shell"'),target.html+" meeting shell");
  assert.ok(html.includes('<main class="kuro-meeting-workspace">'),target.html+" responsive workspace");
  assert.ok(html.includes('<section class="kuro-meeting-stage"'),target.html+" main meeting stage");
  assert.ok(html.includes('class="kuro-meeting-sidepanel" id="kuroCallParticipants"'),target.html+" participant rail");
  assert.ok(html.includes('id="kuroCallParticipantList"'),target.html+" participant list");
  assert.ok(html.includes('id="kuroCallChatForm"'),target.html+" meeting chat composer");
  assert.ok(html.includes('id="kuroCallSettingsPanel"'),target.html+" meeting settings panel");
  const meetingStylesheetUrl=(target.mobile?"./assets/css/kuro-call-meeting.css":"/assets/css/kuro-call-meeting.css")+"?v=20261224-teamscallui5";
  assert.ok(loader.includes(`"calls": "${meetingStylesheetUrl}"`),target.loader+" lazy meeting stylesheet URL");
  assert.match(html,/kuro-sns-feature-loader\.js\?v=\d{8}-[a-z0-9]+/,target.html+" refreshed feature loader");
  assert.ok(loader.includes("features/calls.js?v=20261224-teamscallui4"),target.loader+" current call module import");
  assert.ok(css.includes("#kuroCallOverlay .kuro-meeting-workspace{display:flex"),target.css+" flex meeting workspace");
  assert.ok(css.includes("#kuroCallOverlay .kuro-meeting-stage{"),target.css+" stage styling");
  assert.ok(css.includes("#kuroCallOverlay .kuro-meeting-sidepanel{"),target.css+" participant rail styling");
  assert.ok(css.includes("@media(max-width:700px)"),target.css+" mobile responsive rules");
  assert.ok(css.includes('data-layout="speaker"'),target.css+" speaker layout styles");
  assert.ok(calls.includes("export function syncKuroCallParticipantList()"),target.calls+" participant renderer");
  assert.match(calls,/for\(const tile of \$\$\(/,target.calls+" iterates a NodeList of call tiles");
  assert.doesNotMatch(calls,/for\(const tile of \$\(/,target.calls+" must not iterate a single-element query");
  assert.ok(calls.includes("appendChild(box);syncKuroCallParticipantList();"),target.calls+" participant insertion sync");
  assert.ok(calls.includes("delete kuroCall.remoteProfiles[uid]"),target.calls+" leave roster cleanup");
  const shell=worker.match(/const KURO_APP_SHELL_ASSETS = \[([\s\S]*?)\];/);
  assert.ok(shell,target.worker+" shell asset list");
  assert.doesNotMatch(shell[1],/features\/calls\.js\?v=/,target.worker+" must keep the call module out of the initial shell");
  assert.ok(worker.includes("url.pathname.startsWith(KURO_LAZY_MODULE_PATH_PREFIX)"),target.worker+" must cache the call module when requested");
 }
});
test("desktop and mobile screens omit redundant helper copy while retaining important guidance",()=>{
 const htmlFiles=["index.html","mobile/index.html"];
 for(const file of htmlFiles){
  const html=fs.readFileSync(new URL("./"+file,import.meta.url),"utf8");
  for(const phrase of [
   "最新の投稿を表示中",
   "投稿・ユーザー・コミュニティを検索</p>",
   "アカウントやKuroの利用方法を管理できます。",
   "あなたらしさが伝わるプロフィールに整えましょう。",
   "投稿やプロフィールに表示される写真です。",
   "他のユーザーに表示される基本情報です。",
   "ゲーム・SNS・配信などのアカウントを追加・管理できます。",
   "このブラウザでの利用を終了",
   "ショートカット"
  ]) assert.ok(!html.includes(phrase),file+" still contains redundant copy: "+phrase);
  assert.match(html,/現在、ユーザーネームの変更には対応していません。/);
 }
 for(const root of ["assets/js","mobile/assets/js"]){
  const home=fs.readFileSync(new URL("./"+root+"/features/home.js",import.meta.url),"utf8");
  const search=fs.readFileSync(new URL("./"+root+"/features/search.js",import.meta.url),"utf8");
  const profile=fs.readFileSync(new URL("./"+root+"/features/profile.js",import.meta.url),"utf8");
  const community=fs.readFileSync(new URL("./"+root+"/features/community.js",import.meta.url),"utf8");
  const core=fs.readFileSync(new URL("./"+root+"/core.js",import.meta.url),"utf8");
  assert.doesNotMatch(home,/保存した投稿はまだありません。投稿の保存ボタンから追加できます。|投稿がありません。最初の一言を投稿してみましょう。/);
  assert.ok(!search.includes("キーワードを入力して検索してください。投稿・ユーザー・コミュニティ・メッセージなどをまとめて探せます。"));
  assert.ok(!search.includes("summary.textContent='「'+query+'」を"));
  assert.doesNotMatch(profile,/まだ連携アカウントはありません。上から追加できます。/);
  assert.doesNotMatch(community,/カテゴリの名称はチャンネル編集欄から選択できます。|標準ロールの権限とカスタムロールはサーバーへ保存されます。|参加中のメンバーを検索し、ロールを割り当てられます。|招待コードによる参加方法はそのまま利用できます。/);
  assert.doesNotMatch(core,/選択した相手に同じメッセージを転送します。|ミュートすると、このトークの通知表示を停止します。/);
  assert.match(community,/相手が承認するまで、メンバーには追加されません。/);
  assert.match(core,/参加メンバーは誰でも他のメンバーを追加・削除できます。/);
 }
});
