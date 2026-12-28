import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker, {RealtimeHub,stickerAssetGatewayUrl,cloudinaryMediaFromUrl,deleteCloudinaryMediaAfterContentRemoval,broadcastToRecipients,processRealtimeRetryBatch,realtimeRetryDelaySeconds,isGuestPublicReadRequest,retryTransientD1Read} from "./kuro-sns-worker.js";
const FRONTEND_FEATURES = ["home", "posts", "search", "community", "settings", "chat", "notifications", "profile", "calls"];

test("guest browsing only bypasses auth for public read-only routes",()=>{
 const allowed=[
  "https://kurosns.cc.cd/api/posts",
  "https://kurosns.cc.cd/api/posts?tab=popular",
  "https://kurosns.cc.cd/api/posts/123",
  "https://kurosns.cc.cd/api/users/kuro",
  "https://kurosns.cc.cd/api/users",
  "https://kurosns.cc.cd/api/search?q=hello&type=posts",
  "https://kurosns.cc.cd/api/search?q=hello&type=users",
  "https://kurosns.cc.cd/api/search?q=hello&type=communities",
  "https://kurosns.cc.cd/api/trends",
  "https://kurosns.cc.cd/api/stickers"
 ];
 for(const url of allowed)assert.equal(isGuestPublicReadRequest(new Request(url)),true,url);
 const denied=[
  new Request("https://kurosns.cc.cd/api/posts",{method:"POST"}),
  new Request("https://kurosns.cc.cd/api/posts?tab=following"),
  new Request("https://kurosns.cc.cd/api/posts?tab=saved"),
  new Request("https://kurosns.cc.cd/api/posts/123/like",{method:"PUT"}),
  new Request("https://kurosns.cc.cd/api/conversations"),
  new Request("https://kurosns.cc.cd/api/notifications"),
  new Request("https://kurosns.cc.cd/api/users/kuro/followers"),
  new Request("https://kurosns.cc.cd/api/users/kuro/follow",{method:"PUT"}),
  new Request("https://kurosns.cc.cd/api/search?q=secret&type=messages"),
  new Request("https://kurosns.cc.cd/api/communities"),
  new Request("https://kurosns.cc.cd/api/reports",{method:"POST"})
 ];
 for(const request of denied)assert.equal(isGuestPublicReadRequest(request),false,request.url+" "+request.method);
});

test("desktop and mobile clients start in guest mode and retain the return screen for login",()=>{
 for(const path of ["index.html","mobile/index.html"]){
  const source=readFrontendSource(path);
  assert.match(source,/let IS_GUEST=false/,path+" guest state");
  assert.match(source,/function showLoginPrompt\(\)/,path+" login prompt");
  assert.match(source,/guestReturnRoute=null/,path+" return state");
  assert.match(source,/pendingGuestReturn\.view/,path+" return navigation");
  assert.match(source,/id="guest-login-entry"/,path+" guest login entry");
  assert.match(source,/id="auth-continue-guest"/,path+" continue browsing control");
  assert.match(source,/id="guest-compose-prompt"/,path+" guest composer prompt");
  assert.match(source,/if\(IS_GUEST\)\{showLoginPrompt\(\);throw/,path+" API write guard");
  assert.match(source,/if\(IS_GUEST\)\{showLoginPrompt\(\);throw Object\.assign/,path+" direct follow guard");
 }
});

function readFrontendSource(relativeHtmlPath) {
  const normalizedPath = String(relativeHtmlPath).replace(/^\.\//, "");
  const sourcePath = normalizedPath === "kuro-sns.html" ? "index.html" : normalizedPath;
  const html = fs.readFileSync(new URL("./" + sourcePath, import.meta.url), "utf8");
  const assetRoot = sourcePath.startsWith("mobile/") ? "./mobile/assets/js" : "./assets/js";
  const modules = FRONTEND_FEATURES.map(name =>
    fs.readFileSync(new URL(assetRoot + "/features/" + name + ".js", import.meta.url), "utf8")
  );
  const core = fs.readFileSync(new URL(assetRoot + "/core.js", import.meta.url), "utf8");
  return [html, ...modules, core].join("\n");
}

test("desktop and mobile avatar resolvers normalize canonical Worker storage URLs from either public domain",()=>{
 for(const path of ["assets/js/core.js","mobile/assets/js/core.js"]){
  const source=fs.readFileSync(new URL("./"+path,import.meta.url),"utf8");
  const start=source.indexOf("function avatarImageSource(value){");
  const end=source.indexOf("\nconst bottom=",start);
  assert.ok(start>=0&&end>start,path+" must contain the avatar URL resolver");
  const resolver=source.slice(start,end);
  const sandbox={
   window:{location:{href:"https://kuro2.cc.cd/profile"}},
   URL,
   KURO_SUPABASE_URL:"https://kuro2.cc.cd",
   API_BASE:"https://kuro2.cc.cd/api",
   SUPABASE_PROXY_BASE:"https://kuro2.cc.cd/api/supabase-proxy",
   safeImg:value=>String(value||""),
   input:"https://api.kurosns.cc.cd/storage/v1/object/public/avatars/"+USER_ID+"/avatar-22222222-2222-4222-8222-222222222222.jpg?v=1"
  };
  vm.runInNewContext(resolver+"\nresult=avatarImageSource(input);",sandbox);
  assert.equal(sandbox.result,"https://kuro2.cc.cd/api/supabase-proxy/storage/v1/object/public/avatars/"+USER_ID+"/avatar-22222222-2222-4222-8222-222222222222.jpg?v=1");
 }
});


test("desktop and mobile avatar retry URLs bypass cached failed proxy responses",()=>{
 for(const path of ["assets/js/core.js","mobile/assets/js/core.js"]){
  const source=fs.readFileSync(new URL("./"+path,import.meta.url),"utf8");
  const start=source.indexOf("function avatarRetrySource(source,attempt){");
  const end=source.indexOf("\nconst av=",start);
  assert.ok(start>=0&&end>start,path+" must contain the avatar retry resolver");
  const resolver=source.slice(start,end);
  const sandbox={
   window:{location:{href:"https://kuro2.cc.cd/profile"}},
   URL,
   input:"https://kuro2.cc.cd/api/supabase-proxy/storage/v1/object/public/avatars/11111111-1111-4111-8111-111111111111/avatar-22222222-2222-4222-8222-222222222222.jpg"
  };
  vm.runInNewContext(resolver+"\nresult=avatarRetrySource(input,1);",sandbox);
  const result=new URL(sandbox.result);
  assert.equal(result.pathname,new URL(sandbox.input).pathname,path+" must preserve the proxy path");
  assert.match(result.searchParams.get("_kuro_avatar_retry"),/^1-\d+$/,path+" must add a unique retry query");
 }
});

test("desktop and mobile realtime clients fail over from kuro2 to the canonical Worker hostname",()=>{
 for(const path of ["assets/js/core.js","mobile/assets/js/core.js"]){
  const source=fs.readFileSync(new URL("./"+path,import.meta.url),"utf8");
  const start=source.indexOf("function realtimeSocketBaseCandidates(){");
  const end=source.indexOf("\nlet eventsSocketBaseIndex=0;",start);
  assert.ok(start>=0&&end>start,path+" must define realtime socket candidates");
  const helper=source.slice(start,end);
  const sandbox={API_BASE:"/api",URL,window:{location:{href:"https://kuro2.cc.cd/"}}};
  vm.runInNewContext(helper+"\nresult=realtimeSocketBaseCandidates();",sandbox);
  assert.deepEqual(Array.from(sandbox.result),[
   "wss://kuro2.cc.cd/api",
   "wss://api.kurosns.cc.cd/api"
  ],path+" must prefer the current host then the canonical Worker host");
 }
});

test("realtime WebSocket handoff logs non-101 Durable Object responses without logging auth protocols",()=>{
 const source=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
 assert.ok(source.includes("Durable Object rejected WebSocket upgrade"));
 assert.ok(source.includes("Durable Object WebSocket handoff failed"));
 assert.ok(source.includes("roomKind:kind,status:response.status"));
});

test("desktop and mobile profile paths read and write the canonical Worker endpoints",()=>{
  for(const path of ["assets/js/core.js","mobile/assets/js/core.js"]){
    const source=fs.readFileSync(new URL("./"+path,import.meta.url),"utf8");
    const remote=source.slice(source.indexOf("const RemoteAPI="));
    assert.match(remote,/me:async\(\)=>R\('GET','\/me'\)/);
    assert.match(remote,/updateMe:async b=>\{\s*const updated=await R\('PATCH','\/me',b\)/);
    const userStart=remote.indexOf("user:async h=>{"),userEnd=remote.indexOf("relationships:async h=>",userStart);
    const userApi=remote.slice(userStart,userEnd);
    assert.match(userApi,/R\('GET','\/users\/'\+encodeURIComponent\(handle\)\)/);
    assert.doesNotMatch(userApi,/fetchSupabaseProfile/);
    assert.match(source,/event\.type==='profile_updated'/);
    assert.match(source,/cache:'no-store'/);
    const htmlPath=path.startsWith("mobile/")?"mobile/index.html":"index.html";
    const html=fs.readFileSync(new URL("./"+htmlPath,import.meta.url),"utf8");
    const shellAssets=html.match(/<script\b[^>]*\bsrc=["']([^"']*(?:core|kuro-sns-feature-loader)\.js\?v=[^"']+)["']/gi);
    assert.ok(shellAssets&&shellAssets.length===2,htmlPath+" must request the core and feature-loader bundles");
    const serviceWorkerPath=path.startsWith("mobile/")?"mobile/mobile-sw.js":"sw.js";
    const serviceWorker=fs.readFileSync(new URL("./"+serviceWorkerPath,import.meta.url),"utf8");
    for(const asset of shellAssets){
      const source=asset.match(/\bsrc=["']([^"']+)["']/i);
      const assetUrl=new URL(source[1],path.startsWith("mobile/")?"https://kurosns.example/mobile/":"https://kurosns.example/");
      assert.ok(serviceWorker.includes(assetUrl.pathname+assetUrl.search),serviceWorkerPath+" must precache the current shell bundle");
    }
    const appShellAssets=serviceWorker.match(/const KURO_APP_SHELL_ASSETS = \[([\s\S]*?)\];/);
    assert.ok(appShellAssets,serviceWorkerPath+" must define shell assets");
    assert.doesNotMatch(appShellAssets[1],/\/features\/[^"]+\.js\?/,
      serviceWorkerPath+" must not preload lazy feature modules during installation");
    const lazyModulePrefix=path.startsWith("mobile/")?"/mobile/assets/js/features/":"/assets/js/features/";
    assert.ok(serviceWorker.includes('const KURO_LAZY_MODULE_PATH_PREFIX = "'+lazyModulePrefix+'"'),
      serviceWorkerPath+" must cache feature modules when requested");
  }
  const workerSources=["sw.js","mobile/mobile-sw.js"].map(path=>
    fs.readFileSync(new URL("./"+path,import.meta.url),"utf8")
  );
  const cacheGenerations=workerSources.map(source=>
    source.match(/const KURO_STATIC_CACHE_NAME = KURO_STATIC_CACHE_PREFIX \+ "([^"]+)"/)?.[1]
  );
  assert.ok(cacheGenerations[0],"desktop service worker must define a cache generation");
  assert.ok(cacheGenerations[1],"mobile service worker must define a cache generation");
  assert.equal(cacheGenerations[1],cacheGenerations[0],"desktop and mobile must use the same cache generation");
});

const env={};
const SUPABASE_URL="https://example.supabase.co";
const SUPABASE_ANON_KEY="test-publishable-key";
const USER_ID="11111111-1111-4111-8111-111111111111";
const authUser={id:USER_ID,email:"test@example.invalid",user_metadata:{name:"incorrect-auth-metadata",handle:"wrong-source"}};
const profileRow={
 id:USER_ID,username:"test_user",display_name:"テストユーザー",bio:"Supabaseのプロフィール",
 avatar_url:"https://res.cloudinary.com/example/image/upload/avatar.png",
 website:"https://example.com",social_links:{x:"https://x.com/example"},kuro_id:"KURO-TEST12345678",
 updated_at:"2026-12-04T00:00:00.000Z"
};
const jsonResponse=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{"content-type":"application/json"}});
function mockSupabase(t,{updatedProfile,followerRows=[],failFollowOffset=null}={}){
 const originalFetch=globalThis.fetch;
 const calls=[];
 let canonicalProfile=profileRow;
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  const method=init.method||"GET";
  calls.push({url,method,headers:init.headers||{},body:init.body?JSON.parse(init.body):undefined});
  if(url.pathname==="/auth/v1/user"&&method==="GET")return jsonResponse(authUser);
  if(url.pathname==="/rest/v1/profiles"){
   if(method==="PATCH"){canonicalProfile=updatedProfile||profileRow;return jsonResponse([canonicalProfile]);}
   if(url.searchParams.get("username")==="eq.kuro_admin")return jsonResponse([{id:OFFICIAL_ADMIN_ID,username:"kuro_admin"}]);
   return jsonResponse([canonicalProfile]);
  }
  if(url.pathname==="/rest/v1/follows"){
   const followerFilter=url.searchParams.get("follower_id"),followingFilter=url.searchParams.get("following_id");
   const rows=followerRows.filter(row=>(followerFilter?String(row.follower_id)===followerFilter.slice(3):String(row.following_id)===String(followingFilter||"").slice(3)));
   const range=String(init.headers?.range||"");
   if(range){
    const dash=range.indexOf("-"),start=Number(range.slice(0,dash)),end=Number(range.slice(dash+1));
    if(dash<1||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start)throw new Error("Unexpected follows Range header: "+range);
    if(failFollowOffset!==null&&start===failFollowOffset)return new Response("temporary follows failure",{status:503});
    const page=rows.slice(start,end+1);
    const contentRange=page.length?start+"-"+(start+page.length-1)+"/"+rows.length:"*/"+rows.length;
    return new Response(JSON.stringify(page),{status:200,headers:{"content-type":"application/json","content-range":contentRange}});
   }
   return jsonResponse(rows);
  }
  throw new Error("Unexpected mocked request: "+url.pathname);
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 return calls;
}

test("health is public and identifies KURO SNS",async()=>{
 const response=await worker.fetch(new Request("https://example.test/api/health"),env);
 assert.equal(response.status,200);
 assert.equal((await response.json()).app,"kuro-sns");
});

test("health responds with CORS headers for the deployed KURO SNS domain",async()=>{
 const response=await worker.fetch(new Request("https://example.test/api/health",{headers:{origin:"https://kurosns.cc.cd"}}),{ALLOWED_ORIGIN:"https://kurosns.cc.cd"});
 assert.equal(response.status,200);
 assert.equal(response.headers.get("access-control-allow-origin"),"https://kurosns.cc.cd");
});
test("health responds with CORS headers for the second KURO SNS public domain",async()=>{
 const response=await worker.fetch(new Request("https://example.test/api/health",{headers:{origin:"https://kuro2.cc.cd"}}),{ALLOWED_ORIGIN:"https://kurosns.cc.cd,https://www.kurosns.cc.cd,https://kuro2.cc.cd"});
 assert.equal(response.status,200);
 assert.equal(response.headers.get("access-control-allow-origin"),"https://kuro2.cc.cd");
});
test("preflight OPTIONS returns explicit CORS headers for the production KURO SNS origin",async()=>{
 const response=await worker.fetch(new Request("https://example.test/api/auth-gate",{
  method:"OPTIONS",headers:{origin:"https://kurosns.cc.cd","access-control-request-method":"POST","access-control-request-headers":"content-type"}
 }),{ALLOWED_ORIGIN:"https://kurosns.cc.cd"});
 assert.equal(response.status,204);
 assert.equal(response.headers.get("access-control-allow-origin"),"https://kurosns.cc.cd");
 assert.match(response.headers.get("access-control-allow-methods"),/POST/);
 assert.match(response.headers.get("access-control-allow-headers"),/content-type/i);
 assert.match(response.headers.get("access-control-allow-headers"),/accept-profile/i);
 assert.match(response.headers.get("access-control-allow-headers"),/prefer/i);
});

test("health grants CORS access to the existing Kuroadmin origin for moderation",async()=>{
 const response=await worker.fetch(new Request("https://example.test/api/health",{headers:{origin:"https://kurolab.cc.cd"}}),{ALLOWED_ORIGIN:"https://kurosns.cc.cd,https://kuro2.cc.cd"});
 assert.equal(response.status,200);
 assert.equal(response.headers.get("access-control-allow-origin"),"https://kurolab.cc.cd");
});
test("preflight OPTIONS allows the Kuroadmin origin for authenticated moderation requests",async()=>{
 const response=await worker.fetch(new Request("https://example.test/api/auth-gate",{
  method:"OPTIONS",headers:{origin:"https://admin.kurolab.cc.cd","access-control-request-method":"PATCH","access-control-request-headers":"authorization,content-type"}
 }),{ALLOWED_ORIGIN:"https://kurosns.cc.cd,https://kuro2.cc.cd"});
 assert.equal(response.status,204);
 assert.equal(response.headers.get("access-control-allow-origin"),"https://admin.kurolab.cc.cd");
 assert.match(response.headers.get("access-control-allow-methods"),/PATCH/);
 assert.match(response.headers.get("access-control-allow-headers"),/authorization/i);
});
test("preflight OPTIONS rejects unapproved origins without reflecting them",async()=>{
 const response=await worker.fetch(new Request("https://example.test/api/auth-gate",{
  method:"OPTIONS",headers:{origin:"https://attacker.example","access-control-request-method":"POST","access-control-request-headers":"content-type"}
 }),{ALLOWED_ORIGIN:"https://kurosns.cc.cd"});
 assert.equal(response.status,403);
 assert.equal(response.headers.get("access-control-allow-origin"),null);
});

test("API requests require Supabase bearer authentication",async()=>{
 const response=await worker.fetch(new Request("https://example.test/api/posts"),env);
 assert.equal(response.status,401);
});
test("unknown unauthenticated API routes are not exposed",async()=>{
 const response=await worker.fetch(new Request("https://example.test/api/admin"),env);
 assert.equal(response.status,401);
});
test("GET /me reads the canonical Supabase public.profiles row without D1 profile storage",async t=>{
 const calls=mockSupabase(t);
 const communityDb=new FakeD1({firstValue:sql=>sql.includes("community_system_state")?{key:"official_community_members_v1"}:null});
 const response=await worker.fetch(new Request("https://example.test/api/me",{headers:{authorization:"Bearer verified-access-token"}}),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.id,USER_ID);
 assert.equal(data.name,"テストユーザー");
 assert.equal(data.handle,"test_user");
 assert.equal(data.bio,"Supabaseのプロフィール");
 assert.deepEqual(data.socials,{x:"https://x.com/example"});
 assert.equal(data.kuroId,"KURO-TEST12345678");
 assert.equal(calls.filter(call=>call.url.pathname==="/rest/v1/profiles").length,2);
 assert.ok(calls.some(call=>call.url.searchParams.get("username")==="eq.kuro_admin"));
 assert.equal(calls.some(call=>call.url.pathname==="/auth/v1/user"&&call.method==="PUT"),false);
});
test("PATCH /me writes profile fields into Supabase public.profiles",async t=>{
 const updated={...profileRow,display_name:"変更後の名前",bio:"更新した自己紹介",website:"https://updated.example",avatar_url:"https://res.cloudinary.com/example/image/upload/new.png",social_links:{instagram:"https://instagram.com/example"}};
 const calls=mockSupabase(t,{updatedProfile:updated});
 const response=await worker.fetch(new Request("https://example.test/api/me",{
  method:"PATCH",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({name:"変更後の名前",bio:"更新した自己紹介",link:"https://updated.example",avatar:updated.avatar_url,socials:{instagram:"https://instagram.com/example"}})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.name,"変更後の名前");
 assert.equal(data.link,"https://updated.example");
 assert.deepEqual(data.socials,{instagram:"https://instagram.com/example"});
 const patch=calls.find(call=>call.url.pathname==="/rest/v1/profiles"&&call.method==="PATCH");
 assert.ok(patch);
 assert.equal(patch.body.display_name,"変更後の名前");
 assert.deepEqual(patch.body.social_links,{instagram:"https://instagram.com/example"});
 assert.equal(calls.some(call=>call.url.pathname==="/auth/v1/user"&&call.method==="PUT"),false);
});

test("PATCH /me broadcasts profile_updated to followers",async t=>{
 const updated={...profileRow,display_name:"反映確認後の名前",bio:"新しい自己紹介",website:"https://fresh.example",avatar_url:"https://example.test/fresh-avatar.png",updated_at:"2026-12-20T12:00:00.000Z"};
 const calls=mockSupabase(t,{updatedProfile:updated,followerRows:[{follower_id:PEER_ID,following_id:USER_ID}]});
 const realtimeEvents=[];
 const REALTIME={idFromName:name=>name,get:name=>({fetch:async(input,init={})=>{
  const request=new Request(input,init);
  realtimeEvents.push({name,event:await request.json()});
  return jsonResponse({ok:true,connected:true,delivered:1});
 }})};
 const response=await worker.fetch(new Request("https://example.test/api/me",{
  method:"PATCH",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({name:updated.display_name,bio:updated.bio,link:updated.website,avatar:updated.avatar_url})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,REALTIME});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.name,updated.display_name);
 assert.equal(realtimeEvents.length,1);
 assert.equal(realtimeEvents[0].name,"user:"+PEER_ID);
 assert.equal(realtimeEvents[0].event.type,"profile_updated");
 assert.equal(realtimeEvents[0].event.userId,USER_ID);
 assert.ok(calls.some(call=>call.url.pathname==="/rest/v1/follows"));
});


class FakeD1 {
 constructor({allRows,firstValue}={}){this.calls=[];this.reads=[];this.allRows=allRows;this.firstValue=firstValue;this.directPairs=new Map();this.directConversations=new Set();}
 prepare(sql){
  const owner=this;
  return {bind(...args){return{
   run:async()=>{
    owner.calls.push({sql,args});
    if(sql.includes("INSERT OR IGNORE INTO direct_conversation_pairs(pair_key,conversation_id,created_at) VALUES(?,?,?)")&&!owner.directPairs.has(String(args[0])))owner.directPairs.set(String(args[0]),String(args[1]));
    if(sql.includes("INSERT OR IGNORE INTO direct_conversations(id,kind,title,created_by,created_at,updated_at,payload)"))owner.directConversations.add(String(args[0]));
    return{success:true};
   },
   all:async()=>{owner.reads.push({sql,args});return{results:typeof owner.allRows==="function"?(owner.allRows(sql,args)||[]):(owner.allRows||[])};},
   first:async()=>{
    owner.reads.push({sql,args});
    if(sql.includes("SELECT conversation_id FROM direct_conversation_pairs")){const value=owner.directPairs.get(String(args[0]));if(value)return{conversation_id:value};}
    if(sql.includes("SELECT id FROM direct_conversations WHERE id=?")){const value=String(args[0]);if(owner.directConversations.has(value))return{id:value};}
    return typeof owner.firstValue==="function"?owner.firstValue(sql,args):(owner.firstValue??null);
   }
  }}};
 }
}
class DirectPairFakeD1 {
 constructor(){this.calls=[];this.reads=[];this.pairs=new Map();this.conversations=new Set();this.participants=new Set();}
 prepare(sql){
  const owner=this;
  return {bind(...args){return{
   run:async()=>{
    owner.calls.push({sql,args});
    if(sql.includes("INSERT OR IGNORE INTO direct_conversation_pairs(pair_key,conversation_id,created_at) VALUES(?,?,?)")){
     if(!owner.pairs.has(String(args[0])))owner.pairs.set(String(args[0]),String(args[1]));
    }
    if(sql.includes("INSERT OR IGNORE INTO direct_conversations"))owner.conversations.add(String(args[0]));
    if(sql.includes("INSERT OR IGNORE INTO direct_participants")){
     for(let i=0;i+2<args.length;i+=3)owner.participants.add(String(args[i])+":"+String(args[i+1]));
    }
    return{success:true};
   },
   all:async()=>{owner.reads.push({sql,args});return{results:[]};},
   first:async()=>{
    owner.reads.push({sql,args});
    if(sql.includes("SELECT conversation_id FROM direct_conversation_pairs")){
     const value=owner.pairs.get(String(args[0]));return value?{conversation_id:value}:null;
    }
    if(sql.includes("SELECT id FROM direct_conversations WHERE id=?")){
     const value=String(args[0]);return owner.conversations.has(value)?{id:value}:null;
    }
    return null;
   }
  }}};
 }
}
const PEER_ID="22222222-2222-4222-8222-222222222222";
const peerProfile={id:PEER_ID,username:"peer_user",display_name:"正しい相手の名前",bio:"Supabaseから取得した自己紹介",avatar_url:"https://example.test/avatar.png",website:"",social_links:{},kuro_id:"",updated_at:"2026-12-04T00:00:00.000Z"};
function mockSupabaseProfiles(t){
 const originalFetch=globalThis.fetch;
 const calls=[];
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  calls.push({url,init});
  if(url.pathname==="/auth/v1/user")return jsonResponse(authUser);
  if(url.pathname==="/rest/v1/profiles"){
   const idFilter=url.searchParams.get("id");
   const usernameFilter=url.searchParams.get("username");
   if(usernameFilter)return jsonResponse([peerProfile]);
   if(idFilter&&idFilter.includes(USER_ID)&&idFilter.includes(PEER_ID))return jsonResponse([profileRow,peerProfile]);
   if(idFilter&&idFilter.includes(USER_ID))return jsonResponse([profileRow]);
   if(idFilter&&idFilter.includes(PEER_ID))return jsonResponse([peerProfile]);
   return jsonResponse(usernameFilter?[]:[peerProfile]);
  }
  if(url.pathname==="/rest/v1/follows"){
   const method=init.method||"GET";
   if(method==="HEAD"){
    const count=url.searchParams.get("select")==="following_id"?4:5;
    return new Response(null,{status:200,headers:{"content-range":"0-0/"+count}});
   }
   if(method==="POST")return jsonResponse([{follower_id:USER_ID,following_id:PEER_ID}],201);
   const followerFilter=url.searchParams.get("follower_id"),followingFilter=url.searchParams.get("following_id");
   let rows=[];
   if(followerFilter==="eq."+USER_ID&&followingFilter==="eq."+PEER_ID)rows=[];
   else if(followerFilter==="eq."+USER_ID)rows=[{follower_id:USER_ID,following_id:PEER_ID}];
   else if(followingFilter==="eq."+USER_ID)rows=[];
   const range=String(init.headers?.range||"");
   if(range){
    const dash=range.indexOf("-"),start=Number(range.slice(0,dash)),end=Number(range.slice(dash+1));
    if(dash<1||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start)throw new Error("Unexpected follows Range header: "+range);
    const page=rows.slice(start,end+1);
    const contentRange=page.length?start+"-"+(start+page.length-1)+"/"+rows.length:"*/"+rows.length;
    return new Response(JSON.stringify(page),{status:200,headers:{"content-type":"application/json","content-range":contentRange}});
   }
   return jsonResponse(rows);
  }
  throw new Error("Unexpected Supabase request "+url.pathname);
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 return calls;
}

test("GET /communities/:id/channels refreshes the connected user's presence after membership changes",async t=>{
 mockSupabaseProfiles(t);
 const communityDb=new FakeD1({allRows:sql=>sql.includes("WITH scoped_channels")?[{is_member:1,id:"channel-1",name:"雑談",topic:"",muted:0,last_read_at:0,unread:0}]:[]});
 const presenceCalls=[];
 const REALTIME={
  idFromName:name=>name,
  get:name=>({fetch:async(input,init={})=>{
   const url=new URL(typeof input==="string"?input:input.url);
   presenceCalls.push({name,url,body:JSON.parse(init.body||"{}")});
   return jsonResponse({ok:true,sessions:1,failed:0});
  }})
 };
 const communityId="33333333-3333-4333-8333-333333333333";
 const response=await worker.fetch(new Request("https://example.test/api/communities/"+communityId+"/channels",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,REALTIME});
 assert.equal(response.status,200);
 assert.equal(presenceCalls.length,1);
 assert.equal(presenceCalls[0].name,"user:"+USER_ID);
 assert.equal(presenceCalls[0].url.pathname,"/presence/community");
 assert.deepEqual(presenceCalls[0].body,{userId:USER_ID,communityId,active:true});
 assert.deepEqual(await response.json(),[{id:"channel-1",name:"雑談",topic:"",unread:0,lastReadAt:0,muted:false}]);
});

test("expected HTTP authentication rejections are not logged as Worker errors",async()=>{
 const originalError=console.error,originalInfo=console.info,errors=[],infos=[];
 console.error=(...args)=>errors.push(args);
 console.info=(...args)=>infos.push(args);
 try{
  const response=await worker.fetch(new Request("https://example.test/api/admin"),env);
  assert.equal(response.status,401);
  assert.equal(errors.length,0);
  assert.ok(infos.some(args=>args[0]==="[kuro-sns-worker] request rejected"));
 }finally{
  console.error=originalError;console.info=originalInfo;
 }
});

test("POST /posts stores only UUID and post data, not profile snapshots",async t=>{
 mockSupabaseProfiles(t);
 const db=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/posts",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"プロフィールは別DB",img:""})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:db,DB_SOCIAL:new FakeD1()});
 assert.equal(response.status,201);
 const insert=db.calls.find(call=>call.sql.includes("INSERT INTO posts("));
 assert.ok(insert);
 assert.equal(insert.args[1],USER_ID);
 assert.equal(insert.args[3],null);
 assert.equal(insert.args[6],"{}");
 assert.equal(JSON.stringify(insert.args).includes("テストユーザー"),false);
 assert.equal(JSON.stringify(insert.args).includes("test_user"),false);
});

test("POST /posts persists video-only media and preserves video type",async t=>{
 mockSupabaseProfiles(t);
 const videoUrl="https://res.cloudinary.com/example/video/upload/v1/posts/clip.mp4";
 const db=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/posts",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"",media:[{url:videoUrl,type:"video",resourceType:"video"}]})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:db,DB_SOCIAL:new FakeD1()});
 assert.equal(response.status,201);
 const data=await response.json();
 assert.equal(data.img,videoUrl);
 assert.deepEqual(data.media,[{url:videoUrl,type:"video"}]);
 const insert=db.calls.find(call=>call.sql.includes("INSERT INTO posts("));
 assert.ok(insert);
 assert.deepEqual(JSON.parse(insert.args[5]),[{url:videoUrl,type:"video"}]);
});

test("POST /posts stores text and video together",async t=>{
 mockSupabaseProfiles(t);
 const videoUrl="https://res.cloudinary.com/example/video/upload/v1/posts/captioned.mp4";
 const db=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/posts",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"動画付き投稿",media:[{url:videoUrl,type:"video"}]})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:db,DB_SOCIAL:new FakeD1()});
 assert.equal(response.status,201);
 const data=await response.json();
 assert.equal(data.text,"動画付き投稿");
 assert.equal(data.media[0].type,"video");
});

test("POST /uploads uses Cloudinary auto upload and returns video resource metadata",async t=>{
 const originalFetch=globalThis.fetch,cloudinaryCalls=[];
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  if(url.pathname==="/auth/v1/user")return jsonResponse(authUser);
  if(url.pathname==="/rest/v1/profiles")return jsonResponse([profileRow]);
  if(url.hostname==="api.cloudinary.com"){
   cloudinaryCalls.push({url,init});
   const file=init.body&&init.body.get("file");
   assert.equal(file.type,"video/mp4");
   assert.equal(init.headers.Authorization,"Basic "+Buffer.from("test-key:test-secret").toString("base64"));
    assert.equal(init.body.get("folder"),"kurosns/user-media-30d");
   return jsonResponse({secure_url:"https://res.cloudinary.com/test/video/upload/clip.mp4",resource_type:"video",format:"mp4",bytes:4});
  }
  throw new Error("Unexpected request "+url.href);
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 const response=await worker.fetch(new Request("https://example.test/api/uploads",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"video/mp4"},
  body:new Uint8Array([0,1,2,3])
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,CLOUDINARY_CLOUD_NAME:"test-cloud",CLOUDINARY_API_KEY:"test-key",CLOUDINARY_API_SECRET:"test-secret"});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.resourceType,"video");
 assert.equal(data.format,"mp4");
 assert.equal(data.url,"https://res.cloudinary.com/test/video/upload/clip.mp4");
 assert.equal(cloudinaryCalls.length,1);
 assert.match(cloudinaryCalls[0].url.pathname,/\/test-cloud\/auto\/upload$/);
});

test("POST /uploads fails closed when Cloudinary API secret is stale instead of using an unsigned preset",async t=>{
 const originalFetch=globalThis.fetch,cloudinaryCalls=[];
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  if(url.pathname==="/auth/v1/user")return jsonResponse(authUser);
  if(url.pathname==="/rest/v1/profiles")return jsonResponse([profileRow]);
  if(url.hostname==="api.cloudinary.com"){
   cloudinaryCalls.push({url,init});
   assert.equal(init.body.get("file").type,"image/png");
   assert.ok(init.headers.Authorization);
   assert.equal(init.body.has("upload_preset"),false);
   return jsonResponse({error:{message:"api_secret mismatch"}},401);
  }
  throw new Error("Unexpected request "+url.href);
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 const response=await worker.fetch(new Request("https://example.test/api/uploads",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"image/png"},
  body:new Uint8Array([1,2,3,4])
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,CLOUDINARY_CLOUD_NAME:"test-cloud",CLOUDINARY_API_KEY:"test-key",CLOUDINARY_API_SECRET:"stale-secret",CLOUDINARY_UPLOAD_PRESET:"test-preset"});
 assert.equal(response.status,502);
 const data=await response.json();
 assert.match(data.error,/CloudinaryのAPI Secret/);
 assert.equal(cloudinaryCalls.length,1);
 assert.equal(cloudinaryCalls[0].init.body.has("upload_preset"),false);
});


test("POST /conversations resolves peer username, checks block state, and stores no profile",async t=>{
 const calls=mockSupabaseProfiles(t);
 const db=new DirectPairFakeD1();
 const socialDb=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/conversations",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({handle:"peer_user",name:"偽の古い表示名"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:db,DB_SOCIAL:socialDb});
 assert.equal(response.status,201);
 const data=await response.json();
 assert.equal(data.name,"正しい相手の名前");
 assert.equal(data.handle,"peer_user");
 const insert=db.calls.find(call=>call.sql.includes("INTO direct_conversations("));
 assert.ok(insert);
 assert.equal(insert.args[2],null);
 assert.equal(insert.args[6],"{}");
 assert.ok(socialDb.reads.some(call=>call.sql.includes("FROM blocks")));
 const peerLookup=calls.find(call=>call.url.searchParams.has("username"));
 assert.ok(peerLookup);
 assert.equal(peerLookup.init.headers.authorization,"Bearer verified-access-token");
});


test("POST /conversations reuses the canonical direct conversation pair",async t=>{
 mockSupabaseProfiles(t);
 const db=new FakeD1({firstValue:(sql,args)=>{
  if(sql.includes("SELECT conversation_id FROM direct_conversation_pairs"))return{conversation_id:"existing-conversation"};
  if(sql.includes("SELECT id FROM direct_conversations WHERE id=?"))return{id:"existing-conversation"};
  return null;
 }});
 const response=await worker.fetch(new Request("https://example.test/api/conversations",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({handle:"peer_user"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:db,DB_SOCIAL:new FakeD1()});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.id,"existing-conversation");
 assert.equal(data.existing,true);
 assert.equal(data.name,"正しい相手の名前");
 assert.equal(db.calls.some(call=>call.sql.includes("INTO direct_conversations(")),false);
});

test("concurrent POST /conversations requests reuse one unique direct conversation pair",async t=>{
 mockSupabaseProfiles(t);
 const dmDb=new DirectPairFakeD1(),socialDb=new FakeD1();
 const request=()=>worker.fetch(new Request("https://example.test/api/conversations",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({handle:"peer_user"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_SOCIAL:socialDb});
 const responses=await Promise.all([request(),request()]);
 const payloads=await Promise.all(responses.map(response=>response.json()));
 assert.equal(new Set(payloads.map(item=>item.id)).size,1);
 assert.equal(dmDb.pairs.size,1);
 assert.equal(dmDb.conversations.size,1);
 assert.deepEqual(responses.map(response=>response.status).sort(),[200,201]);
});

test("PUT and DELETE /users/:id/block create and remove only the current user's block",async t=>{
 mockSupabaseProfiles(t);
 const socialDb=new FakeD1();
 const blocked=await worker.fetch(new Request("https://example.test/api/users/"+PEER_ID+"/block",{
  method:"PUT",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb});
 assert.equal(blocked.status,200);
 assert.deepEqual(await blocked.json(),{ok:true,blocked:true});
 assert.ok(socialDb.calls.some(call=>call.sql.includes("INSERT INTO blocks")&&call.args[0]===USER_ID&&call.args[1]===PEER_ID));
 const unblocked=await worker.fetch(new Request("https://example.test/api/users/"+PEER_ID+"/block",{
  method:"DELETE",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb});
 assert.equal(unblocked.status,200);
 assert.deepEqual(await unblocked.json(),{ok:true,blocked:false,updated:0});
 assert.ok(socialDb.calls.some(call=>call.sql.includes("DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?")&&call.args[0]===USER_ID&&call.args[1]===PEER_ID));
});

test("a blocked relationship prevents direct conversation creation",async t=>{
 mockSupabaseProfiles(t);
 const dmDb=new FakeD1(),socialDb=new FakeD1({firstValue:sql=>sql.includes("FROM blocks")?{blocked:1}:null});
 const response=await worker.fetch(new Request("https://example.test/api/conversations",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({handle:"peer_user"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,403);
 assert.equal(dmDb.calls.some(call=>call.sql.includes("INTO direct_conversation_pairs")),false);
 assert.equal(dmDb.calls.some(call=>call.sql.includes("INTO direct_conversations(")),false);
});

test("a blocked relationship prevents sending or replaying direct messages",async t=>{
 mockSupabaseProfiles(t);
 const dmDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT 1 FROM direct_participants")?{allowed:1}:null,
  allRows:sql=>sql.includes("SELECT user_id FROM direct_participants")?[{user_id:PEER_ID}]:[]
 });
 const socialDb=new FakeD1({firstValue:sql=>sql.includes("FROM blocks")?{blocked:1}:null});
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/messages",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"ブロック中は送れない"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,403);
 assert.equal(dmDb.calls.some(call=>call.sql.includes("INSERT INTO direct_messages(")),false);
 assert.equal(socialDb.calls.some(call=>call.sql.includes("INSERT INTO notifications")),false);
});

test("PATCH /conversations/:id/messages allows only the original DM sender",async t=>{
 mockSupabase(t);
 const dmDb=new FakeD1({firstValue:sql=>sql.includes("SELECT sender_id FROM direct_messages")?{sender_id:USER_ID}:null});
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/messages/message-1",{
  method:"PATCH",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"編集後の本文"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb});
 assert.equal(response.status,200);
 assert.equal((await response.json()).ok,true);
 assert.ok(dmDb.calls.some(call=>call.sql.includes("UPDATE direct_messages SET body=?,edited_at=?")));
 assert.ok(dmDb.calls.some(call=>call.sql.includes("INTO kuro_chat_message_changes")&&call.args[4]==="edit"));
});

test("PATCH /conversations/:id/messages rejects edits by another DM participant",async t=>{
 mockSupabase(t);
 const dmDb=new FakeD1({firstValue:sql=>sql.includes("SELECT sender_id FROM direct_messages")?{sender_id:PEER_ID}:null});
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/messages/message-1",{
  method:"PATCH",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"他人の本文を書き換える"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb});
 assert.equal(response.status,403);
 assert.equal(dmDb.calls.some(call=>call.sql.includes("UPDATE direct_messages SET body=?")),false);
});

test("DELETE /conversations/:id/messages allows only the original DM sender",async t=>{
 mockSupabase(t);
 const dmDb=new FakeD1({firstValue:sql=>sql.includes("SELECT sender_id,media_json FROM direct_messages")?{sender_id:USER_ID}:null});
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/messages/message-1",{
  method:"DELETE",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb});
 assert.equal(response.status,200);
 assert.equal((await response.json()).ok,true);
 assert.ok(dmDb.calls.some(call=>call.sql.includes("UPDATE direct_messages SET deleted_at=?")));
 assert.ok(dmDb.calls.some(call=>call.sql.includes("INTO kuro_chat_message_changes")&&call.args[4]==="delete"));
});

test("DELETE /conversations/:id/messages rejects deletion by another DM participant",async t=>{
 mockSupabase(t);
 const dmDb=new FakeD1({firstValue:sql=>sql.includes("SELECT sender_id,media_json FROM direct_messages")?{sender_id:PEER_ID}:null});
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/messages/message-1",{
  method:"DELETE",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb});
 assert.equal(response.status,403);
 assert.equal(dmDb.calls.some(call=>call.sql.includes("UPDATE direct_messages SET deleted_at=?")),false);
});

test("PUT /conversations/:id/messages/:messageId/reactions adds a direct message reaction idempotently",async t=>{
 mockSupabase(t);
 const dmDb=new FakeD1({
  firstValue:sql=>{
   if(sql.includes("SELECT sender_id FROM direct_messages"))return{sender_id:USER_ID};
   if(sql.includes("SELECT 1 FROM direct_participants"))return{allowed:1};
   return null;
  },
  allRows:sql=>sql.includes("SELECT user_id,reaction FROM direct_reactions")?[{user_id:USER_ID,reaction:"🔥"}]:[]
 });
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/messages/message-1/reactions",{
  method:"PUT",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({emoji:"🔥",active:true})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.active,true);
 assert.deepEqual(data.reactions,{"🔥":[USER_ID]});
 assert.ok(dmDb.calls.some(call=>call.sql.includes("INSERT INTO direct_reactions")&&call.sql.includes("ON CONFLICT(message_id,user_id,reaction) DO NOTHING")));
 assert.ok(dmDb.calls.some(call=>call.sql.includes("INTO kuro_chat_message_changes")&&call.args[4]==="reaction"));
});

test("realtime DM, group, and community messages include sender names and avatar URLs",()=>{
 const source=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
 assert.match(source,/function realtimeSenderFields\(user\)/);
 assert.match(source,/senderAvatar:user\.avatar\|\|""/);
 assert.match(source,/senderName:user\.name\|\|"ユーザー"/);
 assert.equal((source.match(/\.\.\.realtimeSenderFields\(u\)/g)||[]).length,7);
 assert.match(source,/media,ts,\.\.\.realtimeSenderFields\(u\),replyTo:b\.replyTo/);
 assert.match(source,/media,ts,\.\.\.realtimeSenderFields\(u\),replyTo:replyInfo/);
 assert.match(source,/text:"【投票】"\+question,ts,\.\.\.realtimeSenderFields\(u\)/);
 assert.match(source,/text:"【イベント】"\+title,ts,\.\.\.realtimeSenderFields\(u\)/);
});

test("GET /conversations returns the latest direct message preview and unread count",async t=>{
 mockSupabaseProfiles(t);
 let directListSql="";
 const dmDb=new FakeD1({allRows:sql=>{
  if(sql.includes("FROM direct_conversations c")){directListSql=sql;return [{
   id:"conversation-1",updated_at:900,last_message_body:"最新のDM",last_message_media_json:"[]",unread_count:2
  }];}
  if(sql.includes("FROM direct_participants WHERE conversation_id IN"))return [{conversation_id:"conversation-1",user_id:PEER_ID}];
  return [];
 }});
 const response=await worker.fetch(new Request("https://example.test/api/conversations",{headers:{authorization:"Bearer verified-access-token"}}),{
  SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_GROUP:new FakeD1()
 });
 assert.equal(response.status,200);
 const [conversation]=await response.json();
 assert.equal(conversation.id,"conversation-1");
 assert.equal(conversation.last,"最新のDM");
 assert.equal(conversation.unread,2);
 assert.match(directListSql,/last_read_at/);
 assert.doesNotMatch(directListSql,/direct_read_receipts/);
 assert.match(directListSql,/last_message_body/);
});

test("GET /conversations uses a media preview for direct messages without text",async t=>{
 mockSupabaseProfiles(t);
 const dmDb=new FakeD1({allRows:sql=>{
  if(sql.includes("FROM direct_conversations c"))return [{
   id:"conversation-media",updated_at:901,last_message_body:"",
   last_message_media_json:JSON.stringify([{url:"https://cdn.example.test/video.mp4",type:"video",name:"video.mp4"}]),
   unread_count:1
  }];
  if(sql.includes("FROM direct_participants WHERE conversation_id IN"))return [{conversation_id:"conversation-media",user_id:PEER_ID}];
  return [];
 }});
 const response=await worker.fetch(new Request("https://example.test/api/conversations",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_GROUP:new FakeD1()});
 assert.equal(response.status,200);
 const [conversation]=await response.json();
 assert.equal(conversation.last,"動画");
 assert.equal(conversation.unread,1);
});

test("GET /conversations uses a generic count preview for mixed group attachments without text",async t=>{
 mockSupabaseProfiles(t);
 const groupsDb=new FakeD1({allRows:sql=>sql.includes("FROM group_conversations g JOIN group_members m")?[{
  id:"group-media",title:"添付テスト",avatar_url:"",settings_json:"{}",
  last_message_body:"",
  last_message_media_json:JSON.stringify([
   {url:"https://cdn.example.test/audio.mp3",type:"audio",name:"audio.mp3"},
   {url:"https://cdn.example.test/document.pdf",type:"file",name:"document.pdf"}
  ]),
  unread_count:2,muted:0,updated_at:902
 }]:[]});
 const response=await worker.fetch(new Request("https://example.test/api/conversations",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb,DB_DM:new FakeD1()});
 assert.equal(response.status,200);
 const list=await response.json();
 const group=list.find(item=>item.group);
 assert.equal(group.last,"添付ファイル（2件）");
 assert.equal(group.unread,2);
});

test("GET /posts hydrates each author from Supabase instead of D1 payload",async t=>{
 mockSupabaseProfiles(t);
 const post={id:"post-1",author_id:PEER_ID,parent_id:null,body:"投稿内容",media_json:"[]",payload:"{}",created_at:123};
 const postsDb=new FakeD1({
  allRows:sql=>sql.includes("FROM posts WHERE parent_id IS NULL")?[post]:[],
  firstValue:sql=>sql.includes("COUNT(*)")?{n:2}:null
 });
 const response=await worker.fetch(new Request("https://example.test/api/posts",{headers:{authorization:"Bearer verified-access-token"}}),{
  SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:postsDb,DB_LIKES:new FakeD1(),DB_SOCIAL:new FakeD1()
 });
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.items[0].name,"正しい相手の名前");
 assert.equal(data.items[0].handle,"peer_user");
 assert.equal(data.items[0].avatar,"https://example.test/avatar.png");
 assert.equal(data.items[0].bio,"Supabaseから取得した自己紹介");
});

test("GET /posts returns typed video media to the timeline",async t=>{
 mockSupabaseProfiles(t);
 const videoUrl="https://res.cloudinary.com/example/video/upload/v1/posts/feed.mp4";
 const post={id:"video-post-1",author_id:PEER_ID,parent_id:null,body:"動画投稿",media_json:JSON.stringify([{url:videoUrl,type:"video"}]),payload:"{}",created_at:456};
 const postsDb=new FakeD1({
  allRows:sql=>sql.includes("FROM posts WHERE parent_id IS NULL")?[post]:[],
  firstValue:sql=>sql.includes("COUNT(*)")?{n:0}:null
 });
 const response=await worker.fetch(new Request("https://example.test/api/posts",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:postsDb,DB_LIKES:new FakeD1(),DB_SOCIAL:new FakeD1()});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.items[0].img,videoUrl);
 assert.deepEqual(data.items[0].media,[{url:videoUrl,type:"video"}]);
});

test("GET /posts/:id returns typed media for post detail",async t=>{
 mockSupabaseProfiles(t);
 const videoUrl="https://res.cloudinary.com/example/video/upload/v1/posts/detail.mp4";
 const post={id:"video-post-detail",author_id:PEER_ID,parent_id:null,body:"動画詳細",media_json:JSON.stringify([{url:videoUrl,type:"video"}]),payload:"{}",created_at:789};
 const postsDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT * FROM posts WHERE id=?")?post:sql.includes("COUNT(*)")?{n:0}:null,
  allRows:()=>[]
 });
 const response=await worker.fetch(new Request("https://example.test/api/posts/video-post-detail",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:postsDb,DB_COMMENTS:new FakeD1()});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.deepEqual(data.post.media,[{url:videoUrl,type:"video"}]);
 assert.equal(data.post.img,videoUrl);
});


test("GET /users marks followed users using the Supabase follows table",async t=>{
 const supabaseCalls=mockSupabaseProfiles(t);
 const socialDb=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/users",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.some(user=>user.id===PEER_ID&&user.isFollowing===true),true);
 assert.ok(supabaseCalls.some(call=>call.url.pathname==="/rest/v1/follows"&&call.url.searchParams.get("select")==="following_id"));
 assert.equal(socialDb.calls.some(call=>call.sql.includes("FROM follows")),false);
});
test("GET /users/:handle counts only top-level posts from the posts database",async t=>{
 mockSupabaseProfiles(t);
 const socialQueries=[];
 const socialDb=new FakeD1({
  firstValue:sql=>{socialQueries.push(sql);return sql.includes("COUNT(*)")?{followers:4,following:5}:null;}
 });
 let postCountSql="",postCountArgs=[];
 const postsDb=new FakeD1({
  firstValue:(sql,args)=>{
   if(sql.includes("COUNT(*)")&&sql.includes("FROM posts")){postCountSql=sql;postCountArgs=args;return{posts:3};}
   return null;
  }
 });
 const response=await worker.fetch(new Request("https://example.test/api/users/peer_user",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb,DB_POSTS:postsDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.posts,3);
 assert.equal(data.followers,4);
 assert.equal(data.following,5);
 assert.match(postCountSql,/parent_id IS NULL/);
 assert.deepEqual(postCountArgs,[PEER_ID]);
 assert.equal(socialQueries.some(sql=>sql.includes("FROM posts")),false);
});

test("GET /conversations/:id/messages uses current Supabase profile, not stale message payload",async t=>{
 mockSupabaseProfiles(t);
 const message={id:"message-1",sender_id:PEER_ID,body:"DMの本文",media_json:"[]",created_at:456,edited_at:500,read_at:789,payload:JSON.stringify({name:"古いD1表示名",handle:"stale_handle",replyTo:{id:"reply-1"}}),reply_to:null};
 let messageSql="";
 const dmDb=new FakeD1({
  allRows:sql=>{if(sql.includes("FROM direct_messages m")){messageSql=sql;return [message];}return [];},
  firstValue:sql=>sql.includes("FROM direct_participants")?{allowed:1}:null
 });
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/messages",{headers:{authorization:"Bearer verified-access-token"}}),{
  SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb
 });
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.items[0].name,"正しい相手の名前");
 assert.equal(data.items[0].handle,"peer_user");
 assert.equal(data.items[0].avatar,"https://example.test/avatar.png");
 assert.equal(data.items[0].bio,"Supabaseから取得した自己紹介");
 assert.equal(data.items[0].replyTo.id,"reply-1");
 assert.equal(data.items[0].edited,true);
 assert.equal(data.items[0].readAt,789);
 assert.match(messageSql,/direct_read_receipts/);
});

test("GET /conversations/:id/messages retries transient Supabase profile reads without changing the response",async t=>{
 const originalFetch=globalThis.fetch;
 let profileAttempts=0;
 const profileStatuses=[];
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  if(url.pathname==="/auth/v1/user")return jsonResponse(authUser);
  if(url.pathname==="/rest/v1/profiles"){
   profileAttempts++;
   const response=profileAttempts===1
    ?jsonResponse({message:"temporary upstream failure"},503)
    :jsonResponse([peerProfile]);
   profileStatuses.push(response.status);
   return response;
  }
  if(url.pathname==="/rest/v1/follows")return jsonResponse([]);
  throw new Error("Unexpected mocked request: "+url.pathname);
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 const message={id:"message-retry-1",sender_id:PEER_ID,body:"一時失敗後のDM",media_json:"[]",created_at:456,edited_at:null,read_at:null,payload:"{}",reply_to:null};
 const dmDb=new FakeD1({
  allRows:sql=>sql.includes("FROM direct_messages m")?[message]:[],
  firstValue:sql=>sql.includes("FROM direct_participants")?{allowed:1}:null
 });
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/messages",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.items[0].name,"正しい相手の名前");
 assert.ok(profileAttempts>=2,"profile lookups should complete after retry");
 assert.deepEqual(profileStatuses.slice(0,2),[503,200],"the transient 503 must be followed by a successful retry");
});

test("GET /conversations/:id/messages supports after cursors for incremental sync",async t=>{
 mockSupabaseProfiles(t);
 let messageSql="";
 const dmDb=new FakeD1({
  allRows:sql=>{
   if(sql.includes("FROM direct_messages m")){
    messageSql=sql;
    return [
     {id:"message-2",sender_id:PEER_ID,body:"新着2",media_json:"[]",created_at:457,payload:"{}",reply_to:null,edited_at:null,read_at:null},
     {id:"message-3",sender_id:PEER_ID,body:"新着3",media_json:"[]",created_at:458,payload:"{}",reply_to:null,edited_at:null,read_at:null}
    ];
   }
   return [];
  },
  firstValue:sql=>sql.includes("FROM direct_participants")?{allowed:1}:null
 });
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/messages?after=456&afterId=message-1&limit=1",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.items.length,1);
 assert.equal(data.items[0].id,"message-2");
 assert.deepEqual(data.next,{after:457,afterId:"message-2"});
 assert.match(messageSql,/m\.created_at>\? OR \(m\.created_at=\? AND m\.id>\?\)/);
 assert.match(messageSql,/ORDER BY m\.created_at ASC,m\.id ASC/);
});

test("GET /communities/:id/channels batches membership, settings, and unread counts into one SQL query",async t=>{
 mockSupabaseProfiles(t);
 const channelRows=Array.from({length:20},(_,index)=>({
  is_member:1,id:"channel-"+index,name:"チャンネル"+index,topic:"topic "+index,
  unread:index===0?5:index,last_read_at:1000+index,muted:index%3===0?1:0
 }));
 let capturedQuery=null;
 const communityDb=new FakeD1({allRows:(sql,args)=>{capturedQuery={sql,args};return channelRows}});
 const queryLog=[],prepare=communityDb.prepare.bind(communityDb);
 communityDb.prepare=sql=>{queryLog.push(sql);return prepare(sql)};
 const response=await worker.fetch(new Request("https://example.test/api/communities/community-1/channels",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.length,20);
 assert.deepEqual(data[0],{id:"channel-0",name:"チャンネル0",topic:"topic 0",unread:5,lastReadAt:1000,muted:true});
 assert.deepEqual(data[1],{id:"channel-1",name:"チャンネル1",topic:"topic 1",unread:1,lastReadAt:1001,muted:false});
 assert.equal(queryLog.length,1,"channel count must not increase SQL query count");
 assert.match(capturedQuery.sql,/WITH scoped_channels AS/);
 assert.match(capturedQuery.sql,/LEFT JOIN community_channel_settings/);
 assert.match(capturedQuery.sql,/COUNT\(\*\) AS unread/);
 assert.match(capturedQuery.sql,/GROUP BY m\.channel_id/);
 assert.match(capturedQuery.sql,/m\.created_at>COALESCE\(message_setting\.last_read_at,0\)/);
 assert.deepEqual(capturedQuery.args,["community-1",USER_ID,USER_ID,"community-1",USER_ID,USER_ID]);
});

test("GET /communities/:id/channels still checks membership when a community has no channels",async t=>{
 mockSupabaseProfiles(t);
 const communityDb=new FakeD1({allRows:()=>[{is_member:1,id:null,name:null,topic:null,unread:0,last_read_at:0,muted:0}]});
 const response=await worker.fetch(new Request("https://example.test/api/communities/community-empty/channels",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb});
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),[]);
});

test("GET /communities/:id/channels rejects a non-member using the batched membership result",async t=>{
 mockSupabaseProfiles(t);
 const communityDb=new FakeD1({allRows:()=>[{is_member:0,id:"channel-1",name:"秘密",topic:"",unread:0,last_read_at:0,muted:0}]});
 const response=await worker.fetch(new Request("https://example.test/api/communities/community-1/channels",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb});
 assert.equal(response.status,403);
});

test("GET /channels/:id/messages supports after cursors for incremental sync",async t=>{
 mockSupabaseProfiles(t);
 let messageSql="";
 const communityDb=new FakeD1({
  firstValue:sql=>sql.includes("FROM community_channels cc")?{community_id:"community-1",permissions_json:"{}",member_user_id:USER_ID}:null,
  allRows:sql=>{
   if(sql.includes("FROM community_messages m")){
    messageSql=sql;
    return [
     {id:"community-message-2",channel_id:"channel-1",author_id:PEER_ID,body:"新着2",media_json:"[]",payload:"{}",created_at:457,edited_at:null},
     {id:"community-message-3",channel_id:"channel-1",author_id:PEER_ID,body:"新着3",media_json:"[]",payload:"{}",created_at:458,edited_at:null}
    ];
   }
   return [];
  }
 });
 const response=await worker.fetch(new Request("https://example.test/api/channels/channel-1/messages?after=456&afterId=community-message-1&limit=1",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,DB_LIKES:new FakeD1()});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.items.length,1);
 assert.equal(data.items[0].id,"community-message-2");
 assert.deepEqual(data.next,{after:457,afterId:"community-message-2"});
 assert.match(messageSql,/m\.created_at>\? OR \(m\.created_at=\? AND m\.id>\?\)/);
 assert.match(messageSql,/ORDER BY m\.created_at ASC,m\.id ASC/);
});


test("GET /channels/:id/messages returns a before cursor on the initial page",async t=>{
 mockSupabaseProfiles(t);
 let messageQuery=null;
 const communityDb=new FakeD1({
  firstValue:sql=>sql.includes("FROM community_channels cc")?{community_id:"community-1",permissions_json:"{}",member_user_id:USER_ID}:null,
  allRows:(sql,args)=>{
   if(sql.includes("FROM community_messages m")){
    messageQuery={sql,args};
    return [
     {id:"message-3",channel_id:"channel-1",author_id:PEER_ID,body:"新しい3",media_json:"[]",payload:"{}",created_at:300},
     {id:"message-2",channel_id:"channel-1",author_id:PEER_ID,body:"新しい2",media_json:"[]",payload:"{}",created_at:200},
     {id:"message-1",channel_id:"channel-1",author_id:PEER_ID,body:"古い1",media_json:"[]",payload:"{}",created_at:100}
    ];
   }
   if(sql.includes("SELECT user_id FROM community_members WHERE community_id=?"))return[{user_id:USER_ID},{user_id:PEER_ID}];
   return [];
  }
 });
 const response=await worker.fetch(new Request("https://example.test/api/channels/channel-1/messages?limit=2",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,DB_LIKES:new FakeD1()});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.deepEqual(data.items.map(item=>item.id),["message-2","message-3"]);
 assert.deepEqual(data.next,{before:200,beforeId:"message-2"});
 assert.match(messageQuery.sql,/ORDER BY m\.created_at DESC,m\.id DESC/);
 assert.equal(messageQuery.args.at(-1),3);
});

test("GET /channels/:id/messages batches poll and event metadata queries for the page",async t=>{
 mockSupabaseProfiles(t);
 const messages=[
  {id:"message-3",channel_id:"channel-1",author_id:PEER_ID,body:"3",media_json:"[]",payload:JSON.stringify({pollId:"poll-1",eventId:"event-1"}),created_at:300},
  {id:"message-2",channel_id:"channel-1",author_id:PEER_ID,body:"2",media_json:"[]",payload:JSON.stringify({pollId:"poll-2",eventId:"event-2"}),created_at:200},
  {id:"message-1",channel_id:"channel-1",author_id:PEER_ID,body:"1",media_json:"[]",payload:JSON.stringify({pollId:"poll-1",eventId:"event-1"}),created_at:100}
 ];
 const polls=[
  {id:"poll-1",channel_id:"channel-1",question:"質問1",options_json:'["はい","いいえ"]',allow_multiple:0,ends_at:null},
  {id:"poll-2",channel_id:"channel-1",question:"質問2",options_json:'["A","B"]',allow_multiple:1,ends_at:999}
 ];
 const events=[
  {id:"event-1",channel_id:"channel-1",title:"イベント1",description:"説明1",location:"東京",starts_at:1000,ends_at:2000},
  {id:"event-2",channel_id:"channel-1",title:"イベント2",description:"説明2",location:"大阪",starts_at:3000,ends_at:4000}
 ];
 const queryLog=[];
 const communityDb=new FakeD1({
  firstValue:sql=>sql.includes("FROM community_channels cc")
   ?{community_id:"community-1",permissions_json:"{}",member_user_id:USER_ID}
   :null,
  allRows:(sql,args)=>{
   if(sql.includes("FROM community_messages m"))return messages;
   if(sql.includes("SELECT user_id FROM community_members WHERE community_id=?"))return[{user_id:USER_ID},{user_id:PEER_ID}];
   if(sql.includes("FROM community_message_reads"))return[];
   if(sql.includes("FROM community_polls WHERE channel_id=?"))return polls;
   if(sql.includes("FROM community_events WHERE channel_id=?"))return events;
   if(sql.includes("FROM community_poll_votes"))return[
    {poll_id:"poll-1",option_index:0,count:3,mine:1},
    {poll_id:"poll-1",option_index:1,count:2,mine:0},
    {poll_id:"poll-2",option_index:0,count:4,mine:0},
    {poll_id:"poll-2",option_index:1,count:1,mine:1}
   ];
   if(sql.includes("FROM community_event_rsvps"))return[
    {event_id:"event-1",status:"going",count:2,mine:1},
    {event_id:"event-1",status:"interested",count:3,mine:0},
    {event_id:"event-2",status:"declined",count:1,mine:1}
   ];
   return[];
  }
 });
 const prepare=communityDb.prepare.bind(communityDb);
 communityDb.prepare=sql=>{queryLog.push(sql);return prepare(sql)};
 const response=await worker.fetch(new Request("https://example.test/api/channels/channel-1/messages?limit=10",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,DB_LIKES:new FakeD1()});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.items.length,3);
 const byId=new Map(data.items.map(item=>[item.id,item]));
 assert.deepEqual(byId.get("message-1").poll.counts,{"0":3,"1":2});
 assert.deepEqual(byId.get("message-1").poll.userVotes,[0]);
 assert.equal(byId.get("message-1").poll.total,5);
 assert.deepEqual(byId.get("message-2").poll.counts,{"0":4,"1":1});
 assert.deepEqual(byId.get("message-2").poll.userVotes,[1]);
 assert.deepEqual(byId.get("message-1").event.counts,{going:2,interested:3});
 assert.equal(byId.get("message-1").event.myStatus,"going");
 assert.deepEqual(byId.get("message-2").event.counts,{declined:1});
 assert.equal(byId.get("message-2").event.myStatus,"declined");
 assert.equal(queryLog.filter(sql=>sql.includes("FROM community_polls WHERE channel_id=?")).length,1);
 assert.equal(queryLog.filter(sql=>sql.includes("FROM community_events WHERE channel_id=?")).length,1);
 assert.equal(queryLog.filter(sql=>sql.includes("FROM community_poll_votes")).length,1);
 assert.equal(queryLog.filter(sql=>sql.includes("FROM community_event_rsvps")).length,1);
 const pollQuery=queryLog.find(sql=>sql.includes("FROM community_polls WHERE channel_id=?"));
 const eventQuery=queryLog.find(sql=>sql.includes("FROM community_events WHERE channel_id=?"));
 assert.match(pollQuery,/id IN \(\?,\?\)/);
 assert.match(eventQuery,/id IN \(\?,\?\)/);
});
 
test("GET /communities/:id/members rejects users who are not members",async t=>{
 mockSupabaseProfiles(t);
 let membersQueryRan=false;
 const communityDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT 1 AS ok FROM community_members")?null:null,
  allRows:sql=>{if(sql.includes("SELECT m.user_id,m.role_id AS role_id"))membersQueryRan=true;return[]}
 });
 const response=await worker.fetch(new Request("https://example.test/api/communities/community-1/members",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb});
 assert.equal(response.status,403);
 assert.equal(membersQueryRan,false);
});

test("an account without super-admin registration is blocked from unjoined community data",async t=>{
 const originalFetch=globalThis.fetch;
 const adminProfile={...profileRow,username:"ryooooooooyaaaaaaaa",display_name:"以前のスーパー管理者"};
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  if(url.pathname==="/auth/v1/user")return jsonResponse(authUser);
  if(url.pathname==="/rest/v1/profiles"){
   const filter=url.searchParams.get("id")||"";
   if(filter.includes(USER_ID))return jsonResponse([adminProfile]);
   return jsonResponse([]);
  }
  if(url.pathname==="/rest/v1/follows")return jsonResponse([]);
  throw new Error("Unexpected mocked request: "+url.pathname);
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 const communityDb=new FakeD1();
 const membersResponse=await worker.fetch(new Request("https://example.test/api/communities/community-1/members",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb});
 assert.equal(membersResponse.status,403);

 const readResponse=await worker.fetch(new Request("https://example.test/api/channels/channel-1/messages?limit=20",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,DB_LIKES:new FakeD1()});
 assert.equal(readResponse.status,403);

 const sendResponse=await worker.fetch(new Request("https://example.test/api/channels/channel-1/messages",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"登録解除後の確認投稿"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,DB_SOCIAL:new FakeD1()});
 assert.equal(sendResponse.status,403);
 assert.equal(communityDb.calls.some(call=>call.sql.includes("INSERT INTO community_messages")),false);
});

test("POST /conversations/group saves group avatar and records creation/join events",async t=>{
 const calls=mockSupabaseProfiles(t);
 const groupsDb=new FakeD1();
 const avatarUrl="https://example.test/group-avatar.png";
 const response=await worker.fetch(new Request("https://example.test/api/conversations/group",{
  method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({handles:["peer_user"],name:"テストグループ",avatarUrl})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,201);
 const data=await response.json();
 assert.deepEqual(data.participants,[USER_ID,PEER_ID]);
 assert.equal(data.avatar,avatarUrl);
 const groupInsert=groupsDb.calls.find(call=>call.sql.includes("INSERT INTO group_conversations"));
 assert.equal(groupInsert.args[3],avatarUrl);
 const memberInserts=groupsDb.calls.filter(call=>call.sql.includes("INTO group_members"));
 assert.equal(memberInserts.length,2);
 assert.ok(memberInserts.every(call=>call.args[2]==="member"));
 const events=groupsDb.calls.filter(call=>call.sql.includes("INSERT INTO group_messages"));
 assert.equal(events.length,2);
 assert.deepEqual(events.map(call=>JSON.parse(call.args[6]).systemEvent.type),["group_created","member_joined"]);
 const usernameLookup=calls.find(call=>call.url.searchParams.has("username"));
 assert.ok(usernameLookup);
 assert.equal(usernameLookup.init.headers.authorization,"Bearer verified-access-token");
});

test("PATCH /groups/:id lets any active member rename a group and change its avatar",async t=>{
 mockSupabaseProfiles(t);
 const groupsDb=new FakeD1({firstValue:sql=>sql.includes("SELECT 1 FROM group_members")?{ok:1}:sql.includes("SELECT title,avatar_url,settings_json FROM group_conversations")?{title:"元のグループ",avatar_url:"",settings_json:"{}"}:null});
 const avatarUrl="https://example.test/new-group.png";
 const response=await worker.fetch(new Request("https://example.test/api/groups/group-1",{
  method:"PATCH",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({name:"メンバーが変更したグループ",avatarUrl})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.avatar,avatarUrl);
 assert.ok(groupsDb.calls.some(call=>call.sql.includes("UPDATE group_conversations SET title=?")&&call.args[0]==="メンバーが変更したグループ"&&call.args[1]===avatarUrl));
 const events=groupsDb.calls.filter(call=>call.sql.includes("INSERT INTO group_messages"));
 assert.deepEqual(events.map(call=>JSON.parse(call.args[6]).systemEvent.type),["group_renamed","group_avatar_changed"]);
});

test("PATCH /groups/:id still rejects users who are not active group members",async t=>{
 mockSupabaseProfiles(t);
 const groupsDb=new FakeD1({firstValue:()=>null});
 const response=await worker.fetch(new Request("https://example.test/api/groups/group-1",{
  method:"PATCH",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({name:"参加していないユーザー"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,403);
 assert.equal(groupsDb.calls.some(call=>call.sql.includes("UPDATE group_conversations SET title=?")),false);
});


test("POST /groups/:id/members lets any active member add a user and records the join event",async t=>{
 const calls=mockSupabaseProfiles(t);
 const groupsDb=new FakeD1({
  firstValue:(sql,args)=>sql.includes("SELECT 1 FROM group_members")&&String(args[1])===USER_ID?{ok:1}:null
 });
 const response=await worker.fetch(new Request("https://example.test/api/groups/group-1/members",{
  method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({handles:["peer_user"]})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,201);
 const data=await response.json();
 assert.deepEqual(data.added,[PEER_ID]);
 assert.ok(groupsDb.calls.some(call=>call.sql.includes("INSERT INTO group_members")&&call.args[1]===PEER_ID));
 const event=groupsDb.calls.find(call=>call.sql.includes("INSERT INTO group_messages"));
 assert.ok(event);
 const systemEvent=JSON.parse(event.args[6]).systemEvent;
 assert.equal(systemEvent.type,"member_added");
 assert.equal(systemEvent.actorId,USER_ID);
 assert.equal(systemEvent.actorName,"テストユーザー");
 assert.equal(systemEvent.targetId,PEER_ID);
 assert.equal(systemEvent.targetName,"正しい相手の名前");
 assert.equal(event.args[2],USER_ID);
 assert.equal(event.args[3],"テストユーザーさんが正しい相手の名前さんをグループに追加しました");
 assert.ok(calls.some(call=>call.url.searchParams.has("username")));
});

test("POST /groups/:id/members rejects callers who are not active group members",async t=>{
 mockSupabaseProfiles(t);
 const groupsDb=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/groups/group-1/members",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({handles:["peer_user"]})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,403);
 assert.equal(groupsDb.calls.some(call=>call.sql.includes("INSERT INTO group_members")),false);
});

test("DELETE /groups/:id/members/:userId lets any member remove another member without owner transfer",async t=>{
 mockSupabaseProfiles(t);
 const groupsDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT 1 FROM group_members")?{ok:1}:null,
  allRows:[{user_id:USER_ID}]
 });
 const response=await worker.fetch(new Request("https://example.test/api/groups/group-1/members/"+PEER_ID,{
  method:"DELETE",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,200);
 assert.ok(groupsDb.calls.some(call=>call.sql.includes("UPDATE group_members SET left_at=?")&&call.args[2]===PEER_ID));
 const event=groupsDb.calls.find(call=>call.sql.includes("INSERT INTO group_messages"));
 assert.ok(event);
 assert.equal(JSON.parse(event.args[6]).systemEvent.type,"member_removed");
 assert.equal(groupsDb.calls.some(call=>call.sql.includes("SET role='owner'")||call.sql.includes("SET created_by=?")),false);
});

test("DELETE /groups/:id records a member-left system event without owner transfer",async t=>{
 mockSupabaseProfiles(t);
 const groupsDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT 1 FROM group_members")?{ok:1}:null,
  allRows:[{user_id:PEER_ID}]
 });
 const response=await worker.fetch(new Request("https://example.test/api/groups/group-1",{
  method:"DELETE",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,200);
 assert.ok(groupsDb.calls.some(call=>call.sql.includes("UPDATE group_members SET left_at=?")&&call.args[2]===USER_ID));
 const event=groupsDb.calls.find(call=>call.sql.includes("INSERT INTO group_messages"));
 assert.ok(event);
 assert.equal(JSON.parse(event.args[6]).systemEvent.type,"member_left");
 assert.match(event.args[3],/さんがグループから退出しました$/);
 assert.equal(groupsDb.calls.some(call=>call.sql.includes("SET role='owner'")||call.sql.includes("SET created_by=?")),false);
});

test("PATCH /groups/:id/settings persists group mute preference for the current member",async t=>{
 mockSupabaseProfiles(t);
 const groupsDb=new FakeD1({firstValue:sql=>sql.includes("SELECT 1 FROM group_members")?{ok:1}:null});
 const response=await worker.fetch(new Request("https://example.test/api/groups/group-1/settings",{
  method:"PATCH",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({muted:true})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,200);
 assert.ok(groupsDb.calls.some(call=>call.sql.includes("INSERT INTO group_member_settings")&&call.args[2]===1));
});

test("POST /groups/:id/invites returns 503 without all databases instead of saving an undeliverable invite",async t=>{
 mockSupabaseProfiles(t);
 const groupsDb=new FakeD1({
  firstValue:(sql,args)=>sql.includes("SELECT 1 FROM group_members")&&String(args[1])===USER_ID?{ok:1}:null
 });
 const response=await worker.fetch(new Request("https://example.test/api/groups/group-1/invites",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({handles:["peer_user"]})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,503);
 assert.equal(groupsDb.calls.some(call=>call.sql.includes("INSERT INTO group_invites")),false);
});

test("POST /groups/:id/invites stores a DM invitation card and notifies the invitee without adding them",async t=>{
 mockSupabaseProfiles(t);
 const avatarUrl="https://example.test/group.png";
 let inviteInsertSeen=false,insertedInviteId="";
 const groupsDb=new FakeD1({
  firstValue:(sql,args)=>{
   if(sql.includes("SELECT 1 FROM group_members"))return String(args[1])===USER_ID?{ok:1}:null;
   if(sql.includes("SELECT title,avatar_url FROM group_conversations"))return {title:"招待テスト",avatar_url:avatarUrl};
   if(sql.includes("INSERT INTO group_invites")){inviteInsertSeen=true;insertedInviteId=String(args[0]);return {id:insertedInviteId};}
   return null;
  },
  allRows:sql=>sql.includes("SELECT user_id FROM group_members")?[{user_id:USER_ID}]:[]
 });
 const dmDb=new FakeD1({
  firstValue:sql=>sql.includes("JOIN direct_participants peer")?null:null
 });
 const socialDb=new FakeD1({
  firstValue:sql=>null
 });
 const response=await worker.fetch(new Request("https://example.test/api/groups/group-1/invites",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({handles:["peer_user"],message:"一緒に参加しませんか？"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb,DB_DM:dmDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,201);
 const data=await response.json();
 assert.deepEqual(data.invited,[PEER_ID]);
 assert.deepEqual(data.alreadyMember,[]);
 assert.deepEqual(data.alreadyInvited,[]);
 assert.deepEqual(data.notFollowing,[]);
 assert.equal(groupsDb.calls.some(call=>call.sql.includes("INSERT INTO group_members")&&call.args[1]===PEER_ID),false);
 assert.equal(inviteInsertSeen,true);
 assert.equal(dmDb.calls.filter(call=>call.sql.includes("INSERT INTO direct_messages")).length,1);
 const dmInsert=dmDb.calls.find(call=>call.sql.includes("INSERT INTO direct_messages"));
 const payload=JSON.parse(dmInsert.args[6]);
 assert.equal(payload.groupInvite.id,insertedInviteId);
 assert.equal(payload.groupInvite.groupId,"group-1");
 assert.equal(payload.groupInvite.groupName,"招待テスト");
 assert.equal(payload.groupInvite.groupAvatar,avatarUrl);
 assert.equal(payload.groupInvite.inviterId,USER_ID);
 assert.equal(payload.groupInvite.inviterName,"テストユーザー");
 assert.equal(payload.groupInvite.message,"一緒に参加しませんか？");
 assert.equal(payload.groupInvite.status,"pending");
 assert.equal(dmInsert.args[3],"一緒に参加しませんか？");
 assert.ok(dmDb.calls.some(call=>call.sql.includes("UPDATE direct_conversations SET updated_at=?")));
 assert.ok(groupsDb.calls.some(call=>call.sql.includes("UPDATE group_invites SET conversation_id=?,message_id=?")));
 assert.equal(socialDb.calls.some(call=>call.sql.includes("FROM follows")),false);
 assert.ok(socialDb.calls.some(call=>call.sql.includes("INSERT INTO notifications")&&call.args[1]===PEER_ID));
});

test("POST /groups/:id/invites repairs an orphan pending invite instead of treating it as delivered",async t=>{
 mockSupabaseProfiles(t);
 const pendingInvite={id:"orphan-invite-1",created_at:123,conversation_id:null,message_id:null};
 const groupsDb=new FakeD1({
  firstValue:(sql,args)=>{
   if(sql.includes("SELECT 1 FROM group_members"))return String(args[1])===USER_ID?{ok:1}:null;
   if(sql.includes("SELECT id,created_at,conversation_id,message_id FROM group_invites"))return pendingInvite;
   if(sql.includes("SELECT title,avatar_url FROM group_conversations"))return {title:"再送テスト",avatar_url:""};
   return null;
  }
 });
 const dmDb=new FakeD1({
  firstValue:sql=>sql.includes("JOIN direct_participants peer")?null:null
 });
 const socialDb=new FakeD1({firstValue:sql=>sql.includes("FROM follows")?{ok:1}:null});
 const response=await worker.fetch(new Request("https://example.test/api/groups/group-1/invites",{
  method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({handles:["peer_user"],message:"再送する招待メッセージ"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb,DB_DM:dmDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,201);
 const data=await response.json();
 assert.deepEqual(data.invited,[PEER_ID]);
 assert.deepEqual(data.alreadyInvited,[]);
 assert.equal(groupsDb.calls.some(call=>call.sql.includes("INSERT INTO group_invites")),false);
 assert.equal(dmDb.calls.filter(call=>call.sql.includes("INSERT INTO direct_messages")).length,1);
 assert.ok(dmDb.calls.some(call=>call.sql.includes("INTO direct_conversations(")));
 assert.ok(dmDb.calls.some(call=>call.sql.includes("INSERT OR IGNORE INTO direct_participants")));
 assert.ok(groupsDb.calls.some(call=>call.sql.includes("UPDATE group_invites SET conversation_id=?,message_id=?")));
});
 
test("POST /group-invites/:id accepts invite and records the join event",async t=>{
 mockSupabaseProfiles(t);
 const groupsDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT id,group_id,status FROM group_invites")?{id:"invite-1",group_id:"group-1",status:"pending"}:null,
  allRows:sql=>sql.includes("SELECT user_id FROM group_members")?[{user_id:PEER_ID}]:[]
 });
 const response=await worker.fetch(new Request("https://example.test/api/group-invites/invite-1",{
  method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({action:"accept"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,200);
 assert.equal((await response.json()).accepted,true);
 assert.ok(groupsDb.calls.some(call=>call.sql.includes("INSERT INTO group_members")&&call.args[1]===USER_ID));
 assert.ok(groupsDb.calls.some(call=>call.sql.includes("UPDATE group_invites SET status=?")&&call.args[0]==="accepted"));
 const event=groupsDb.calls.find(call=>call.sql.includes("INSERT INTO group_messages"));
 const systemEvent=JSON.parse(event.args[6]).systemEvent;
 assert.equal(systemEvent.type,"member_joined");
 assert.equal(systemEvent.actorId,USER_ID);
 assert.equal(systemEvent.actorName,"テストユーザー");
 assert.equal(systemEvent.targetId,USER_ID);
 assert.equal(systemEvent.targetName,"テストユーザー");
 assert.equal(event.args[2],USER_ID);
});

test("POST /groups/:id/pins pins only a message belonging to the active group",async t=>{
 mockSupabaseProfiles(t);
 const groupsDb=new FakeD1({
  firstValue:sql=>{
   if(sql.includes("SELECT 1 FROM group_members"))return {ok:1};
   if(sql.includes("SELECT id FROM group_messages"))return {id:"message-1"};
   return null;
  },
  allRows:sql=>sql.includes("SELECT user_id FROM group_members")?[{user_id:USER_ID}]:[]
 });
 const response=await worker.fetch(new Request("https://example.test/api/groups/group-1/pins",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({messageId:"message-1"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,200);
 assert.ok(groupsDb.calls.some(call=>call.sql.includes("INSERT INTO group_pins")&&call.args[1]==="message-1"));
});

test("GET /groups/:id/search requires group membership and searches server history",async t=>{
 mockSupabaseProfiles(t);
 const groupsDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT 1 FROM group_members")?{ok:1}:null,
  allRows:sql=>sql.includes("FROM group_messages m")?[{id:"message-1",sender_id:PEER_ID,body:"検索対象",media_json:"[]",payload:"{}",created_at:123,edited_at:null,read_at:null,pinned:0}]:[]
 });
 const response=await worker.fetch(new Request("https://example.test/api/groups/group-1/search?q="+encodeURIComponent("検索対象"),{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.items[0].text,"検索対象");
 assert.equal(data.items[0].uid,PEER_ID);
});

test("GET /conversations excludes system events from group unread counts",async t=>{
 mockSupabaseProfiles(t);
 const groupsDb=new FakeD1({
  allRows:sql=>sql.includes("FROM group_conversations g JOIN group_members m")?[{
   id:"group-1",title:"グループ",avatar_url:"https://example.test/group.png",settings_json:'{"description":"説明"}',
   last_message_body:"新着メッセージ",last_message_media_json:"[]",unread_count:3,muted:1,updated_at:456
  }]:[]
 });
 const response=await worker.fetch(new Request("https://example.test/api/conversations",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb,DB_DM:new FakeD1()});
 assert.equal(response.status,200);
 const list=await response.json(),group=list.find(item=>item.group);
 assert.equal(group.last,"新着メッセージ");
 assert.equal(group.unread,3);
 assert.equal(group.muted,true);
 assert.equal(group.description,"説明");
 const workerSource=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
 assert.match(workerSource,/json_extract\(gm\.payload,'\$\.systemEvent'\) IS NULL/);
});

test("POST /conversations/:id/messages stores typed media attachments for group chats",async t=>{
 mockSupabaseProfiles(t);
 const dmDb=new FakeD1();
 const groupDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT 1 FROM group_members")?{ok:1}:null,
  allRows:sql=>sql.includes("SELECT user_id FROM group_members")?[]:[]
 });
 const response=await worker.fetch(new Request("https://example.test/api/conversations/group-1/messages",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"添付テスト",media:[
   {url:"https://cdn.example.test/video.mp4",type:"video",name:"video.mp4",mime:"video/mp4"},
   {url:"https://cdn.example.test/audio.mp3",type:"audio",name:"audio.mp3",mime:"audio/mpeg"},
   {url:"https://cdn.example.test/document.pdf",type:"file",name:"document.pdf",mime:"application/pdf"}
  ]})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_GROUP:groupDb});
 assert.equal(response.status,201);
 const insert=groupDb.calls.find(call=>call.sql.includes("INSERT INTO group_messages"));
 assert.ok(insert);
 const media=JSON.parse(insert.args[4]);
 assert.deepEqual(media.map(item=>item.type),["video","audio","file"]);
 assert.equal((await response.json()).media.length,3);
});

test("GET /conversations/:id/messages returns typed media attachments",async t=>{
 mockSupabaseProfiles(t);
 const groupDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT 1 FROM group_members")?{ok:1}:null,
  allRows:sql=>{
   if(sql.includes("FROM group_messages m"))return [{
    id:"message-media-1",group_id:"group-1",sender_id:PEER_ID,body:"添付",media_json:JSON.stringify([{url:"https://cdn.example.test/video.mp4",type:"video",name:"video.mp4"}]),payload:"{}",created_at:123,edited_at:null,read_at:null,pinned:0
   }];
   return [];
  }
 });
 const response=await worker.fetch(new Request("https://example.test/api/conversations/group-1/messages",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:new FakeD1(),DB_GROUP:groupDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.items[0].media[0].type,"video");
 assert.equal(data.items[0].img,"https://cdn.example.test/video.mp4");
});


test("GET /conversations/:id/messages returns group read counts without reader profiles",async t=>{
 mockSupabaseProfiles(t);
 const groupDb=new FakeD1({
  firstValue:sql=>{
   if(sql.includes("SELECT 1 FROM group_members"))return {ok:1};
   if(sql.includes("SELECT COUNT(*) AS count FROM group_members"))return {count:2};
   return null;
  },
  allRows:sql=>{
   if(sql.includes("FROM group_messages m"))return [{
    id:"message-read-1",group_id:"group-1",sender_id:USER_ID,body:"既読確認",media_json:"[]",payload:"{}",created_at:123,edited_at:null,read_at:123,pinned:0
   }];
   if(sql.includes("SELECT rr.message_id,COUNT(*) AS count FROM group_read_receipts"))return [{message_id:"message-read-1",count:1}];
   return [];
  }
 });
 const response=await worker.fetch(new Request("https://example.test/api/conversations/group-1/messages",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:new FakeD1(),DB_GROUP:groupDb});
 assert.equal(response.status,200);
 const item=(await response.json()).items[0];
 assert.equal(item.readCount,1);
 assert.equal(item.readTotal,1);
 assert.deepEqual(item.readBy,[]);
});

test("GET /conversations/:id/messages/:messageId/readers loads names only when the sender opens the list",async t=>{
 mockSupabaseProfiles(t);
 const groupDb=new FakeD1({
  firstValue:sql=>{
   if(sql.includes("SELECT 1 FROM group_members"))return {ok:1};
   if(sql.includes("SELECT id,sender_id FROM group_messages"))return {id:"message-read-1",sender_id:USER_ID};
   return null;
  },
  allRows:sql=>sql.includes("SELECT rr.user_id,rr.read_at FROM group_read_receipts")?
   [{user_id:PEER_ID,read_at:123}]:[]
 });
 const response=await worker.fetch(new Request("https://example.test/api/conversations/group-1/messages/message-read-1/readers",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:new FakeD1(),DB_GROUP:groupDb});
 assert.equal(response.status,200);
 const readers=(await response.json()).items;
 assert.equal(readers.length,1);
 assert.equal(readers[0].id,PEER_ID);
 assert.ok(readers[0].name);
});

test("GET /channels/:id/messages/:messageId/readers loads community reader profiles on demand",async t=>{
 mockSupabaseProfiles(t);
 const communityDb=new FakeD1({
  firstValue:sql=>{
   if(sql.includes("SELECT community_id FROM community_channels"))return {community_id:"community-1"};
   if(sql.includes("SELECT 1 FROM community_members"))return {ok:1};
   if(sql.includes("SELECT id,author_id FROM community_messages"))return {id:"community-message-1",author_id:USER_ID};
   return null;
  },
  allRows:sql=>sql.includes("SELECT r.user_id,r.read_at FROM community_message_reads")?
   [{user_id:PEER_ID,read_at:456}]:[]
 });
 const response=await worker.fetch(new Request("https://example.test/api/channels/channel-1/messages/community-message-1/readers",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb});
 assert.equal(response.status,200);
 const readers=(await response.json()).items;
 assert.equal(readers.length,1);
 assert.equal(readers[0].id,PEER_ID);
 assert.ok(readers[0].name);
});

function makeAuthGateEnv(extra={}){
 const hubs=new Map();
 const REALTIME={
  idFromName:name=>String(name),
  get:id=>{
   const key=String(id);
   if(!hubs.has(key)){
    const values=new Map();
    const storage={
     async get(name){return values.get(name)},
     async put(name,value){values.set(name,value)},
     async delete(name){return values.delete(name)},
     async list(options={}){return new Map([...values.entries()].filter(([name])=>name.startsWith(options.prefix||"")) )},
     async transaction(callback){return callback(this)}
    };
    hubs.set(key,new RealtimeHub({storage},extra));
   }
   return {fetch:(input,init={})=>hubs.get(key).fetch(input instanceof Request?input:new Request(input,init))};
  }
 };
 return {ALLOWED_ORIGIN:"https://kurosns.cc.cd",REALTIME,...extra};
}

test("POST /auth-gate issues a one-time proof before Supabase authentication and binds it to the client IP",async()=>{
 const env=makeAuthGateEnv();
 const response=await worker.fetch(new Request("https://example.test/api/auth-gate",{
  method:"POST",
  headers:{origin:env.ALLOWED_ORIGIN,"content-type":"application/json","CF-Connecting-IP":"203.0.113.10"},
  body:JSON.stringify({operation:"issue",authAction:"login",identity:"test_user"})
 }),env);
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.success,true);
 assert.match(data.token,/^[a-f0-9]{64}$/);
 assert.ok(data.expiresAt>Date.now());
});

test("POST /auth-gate consumes a proof once and rejects replay or mismatched identity",async()=>{
 const env=makeAuthGateEnv();
 const issue=await worker.fetch(new Request("https://example.test/api/auth-gate",{
  method:"POST",headers:{origin:env.ALLOWED_ORIGIN,"content-type":"application/json","CF-Connecting-IP":"203.0.113.11"},
  body:JSON.stringify({operation:"issue",authAction:"login",identity:"test_user"})
 }),env);
 const {token}=await issue.json();
 const makeConsume=identity=>new Request("https://example.test/api/auth-gate",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({operation:"consume",authAction:"login",identity,token})
 });
 const mismatch=await worker.fetch(makeConsume("other_user"),env);
 assert.equal(mismatch.status,403);
 const consumed=await worker.fetch(makeConsume("test_user"),env);
 assert.equal(consumed.status,200);
 assert.equal((await consumed.json()).success,true);
 const replay=await worker.fetch(makeConsume("test_user"),env);
 assert.equal(replay.status,403);
});

test("POST /auth-gate rate-limits each client IP independently",async()=>{
 const env=makeAuthGateEnv();
 const issue=ip=>worker.fetch(new Request("https://example.test/api/auth-gate",{
  method:"POST",headers:{origin:env.ALLOWED_ORIGIN,"content-type":"application/json","CF-Connecting-IP":ip},
  body:JSON.stringify({operation:"issue",authAction:"login",identity:"test_user"})
 }),env);
 for(let i=0;i<8;i++)assert.equal((await issue("203.0.113.12")).status,200);
 assert.equal((await issue("203.0.113.12")).status,429);
 assert.equal((await issue("203.0.113.13")).status,200);
});

test("POST /auth-gate temporarily raises the per-IP limit and restores the default after expiry",async()=>{
 const activeEnv=makeAuthGateEnv({
  AUTH_GATE_TEMPORARY_ATTEMPT_LIMIT:"20",
  AUTH_GATE_TEMPORARY_LIMIT_UNTIL:"2099-01-01T00:00:00.000Z"
 });
 const issue=(env,ip)=>worker.fetch(new Request("https://example.test/api/auth-gate",{
  method:"POST",headers:{origin:env.ALLOWED_ORIGIN,"content-type":"application/json","CF-Connecting-IP":ip},
  body:JSON.stringify({operation:"issue",authAction:"login",identity:"test_user"})
 }),env);
 for(let i=0;i<20;i++)assert.equal((await issue(activeEnv,"203.0.113.20")).status,200);
 assert.equal((await issue(activeEnv,"203.0.113.20")).status,429);

 const expiredEnv=makeAuthGateEnv({
  AUTH_GATE_TEMPORARY_ATTEMPT_LIMIT:"20",
  AUTH_GATE_TEMPORARY_LIMIT_UNTIL:"2000-01-01T00:00:00.000Z"
 });
 for(let i=0;i<8;i++)assert.equal((await issue(expiredEnv,"203.0.113.21")).status,200);
 assert.equal((await issue(expiredEnv,"203.0.113.21")).status,429);
});


test("POST /auth-gate accepts the production KURO SNS domain",async()=>{
 const env=makeAuthGateEnv();
 const response=await worker.fetch(new Request("https://example.test/api/auth-gate",{
  method:"POST",headers:{origin:"https://kurosns.cc.cd","content-type":"application/json","CF-Connecting-IP":"203.0.113.17"},
  body:JSON.stringify({operation:"issue",authAction:"login",identity:"test_user"})
 }),env);
 assert.equal(response.status,200);
});

test("POST /auth-gate rejects origins outside the configured KURO SNS page",async()=>{
 const env=makeAuthGateEnv();
 const response=await worker.fetch(new Request("https://example.test/api/auth-gate",{
  method:"POST",headers:{origin:"https://attacker.example","content-type":"application/json","CF-Connecting-IP":"203.0.113.15"},
  body:JSON.stringify({operation:"issue",authAction:"login",identity:"test_user"})
 }),env);
 assert.equal(response.status,403);
});

test("KURO ID gate proof can be consumed using the Supabase-side normalized identity",async()=>{
 const env=makeAuthGateEnv(),kuroId="KURO-0123456789ABCDEF";
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("kuro-auth-kuro-id:"+kuroId));
 const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
 const gateIdentity="kuroid_"+hash.slice(0,16);
 const issue=await worker.fetch(new Request("https://example.test/api/auth-gate",{
  method:"POST",headers:{origin:env.ALLOWED_ORIGIN,"content-type":"application/json","CF-Connecting-IP":"203.0.113.16"},
  body:JSON.stringify({operation:"issue",authAction:"login",identity:kuroId})
 }),env);
 const {token}=await issue.json();
 const consume=await worker.fetch(new Request("https://example.test/api/auth-gate",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({operation:"consume",authAction:"login",identity:gateIdentity,token})
 }),env);
 assert.equal(consume.status,200);
});

test("KURO SNS login uses the production authentication gate and uses Supabase username-auth for email, username and KURO ID",()=>{
 const html=readFrontendSource("./kuro-sns.html");
 const authFunction=fs.readFileSync(new URL("./supabase/functions/username-auth/index.ts",import.meta.url),"utf8");
 assert.ok(html.includes("API_BASE+'/auth-gate'"));
 assert.ok(html.includes("clientApp:'kuro-sns'"));
 assert.ok(html.includes("SUPABASE_PROXY_BASE+'/functions/v1/username-auth'"));
 assert.equal(html.includes("API_BASE+'/login'"),false);
 assert.ok(authFunction.includes("KURO_ID_PATTERN"));
 assert.ok(authFunction.includes('eq("kuro_id"'));
 assert.ok(authFunction.includes("createKuroIdGateIdentity"));
 assert.ok(authFunction.includes(String.raw`const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;`));
 assert.ok(authFunction.includes("clientApp === \"kuro-sns\""));
 assert.ok(authFunction.includes("https://kuro2.cc.cd/api/auth-gate"));
 assert.equal(authFunction.includes("api.kurosns.cc.cd/api/auth-gate"),false);
 assert.ok(authFunction.includes("https://kurosns.cc.cd"));
});

test("POST /auth-gate accepts ordinary email addresses and rejects malformed ones",async()=>{
 const env=makeAuthGateEnv();
 const issue=identity=>worker.fetch(new Request("https://example.test/api/auth-gate",{
  method:"POST",headers:{origin:env.ALLOWED_ORIGIN,"content-type":"application/json","CF-Connecting-IP":"203.0.113.14"},
  body:JSON.stringify({operation:"issue",authAction:"login",identity})
 }),env);
 assert.equal((await issue("person@example.com")).status,200);
 assert.equal((await issue("person@@example.com")).status,400);
});

test("user realtime WebSocket route accepts the authenticated Supabase user room",async t=>{
 mockSupabase(t);
 let forwarded=null;
 const realtime={
  idFromName:name=>name,
  get:name=>({fetch:async request=>{forwarded={name,request};return new Response("forwarded",{status:200});}})
 };
 const response=await worker.fetch(new Request("https://example.test/api/realtime/user:"+USER_ID,{
  headers:{authorization:"Bearer verified-access-token",upgrade:"websocket"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,REALTIME:realtime});
 assert.equal(response.status,200);
 assert.equal(forwarded.name,"user:"+USER_ID);
 assert.equal(new URL(forwarded.request.url).pathname,"/ws");
 assert.equal(new URL(forwarded.request.url).searchParams.get("userId"),USER_ID);
});

test("RealtimeHub uses the supported WebSocket.accept options signature",()=>{
 const source=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
 // Cloudflare WebSocket.accept accepts an optional options object, not a subprotocol string.
 assert.match(source,/server\.accept\(\);/);
 assert.doesNotMatch(source,/server\.accept\(\s*["'][^"']+["']\s*\)/);
});

test("KURO SNS login uses the Supabase username-auth function, not the nonexistent Worker /login route",()=>{
 const html=readFrontendSource("./kuro-sns.html");
 const authFunction=fs.readFileSync(new URL("./supabase/functions/username-auth/index.ts",import.meta.url),"utf8");
 assert.ok(html.includes("API_BASE+'/auth-gate'"));
 assert.ok(html.includes("SUPABASE_PROXY_BASE+'/functions/v1/username-auth'"));
 assert.equal(html.includes("API_BASE+'/login'"),false);
 assert.ok(authFunction.includes("KURO_ID_PATTERN"));
 assert.ok(authFunction.includes('eq("kuro_id"'));
 assert.ok(authFunction.includes("createKuroIdGateIdentity"));
 assert.ok(authFunction.includes(String.raw`const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;`));
 assert.ok(authFunction.includes("https://kurosns.cc.cd"));
});

test("Supabase Auth requests are proxied through the Cloudflare Worker",async t=>{
 const originalFetch=globalThis.fetch;
 let captured=null;
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  captured={url,init};
  return jsonResponse({session:{access_token:"proxy-token"}},200);
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 const response=await worker.fetch(new Request("https://example.test/api/supabase-proxy/auth/v1/signup",{
  method:"POST",headers:{origin:"https://kurosns.cc.cd","content-type":"application/json",apikey:"browser-placeholder",authorization:"Bearer kuro-sns-cloudflare-proxy"},
  body:JSON.stringify({email:"test@example.invalid",password:"test-password"})
 }),{ALLOWED_ORIGIN:"https://kurosns.cc.cd",SUPABASE_URL,SUPABASE_ANON_KEY});
 assert.equal(response.status,200);
 assert.equal(captured.url.origin,SUPABASE_URL);
 assert.equal(captured.url.pathname,"/auth/v1/signup");
 assert.equal(captured.init.headers.get("apikey"),SUPABASE_ANON_KEY);
 assert.equal(captured.init.headers.get("authorization"),null);
 assert.equal(captured.init.headers.get("origin"),"https://kurosns.cc.cd");
 assert.deepEqual(await response.json(),{session:{access_token:"proxy-token"}});
});

test("Supabase proxy rejects unapproved paths",async()=>{
 const response=await worker.fetch(new Request("https://example.test/api/supabase-proxy/rest/v1/users",{headers:{origin:"https://kurosns.cc.cd"}}),{ALLOWED_ORIGIN:"https://kurosns.cc.cd",SUPABASE_URL,SUPABASE_ANON_KEY});
 assert.equal(response.status,404);
});

test("Supabase proxy allows only the profile external-account tables and required CRUD methods",async t=>{
 const originalFetch=globalThis.fetch,calls=[];
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  calls.push({url,method:init.method||"GET",headers:new Headers(init.headers||{})});
  return jsonResponse([],200);
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 const requests=[
  ["GET","/rest/v1/account_external_accounts?select=id&limit=30"],
  ["POST","/rest/v1/account_external_accounts"],
  ["PATCH","/rest/v1/account_external_accounts?id=eq."+USER_ID],
  ["DELETE","/rest/v1/account_external_accounts?id=eq."+USER_ID],
  ["GET","/rest/v1/account_external_account_verifications?select=account_id"]
 ];
 for(const [method,path] of requests){
  const init={method,headers:{origin:"https://kurosns.cc.cd",authorization:"Bearer external-account-user-token","content-type":"application/json"}};
  if(["POST","PATCH"].includes(method))init.body=JSON.stringify({is_public:true});
  const response=await worker.fetch(new Request("https://example.test/api/supabase-proxy"+path,init),{
   ALLOWED_ORIGIN:"https://kurosns.cc.cd",SUPABASE_URL,SUPABASE_ANON_KEY
  });
  assert.equal(response.status,200,method+" "+path);
 }
 assert.equal(calls.length,requests.length);
 assert.deepEqual(calls.map(call=>call.method),requests.map(([method])=>method));
 assert.ok(calls.every(call=>call.url.origin===SUPABASE_URL));
 assert.equal(calls[0].url.pathname,"/rest/v1/account_external_accounts");
 assert.equal(calls[4].url.pathname,"/rest/v1/account_external_account_verifications");
 assert.equal(calls[0].headers.get("authorization"),"Bearer external-account-user-token");
});

test("Supabase proxy permits the authenticated external-account verification Edge Function",async t=>{
 const originalFetch=globalThis.fetch;let captured=null;
 globalThis.fetch=async(input,init={})=>{
  captured={url:new URL(typeof input==="string"?input:input.url),headers:new Headers(init.headers||{}),method:init.method||"GET"};
  return jsonResponse({ok:true,verifiedAccounts:[]});
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 const response=await worker.fetch(new Request("https://example.test/api/supabase-proxy/functions/v1/external-account-verification",{
  method:"POST",headers:{origin:"https://kurosns.cc.cd",authorization:"Bearer external-account-user-token","content-type":"application/json"},
  body:JSON.stringify({action:"status"})
 }),{ALLOWED_ORIGIN:"https://kurosns.cc.cd",SUPABASE_URL,SUPABASE_ANON_KEY});
 assert.equal(response.status,200);
 assert.equal(captured.url.pathname,"/functions/v1/external-account-verification");
 assert.equal(captured.method,"POST");
 assert.equal(captured.headers.get("authorization"),"Bearer external-account-user-token");
});

test("Supabase proxy forwards generated public avatar paths without requiring an image Origin header",async t=>{
 const originalFetch=globalThis.fetch;let captured=null;
 globalThis.fetch=async(input,init={})=>{
  captured={url:new URL(typeof input==="string"?input:input.url),method:init.method||"GET"};
  return new Response(new Uint8Array([0xff,0xd8,0xff]),{status:200,headers:{"content-type":"image/jpeg","cache-control":"public, max-age=3600"}});
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 const objectPath="/storage/v1/object/public/avatars/"+USER_ID+"/avatar-22222222-2222-4222-8222-222222222222.jpg";
 const response=await worker.fetch(new Request("https://api.kurosns.cc.cd/api/supabase-proxy"+objectPath+"?_kuro_avatar_retry=1"),{
  ALLOWED_ORIGIN:"https://kurosns.cc.cd",SUPABASE_URL,SUPABASE_ANON_KEY
 });
 assert.equal(response.status,200);
 assert.equal(response.headers.get("content-type"),"image/jpeg");
 assert.equal(captured.url.pathname,objectPath);
 assert.equal(captured.url.search,"?_kuro_avatar_retry=1");
});

test("KURO SNS browser config contains only the Cloudflare proxy endpoint",()=>{
 const config=fs.readFileSync(new URL("./kuro-sns-config.js",import.meta.url),"utf8");
 const html=readFrontendSource("./kuro-sns.html");
 assert.ok(config.includes("api.kurosns.cc.cd"));
 assert.equal(config.includes(".supabase.co"),false);
 assert.equal(config.includes("sb_publishable_"),false);
 assert.ok(html.includes("global:{fetch:supabaseProxyFetch}"));
 assert.ok(html.includes("SUPABASE_PROXY_BASE+'/functions/v1/username-auth'"));
});


const OFFICIAL_COMMUNITY_ID="kuro-sns-official-v1";
const OFFICIAL_ADMIN_ID="a6ac3a0a-fe3c-4416-bda3-dc607df3be05";

test("GET /communities bootstraps the official community and idempotently enrolls existing Supabase profiles",async t=>{
 const originalFetch=globalThis.fetch,calls=[];
 const existingProfiles=[profileRow,{id:OFFICIAL_ADMIN_ID,username:"kuro_admin"}];
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  calls.push({url,method:init.method||"GET"});
  if(url.pathname==="/auth/v1/user")return jsonResponse(authUser);
  if(url.pathname==="/rest/v1/profiles"){
   if(url.searchParams.get("username")==="eq.kuro_admin")return jsonResponse([{id:OFFICIAL_ADMIN_ID,username:"kuro_admin"}]);
   if(url.searchParams.get("select")==="id")return jsonResponse(existingProfiles);
   if(url.searchParams.get("id")==="eq."+USER_ID)return jsonResponse([profileRow]);
   return jsonResponse([]);
  }
  throw new Error("Unexpected mocked request: "+url.pathname);
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 const db=new FakeD1({
  allRows:(sql,args)=>sql.includes("FROM communities c JOIN community_members")
   ?[{id:OFFICIAL_COMMUNITY_ID,name:"KURO SNS 公式コミュニティ",description:"公式",invite_code:null,role:"member",member_count:2}]
   :[],
  firstValue:()=>null
 });
 const response=await worker.fetch(new Request("https://example.test/api/communities",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:db});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.items[0].id,OFFICIAL_COMMUNITY_ID);
 assert.equal(data.items[0].official,true);
 assert.equal(data.items[0].role,"member");
 assert.deepEqual(data.available,[]);
 const profileListRequests=calls.filter(call=>call.url.pathname==="/rest/v1/profiles"&&call.url.searchParams.get("select")==="id");
 assert.equal(profileListRequests.length,1);
 const enrollments=db.calls.filter(call=>call.sql.includes("INSERT OR IGNORE INTO community_members"));
 assert.ok(enrollments.some(call=>call.args.includes(USER_ID)));
 assert.ok(enrollments.some(call=>call.args.includes(OFFICIAL_ADMIN_ID)));
 assert.ok(enrollments.every(call=>call.sql.includes("community_opt_outs")));
 assert.ok(db.calls.some(call=>call.sql.includes("INSERT OR REPLACE INTO community_system_state")));
});

test("POST /communities/:officialId/leave records an opt-out and keeps the official community intact",async t=>{
 mockSupabase(t);
 const db=new FakeD1({firstValue:sql=>sql.includes("SELECT r.name AS role FROM community_members")?{role:"member"}:null});
 const response=await worker.fetch(new Request("https://example.test/api/communities/"+OFFICIAL_COMMUNITY_ID+"/leave",{
  method:"POST",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:db});
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{ok:true,left:true});
 const optOut=db.calls.find(call=>call.sql.includes("INSERT OR REPLACE INTO community_opt_outs"));
 const removeMember=db.calls.find(call=>call.sql.includes("DELETE FROM community_members"));
 assert.ok(optOut);
 assert.ok(removeMember);
 assert.ok(optOut.args.includes(OFFICIAL_COMMUNITY_ID));
 assert.ok(removeMember.args.includes(OFFICIAL_COMMUNITY_ID));
 assert.equal(db.calls.some(call=>call.sql.includes("DELETE FROM communities")),false);
});

test("official community cannot be deleted and its administrator cannot be reassigned",async t=>{
 mockSupabase(t);
 const db=new FakeD1({firstValue:()=>({name:"admin"})});
 const deniedDelete=await worker.fetch(new Request("https://example.test/api/communities/"+OFFICIAL_COMMUNITY_ID,{
  method:"DELETE",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:db});
 assert.equal(deniedDelete.status,403);
 const deniedPromotion=await worker.fetch(new Request("https://example.test/api/communities/"+OFFICIAL_COMMUNITY_ID+"/members/"+PEER_ID,{
  method:"PUT",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({role:"admin"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:db});
 assert.equal(deniedPromotion.status,403);
 assert.equal(db.calls.some(call=>call.sql.includes("UPDATE community_members SET role_id")),false);
});


test("GET and PUT /notification-settings read and persist per-user preferences",async t=>{
 mockSupabase(t);
 const db=new FakeD1();
 const get=await worker.fetch(new Request("https://example.test/api/notification-settings",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:db});
 assert.equal(get.status,200);
 const defaults=await get.json();
 assert.equal(defaults.notificationPrefs.follow,true);
 assert.equal(defaults.notificationPrefs.like,true);
 assert.deepEqual(defaults.mutedWords,[]);
 assert.deepEqual(defaults.motionSettings,{allOff:false,transitionsOff:false,hoverOff:false,loadingOff:false,decorationsOff:false,autoplayOff:false});
 assert.equal(defaults.motionSettingsConfigured,false);
 const put=await worker.fetch(new Request("https://example.test/api/notification-settings",{
  method:"PUT",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({notificationPrefs:{like:true,dm:false,unexpected:true},mutedWords:[" Spam ","spam","word".repeat(80)],motionSettings:{allOff:true,transitionsOff:true,decorationsOff:true,autoplayOff:true}})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:db});
 assert.equal(put.status,200);
 const saved=await put.json();
 assert.equal(saved.notificationPrefs.like,true);
 assert.equal(saved.notificationPrefs.dm,false);
 assert.equal(saved.notificationPrefs.follow,true);
 assert.equal(Object.hasOwn(saved.notificationPrefs,"unexpected"),false);
 assert.deepEqual(saved.mutedWords,["spam","word".repeat(25)]);
 assert.equal(saved.motionSettings.allOff,true);
 assert.equal(saved.motionSettings.transitionsOff,true);
 assert.equal(saved.motionSettings.decorationsOff,true);
 assert.equal(saved.motionSettings.autoplayOff,true);
 assert.equal(saved.motionSettingsConfigured,true);
 assert.ok(db.calls.some(call=>call.sql.includes("INSERT INTO notification_preferences")));
});

test("saving notification preferences preserves existing motion preferences",async t=>{
 mockSupabase(t);
 const storedMotion={allOff:true,transitionsOff:true,hoverOff:false,loadingOff:true,decorationsOff:false,autoplayOff:true};
 const db=new FakeD1({firstValue:sql=>sql.includes("SELECT preferences_json")?{preferences_json:JSON.stringify({motionSettings:storedMotion,motionSettingsConfigured:true})}:null});
 const response=await worker.fetch(new Request("https://example.test/api/notification-settings",{
  method:"PUT",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({notificationPrefs:{like:false},mutedWords:["quiet"]})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:db});
 assert.equal(response.status,200);
 const saved=await response.json();
 assert.deepEqual(saved.motionSettings,storedMotion);
 assert.equal(saved.motionSettingsConfigured,true);
 assert.equal(saved.notificationPrefs.like,false);
});

test("notification-only save on a fresh account does not mark default motion settings as configured",async t=>{
 mockSupabase(t);
 const db={
  row:null,
  calls:[],
  prepare(sql){
   const owner=this;
   return{bind(...args){return{
    first:async()=>{owner.calls.push({sql,args,kind:"first"});return owner.row},
    all:async()=>({results:[]}),
    run:async()=>{
     owner.calls.push({sql,args,kind:"run"});
     if(sql.includes("INSERT INTO notification_preferences"))owner.row={preferences_json:String(args[1]),muted_words_json:String(args[2])};
     return{success:true};
    }
   }}}
  }
 };
 const env={SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:db};
 const put=await worker.fetch(new Request("https://example.test/api/notification-settings",{
  method:"PUT",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({notificationPrefs:{like:false},mutedWords:["quiet"]})
 }),env);
 assert.equal(put.status,200);
 const saved=await put.json();
 assert.equal(saved.motionSettingsConfigured,false);
 assert.deepEqual(saved.motionSettings,{allOff:false,transitionsOff:false,hoverOff:false,loadingOff:false,decorationsOff:false,autoplayOff:false});
 const get=await worker.fetch(new Request("https://example.test/api/notification-settings",{
  headers:{authorization:"Bearer verified-access-token"}
 }),env);
 assert.equal(get.status,200);
 const reloaded=await get.json();
 assert.equal(reloaded.motionSettingsConfigured,false);
 assert.deepEqual(reloaded.motionSettings,saved.motionSettings);
 assert.equal(JSON.parse(db.row.preferences_json).motionSettingsConfigured,false);
});

test("liking a post creates one persisted like notification for its author",async t=>{
 mockSupabase(t);
 const postsDb=new FakeD1({firstValue:sql=>sql.includes("SELECT author_id FROM posts")?{author_id:PEER_ID}:null});
 const likesDb=new FakeD1({firstValue:sql=>sql.includes("RETURNING user_id")?{user_id:USER_ID}:null});
 const socialDb=new FakeD1({firstValue:()=>null});
 const request=()=>new Request("https://example.test/api/posts/post-1/like",{
  method:"PUT",headers:{authorization:"Bearer verified-access-token"}
 });
 const env={SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:postsDb,DB_LIKES:likesDb,DB_SOCIAL:socialDb};
 const firstResponse=await worker.fetch(request(),env);
 assert.equal(firstResponse.status,200);
 const notifications=socialDb.calls.filter(call=>call.sql.includes("INSERT INTO notifications"));
 assert.equal(notifications.length,1);
 assert.equal(notifications[0].args[1],PEER_ID);
 assert.equal(notifications[0].args[2],USER_ID);
 assert.equal(notifications[0].args[3],"like");
});

test("inline reply composer preserves typed text when submission fails",()=>{
 const html=readFrontendSource("./kuro-sns.html");
 const composer=html.slice(html.indexOf("function openInlineThread("),html.indexOf("async function loadInlineThread("));
 const submit=composer.slice(composer.indexOf("form.addEventListener('submit'"),composer.indexOf("panel.append(head,list,form)"));
 assert.ok(submit.includes("await API.createPost({text,parent})"));
 assert.ok(submit.includes("catch(error){toast(error.message||'返信を投稿できませんでした')}"));
 assert.ok(submit.indexOf("await API.createPost({text,parent})")<submit.indexOf("input.value=''"));
 assert.ok(submit.includes("finally{send.disabled=!input.value.trim()}"));
});

test("post replies expand inline inside the same post card with compact nested replies",()=>{
 const html=readFrontendSource("./kuro-sns.html");
 assert.ok(html.includes("function openInlineThread(id,article)"));
 assert.match(html,/export async function loadInlineThread\(id,panel,options=\{\}\)/);
 assert.ok(html.includes("async function renderReplyBranches("));
 assert.ok(html.includes("function postEl(p,full)"));
 assert.ok(html.includes("inline-thread"));
 assert.ok(html.includes("inline-thread-composer"));
 assert.ok(html.includes("openInlineThread(p.id,a)"));
 assert.ok(html.includes("await API.createPost({text,parent})"));
 assert.ok(html.includes("article.appendChild(panel)"));
});

test("GET /posts/:id returns replies stored as child posts",async t=>{
 mockSupabaseProfiles(t);
 const parent={id:"post-1",author_id:USER_ID,body:"親投稿",media_json:"[]",created_at:"2026-12-05T10:00:00.000Z"};
 const child={id:"reply-1",parent_id:"post-1",author_id:PEER_ID,body:"返信本文",media_json:"[]",created_at:"2026-12-05T10:01:00.000Z"};
 const postsDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT * FROM posts WHERE id=?")?parent:null,
  allRows:sql=>sql.includes("WHERE parent_id=?")?[child]:[]
 });
 const commentsDb=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/posts/post-1",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:postsDb,DB_COMMENTS:commentsDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.post.id,"post-1");
 assert.equal(data.replies.length,1);
 assert.equal(data.replies[0].id,"reply-1");
 assert.equal(data.replies[0].parent,"post-1");
 assert.equal(data.replies[0].text,"返信本文");
 assert.equal(data.replies[0].handle,"peer_user");
});

test("replying to a post creates a reply notification for its author",async t=>{
 mockSupabase(t);
 const postsDb=new FakeD1({firstValue:sql=>sql.includes("SELECT author_id FROM posts")?{author_id:PEER_ID}:null});
 const commentsDb=new FakeD1();
 const socialDb=new FakeD1({firstValue:()=>null});
 const response=await worker.fetch(new Request("https://example.test/api/posts/post-1/comments",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"返信です"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:postsDb,DB_COMMENTS:commentsDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,201);
 const notification=socialDb.calls.find(call=>call.sql.includes("INSERT INTO notifications"));
 assert.ok(notification);
 assert.equal(notification.args[1],PEER_ID);
 assert.equal(notification.args[3],"reply");
 assert.ok(notification.args[4].includes("投稿に返信"));
});

test("mentioning a user in a new post creates a mention notification",async t=>{
 mockSupabaseProfiles(t);
 const postsDb=new FakeD1();
 const socialDb=new FakeD1({firstValue:()=>null});
 const response=await worker.fetch(new Request("https://example.test/api/posts",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"こんにちは @peer_user"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:postsDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,201);
 const notification=socialDb.calls.find(call=>call.sql.includes("INSERT INTO notifications"));
 assert.ok(notification);
 assert.equal(notification.args[1],PEER_ID);
 assert.equal(notification.args[3],"mention");
});

test("sending a group message creates a DM notification scoped to that group",async t=>{
 mockSupabase(t);
 const dmDb=new FakeD1({firstValue:()=>null});
 const groupDb=new FakeD1({
  firstValue:sql=>sql.includes("FROM group_members")?{allowed:1}:null,
  allRows:sql=>sql.includes("SELECT user_id FROM group_members")?[{user_id:PEER_ID}]:[]
 });
 const socialDb=new FakeD1({firstValue:()=>null});
 const response=await worker.fetch(new Request("https://example.test/api/conversations/group-1/messages",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"グループのメッセージ"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_GROUP:groupDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,201);
 const notification=socialDb.calls.find(call=>call.sql.includes("INSERT INTO notifications"));
 assert.ok(notification);
 assert.equal(notification.args[1],PEER_ID);
 assert.equal(notification.args[3],"dm");
 const payload=JSON.parse(notification.args[5]);
 assert.equal(payload.conversationId,"group-1");
 assert.equal(payload.group,true);
});

test("sending a direct message creates a DM notification for the other participant",async t=>{
 mockSupabase(t);
 const dmDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT 1 FROM direct_participants")?{allowed:1}:null,
  allRows:sql=>sql.includes("SELECT user_id FROM direct_participants")?[{user_id:PEER_ID}]:[]
 });
 const socialDb=new FakeD1({firstValue:()=>null});
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/messages",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"こんにちは"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,201);
 const notification=socialDb.calls.find(call=>call.sql.includes("INSERT INTO notifications"));
 assert.ok(notification);
 assert.equal(notification.args[1],PEER_ID);
 assert.equal(notification.args[3],"dm");
 assert.ok(notification.args[4].includes("メッセージが届きました"));
 const payload=JSON.parse(notification.args[5]);
 assert.equal(payload.conversationId,"conversation-1");
 assert.equal(payload.group,undefined);
});

test("a user cannot mark another user's notification as read",async t=>{
 mockSupabase(t);
 const notificationId="33333333-3333-4333-8333-333333333333";
 const socialDb=new FakeD1({firstValue:()=>null});
 const response=await worker.fetch(new Request("https://example.test/api/notifications/"+notificationId+"/read",{
  method:"POST",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb,KURO_SNS_NOTIFICATION_SECRET:BRIDGE_TEST_SECRET});
 assert.equal(response.status,404);
 assert.equal(socialDb.calls.some(call=>call.sql.includes("UPDATE notifications SET read_at")),false);
});

test("opening a community channel marks all notifications scoped to that channel as read",async t=>{
  mockSupabase(t);
  let update=null;
  const communityDb=new FakeD1({firstValue:sql=>sql.includes("FROM community_channels c JOIN community_members")?{ok:1}:null});
  const socialDb=new FakeD1({allRows:(sql,args)=>{
   if(sql.includes("UPDATE notifications SET read_at")&&sql.includes("$.channelId")){update={sql,args};return[{id:"33333333-3333-4333-8333-333333333333"}]}
   return[];
  }});
  const response=await worker.fetch(new Request("https://example.test/api/channels/channel-1/notifications/read",{
   method:"POST",headers:{authorization:"Bearer verified-access-token"}
  }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,DB_SOCIAL:socialDb});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{ok:true,updated:1});
  assert.ok(update);
  assert.match(update.sql,/user_id=\? AND read_at IS NULL/);
  assert.match(update.sql,/json_extract\(payload,'\$\.channelId'\)=\?/);
  assert.deepEqual(update.args.slice(1),[USER_ID,"channel-1"]);
});

test("a non-member cannot mark community channel notifications as read",async t=>{
  mockSupabase(t);
  const communityDb=new FakeD1();
  const socialDb=new FakeD1();
  const response=await worker.fetch(new Request("https://example.test/api/channels/channel-1/notifications/read",{
   method:"POST",headers:{authorization:"Bearer verified-access-token"}
  }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,DB_SOCIAL:socialDb});
  assert.equal(response.status,403);
  assert.equal(socialDb.calls.some(call=>call.sql.includes("UPDATE notifications SET read_at")),false);
});

test("opening a conversation marks only that conversation's DM notifications as read",async t=>{
 mockSupabase(t);
 const dmDb=new FakeD1({firstValue:sql=>sql.includes("FROM direct_participants")?{allowed:1}:null});
 let update=null;
 const socialDb=new FakeD1({allRows:(sql,args)=>{if(sql.includes("UPDATE notifications SET read_at")){update={sql,args};return[{id:"33333333-3333-4333-8333-333333333333"}]}return[]}});
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/notifications/read",{
  method:"POST",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{ok:true,updated:1});
 assert.ok(update);
 assert.match(update.sql,/user_id=\? AND kind='dm' AND read_at IS NULL/);
 assert.match(update.sql,/json_valid\(payload\)=1 AND json_extract\(payload,'\$\.conversationId'\)=\?/);
 assert.deepEqual(update.args.slice(1),[USER_ID,"conversation-1"]);
 assert.equal(socialDb.calls.some(call=>call.sql.includes("UPDATE notifications SET read_at")&&call.sql.includes("read_at IS NULL")&&!call.sql.includes("kind='dm'")),false);
});

test("a group member can mark only that group's DM notifications as read",async t=>{
 mockSupabase(t);
 const dmDb=new FakeD1({firstValue:()=>null});
 const groupDb=new FakeD1({firstValue:sql=>sql.includes("FROM group_members")?{allowed:1}:null});
 let update=null;
 const socialDb=new FakeD1({allRows:(sql,args)=>{if(sql.includes("UPDATE notifications SET read_at")){update={sql,args};return[{id:"33333333-3333-4333-8333-333333333333"}]}return[]}});
 const response=await worker.fetch(new Request("https://example.test/api/conversations/group-1/notifications/read",{
  method:"POST",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_GROUP:groupDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,200);
 assert.equal((await response.json()).updated,1);
 assert.ok(update);
 assert.match(update.sql,/kind='dm'/);
 assert.match(update.sql,/json_extract\(payload,'\$\.conversationId'\)=\?/);
 assert.deepEqual(update.args.slice(1),[USER_ID,"group-1"]);
});

test("opening a conversation marks only its DM notifications read in SNS D1",async t=>{
 const calls=mockSupabase(t);
 const notificationId="33333333-3333-4333-8333-333333333333";
 const dmDb=new FakeD1({firstValue:sql=>sql.includes("FROM direct_participants")?{allowed:1}:null});
 const socialDb=new FakeD1({allRows:sql=>sql.includes("UPDATE notifications SET read_at")?[{id:notificationId}]:[]});
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/notifications/read",{
  method:"POST",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_GROUP:new FakeD1(),DB_SOCIAL:socialDb});
 assert.equal(response.status,200);
 assert.equal((await response.json()).updated,1);
 assert.equal(calls.some(call=>call.url.hostname==="kurolab.cc.cd"),false);
});

test("only conversation participants can mark conversation DM notifications as read",async t=>{
 mockSupabase(t);
 const dmDb=new FakeD1({firstValue:()=>null});
 const socialDb=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/conversations/not-yours/notifications/read",{
  method:"POST",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_GROUP:new FakeD1(),DB_SOCIAL:socialDb});
 assert.equal(response.status,403);
 assert.equal(socialDb.calls.some(call=>call.sql.includes("UPDATE notifications SET read_at")),false);
});

test("chat auto-read marks only notifications belonging to the active conversation",()=>{
 const html=readFrontendSource("./kuro-sns.html");
 assert.match(html,/async function markChatNotificationsRead\(scope,forceRefresh=false\)/);
 assert.match(html,/notificationBelongsToChat\(item,\{\.\.\.scope,kind,id\}\)/);
 assert.match(html,/API\.markConversationNotificationsRead/);
 assert.match(html,/await markChatNotificationsRead\(\{kind:conv&&conv\.group\?'group':'direct',id:String\(selectedConversationId\)\},!silent\)/);
 assert.match(html,/scheduleChatNotificationAutoRead\(readScope\)/);
});

test("desktop and mobile chat auto-read use server-side conversation and channel scopes",()=>{
 for(const root of ["assets/js","mobile/assets/js"]){
  const feature=fs.readFileSync(new URL("./"+root+"/features/notifications.js",import.meta.url),"utf8");
  const core=fs.readFileSync(new URL("./"+root+"/core.js",import.meta.url),"utf8");
  const start=feature.indexOf("export async function markChatNotificationsRead(");
  const end=feature.indexOf("export function scheduleChatNotificationAutoRead(",start);
  assert.ok(start>=0&&end>start,root+" scoped auto-read function");
  const block=feature.slice(start,end);
  assert.match(block,/API\.markChannelNotificationsRead/);
  assert.match(block,/API\.markConversationNotificationsRead/);
  assert.doesNotMatch(block,/API\.notifsSummary\(|API\.notifs\(/);
  assert.match(core,/markChannelNotificationsRead:id=>R\('POST','\/channels\//);
  assert.match(core,/markConversationNotificationsRead:id=>R\('POST','\/conversations\//);
  assert.match(feature,/apply\(notificationBox&&notificationBox\._items\)/);
  assert.match(feature,/loadNotifs\(\{preserveScroll:true\}\)/);
 }
});

test("desktop and mobile mark-read operations update the raw cached notification rows",()=>{
 for(const root of ["assets/js","mobile/assets/js"]){
  const feature=fs.readFileSync(new URL("./"+root+"/features/notifications.js",import.meta.url),"utf8");
  assert.match(feature,/const readAt=new Date\(\)\.toISOString\(\),readIds=new Set\(groupedIds\)/);
  assert.match(feature,/applyReadState\(notificationBox&&notificationBox\._items\)/);
  assert.match(feature,/loadNotifs\(\{preserveScroll:true\}\)/);
 }
});

test("RealtimeHub response selects the offered KURO SNS WebSocket subprotocol",()=>{
 const source=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
 assert.match(source,/Sec-WebSocket-Protocol[^}]*kuro-sns/);
});


test("following a user creates a follow notification for that user",async t=>{
 mockSupabaseProfiles(t);
 const socialDb=new FakeD1({firstValue:sql=>sql.includes("RETURNING follower_id")?{follower_id:USER_ID}:null});
 const response=await worker.fetch(new Request("https://example.test/api/users/peer_user/follow",{
  method:"PUT",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb});
 assert.equal(response.status,200);
 const notification=socialDb.calls.find(call=>call.sql.includes("INSERT INTO notifications"));
 assert.ok(notification);
 assert.equal(notification.args[1],PEER_ID);
 assert.equal(notification.args[3],"follow");
});

test("community default notification mode sends mentions but suppresses ordinary channel posts",async t=>{
 mockSupabaseProfiles(t);
 const communityDb=new FakeD1({
  firstValue:sql=>sql.includes("FROM community_channels cc")
   ?{community_id:"community-1",permissions_json:'{"sendMessages":true,"attachFiles":true}',channel_name:"雑談",member_user_id:USER_ID}
   :null,
  allRows:sql=>sql.includes("SELECT m.user_id FROM community_members")?[{user_id:PEER_ID}]:[]
 });
 const socialDb=new FakeD1({firstValue:()=>null});
 const response=await worker.fetch(new Request("https://example.test/api/channels/channel-1/messages",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"コミュニティ投稿 @peer_user"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,201);
 const notifications=socialDb.calls.filter(call=>call.sql.includes("INSERT INTO notifications"));
 assert.equal(notifications.length,1);
 assert.ok(notifications.some(call=>call.args[1]===PEER_ID&&call.args[3]==="mention"&&call.args[4].includes("メンション")));
 assert.equal(notifications.some(call=>call.args[1]===PEER_ID&&call.args[3]==="community"),false);
});


test("notification DM action opens the selected conversation instead of only showing the chat list",()=>{
 const html=readFrontendSource("./kuro-sns.html");
 assert.ok(html.includes("async function openNotificationConversation(notification)"));
 assert.ok(html.includes("const target=conversations.find(item=>String(item.id)===String(notification.conversationId))"));
 assert.ok(html.includes("if(target)await selectConv(target)"));
 assert.ok(html.includes("if(item.conversationId){await openNotificationConversation(item);return;}"));
});

const BRIDGE_TEST_SECRET="kuro-sns-test-shared-secret";
async function testHmacHex(secret,value){
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const bytes=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(value)));
 return Array.from(bytes,byte=>byte.toString(16).padStart(2,"0")).join("");
}
async function signedReadSyncRequest(payload,secret=BRIDGE_TEST_SECRET,timestamp=String(Date.now())){
 const raw=JSON.stringify(payload),signature=await testHmacHex(secret,timestamp+"."+raw);
 return new Request("https://api.kurosns.cc.cd/api/notifications/read-sync",{
  method:"POST",headers:{"content-type":"application/json","x-kuro-sns-timestamp":timestamp,"x-kuro-sns-signature":signature},body:raw
 });
}
test("SNS notifications and read receipts no longer depend on KUROLAB",()=>{
 const source=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
 assert.equal(source.includes("https://kurolab.cc.cd"),true,"the existing Kuroadmin origin retains CORS compatibility");
 assert.equal(source.includes("kuro-sns-notifications"),false);
 assert.equal(source.includes("syncKuroLabNotificationReads"),false);
 assert.equal(source.includes("handleKuroLabReadSync"),false);
 assert.ok(source.includes('UPDATE notifications SET read_at'));
 assert.ok(source.includes('source:"kuro-sns-social"'));
});

test("legacy KUROLAB read-sync requests are not accepted as a public API",async()=>{
 const socialDb=new FakeD1();
 const response=await worker.fetch(new Request("https://api.kurosns.cc.cd/api/notifications/read-sync",{
  method:"POST",
  headers:{"content-type":"application/json","x-kuro-sns-timestamp":String(Date.now()),"x-kuro-sns-signature":"0".repeat(64)},
  body:JSON.stringify({action:"read_all",user_id:USER_ID})
 }),{DB_SOCIAL:socialDb});
 assert.equal(response.status,401);
 assert.equal(socialDb.calls.length,0);
});

test("internal push target verification only returns recipients for a message sent by the authenticated conversation member",async t=>{
 mockSupabase(t);
 const conversationId="11111111-1111-4111-8111-111111111112";
 const messageId="11111111-1111-4111-8111-111111111114";
 const dmDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT id,sender_id,body,deleted_at FROM direct_messages")
   ?{id:messageId,sender_id:USER_ID,body:"通知テストメッセージ",deleted_at:null}
   :null,
  allRows:sql=>sql.includes("SELECT user_id FROM direct_participants")
   ?[{user_id:USER_ID},{user_id:PEER_ID}]
   :[]
 });
 const response=await worker.fetch(new Request("https://api.kurosns.cc.cd/api/internal/push-targets",{
  method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({messageId,conversationId,conversationType:"dm"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb});
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.verified,true);
 assert.deepEqual(result.recipientIds,[PEER_ID]);
 assert.equal(result.message,"通知テストメッセージ");
});

test("call push recipients are resolved from SNS D1 call history",async t=>{
 mockSupabase(t);
 const callId="11111111-1111-4111-8111-111111111113";
 const conversationId="11111111-1111-4111-8111-111111111112";
 const dmDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT payload FROM direct_messages")
   ?{payload:JSON.stringify({callHistory:{callId,callerId:USER_ID,status:"ringing"}})}
   :null,
  allRows:sql=>sql.includes("SELECT user_id FROM direct_participants")
   ?[{user_id:USER_ID},{user_id:PEER_ID}]
   :[]
 });
 const response=await worker.fetch(new Request("https://api.kurosns.cc.cd/api/internal/push-targets",{
  method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({callId,conversationId,conversationType:"dm"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb});
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.verified,true);
 assert.deepEqual(result.recipientIds,[PEER_ID]);
 assert.equal(result.callStatus,"ringing");
});

test("call push recipient resolution rejects a user who did not initiate the call",async t=>{
 mockSupabase(t);
 const callId="11111111-1111-4111-8111-111111111113";
 const conversationId="11111111-1111-4111-8111-111111111112";
 const dmDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT payload FROM direct_messages")
   ?{payload:JSON.stringify({callHistory:{callId,callerId:PEER_ID,status:"ringing"}})}
   :null,
  allRows:sql=>sql.includes("SELECT user_id FROM direct_participants")
   ?[{user_id:USER_ID},{user_id:PEER_ID}]
   :[]
 });
 const response=await worker.fetch(new Request("https://api.kurosns.cc.cd/api/internal/push-targets",{
  method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({callId,conversationId,conversationType:"dm"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb});
 assert.equal(response.status,403);
});

test("call clear may resolve recipients for a non-caller conversation participant",async t=>{
 mockSupabase(t);
 const callId="11111111-1111-4111-8111-111111111113";
 const conversationId="11111111-1111-4111-8111-111111111112";
 const dmDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT payload FROM direct_messages")
   ?{payload:JSON.stringify({callHistory:{callId,callerId:PEER_ID,status:"ended"}})}
   :null,
  allRows:sql=>sql.includes("SELECT user_id FROM direct_participants")
   ?[{user_id:USER_ID},{user_id:PEER_ID}]
   :[]
 });
 const response=await worker.fetch(new Request("https://api.kurosns.cc.cd/api/internal/push-targets",{
  method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({callId,conversationId,conversationType:"dm",allowNonCallerClear:true})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb});
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.verified,true);
 assert.deepEqual(result.recipientIds,[PEER_ID]);
});

test("KURO SNS desktop and mobile calls use a standalone Teams-style meeting shell",()=>{
 for(const path of ["./index.html","./mobile/index.html"]){
  const html=fs.readFileSync(new URL(path,import.meta.url),"utf8");
  assert.match(html,/class="kuro-meeting-shell"/,path+" does not use the new meeting shell");
  assert.match(html,/class="kuro-meeting-stage"/,path+" is missing the main meeting stage");
  assert.match(html,/class="kuro-meeting-sidepanel" id="kuroCallParticipants"/,path+" is missing the meeting side panel");
  assert.match(html,/id="kuroCallChatForm"/,path+" is missing the meeting chat composer");
  assert.match(html,/id="kuroCallSettingsPanel"/,path+" is missing meeting settings");
  const loaderPath=path==="./mobile/index.html"?"./mobile/assets/js/kuro-sns-feature-loader.js":"./assets/js/kuro-sns-feature-loader.js";
  const loader=fs.readFileSync(new URL(loaderPath,import.meta.url),"utf8");
  const stylesheetPath=path==="./mobile/index.html"?"./assets/css/kuro-call-meeting.css":"/assets/css/kuro-call-meeting.css";
  assert.ok(loader.includes('"calls": "'+stylesheetPath+'?v=20261224-teamscallui5"'),loaderPath+" must declare the lazy meeting stylesheet");
  assert.ok(loader.includes('if (name === "calls") await loadStyle("calls");'),loaderPath+" must load the meeting stylesheet with the calls feature");
  assert.doesNotMatch(html,/class="kuro-call-panel"/,path+" still contains the legacy call modal panel");
  for(const legacyStyle of ["kuroAgoraCallStyles","kuroCallUiRefresh","kuroCallUiPolish","kuroCallScreenShareStyle","kuroCallTeamsLayout"])assert.doesNotMatch(html,new RegExp('style id="'+legacyStyle+'"'),path+" still contains "+legacyStyle);
 }
 const css=fs.readFileSync(new URL("./assets/css/kuro-call-meeting.css",import.meta.url),"utf8");
 assert.match(css,/\.kuro-meeting-toolbar/);
 assert.match(css,/\.kuro-meeting-sidepanel/);
 assert.match(css,/data-layout="speaker"/);
 assert.doesNotMatch(css,/\.kuro-call-panel\{/);
 for(const path of ["./assets/js/features/calls.js","./mobile/assets/js/features/calls.js"]){
  const calls=fs.readFileSync(new URL(path,import.meta.url),"utf8");
  assert.match(calls,/syncKuroCallMeetingPanels\('none'\)/,path+" does not reset panel state");
  assert.match(calls,/API\.messages\(conversationId,null\)/,path+" does not load conversation messages in meeting chat");
  assert.match(calls,/API\.sendMessage\(conversationId,\{text,clientId\}\)/,path+" does not send meeting chat messages through the conversation API");
  assert.match(calls,/kuroCallParticipantsToggle.*addEventListener/s,path+" does not bind meeting panel controls");
 }
});

test("KURO SNS callers never see or activate incoming answer and reject buttons",()=>{
 for(const path of ["./assets/js/features/calls.js","./mobile/assets/js/features/calls.js"]){
  const source=fs.readFileSync(new URL(path,import.meta.url),"utf8");
  const start=source.indexOf("export function renderKuroCallUi(state){");
  const end=source.indexOf("\n}\n",start)+3;
  const render=source.slice(start,end);
  assert.ok(render.includes("const incoming=state==='incoming'&&kuroCall?.initiator!==true"),path+" does not guard callers from incoming UI");
  assert.ok(render.includes("const viewState=state==='incoming'&&kuroCall?.initiator===true?'outgoing':state"),path+" does not normalize caller state");
  assert.ok(render.includes("incomingPanel.hidden=!incoming;incomingPanel.inert=!incoming"),path+" does not hide and inert answer/reject panel");
  assert.ok(render.includes("if(acceptButton)acceptButton.disabled=true;if(rejectButton)rejectButton.disabled=true"),path+" leaves answer/reject buttons active for caller");
  assert.ok(render.includes("$('#kuroCallControls').hidden=incoming"),path+" hides normal in-call controls incorrectly");
 }
});

test("KURO SNS caller joins media immediately and shares one Agora join task",()=>{
 for(const path of ["./assets/js/features/calls.js","./mobile/assets/js/features/calls.js"]){
  const source=fs.readFileSync(new URL(path,import.meta.url),"utf8");
  const start=source.slice(source.indexOf("export async function startKuroCall("),source.indexOf("export async function answerKuroCall("));
  assert.ok(start.indexOf("const inviteTask=R(")>=0,path+" invite missing");
  assert.ok(start.indexOf("const joinTask=joinKuroAgoraCall(true)")>start.indexOf("const inviteTask=R("),path+" caller does not join during invite delivery");
  assert.ok(start.includes("Promise.allSettled([inviteTask,joinTask])"),path+" setup is not awaited together");
  assert.ok(source.includes("if(kuroAgoraJoinTask)return kuroAgoraJoinTask"),path+" Agora join is not single-flight");
  assert.ok(source.includes("scheduleKuroCallRingTimeout"),path+" call timeout is missing");
 }
});

test("KURO SNS call timeout cannot overwrite an accepted call or be sent by the callee",()=>{
 const source=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
 const persistStart=source.indexOf("async function persistAgoraCallHistory("),routeStart=source.indexOf("async function handleAgoraCallRoute("),routeEnd=source.indexOf("const REPORT_TARGET_TYPES",routeStart);
 const persist=source.slice(persistStart,routeStart),route=source.slice(routeStart,routeEnd);
 assert.ok(persist.includes('signalType==="timeout"&&String(actor.id)===String(history.callerId||"")&&history.status==="ringing"'));
 assert.ok(persist.includes('signalType==="accept"&&String(actor.id)!==String(history.callerId||"")&&history.status==="ringing"'));
 assert.ok(persist.includes("json_extract(payload,'$.callHistory.status')='ringing'"));
 assert.ok(persist.includes('if(signalType==="timeout"||signalType==="accept"){'));
 assert.ok(persist.includes('(signalType==="timeout"&&history.status!=="missed")||(signalType==="accept"&&history.status!=="connected")'));
 assert.ok(route.includes('signalType==="timeout"&&callHistory?.status!=="missed"'));
 assert.ok(route.includes('signalType==="accept"&&callHistory?.status!=="connected"'));
});

test("KURO SNS routes call push through the authenticated Supabase Edge Function",()=>{
  const source=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
  const start=source.indexOf("async function handleAgoraCallRoute(");
  const end=source.indexOf("async function route(",start);
  const callHandler=source.slice(start,end);
  assert.ok(start>=0&&end>start);
  assert.ok(callHandler.includes("pushSendViaSupabase(env,user"));
  assert.ok(callHandler.includes("allowedRecipientIds"));
  assert.ok(source.includes("async function pushSendViaSupabase("));
  assert.ok(source.includes("/functions/v1/send-chat-push"));
});
test("GET /stories returns active story items with Supabase author details and reaction state",async t=>{
 mockSupabaseProfiles(t);
 const ts=Date.now();
 const story={id:"story-1",author_id:PEER_ID,body:"ストーリー本文",media_json:"[]",expires_at:ts+60000,created_at:ts,payload:"{}"};
 const socialDb=new FakeD1({allRows:sql=>sql.includes("FROM stories WHERE created_at")?[story]:[]});
 const likesDb=new FakeD1({allRows:sql=>sql.includes("FROM story_reactions")?[{story_id:"story-1",user_id:USER_ID,reaction:"🔥"}]:[]});
 const response=await worker.fetch(new Request("https://example.test/api/stories",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb,DB_LIKES:likesDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.items.length,1);
 assert.equal(data.items[0].id,"story-1");
 assert.equal(data.items[0].name,"正しい相手の名前");
 assert.equal(data.items[0].handle,"peer_user");
 assert.equal(data.items[0].avatar,"https://example.test/avatar.png");
 assert.equal(data.items[0].text,"ストーリー本文");
 assert.deepEqual(data.items[0].reactions,{"🔥":[USER_ID]});
});

test("PUT /stories/:id/react adds a reaction and creates one notification",async t=>{
 mockSupabaseProfiles(t);
 const socialDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT author_id FROM stories")?{author_id:PEER_ID}:null
 });
 const likesDb=new FakeD1({
  allRows:sql=>sql.includes("SELECT user_id,reaction FROM story_reactions")?[{user_id:USER_ID,reaction:"🔥"}]:[]
 });
 const response=await worker.fetch(new Request("https://example.test/api/stories/story-1/react",{
  method:"PUT",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({emoji:"🔥"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb,DB_LIKES:likesDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.deepEqual(data.reactions,{"🔥":[USER_ID]});
 assert.ok(likesDb.calls.some(call=>call.sql.includes("INSERT INTO story_reactions")));
 const notification=socialDb.calls.find(call=>call.sql.includes("INSERT INTO notifications"));
 assert.ok(notification);
 assert.equal(notification.args[1],PEER_ID);
 assert.equal(notification.args[3],"like");
 assert.equal(JSON.parse(notification.args[5]).storyId,"story-1");
});

test("PUT /stories/:id/react toggles off the current reaction without another notification",async t=>{
 mockSupabaseProfiles(t);
 const socialDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT author_id FROM stories")?{author_id:PEER_ID}:null
 });
 const likesDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT reaction FROM story_reactions")?{reaction:"🔥"}:null,
  allRows:sql=>sql.includes("SELECT user_id,reaction FROM story_reactions")?[]:[]
 });
 const response=await worker.fetch(new Request("https://example.test/api/stories/story-1/react",{
  method:"PUT",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({emoji:"🔥"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb,DB_LIKES:likesDb});
 assert.equal(response.status,200);
 assert.deepEqual((await response.json()).reactions,{});
 assert.ok(likesDb.calls.some(call=>call.sql.includes("DELETE FROM story_reactions")));
 assert.equal(socialDb.calls.some(call=>call.sql.includes("INSERT INTO notifications")),false);
});

test("users cannot react to their own stories or submit unsupported story reactions",async t=>{
 mockSupabaseProfiles(t);
 const ownStoryDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT author_id FROM stories")?{author_id:USER_ID}:null
 });
 const likesDb=new FakeD1();
 const ownResponse=await worker.fetch(new Request("https://example.test/api/stories/story-1/react",{
  method:"PUT",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({emoji:"❤️"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:ownStoryDb,DB_LIKES:likesDb});
 assert.equal(ownResponse.status,403);
 assert.equal(likesDb.calls.length,0);
 const unsupportedResponse=await worker.fetch(new Request("https://example.test/api/stories/story-1/react",{
  method:"PUT",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({emoji:"💣"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:new FakeD1(),DB_LIKES:new FakeD1()});
 assert.equal(unsupportedResponse.status,400);
});

test("story UI accepts the Worker items response and uses remote story reply and reaction APIs",()=>{
 const html=readFrontendSource("./kuro-sns.html");
 const loader=html.slice(html.indexOf("async function loadStories()"),html.indexOf("function latestStoryItem"));
 assert.match(loader,/Array\.isArray\(result\?\.items\)\?result\.items:\[\]/);
 assert.match(loader,/storyList=items\.filter/);
 const reply=html.slice(html.indexOf("async function sendStoryReply()"),html.indexOf("$('#storyreactions').onclick"));
 assert.match(reply,/API\.createConv\(story\.handle\)/);
 assert.match(reply,/API\.sendMessage\(conversation\.id,\{text,storyReply:/);
 assert.match(reply,/toast\('ストーリーに返信しました'\)/);
 const reaction=html.slice(html.indexOf("$('#storyreactions').onclick"),html.indexOf("$('#storyreplysend').onclick"));
 assert.match(reaction,/API\.reactStory\(story\.id,button\.dataset\.emoji\)/);
 assert.doesNotMatch(reaction,/ストーリーリアクションのAPI対応は後の工程で追加/);
});


test("scheduled cleanup deletes expired stories and their D1 reactions",async()=>{
 const socialDb=new FakeD1({
  allRows:sql=>sql.includes("FROM stories WHERE created_at<=?")?[{id:"expired-story-1"}]:[]
 });
 const likesDb=new FakeD1();
 await worker.scheduled({}, {DB_SOCIAL:socialDb,DB_LIKES:likesDb});
 assert.ok(likesDb.calls.some(call=>call.sql.includes("DELETE FROM story_reactions WHERE story_id IN")));
 assert.ok(socialDb.calls.some(call=>call.sql.includes("DELETE FROM stories WHERE id IN")));
 assert.ok(socialDb.calls.some(call=>call.sql.includes("DELETE FROM notifications WHERE created_at<?")));
});



test("scheduled retention cleanup removes old DM, group and community messages with related metadata",async()=>{
 const dmDb=new FakeD1({allRows:sql=>sql.includes("FROM direct_messages m")?[{id:"old-dm"}]:[]});
 const groupDb=new FakeD1({allRows:sql=>sql.includes("FROM group_messages m")?[{id:"old-group"}]:[]});
 const communityDb=new FakeD1({allRows:sql=>sql.includes("FROM community_messages m")?[{id:"old-community"}]:[]});
 const likesDb=new FakeD1();
 await worker.scheduled({},{
  DB_DM:dmDb,DB_GROUP:groupDb,DB_COMMUNITY:communityDb,DB_LIKES:likesDb
 });
 const dmSelection=dmDb.reads.find(call=>call.sql.includes("FROM direct_messages m"));
 const groupSelection=groupDb.reads.find(call=>call.sql.includes("FROM group_messages m"));
 const communitySelection=communityDb.reads.find(call=>call.sql.includes("FROM community_messages m"));
 assert.ok(dmSelection&&!/NOT EXISTS/.test(dmSelection.sql)&&/m.created_at<\?/.test(dmSelection.sql));
 assert.ok(groupSelection&&!/NOT EXISTS/.test(groupSelection.sql)&&/m.created_at<\?/.test(groupSelection.sql));
 assert.ok(communitySelection&&!/NOT EXISTS/.test(communitySelection.sql)&&/m.created_at<\?/.test(communitySelection.sql));
 assert.ok(dmDb.calls.some(call=>call.sql.includes("DELETE FROM direct_read_receipts")));
  assert.ok(dmDb.calls.some(call=>call.sql.includes("DELETE FROM direct_pins")));
 assert.ok(dmDb.calls.some(call=>call.sql.includes("DELETE FROM direct_reactions")));
 assert.ok(groupDb.calls.some(call=>call.sql.includes("DELETE FROM group_read_receipts")));
  assert.ok(groupDb.calls.some(call=>call.sql.includes("DELETE FROM group_pins")));
 assert.ok(groupDb.calls.some(call=>call.sql.includes("DELETE FROM group_reactions")));
 assert.ok(communityDb.calls.some(call=>call.sql.includes("DELETE FROM community_message_reads")));
  assert.ok(communityDb.calls.some(call=>call.sql.includes("DELETE FROM community_pins")));
 assert.ok(likesDb.calls.some(call=>call.sql.includes("DELETE FROM community_message_reactions")));
 assert.ok(dmDb.calls.some(call=>call.sql.includes("DELETE FROM direct_messages")));
 assert.ok(groupDb.calls.some(call=>call.sql.includes("DELETE FROM group_messages")));
 assert.ok(communityDb.calls.some(call=>call.sql.includes("DELETE FROM community_messages")));
});

test("scheduled post retention removes old threads and their related records",async()=>{
 const postsDb=new FakeD1({allRows:sql=>{
  if(sql.includes("SELECT id FROM posts WHERE parent_id IS NULL"))return[{id:"old-post"}];
  if(sql.includes("WITH RECURSIVE post_tree"))return[{id:"old-post",depth:0},{id:"old-reply",depth:1}];
  return[];
 }});
 const commentsDb=new FakeD1({allRows:sql=>sql.includes("FROM comments WHERE post_id")?[{id:"old-comment",created_at:0}]:[]});
 const likesDb=new FakeD1();
 const socialDb=new FakeD1({allRows:sql=>sql.includes("SELECT id FROM polls")?[{id:"old-poll"}]:[]});
 await worker.scheduled({},{
  DB_POSTS:postsDb,DB_COMMENTS:commentsDb,DB_LIKES:likesDb,DB_SOCIAL:socialDb
 });
 assert.ok(postsDb.calls.some(call=>call.sql.includes("DELETE FROM post_edits")));
 assert.ok(postsDb.calls.some(call=>call.sql.includes("DELETE FROM post_reposts")));
 assert.ok(commentsDb.calls.some(call=>call.sql.includes("DELETE FROM comment_edits")));
 assert.ok(commentsDb.calls.some(call=>call.sql.includes("DELETE FROM comments")));
 assert.ok(likesDb.calls.some(call=>call.sql.includes("DELETE FROM post_reactions")));
 assert.ok(likesDb.calls.some(call=>call.sql.includes("DELETE FROM comment_reactions")));
 assert.ok(socialDb.calls.some(call=>call.sql.includes("DELETE FROM poll_votes")));
 assert.ok(socialDb.calls.some(call=>call.sql.includes("DELETE FROM polls")));
 const postDeletes=postsDb.calls.filter(call=>call.sql.includes("DELETE FROM posts"));
 assert.deepEqual(postDeletes.map(call=>call.args),[["old-reply"],["old-post"]]);
});

test("scheduled post retention deletes old threads even when replies are saved",async()=>{
 const postsDb=new FakeD1({
  allRows:sql=>{
   if(sql.includes("SELECT id FROM posts WHERE parent_id IS NULL"))return[{id:"saved-root"}];
   if(sql.includes("WITH RECURSIVE post_tree"))return[{id:"saved-root",depth:0},{id:"saved-reply",depth:1}];
   return[];
  },
  firstValue:sql=>sql.includes("post_bookmarks")?{saved:1}:null
 });
 await worker.scheduled({}, {DB_POSTS:postsDb});
 assert.ok(postsDb.calls.some(call=>call.sql.includes("DELETE FROM posts")));
});


test("Cloudinary media URL parsing preserves raw extensions and safely handles transformed URLs",()=>{
 const raw=cloudinaryMediaFromUrl("https://res.cloudinary.com/obh7ipic/raw/upload/v1797648000/kurosns/user-media-30d/document.pdf","obh7ipic");
 assert.deepEqual(raw,{publicId:"kurosns/user-media-30d/document.pdf",resourceType:"raw"});
 const image=cloudinaryMediaFromUrl("https://res.cloudinary.com/obh7ipic/image/upload/c_fill,w_640/v1797648000/kurosns/user-media-30d/photo.png","obh7ipic");
 assert.deepEqual(image,{publicId:"kurosns/user-media-30d/photo",resourceType:"image"});
 const noVersionTransform=cloudinaryMediaFromUrl("https://res.cloudinary.com/obh7ipic/image/upload/c_fill,w_640/kurosns/user-media-30d/photo.png","obh7ipic");
 assert.equal(noVersionTransform,null);
 const sticker=cloudinaryMediaFromUrl("https://res.cloudinary.com/obh7ipic/image/upload/v1797648000/kurosns/stickers/pack/sticker.png","obh7ipic");
 assert.equal(sticker,null);
});

test("scheduled Cloudinary cleanup deletes confirmed image, video and raw assets",async t=>{
 const rows=[
  {asset_key:"image:kurosns/user-media-30d/image",public_id:"kurosns/user-media-30d/image",resource_type:"image"},
  {asset_key:"video:kurosns/user-media-30d/video",public_id:"kurosns/user-media-30d/video",resource_type:"video"},
  {asset_key:"raw:kurosns/user-media-30d/document.pdf",public_id:"kurosns/user-media-30d/document.pdf",resource_type:"raw"}
 ];
 const socialDb=new FakeD1({
  allRows:sql=>sql.includes("FROM kurosns_media_retention_queue")?rows:[],
  firstValue:sql=>sql.includes("COUNT(*)")?{total:0}:null
 });
 const originalFetch=globalThis.fetch,calls=[];
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  calls.push({url,init});
  assert.equal(init.method,"DELETE");
  assert.match(String(init.headers?.authorization||""),/^Basic /);
  const body=new URLSearchParams(String(init.body||""));
  assert.equal(body.get("invalidate"),"true");
  const ids=body.getAll("public_ids[]");
  assert.equal(ids.length,1);
  return jsonResponse({deleted:Object.fromEntries(ids.map(id=>[id,"deleted"]))});
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 await worker.scheduled({},{
  DB_SOCIAL:socialDb,
  CLOUDINARY_CLOUD_NAME:"obh7ipic",
  CLOUDINARY_API_KEY:"test-api-key",
  CLOUDINARY_API_SECRET:"test-api-secret"
 });
 assert.deepEqual(calls.map(call=>call.url.pathname.split("/").slice(-2,-1)[0]).sort(),["image","raw","video"]);
 assert.equal(socialDb.calls.filter(call=>call.sql.includes("DELETE FROM kurosns_media_retention_queue WHERE asset_key=?")).length,3);
 assert.equal(socialDb.calls.some(call=>call.sql.includes("attempts=attempts+1")),false);
});

test("scheduled Cloudinary cleanup retains failed assets and records retry error",async t=>{
 const asset={asset_key:"image:kurosns/user-media-30d/retry",public_id:"kurosns/user-media-30d/retry",resource_type:"image"};
 const socialDb=new FakeD1({
  allRows:sql=>sql.includes("FROM kurosns_media_retention_queue")?[asset]:[],
  firstValue:sql=>sql.includes("COUNT(*)")?{total:1}:null
 });
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async()=>jsonResponse({error:{message:"Invalid API Key"}},401);
 t.after(()=>{globalThis.fetch=originalFetch});
 await worker.scheduled({},{
  DB_SOCIAL:socialDb,
  CLOUDINARY_CLOUD_NAME:"obh7ipic",
  CLOUDINARY_API_KEY:"invalid-api-key",
  CLOUDINARY_API_SECRET:"invalid-api-secret"
 });
 const retry=socialDb.calls.find(call=>call.sql.includes("attempts=attempts+1"));
 assert.ok(retry);
 assert.equal(retry.args[0],"Cloudinary Admin API HTTP 401: Invalid API Key");
 assert.equal(socialDb.calls.some(call=>call.sql.includes("DELETE FROM kurosns_media_retention_queue WHERE asset_key=?")),false);
});

test("POST /uploads tags user media and queues the exact Cloudinary asset for 30-day deletion",async t=>{
 const originalFetch=globalThis.fetch;
 let uploadForm=null;
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  if(url.pathname==="/auth/v1/user")return jsonResponse(authUser);
  if(url.pathname==="/rest/v1/profiles")return jsonResponse([profileRow]);
  if(url.hostname==="api.cloudinary.com"&&url.pathname.endsWith("/auto/upload")){
   uploadForm=init.body;
   return jsonResponse({
    secure_url:"https://res.cloudinary.com/obh7ipic/image/upload/v1797648000/kurosns/user-media-30d/test-image.png",
    public_id:"kurosns/user-media-30d/test-image",asset_id:"asset-test-30-day",
    resource_type:"image",created_at:"2026-12-18T00:00:00Z",format:"png",bytes:3
   });
  }
  throw new Error("Unexpected mocked request: "+url.pathname);
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 const socialDb=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/uploads",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"image/png"},
  body:new Uint8Array([1,2,3])
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,CLOUDINARY_CLOUD_NAME:"obh7ipic",CLOUDINARY_API_KEY:"test-key",CLOUDINARY_API_SECRET:"test-secret",DB_SOCIAL:socialDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.publicId,"kurosns/user-media-30d/test-image");
 assert.equal(data.assetId,"asset-test-30-day");
 assert.equal(data.createdAt,Date.parse("2026-12-18T00:00:00Z"));
 assert.ok(uploadForm instanceof FormData);
 assert.equal(uploadForm.get("folder"),"kurosns/user-media-30d");
 assert.match(String(uploadForm.get("tags")),/kurosns_retention_30d/);
 const insert=socialDb.calls.find(call=>call.sql.includes("INSERT INTO kurosns_media_retention_queue"));
 assert.ok(insert);
 assert.equal(insert.args[1],"kurosns/user-media-30d/test-image");
 assert.equal(insert.args[2],"image");
 assert.equal(insert.args[4]-insert.args[3],30*86400000);
});

test("scheduled Cloudinary cleanup keeps expired assets queued when Admin API credentials are absent",async()=>{
 const socialDb=new FakeD1({
  allRows:sql=>sql.includes("FROM kurosns_media_retention_queue")?[{
   asset_key:"image:kurosns/user-media-30d/expired",
   public_id:"kurosns/user-media-30d/expired",
   resource_type:"image"
  }]:[]
 });
 await worker.scheduled({}, {DB_SOCIAL:socialDb,CLOUDINARY_CLOUD_NAME:"obh7ipic"});
 assert.ok(socialDb.reads.some(call=>call.sql.includes("FROM kurosns_media_retention_queue")));
 assert.equal(socialDb.calls.some(call=>call.sql.includes("DELETE FROM kurosns_media_retention_queue")),false);
});

test("POST /stories stores story body, media and an exact 30-day expiration",async t=>{
 mockSupabaseProfiles(t);
 const socialDb=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/stories",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"テストストーリー",img:"https://res.cloudinary.com/example/image/upload/story.png"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb,CLOUDINARY_CLOUD_NAME:"example"});
 assert.equal(response.status,201);
 const data=await response.json();
 assert.equal(data.uid,USER_ID);
 assert.equal(data.text,"テストストーリー");
 assert.equal(data.img,"https://res.cloudinary.com/example/image/upload/story.png");
 assert.equal(data.expiresAt-data.ts,24*60*60*1000);
 const insert=socialDb.calls.find(call=>call.sql.includes("INSERT INTO stories("));
 assert.ok(insert);
 assert.equal(insert.args[1],USER_ID);
 assert.equal(insert.args[2],"テストストーリー");
 assert.deepEqual(JSON.parse(insert.args[3]),["https://res.cloudinary.com/example/image/upload/story.png"]);
});

test("DELETE /stories/:id removes the owner's story and its reactions",async t=>{
 mockSupabaseProfiles(t);
 const socialDb=new FakeD1({firstValue:sql=>sql.includes("SELECT author_id,media_json FROM stories")?{author_id:USER_ID}:null});
 const likesDb=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/stories/story-1",{
  method:"DELETE",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb,DB_LIKES:likesDb});
 assert.equal(response.status,200);
 assert.equal((await response.json()).ok,true);
 assert.ok(likesDb.calls.some(call=>call.sql.includes("DELETE FROM story_reactions WHERE story_id=?")));
 assert.ok(socialDb.calls.some(call=>call.sql.includes("DELETE FROM stories WHERE id=?")));
});

test("DELETE /stories/:id rejects another user's story without deleting it",async t=>{
 mockSupabaseProfiles(t);
 const socialDb=new FakeD1({firstValue:sql=>sql.includes("SELECT author_id,media_json FROM stories")?{author_id:PEER_ID}:null});
 const likesDb=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/stories/story-1",{
  method:"DELETE",headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb,DB_LIKES:likesDb});
 assert.equal(response.status,403);
 assert.equal(likesDb.calls.length,0);
 assert.equal(socialDb.calls.some(call=>call.sql.includes("DELETE FROM stories")),false);
});

test("story upload and deletion handlers recover from API errors and prevent duplicate actions",()=>{
 const html=readFrontendSource("./kuro-sns.html");
 assert.ok(html.includes("if(st.busy)return;")&&html.includes("postBtn.disabled=true"));
 assert.ok(html.includes("toast(error.message||'ストーリーを投稿できませんでした')"));
 assert.ok(html.includes("button.disabled=true;\n  try{\n    if(!await ask('このストーリーを削除しますか？',false))return;"));
 assert.ok(html.includes("toast(error.message||'ストーリーを削除できませんでした')"));
 assert.ok(html.includes("finally{button.disabled=false}"));
});

test("story tray is rendered at the top of the home feed and scrolls horizontally",()=>{
 const html=readFrontendSource("./kuro-sns.html");
 const feedHeadEnd=html.indexOf('</div>',html.indexOf('<div class="feedhead">'));
 const storyPos=html.indexOf('<div class="stories" id="stories" aria-label="ストーリー一覧"');
 const feedPos=html.indexOf('<div class="feedscroll" id="feed">');
 const composerPos=html.indexOf('<div class="composer">',feedPos);
 assert.ok(feedHeadEnd>=0&&storyPos>feedHeadEnd&&feedPos>storyPos&&composerPos>feedPos,"story tray must stay between the home header and the independently scrolling feed");
 assert.ok(html.includes(".stories{display:flex;flex:none;align-items:flex-start;gap:10px;min-height:148px;"));
 assert.ok(html.includes("overflow-x:auto;overflow-y:hidden"));
 assert.ok(html.includes(".feedscroll{flex:1;min-height:0;overflow-y:auto}"));
 /* [2026-12-15] 高速化: 右カラム非表示時はおすすめ/トレンドを取得しない形に変更 */
 assert.ok(html.includes("const jobs=[loadFeed(),loadStories()]"));
 const loader=html.slice(html.indexOf("async function loadStories()"),html.indexOf("function latestStoryItem"));
 assert.ok(loader.includes("loadStorySeenIds();")&&loader.includes("renderStories();"));
 const renderer=html.slice(html.indexOf("function renderStories()"),html.indexOf("function openStoryComposer"));
 assert.ok(renderer.includes("const mine=h('button','story')")&&renderer.includes("box.appendChild(mine)"));
});


test("GET /posts?tag returns exact hashtag matches, including case-insensitive existing posts",async t=>{
 mockSupabaseProfiles(t);
 const candidates=[
  {id:"tag-1",author_id:PEER_ID,parent_id:null,body:"今日は #Cats と散歩",media_json:"[]",payload:"{}",created_at:300},
  {id:"tag-2",author_id:PEER_ID,parent_id:null,body:"#catsup は別タグ",media_json:"[]",payload:"{}",created_at:200},
  {id:"tag-3",author_id:PEER_ID,parent_id:null,body:"#CATS",media_json:"[]",payload:"{}",created_at:100}
 ];
 const postsDb=new FakeD1({allRows:sql=>sql.includes("body LIKE")?candidates:[]});
 const response=await worker.fetch(new Request("https://example.test/api/posts?tag=%23cats",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:postsDb,DB_LIKES:new FakeD1(),DB_SOCIAL:new FakeD1()});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.deepEqual(data.items.map(item=>item.id),["tag-1","tag-3"]);
 assert.equal(data.items[0].quoteCount,0);
});

test("POST /posts accepts a quote reference and notifies the quoted author",async t=>{
 mockSupabaseProfiles(t);
 const original={id:"original-post",author_id:PEER_ID,parent_id:null,body:"引用される投稿 #kuro",media_json:"[]",created_at:123};
 const postsDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT id,author_id,parent_id,body,media_json,created_at FROM posts WHERE id=?")?original:null
 });
 const socialDb=new FakeD1({firstValue:()=>null});
 const response=await worker.fetch(new Request("https://example.test/api/posts",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"これは引用です",quotePostId:"original-post"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:postsDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,201);
 const data=await response.json();
 assert.equal(data.quotePostId,"original-post");
 assert.equal(data.quotedPost.id,"original-post");
 assert.equal(data.quotedPost.handle,"peer_user");
 const insert=postsDb.calls.find(call=>call.sql.includes("INSERT INTO posts("));
 assert.ok(insert);
 assert.equal(insert.args[3],"original-post");
 const quoteNotice=socialDb.calls.find(call=>call.sql.includes("INSERT INTO notifications")&&call.args[3]==="quote");
 assert.ok(quoteNotice);
 assert.equal(quoteNotice.args[1],PEER_ID);
});

test("POST /posts rejects a missing quote target",async t=>{
 mockSupabaseProfiles(t);
 const postsDb=new FakeD1({firstValue:()=>null});
 const response=await worker.fetch(new Request("https://example.test/api/posts",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"引用",quotePostId:"missing-post"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:postsDb});
 assert.equal(response.status,404);
 assert.equal(postsDb.calls.some(call=>call.sql.includes("INSERT INTO posts(")),false);
});

test("KURO SNS frontend exposes server hashtag search and quote post UI",()=>{
 const html=readFrontendSource("./kuro-sns.html");
 assert.ok(html.includes("{id:'hashtags',label:'ハッシュタグ'}"));
 assert.ok(html.includes("const response=await API.search(query,kuroSearchType)"));
 assert.ok(html.includes("const r=await API.feed({q:query,tag,cursor,tab,collectionId})"));
 assert.ok(html.includes("function openQuoteComposer(post)"));
 assert.ok(html.includes("quotePostId:String(post.id)"));
 assert.ok(html.includes("if(p.quotedPost)b.appendChild(quotePreviewCard(p.quotedPost))"));
 assert.ok(html.includes("quotePreviewCard(post)"));
});


class FakeMarketNewsD1 {
 constructor(){this.deliveries=new Map();this.posts=new Map();this.lastChanges=0;}
 prepare(sql){
  const owner=this;
  return {bind(...args){return{
   run:async()=>owner.execute(sql,args),
   first:async()=>owner.readFirst(sql,args),
   all:async()=>({results:[]})
  }}};
 }
 async execute(sql,args){
  if(sql.startsWith("CREATE TABLE")){this.lastChanges=0;return{success:true,meta:{changes:0}};}
  if(sql.includes("INSERT OR IGNORE INTO market_news_deliveries")){
   const [articleId,postId,createdAt]=args;
   const changed=this.deliveries.has(articleId)?0:1;
   if(changed)this.deliveries.set(articleId,{post_id:postId,created_at:createdAt});
   this.lastChanges=changed;
   return{success:true,meta:{changes:changed}};
  }
  if(sql.includes("INSERT OR IGNORE INTO posts(")){
   const [postId,authorId,body,payload]=args;
   const changed=this.posts.has(postId)?0:1;
   if(changed)this.posts.set(postId,{id:postId,author_id:authorId,body,payload});
   this.lastChanges=changed;
   return{success:true,meta:{changes:changed}};
  }
  if(sql.includes("INSERT INTO posts(")&&sql.includes("WHERE changes()>0")){
   const changed=this.lastChanges>0?1:0;
   if(changed)this.posts.set(args[0],{id:args[0],author_id:args[1],body:args[2],payload:args[3]});
   this.lastChanges=changed;
   return{success:true,meta:{changes:changed}};
  }
  throw new Error("Unexpected Market News D1 query: "+sql);
 }
 async readFirst(sql,args){
  if(sql.includes("FROM market_news_deliveries"))return this.deliveries.get(args[0])||null;
  if(sql.includes("FROM posts WHERE id=? AND author_id=?")){
   const row=this.posts.get(args[0]);
   return row&&row.author_id===args[1]?{id:row.id}:null;
  }
  throw new Error("Unexpected Market News D1 read: "+sql);
 }
 async batch(statements){
  const results=[];
  for(const statement of statements)results.push(await statement.run());
  return results;
 }
}
async function marketNewsSignature(secret,timestamp,raw){
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const signature=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode("kuro-market-news:v1\n"+timestamp+"\n"+raw)));
 return Array.from(signature,byte=>byte.toString(16).padStart(2,"0")).join("");
}
test("internal Market News route requires a valid signed server request",async()=>{
 const db=new FakeMarketNewsD1(),timestamp=String(Date.now()),raw=JSON.stringify({articleId:"news-1",title:"市場速報",summary:"要約",body:"本文",publishedAt:new Date().toISOString()});
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async()=>new Response(JSON.stringify({ok:false}),{status:401,headers:{"content-type":"application/json"}});
 try{
  const response=await worker.fetch(new Request("https://example.test/api/internal/market-news",{
   method:"POST",headers:{"content-type":"application/json","x-kuro-market-timestamp":timestamp,"x-kuro-market-signature":"0".repeat(64)},body:raw
  }),{KURO_MARKET_NEWS_SECRET:"test-market-secret",KURO_MARKET_NEWS_USER_ID:USER_ID,DB_POSTS:db,DB_SOCIAL:new FakeD1()});
  assert.equal(response.status,401);
  assert.equal(db.posts.size,0);
 }finally{globalThis.fetch=originalFetch;}
});
test("internal Market News route accepts the dedicated Market News bridge secret",async t=>{
 mockSupabaseProfiles(t);
 const db=new FakeMarketNewsD1(),secret="dedicated-market-secret",timestamp=String(Date.now()),article={articleId:"news-dedicated-secret",title:"KURO Market News",summary:"要約",body:"記事本文",publishedAt:new Date().toISOString(),postEnabled:true};
 const raw=JSON.stringify(article),signature=await marketNewsSignature(secret,timestamp,raw);
 const socialDb=new FakeD1({firstValue:sql=>sql.includes("SELECT post_id,post_status FROM market_news_deliveries")?{post_id:"55555555-5555-4555-8555-555555555555",post_status:"pending"}:null});
 const response=await worker.fetch(new Request("https://example.test/api/internal/market-news",{
  method:"POST",headers:{"content-type":"application/json","x-kuro-market-timestamp":timestamp,"x-kuro-market-signature":signature},body:raw
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,KURO_MARKET_NEWS_SECRET:secret,KURO_SNS_NOTIFICATION_SECRET:"different-notification-secret",KURO_MARKET_NEWS_USER_ID:USER_ID,DB_POSTS:db,DB_SOCIAL:socialDb});
 assert.equal(response.status,200);
 assert.equal((await response.json()).ok,true);
 assert.equal(db.posts.size,1);
});
test("internal Market News route rejects the legacy KURO SNS notification secret as a Market secret",async()=>{
 const originalFetch=globalThis.fetch,calls=[];
 globalThis.fetch=async(...args)=>{calls.push(args);throw new Error("KUROLAB must not be called");};
 try{
  const timestamp=String(Date.now()),article={articleId:"news-market-legacy-secret",title:"KURO Market News",summary:"要約",body:"記事本文"};
  const raw=JSON.stringify(article),signature=await marketNewsSignature("different-notification-secret",timestamp,raw);
  const response=await worker.fetch(new Request("https://example.test/api/internal/market-news",{
   method:"POST",headers:{"content-type":"application/json","x-kuro-market-timestamp":timestamp,"x-kuro-market-signature":signature},body:raw
  }),{KURO_SNS_NOTIFICATION_SECRET:"different-notification-secret",DB_SOCIAL:new FakeD1()});
  assert.equal(response.status,503);
  assert.equal(calls.length,0);
 }finally{globalThis.fetch=originalFetch;}
});

test("internal Market News route creates one normal timeline post per published article",async t=>{
 mockSupabaseProfiles(t);
 const db=new FakeMarketNewsD1(),secret="test-market-secret",article={articleId:"news-unique-1",title:"KUROテクノロジー新製品",summary:"新製品の概要です。",body:"市場データに基づく記事本文です。",category:"企業動向",importance:"normal",publishedAt:new Date().toISOString(),postEnabled:true};
 const socialDb=new FakeD1({firstValue:sql=>sql.includes("SELECT post_id,post_status FROM market_news_deliveries")?{post_id:"66666666-6666-4666-8666-666666666666",post_status:"pending"}:null});
 async function publish(){
  const raw=JSON.stringify(article),timestamp=String(Date.now()),signature=await marketNewsSignature(secret,timestamp,raw);
  return worker.fetch(new Request("https://example.test/api/internal/market-news",{
   method:"POST",headers:{"content-type":"application/json","x-kuro-market-timestamp":timestamp,"x-kuro-market-signature":signature},body:raw
  }),{SUPABASE_URL,SUPABASE_ANON_KEY,KURO_MARKET_NEWS_SECRET:secret,KURO_MARKET_NEWS_USER_ID:USER_ID,DB_POSTS:db,DB_SOCIAL:socialDb});
 }
 const firstResponse=await publish(),firstBody=await firstResponse.json();
 assert.equal(firstResponse.status,200);
 assert.equal(firstBody.ok,true);
 assert.notEqual(firstBody.duplicate,true);
 assert.equal(db.posts.size,1);
 const secondResponse=await publish(),secondBody=await secondResponse.json();
 assert.equal(secondResponse.status,200);
 assert.equal(secondBody.postId,firstBody.postId);
 assert.equal(db.posts.size,1);
 const saved=[...db.posts.values()][0];
 assert.equal(saved.author_id,USER_ID);
 assert.match(saved.body,/KUROテクノロジー新製品/);
});


test("Market News sends personal DMs from the canonical Supabase follows table",async t=>{
 const secret="market-news-follow-test-secret",timestamp=String(Date.now());
 const article={
  articleId:"news-dm-follow-test",title:"個人DM配信テスト",summary:"要約",body:"配信先の確認",
  category:"テスト",publishedAt:new Date().toISOString(),postEnabled:false,chatEnabled:true
 };
 const raw=JSON.stringify(article),signature=await marketNewsSignature(secret,timestamp,raw);
 const originalFetch=globalThis.fetch,calls=[];
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  calls.push({url,init});
  if(url.pathname==="/rest/v1/profiles")return jsonResponse([profileRow]);
  if(url.pathname==="/rest/v1/follows")return jsonResponse([{follower_id:PEER_ID}]);
  throw new Error("Unexpected Market News test request: "+url.pathname);
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 const postsDb=new FakeD1({
  firstValue:(sql,args)=>sql.includes("INSERT OR IGNORE INTO market_news_chat_deliveries")?{message_id:args[4]}:null
 });
 const dmDb=new FakeD1({firstValue:sql=>sql.includes("JOIN direct_participants b")?null:null});
 const response=await worker.fetch(new Request("https://example.test/api/internal/market-news",{
  method:"POST",
  headers:{"content-type":"application/json","x-kuro-market-timestamp":timestamp,"x-kuro-market-signature":signature},
  body:raw
 }),{
  SUPABASE_URL,SUPABASE_ANON_KEY,DB_POSTS:postsDb,DB_DM:dmDb,DB_GROUP:new FakeD1(),
  DB_SOCIAL:new FakeD1({firstValue:sql=>sql.includes("SELECT post_id,post_status FROM market_news_deliveries")?{post_id:"77777777-7777-4777-8777-777777777777",post_status:"pending"}:null}),KURO_MARKET_NEWS_SECRET:secret,KURO_MARKET_NEWS_USER_ID:USER_ID
 });
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.chatDelivered,1);
 assert.equal(result.chatFailed,0);
 const followsCall=calls.find(call=>call.url.pathname==="/rest/v1/follows");
 assert.ok(followsCall);
 assert.equal(followsCall.url.searchParams.get("select"),"follower_id");
 assert.equal(followsCall.url.searchParams.get("following_id"),"eq."+USER_ID);
 assert.equal(followsCall.init.headers.authorization,"Bearer "+SUPABASE_ANON_KEY);
 assert.ok(dmDb.calls.some(call=>call.sql.includes("INTO direct_conversations(")));
 assert.ok(dmDb.calls.some(call=>call.sql.includes("INTO direct_participants(")));
 assert.ok(dmDb.calls.some(call=>call.sql.includes("INSERT INTO direct_messages(")));
});


test("moderation settings can be stored by users with moderateMessages without granting community profile edit access",async t=>{
 mockSupabaseProfiles(t);
 const db=new FakeD1({firstValue:sql=>{
  if(sql.includes("SELECT r.name,r.permissions_json FROM community_members"))return{name:"moderator",permissions_json:'{"moderateMessages":true,"manageChannels":false}'};
  if(sql.includes("SELECT name,description,settings_json FROM communities"))return{name:"テスト",description:"説明",settings_json:'{"iconImage":"https://example.test/icon.png","joinApproval":true}'};
  return null;
 }});
 const settings={bannedWords:["荒らし語"],slowModeSeconds:10,mentionLimit:2,blockLinks:true};
 const response=await worker.fetch(new Request("https://example.test/api/communities/community-1",{
  method:"PATCH",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({moderationSettings:settings})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:db});
 assert.equal(response.status,200);
 const update=db.calls.find(call=>call.sql.includes("UPDATE communities SET name=?,description=?,settings_json=?,updated_at=?"));
 assert.ok(update);
 const stored=JSON.parse(update.args[2]);
 assert.deepEqual(stored.moderationSettings,settings);
 assert.equal(stored.iconImage,"https://example.test/icon.png");
 const result=await response.json();
 assert.deepEqual(result.moderationSettings,settings);
});

test("a member without moderateMessages cannot change shared moderation settings",async t=>{
 mockSupabaseProfiles(t);
 const db=new FakeD1({firstValue:sql=>{
  if(sql.includes("SELECT r.name,r.permissions_json FROM community_members"))return{name:"member",permissions_json:'{"sendMessages":true}'};
  return null;
 }});
 const response=await worker.fetch(new Request("https://example.test/api/communities/community-1",{
  method:"PATCH",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({moderationSettings:{bannedWords:["x"],slowModeSeconds:0,mentionLimit:5,blockLinks:false}})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:db});
 assert.equal(response.status,403);
 assert.equal(db.calls.some(call=>call.sql.includes("UPDATE communities SET name=")),false);
});

test("invalid moderation settings are rejected instead of silently saving unsafe values",async t=>{
 mockSupabaseProfiles(t);
 const db=new FakeD1({firstValue:sql=>{
  if(sql.includes("SELECT r.name,r.permissions_json FROM community_members"))return{name:"moderator",permissions_json:'{"moderateMessages":true}'};
  if(sql.includes("SELECT name,description,settings_json FROM communities"))return{name:"テスト",description:"",settings_json:"{}"};
  return null;
 }});
 const response=await worker.fetch(new Request("https://example.test/api/communities/community-1",{
  method:"PATCH",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({moderationSettings:{bannedWords:["x"],slowModeSeconds:7,mentionLimit:99,blockLinks:true}})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:db});
 assert.equal(response.status,400);
 assert.equal(db.calls.some(call=>call.sql.includes("UPDATE communities SET name=")),false);
});

test("community post API rejects banned words, links and excess mentions from server-side settings",async t=>{
 mockSupabaseProfiles(t);
 for(const scenario of [
  {settings:{bannedWords:["荒らし語"],slowModeSeconds:0,mentionLimit:5,blockLinks:false},text:"これは荒らし語です",message:"禁止ワード"},
  {settings:{bannedWords:[],slowModeSeconds:0,mentionLimit:5,blockLinks:true},text:"https://example.test/path",message:"URL"},
  {settings:{bannedWords:[],slowModeSeconds:0,mentionLimit:1,blockLinks:false},text:"@one @two",message:"メンション"}
 ]){
  const db=new FakeD1({firstValue:(sql)=>{
   if(sql.includes("FROM community_channels cc"))return{community_id:"community-1",permissions_json:'{"sendMessages":true,"attachFiles":true}',channel_name:"雑談",member_user_id:USER_ID};
   if(sql.includes("SELECT settings_json FROM communities"))return{settings_json:JSON.stringify({moderationSettings:scenario.settings})};
   return null;
  }});
  const response=await worker.fetch(new Request("https://example.test/api/channels/channel-1/messages",{
   method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
   body:JSON.stringify({text:scenario.text})
  }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:db});
  assert.equal(response.status,400,scenario.message+" should be blocked");
  assert.equal(db.calls.some(call=>call.sql.includes("INSERT INTO community_messages")),false);
 }
});

test("community message API enforces per-channel per-user slow mode on the server",async t=>{
 mockSupabaseProfiles(t);
 const db=new FakeD1({firstValue:sql=>{
  if(sql.includes("FROM community_channels cc"))return{community_id:"community-1",permissions_json:'{"sendMessages":true,"attachFiles":true}',channel_name:"雑談",member_user_id:USER_ID};
  if(sql.includes("SELECT id,author_id,body,media_json,reply_to,payload,created_at FROM community_messages"))return null;
  if(sql.includes("SELECT settings_json FROM communities"))return{settings_json:JSON.stringify({moderationSettings:{bannedWords:[],slowModeSeconds:30,mentionLimit:5,blockLinks:false}})};
  if(sql.includes("SELECT created_at FROM community_messages WHERE channel_id=? AND author_id=?"))return{created_at:Date.now()-5000};
  return null;
 }});
 const response=await worker.fetch(new Request("https://example.test/api/channels/channel-1/messages",{
  method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"少し早すぎる投稿"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:db});
 assert.equal(response.status,429);
 assert.match((await response.json()).error,/スローモード中/);
 assert.equal(db.calls.some(call=>call.sql.includes("INSERT INTO community_messages")),false);
});

test("poll and event posts also obey community moderation settings",async t=>{
 for(const requestSpec of [
  {path:"/communities/community-1/polls",body:{channelId:"channel-1",question:"荒らし語を含む投票",options:["はい","いいえ"]}},
  {path:"/communities/community-1/events",body:{channelId:"channel-1",title:"荒らし語を含むイベント",startsAt:Date.now()+60000}}
 ]){
  mockSupabaseProfiles(t);
  const db=new FakeD1({firstValue:(sql)=>{
   if(sql.includes("community_members cm")&&sql.includes("cc.id,cc.name,cm.community_id,cr.permissions_json"))return{id:"channel-1",name:"雑談",community_id:"community-1",permissions_json:'{"sendMessages":true}'};
   if(sql.includes("SELECT settings_json FROM communities"))return{settings_json:JSON.stringify({moderationSettings:{bannedWords:["荒らし語"],slowModeSeconds:0,mentionLimit:5,blockLinks:false}})};
   if(sql.includes("SELECT settings_json FROM communities"))return{settings_json:JSON.stringify({moderationSettings:{bannedWords:["荒らし語"],slowModeSeconds:0,mentionLimit:5,blockLinks:false}})};
   return null;
  }});
  const response=await worker.fetch(new Request("https://example.test/api"+requestSpec.path,{
   method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
   body:JSON.stringify(requestSpec.body)
  }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:db});
  assert.equal(response.status,400);
  assert.equal(db.calls.some(call=>call.sql.includes("INSERT INTO community_polls")||call.sql.includes("INSERT INTO community_events")),false);
 }
});


test("moderation settings stay isolated between communities even when the same user posts identical text",async t=>{
 mockSupabaseProfiles(t);
 const makeDb=()=>{
  const queries=[];
  const db=new FakeD1({
   firstValue:(sql,args)=>{
    queries.push({sql,args});
    if(sql.includes("FROM community_channels cc")){
     const channelId=String(args[1]);
     return{community_id:channelId==="channel-a"?"community-a":"community-b",permissions_json:'{"sendMessages":true}',channel_name:"雑談",member_user_id:USER_ID};
    }
    if(sql.includes("SELECT id,author_id,body,media_json,reply_to,payload,created_at FROM community_messages"))return null;
    if(sql.includes("SELECT settings_json FROM communities")){
     const communityId=String(args[0]);
     return communityId==="community-a"
      ?{settings_json:JSON.stringify({moderationSettings:{bannedWords:["個別禁止語"],slowModeSeconds:0,mentionLimit:5,blockLinks:false}})}
      :{settings_json:JSON.stringify({moderationSettings:{bannedWords:[],slowModeSeconds:0,mentionLimit:5,blockLinks:false}})};
    }
    return null;
   },
   allRows:()=>[]
  });
  return{db,queries};
 };
 const makeRequest=channelId=>new Request("https://example.test/api/channels/"+channelId+"/messages",{
  method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({text:"この投稿には個別禁止語が含まれています"})
 });
 const aDb=makeDb(),bDb=makeDb();
 const responseA=await worker.fetch(makeRequest("channel-a"),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:aDb.db});
 const responseB=await worker.fetch(makeRequest("channel-b"),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:bDb.db});
 assert.equal(responseA.status,400,"community A applies its own banned words");
 assert.equal(responseB.status,201,"community B must not inherit community A's banned words");
 assert.equal(aDb.db.calls.some(call=>call.sql.includes("INSERT INTO community_messages")),false);
 assert.equal(bDb.db.calls.some(call=>call.sql.includes("INSERT INTO community_messages")),true);
 const settingsA=aDb.queries.find(call=>call.sql.includes("SELECT settings_json FROM communities"));
 const settingsB=bDb.queries.find(call=>call.sql.includes("SELECT settings_json FROM communities"));
 assert.equal(settingsA.args[0],"community-a");
 assert.equal(settingsB.args[0],"community-b");
});

test("moderation setting PATCH only changes the addressed community's settings_json",async t=>{
 mockSupabaseProfiles(t);
 const db=new FakeD1({firstValue:(sql,args)=>{
  if(sql.includes("SELECT r.name,r.permissions_json FROM community_members"))return{name:"moderator",permissions_json:'{"moderateMessages":true}'};
  if(sql.includes("SELECT name,description,settings_json FROM communities")&&String(args[0])==="community-b")
   return{name:"B",description:"",settings_json:JSON.stringify({moderationSettings:{bannedWords:["old-b"],slowModeSeconds:5,mentionLimit:3,blockLinks:false},iconImage:"b-icon"})};
  return null;
 }});
 const next={bannedWords:["new-b"],slowModeSeconds:30,mentionLimit:1,blockLinks:true};
 const response=await worker.fetch(new Request("https://example.test/api/communities/community-b",{
  method:"PATCH",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({moderationSettings:next})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:db});
 assert.equal(response.status,200);
 const update=db.calls.find(call=>call.sql.includes("UPDATE communities SET name=?,description=?,settings_json=?,updated_at=? WHERE id=?"));
 assert.ok(update);
 assert.equal(update.args[4],"community-b");
 assert.deepEqual(JSON.parse(update.args[2]).moderationSettings,next);
 assert.equal(JSON.parse(update.args[2]).iconImage,"b-icon");
 assert.equal(db.calls.some(call=>call.sql.includes("UPDATE communities")&&call.args[4]==="community-a"),false);
});


test("GET /communities/:id/notification-settings returns account-scoped defaults for members",async t=>{
 mockSupabase(t);
 const communityDb=new FakeD1({firstValue:sql=>sql.includes("FROM community_members")?{member:1}:null});
 const response=await worker.fetch(new Request("https://example.test/api/communities/community-1/notification-settings",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb});
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{
  notificationMode:"mentions",
  channelNotifications:{},
  desktopNotifications:false
 });
});

test("PUT /communities/:id/notification-settings stores sanitized per-channel settings for the signed-in member",async t=>{
 mockSupabase(t);
 const communityDb=new FakeD1({firstValue:sql=>sql.includes("FROM community_members")?{member:1}:null});
 const response=await worker.fetch(new Request("https://example.test/api/communities/community-1/notification-settings",{
  method:"PUT",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({
   notificationMode:"none",
   channelNotifications:{"channel-mentions":"mentions","channel-muted":"none","ignored":"invalid"},
   desktopNotifications:true,
   extraField:"must not be persisted"
  })
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb});
 assert.equal(response.status,200);
 const saved=await response.json();
 assert.deepEqual(saved,{
  notificationMode:"none",
  channelNotifications:{"channel-mentions":"mentions","channel-muted":"none"},
  desktopNotifications:true
 });
 const write=communityDb.calls.find(call=>call.sql.includes("INSERT INTO community_notification_preferences"));
 assert.ok(write);
 assert.equal(write.args[0],USER_ID);
 assert.equal(write.args[1],"community-1");
 assert.deepEqual(JSON.parse(write.args[2]),saved);
});

test("GET /notifications applies community defaults and channel overrides to stored notifications",async t=>{
 mockSupabase(t);
 const notifications=[
  {id:"notice-quiet",user_id:USER_ID,actor_id:PEER_ID,kind:"mention",body:"quiet channel mention",payload:JSON.stringify({communityId:"community-1",channelId:"channel-default"}),created_at:Date.now(),read_at:null},
  {id:"notice-allowed",user_id:USER_ID,actor_id:PEER_ID,kind:"mention",body:"allowed channel mention",payload:JSON.stringify({communityId:"community-1",channelId:"channel-mentions"}),created_at:Date.now()-1,read_at:null},
  {id:"notice-ordinary",user_id:USER_ID,actor_id:PEER_ID,kind:"community",body:"ordinary channel message",payload:JSON.stringify({communityId:"community-1",channelId:"channel-mentions"}),created_at:Date.now()-2,read_at:null}
 ];
 const socialDb=new FakeD1({
  allRows:sql=>sql.includes("FROM notifications")?notifications:[],
  firstValue:sql=>sql.includes("FROM notification_preferences")?{preferences_json:"{}",muted_words_json:"[]"}:null
 });
 const communityDb=new FakeD1({
  firstValue:sql=>sql.includes("FROM community_notification_preferences")?{
   settings_json:JSON.stringify({notificationMode:"none",channelNotifications:{"channel-mentions":"mentions"}})
  }:null
 });
 const response=await worker.fetch(new Request("https://example.test/api/notifications",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb,DB_COMMUNITY:communityDb});
 assert.equal(response.status,200);
 const items=await response.json();
 assert.deepEqual(items.map(item=>item.id),["notice-allowed"]);
});


const STICKER_PACK_ID="33333333-3333-4333-8333-333333333333";
const STICKER_ID="44444444-4444-4444-8444-444444444444";
const CLOUDINARY_STICKER_URL="https://res.cloudinary.com/obh7ipic/image/upload/v1797234347/kurosns/stickers/33333333-3333-4333-8333-333333333333/44444444-4444-4444-8444-444444444444.png";
function stickerPackRows(){
 return [{
  id:STICKER_PACK_ID,name:"テストスタンプ",description:"Cloudinary移行テスト",
  stickers_json:JSON.stringify([
   {id:STICKER_ID,name:"パンダ",imageUrl:CLOUDINARY_STICKER_URL,sortOrder:0},
   {id:"55555555-5555-4555-8555-555555555555",name:"旧スタンプ",imageUrl:"https://cprvpphlfpmiegjiutjn.supabase.co/storage/v1/object/public/kuro-store-assets/stickers/old.png",sortOrder:1},
   {id:"66666666-6666-4666-8666-666666666666",name:"不正URL",imageUrl:"https://images.example.invalid/kurosns/stickers/not-ours.png",sortOrder:2}
  ])
 }];
}

test("sticker asset validation accepts the current KURO SNS Cloudinary folder and legacy Supabase assets only",()=>{
 assert.equal(stickerAssetGatewayUrl(CLOUDINARY_STICKER_URL),CLOUDINARY_STICKER_URL);
 assert.equal(stickerAssetGatewayUrl("https://res.cloudinary.com/obh7ipic/image/upload/v1797234436/kurosns/stickers/pack/sticker.gif").endsWith(".gif"),true);
 assert.equal(stickerAssetGatewayUrl("https://cprvpphlfpmiegjiutjn.supabase.co/storage/v1/object/public/kuro-store-assets/stickers/old.png"),"https://cprvpphlfpmiegjiutjn.supabase.co/storage/v1/object/public/kuro-store-assets/stickers/old.png");
 assert.equal(stickerAssetGatewayUrl("https://res.cloudinary.com/another-cloud/image/upload/v1/kurosns/stickers/pack/sticker.png"),"");
 assert.equal(stickerAssetGatewayUrl("https://res.cloudinary.com/obh7ipic/image/upload/v1/other-folder/sticker.png"),"");
 assert.equal(stickerAssetGatewayUrl("http://res.cloudinary.com/obh7ipic/image/upload/v1/kurosns/stickers/pack/sticker.png"),"");
 assert.equal(stickerAssetGatewayUrl("https://images.example.invalid/kurosns/stickers/pack/sticker.png"),"");
});

test("GET /stickers returns published Cloudinary PNG and GIF assets while filtering unrelated URLs",async t=>{
 mockSupabase(t);
 const socialDb=new FakeD1({allRows:sql=>sql.includes("kuro_sns_sticker_packs")?stickerPackRows():[]});
 const response=await worker.fetch(new Request("https://example.test/api/stickers",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.packs.length,1);
 assert.equal(data.packs[0].stickers.length,2);
 assert.equal(data.packs[0].stickers[0].imageUrl,CLOUDINARY_STICKER_URL);
 assert.equal(data.packs[0].stickers[1].imageUrl,"https://cprvpphlfpmiegjiutjn.supabase.co/storage/v1/object/public/kuro-store-assets/stickers/old.png");
});

test("POST /conversations/:id/messages accepts and stores a published Cloudinary sticker",async t=>{
 mockSupabase(t);
 const dmDb=new FakeD1({
  firstValue:sql=>sql.includes("SELECT 1 FROM direct_participants")?{ok:1}:null
 });
 const socialDb=new FakeD1({allRows:sql=>sql.includes("kuro_sns_sticker_packs")?stickerPackRows():[]});
 const response=await worker.fetch(new Request("https://example.test/api/conversations/conversation-1/messages",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({sticker:{id:"custom",packId:STICKER_PACK_ID,stickerId:STICKER_ID,imageUrl:"https://images.example.invalid/fake.png"}})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM:dmDb,DB_GROUP:new FakeD1(),DB_SOCIAL:socialDb});
 assert.equal(response.status,201);
 const data=await response.json();
 assert.equal(data.sticker.id,"custom");
 assert.equal(data.sticker.imageUrl,CLOUDINARY_STICKER_URL);
 const insert=dmDb.calls.find(call=>call.sql.includes("INSERT INTO direct_messages"));
 assert.ok(insert);
 assert.equal(JSON.parse(insert.args[6]).sticker.imageUrl,CLOUDINARY_STICKER_URL);
});

test("POST /channels/:id/messages accepts and stores a published Cloudinary sticker",async t=>{
 mockSupabase(t);
 const communityDb=new FakeD1({
  firstValue:sql=>{
   if(sql.includes("SELECT cc.community_id,cr.permissions_json"))return{
    community_id:"community-1",permissions_json:'{"sendMessages":true,"attachFiles":true}',
    channel_name:"雑談",member_user_id:USER_ID
   };
   return null;
  }
 });
 const socialDb=new FakeD1({allRows:sql=>sql.includes("kuro_sns_sticker_packs")?stickerPackRows():[]});
 const response=await worker.fetch(new Request("https://example.test/api/channels/channel-1/messages",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({sticker:{id:"custom",packId:STICKER_PACK_ID,stickerId:STICKER_ID,imageUrl:"https://images.example.invalid/fake.png"}})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,DB_SOCIAL:socialDb});
 assert.equal(response.status,201);
 const data=await response.json();
 assert.equal(data.sticker.imageUrl,CLOUDINARY_STICKER_URL);
 const insert=communityDb.calls.find(call=>call.sql.includes("INSERT INTO community_messages"));
 assert.ok(insert);
 assert.equal(JSON.parse(insert.args[6]).sticker.imageUrl,CLOUDINARY_STICKER_URL);
});


test("system-event fanout deduplicates recipients, bounds concurrency, and preserves each recipient event order",async()=>{
 const calls=[],activeByUser=new Map(),attempts=new Map();
 let active=0,maxActive=0;
 const REALTIME={
  idFromName:name=>name,
  get:name=>({fetch:async(input,init={})=>{
   const userId=String(name).replace(/^user:/,""),event=JSON.parse(init.body||"{}");
   active++;maxActive=Math.max(maxActive,active);
   await new Promise(resolve=>setTimeout(resolve,3));
   active--;
   calls.push({userId,type:event.type,eventId:event.eventId});
   const attemptKey=userId+":"+event.type,attempt=(attempts.get(attemptKey)||0)+1;
   attempts.set(attemptKey,attempt);
   const status=userId==="user-2"&&event.type==="message"&&attempt===1?503:200;
   if(status===200){
    if(!activeByUser.has(userId))activeByUser.set(userId,[]);
    activeByUser.get(userId).push(event.type);
   }
   return new Response(JSON.stringify(status===200?{ok:true,connected:true,delivered:1}:{ok:false}),{status,headers:{"content-type":"application/json"}});
  }})
 };
 const recipients=[...Array.from({length:9},(_,index)=>"user-"+index),"user-0","user-4",""];
 const result=await broadcastToRecipients({REALTIME},recipients,[
  {type:"message",eventId:"system-event:message"},
  {type:"group_membership",eventId:"system-event:membership"}
 ],3);
 assert.equal(result.recipientCount,9);
 assert.equal(result.deliveredRecipients,9);
 assert.equal(result.failedRecipients,0);
 assert.equal(maxActive,3);
 assert.equal(calls.length,19);
 assert.equal(attempts.get("user-2:message"),2);
 for(let index=0;index<9;index++){
  assert.deepEqual(activeByUser.get("user-"+index),["message","group_membership"]);
 }
});

test("RealtimeHub serializes per-user events and suppresses duplicate event IDs",async()=>{
 const values=new Map();
 const storage={
  async get(key){return values.get(key)},
  async put(key,value){values.set(key,value)},
  async delete(key){return values.delete(key)},
  async list(options={}){return new Map([...values.entries()].filter(([key])=>key.startsWith(options.prefix||"")) )},
  async transaction(callback){return callback(this)}
 };
 const hub=new RealtimeHub({storage},{});
 const sent=[];
 hub.sessions.set({readyState:1,send(packet){sent.push(JSON.parse(packet));}},{userId:USER_ID});
 const publish=event=>hub.fetch(new Request("https://realtime.internal/publish",{
  method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(event)
 }));
 const first=publish({type:"message",eventId:"group-system:one:message"});
 const second=publish({type:"group_membership",eventId:"group-system:one:membership"});
 await Promise.all([first,second]);
 const duplicate=await publish({type:"message",eventId:"group-system:one:message"});
 const duplicateResult=await duplicate.json();
 assert.deepEqual(sent.map(packet=>packet.type),["message","group_membership"]);
 assert.equal(duplicateResult.duplicate,true);
 assert.equal(duplicateResult.delivered,0);
 assert.equal(sent.length,2);
});

test("RealtimeHub stores realtime events without attempting delivery when the user is offline",async()=>{
 const values=new Map();
 const storage={
  async get(key){return values.get(key)},
  async put(key,value){values.set(key,value)},
  async delete(key){return values.delete(key)},
  async list(options={}){return new Map([...values.entries()].filter(([key])=>key.startsWith(options.prefix||"")) )},
  async transaction(callback){return callback(this)}
 };
 const hub=new RealtimeHub({storage},{});
 const response=await hub.fetch(new Request("https://realtime.internal/publish",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({type:"community_message",eventId:"community-system:offline"})
 }));
 const result=await response.json();
 assert.equal(result.ok,true);
 assert.equal(result.connected,false);
 assert.equal(result.delivered,0);
 assert.equal(values.has("realtime:recent-event-ids"),false,"offline users must not claim event IDs before delivery");
 await hub.fetch(new Request("https://realtime.internal/publish",{
  method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({type:"typing"})
 }));
 assert.equal(values.has("realtime:recent-event-ids"),false,"offline events should not write dedupe state");
});


test("lazy frontend modules preload synchronous cross-feature dependencies",()=>{
  const featureNames=["home","posts","community","settings","chat","notifications","profile","calls"];
  for(const assetRoot of ["./assets/js","./mobile/assets/js"]){
    const loader=fs.readFileSync(new URL(assetRoot+"/kuro-sns-feature-loader.js",import.meta.url),"utf8");
    const dependencyStart=loader.indexOf("const dependencies = ");
    const dependencyOpen=loader.indexOf("{",dependencyStart);
    const dependencyEnd=loader.indexOf("};",dependencyOpen);
    const match=dependencyStart>=0&&dependencyOpen>=0&&dependencyEnd>dependencyOpen?loader.slice(dependencyOpen,dependencyEnd+1):null;
    assert.ok(match,"lazy feature dependency graph must be present for "+assetRoot);
    const dependencies=JSON.parse(match);
    assert.ok(dependencies.posts.includes("home"),"post replies require synchronous home renderers");
    assert.ok(dependencies.community.includes("chat"),"community needs chat DOM and ID helpers");
    assert.ok(dependencies.settings.includes("home"),"settings search and density need home helpers");
    assert.ok(dependencies.notifications.includes("chat"),"notifications update the active chat synchronously");
    assert.ok(dependencies.profile.includes("home"),"profile post cards need synchronous home renderers");
    assert.ok(loader.includes("for (const dependency of dependencies[name] || []) await load(dependency)"),"dependencies must load before the importing feature");
    const core=fs.readFileSync(new URL(assetRoot+"/core.js",import.meta.url),"utf8");
    const notifications=fs.readFileSync(new URL(assetRoot+"/features/notifications.js",import.meta.url),"utf8");
    assert.match(core,/function sendFailureToastMessage\(error\)/,"message error formatting must stay synchronous in core");
    assert.equal(loader.includes('"sendFailureToastMessage":"notifications"'),false,"the synchronous helper must not be proxied back into the async notifications module");
    assert.equal(notifications.includes("export function sendFailureToastMessage"),false,"notifications must not replace the shared synchronous helper");
    assert.doesNotThrow(()=>new Function(core),assetRoot+" core must remain valid classic JavaScript");
  }
});


test("realtime delivery failures are queued with stable IDs and later events stay queued in order",async()=>{
 const calls=[],queued=[];
 const env={
  REALTIME:{
   idFromName:name=>name,
   get:name=>({fetch:async(input,init={})=>{
    calls.push({name,event:JSON.parse(init.body||"{}")});
    return new Response("temporarily unavailable",{status:503});
   }})
  },
  REALTIME_RETRY_QUEUE:{async send(message,options){queued.push({message,options});return{}}}
 };
 const result=await broadcastToRecipients(env,[USER_ID],[
  {type:"message",text:"先のイベント"},
  {type:"group_membership",groupId:"group-1"}
 ],1);
 assert.deepEqual(result,{recipientCount:1,deliveredRecipients:0,queuedRecipients:1,failedRecipients:0});
 assert.equal(calls.length,3,"initial delivery should make three short attempts");
 assert.equal(queued.length,2,"after the first event is queued, later events must also be queued");
 assert.deepEqual(queued.map(item=>item.message.event.type),["message","group_membership"]);
 assert.ok(queued.every(item=>item.message.version===1&&item.message.userId===USER_ID));
 assert.ok(queued.every(item=>typeof item.message.event.eventId==="string"&&item.message.event.eventId.length>0));
 assert.equal(new Set(queued.map(item=>item.message.event.eventId)).size,2);
 assert.ok(queued.every(item=>item.options.contentType==="json"));
});

test("realtime retry queue acknowledges a successful delivery",async()=>{
 let acked=0,retried=0,requestBody=null;
 const message={
  attempts:1,
  body:{version:1,userId:USER_ID,event:{type:"message",eventId:"retry-event-1"}},
  ack(){acked++},
  retry(){retried++}
 };
 const env={REALTIME:{
  idFromName:name=>name,
  get:name=>({fetch:async(input,init={})=>{requestBody=JSON.parse(init.body||"{}");return new Response(JSON.stringify({ok:true,connected:true,delivered:1}),{status:200,headers:{"content-type":"application/json"}});}})
 }};
 const result=await processRealtimeRetryBatch({messages:[message]},env);
 assert.deepEqual(result,{received:1,acknowledged:1,retried:0});
 assert.equal(acked,1);
 assert.equal(retried,0);
 assert.equal(requestBody.eventId,"retry-event-1");
});

test("queued realtime delivery is acknowledged as offline for history catch-up instead of retrying to DLQ",async()=>{
 let acked=0,retried=0,sendAttempts=0;
 const message={
  attempts:4,
  body:{version:1,userId:USER_ID,event:{type:"message",eventId:"queued-then-offline-message",conversationId:"conversation-1",message:{id:"message-1"}}},
  ack(){acked++},
  retry(){retried++}
 };
 const env={REALTIME:{
  idFromName:name=>name,
  get:name=>({fetch:async()=>{
   sendAttempts++;
   return new Response(JSON.stringify({ok:true,connected:false,delivered:0}),{status:200,headers:{"content-type":"application/json"}});
  }})
 }};
 const result=await processRealtimeRetryBatch({messages:[message]},env);
 assert.deepEqual(result,{received:1,acknowledged:1,retried:0,offlineAcknowledged:1});
 assert.equal(sendAttempts,1,"a definite offline acknowledgement does not need more immediate publish attempts");
 assert.equal(acked,1,"the queue entry is acknowledged because durable message history will recover it");
 assert.equal(retried,0,"offline recipients must not consume retry attempts or reach the DLQ");
});

test("offline queue acknowledgements are limited to durable DM and group history events",async()=>{
 let acked=0,retried=0;
 const messages=[
  {attempts:2,body:{userId:USER_ID,event:{type:"message",eventId:"offline-chat-message",conversationId:"conversation-1",message:{id:"message-1"}}},ack(){acked++},retry(){retried++}},
  {attempts:2,body:{userId:USER_ID,event:{type:"message_update",eventId:"offline-chat-edit",conversationId:"conversation-1",action:"edit",messageId:"message-1"}},ack(){acked++},retry(){retried++}},
  {attempts:2,body:{userId:USER_ID,event:{type:"read_receipt",eventId:"offline-chat-read",conversationId:"conversation-1",readerId:USER_ID,messageIds:["message-1"]}},ack(){acked++},retry(){retried++}},
  {attempts:2,body:{userId:USER_ID,event:{type:"group_membership",eventId:"offline-group-membership",groupId:"group-1"}},ack(){acked++},retry(){retried++}}
 ];
 const env={REALTIME:{
  idFromName:name=>name,
  get:name=>({fetch:async()=>new Response(JSON.stringify({ok:true,connected:false,delivered:0}),{status:200,headers:{"content-type":"application/json"}})})
 }};
 const result=await processRealtimeRetryBatch({messages},env);
 assert.deepEqual(result,{received:4,acknowledged:3,retried:1,offlineAcknowledged:3});
 assert.equal(acked,3,"only chat events with durable history fallback should be acknowledged offline");
 assert.equal(retried,1,"non-chat events must remain queued until delivered or dead-lettered");
});

test("realtime retry queue schedules failed delivery with exponential backoff",async()=>{
 let acked=0,retryOptions=null;
 const message={
  attempts:3,
  body:{version:1,userId:USER_ID,event:{type:"community_message",eventId:"retry-event-2"}},
  ack(){acked++},
  retry(options){retryOptions=options}
 };
 const env={REALTIME:{
  idFromName:name=>name,
  get:name=>({fetch:async()=>new Response("unavailable",{status:503})})
 }};
 const result=await processRealtimeRetryBatch({messages:[message]},env);
 assert.deepEqual(result,{received:1,acknowledged:0,retried:1});
 assert.equal(acked,0);
 assert.deepEqual(retryOptions,{delaySeconds:20});
 assert.deepEqual([1,2,3,4,5,6,7,8].map(realtimeRetryDelaySeconds),[5,10,20,40,80,160,300,300]);
});


test("malformed realtime publish acknowledgements are retried instead of treated as offline",async()=>{
 const calls=[],queued=[];
 const env={
  REALTIME:{
   idFromName:name=>name,
   get:name=>({fetch:async()=>{
    calls.push(name);
    return new Response("not-json",{status:200});
   }})
  },
  REALTIME_RETRY_QUEUE:{async send(message,options){queued.push({message,options});return{}}}
 };
 const result=await broadcastToRecipients(env,[USER_ID],{type:"message",eventId:"invalid-ack-event"},1);
 assert.deepEqual(result,{recipientCount:1,deliveredRecipients:0,queuedRecipients:1,failedRecipients:0});
 assert.equal(calls.length,3,"malformed success responses should get the short publish retry policy");
 assert.equal(queued.length,1,"the event should be placed on the retry queue after short retries");
 assert.equal(queued[0].message.event.eventId,"invalid-ack-event","the event ID must remain stable across retries");
 assert.equal(queued[0].message.lastError,"invalid_publish_ack");
});

test("permanent realtime publish errors are not added to the retry queue",async()=>{
 let sendAttempts=0,queueWrites=0;
 const env={
  REALTIME:{
   idFromName:name=>name,
   get:name=>({fetch:async()=>{sendAttempts++;return new Response("invalid event",{status:400});}})
  },
  REALTIME_RETRY_QUEUE:{async send(){queueWrites++}}
 };
 const result=await broadcastToRecipients(env,[USER_ID],{type:"invalid_event"},1);
 assert.equal(result.failedRecipients,1);
 assert.equal(result.queuedRecipients,0);
 assert.equal(sendAttempts,1,"permanent 4xx responses should not be retried");
 assert.equal(queueWrites,0);
});


test("realtime delivered and offline outcomes emit sampled structured logs",async t=>{
 const originalInfo=console.info,logs=[];
 console.info=(...args)=>logs.push(args);
 t.after(()=>{console.info=originalInfo});
 const sampledEventId=Array.from({length:1000},(_,index)=>"sample-"+index).find(value=>{
  let hash=2166136261;
  for(let index=0;index<value.length;index++){hash^=value.charCodeAt(index);hash=Math.imul(hash,16777619);}
  return((hash>>>0)%10)===0;
 });
 assert.ok(sampledEventId,"test event should fall into the deterministic 10% sample");
 const makeEnv=connected=>({REALTIME:{
  idFromName:name=>name,
  get:name=>({fetch:async()=>new Response(JSON.stringify({
   ok:true,connected,delivered:connected?1:0
  }),{status:200,headers:{"content-type":"application/json"}})})
 }});
 await broadcastToRecipients(makeEnv(true),[USER_ID],{type:"message",eventId:sampledEventId},1);
 assert.ok(logs.some(args=>String(args[0]).includes("realtime delivery delivered")));
 logs.length=0;
 await broadcastToRecipients(makeEnv(false),[USER_ID],{type:"message",eventId:sampledEventId},1);
 assert.ok(logs.some(args=>String(args[0]).includes("realtime delivery offline")));
});

test("offline realtime recipients are not treated as delivery failures or queued",async()=>{
 let sendAttempts=0,queueWrites=0;
 const env={
  REALTIME:{
   idFromName:name=>name,
   get:name=>({fetch:async()=>{
    sendAttempts++;
    return new Response(JSON.stringify({ok:true,connected:false,delivered:0}),{status:200,headers:{"content-type":"application/json"}});
   }})
  },
  REALTIME_RETRY_QUEUE:{async send(){queueWrites++}}
 };
 const result=await broadcastToRecipients(env,[USER_ID],[
  {type:"message",eventId:"offline-message"},
  {type:"message_update",eventId:"offline-message-update"}
 ],1);
 assert.deepEqual(result,{recipientCount:1,deliveredRecipients:0,queuedRecipients:0,offlineRecipients:1,failedRecipients:0});
 assert.equal(sendAttempts,1,"later events for an offline recipient are not redundantly published");
 assert.equal(queueWrites,0,"offline messages are recovered from persisted changes on reconnect");
});

test("home post deletion prunes every feed cache and cached reply descendants without reloading",()=>{
 const homeSource=fs.readFileSync(new URL("./assets/js/features/home.js",import.meta.url),"utf8");
 const start=homeSource.indexOf("export function removeDeletedPostFromCaches(");
 const end=homeSource.indexOf("export function renderCachedFeed(",start);
 assert.ok(start>=0&&end>start,"deletion cache helper should be present");
 const helperSource=homeSource.slice(start,end).replace("export function","function");
 const root={id:"root-1",replies:3};
 const reply={id:"reply-1",parent:"root-1",postId:"root-1"};
 const nestedReply={id:"reply-2",parent:"reply-1",postId:"reply-1"};
 const quoted={id:"quoted-1",quotedPost:{id:"root-1"}};
 const feedCache=new Map([
  ["recommended::",{items:[root,quoted]}],
  ["following::",{items:[{id:"root-1"},{id:"following-2"}]}],
  ["latest::",{items:[{id:"root-1"}]}],
  ["popular::",{items:[{id:"popular-1"}]}],
  ["saved::",{items:[{id:"root-1"}]}]
 ]);
 const postCache=new Map([
  ["root-1",root],["reply-1",reply],["reply-2",nestedReply],["quoted-1",quoted]
 ]);
 const empty={style:{},textContent:""};
 const removedVirtualKeys=[];
 const context=vm.createContext({
  window:{KuroPostCache:postCache},
  feedViewCache:feedCache,
  feedRequestId:10,
  feedVirtualizer:{remove(keys){removedVirtualKeys.push([...keys].map(String))}},
  removedVirtualKeys,
  feed:{tab:"latest"},
  feedEmptyMessage:()=>"投稿がありません。",
  document:{querySelectorAll:()=>[]},
  $:selector=>selector==="#posts"?{children:[{}]}:selector==="#empty"?empty:null
 });
 vm.runInContext(helperSource+"\nremoveDeletedPostFromCaches",context);
 const remove=context.removeDeletedPostFromCaches;
 const removed=remove("root-1");
 assert.deepEqual([...removed].sort(),["reply-1","reply-2","root-1"]);
 assert.deepEqual(context.removedVirtualKeys[0].sort(),["reply-1","reply-2","root-1"],
  "the virtualized feed must remove the deleted post and descendants");
 for(const entry of feedCache.values())assert.equal(entry.items.some(item=>["root-1","reply-1","reply-2"].includes(String(item.id))),false);
 assert.equal(postCache.has("root-1"),false);
 assert.equal(postCache.has("reply-1"),false);
 assert.equal(postCache.has("reply-2"),false);
 assert.equal(quoted.quotedPost,null);
 assert.equal(quoted.quoteUnavailable,true);
 assert.equal(context.feedRequestId,11,"in-flight feed requests must be invalidated");

 const parent={id:"parent-1",replies:3};
 const child={id:"child-1",parent:"parent-1"};
 const grandchild={id:"grandchild-1",parent:"child-1"};
 const secondCache=new Map([["feed",{items:[parent]}]]);
 const secondPosts=new Map([["parent-1",parent],["child-1",child],["grandchild-1",grandchild]]);
 const removedReplyVirtualKeys=[];
 const secondContext=vm.createContext({
  window:{KuroPostCache:secondPosts},feedViewCache:secondCache,feedRequestId:1,
  feedVirtualizer:{remove(keys){removedReplyVirtualKeys.push([...keys].map(String))}},
  removedReplyVirtualKeys,feed:{tab:"latest"},
  feedEmptyMessage:()=>"投稿がありません。",document:{querySelectorAll:()=>[]},
  $:selector=>selector==="#posts"?{children:[{}]}:selector==="#empty"?{style:{},textContent:""}:null
 });
 vm.runInNewContext(helperSource+"\nremoveDeletedPostFromCaches",secondContext);
 const removedReply=secondContext.removeDeletedPostFromCaches("child-1");
 assert.deepEqual([...removedReply].sort(),["child-1","grandchild-1"]);
 assert.deepEqual(secondContext.removedReplyVirtualKeys[0].sort(),["child-1","grandchild-1"],
  "the virtualized feed must remove deleted reply descendants");
 assert.equal(secondPosts.has("child-1"),false);
 assert.equal(secondPosts.has("grandchild-1"),false);
 assert.equal(parent.replies,2,"deleting a reply decrements its cached parent's reply count once");
});

test("home post delete handler updates caches instead of calling loadFeed after deletion",()=>{
 const homeSource=fs.readFileSync(new URL("./assets/js/features/home.js",import.meta.url),"utf8");
 const match=homeSource.match(/const del=h\('button','del','削除'\);[\s\S]*?tools\.appendChild\(del\);/);
 assert.ok(match,"post delete handler should be present");
 assert.match(match[0],/await API\.deletePost\(p\.id\);removeDeletedPostFromCaches\(p\.id\)/);
 assert.doesNotMatch(match[0],/loadFeed\(/);
});

test("realtime reconnect catch-up is limited to three pages and resumes the persisted cursor on desktop and mobile",async()=>{
 for(const assetRoot of ["./assets/js","./mobile/assets/js"]){
  const core=fs.readFileSync(new URL(assetRoot+"/core.js",import.meta.url),"utf8");
  const start=core.indexOf("function cursorTime(value){");
  const end=core.indexOf("async function syncActiveData(options={}){",start);
  assert.ok(start>=0&&end>start,"realtime catch-up helpers must be present in "+assetRoot);
  const source=core.slice(start,end);
  assert.match(source,/const REALTIME_CATCHUP_MAX_PAGES = 3/);
  for(const type of ["feed","chat","community","notifications"]){
   assert.ok(source.includes("type:'"+type+"'"),assetRoot+" should retain a cursor for "+type);
  }
  assert.doesNotMatch(source,/page<20/,"reconnect recovery must not retain the old twenty-page loop");

  const storage=new Map();
  const localStorage={
   getItem:key=>storage.has(key)?storage.get(key):null,
   setItem:(key,value)=>storage.set(key,String(value)),
   removeItem:key=>storage.delete(key)
  };
  const responses=[
   {items:[{id:"post-1"}],next:{after:"101",afterId:"post-1"}},
   {items:[{id:"post-2"}],next:{after:"102",afterId:"post-2"}},
   {items:[{id:"post-3"}],next:{after:"103",afterId:"post-3"}},
   {items:[{id:"post-4"}],next:{after:"104",afterId:"post-4"}},
   {items:[{id:"post-5"}],next:null}
  ];
  const calls=[],inserted=[];
  const makeContext=()=>{
   const context=vm.createContext({
    window:{localStorage},
    ME:{id:USER_ID},
    REMOTE:true,
    feed:{tab:"latest",q:"",tag:""},
    feedViewCache:new Map([["latest::",{items:[{id:"seed",ts:"100"}]}]]),
    feedCacheKey:()=>"latest::",
    $:selector=>selector==="#view-home"?{classList:{contains:()=>true}}:null,
    API:{feed:async options=>{
     calls.push({...options});
     const response=responses.shift();
     if(!response)throw new Error("Unexpected extra page request");
     return response;
    }},
    insertRealtimePost:post=>inserted.push(post),
    loadFeed:async()=>{throw new Error("Catch-up should continue from the stored cursor, not reload the feed")}
   });
   vm.runInContext(source+"\nthis.syncFeedForTest=syncNewFeedPosts;",context);
   return context;
  };

  const first=makeContext();
  await first.syncFeedForTest();
  assert.equal(calls.length,3,assetRoot+" should stop the first recovery batch after three pages");
  assert.equal(inserted.length,3);
  assert.equal(storage.size,1,"the next-page cursor must be persisted after the initial batch");
  const saved=JSON.parse([...storage.values()][0]);
  assert.equal(saved.cursor.after,"103");
  assert.equal(saved.cursor.afterId,"post-3");

  const afterReload=makeContext();
  await afterReload.syncFeedForTest();
  assert.equal(calls.length,5,"the next recovery should fetch only the remaining two pages");
  assert.equal(inserted.length,5);
  assert.deepEqual(calls.map(call=>call.after),["100","101","102","103","104"]);
  assert.equal(storage.size,0,"the persisted cursor must be cleared only after the backlog is fully recovered");
 }
});

test("PWA service workers cache only the app shell and explicitly allowlisted static assets",async()=>{
 const fixtures=[
  {script:"./sw.js",prefix:"kuro-sns-shell-",appPath:"/"},
  {script:"./mobile/mobile-sw.js",prefix:"kuro-sns-mobile-shell-",appPath:"/mobile/"}
 ];
 for(const fixture of fixtures){
  const source=fs.readFileSync(new URL(fixture.script,import.meta.url),"utf8");
  const coreAsset=source.match(/["']([^"']*\/assets\/js\/core\.js\?v=[^"']+)["']/);
  assert.ok(coreAsset,fixture.script+" must precache the current startup JavaScript");
  fixture.staticPath=coreAsset[1];
  const listeners=new Map(),stores=new Map([ [fixture.prefix+"old",new Map()],["unrelated-cache",new Map()] ]);
  const origin="https://kurosns.example";
  const absolute=value=>new URL(typeof value==="string"?value:value.url,origin).href;
  const caches={
   async open(name){
    if(!stores.has(name))stores.set(name,new Map());
    const entries=stores.get(name);
    return{
     async match(request){return entries.get(absolute(request))||null},
     async put(request,response){entries.set(absolute(request),response.clone())}
    };
   },
   async keys(){return [...stores.keys()]},
   async delete(name){return stores.delete(name)}
  };
  let offline=false,skipWaiting=0,claimed=0;
  const fakeFetch=async input=>{
   const url=absolute(input),pathname=new URL(url).pathname;
   if(offline&&pathname===fixture.appPath)throw new Error("offline");
   return new Response("cached:"+url,{status:200,headers:{"Content-Type":pathname.endsWith(".js")?"text/javascript":"text/html"}});
  };
  const self={
   location:{origin},
   addEventListener(type,listener){listeners.set(type,listener)},
   async skipWaiting(){skipWaiting++},
   clients:{async claim(){claimed++}}
  };
  vm.runInNewContext(source,{self,caches,fetch:fakeFetch,Request,Response,URL,Headers,console});
  let installPromise;
  listeners.get("install")({waitUntil(promise){installPromise=promise}});
  await installPromise;
  const cacheName=[...stores.keys()].find(name=>name.startsWith(fixture.prefix)&&name!==fixture.prefix+"old");
  assert.ok(cacheName,fixture.script+" should create a versioned cache");
  const entries=stores.get(cacheName);
  assert.ok(entries.has(origin+fixture.appPath),"the HTML shell must be cached");
  assert.ok(entries.has(origin+fixture.staticPath),"startup JavaScript must be cached");
  assert.equal([...entries.keys()].some(key=>new URL(key).pathname.startsWith("/api/")),false,"API responses must never be precached");
  assert.equal([...entries.keys()].some(key=>new URL(key).pathname.includes("/uploads/")),false,"user-uploaded media must not be precached");
  assert.equal(skipWaiting,1);

  let activatePromise;
  listeners.get("activate")({waitUntil(promise){activatePromise=promise}});
  await activatePromise;
  assert.equal(stores.has(fixture.prefix+"old"),false,"old versions of this app cache must be deleted");
  assert.equal(stores.has("unrelated-cache"),true,"other applications' caches must be preserved");
  assert.equal(claimed,1);

  let intercepted=false;
  listeners.get("fetch")({request:new Request(origin+"/api/posts"),respondWith(){intercepted=true}});
  assert.equal(intercepted,false,"personal API data must bypass the service worker cache");
  listeners.get("fetch")({request:new Request(origin+"/uploads/private-photo.jpg"),respondWith(){intercepted=true}});
  assert.equal(intercepted,false,"uploaded images must bypass the service worker cache");
  listeners.get("fetch")({request:new Request(origin+fixture.staticPath),respondWith(){intercepted=true}});
  assert.equal(intercepted,true,"allowlisted app assets must use the static cache");

  offline=true;
  let navigationPromise;
  listeners.get("fetch")({
   request:{method:"GET",url:origin+fixture.appPath,mode:"navigate",headers:new Headers()},
   respondWith(promise){navigationPromise=promise}
  });
  const fallback=await navigationPromise;
  assert.equal(await fallback.text(),"cached:"+origin+fixture.appPath,"offline navigation must fall back to the cached app shell");
 }
 const desktopCore=fs.readFileSync(new URL("./assets/js/core.js",import.meta.url),"utf8");
 assert.match(desktopCore,/navigator\.serviceWorker\.register\(["']\/sw\.js["']/,"desktop PWA caching must register without enabling push notifications");
 const mobileWorker=fs.readFileSync(new URL("./mobile/mobile-sw.js",import.meta.url),"utf8");
 assert.doesNotMatch(mobileWorker,/pathname\.startsWith\(APP_PATH\)/,"mobile cache must not capture every URL beneath /mobile/");
 assert.doesNotMatch(mobileWorker,/staticDependency/,"arbitrary CDN scripts, styles, and fonts must not be cached");
});


test("desktop and mobile forward dialogs support recent multi-selection and lazy community channels",()=>{
 const sources=["assets/js/core.js","mobile/assets/js/core.js"].map(path=>fs.readFileSync(new URL("./"+path,import.meta.url),"utf8"));
 const forwardSources=sources.map(source=>{
  const start=source.indexOf("async function openForwardDialog(message,source){");
  const end=source.indexOf("const pendingCommunitySends=new Map();",start);
  assert.ok(start>=0&&end>start,"forward dialog must be defined");
  return source.slice(start,end);
 });
 assert.equal(forwardSources[0],forwardSources[1],"desktop and mobile forward logic must remain in sync");
 const forward=forwardSources[0];
 assert.match(forward,/visibleCount:10/,"initial forward destinations must be limited");
 assert.match(forward,/selected:new Map\(\)/,"multiple destinations must be selectable");
 assert.match(forward,/kuro-sns-forward-recents-v1/,"recent destinations must be remembered");
 assert.match(forward,/trigger\.onclick=async\(\)=>/,"community channels must load when the community is expanded");
 assert.match(forward,/API\.channels\(target\.id\)/);
 assert.doesNotMatch(forward,/for\(const community of communities\)/,"opening the dialog must not load every community's channels");
 assert.match(forward,/channelQuery=communityMatchesQuery\?'':query/,"community and channel names must both be searchable");
 assert.match(forward,/失敗した相手だけ再試行/,"partial failures must be retryable without resending successes");
 assert.match(forward,/Math\.min\(4,jobs\.length\)/,"multi-destination sends must have bounded concurrency");
 assert.match(forward,/closeOnBackdrop/,"backdrop close must restore dialog styles");
 assert.match(forward,/closeOnEscape/,"Escape close must restore dialog styles");
 assert.match(forward,/style\.minHeight='35px'/,"destination rows must use compact list heights");
 assert.match(forward,/rowElement\.style\.flexDirection='row'/,"destination labels must override modal's vertical label layout");
 assert.match(forward,/communityName\.style\.textOverflow='ellipsis'/,"long community names must not overflow destination rows");
 assert.match(forward,/style\.width='23px'/,"destination icons must be compact");
 assert.match(forward,/min\(500px,94vw\)/,"desktop dialog width must stay compact");
 assert.doesNotMatch(forward,/h\(['"](div|small|p)['"],['"]hint['"]/,"the list must not inherit large empty-state hint padding");
});

test("chat read receipts aggregate counts and load reader profiles only on demand",()=>{
 const worker=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
 assert.match(worker,/SELECT COUNT\(\*\) AS count FROM group_members WHERE group_id=\? AND left_at IS NULL/);
 assert.match(worker,/SELECT rr\.message_id,COUNT\(\*\) AS count FROM group_read_receipts/);
 assert.match(worker,/const ownMessageIds=!direct\?page\.filter\(row=>String\(row\.sender_id\)===String\(u\.id\)\)/);
 assert.match(worker,/SELECT COUNT\(\*\) AS count FROM community_members WHERE community_id=\?/);
 assert.match(worker,/SELECT message_id,COUNT\(\*\) AS count FROM community_message_reads/);
 assert.ok(worker.includes("messages") && worker.includes("readers"),"reader-list routes must be present");
 assert.doesNotMatch(worker,/readTotalMembers|readByMap|readerProfiles=await getSupabaseProfiles/);
 assert.match(worker,/自分が送信したメッセージの既読一覧だけ取得できます/);
});

test("chat and community history keep the rendered DOM window bounded",()=>{
 for(const root of ["./assets/js","./mobile/assets/js"]){
  const chat=fs.readFileSync(new URL(root+"/features/chat.js",import.meta.url),"utf8");
  assert.match(chat,/chatMessageDisplayCount=100/);
  assert.match(chat,/for\(let index=start;index<end;index\+\+\)/);
  assert.match(chat,/さらに過去のメッセージを表示/);
  const core=fs.readFileSync(new URL(root+"/core.js",import.meta.url),"utf8");
  assert.match(core,/function renderCommunityMessageWindow\(/);
  assert.match(core,/for\(let index=start;index<end;index\+\+\)/);
  assert.match(core,/chatMessagesCache=\[\];chatMessageNext=null/);
 }
 const mobileCore=fs.readFileSync(new URL("./mobile/assets/js/core.js",import.meta.url),"utf8");
 assert.match(mobileCore,/const MOBILE_CHAT_MAX_MESSAGES=600/);
 assert.match(mobileCore,/records\.slice\(12\)/);
});

test("frontend caches use bounded LRU limits and cap retained feed pages",()=>{
 for(const root of ["./assets/js","./mobile/assets/js"]){
  const core=fs.readFileSync(new URL(root+"/core.js",import.meta.url),"utf8");
  assert.match(core,/const feedViewCache=createBoundedLruMap\(12\)/);
  assert.match(core,/const navigationLoads=createBoundedLruMap\(32\)/);
  assert.match(core,/const communityMessageSeenIds=createBoundedLruMap\(160\)/);
  assert.match(core,/function clearUserScopedRuntimeCaches\(\)/);
  const home=fs.readFileSync(new URL(root+"/features/home.js",import.meta.url),"utf8");
  assert.match(home,/slice\(0,200\)/);
 }
 const desktop=fs.readFileSync(new URL("./assets/js/core.js",import.meta.url),"utf8");
 assert.match(desktop,/const channelMessagesCache=createBoundedLruMap\(6\)/);
});


test("GET /notifications returns a server-authoritative unread count on request",async t=>{
 mockSupabaseProfiles(t);
 let countQuerySeen=false;
 const socialDb=new FakeD1({
  allRows:[],
  firstValue:sql=>{
   if(sql.includes("SELECT COUNT(*) AS count FROM notifications")){
    countQuerySeen=true;
    return{count:47};
   }
   return null;
  }
 });
 const response=await worker.fetch(new Request("https://example.test/api/notifications?limit=20&includeUnreadCount=1",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:socialDb});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.deepEqual(data.items,[]);
 assert.equal(data.unreadCount,47);
 assert.equal(countQuerySeen,true,"unread badge must use COUNT(*) rather than first-page length");
});

test("desktop and mobile recover notifications on every reconnect and continue beyond three pages",()=>{
 for(const assetRoot of ["./assets/js","./mobile/assets/js"]){
  const core=fs.readFileSync(new URL(assetRoot+"/core.js",import.meta.url),"utf8");
  assert.match(core,/notificationCatchupPromise/);
  assert.match(core,/if\(result&&result\.hasMore\)scheduleNotificationCatchup\(\)/);
  assert.match(core,/items\.forEach\(notification=>appendRealtimeNotification\(notification,false\)\)/,
   "catch-up items are already included in the authoritative unread count");
  assert.match(core,/Realtime notification catch-up failed/);
  assert.match(core,/Realtime notification catch-up continuation failed/);
  const activeSyncStart=core.indexOf("async function syncActiveData(options={}){");
  const activeSyncEnd=core.indexOf("function startLiveSync(){",activeSyncStart);
  assert.ok(activeSyncStart>=0&&activeSyncEnd>activeSyncStart);
  const activeSync=core.slice(activeSyncStart,activeSyncEnd);
  assert.doesNotMatch(activeSync,/else if\(view==='notif'\)jobs\.push\(syncNewNotifications\(\)\)/,
   "notification recovery must not depend on the active view");
  const hooks=(core.match(/syncNewNotifications\(\)\.catch\(error=>console\.warn\('Realtime notification catch-up failed:'/g)||[]).length;
  assert.ok(hooks>=2,"socket open and visible resume recover notifications");
  const feature=fs.readFileSync(new URL(assetRoot+"/features/notifications.js",import.meta.url),"utf8");
  const start=feature.indexOf("export async function markChatNotificationsRead(");
  const end=feature.indexOf("export function scheduleChatNotificationAutoRead(",start);
  assert.ok(start>=0&&end>start);
  const block=feature.slice(start,end);
  assert.match(block,/API\.markChannelNotificationsRead/);
  assert.match(block,/API\.markConversationNotificationsRead/);
  assert.doesNotMatch(block,/API\.notifsSummary\(|API\.notifs\(/);
 }
});

test("KURO SNS Bot platform uses dedicated identities, hashed tokens, signed webhooks and review-gated public listing",()=>{
 const workerSource=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
 const migration=fs.readFileSync(new URL("./cloudflare/migrations/social/0015_bot_platform.sql",import.meta.url),"utf8");
 const portal=fs.readFileSync(new URL("./bots/bots.js",import.meta.url),"utf8");
 const portalHtml=fs.readFileSync(new URL("./bots/index.html",import.meta.url),"utf8");
 for(const table of ["bots","bot_tokens","bot_installations","bot_commands","bot_webhooks","bot_api_rate_limits"]){
  assert.match(migration,new RegExp("CREATE TABLE IF NOT EXISTS "+table+"\\b"),table+" migration");
 }
 assert.match(migration,/token_hash TEXT NOT NULL UNIQUE/,"Bot tokens must only be stored as hashes");
 assert.match(workerSource,/Authorization: Bot|kurobot_/,"external Bot token authentication exists");
 assert.match(workerSource,/botSha256Hex\(token\)/,"Bot token lookup hashes the supplied token");
 assert.match(workerSource,/BOT_WEBHOOK_ENCRYPTION_KEY/,"Webhook secrets require an encryption key");
 assert.match(workerSource,/x-kuro-bot-signature/,"webhooks carry HMAC signatures");
 assert.match(workerSource,/visibility='public' AND status='approved'/,"only approved public Bots enter the directory");
 assert.match(workerSource,/command\.invoked/,"registered slash commands generate invocation events");
 assert.match(workerSource,/publicInstallRequest/,"approved public Bots can be installed by other community admins");
 assert.match(portal,/createForm/,"Bot creation form is wired");
 assert.match(portalHtml,/Bot Developer Portal/);
 assert.match(portalHtml,/公開審査/);
 for(const path of ["index.html","mobile/index.html"]){
  const html=fs.readFileSync(new URL("./"+path,import.meta.url),"utf8");
  assert.match(html,/href="\/bots\/"/,path+" links to the Bot Portal");
 }
 for(const path of ["assets/js/features/community.js","mobile/assets/js/features/community.js"]){
  const feature=fs.readFileSync(new URL("./"+path,import.meta.url),"utf8");
  assert.match(feature,/community-bot-badge/,path+" renders the Bot marker");
 }
});

test("manual Cloudinary media deletion queues and deletes the asset immediately",async t=>{
 const publicId="kurosns/user-media-30d/manual-delete";
 const asset={asset_key:"image:"+publicId,public_id:publicId,resource_type:"image"};
 const socialDb=new FakeD1({
  allRows:sql=>sql.includes("FROM kurosns_media_retention_queue")?[asset]:[],
  firstValue:sql=>sql.includes("COUNT(*)")?{total:0}:null
 });
 const dbs={DB_SOCIAL:socialDb,DB_POSTS:new FakeD1(),DB_DM:new FakeD1(),DB_GROUP:new FakeD1(),DB_COMMUNITY:new FakeD1(),
  CLOUDINARY_CLOUD_NAME:"obh7ipic",CLOUDINARY_API_KEY:"test-api-key",CLOUDINARY_API_SECRET:"test-api-secret"};
 const originalFetch=globalThis.fetch,calls=[];
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  calls.push({url,init});
  return jsonResponse({deleted:{[publicId]:"deleted"}});
 };
 t.after(()=>{globalThis.fetch=originalFetch});
 const result=await deleteCloudinaryMediaAfterContentRemoval(dbs,
  JSON.stringify([{url:"https://res.cloudinary.com/obh7ipic/image/upload/v1797648000/"+publicId+".png",type:"image"}]),
  "manual-delete"
 );
 assert.equal(result.queued,1);
 assert.equal(result.deleted,1);
 assert.equal(calls.length,1);
 assert.equal(calls[0].init.method,"DELETE");
 const form=new URLSearchParams(String(calls[0].init.body||""));
 assert.deepEqual(form.getAll("public_ids[]"),[publicId]);
 const insert=socialDb.calls.find(call=>call.sql.includes("INSERT INTO kurosns_media_retention_queue"));
 assert.ok(insert);
 assert.equal(insert.args[1],publicId);
 assert.equal(insert.args[5],"manual-delete");
});

test("manual Cloudinary media deletion keeps assets referenced by a Bot profile",async t=>{
 const publicId="kurosns/user-media-30d/bot-profile";
 const socialDb=new FakeD1({firstValue:sql=>sql.includes("FROM bots WHERE icon_url LIKE")?{found:1}:null});
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async()=>{throw new Error("Cloudinary must not be called for Bot profile media")};
 t.after(()=>{globalThis.fetch=originalFetch});
 const result=await deleteCloudinaryMediaAfterContentRemoval({
  DB_SOCIAL:socialDb,DB_POSTS:new FakeD1(),DB_DM:new FakeD1(),DB_GROUP:new FakeD1(),DB_COMMUNITY:new FakeD1(),
  CLOUDINARY_CLOUD_NAME:"obh7ipic",CLOUDINARY_API_KEY:"test-api-key",CLOUDINARY_API_SECRET:"test-api-secret"
 },["https://res.cloudinary.com/obh7ipic/image/upload/v1797648000/"+publicId+".png"],"manual-delete");
 assert.equal(result.queued,0);
 assert.equal(result.retained,1);
 assert.equal(socialDb.calls.some(call=>call.sql.includes("INSERT INTO kurosns_media_retention_queue")),false);
});

test("manual Cloudinary media deletion keeps assets still referenced by another post",async t=>{
 const publicId="kurosns/user-media-30d/shared-media";
 const socialDb=new FakeD1();
 const postsDb=new FakeD1({firstValue:sql=>sql.includes("FROM posts WHERE media_json LIKE")?{found:1}:null});
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async()=>{throw new Error("Cloudinary must not be called for shared media")};
 t.after(()=>{globalThis.fetch=originalFetch});
 const result=await deleteCloudinaryMediaAfterContentRemoval({
  DB_SOCIAL:socialDb,DB_POSTS:postsDb,DB_DM:new FakeD1(),DB_GROUP:new FakeD1(),DB_COMMUNITY:new FakeD1(),
  CLOUDINARY_CLOUD_NAME:"obh7ipic",CLOUDINARY_API_KEY:"test-api-key",CLOUDINARY_API_SECRET:"test-api-secret"
 },["https://res.cloudinary.com/obh7ipic/image/upload/v1797648000/"+publicId+".png"],"manual-delete");
 assert.equal(result.queued,0);
 assert.equal(result.retained,1);
 assert.equal(socialDb.calls.some(call=>call.sql.includes("INSERT INTO kurosns_media_retention_queue")),false);
});


test("post timeline metrics are fetched in page-sized aggregates, not per-post queries",()=>{
 const source=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
 const start=source.indexOf('if(p==="/posts"&&m==="GET"){');
 const end=source.indexOf('if(p==="/posts"&&m==="POST"){',start);
 assert.ok(start>=0&&end>start,"post GET route must be present");
 const route=source.slice(start,end);
 assert.match(route,/GROUP BY post_id/);
 assert.match(route,/GROUP BY parent_id/);
 assert.match(route,/post_bookmarks WHERE user_id=\? AND post_id IN/);
 assert.doesNotMatch(route,/const repostCount=await first/);
 assert.doesNotMatch(route,/SELECT COUNT\(\*\) AS n FROM post_reposts WHERE post_id=\?/);
});

test("DM and group unread/read receipt queries use last-read checkpoints",()=>{
 const source=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
 assert.ok(source.includes("dm.created_at>COALESCE(p.last_read_at,0)"),"DM unread count must use the participant read marker");
 assert.ok(source.includes("gm.created_at>COALESCE(m.last_read_at,0)"),"group unread count must use the member read marker");
 assert.ok(source.includes("created_at>=? AND created_at<=?"),"read receipt inserts must be bounded to the unread time window");
 assert.ok(source.includes("m.created_at>=? AND m.created_at<=?"),"read receipt broadcasts must only load newly-read message IDs");
 assert.doesNotMatch(source,/direct_read_receipts rr WHERE rr.message_id=dm\.id AND rr\.user_id=p\.user_id/);
});


// ---------------------------------------------------------------------------
// Issue #44: chat edit / delete / reaction regression tests (DM + group)
// A small stateful D1 stand-in is used so that the tests assert on observable
// results (stored rows, history API output, change log, realtime packets)
// instead of only on the SQL text.
// ---------------------------------------------------------------------------
const OTHER_ID="33333333-3333-4333-8333-333333333333";
class ChatStateD1 {
 constructor(kind){
  this.kind=kind;
  this.names=kind==="group"
   ?{msg:"group_messages",scope:"group_id",mem:"group_members",react:"group_reactions"}
   :{msg:"direct_messages",scope:"conversation_id",mem:"direct_participants",react:"direct_reactions"};
  this.messages=new Map();this.members=new Map();this.reactions=[];this.changes=[];this.writes=[];this.tick=1000;
  this.failNextFirst=0;this.failNextAll=0;
 }
 addMember(cid,uid,{left=false}={}){this.members.set(cid+":"+uid,{cid,uid,left});return this;}
 addMessage(cid,mid,sender,body){this.messages.set(mid,{id:mid,cid,sender_id:sender,body,media_json:"[]",payload:"{}",reply_to:null,created_at:this.tick++,edited_at:null,deleted_at:null});return this;}
 isMember(cid,uid){const m=this.members.get(cid+":"+uid);return !!m&&!m.left;}
 liveMessage(mid,cid){const m=this.messages.get(String(mid));return m&&m.cid===String(cid)&&m.deleted_at==null?m:null;}
 reactionMap(mid){const out={};for(const r of this.reactions.filter(r=>r.message_id===mid)){(out[r.reaction]??=[]).push(r.user_id);}return out;}
 prepare(sql){
  const db=this,n=this.names;
  return {bind(...args){return{
   run:async()=>{
    if(sql.startsWith("CREATE "))return{success:true};
    if(sql.includes("INTO kuro_chat_message_changes")){
     if(!db.changes.some(c=>c.event_id===args[0]))db.changes.push({event_id:args[0],conversation_id:args[1],message_id:args[2],actor_id:args[3],action:args[4],payload_json:args[5],created_at:args[6]});
     return{success:true};
    }
    db.writes.push({sql,args});
    if(sql.startsWith("INSERT INTO "+n.msg+"(")){
     const [id,cid,sender_id,body,media_json,reply_to,payload,created_at]=args;
     db.messages.set(String(id),{id:String(id),cid:String(cid),sender_id:String(sender_id),body,media_json,reply_to,payload,created_at,edited_at:null,deleted_at:null});
    }else if(sql.startsWith("UPDATE "+n.msg+" SET body=?,edited_at=?")){const m=db.messages.get(args[2]);if(m){m.body=args[0];m.edited_at=args[1];}}
    else if(sql.startsWith("UPDATE "+n.msg+" SET deleted_at=?")){const m=db.messages.get(args[1]);if(m)m.deleted_at=args[0];}
    else if(sql.startsWith("INSERT INTO "+n.react)){
     if(!db.reactions.some(r=>r.message_id===args[0]&&r.user_id===args[1]&&r.reaction===args[2]))db.reactions.push({message_id:args[0],user_id:args[1],reaction:args[2],created_at:args[3]});
    }else if(sql.startsWith("DELETE FROM "+n.react)){
     db.reactions=db.reactions.filter(r=>!(r.message_id===args[0]&&r.user_id===args[1]&&r.reaction===args[2]));
    }
    return{success:true};
   },
   first:async()=>{
    if(db.failNextFirst>0){db.failNextFirst--;throw new Error("D1_ERROR: internal error; reference = test-first");}
    if(sql.startsWith("SELECT id,sender_id,body,media_json,payload,created_at FROM "+n.msg)){
     const m=db.liveMessage(args[0],args[1]);
     return m?{id:m.id,sender_id:m.sender_id,body:m.body,media_json:m.media_json,payload:m.payload,created_at:m.created_at}:null;
    }
    if(sql.startsWith("SELECT sender_id FROM "+n.msg)||sql.startsWith("SELECT sender_id,media_json FROM "+n.msg)){const m=db.liveMessage(args[0],args[1]);return m?{sender_id:m.sender_id,media_json:m.media_json}:null;}
    if(sql.startsWith("SELECT 1 FROM "+n.mem))return db.isMember(String(args[0]),String(args[1]))?{ok:1}:null;
    if(sql.startsWith("SELECT 1 FROM "+n.react))return db.reactions.some(r=>r.message_id===args[0]&&r.user_id===args[1]&&r.reaction===args[2])?{ok:1}:null;
    if(sql.startsWith("SELECT COUNT(*) AS count FROM group_members"))return{count:[...db.members.values()].filter(m=>m.cid===args[0]&&!m.left).length};
    return null;
   },
   all:async()=>{
    if(db.failNextAll>0){db.failNextAll--;throw new Error("D1_ERROR: internal error; reference = test-all");}
    let results=[];
    if(sql.startsWith("SELECT user_id,reaction FROM "+n.react)){results=db.reactions.filter(r=>r.message_id===args[0]).map(r=>({user_id:r.user_id,reaction:r.reaction}));}
    else if(sql.startsWith("SELECT user_id FROM "+n.mem)){results=[...db.members.values()].filter(m=>m.cid===args[0]&&m.uid!==args[1]&&!m.left).map(m=>({user_id:m.uid}));}
    else if(sql.startsWith("SELECT message_id,user_id,reaction FROM "+n.react)){results=db.reactions.filter(r=>args.includes(r.message_id));}
    else if(sql.includes("FROM "+n.msg+" m WHERE")){
     const cid=args[1],limit=args[args.length-1];
     results=[...db.messages.values()].filter(m=>m.cid===cid&&(!sql.includes("deleted_at IS NULL")||m.deleted_at==null)).sort((a,b)=>b.created_at-a.created_at).slice(0,limit).map(m=>({...m,read_at:null,pinned:0}));
    }else if(sql.startsWith("SELECT event_id,payload_json,created_at FROM kuro_chat_message_changes")){
     const [cid,after,,afterId,limit]=args;
     results=db.changes.filter(c=>c.conversation_id===cid&&(c.created_at>after||(c.created_at===after&&c.event_id>afterId)))
      .sort((a,b)=>a.created_at-b.created_at||(a.event_id<b.event_id?-1:1)).slice(0,limit).map(c=>({event_id:c.event_id,payload_json:c.payload_json,created_at:c.created_at}));
    }
    return{results};
   }
  }}};
 }
}

function chatRegressionEnv({realtime=false}={}){
 const DM="dm-conv-1",GROUP="group-conv-1";
 const DB_DM=new ChatStateD1("dm"),DB_GROUP=new ChatStateD1("group");
 DB_DM.addMember(DM,USER_ID).addMember(DM,PEER_ID)
  .addMessage(DM,"dm-own",USER_ID,"自分のDM").addMessage(DM,"dm-peer",PEER_ID,"相手のDM");
 DB_GROUP.addMember(GROUP,USER_ID).addMember(GROUP,PEER_ID).addMember(GROUP,OTHER_ID,{left:true})
  .addMessage(GROUP,"g-own",USER_ID,"自分のグループ発言").addMessage(GROUP,"g-peer",PEER_ID,"相手のグループ発言");
 const published=[];
 const env={SUPABASE_URL,SUPABASE_ANON_KEY,DB_DM,DB_GROUP,DB_SOCIAL:new FakeD1()};
 if(realtime)env.REALTIME={idFromName:name=>name,get:name=>({fetch:async(input,init={})=>{
  published.push({to:name,event:JSON.parse(init.body)});
  return jsonResponse({ok:true,connected:true,delivered:1});
 }})};
 return {DM,GROUP,DB_DM,DB_GROUP,env,published};
}
async function chatCall(env,method,path,body,token="verified-access-token"){
 const init={method,headers:{authorization:"Bearer "+token}};
 if(body!==undefined){init.headers["content-type"]="application/json";init.body=JSON.stringify(body);}
 return worker.fetch(new Request("https://example.test/api"+path,init),env);
}
async function chatHistory(ctx,conversationId){
 const response=await chatCall(ctx.env,"GET","/conversations/"+conversationId+"/messages");
 assert.equal(response.status,200);
 return (await response.json()).items;
}

test("D1 transient read failures are retried for DM first/all and group membership checks",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv({realtime:true});
 const dmFirstId="44444444-4444-4444-8444-444444444444";
 ctx.DB_DM.failNextFirst=1;
 let response=await chatCall(ctx.env,"POST","/conversations/"+ctx.DM+"/messages",{clientId:dmFirstId,text:"DM first retry"});
 assert.equal(response.status,201);
 assert.equal(ctx.DB_DM.messages.get(dmFirstId)?.body,"DM first retry");

 const dmAllId="55555555-5555-4555-8555-555555555555";
 ctx.DB_DM.failNextAll=1;
 response=await chatCall(ctx.env,"POST","/conversations/"+ctx.DM+"/messages",{clientId:dmAllId,text:"DM all retry"});
 assert.equal(response.status,201);
 assert.equal(ctx.DB_DM.messages.get(dmAllId)?.body,"DM all retry");

 const groupId="66666666-6666-4666-8666-666666666666";
 ctx.DB_GROUP.failNextFirst=1;
 response=await chatCall(ctx.env,"POST","/conversations/"+ctx.GROUP+"/messages",{clientId:groupId,text:"グループ first retry"});
 assert.equal(response.status,201);
 assert.equal(ctx.DB_GROUP.messages.get(groupId)?.body,"グループ first retry");

 const sent=ctx.published.filter(packet=>packet.event.type==="message");
 assert.equal(sent.length,3);
 assert.equal(new Set(sent.map(packet=>packet.event.eventId)).size,3);
});

test("D1 transient read retries return 503 after exhaustion and client resubmission stays idempotent",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv({realtime:true});
 const clientId="77777777-7777-4777-8777-777777777777";
 const before=ctx.DB_DM.messages.size;
 ctx.DB_DM.failNextFirst=3;
 let response=await chatCall(ctx.env,"POST","/conversations/"+ctx.DM+"/messages",{clientId,text:"再送確認"});
 assert.equal(response.status,503);
 const failed=await response.json();
 assert.match(failed.error,/一時的に利用できません/);
 assert.equal(ctx.DB_DM.messages.has(clientId),false);
 assert.equal(ctx.DB_DM.messages.size,before);
 assert.equal(ctx.DB_DM.writes.filter(write=>write.sql.startsWith("INSERT INTO direct_messages")).length,0);

 response=await chatCall(ctx.env,"POST","/conversations/"+ctx.DM+"/messages",{clientId,text:"再送確認"});
 assert.equal(response.status,201);
 assert.equal(ctx.DB_DM.messages.size,before+1);
 const stored=ctx.DB_DM.messages.get(clientId);
 assert.ok(stored);
 response=await chatCall(ctx.env,"POST","/conversations/"+ctx.DM+"/messages",{clientId,text:"再送確認"});
 assert.equal(response.status,200);
 assert.equal(ctx.DB_DM.messages.size,before+1);
 assert.equal(ctx.DB_DM.writes.filter(write=>write.sql.startsWith("INSERT INTO direct_messages")&&write.args[0]===clientId).length,1);
 const eventIds=ctx.published.filter(packet=>packet.event.message?.id===clientId).map(packet=>packet.event.eventId);
 assert.ok(eventIds.length>=2);
 assert.equal(new Set(eventIds).size,1,"a client retry must keep the same realtime event ID");
});

test("D1 simultaneous DM and group sends preserve every distinct client message",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv({realtime:true});
 const requests=[
  {conversationId:ctx.DM,id:"88888888-8888-4888-8888-888888888888",text:"DM同時送信A"},
  {conversationId:ctx.DM,id:"99999999-9999-4999-8999-999999999999",text:"DM同時送信B"},
  {conversationId:ctx.GROUP,id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",text:"グループ同時送信A"},
  {conversationId:ctx.GROUP,id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",text:"グループ同時送信B"}
 ];
 const responses=await Promise.all(requests.map(item=>
  chatCall(ctx.env,"POST","/conversations/"+item.conversationId+"/messages",{clientId:item.id,text:item.text})
 ));
 assert.deepEqual(responses.map(response=>response.status),[201,201,201,201]);
 for(const item of requests){
  const db=item.conversationId===ctx.DM?ctx.DB_DM:ctx.DB_GROUP;
  assert.equal(db.messages.get(item.id)?.body,item.text);
 }
 assert.equal(ctx.DB_DM.writes.filter(write=>write.sql.startsWith("INSERT INTO direct_messages")).length,2);
 assert.equal(ctx.DB_GROUP.writes.filter(write=>write.sql.startsWith("INSERT INTO group_messages")).length,2);
 const events=ctx.published.filter(packet=>packet.event.type==="message");
 assert.equal(events.length,4);
 assert.equal(new Set(events.map(packet=>packet.event.eventId)).size,4);
});

test("D1 read retry helper does not retry SQL or permission errors",async()=>{
 let attempts=0;
 await assert.rejects(
  retryTransientD1Read(async()=>{attempts++;throw new Error("D1_COLUMN_NOTFOUND: missing column");},"first"),
  /D1_COLUMN_NOTFOUND/
 );
 assert.equal(attempts,1);
});

test("chat edit: sender can edit their own DM and group message and history shows the new text",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv();
 let res=await chatCall(ctx.env,"PATCH","/conversations/"+ctx.DM+"/messages/dm-own",{text:"DM編集後"});
 assert.equal(res.status,200);
 assert.equal(ctx.DB_DM.messages.get("dm-own").body,"DM編集後");
 assert.ok(ctx.DB_DM.messages.get("dm-own").edited_at>0);
 res=await chatCall(ctx.env,"PATCH","/conversations/"+ctx.GROUP+"/messages/g-own",{text:"グループ編集後"});
 assert.equal(res.status,200);
 assert.equal(ctx.DB_GROUP.messages.get("g-own").body,"グループ編集後");
 const dm=(await chatHistory(ctx,ctx.DM)).find(item=>item.id==="dm-own");
 assert.equal(dm.text,"DM編集後");assert.equal(dm.edited,true);
 const group=(await chatHistory(ctx,ctx.GROUP)).find(item=>item.id==="g-own");
 assert.equal(group.text,"グループ編集後");assert.equal(group.edited,true);
});

test("chat edit: editing someone else's DM or group message is 403 and changes nothing",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv();
 for(const [conv,mid,db] of [[ctx.DM,"dm-peer",ctx.DB_DM],[ctx.GROUP,"g-peer",ctx.DB_GROUP]]){
  const before=db.messages.get(mid).body;
  const res=await chatCall(ctx.env,"PATCH","/conversations/"+conv+"/messages/"+mid,{text:"乗っ取り"});
  assert.equal(res.status,403,mid);
  assert.equal(db.messages.get(mid).body,before,mid);
  assert.equal(db.messages.get(mid).edited_at,null,mid);
  assert.equal(db.changes.length,0,"no change-log entry for a rejected edit");
 }
});

test("chat edit/delete: a group member who left cannot touch even their own old message",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv();
 ctx.DB_GROUP.addMember(ctx.GROUP,USER_ID,{left:true});
 let res=await chatCall(ctx.env,"PATCH","/conversations/"+ctx.GROUP+"/messages/g-own",{text:"退出後編集"});
 assert.equal(res.status,403);
 res=await chatCall(ctx.env,"DELETE","/conversations/"+ctx.GROUP+"/messages/g-own");
 assert.equal(res.status,403);
 assert.equal(ctx.DB_GROUP.messages.get("g-own").body,"自分のグループ発言");
 assert.equal(ctx.DB_GROUP.messages.get("g-own").deleted_at,null);
 assert.equal(ctx.DB_GROUP.changes.length,0);
});

test("chat delete: only the sender can delete; others get 403 and the message stays visible",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv();
 for(const [conv,mid,db] of [[ctx.DM,"dm-peer",ctx.DB_DM],[ctx.GROUP,"g-peer",ctx.DB_GROUP]]){
  const res=await chatCall(ctx.env,"DELETE","/conversations/"+conv+"/messages/"+mid);
  assert.equal(res.status,403,mid);
  assert.equal(db.messages.get(mid).deleted_at,null,mid);
  assert.equal(db.changes.length,0);
 }
 assert.ok((await chatHistory(ctx,ctx.DM)).some(item=>item.id==="dm-peer"));
 assert.ok((await chatHistory(ctx,ctx.GROUP)).some(item=>item.id==="g-peer"));
});

test("chat delete: a deleted DM/group message disappears from history and can no longer be edited, deleted again, or reacted to",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv();
 for(const [conv,mid] of [[ctx.DM,"dm-own"],[ctx.GROUP,"g-own"]]){
  assert.ok((await chatHistory(ctx,conv)).some(item=>item.id===mid),"visible before delete");
  let res=await chatCall(ctx.env,"DELETE","/conversations/"+conv+"/messages/"+mid);
  assert.equal(res.status,200,mid);
  assert.equal((await chatHistory(ctx,conv)).some(item=>item.id===mid),false,"hidden after delete");
  res=await chatCall(ctx.env,"PATCH","/conversations/"+conv+"/messages/"+mid,{text:"復活"});
  assert.equal(res.status,404,"edit after delete");
  res=await chatCall(ctx.env,"DELETE","/conversations/"+conv+"/messages/"+mid);
  assert.equal(res.status,404,"second delete");
  res=await chatCall(ctx.env,"PUT","/conversations/"+conv+"/messages/"+mid+"/reactions",{emoji:"🔥",active:true});
  assert.equal(res.status,404,"reaction after delete");
 }
 assert.equal(ctx.DB_DM.reactions.length+ctx.DB_GROUP.reactions.length,0);
 // the other, undeleted message is still served
 assert.ok((await chatHistory(ctx,ctx.DM)).some(item=>item.id==="dm-peer"));
 assert.ok((await chatHistory(ctx,ctx.GROUP)).some(item=>item.id==="g-peer"));
});

test("chat reactions: explicit active:true/false is idempotent for DM and group",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv();
 for(const [conv,mid,db] of [[ctx.DM,"dm-own",ctx.DB_DM],[ctx.GROUP,"g-own",ctx.DB_GROUP]]){
  const url="/conversations/"+conv+"/messages/"+mid+"/reactions";
  for(let i=0;i<2;i++){
   const res=await chatCall(ctx.env,"PUT",url,{emoji:"🔥",active:true});
   assert.equal(res.status,200);
   const data=await res.json();
   assert.equal(data.active,true);
   assert.deepEqual(data.reactions,{"🔥":[USER_ID]},"adding twice keeps a single reaction");
  }
  assert.equal(db.reactions.length,1);
  for(let i=0;i<2;i++){
   const res=await chatCall(ctx.env,"PUT",url,{emoji:"🔥",active:false});
   assert.equal(res.status,200,"removing twice never errors");
   const data=await res.json();
   assert.equal(data.active,false);
   assert.deepEqual(data.reactions,{});
  }
  assert.equal(db.reactions.length,0);
 }
});

test("chat reactions: omitting active toggles, different emojis and users are kept separate",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv();
 const url="/conversations/"+ctx.GROUP+"/messages/g-own/reactions";
 ctx.DB_GROUP.reactions.push({message_id:"g-own",user_id:PEER_ID,reaction:"🔥",created_at:1});
 let data=await (await chatCall(ctx.env,"PUT",url,{emoji:"🔥"})).json();
 assert.equal(data.active,true);
 assert.deepEqual(data.reactions,{"🔥":[PEER_ID,USER_ID]});
 data=await (await chatCall(ctx.env,"PUT",url,{emoji:"👍",active:true})).json();
 assert.deepEqual(data.reactions,{"🔥":[PEER_ID,USER_ID],"👍":[USER_ID]});
 data=await (await chatCall(ctx.env,"PUT",url,{emoji:"🔥"})).json();
 assert.equal(data.active,false);
 assert.deepEqual(data.reactions,{"🔥":[PEER_ID],"👍":[USER_ID]},"removing my reaction leaves the other user's one");
});

test("chat reactions: reactions show up in history for DM and group",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv();
 await chatCall(ctx.env,"PUT","/conversations/"+ctx.DM+"/messages/dm-peer/reactions",{emoji:"❤️",active:true});
 await chatCall(ctx.env,"PUT","/conversations/"+ctx.GROUP+"/messages/g-peer/reactions",{emoji:"👍",active:true});
 assert.deepEqual((await chatHistory(ctx,ctx.DM)).find(i=>i.id==="dm-peer").reactions,{"❤️":[USER_ID]});
 assert.deepEqual((await chatHistory(ctx,ctx.GROUP)).find(i=>i.id==="g-peer").reactions,{"👍":[USER_ID]});
});

test("chat access control: unknown conversation / message IDs are rejected without writes",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv();
 const targets=[
  ["unknown conversation","no-such-conversation","dm-own"],
  ["unknown message","dm-conv-1","no-such-message"],
  ["message of another conversation","group-conv-1","dm-own"],
  ["group message via DM conversation","dm-conv-1","g-own"]
 ];
 for(const [label,conv,mid] of targets){
  const base="/conversations/"+conv+"/messages/"+mid;
  for(const [method,path,body] of [["PATCH",base,{text:"x"}],["DELETE",base],["PUT",base+"/reactions",{emoji:"🔥",active:true}]]){
   const res=await chatCall(ctx.env,method,path,body);
   assert.equal(res.status,404,label+" "+method);
  }
 }
 assert.equal(ctx.DB_DM.writes.length+ctx.DB_GROUP.writes.length,0);
 assert.equal(ctx.DB_DM.changes.length+ctx.DB_GROUP.changes.length,0);
 assert.equal(ctx.DB_DM.messages.get("dm-own").body,"自分のDM");
});

test("chat access control: non-participants cannot react, read history, or read the change feed",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv();
 // DM and group where the caller is not a participant / was removed
 ctx.DB_DM.members.delete(ctx.DM+":"+USER_ID);
 ctx.DB_GROUP.addMember(ctx.GROUP,USER_ID,{left:true});
 for(const [conv,mid,db] of [[ctx.DM,"dm-peer",ctx.DB_DM],[ctx.GROUP,"g-peer",ctx.DB_GROUP]]){
  let res=await chatCall(ctx.env,"PUT","/conversations/"+conv+"/messages/"+mid+"/reactions",{emoji:"🔥",active:true});
  assert.equal(res.status,403,"reaction "+conv);
  res=await chatCall(ctx.env,"GET","/conversations/"+conv+"/messages");
  assert.equal(res.status,403,"history "+conv);
  res=await chatCall(ctx.env,"GET","/conversations/"+conv+"/changes");
  assert.equal(res.status,403,"changes "+conv);
  assert.equal(db.reactions.length,0,conv);
 }
});

test("chat access control: requests without a valid token are rejected",async t=>{
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async()=>new Response(JSON.stringify({message:"invalid"}),{status:401,headers:{"content-type":"application/json"}});
 t.after(()=>{globalThis.fetch=originalFetch});
 const ctx=chatRegressionEnv();
 for(const [method,path,body] of [
  ["PATCH","/conversations/"+ctx.DM+"/messages/dm-own",{text:"x"}],
  ["DELETE","/conversations/"+ctx.DM+"/messages/dm-own"],
  ["PUT","/conversations/"+ctx.DM+"/messages/dm-own/reactions",{emoji:"🔥"}]
 ]){
  const res=await chatCall(ctx.env,method,path,body,"bad-token");
  assert.equal(res.status,401,method);
 }
 assert.equal(ctx.DB_DM.writes.length,0);
 assert.equal(ctx.DB_DM.messages.get("dm-own").deleted_at,null);
});

for(const kind of ["dm","group"]){
 test("chat realtime and /changes diff sync stay consistent for edit, reaction and delete ("+kind+")",async t=>{
  mockSupabaseProfiles(t);
  const ctx=chatRegressionEnv({realtime:true});
  const group=kind==="group";
  const conv=group?ctx.GROUP:ctx.DM,mid=group?"g-own":"dm-own",db=group?ctx.DB_GROUP:ctx.DB_DM;
  const base="/conversations/"+conv+"/messages/"+mid;
  assert.equal((await chatCall(ctx.env,"PATCH",base,{text:"同期確認"})).status,200);
  assert.equal((await chatCall(ctx.env,"PUT",base+"/reactions",{emoji:"🔥",active:true})).status,200);
  assert.equal((await chatCall(ctx.env,"DELETE",base)).status,200);

  // realtime: only the other participant is notified, never the actor
  const pushed=ctx.published.filter(p=>p.event.type==="message_update");
  assert.equal(pushed.length,3);
  assert.ok(pushed.every(p=>p.to==="user:"+PEER_ID),"recipient is the peer only");
  assert.ok(!ctx.published.some(p=>p.to==="user:"+USER_ID),"actor gets no echo");
  assert.ok(!ctx.published.some(p=>p.to==="user:"+OTHER_ID),"left member gets nothing");
  assert.deepEqual(pushed.map(p=>p.event.action).sort(),["delete","edit","reaction"]);

  // diff sync
  const res=await chatCall(ctx.env,"GET","/conversations/"+conv+"/changes");
  assert.equal(res.status,200);
  const feed=await res.json();
  assert.equal(feed.items.length,3);
  assert.equal(feed.next,null);
  assert.equal(db.changes.length,3);
  for(const {event} of pushed){
   const item=feed.items.find(i=>i.eventId===event.eventId);
   assert.ok(item,"realtime event "+event.eventId+" is present in /changes");
   assert.equal(item.type,"message_update");
   assert.equal(item.action,event.action);
   assert.equal(item.conversationId,conv);
   assert.equal(item.group,group);
   assert.equal(event.conversationId,conv);
   assert.equal(event.group,group);
   assert.deepEqual(item.message,event.message);
   assert.equal(item.messageId,event.messageId);
  }
  const byAction=Object.fromEntries(pushed.map(p=>[p.event.action,p.event]));
  assert.deepEqual(byAction.edit.message,{id:mid,text:"同期確認",edited:true,editedAt:byAction.edit.message.editedAt});
  assert.deepEqual(byAction.reaction.message,{id:mid,reactions:{"🔥":[USER_ID]}});
  assert.equal(byAction.delete.messageId,mid);
  assert.ok(byAction.delete.deletedAt>0);
  // event IDs are unique and the feed order is stable
  assert.equal(new Set(feed.items.map(i=>i.eventId)).size,3);
  assert.deepEqual(feed.items.map(i=>[i.ts,i.eventId]),[...feed.items.map(i=>[i.ts,i.eventId])].sort((a,b)=>a[0]-b[0]||(a[1]<b[1]?-1:1)));

  // cursor paging returns the same three events exactly once
  const seen=[];let cursor="";
  for(let guard=0;guard<5;guard++){
   const page=await (await chatCall(ctx.env,"GET","/conversations/"+conv+"/changes?limit=1"+cursor)).json();
   seen.push(...page.items.map(i=>i.eventId));
   if(!page.next)break;
   cursor="&after="+page.next.after+"&afterId="+encodeURIComponent(page.next.afterId);
  }
  assert.deepEqual([...seen].sort(),feed.items.map(i=>i.eventId).sort());
  // resuming after the last seen event yields nothing new
  const last=feed.items[feed.items.length-1];
  const tail=await (await chatCall(ctx.env,"GET","/conversations/"+conv+"/changes?after="+last.ts+"&afterId="+encodeURIComponent(last.eventId))).json();
  assert.deepEqual(tail.items,[]);
 });
}

test("chat rejected mutations produce neither realtime packets nor change-log rows",async t=>{
 mockSupabaseProfiles(t);
 const ctx=chatRegressionEnv({realtime:true});
 await chatCall(ctx.env,"PATCH","/conversations/"+ctx.DM+"/messages/dm-peer",{text:"x"});
 await chatCall(ctx.env,"DELETE","/conversations/"+ctx.GROUP+"/messages/g-peer");
 await chatCall(ctx.env,"PUT","/conversations/no-such/messages/dm-own/reactions",{emoji:"🔥"});
 assert.equal(ctx.published.length,0);
 assert.equal(ctx.DB_DM.changes.length+ctx.DB_GROUP.changes.length,0);
});

test("POST /conversations/group rejects more than 50 invite handles before lookup or writes",async t=>{
 const calls=mockSupabaseProfiles(t);
 const groupsDb=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/conversations/group",{
  method:"POST",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({handles:Array.from({length:51},(_,index)=>"peer_"+index),name:"上限確認"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb});
 assert.equal(response.status,400);
 assert.equal(calls.some(call=>call.url.searchParams.has("username")),false);
 assert.equal(groupsDb.calls.length,0);
 assert.equal(groupsDb.reads.length,0);
});

test("POST /conversations/group rejects either direction of a block before creating partial group data",async t=>{
 for(const pair of [[USER_ID,PEER_ID],[PEER_ID,USER_ID]]){
  const groupsDb=new FakeD1();
  const socialDb=new FakeD1({firstValue:(sql,args)=>{
   if(!sql.includes("FROM blocks"))return null;
   const matches=(args[0]===pair[0]&&args[1]===pair[1])||(args[2]===pair[0]&&args[3]===pair[1]);
   return matches?{blocked:1}:null;
  }});
  mockSupabaseProfiles(t);
  const response=await worker.fetch(new Request("https://example.test/api/conversations/group",{
   method:"POST",
   headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
   body:JSON.stringify({handles:["peer_user"],name:"ブロック検証"})
  }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_GROUP:groupsDb,DB_SOCIAL:socialDb});
  assert.equal(response.status,403);
  assert.equal(groupsDb.calls.length,0);
  assert.equal(socialDb.reads.filter(read=>read.sql.includes("FROM blocks")).length,1);
 }
});

test("PATCH /me paginates follower notifications beyond 1,000 rows without duplicates",async t=>{
 const followerRows=Array.from({length:1005},(_,index)=>({
  follower_id:"40000000-0000-4000-8000-"+String(index+1).padStart(12,"0"),
  following_id:USER_ID
 }));
 const calls=mockSupabase(t,{followerRows});
 const recipients=[];
 const REALTIME={idFromName:name=>name,get:name=>({fetch:async(input,init={})=>{
  const request=new Request(input,init),event=await request.json();
  recipients.push({name,event});
  return jsonResponse({ok:true,connected:true,delivered:1});
 }})};
 const response=await worker.fetch(new Request("https://example.test/api/me",{
  method:"PATCH",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({name:"ページング確認"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,REALTIME});
 assert.equal(response.status,200);
 assert.equal(recipients.length,1005);
 assert.equal(new Set(recipients.map(item=>item.name)).size,1005);
 const pages=calls.filter(call=>call.url.pathname==="/rest/v1/follows"&&call.headers.range);
 assert.equal(pages.length,3);
 assert.equal(pages.filter(call=>call.headers.range==="0-999").length,2);
 assert.equal(pages.filter(call=>call.headers.range==="1000-1999").length,1);
});

test("profile notification pagination does not broadcast a partial first page after a later page fails",async t=>{
 const followerRows=Array.from({length:1005},(_,index)=>({
  follower_id:"50000000-0000-4000-8000-"+String(index+1).padStart(12,"0"),
  following_id:USER_ID
 }));
 const calls=mockSupabase(t,{followerRows,failFollowOffset:1000});
 const recipients=[];
 const REALTIME={idFromName:name=>name,get:name=>({fetch:async(input,init={})=>{
  recipients.push(name);
  return jsonResponse({ok:true,connected:true,delivered:1});
 }})};
 const response=await worker.fetch(new Request("https://example.test/api/me",{
  method:"PATCH",
  headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({name:"部分ページ拒否確認"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,REALTIME});
 assert.equal(response.status,200);
 assert.equal(recipients.length,0);
 assert.ok(calls.some(call=>call.url.pathname==="/rest/v1/follows"&&call.headers.range==="1000-1999"));
});

test("security: profile website, story image URL and upload types are validated",()=>{
 const worker=fs.readFileSync(new URL("./kuro-sns-worker.js",import.meta.url),"utf8");
 assert.match(worker,/link:cleanPublicUrl\(row\.website\)/);
 assert.ok(worker.includes('if(b.img&&!cloudinaryMediaFromUrl(String(b.img),env.CLOUDINARY_CLOUD_NAME))return bad('));
 const match=worker.match(/const UPLOAD_OTHER_MIME_TYPES=(\/.*\/);/);
 assert.ok(match,"upload allow-list must exist");
 const allow=eval(match[1]);
 for(const ok of ["audio/mpeg","application/pdf","text/plain","application/zip","application/vnd.openxmlformats-officedocument.wordprocessingml.document"])assert.ok(allow.test(ok),ok);
 for(const bad of ["text/html","image/svg+xml","application/javascript","application/octet-stream","application/x-msdownload","text/xml"])assert.ok(!allow.test(bad),bad);
 assert.ok(worker.includes("UPLOAD_OTHER_MIME_TYPES.test(contentType)"));
 for(const root of ["assets","mobile/assets"]){
  const profile=fs.readFileSync(new URL("./"+root+"/js/features/profile.js",import.meta.url),"utf8");
  assert.ok(profile.includes("const webLink=/^https?:"),root+" profile must check the website scheme");
  assert.ok(!profile.includes("a.href=u.link"),root+" must not use the raw website value");
 }
});

test("security: POST /stories rejects image URLs that are not the app's own Cloudinary uploads",async t=>{
 mockSupabaseProfiles(t);
 for(const img of ["https://evil.example/track.png","javascript:alert(1)","https://res.cloudinary.com/other-cloud/image/upload/a.png"]){
  const response=await worker.fetch(new Request("https://example.test/api/stories",{
   method:"POST",
   headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
   body:JSON.stringify({text:"x",img})
  }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_SOCIAL:new FakeD1(),CLOUDINARY_CLOUD_NAME:"example"});
  assert.equal(response.status,400,img);
 }
});
