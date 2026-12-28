import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker from "./kuro-sns-worker.js";

const FRONTEND_FEATURES = ["home", "posts", "community", "settings", "chat", "notifications", "profile", "calls"];
function readFrontendSource(relativeHtmlPath) {
  const html = fs.readFileSync(new URL(relativeHtmlPath, import.meta.url), "utf8");
  const assetRoot = relativeHtmlPath.startsWith("mobile/") ? "./mobile/assets/js" : "./assets/js";
  const modules = FRONTEND_FEATURES.map(name =>
    fs.readFileSync(new URL(assetRoot + "/features/" + name + ".js", import.meta.url), "utf8")
  );
  const core = fs.readFileSync(new URL(assetRoot + "/core.js", import.meta.url), "utf8");
  return [html, ...modules, core].join("\n");
}

const env={
  ALLOWED_ORIGIN:"https://kurolab.cc.cd",
  SUPABASE_URL:"https://example.supabase.co",
  SUPABASE_ANON_KEY:"server-side-test-key"
};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{"content-type":"application/json"}});

test("Auth proxy strips the browser placeholder and injects the server-side Supabase key",async t=>{
  const originalFetch=globalThis.fetch;
  let captured;
  globalThis.fetch=async(input,init={})=>{
    captured={url:new URL(typeof input==="string"?input:input.url),headers:new Headers(init.headers),method:init.method};
    return json({user:{id:"test-user"}});
  };
  t.after(()=>{globalThis.fetch=originalFetch});
  const response=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/auth/v1/user",{
    headers:{
      origin:"https://kurolab.cc.cd",
      authorization:"Bearer kuro-sns-cloudflare-proxy",
      apikey:"kuro-sns-cloudflare-proxy"
    }
  }),env);
  assert.equal(response.status,200);
  assert.equal(captured.url.origin,env.SUPABASE_URL);
  assert.equal(captured.url.pathname,"/auth/v1/user");
  assert.equal(captured.headers.get("apikey"),env.SUPABASE_ANON_KEY);
  assert.equal(captured.headers.get("authorization"),null);
});

test("Profile requests preserve the real user token and use the Worker proxy",async t=>{
  const originalFetch=globalThis.fetch;
  let captured;
  globalThis.fetch=async(input,init={})=>{
    captured={url:new URL(typeof input==="string"?input:input.url),headers:new Headers(init.headers)};
    return json([]);
  };
  t.after(()=>{globalThis.fetch=originalFetch});
  const response=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/rest/v1/profiles?select=id,username",{
    headers:{origin:"https://kurolab.cc.cd",authorization:"Bearer real-user-access-token"}
  }),env);
  assert.equal(response.status,200);
  assert.equal(captured.url.pathname,"/rest/v1/profiles");
  assert.equal(captured.url.search,"?select=id,username");
  assert.equal(captured.headers.get("authorization"),"Bearer real-user-access-token");
  assert.equal(captured.headers.get("apikey"),env.SUPABASE_ANON_KEY);
});


test("Username auth proxy forwards the validated origin to the Supabase Edge Function",async t=>{
  const originalFetch=globalThis.fetch;
  let captured;
  globalThis.fetch=async(input,init={})=>{
    captured={url:new URL(typeof input==="string"?input:input.url),headers:new Headers(init.headers),body:init.body};
    return json({ok:true});
  };
  t.after(()=>{globalThis.fetch=originalFetch});
  const response=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/functions/v1/username-auth",{
    method:"POST",
    headers:{origin:"https://kurolab.cc.cd","content-type":"application/json",apikey:"kuro-sns-cloudflare-proxy"},
    body:JSON.stringify({action:"login",clientApp:"kuro-sns"})
  }),env);
  assert.equal(response.status,200);
  assert.equal(captured.url.pathname,"/functions/v1/username-auth");
  assert.equal(captured.headers.get("origin"),"https://kurolab.cc.cd");
  assert.equal(captured.headers.get("apikey"),env.SUPABASE_ANON_KEY);
});
test("Account deletion Edge Function is proxied with the calling user's JWT",async t=>{
  const originalFetch=globalThis.fetch;
  let captured;
  globalThis.fetch=async(input,init={})=>{
    captured={url:new URL(typeof input==="string"?input:input.url),headers:new Headers(init.headers||{}),method:init.method,body:init.body};
    return new Response(JSON.stringify({success:true}),{status:200,headers:{"content-type":"application/json"}});
  };
  t.after(()=>{globalThis.fetch=originalFetch});
  const deleteEnv={...env,ALLOWED_ORIGIN:"https://kurosns.cc.cd,https://www.kurosns.cc.cd,https://kuro2.cc.cd"};
  const response=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/functions/v1/delete-account",{
    method:"POST",
    headers:{origin:"https://kurosns.cc.cd",authorization:"Bearer real-user-access-token","content-type":"application/json"},
    body:JSON.stringify({confirmation:"削除する"})
  }),deleteEnv);
  assert.equal(response.status,200);
  assert.equal(captured.url.pathname,"/functions/v1/delete-account");
  assert.equal(captured.method,"POST");
  assert.equal(captured.headers.get("authorization"),"Bearer real-user-access-token");
  assert.equal(captured.headers.get("origin"),"https://kurosns.cc.cd");
  assert.equal(captured.headers.get("apikey"),env.SUPABASE_ANON_KEY);
});

test("Follows proxy allows authenticated reads, counts, inserts, and deletes only",async t=>{
  const originalFetch=globalThis.fetch;
  const calls=[];
  globalThis.fetch=async(input,init={})=>{
    calls.push({url:new URL(typeof input==="string"?input:input.url),method:init.method,headers:new Headers(init.headers||{}),body:init.body});
    return init.method==="HEAD" ? new Response(null,{status:200,headers:{"content-type":"application/json","content-range":"0-0/3"}}) : new Response(null,{status:init.method==="DELETE"?204:200});
  };
  t.after(()=>{globalThis.fetch=originalFetch});
  const followsEnv={...env,ALLOWED_ORIGIN:"https://kurolab.cc.cd,https://kuro2.cc.cd"};
  const requests=[
    new Request("https://kuro2.cc.cd/api/supabase-proxy/rest/v1/follows?select=following_id&follower_id=eq.viewer",{headers:{origin:"https://kuro2.cc.cd",authorization:"Bearer viewer-token"}}),
    new Request("https://kuro2.cc.cd/api/supabase-proxy/rest/v1/follows?select=follower_id&following_id=eq.target",{method:"HEAD",headers:{origin:"https://kuro2.cc.cd",authorization:"Bearer viewer-token"}}),
    new Request("https://kuro2.cc.cd/api/supabase-proxy/rest/v1/follows",{method:"POST",headers:{origin:"https://kuro2.cc.cd",authorization:"Bearer viewer-token","content-type":"application/json",prefer:"return=minimal"},body:JSON.stringify({follower_id:"viewer",following_id:"target"})}),
    new Request("https://kuro2.cc.cd/api/supabase-proxy/rest/v1/follows?follower_id=eq.viewer&following_id=eq.target",{method:"DELETE",headers:{origin:"https://kuro2.cc.cd",authorization:"Bearer viewer-token"}})
  ];
  const responses=[];
  for(const request of requests) responses.push(await worker.fetch(request,followsEnv));
  assert.deepEqual(responses.map(response=>response.status),[200,200,200,204]);
  assert.deepEqual(calls.map(call=>call.method),["GET","HEAD","POST","DELETE"]);
  for(const call of calls){
    assert.equal(call.url.origin,env.SUPABASE_URL);
    assert.equal(call.url.pathname,"/rest/v1/follows");
    assert.equal(call.headers.get("authorization"),"Bearer viewer-token");
    assert.equal(call.headers.get("apikey"),env.SUPABASE_ANON_KEY);
  }
  assert.equal(calls[0].url.search,"?select=following_id&follower_id=eq.viewer");
  assert.equal(calls[2].headers.get("prefer"),"return=minimal");
  assert.equal(new TextDecoder().decode(calls[2].body),JSON.stringify({follower_id:"viewer",following_id:"target"}));
  const blocked=await worker.fetch(new Request("https://kuro2.cc.cd/api/supabase-proxy/rest/v1/follows",{method:"PATCH",headers:{origin:"https://kuro2.cc.cd","content-type":"application/json"},body:"{}"}),followsEnv);
  assert.equal(blocked.status,404);
});

test("Proxy rejects unapproved Supabase paths and unapproved origins",async()=>{
  const blockedPath=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/rest/v1/users",{
    headers:{origin:"https://kurolab.cc.cd"}
  }),env);
  assert.equal(blockedPath.status,404);
  const blockedOrigin=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/auth/v1/user",{
    headers:{origin:"https://untrusted.example"}
  }),env);
  assert.equal(blockedOrigin.status,403);
});

test("Proxy preflight advertises the headers required by supabase-js",async()=>{
  const response=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/rest/v1/profiles",{
    method:"OPTIONS",
    headers:{
      origin:"https://kurolab.cc.cd",
      "access-control-request-method":"GET",
      "access-control-request-headers":"authorization,apikey,accept-profile,prefer"
    }
  }),env);
  assert.equal(response.status,204);
  const allowed=response.headers.get("access-control-allow-headers");
  assert.match(allowed,/authorization/i);
  assert.match(allowed,/apikey/i);
  assert.match(allowed,/accept-profile/i);
  assert.match(allowed,/prefer/i);
});


test("push subscription writes use the authenticated Cloudflare Supabase proxy",async t=>{
  const originalFetch=globalThis.fetch;
  let captured;
  globalThis.fetch=async(input,init={})=>{
    captured={url:new URL(typeof input==="string"?input:input.url),headers:new Headers(init.headers),method:init.method,body:init.body};
    return new Response(null,{status:204});
  };
  t.after(()=>{globalThis.fetch=originalFetch});
  const response=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/rest/v1/push_subscriptions?on_conflict=endpoint",{
    method:"POST",
    headers:{
      origin:"https://kuro2.cc.cd",
      authorization:"Bearer real-user-access-token",
      apikey:"kuro-sns-cloudflare-proxy",
      "content-type":"application/json",
      prefer:"resolution=merge-duplicates,return=minimal"
    },
    body:JSON.stringify({user_id:"11111111-1111-4111-8111-111111111111",endpoint:"https://push.example/sub"})
  }),{
    ...env,
    ALLOWED_ORIGIN:"https://kurosns.cc.cd,https://kuro2.cc.cd"
  });
  assert.equal(response.status,204);
  assert.equal(captured.url.origin,env.SUPABASE_URL);
  assert.equal(captured.url.pathname,"/rest/v1/push_subscriptions");
  assert.equal(captured.headers.get("origin"),"https://kuro2.cc.cd");
  assert.equal(captured.headers.get("authorization"),"Bearer real-user-access-token");
  assert.equal(captured.headers.get("apikey"),env.SUPABASE_ANON_KEY);
  assert.match(captured.headers.get("prefer"),/resolution=merge-duplicates/);
});

test("send-chat-push GET and POST requests are proxied only for approved origins",async t=>{
  const originalFetch=globalThis.fetch;
  const calls=[];
  globalThis.fetch=async(input,init={})=>{
    const url=new URL(typeof input==="string"?input:input.url);
    calls.push({url,headers:new Headers(init.headers),method:init.method});
    return json(init.method==="GET"?{publicKey:"test-vapid-public-key"}:{sent:1,registered:1});
  };
  t.after(()=>{globalThis.fetch=originalFetch});
  const pushEnv={...env,ALLOWED_ORIGIN:"https://kurosns.cc.cd,https://kuro2.cc.cd"};
  const get=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/functions/v1/send-chat-push",{
    headers:{origin:"https://kuro2.cc.cd",apikey:"kuro-sns-cloudflare-proxy"}
  }),pushEnv);
  assert.equal(get.status,200);
  assert.deepEqual(await get.json(),{publicKey:"test-vapid-public-key"});
  assert.equal(calls[0].url.pathname,"/functions/v1/send-chat-push");
  assert.equal(calls[0].headers.get("origin"),"https://kuro2.cc.cd");
  assert.equal(calls[0].headers.get("apikey"),env.SUPABASE_ANON_KEY);

  const post=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/functions/v1/send-chat-push",{
    method:"POST",
    headers:{origin:"https://kurosns.cc.cd",authorization:"Bearer real-user-access-token",apikey:"kuro-sns-cloudflare-proxy","content-type":"application/json"},
    body:JSON.stringify({type:"test"})
  }),pushEnv);
  assert.equal(post.status,200);
  assert.equal(calls[1].method,"POST");
  assert.equal(calls[1].headers.get("authorization"),"Bearer real-user-access-token");
  assert.equal(calls[1].headers.get("origin"),"https://kurosns.cc.cd");

  const blocked=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/functions/v1/send-chat-push",{
    method:"POST",headers:{origin:"https://untrusted.example","content-type":"application/json"},body:"{}"
  }),pushEnv);
  assert.equal(blocked.status,403);
});

test("push proxy does not expose subscription reads or arbitrary Edge Function methods",async()=>{
  const blockedSubscriptions=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/rest/v1/push_subscriptions?select=*",{
    headers:{origin:"https://kurolab.cc.cd"}
  }),env);
  assert.equal(blockedSubscriptions.status,404);
  const blockedMethod=await worker.fetch(new Request("https://worker.example/api/supabase-proxy/functions/v1/send-chat-push",{
    method:"PUT",headers:{origin:"https://kurolab.cc.cd","content-type":"application/json"},body:"{}"
  }),env);
  assert.equal(blockedMethod.status,404);
});

test("kuro2 same-origin Supabase GETs work without Origin and cross-origin preflights allow the explicit domain",async t=>{
  const originalFetch=globalThis.fetch;
  let captured=null;
  globalThis.fetch=async(input,init={})=>{
    captured={url:new URL(typeof input==="string"?input:input.url),headers:new Headers(init.headers||{})};
    return json({user:{id:"same-origin-user"}});
  };
  t.after(()=>{globalThis.fetch=originalFetch});

  const preflight=await worker.fetch(new Request("https://api.kurosns.cc.cd/api/supabase-proxy/auth/v1/user",{
    method:"OPTIONS",
    headers:{
      origin:"https://kuro2.cc.cd",
      "access-control-request-method":"GET",
      "access-control-request-headers":"authorization,apikey,x-client-info"
    }
  }),env);
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get("access-control-allow-origin"),"https://kuro2.cc.cd");

  const sameOriginEnv={...env,ALLOWED_ORIGIN:"https://kurolab.cc.cd,https://kuro2.cc.cd"};
  const response=await worker.fetch(new Request("https://kuro2.cc.cd/api/supabase-proxy/auth/v1/user",{
    headers:{authorization:"Bearer same-origin-token","sec-fetch-site":"same-origin"}
  }),sameOriginEnv);
  assert.equal(response.status,200);
  assert.equal(captured.url.pathname,"/auth/v1/user");
  assert.equal(captured.headers.get("authorization"),"Bearer same-origin-token");

  const blocked=await worker.fetch(new Request("https://kuro2.cc.cd/api/supabase-proxy/auth/v1/user",{
    headers:{"sec-fetch-site":"cross-site"}
  }),sameOriginEnv);
  assert.equal(blocked.status,403);
});

test("PC and mobile push endpoints use the domain-aware Supabase Worker proxy",()=>{
  const configSource=fs.readFileSync(new URL("./kuro-sns-config.js",import.meta.url),"utf8");
  for(const host of ["kurosns.cc.cd","kuro2.cc.cd"]){
    const origin="https://"+host;
    const sandbox={window:{location:{hostname:host,origin}}};
    vm.runInNewContext(configSource,sandbox);
    assert.equal(
      sandbox.window.KURO_SNS_CONFIG.supabaseProxyBase,
      host==="kuro2.cc.cd" ? origin+"/api/supabase-proxy" : "https://api.kurosns.cc.cd/api/supabase-proxy"
    );
  }
  for(const path of ["index.html","kuro-sns.html","mobile/index.html"]){
    const html=readFrontendSource(path);
    assert.ok(html.includes("const SUPABASE_PROXY_BASE = String(KURO_CONFIG.supabaseProxyBase || (API_BASE + '/supabase-proxy'))"),path+" must use domain-aware config");
    assert.ok(html.includes("KURO_PUSH_FUNCTION_ENDPOINT=SUPABASE_PROXY_BASE+'/functions/v1/send-chat-push'"),path+" push Edge Function must use the selected proxy");
    assert.ok(!html.includes("api.kurosns.cc.cd/api/supabase-proxy';"),path+" must not hardcode cross-origin proxy URL");
    assert.ok(html.includes("return SUPABASE_PROXY_BASE+storagePath+imageUrl.search;"),path+" avatars must use the selected proxy");
  }
});;
