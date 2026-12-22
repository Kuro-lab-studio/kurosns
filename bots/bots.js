(() => {
 "use strict";
 const config=window.KURO_SNS_CONFIG||{};
 const API_BASE=String(config.apiBase||"/api").replace(/\/$/,"");
 const SUPABASE_PROXY_BASE=String(config.supabaseProxyBase||(API_BASE+"/supabase-proxy")).replace(/\/$/,"");
 let accessToken="",supabaseClient=null,currentTab="mine",myBots=[],selectedBotId="",selectedBot=null,toastTimer=null,searchTimer=null;
 const $=id=>document.getElementById(id);
 const esc=value=>String(value??"");
 const statusNames={draft:"非公開・下書き",pending:"審査待ち",approved:"公開中",rejected:"差し戻し",suspended:"停止中",deleted:"削除済み"};
 function node(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el}
 function toast(message){const target=$("toast");target.textContent=String(message||"");target.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>target.hidden=true,3600)}
 function button(label,handler,kind="secondary"){const el=node("button","btn "+kind,label);el.type="button";el.addEventListener("click",handler);return el}
 function avatar(name,url){const box=node("div","avatar");if(url){const img=document.createElement("img");img.src=url;img.alt="";img.loading="lazy";img.onerror=()=>{box.textContent=(String(name||"B")[0]||"B").toUpperCase()};box.appendChild(img)}else box.textContent=(String(name||"B")[0]||"B").toUpperCase();return box}

 const pendingImageUploads=new Set();
 const PROFILE_IMAGE_EXTENSIONS={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"};
 async function uploadBotProfileImage(file){
  if(!supabaseClient)throw new Error("画像アップロード用のSupabase接続を確認できません");
  const mime=String(file&&file.type||"").toLowerCase();
  const extension=PROFILE_IMAGE_EXTENSIONS[mime];
  if(!extension)throw new Error("画像はJPEG・PNG・WebPに対応しています");
  if(!file.size||file.size>5*1024*1024)throw new Error("画像は5MB以下にしてください");
  const {data:authData,error:authError}=await supabaseClient.auth.getUser();
  if(authError)throw authError;
  const user=authData&&authData.user;
  if(!user||!user.id)throw new Error("ログインセッションを確認できません");
  const path=String(user.id)+"/avatar-"+crypto.randomUUID()+"."+extension;
  const {data:uploaded,error}=await supabaseClient.storage.from("avatars").upload(path,file,{
   cacheControl:"3600",contentType:mime,upsert:false
  });
  if(error)throw error;
  const {data:publicAsset}=supabaseClient.storage.from("avatars").getPublicUrl(uploaded.path);
  if(!publicAsset||!publicAsset.publicUrl)throw new Error("Supabaseの画像URLを取得できません");
  return publicAsset.publicUrl;
 }
 function addImageUploader(host,urlInput){
  const uploadLabel=node("label","hint","画像ファイルからアップロード（JPEG・PNG・WebP／5MB以下）");
  const picker=document.createElement("input");
  picker.type="file";picker.accept="image/jpeg,image/png,image/webp";
  const preview=node("div","image-preview");
  const drawPreview=()=>{
   preview.replaceChildren();
   const url=String(urlInput.value||"").trim();
   if(!url)return;
   const image=document.createElement("img");
   image.src=url;image.alt="アップロード画像のプレビュー";image.loading="lazy";
   image.style.cssText="display:block;max-width:100%;max-height:140px;object-fit:cover;border-radius:10px;margin-top:8px";
   image.onerror=()=>{image.remove()};
   preview.appendChild(image);
  };
  urlInput.addEventListener("input",drawPreview);
  picker.addEventListener("change",()=>{
   const file=picker.files&&picker.files[0];
   if(!file)return;
   const task=(async()=>{
    picker.disabled=true;
    try{
     const url=await uploadBotProfileImage(file);
     urlInput.value=url;urlInput.dispatchEvent(new Event("input"));
     toast("画像をアップロードしました。保存するとBotプロフィールに反映されます");
    }catch(error){toast(error.message||"画像をアップロードできませんでした")}
    finally{picker.value="";picker.disabled=false}
   })();
   pendingImageUploads.add(task);
   task.then(()=>pendingImageUploads.delete(task));
  });
  host.append(uploadLabel,picker,preview);
  drawPreview();
 }
 async function waitForImageUploads(){
  while(pendingImageUploads.size)await Promise.all([...pendingImageUploads]);
 }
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
    const client=supabaseClient=window.supabase.createClient(config.supabaseUrl,config.supabaseAnonKey,{global:{fetch:proxyFetch},auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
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
 addImageUploader($("newIcon").parentElement,$("newIcon"));
 addImageUploader($("newBanner").parentElement,$("newBanner"));
 $("createForm").addEventListener("submit",async event=>{
  event.preventDefault();
  await waitForImageUploads();
  const payload={name:$("newName").value.trim(),description:$("newDescription").value.trim(),iconUrl:$("newIcon").value.trim(),bannerUrl:$("newBanner").value.trim(),websiteUrl:$("newWebsite").value.trim(),socials:{x:$("newX").value.trim(),instagram:$("newInstagram").value.trim(),github:$("newGithub").value.trim()},category:$("newCategory").value,visibility:$("newVisibility").value};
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
  const header=node("div","row");header.append(avatar(selectedBot.name,selectedBot.iconUrl||selectedBot.icon_url||""));
  const heading=node("div","botcopy");heading.append(node("h2","",selectedBot.name),node("small","muted",statusNames[selectedBot.status]||selectedBot.status));header.append(heading,node("span","status "+selectedBot.status,statusNames[selectedBot.status]||selectedBot.status));host.append(header);
  const reviewNote=String(selectedBot.review_note||"");if(reviewNote)host.append(node("div","note","審査からの連絡："+reviewNote));
  host.append(node("div","sep"));
  const basic=section("プロフィール","通常ユーザーと同じプロフィール画面に表示されます。BotユーザーIDは作成後に変更できません。");
  const handle=field("BotユーザーID（変更不可）","botHandle","text",selectedBot.handle||"");
  handle.querySelector("input").readOnly=true;
  const name=field("表示名","botName","text",selectedBot.name),description=field("自己紹介・説明","botDescription","textarea",selectedBot.description),icon=field("プロフィール画像URL","botIcon","url",selectedBot.iconUrl||selectedBot.icon_url||"","https://...");
  const banner=field("ヘッダー画像URL","botBanner","url",selectedBot.bannerUrl||"","https://...");
  const iconInput=icon.querySelector("input"),bannerInput=banner.querySelector("input");
  addImageUploader(icon,iconInput);addImageUploader(banner,bannerInput);
  const website=field("Webサイト","botWebsite","url",selectedBot.websiteUrl||"","https://...");
  const socials=selectedBot.socialLinks||{};
  const socialX=field("X","botSocialX","url",socials.x||"","https://x.com/...");
  const socialInstagram=field("Instagram","botSocialInstagram","url",socials.instagram||"","https://instagram.com/...");
  const socialGithub=field("GitHub","botSocialGithub","url",socials.github||"","https://github.com/...");
  const category=field("カテゴリー","botCategory","text",selectedBot.category||"utility");
  const visibilityWrap=node("div","field"),visibilityLabel=node("label","","公開設定");visibilityLabel.htmlFor="botVisibility";
  const visibility=document.createElement("select");visibility.id="botVisibility";
  [["private","非公開"],["public","公開（審査が必要）"]].forEach(([value,label])=>{const option=node("option","",label);option.value=value;visibility.append(option)});
  visibility.value=selectedBot.visibility;visibilityWrap.append(visibilityLabel,visibility);
  const save=button("基本情報を保存",async()=>{
   try{await waitForImageUploads();await api("/bots/"+encodeURIComponent(selectedBotId),{method:"PATCH",body:{name:$("botName").value.trim(),description:$("botDescription").value.trim(),iconUrl:$("botIcon").value.trim(),bannerUrl:$("botBanner").value.trim(),websiteUrl:$("botWebsite").value.trim(),socials:{x:$("botSocialX").value.trim(),instagram:$("botSocialInstagram").value.trim(),github:$("botSocialGithub").value.trim()},category:$("botCategory").value.trim(),visibility:$("botVisibility").value}});toast("Botプロフィールを保存しました");await selectBot(selectedBotId)}
   catch(error){toast(error.message)}
  },"");
  basic.append(handle,name,description,icon,banner,website,socialX,socialInstagram,socialGithub,category,visibilityWrap,save);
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
  const githubSection=section("GitHub連携","このBotに複数のGitHubリポジトリを追加できます。リポジトリごとに通知先チャンネルを選べます。");
  host.append(githubSection,node("div","sep"));
  await loadGithubIntegrations(githubSection);
  const installs=section("インストール先","Botが追加されているコミュニティと現在の権限です。");
  const installHost=node("div","stack");installs.append(installHost);
  installs.append(button("コミュニティへBotを追加",()=>openInstallFlow(selectedBot),""));
  host.append(installs);
  await Promise.all([loadTokens(tokenHost),loadCommands($("botCommands")),loadWebhook($("botWebhookUrl"),webhookSection),loadInstallations(installHost)]);
 }

 function showGithubWebhookSetup(host,result){
  const box=node("div","tokenbox");
  box.append(node("strong","","GitHub側のWebhook設定"));
  box.append(node("p","hint","GitHubにKuroアカウントでログインし、対象リポジトリの Settings → Webhooks → Add webhook を開いてください。"));
  const urlLabel=node("small","muted","Payload URL");
  const urlValue=node("div","token",result.webhookUrl);
  const secretLabel=node("small","muted","Secret（この画面でのみ表示）");
  const secretValue=node("div","token",result.secret);
  box.append(urlLabel,urlValue,button("Webhook URLをコピー",async()=>{await navigator.clipboard.writeText(result.webhookUrl);toast("Webhook URLをコピーしました")}),secretLabel,secretValue,button("Secretをコピー",async()=>{await navigator.clipboard.writeText(result.secret);toast("Secretをコピーしました")}));
  const instructions=node("p","hint","Content type は application/json。GitHubのイベント選択は Issues / Pull requests / Pull request reviews / Issue comments のうち、Portalで選んだものを有効にしてください。");
  box.append(instructions);
  const repo=String(result.repository||"");
  if(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)){
   const link=document.createElement("a");link.className="btn";link.href="https://github.com/"+repo+"/settings/hooks/new";link.target="_blank";link.rel="noopener noreferrer";link.textContent="GitHubのWebhook設定を開く ↗";box.append(link);
  }
  if(result.warning)box.append(node("p","hint",result.warning));
  host.prepend(box);
 }
 async function loadGithubIntegrations(host){
  host.replaceChildren(node("div","hint","GitHub連携を読み込んでいます…"));
  const botPath="/bots/"+encodeURIComponent(selectedBotId);
  try{
   const [optionsResult,integrationResult]=await Promise.all([
    api(botPath+"/integration-options"),
    api(botPath+"/integrations")
   ]);
   const options=Array.isArray(optionsResult.items)?optionsResult.items:[];
   host.replaceChildren();
   const form=node("div","stack");
   const repoField=field("GitHubリポジトリ（owner/repository）","githubRepository","text","","Kuro-lab-studio/kurosns");
   const destinationField=node("div","field"),destinationLabel=node("label","","通知先チャンネル"),destination=document.createElement("select");
   destination.id="githubDestination";destinationLabel.htmlFor=destination.id;
   const placeholder=node("option","","通知先チャンネルを選択");
   placeholder.value="";placeholder.disabled=true;placeholder.selected=true;destination.append(placeholder);
   const groups=new Map();
   options.forEach(option=>{
    const communityId=String(option.community_id||"");
    if(!groups.has(communityId)){
     const group=document.createElement("optgroup");
     group.label=String(option.community_name||"コミュニティ");
     groups.set(communityId,group);destination.append(group);
    }
    const item=node("option","","#"+(option.channel_name||"チャンネル"));
    item.value=communityId+"|"+String(option.channel_id||"");
    groups.get(communityId).append(item);
   });
   if(!options.length){
    const item=node("option","","Botをコミュニティに追加すると選択できます");
    item.value="";item.disabled=true;destination.append(item);destination.disabled=true;
   }
   destinationField.append(destinationLabel,destination);
   const eventWrap=node("div","field"),eventLabel=node("label","","受信するイベント");eventWrap.append(eventLabel);
   const eventDefinitions=[
    ["issues","Issues（作成・担当者変更・更新・クローズ等）",true],
    ["pull_request","Pull Requests（作成・レビュー依頼・更新等）",true],
    ["pull_request_review","レビュー結果（承認・変更要求等）",true],
    ["issue_comment","Issue / PR コメント（投稿ごとに通知）",false]
   ];
   const eventChecks={};
   eventDefinitions.forEach(([value,label,checked])=>{
    const row=node("label","checkboxline"),input=document.createElement("input");input.type="checkbox";input.value=value;input.checked=checked;input.disabled=!options.length;input.name="githubIntegrationEvent";
    row.append(input,document.createTextNode(label));eventWrap.append(row);eventChecks[value]=input;
   });
   const add=button("このBotにGitHubリポジトリを追加",async()=>{
    const repository=$("githubRepository").value.trim(),destinationParts=destination.value.split("|");
    const events=Object.entries(eventChecks).filter(([,input])=>input.checked).map(([value])=>value);
    if(!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository)){toast("owner/repository 形式で入力してください");return}
    if(destinationParts.length!==2||!destinationParts[0]||!destinationParts[1]){toast("通知先チャンネルを選択してください");return}
    if(!events.length){toast("受信するイベントを1つ以上選択してください");return}
    add.disabled=true;
    try{
     const result=await api(botPath+"/integrations",{method:"POST",body:{repository,communityId:destinationParts[0],channelId:destinationParts[1],events}});
     showGithubWebhookSetup(host,result);$("githubRepository").value="";
     toast("GitHub連携を追加しました。GitHub側にもWebhookを登録してください。");
     await refreshGithubIntegrationList(listHost,botPath);
    }catch(error){toast(error.message||"GitHub連携を追加できませんでした")}
    finally{add.disabled=false}
   },"");
   add.disabled=!options.length;
   const emptyReason=optionsResult.reason==="send_messages_permission_required"
    ?"Botはコミュニティに追加されていますが、「メッセージ送信」権限がありません。下から権限を付け直せます。"
    :optionsResult.reason==="bot_not_installed"
     ?"通知先を選ぶ前に、先にBotをコミュニティへ追加してください。下の欄で追加先を選べます。"
     :"送信可能なチャンネルがありません。下からチャンネルのあるコミュニティを選んでBotを追加できます。";
   const formHint=node("p","hint",options.length
    ?"通知先は、このBotが追加済みで「メッセージ送信」権限を持つチャンネルから選べます。"
    :emptyReason);
   form.append(repoField,destinationField,eventWrap,add,formHint);

   if(!options.length){
    const setup=node("div","tokenbox");
    setup.append(node("strong","","通知先チャンネルを使えるようにする"));
    setup.append(node("p","hint","コミュニティを選択してBotを追加します。GitHub通知を投稿するため「メッセージ送信」権限だけを付与します。"));
    try{
     const communities=(await getCommunities()).filter(canInstallBotToCommunity);
     if(!communities.length){
      setup.append(node("p","hint","追加できるコミュニティがありません。コミュニティのオーナー、またはメンバー管理権限を持つ管理者アカウントで操作してください。"));
     }else{
      const communityField=node("div","field"),communityLabel=node("label","","Botを追加するコミュニティ"),communitySelect=document.createElement("select");
      communitySelect.id="githubInstallCommunity";communityLabel.htmlFor=communitySelect.id;
      const communityPlaceholder=node("option","","コミュニティを選択");
      communityPlaceholder.value="";communityPlaceholder.disabled=true;communityPlaceholder.selected=true;communitySelect.append(communityPlaceholder);
      communities.forEach(community=>{
       const option=node("option","",community.name||community.id);option.value=community.id;communitySelect.append(option);
      });
      communityField.append(communityLabel,communitySelect);
      const permissionRow=node("label","checkboxline"),sendPermission=document.createElement("input");
      sendPermission.type="checkbox";sendPermission.checked=true;
      permissionRow.append(sendPermission,document.createTextNode("メッセージ送信を許可する（GitHub通知の投稿に必要）"));
      const install=button("Botを追加してチャンネルを読み込む",async()=>{
       if(!communitySelect.value){toast("コミュニティを選択してください");return}
       if(!sendPermission.checked){toast("GitHub通知にはメッセージ送信権限が必要です");return}
       install.disabled=true;
       try{
        await api(botPath+"/installations",{method:"POST",body:{communityId:communitySelect.value,permissions:{readMessages:false,sendMessages:true,useCommands:false}}});
        toast("Botを追加しました。通知先チャンネルを読み込みます。");
        await selectBot(selectedBotId);
       }catch(error){
        toast(error.message||"Botを追加できませんでした");
        install.disabled=false;
       }
      },"");
      const updateInstallState=()=>{install.disabled=!communitySelect.value||!sendPermission.checked};
      communitySelect.addEventListener("change",updateInstallState);
      sendPermission.addEventListener("change",updateInstallState);
      updateInstallState();
      setup.append(communityField,permissionRow,install);
     }
    }catch(error){
     setup.append(node("p","hint","コミュニティ一覧を取得できませんでした: "+error.message));
    }
    form.append(setup);
   }

   host.append(form,node("div","sep"));
   const listHost=node("div","stack");host.append(node("h3","","登録済みGitHub連携"),listHost);
   await refreshGithubIntegrationList(listHost,botPath,integrationResult);
  }catch(error){
   host.replaceChildren(node("p","hint","GitHub連携の設定を読み込めませんでした: "+error.message));
  }
 }
 async function refreshGithubIntegrationList(host,botPath,cachedResult){
  try{
   const result=cachedResult||await api(botPath+"/integrations"),items=Array.isArray(result.items)?result.items:[];
   host.replaceChildren();
   if(!items.length){host.append(node("div","empty","GitHubリポジトリはまだ連携されていません"));return}
   items.forEach(item=>{
    const card=node("div","tokenbox"),head=node("div","row between"),copy=node("div","botcopy");
    copy.append(node("strong","",item.repository_full_name),node("small","",((item.community_name||"コミュニティ")+" / #"+(item.channel_name||"チャンネル"))));
    head.append(copy,node("span","status "+(item.active?"approved":"suspended"),item.active?"稼働中":"停止中"));card.append(head);
    const eventLabels={issues:"Issues",pull_request:"Pull Requests",pull_request_review:"レビュー",issue_comment:"コメント"};
    card.append(node("p","hint","通知イベント: "+(item.events||[]).map(event=>eventLabels[event]||event).join("・")));
    card.append(node("p","hint","最終イベント: "+(item.last_event_at?new Date(item.last_event_at).toLocaleString("ja-JP"):"未受信")+(item.last_error?" ・ エラー: "+item.last_error:"")));
    const actions=node("div","actions");
    actions.append(button(item.active?"連携を停止":"再開・Secret再発行",async()=>{
     try{
      if(item.active){await api(botPath+"/integrations/"+encodeURIComponent(item.id),{method:"DELETE"});toast("GitHub連携を停止しました")}
      else{const rotated=await api(botPath+"/integrations/"+encodeURIComponent(item.id)+"/rotate-secret",{method:"POST",body:{}});showGithubWebhookSetup(host,rotated);toast("連携を再開しました。GitHub側のSecretも更新してください。")}
      await refreshGithubIntegrationList(host,botPath);
     }catch(error){toast(error.message)}
    },item.active?"danger":""));
    if(item.active)actions.append(button("Secretを再発行",async()=>{
     if(!confirm("Secretを再発行します。GitHub側のWebhook Secretも新しい値に変更する必要があります。"))return;
     try{const rotated=await api(botPath+"/integrations/"+encodeURIComponent(item.id)+"/rotate-secret",{method:"POST",body:{}});showGithubWebhookSetup(host.parentElement,rotated);toast("Secretを再発行しました")}
     catch(error){toast(error.message)}
    }));
    card.append(actions);host.append(card);
   });
  }catch(error){host.replaceChildren(node("p","hint","連携一覧を取得できませんでした: "+error.message))}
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
 function canInstallBotToCommunity(community){
  if(!community||!community.id)return false;
  const role=String(community.role||"").toLowerCase();
  const permissions=community.permissions&&typeof community.permissions==="object"?community.permissions:{};
  return community.superAdmin===true||role==="owner"||permissions.all===true||permissions.manageMembers===true;
 }
 async function getCommunities(){
  const result=await api("/communities");return Array.isArray(result)?result:(Array.isArray(result.items)?result.items:[]);
 }
 async function openInstallFlow(bot){
  try{
   const communities=await getCommunities(),active=communities.filter(canInstallBotToCommunity);
   if(!active.length){toast("Botを追加できる管理権限のあるコミュニティがありません");return}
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