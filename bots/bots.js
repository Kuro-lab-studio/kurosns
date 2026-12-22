(() => {
 "use strict";
 const config=window.KURO_SNS_CONFIG||{};
 const API_BASE=String(config.apiBase||"/api").replace(/\/$/,"");
 const SUPABASE_PROXY_BASE=String(config.supabaseProxyBase||(API_BASE+"/supabase-proxy")).replace(/\/$/,"");
 let accessToken="",currentTab="mine",myBots=[],selectedBotId="",selectedBot=null,toastTimer=null,searchTimer=null;
 const $=id=>document.getElementById(id);
 const esc=value=>String(value??"");
 const statusNames={draft:"非公開・下書き",pending:"審査待ち",approved:"公開中",rejected:"差し戻し",suspended:"停止中",deleted:"削除済み"};
 function node(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el}
 function toast(message){const target=$("toast");target.textContent=String(message||"");target.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>target.hidden=true,3600)}
 function button(label,handler,kind="secondary"){const el=node("button","btn "+kind,label);el.type="button";el.addEventListener("click",handler);return el}
 function avatar(name,url){const box=node("div","avatar");if(url){const img=document.createElement("img");img.src=url;img.alt="";img.loading="lazy";img.onerror=()=>{box.textContent=(String(name||"B")[0]||"B").toUpperCase()};box.appendChild(img)}else box.textContent=(String(name||"B")[0]||"B").toUpperCase();return box}
 async function api(path,options={}){
  const headers=new Headers(options.headers||{});
  if(accessToken)headers.set("Authorization","Bearer "+accessToken);
  if(options.body!==undefined)headers.set("Content-Type","application/json");
  const response=await fetch(API_BASE+path,{method:options.method||"GET",headers,body:options.body===undefined?undefined:JSON.stringify(options.body),cache:"no-store",credentials:"omit"});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload.error||payload.message||("HTTP "+response.status));
  return payload;
 }
 function discoverToken(){
  try{
   const direct=localStorage.getItem("kuro-sns-token");if(direct)return direct;
   for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);if(!key||!/^sb-.+-auth-token$/.test(key))continue;
    try{const session=JSON.parse(localStorage.getItem(key)||"{}");if(session.access_token)return session.access_token;if(session.currentSession?.access_token)return session.currentSession.access_token}catch(_){}
   }
  }catch(_){}
  return "";
 }
 async function restoreSession(){
  if(window.supabase&&typeof window.supabase.createClient==="function"&&config.supabaseUrl&&config.supabaseAnonKey){
   const proxyFetch=async(input,init)=>{
    const source=new Request(input,init),sourceUrl=new URL(source.url),proxyBase=new URL(config.supabaseUrl).pathname.replace(/\/$/,"");
    const relativePath=sourceUrl.pathname.startsWith(proxyBase)?sourceUrl.pathname.slice(proxyBase.length):sourceUrl.pathname;
    const target=SUPABASE_PROXY_BASE+relativePath+sourceUrl.search,headers=new Headers(source.headers);
    const body=["GET","HEAD"].includes(source.method)?undefined:await source.arrayBuffer();
    return fetch(target,{method:source.method,headers,body,redirect:"manual",credentials:"omit"});
   };
   try{
    const client=window.supabase.createClient(config.supabaseUrl,config.supabaseAnonKey,{global:{fetch:proxyFetch},auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
    const {data,error}=await client.auth.getSession();
    if(error)console.warn("Bot Portal session restore:",error.message);
    if(data?.session?.access_token)return data.session.access_token;
   }catch(error){console.warn("Bot Portal Supabase session restore failed:",error)}
  }
  return discoverToken();
 }
 async function init(){
  accessToken=await restoreSession();
  if(!accessToken){$("authgate").hidden=false;return}
  try{
   const me=await api("/me");
   $("who").textContent=me.name?"@"+(me.handle||me.name):"KURO SNS アカウント";
   $("app").hidden=false;
   await loadMyBots();
  }catch(error){
   if(/401|認証/.test(error.message)){accessToken="";$("authgate").hidden=false;return}
   $("authgate").hidden=false;toast(error.message||"Bot Portalを読み込めませんでした");
  }
 }
 function setTab(tab){
  currentTab=tab;
  document.querySelectorAll("[data-tab]").forEach(el=>el.setAttribute("aria-selected",String(el.dataset.tab===tab)));
  ["mine","directory","review","docs"].forEach(key=>{const view=$("view-"+key);if(view)view.hidden=key!==tab});
  if(tab==="directory")loadDirectory();
  if(tab==="review")loadReview();
 }
 document.querySelectorAll("[data-tab]").forEach(el=>el.addEventListener("click",()=>setTab(el.dataset.tab)));
 async function loadMyBots(){
  const host=$("myBots");host.replaceChildren(node("div","empty","読み込み中…"));
  try{
   const result=await api("/bots");myBots=Array.isArray(result.items)?result.items:[];
   host.replaceChildren();
   if(!myBots.length)host.appendChild(node("div","empty","Botはまだありません。下のフォームから作成できます。"));
   myBots.forEach(bot=>{
    const item=node("button","botitem");item.type="button";item.setAttribute("aria-current",String(String(bot.id)===selectedBotId));
    item.append(avatar(bot.name,bot.icon_url));
    const copy=node("span","botcopy");copy.append(node("b","",bot.name),node("small","",bot.description||"説明なし"));
    item.append(copy,node("span","status "+esc(bot.status),statusNames[bot.status]||bot.status));
    item.addEventListener("click",()=>selectBot(bot.id));host.appendChild(item);
   });
  }catch(error){host.replaceChildren(node("div","empty","Bot一覧を読み込めませんでした: "+error.message))}
 }
 $("refreshMine").addEventListener("click",loadMyBots);
 $("createForm").addEventListener("submit",async event=>{
  event.preventDefault();
  const payload={name:$("newName").value.trim(),description:$("newDescription").value.trim(),iconUrl:$("newIcon").value.trim(),category:$("newCategory").value,visibility:$("newVisibility").value};
  try{
   const created=await api("/bots",{method:"POST",body:payload});
   $("createForm").reset();toast("Botを作成しました");await loadMyBots();await selectBot(created.id);
  }catch(error){toast(error.message||"Botを作成できませんでした")}
 });
 async function selectBot(id){
  selectedBotId=String(id);await loadMyBots();
  try{selectedBot=await api("/bots/"+encodeURIComponent(id));await renderDetail()}catch(error){$("detail").replaceChildren(node("div","empty",error.message));}
 }
 function field(label,id,type="text",value="",placeholder=""){
  const wrap=node("div","field"),lab=node("label","",label);lab.htmlFor=id;
  const input=document.createElement(type==="textarea"?"textarea":"input");input.id=id;if(type!=="textarea")input.type=type;input.value=String(value??"");input.placeholder=placeholder;
  wrap.append(lab,input);return wrap;
 }
 function section(title,description=""){
  const wrap=node("section","");wrap.append(node("h3","",title));if(description)wrap.append(node("p","hint",description));return wrap;
 }
 async function renderDetail(){
  const host=$("detail");host.replaceChildren();
  if(!selectedBot){host.append(node("div","empty","Botを選択してください"));return}
  const header=node("div","row");header.append(avatar(selectedBot.name,selectedBot.icon_url));
  const heading=node("div","botcopy");heading.append(node("h2","",selectedBot.name),node("small","muted",statusNames[selectedBot.status]||selectedBot.status));header.append(heading,node("span","status "+selectedBot.status,statusNames[selectedBot.status]||selectedBot.status));host.append(header);
  const reviewNote=String(selectedBot.review_note||"");if(reviewNote)host.append(node("div","note","審査からの連絡："+reviewNote));
  host.append(node("div","sep"));
  const basic=section("基本情報","Bot名・説明・アイコン・カテゴリー・公開設定を編集します。");
  const name=field("Bot名","botName","text",selectedBot.name),description=field("説明","botDescription","textarea",selectedBot.description),icon=field("アイコンURL","botIcon","url",selectedBot.icon_url||"","https://...");
  const category=field("カテゴリー","botCategory","text",selectedBot.category||"utility");
  const visibilityWrap=node("div","field"),visibilityLabel=node("label","","公開設定");visibilityLabel.htmlFor="botVisibility";
  const visibility=document.createElement("select");visibility.id="botVisibility";
  [["private","非公開"],["public","公開（審査が必要）"]].forEach(([value,label])=>{const option=node("option","",label);option.value=value;visibility.append(option)});
  visibility.value=selectedBot.visibility;visibilityWrap.append(visibilityLabel,visibility);
  const save=button("基本情報を保存",async()=>{
   try{await api("/bots/"+encodeURIComponent(selectedBotId),{method:"PATCH",body:{name:$("botName").value.trim(),description:$("botDescription").value.trim(),iconUrl:$("botIcon").value.trim(),category:$("botCategory").value.trim(),visibility:$("botVisibility").value}});toast("Bot情報を保存しました");await selectBot(selectedBotId)}
   catch(error){toast(error.message)}
  },"");
  basic.append(name,description,icon,category,visibilityWrap,save);
  if(selectedBot.visibility==="public"&&["draft","rejected"].includes(selectedBot.status)){
   basic.append(button("公開審査を申請",async()=>{try{await api("/bots/"+encodeURIComponent(selectedBotId)+"/publish",{method:"POST",body:{}});toast("公開審査を申請しました");await selectBot(selectedBotId)}catch(error){toast(error.message)}}));
  }
  host.append(basic,node("div","sep"));
  const tokenSection=section("Botトークン","トークンは発行時に一度だけ表示されます。再表示はできないため、外部サーバーの環境変数へ安全に保存してください。");
  const tokenHost=node("div","stack");tokenSection.append(tokenHost);
  const issueToken=button("新しいトークンを発行",async()=>{
   if(!confirm("新しいBotトークンを発行しますか？発行後に外部サーバーへ保存してください。"))return;
   try{const result=await api("/bots/"+encodeURIComponent(selectedBotId)+"/tokens",{method:"POST",body:{}});const box=node("div","tokenbox");box.append(node("strong","","このトークンは今回だけ表示されます"),node("div","token",result.token),button("トークンをコピー",async()=>{await navigator.clipboard.writeText(result.token);toast("コピーしました")},"secondary"));tokenHost.prepend(box);toast("トークンを発行しました");await loadTokens(tokenHost)}catch(error){toast(error.message)}
  },"");
  tokenSection.append(issueToken);host.append(tokenSection,node("div","sep"));
  const commandSection=section("スラッシュコマンド","最大25件。Botは登録したコマンドを /help のように受け取ると、command.invoked Webhookを受信します。");
  const commands=field("コマンド定義（JSON）","botCommands","textarea","[]");
  const commandSave=button("コマンドを保存",async()=>{
   try{const value=JSON.parse($("botCommands").value||"[]");if(!Array.isArray(value))throw new Error("JSONは配列で入力してください");const result=await api("/bots/"+encodeURIComponent(selectedBotId)+"/commands",{method:"PUT",body:{commands:value}});$("botCommands").value=JSON.stringify(result.commands||value,null,2);toast("コマンドを保存しました")}
   catch(error){toast(error.message||"コマンドJSONを確認してください")}
  },"");
  commandSection.append(commands,commandSave,node("p","hint",'例: [{"name":"help","description":"Botの使い方を表示","options":[]}]'));host.append(commandSection,node("div","sep"));
  const webhookSection=section("Webhook設定","外部サーバーのHTTPS URLを登録します。シークレットは登録時に一度だけ表示されます。");
  webhookSection.append(field("Webhook URL","botWebhookUrl","url","","https://your-server.example/webhook"));
  const eventList=node("div","");["message.created","command.invoked"].forEach(name=>{const label=node("label","checkboxline"),input=document.createElement("input");input.type="checkbox";input.value=name;input.name="botWebhookEvent";label.append(input,document.createTextNode(name));eventList.append(label)});webhookSection.append(eventList);
  const webhookActions=node("div","actions");
  webhookActions.append(button("Webhookを保存",async()=>{
   const url=$("botWebhookUrl").value.trim(),events=[...webhookSection.querySelectorAll('input[name="botWebhookEvent"]:checked')].map(input=>input.value);
   try{const result=await api("/bots/"+encodeURIComponent(selectedBotId)+"/webhook",{method:"POST",body:{url,events}});const box=node("div","tokenbox");box.append(node("b","","Webhook署名シークレット（今回のみ）"),node("div","token",result.secret),button("シークレットをコピー",async()=>{await navigator.clipboard.writeText(result.secret);toast("コピーしました")}));webhookSection.append(box);toast("Webhookを保存しました")}
   catch(error){toast(error.message)}
  },""),button("テスト送信",async()=>{try{await api("/bots/"+encodeURIComponent(selectedBotId)+"/webhook/test",{method:"POST",body:{}});toast("Webhookへテストイベントを送信しました")}catch(error){toast(error.message)}}),button("無効化",async()=>{try{await api("/bots/"+encodeURIComponent(selectedBotId)+"/webhook",{method:"DELETE"});toast("Webhookを無効化しました")}catch(error){toast(error.message)}},"danger"));
  webhookSection.append(webhookActions);host.append(webhookSection,node("div","sep"));
  const installs=section("インストール先","Botが追加されているコミュニティと現在の権限です。");
  const installHost=node("div","stack");installs.append(installHost);
  installs.append(button("コミュニティへBotを追加",()=>openInstallFlow(selectedBot),""));
  host.append(installs);
  await Promise.all([loadTokens(tokenHost),loadCommands($("botCommands")),loadWebhook($("botWebhookUrl"),webhookSection),loadInstallations(installHost)]);
 }
 async function loadTokens(host){
  try{
   const result=await api("/bots/"+encodeURIComponent(selectedBotId)+"/tokens");host.querySelectorAll("[data-token-row]").forEach(row=>row.remove());
   (result.items||[]).forEach(item=>{const row=node("div","row between");row.dataset.tokenRow="1";const copy=node("div","botcopy");copy.append(node("b","",item.token_prefix+"…"),node("small","", "発行: "+new Date(item.created_at).toLocaleString("ja-JP")+(item.last_used_at?" ・最終利用: "+new Date(item.last_used_at).toLocaleString("ja-JP"):" ・未使用")));row.append(copy);if(!item.revoked_at)row.append(button("失効",async()=>{if(!confirm("このトークンを失効しますか？"))return;try{await api("/bots/"+encodeURIComponent(selectedBotId)+"/tokens/"+encodeURIComponent(item.id),{method:"DELETE"});toast("トークンを失効しました");await loadTokens(host)}catch(error){toast(error.message)}},"danger"));host.append(row)});
   if(!(result.items||[]).length)host.append(node("div","hint","発行済みトークンはありません"));
  }catch(error){host.append(node("div","hint","トークン一覧を取得できませんでした: "+error.message))}
 }
 async function loadCommands(textarea){
  try{const result=await api("/bots/"+encodeURIComponent(selectedBotId)+"/commands");textarea.value=JSON.stringify(result.items||[],null,2)}catch(error){textarea.value="[]";console.warn(error)}
 }
 async function loadWebhook(input,section){
  try{
   const result=await api("/bots/"+encodeURIComponent(selectedBotId)+"/webhook");
   if(!result.configured)return;
   input.value=result.url||"";
   section.querySelectorAll('input[name="botWebhookEvent"]').forEach(check=>check.checked=(result.events||[]).includes(check.value));
   const info=node("p","hint","最終配信: "+(result.lastDeliveryAt?new Date(result.lastDeliveryAt).toLocaleString("ja-JP"):"未送信")+" ・HTTP "+(result.lastStatusCode??"—")+(result.lastError?" ・"+result.lastError:""));
   section.append(info);
  }catch(error){console.warn(error)}
 }
 async function loadInstallations(host){
  try{
   const result=await api("/bots/"+encodeURIComponent(selectedBotId)+"/installations");host.replaceChildren();
   (result.items||[]).forEach(item=>{
    const row=node("div","row between"),copy=node("div","botcopy");copy.append(node("b","",item.community_name||item.community_id),node("small","",Object.entries(item.permissions||{}).filter(([,v])=>v).map(([k])=>({readMessages:"メッセージ閲覧",sendMessages:"メッセージ送信",useCommands:"コマンド実行"}[k]||k)).join("・")||"権限なし"));
    row.append(copy,node("span","status",item.status==="active"?"追加済み":"削除済み"));host.append(row)
   });
   if(!(result.items||[]).length)host.append(node("div","hint","追加先のコミュニティはありません"));
  }catch(error){host.append(node("div","hint","インストール情報を取得できませんでした: "+error.message))}
 }
 async function getCommunities(){
  const result=await api("/communities");return Array.isArray(result)?result:(Array.isArray(result.items)?result.items:[]);
 }
 async function openInstallFlow(bot){
  try{
   const communities=await getCommunities(),active=communities.filter(c=>c&&c.id);
   if(!active.length){toast("追加できるコミュニティがありません");return}
   const panel=node("div","panel");panel.style.marginTop="14px";
   panel.append(node("h3","","Botを追加するコミュニティを選択"));
   const select=document.createElement("select");active.forEach(c=>{const opt=node("option","",c.name||c.id);opt.value=c.id;select.append(opt)});panel.append(select);
   const permissions={readMessages:"メッセージ閲覧",sendMessages:"メッセージ送信",useCommands:"スラッシュコマンド実行"};
   const checks={};Object.entries(permissions).forEach(([key,label])=>{const row=node("label","checkboxline"),check=document.createElement("input");check.type="checkbox";check.checked=key==="sendMessages";row.append(check,document.createTextNode(label));panel.append(row);checks[key]=check});
   const actions=node("div","actions");actions.append(button("追加",async()=>{
    const selected=Object.fromEntries(Object.entries(checks).map(([key,input])=>[key,input.checked]));
    try{await api("/bots/"+encodeURIComponent(bot.id)+"/installations",{method:"POST",body:{communityId:select.value,permissions:selected}});toast("コミュニティにBotを追加しました");panel.remove();if(selectedBotId===bot.id)await selectBot(bot.id)}catch(error){toast(error.message)}
   },""));
   actions.append(button("キャンセル",()=>panel.remove()));panel.append(actions);
   if(selectedBotId===bot.id)$("detail").append(panel);else{
    const card=document.querySelector('[data-directory-bot="'+CSS.escape(bot.id)+'"]');(card||$("directory")).append(panel)
   }
  }catch(error){toast(error.message||"コミュニティ一覧を取得できませんでした")}
 }
 async function loadDirectory(){
  const host=$("directory");host.replaceChildren(node("div","empty","読み込み中…"));
  try{
   const query=$("directoryQuery").value.trim(),result=await api("/bots/directory"+(query?"?q="+encodeURIComponent(query):""));host.replaceChildren();
   (result.items||[]).forEach(bot=>{
    const card=node("article","directory-card");card.dataset.directoryBot=bot.id;
    const top=node("div","topline");top.append(avatar(bot.name,bot.icon_url),node("b","",bot.name));card.append(top,node("p","",bot.description||"説明なし"));
    card.append(node("span","status approved",bot.category||"Bot"));
    card.append(button("コミュニティに追加",()=>openInstallFlow(bot),""));
    host.append(card);
   });
   if(!(result.items||[]).length)host.append(node("div","empty","公開中のBotはありません"));
  }catch(error){host.replaceChildren(node("div","empty","Bot一覧を取得できませんでした: "+error.message))}
 }
 $("refreshDirectory").addEventListener("click",loadDirectory);
 $("directoryQuery").addEventListener("input",()=>{clearTimeout(searchTimer);searchTimer=setTimeout(loadDirectory,280)});
 async function loadReview(){
  const host=$("reviewQueue");host.replaceChildren(node("div","empty","読み込み中…"));
  try{
   const result=await api("/bots/review/queue");host.replaceChildren();
   (result.items||[]).forEach(bot=>{
    const card=node("article","panel"),row=node("div","row");row.append(avatar(bot.name,bot.icon_url));const copy=node("div","botcopy");copy.append(node("b","",bot.name),node("small","",bot.description||"説明なし"));row.append(copy);card.append(row);
    card.append(node("p","hint","申請者: "+bot.owner_user_id+" ・申請: "+(bot.submitted_at?new Date(bot.submitted_at).toLocaleString("ja-JP"):"—")));
    const note=node("input");note.placeholder="審査メモ（任意）";card.append(note);
    const actions=node("div","actions");actions.append(button("承認",()=>reviewBot(bot.id,"approve",note.value),""));
    actions.append(button("差し戻し",()=>reviewBot(bot.id,"reject",note.value),"secondary"));
    actions.append(button("停止",()=>reviewBot(bot.id,"suspend",note.value),"danger"));card.append(actions);host.append(card)
   });
   if(!(result.items||[]).length)host.append(node("div","empty","審査待ちのBotはありません"));
  }catch(error){host.replaceChildren(node("div","empty","審査キューを利用できません: "+error.message))}
 }
 async function reviewBot(id,action,note){try{await api("/bots/"+encodeURIComponent(id)+"/review",{method:"POST",body:{action,note}});toast("審査結果を保存しました");await loadReview()}catch(error){toast(error.message)}}
 $("refreshReview").addEventListener("click",loadReview);
 init();
})();