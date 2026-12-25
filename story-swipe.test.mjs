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
  {loader:"assets/js/kuro-sns-feature-loader.js",root:"assets/js",worker:"sw.js",generation:"20261225-storyswipe1"},
  {loader:"mobile/assets/js/kuro-sns-feature-loader.js",root:"mobile/assets/js",worker:"mobile/mobile-sw.js",generation:"20261225-storyswipe1"}
 ];
 for(const target of targets){
  const loader=fs.readFileSync(new URL("./"+target.loader,import.meta.url),"utf8");
  const worker=fs.readFileSync(new URL("./"+target.worker,import.meta.url),"utf8");
  const expected=versionsFromLoader(loader),dependencies=versionsFromFeatureDependencies(target.root,expected),actual=versionsFromServiceWorker(worker);
  assert.equal(expected.size,9,target.loader+" must define all primary feature modules");
  for(const [feature,version] of dependencies){
   const existing=expected.get(feature);
   assert.ok(!existing||existing===version,target.loader+" must not request conflicting versions for "+feature);
   expected.set(feature,version);
  }
  assert.equal(actual.size,expected.size,target.worker+" must precache every module dependency");
  for(const [feature,version] of expected){
   assert.equal(actual.get(feature),version,target.worker+" must use the same version for "+feature);
  }
  assert.ok(worker.includes(target.generation),target.worker+" must rotate its cache generation");
 }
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
  assert.match(html,/kuro-call-meeting\.css\?v=20261224-teamscallui5/,target.html+" meeting stylesheet");
  if(target.mobile)assert.match(html,/href="\.\/assets\/css\/kuro-call-meeting\.css/,target.html+" mobile stylesheet root");
  else assert.match(html,/href="\/assets\/css\/kuro-call-meeting\.css/,target.html+" desktop stylesheet root");
  assert.match(html,/kuro-sns-feature-loader\.js\?v=\d{8}-[a-z0-9]+/,target.html+" refreshed feature loader");
  assert.ok(loader.includes("features/calls.js?v=20261224-teamscallui4"),target.loader+" current call module import");
  assert.ok(css.includes("#kuroCallOverlay .kuro-meeting-workspace{display:flex"),target.css+" flex meeting workspace");
  assert.ok(css.includes("#kuroCallOverlay .kuro-meeting-stage{"),target.css+" stage styling");
  assert.ok(css.includes("#kuroCallOverlay .kuro-meeting-sidepanel{"),target.css+" participant rail styling");
  assert.ok(css.includes("@media(max-width:700px)"),target.css+" mobile responsive rules");
  assert.ok(css.includes('data-layout="speaker"'),target.css+" speaker layout styles");
  assert.ok(calls.includes("export function syncKuroCallParticipantList()"),target.calls+" participant renderer");
  assert.ok(calls.includes("for(const tile of $('#kuroCallVideos .kuro-call-tile'))"),target.calls+" iterates every call tile");
  assert.ok(!calls.includes("for(const tile of $('#kuroCallVideos .kuro-call-tile'))"),target.calls+" must not iterate a single-element query");
  assert.ok(calls.includes("appendChild(box);syncKuroCallParticipantList();"),target.calls+" participant insertion sync");
  assert.ok(calls.includes("delete kuroCall.remoteProfiles[uid]"),target.calls+" leave roster cleanup");
  assert.ok(worker.includes("20261225-motion3"),target.worker+" current service worker cache generation");
  assert.ok(worker.includes("features/calls.js?v=20261224-teamscallui4"),target.worker+" precached current call module");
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
