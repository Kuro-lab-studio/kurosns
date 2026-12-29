const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const now=()=>Date.now(), id=()=>crypto.randomUUID();
const STORY_LIFETIME_MS=24*60*60*1000;
// Temporary login gate relief: 20 requests per IP / 10 minutes until 2026-12-28 15:30 JST.
// The standard cap remains 8 and resumes automatically after the configured expiry.

const STICKER_ASSET_PREFIX="https://cprvpphlfpmiegjiutjn.supabase.co/storage/v1/object/public/kuro-store-assets/stickers/";
const STICKER_CLOUDINARY_ORIGIN="https://res.cloudinary.com";
const STICKER_CLOUDINARY_PATH_PREFIX="/obh7ipic/image/upload/";
export function stickerAssetGatewayUrl(value){
 let parsed;try{parsed=new URL(String(value||""))}catch{return ""}
 if(parsed.protocol!=="https:"||parsed.username||parsed.password)return "";
 // Current KURO SNS sticker packs are stored in the dedicated Cloudinary folder.
 // Restrict the host, cloud name and public-ID folder so unrelated image URLs cannot
 // be smuggled into message payloads or returned by the public sticker catalogue.
 if(parsed.origin===STICKER_CLOUDINARY_ORIGIN&&
    parsed.pathname.startsWith(STICKER_CLOUDINARY_PATH_PREFIX)&&
    parsed.pathname.includes("/kurosns/stickers/"))return parsed.href;
 // Backward compatibility for sticker packs saved before the Cloudinary migration.
 if(parsed.pathname==="/api/kuro-storage-relay"){
  const resource=String(parsed.searchParams.get("resource")||"");
  if(!resource.startsWith("/storage/v1/object/public/kuro-store-assets/stickers/"))return "";
  try{const direct=new URL(resource,"https://cprvpphlfpmiegjiutjn.supabase.co");return direct.origin==="https://cprvpphlfpmiegjiutjn.supabase.co"&&direct.pathname.startsWith("/storage/v1/object/public/kuro-store-assets/stickers/")?direct.href:""}catch{return ""}
 }
 if(parsed.origin!=="https://cprvpphlfpmiegjiutjn.supabase.co"||!parsed.pathname.startsWith("/storage/v1/object/public/kuro-store-assets/stickers/"))return "";
 return parsed.href;
}
function normalizeStoredSticker(value){
 if(!value||typeof value!=="object"||String(value.id||"")!=="custom")return value||null;
 const imageUrl=stickerAssetGatewayUrl(value.imageUrl);
 return imageUrl?{...value,imageUrl}:null;
}
const KURO_STICKER_IDS=new Set(["joy","love","sad","surprise","angry","sleep","ok","clap","heart","sorry","fire","party"]);
async function getPublicStickerPacks(env){
 if(!env.DB_SOCIAL)return [];
 const rows=await all(stmt(env.DB_SOCIAL,"SELECT id,name,description,stickers_json FROM kuro_sns_sticker_packs WHERE is_published=1 ORDER BY sort_order ASC,updated_at DESC"));
 return rows.map(row=>{
  let stickers=[];try{stickers=typeof row.stickers_json==="string"?JSON.parse(row.stickers_json):(row.stickers_json||[])}catch{}
  const items=(Array.isArray(stickers)?stickers:[]).map(sticker=>{
   const imageUrl=stickerAssetGatewayUrl(sticker?.imageUrl);
   if(!imageUrl||!sticker?.id||!sticker?.name)return null;
   return{id:String(sticker.id),name:String(sticker.name).slice(0,60),imageUrl,sortOrder:Number(sticker.sortOrder)||0};
  }).filter(Boolean);
  return{id:String(row.id),name:String(row.name||""),description:String(row.description||""),stickers:items};
 }).filter(pack=>pack.id&&pack.name&&pack.stickers.length);
}
async function normalizeSticker(value,env){
 const stickerId=typeof value==="string"?value:(value&&typeof value==="object"?String(value.id||""):"");
 if(KURO_STICKER_IDS.has(stickerId))return{id:stickerId};
 if(!value||typeof value!=="object"||stickerId!=="custom")return null;
 const packId=String(value.packId||""),customStickerId=String(value.stickerId||"");
 const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
 if(!uuidPattern.test(packId)||!uuidPattern.test(customStickerId))return null;
 const packs=await getPublicStickerPacks(env);
 const pack=packs.find(item=>String(item.id)===packId);
 const sticker=pack&&Array.isArray(pack.stickers)?pack.stickers.find(item=>String(item.id)===customStickerId):null;
 if(!sticker)return null;
 return{id:"custom",packId,stickerId:customStickerId,name:String(sticker.name||"スタンプ").slice(0,30),imageUrl:sticker.imageUrl};
}

const clientMessageId=value=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value||""))?String(value):id();
const parse=async r=>{try{return await r.json()}catch{return{}}};
function normalizeHashtag(value){
 const raw=String(value||"").trim().replace(/^#/,"").normalize("NFC");
 if(!/^[\p{L}\p{N}_-]{1,64}$/u.test(raw))return "";
 return raw.toLowerCase();
}
function extractHashtags(value){
 const tags=new Set();
 for(const match of String(value||"").normalize("NFC").matchAll(/#([\p{L}\p{N}_-]{1,64})(?![\p{L}\p{N}_-])/gu)){
  const tag=normalizeHashtag(match[1]);
  if(tag)tags.add(tag);
 }
 return [...tags];
}
const payload=row=>({...row,...(row.payload?JSON.parse(row.payload):{})});
const MAX_POST_MEDIA_ITEMS=4;
const VIDEO_POST_MIME_TYPES=new Set(["video/mp4","video/webm","video/quicktime"]);
const MAX_VIDEO_UPLOAD_BYTES=100*1024*1024;
const MAX_VIDEO_DURATION_SECONDS=180;
function normalizePostMedia(value){
 const rows=Array.isArray(value)?value:[];
 if(rows.length>MAX_POST_MEDIA_ITEMS)throw new Error("投稿に添付できるメディアは最大4件です");
 return rows.map(item=>{
  const source=typeof item==="string"?{url:item,type:"image"}:(item&&typeof item==="object"&&!Array.isArray(item)?item:null);
  if(!source)throw new Error("添付メディアの形式が正しくありません");
  const url=String(source.url||"").trim();
  if(!url||url.length>2000)throw new Error("添付メディアのURLが正しくありません");
  let parsed;
  try{parsed=new URL(url)}catch{throw new Error("添付メディアのURLが正しくありません")}
  if(parsed.protocol!=="https:"||parsed.username||parsed.password)throw new Error("添付メディアにはHTTPSのURLを指定してください");
  const hint=String(source.type||source.resourceType||source.resource_type||"").toLowerCase();
  const mime=String(source.mime||source.content_type||"").toLowerCase();
  if(hint&&!["image","video"].includes(hint))throw new Error("投稿には画像または動画のみ添付できます");
  const video=hint==="video"||mime.startsWith("video/")||/\.(mp4|webm|mov)$/i.test(parsed.pathname);
  if(video&&mime&&!VIDEO_POST_MIME_TYPES.has(mime))throw new Error("対応していない動画形式です");
  return{url,type:video?"video":"image"};
 });
}
function readPostMedia(value){
 let rows=value;
 if(typeof rows==="string"){try{rows=JSON.parse(rows)}catch{return[]}}
 if(!Array.isArray(rows))return[];
 try{return normalizePostMedia(rows)}catch{return[]}
}
function normalizeChatMedia(body){
 const values=Array.isArray(body?.media)?body.media:(body?.img?[{url:body.img,type:"image"}]:[]);
 return values.slice(0,6).map(item=>{
  const source=typeof item==="string"?{url:item,type:"image"}:(item&&typeof item==="object"?item:{});
  const url=String(source.url||"").trim().slice(0,2000);
  try{const parsed=new URL(url);if(!["https:","http:"].includes(parsed.protocol))return null;}catch{return null;}
  const candidate=String(source.type||"").toLowerCase();
  const type=["image","video","audio","file"].includes(candidate)?candidate:"image";
  return{url,type,name:String(source.name||"").replace(/[\r\n]/g," ").slice(0,120),mime:String(source.mime||"").slice(0,120)};
 }).filter(Boolean);
}
function mediaUrl(item){return typeof item==="string"?item:String(item?.url||"");}
function mediaPreview(media){
 const items=Array.isArray(media)?media.filter(Boolean):[];
 if(!items.length)return "";
 const types=items.map(item=>String(item&&typeof item==="object"?item.type||"image":"image").toLowerCase());
 const labels={image:"写真",video:"動画",audio:"音声",file:"ファイル"};
 if(types.every(type=>type===types[0])){
  const label=labels[types[0]]||"添付ファイル";
  return items.length>1?`${label}（${items.length}件）`:label;
 }
 return `添付ファイル（${items.length}件）`;
}
async function appendGroupSystemEvent(env,groupId,actorId,event){
 const ts=now(),messageId=id(),systemEvent={
  type:String(event.type||"group_update").slice(0,40),
  actorId:String(actorId),
  actorName:String(event.actorName||"ユーザー").slice(0,60)
 };
 if(event.targetId)systemEvent.targetId=String(event.targetId);
 if(event.targetName)systemEvent.targetName=String(event.targetName).slice(0,60);
 if(event.oldName!==undefined)systemEvent.oldName=String(event.oldName).slice(0,40);
 if(event.newName!==undefined)systemEvent.newName=String(event.newName).slice(0,40);
 const messageText=String(event.text||"グループ情報が更新されました").slice(0,500);
 await run(stmt(env.DB_GROUP,"INSERT INTO group_messages(id,group_id,sender_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",messageId,groupId,actorId,messageText,"[]",null,JSON.stringify({systemEvent}),ts));
 await run(stmt(env.DB_GROUP,"UPDATE group_conversations SET updated_at=? WHERE id=?",ts,groupId));
 const recipients=await all(stmt(env.DB_GROUP,"SELECT user_id FROM group_members WHERE group_id=? AND left_at IS NULL",groupId));
 const message={id:messageId,text:messageText,ts,senderId:actorId,systemEvent};
 await broadcastToRecipients(env,recipients.map(row=>row.user_id),[
  {type:"message",eventId:"group-system:"+messageId+":message",conversationId:groupId,group:true,message},
  {type:"group_membership",eventId:"group-system:"+messageId+":membership",groupId}
 ]);
 return message;
}
async function syncConnectedCommunityPresence(env,userId,communityId,active){
 if(!env.REALTIME||!PROFILE_UUID.test(String(userId||""))||!PROFILE_UUID.test(String(communityId||"")))return false;
 try{
  const stub=env.REALTIME.get(env.REALTIME.idFromName("user:"+String(userId)));
  const response=await stub.fetch("https://realtime.internal/presence/community",{
   method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify({userId:String(userId),communityId:String(communityId),active:active===true})
  });
  if(!response.ok)throw new Error("HTTP "+response.status);
  return true;
 }catch(error){
  console.warn("[community-presence] active community sync failed",{userId,communityId,active,error:String(error?.message||error)});
  return false;
 }
}
async function appendCommunitySystemEvent(env,communityId,actorId,event){
 const channel=event.channelId
  ?await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_channels WHERE id=? AND community_id=?",event.channelId,communityId))
  :await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_channels WHERE community_id=? ORDER BY position ASC,created_at ASC LIMIT 1",communityId));
 if(!channel)return null;
 const ts=now(),messageId=id(),systemEvent={
  type:String(event.type||"community_update").slice(0,40),
  actorId:String(actorId),
  actorName:String(event.actorName||"ユーザー").slice(0,60)
 };
 if(event.targetId)systemEvent.targetId=String(event.targetId);
 if(event.targetName)systemEvent.targetName=String(event.targetName).slice(0,60);
 if(event.oldName!==undefined)systemEvent.oldName=String(event.oldName).slice(0,60);
 if(event.newName!==undefined)systemEvent.newName=String(event.newName).slice(0,60);
 const messageText=String(event.text||"コミュニティ情報が更新されました").slice(0,500);
 await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_messages(id,channel_id,author_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",messageId,channel.id,actorId,messageText,"[]",null,JSON.stringify({systemEvent}),ts));
 const recipients=await all(stmt(env.DB_COMMUNITY,"SELECT user_id FROM community_members WHERE community_id=?",communityId));
 const message={id:messageId,text:messageText,ts,senderId:actorId,systemEvent};
 const eventType=String(event.type||"");
 if(["community_created","member_joined","member_added"].includes(eventType)){
  await syncConnectedCommunityPresence(env,String(event.targetId||actorId),communityId,true);
 }else if(["member_left","member_removed","member_banned"].includes(eventType)&&event.targetId){
  await syncConnectedCommunityPresence(env,String(event.targetId),communityId,false);
 }
 await broadcastToRecipients(env,recipients.map(row=>row.user_id),[
  {type:"community_message",eventId:"community-system:"+messageId+":message",communityId,channelId:channel.id,message}
 ]);
 return message;
}
async function appendCommunityWelcomeMessage(env,communityId,joinedUserId){
 const community=await first(stmt(env.DB_COMMUNITY,"SELECT owner_id,settings_json FROM communities WHERE id=?",communityId));
 let settings={};try{settings=JSON.parse(community?.settings_json||"{}")}catch{}
 const welcome=String(settings.welcomeMessage||"").trim().slice(0,500);
 if(!welcome)return null;
 return appendCommunitySystemEvent(env,communityId,community?.owner_id||joinedUserId,{type:"welcome_message",actorName:"コミュニティからのお知らせ",targetId:joinedUserId,text:welcome});
}
const CORS_METHODS="GET,POST,PATCH,PUT,DELETE,OPTIONS";
const CORS_HEADERS="authorization,content-type,apikey,x-client-info,x-supabase-api-version,accept-profile,content-profile,prefer,range,cache-control,x-upsert,x-metadata,x-file-size";
function normalizeOrigin(value){
 try{
  const parsed=new URL(String(value||""));
  if(!["https:","http:"].includes(parsed.protocol)||parsed.username||parsed.password)return "";
  return parsed.origin.toLowerCase();
 }catch{return "";}
}
function corsHeaders(request,env){
 const origin=normalizeOrigin(request.headers.get("Origin"));
 const headers=new Headers({
  "access-control-allow-methods":CORS_METHODS,
  "access-control-allow-headers":CORS_HEADERS,
  "access-control-max-age":"86400",
  "access-control-expose-headers":"cf-ray",
  "vary":"Origin"
 });
 if(origin&&allowedOrigins(env).has(origin))headers.set("access-control-allow-origin",origin);
 return headers;
}
function cors(response,request,env){
 const headers=new Headers(response.headers);
 for(const [name,value] of corsHeaders(request,env))headers.set(name,value);
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
function corsPreflight(request,env){
 const origin=normalizeOrigin(request.headers.get("Origin"));
 if(!origin||!allowedOrigins(env).has(origin))return new Response("Origin not allowed",{status:403});
 return new Response(null,{status:204,headers:corsHeaders(request,env)});
}
function allowedOrigins(env){
 return new Set([...String(env.ALLOWED_ORIGIN||"").split(","),"https://kurosns.cc.cd","https://www.kurosns.cc.cd","https://kuro2.cc.cd","https://kurolab.cc.cd","https://admin.kurolab.cc.cd"].map(normalizeOrigin).filter(Boolean));
}
const PROFILE_COLUMNS="id,username,display_name,bio,avatar_url,website,social_links,kuro_id,updated_at";
const PROFILE_UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function profileFromRow(row){
 const socials=row&&row.social_links&&typeof row.social_links==="object"&&!Array.isArray(row.social_links)?row.social_links:{};
 return{id:String(row.id),name:String(row.display_name||row.username||"ユーザー"),handle:String(row.username||""),avatar:String(row.avatar_url||""),bio:String(row.bio||""),link:cleanPublicUrl(row.website),socials,kuroId:String(row.kuro_id||"")};
}
function cleanPublicUrl(value,fallback=""){
 const raw=String(value===undefined?fallback:value||"").trim().slice(0,2048);
 if(!raw)return "";
 try{const parsed=new URL(raw);return ["https:","http:"].includes(parsed.protocol)?raw:"";}catch{return "";}
}
function cleanSocialLinks(value,fallback={}){
 const source=value&&typeof value==="object"&&!Array.isArray(value)?value:fallback;
 const result={};
 for(const key of ["x","instagram","discord","line"]){
  const item=cleanPublicUrl(source[key]).slice(0,500);
  if(item)result[key]=item;
 }
 return result;
}
const COMMUNITY_ROLE_PERMISSION_KEYS=["manageChannels","manageMembers","manageInvites","moderateMessages","sendMessages","attachFiles"];
function normalizeCommunityRolePermissions(value){const source=value&&typeof value==="object"&&!Array.isArray(value)?value:{};const result={};for(const key of COMMUNITY_ROLE_PERMISSION_KEYS)if(typeof source[key]==="boolean")result[key]=source[key];return result;}
function parseCommunitySettings(value){try{const settings=JSON.parse(value||"{}");return settings&&typeof settings==="object"&&!Array.isArray(settings)?settings:{}}catch{return{}}}
function communityRoleAllows(role,permission){
 const permissions=parseCommunitySettings(role?.permissions_json);
 if(Object.prototype.hasOwnProperty.call(permissions,permission))return permissions[permission]===true;
 return permissions.all===true;
}

function normalizeCommunityModerationSettings(value){
 const source=value&&typeof value==="object"&&!Array.isArray(value)?value:{};
 const rawWords=source.bannedWords===undefined?[]:source.bannedWords;
 if(!Array.isArray(rawWords)||rawWords.length>100)return null;
 const bannedWords=[...new Set(rawWords.map(value=>String(value||"").trim().normalize("NFKC")).filter(Boolean).map(value=>value.slice(0,100)))].slice(0,100);
 const rawSlow=source.slowModeSeconds===undefined?0:Number(source.slowModeSeconds);
 if(![0,5,10,30,60].includes(rawSlow))return null;
 const rawMention=source.mentionLimit===undefined?5:Number(source.mentionLimit);
 if(!Number.isInteger(rawMention)||rawMention<0||rawMention>20)return null;
 if(source.blockLinks!==undefined&&typeof source.blockLinks!=="boolean")return null;
 return{bannedWords,slowModeSeconds:rawSlow,mentionLimit:rawMention,blockLinks:source.blockLinks===true};
}
async function checkCommunityPostModeration(env,communityId,channelId,userId,text,at=now()){
 const community=await first(stmt(env.DB_COMMUNITY,"SELECT settings_json FROM communities WHERE id=?",communityId));
 const stored=parseCommunitySettings(community?.settings_json);
 const moderation=normalizeCommunityModerationSettings(stored.moderationSettings)||normalizeCommunityModerationSettings({});
 const content=String(text||"").normalize("NFKC"),lower=content.toLocaleLowerCase();
 const blocked=moderation.bannedWords.find(word=>lower.includes(String(word).toLocaleLowerCase()));
 if(blocked)return{status:400,message:"禁止ワードが含まれているため送信できません"};
 if(moderation.blockLinks&&/(?:https?:\/\/|www\.)\S+/i.test(content))return{status:400,message:"URLを含む投稿はこのコミュニティでは送信できません"};
 const mentions=(content.match(/@[A-Za-z0-9_.\u3040-\u30ff\u4e00-\u9fff]+/g)||[]).length;
 if(mentions>moderation.mentionLimit)return{status:400,message:"1投稿あたりのメンション上限を超えています"};
 if(moderation.slowModeSeconds>0){
  const latest=await first(stmt(env.DB_COMMUNITY,"SELECT created_at FROM community_messages WHERE channel_id=? AND author_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1",channelId,userId));
  const lastSentAt=Number(latest?.created_at||0),elapsed=Math.max(0,Number(at)-lastSentAt);
  if(lastSentAt>0&&elapsed<moderation.slowModeSeconds*1000){
   const remaining=Math.max(1,Math.ceil((moderation.slowModeSeconds*1000-elapsed)/1000));
   return{status:429,message:"スローモード中です。あと"+remaining+"秒待ってください"};
  }
 }
 return null;
}

// グローバルスーパー管理者は現行運用では個別登録しない。
// 旧アカウントの権限を意図せず復活させないため、通報管理権限は別のWorker設定で付与する。
const SUPER_ADMIN_HANDLES=new Set([]);
const SUPER_ADMIN_USER_IDS=new Set([]);
function isSuperAdmin(u){
 if(!u)return false;
 if(SUPER_ADMIN_USER_IDS.has(String(u.id||"")))return true;
 return SUPER_ADMIN_HANDLES.has(String(u.handle||"").trim().toLowerCase());
}
function isReportAdmin(u,env){
 if(!u)return false;
 if(isSuperAdmin(u))return true;
 const handles=new Set(String(env?.REPORT_ADMIN_HANDLES||"").split(/[;,\r\n]+/).map(value=>value.trim().replace(/^@/,"").toLowerCase()).filter(Boolean));
 const userIds=new Set(String(env?.REPORT_ADMIN_USER_IDS||"").split(/[;,\r\n]+/).map(value=>value.trim().toLowerCase()).filter(Boolean));
 return handles.has(String(u.handle||"").trim().replace(/^@/,"").toLowerCase())||userIds.has(String(u.id||"").trim().toLowerCase());
}

// KUROLAB管理者権限の正本はSupabase public.admin_users。
// admin-console Edge Function側でJWTと現在のロールを検証し、Moderator以上だけに通報管理を許可する。
async function hasReportModerationAccess(u,env){
 const token=String(u?._accessToken||"").trim(),base=String(env?.SUPABASE_URL||"").replace(/\/$/,""),key=String(env?.SUPABASE_ANON_KEY||"").trim();
 if(!token||!base||!key)return false;
 let response;
 try{
  response=await fetch(base+"/functions/v1/admin-console",{
   method:"POST",
   headers:{apikey:key,authorization:"Bearer "+token,"content-type":"application/json",accept:"application/json"},
   body:JSON.stringify({action:"check_admin_access"})
  });
 }catch(error){throw Object.assign(new Error("KUROLAB管理者権限を確認できませんでした"),{status:503,cause:error});}
 const result=await parse(response);
 if(!response.ok){
  if(response.status===401||response.status===403)return false;
  throw Object.assign(new Error(String(result?.error||"KUROLAB管理者権限の確認に失敗しました")),{status:503});
 }
 return result?.isAdmin===true&&String(result.userId||"")===String(u?.id||"")&&["moderator","admin","owner"].includes(String(result.role||""));
}
async function supabaseRest(env,token,resource,options={}){
 if(!env.SUPABASE_URL||!env.SUPABASE_ANON_KEY)throw Object.assign(new Error("Supabase環境変数が未設定です"),{status:503});
 const method=String(options.method||"GET").toUpperCase();
 const headers={apikey:env.SUPABASE_ANON_KEY,authorization:"Bearer "+token,accept:"application/json"};
 const init={method,headers};
 if(options.body!==undefined){headers["content-type"]="application/json";init.body=JSON.stringify(options.body);}
 if(options.prefer)headers.Prefer=options.prefer;
 const target=env.SUPABASE_URL.replace(/\/$/,"")+"/rest/v1/"+resource;
 const maxAttempts=method==="GET"?3:1;
 let response=null,lastError=null;
 for(let attempt=1;attempt<=maxAttempts;attempt++){
  try{
   response=await fetch(target,init);
   lastError=null;
  }catch(error){
   response=null;
   lastError=error;
  }
  const status=Number(response?.status)||0;
  const retryable=!!lastError||[408,425,429,500,502,503,504,520].includes(status);
  if(!retryable||attempt>=maxAttempts)break;
  if(response?.body){try{await response.body.cancel()}catch(_){}}
  const retryAfter=Number(response?.headers?.get("retry-after")||0);
  const delayMs=Number.isFinite(retryAfter)&&retryAfter>0
   ?Math.min(1000,retryAfter*1000)
   :80*attempt;
  await new Promise(resolve=>setTimeout(resolve,delayMs));
 }
 if(lastError)throw Object.assign(new Error("Supabaseへの接続に失敗しました"),{status:502,cause:lastError});
 if(!response||!response.ok)throw Object.assign(new Error("Supabaseプロフィールの読み書きに失敗しました"),{status:response?.status===401?401:response?.status===403?403:502});
 if(response.status===204)return null;
 return await parse(response);
}
async function getSupabaseProfile(env,token,userId){
 if(!PROFILE_UUID.test(String(userId||"")))return null;
 const query=new URLSearchParams({select:PROFILE_COLUMNS,id:"eq."+userId,limit:"1"});
 const rows=await supabaseRest(env,token,"profiles?"+query.toString());
 return Array.isArray(rows)?rows[0]||null:null;
}
async function getSupabaseProfiles(env,token,userIds){
 const ids=[...new Set((userIds||[]).map(String).filter(value=>PROFILE_UUID.test(value)))];
 const profiles=new Map();
 for(let index=0;index<ids.length;index+=100){
  const chunk=ids.slice(index,index+100);
  const query=new URLSearchParams({select:PROFILE_COLUMNS,id:"in.("+chunk.join(",")+")"});
  const rows=await supabaseRest(env,token,"profiles?"+query.toString());
  for(const row of Array.isArray(rows)?rows:[])profiles.set(String(row.id),row);
 }
 return profiles;
}
async function getSupabaseProfileByUsername(env,token,username){
 const value=String(username||"").trim();
 if(!/^[A-Za-z0-9_]{3,24}$/.test(value))return null;
 const escaped=value.replace(/[\\%_]/g,character=>"\\"+character);
 const query=new URLSearchParams({select:PROFILE_COLUMNS,username:"ilike."+escaped,limit:"1"});
 const rows=await supabaseRest(env,token,"profiles?"+query.toString());
 return Array.isArray(rows)?rows[0]||null:null;
}
async function getSupabaseFollowIds(env,token,filterColumn,selectColumn,userId){
 if(!userId)return new Set();
 if(!["follower_id","following_id"].includes(filterColumn)||!["follower_id","following_id"].includes(selectColumn)||filterColumn===selectColumn)throw new Error("Invalid Supabase follow pagination columns");
 const rawBase=String(env.SUPABASE_URL||""),base=rawBase.endsWith("/")?rawBase.slice(0,-1):rawBase;
 if(!base||!env.SUPABASE_ANON_KEY)throw Object.assign(new Error("Supabaseフォロー一覧の取得設定がありません"),{status:503});
 const query=new URLSearchParams({select:selectColumn,[filterColumn]:"eq."+String(userId),order:selectColumn+".asc"});
 const ids=new Set(),pageSize=1000,maxPages=100,maxRows=100000;
 let offset=0,total=null;
 for(let page=0;page<maxPages;page++){
  const rangeEnd=offset+pageSize-1;
  let response=null,lastError=null;
  for(let attempt=0;attempt<3;attempt++){
   try{
    response=await fetch(base+"/rest/v1/follows?"+query.toString(),{
     headers:{
      apikey:env.SUPABASE_ANON_KEY,
      ...(token?{authorization:"Bearer "+token}:{}),
      "range-unit":"items",
      range:offset+"-"+rangeEnd,
      prefer:"count=exact"
     },
     signal:AbortSignal.timeout(8000)
    });
    lastError=null;
   }catch(error){
    lastError=error;
   }
   const status=Number(response?.status||0),retryable=!!lastError||[408,425,429,500,502,503,504,520].includes(status);
   if(!retryable||attempt===2)break;
   if(response?.body){try{await response.body.cancel()}catch{}}
   await new Promise(resolve=>setTimeout(resolve,80*(attempt+1)));
  }
  if(lastError)throw Object.assign(new Error("Supabaseフォロー一覧の取得に失敗しました"),{status:502,cause:lastError});
  if(!response||!response.ok)throw Object.assign(new Error("Supabaseフォロー一覧の取得に失敗しました"),{status:response?.status===401?401:response?.status===403?403:502});
  const rows=await response.json();
  if(!Array.isArray(rows))throw Object.assign(new Error("Supabaseフォロー一覧の応答が正しくありません"),{status:502});
  const contentRange=String(response.headers.get("content-range")||""),separator=contentRange.lastIndexOf("/");
  const rangePart=separator>=0?contentRange.slice(0,separator):"",totalPart=separator>=0?contentRange.slice(separator+1):"";
  if(rangePart==="*"&&rows.length===0&&totalPart==="0"){
   if(offset!==0)throw Object.assign(new Error("Supabaseフォロー一覧のページ範囲が不正です"),{status:502});
   return ids;
  }
  const dash=rangePart.indexOf("-");
  if(dash<1||!totalPart||totalPart==="*")throw Object.assign(new Error("Supabaseフォロー一覧の件数情報を確認できません"),{status:502});
  const returnedStart=Number(rangePart.slice(0,dash)),returnedEnd=Number(rangePart.slice(dash+1)),pageTotal=Number(totalPart);
  if(!Number.isSafeInteger(pageTotal)||pageTotal<0||pageTotal>maxRows)throw Object.assign(new Error("フォロー件数が取得上限を超えています"),{status:502});
  if(total===null)total=pageTotal;
  else if(total!==pageTotal)throw Object.assign(new Error("Supabaseフォロー一覧の件数がページ間で変化しました"),{status:502});
  if(returnedStart!==offset||returnedEnd<returnedStart||returnedEnd>rangeEnd||rows.length!==returnedEnd-returnedStart+1)throw Object.assign(new Error("Supabaseフォロー一覧に欠落したページがあります"),{status:502});
  for(const row of rows){
   const value=String(row?.[selectColumn]||"");
   if(PROFILE_UUID.test(value))ids.add(value);
  }
  offset=returnedEnd+1;
  if(offset>=total)return ids;
 }
 throw Object.assign(new Error("Supabaseフォロー一覧のページ数が上限を超えています"),{status:502});
}
async function getSupabaseFollowingIds(env,token,userId){
 return getSupabaseFollowIds(env,token,"follower_id","following_id",userId);
}
async function getSupabaseFollowerIds(env,token,userId){
 return getSupabaseFollowIds(env,token,"following_id","follower_id",userId);
}
async function getProfileUpdateRecipients(env,token,userId){
 const recipients=new Set();
 try{
  const [followingIds,followerIds]=await Promise.all([
   getSupabaseFollowingIds(env,token,userId),
   getSupabaseFollowerIds(env,token,userId)
  ]);
  for(const target of followingIds)if(target!==String(userId))recipients.add(target);
  for(const target of followerIds)if(target!==String(userId))recipients.add(target);
 }catch(error){
  console.warn("[kuro-sns-worker] profile update social recipients unavailable",String(error?.message||error).slice(0,180));
 }
 const queries=[];
 if(env.DB_DM)queries.push(all(stmt(env.DB_DM,
  "SELECT DISTINCT peer.user_id FROM direct_participants mine JOIN direct_participants peer ON peer.conversation_id=mine.conversation_id WHERE mine.user_id=? AND peer.user_id<>? LIMIT 500",
  userId,userId)));
 if(env.DB_GROUP)queries.push(all(stmt(env.DB_GROUP,
  "SELECT DISTINCT peer.user_id FROM group_members mine JOIN group_members peer ON peer.group_id=mine.group_id WHERE mine.user_id=? AND mine.left_at IS NULL AND peer.left_at IS NULL AND peer.user_id<>? LIMIT 500",
  userId,userId)));
 if(env.DB_COMMUNITY)queries.push(all(stmt(env.DB_COMMUNITY,
  "SELECT DISTINCT peer.user_id FROM community_members mine JOIN community_members peer ON peer.community_id=mine.community_id WHERE mine.user_id=? AND peer.user_id<>? LIMIT 500",
  userId,userId)));
 const results=await Promise.allSettled(queries);
 for(const result of results){
  if(result.status!=="fulfilled")continue;
  for(const row of result.value||[]){
   const target=String(row.user_id||"");
   if(PROFILE_UUID.test(target)&&target!==String(userId))recipients.add(target);
  }
 }
 return [...recipients];
}
async function getSupabaseFollowCount(env,token,column,userId){
 if(!["follower_id","following_id"].includes(column))throw new Error("Invalid follows count column");
 const base=String(env.SUPABASE_URL||"").replace(/\/$/,"");
 const query=new URLSearchParams({select:column,[column]:"eq."+String(userId||"")});
 const response=await fetch(base+"/rest/v1/follows?"+query.toString(),{
  method:"HEAD",
  headers:{apikey:env.SUPABASE_ANON_KEY,...(token?{authorization:"Bearer "+token}:{}),prefer:"count=exact",range:"0-0"}
 });
 if(!response.ok)throw Object.assign(new Error("Supabaseフォロー数を取得できません"),{status:response.status===401?401:502});
 const range=String(response.headers.get("content-range")||"");
 const total=Number(range.split("/").pop());
 return Number.isFinite(total)?total:0;
}
async function auth(request,env){
 const authorization=request.headers.get("authorization")||"";
 const protocolToken=(request.headers.get("sec-websocket-protocol")||"").split(",").map(v=>v.trim()).find(v=>v.startsWith("bearer."));
 const token=authorization.replace(/^Bearer\s+/i,"")||(protocolToken?protocolToken.slice(7):"");
 if(!token)throw Object.assign(new Error("認証が必要です"),{status:401});
 if(!env.SUPABASE_URL||!env.SUPABASE_ANON_KEY)throw Object.assign(new Error("Supabase環境変数が未設定です"),{status:503});
 const response=await fetch(env.SUPABASE_URL.replace(/\/$/,"")+"/auth/v1/user",{headers:{apikey:env.SUPABASE_ANON_KEY,authorization:"Bearer "+token}});
 if(!response.ok)throw Object.assign(new Error("Supabase認証に失敗しました"),{status:401});
 const authUser=await response.json();
 if(!authUser.id)throw Object.assign(new Error("ユーザー情報を確認できません"),{status:401});
 const userId=String(authUser.id),row=await getSupabaseProfile(env,token,userId);
 if(!row)throw Object.assign(new Error("Supabaseプロフィールが見つかりません"),{status:404});
 return{id:userId,_accessToken:token,email:authUser.email||"",...profileFromRow(row)};
}
const stmt=(db,sql,...args)=>{if(!db||typeof db.prepare!=="function")throw new Error("D1 binding is unavailable for query: "+String(sql||"").slice(0,120));return db.prepare(sql).bind(...args)};

// D1 retries read-only statements internally, but a brief storage/network failure can
// still escape after those attempts. Retry only known transient D1 errors here;
// never retry writes (INSERT/UPDATE/DELETE) without an idempotency guarantee.
const D1_READ_MAX_ATTEMPTS=3;
function isTransientD1ReadError(error){
 const message=String(error?.message||error?.cause?.message||error||"");
 return /D1_ERROR:\s*(?:internal error\b|db overloaded\b|network connection lost\b|replica disconnected from primary\b|cannot resolve d1 db due to transient issue on remote node\b|d1 db storage operation exceeded timeout\b|d1 db reset because its code was updated\b)/i.test(message);
}
const UPLOAD_OTHER_MIME_TYPES=/^(?:audio\/[a-z0-9.+-]+|application\/pdf|application\/msword|application\/vnd\.ms-(?:excel|powerpoint)|application\/vnd\.openxmlformats-officedocument\.(?:wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)|text\/plain|application\/(?:x-)?zip(?:-compressed)?)$/;
export async function retryTransientD1Read(operation,operationName="read"){
 if(typeof operation!=="function")throw new TypeError("D1 read operation must be a function");
 for(let attempt=1;attempt<=D1_READ_MAX_ATTEMPTS;attempt++){
  try{return await operation();}
  catch(error){
   if(!isTransientD1ReadError(error))throw error;
   const originalMessage=String(error?.message||error?.cause?.message||error).slice(0,300);
   if(attempt>=D1_READ_MAX_ATTEMPTS){
    const unavailable=new Error("データベースが一時的に利用できません。少し待ってからもう一度お試しください。");
    unavailable.status=503;
    unavailable.code="D1_TEMPORARY_UNAVAILABLE";
    unavailable.d1Attempts=attempt;
    unavailable.d1OriginalError=originalMessage;
    unavailable.cause=error;
    throw unavailable;
   }
   const delayMs=100*(2**(attempt-1))+Math.floor(Math.random()*50);
   console.warn("[kuro-sns-worker] retrying transient D1 read",{operation:operationName,attempt,maxAttempts:D1_READ_MAX_ATTEMPTS,error:originalMessage});
   await new Promise(resolve=>setTimeout(resolve,delayMs));
  }
 }
 throw new Error("D1 read retry loop exited unexpectedly");
}
const all=async s=>(await retryTransientD1Read(()=>s.all(),"all")).results||[];
const first=async s=>await retryTransientD1Read(()=>s.first(),"first");
const run=async s=>await s.run();
const chatChangeLogReadyDbs=new WeakSet();
async function ensureChatChangeLogSchema(db){
 if(!db||chatChangeLogReadyDbs.has(db))return;
 await run(stmt(db,"CREATE TABLE IF NOT EXISTS kuro_chat_message_changes (event_id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL,message_id TEXT NOT NULL,actor_id TEXT NOT NULL,action TEXT NOT NULL,payload_json TEXT NOT NULL DEFAULT '{}',created_at INTEGER NOT NULL)"));
 await run(stmt(db,"CREATE INDEX IF NOT EXISTS idx_kuro_chat_message_changes_cursor ON kuro_chat_message_changes(conversation_id,created_at,event_id)"));
 chatChangeLogReadyDbs.add(db);
}
async function recordChatMessageChange(db,conversationId,actorId,event){
 const action=String(event?.action||"");
 const messageId=String(event?.messageId||event?.message?.id||"");
 const eventId=String(event?.eventId||id());
 if(!db||!messageId||!["edit","delete","reaction","read"].includes(action))return null;
 await ensureChatChangeLogSchema(db);
 const packet={...event,eventId,conversationId:String(conversationId)};
 await run(stmt(db,"INSERT OR IGNORE INTO kuro_chat_message_changes(event_id,conversation_id,message_id,actor_id,action,payload_json,created_at) VALUES(?,?,?,?,?,?,?)",eventId,String(conversationId),String(messageId),String(actorId),action,JSON.stringify(packet),now()));
 return packet;
}



// Cloudinary media is tracked separately so DB content can be removed first
// while the original media remains queued for its own 30-day expiry.
const CLOUDINARY_MEDIA_RETENTION_MS=30*86400000;
const CLOUDINARY_MEDIA_BATCH=100;
const CLOUDINARY_MEDIA_RESOURCE_TYPES=new Set(["image","video","raw"]);
export function cloudinaryMediaFromUrl(value,cloudName){
 let parsed;
 try{parsed=new URL(String(value||""))}catch{return null}
 if(parsed.protocol!=="https:"||parsed.hostname!=="res.cloudinary.com")return null;
 const cloud=String(cloudName||"").trim();
 if(!cloud)return null;
 const prefix="/"+cloud+"/";
 if(!parsed.pathname.startsWith(prefix))return null;
 const match=parsed.pathname.slice(prefix.length).match(/^(image|video|raw)\/upload\/(.+)$/);
 if(!match)return null;
 const resourceType=match[1];
 let path=match[2];
 const versionMatch=path.match(/(?:^|\/)v[0-9]+\/(.+)$/);
 if(versionMatch)path=versionMatch[1];
 else if(path.split("/").some((segment,index,segments)=>index<segments.length-1&&/^(?:a|ar|b|bo|c|co|dpr|e|fl|f|g|h|ki|l|o|q|r|so|sp|t|u|w|x|y|z)_[A-Za-z0-9]/.test(segment)))return null;
 path=path.replace(/^\/+/, "");
 if(!path||path.includes("/../")||path.includes("\\"))return null;
 let publicId;
 try{publicId=decodeURIComponent(path)}catch{return null}
 if(resourceType!=="raw"){
  const slash=publicId.lastIndexOf("/");
  const dot=publicId.lastIndexOf(".");
  if(dot>slash)publicId=publicId.slice(0,dot);
 }
 if(!publicId||publicId.length>1000)return null;
 // Sticker packs are shared catalogue assets, not user-uploaded message media.
 if(publicId.startsWith("kurosns/stickers/"))return null;
 return{publicId,resourceType};
}

async function enqueueCloudinaryMediaAsset(env,asset,dueAt,source="content"){
 if(!env.DB_SOCIAL||!asset?.publicId||!CLOUDINARY_MEDIA_RESOURCE_TYPES.has(asset.resourceType))return false;
 const publicId=String(asset.publicId).slice(0,1000);
 const resourceType=String(asset.resourceType);
 const assetKey=resourceType+":"+publicId;
 const createdAt=Number(asset.createdAt)||Date.now();
 const expiry=Math.max(0,Number(dueAt)||createdAt+CLOUDINARY_MEDIA_RETENTION_MS);
 await run(stmt(env.DB_SOCIAL,
  "INSERT INTO kurosns_media_retention_queue(asset_key,public_id,resource_type,created_at,due_at,source,attempts,last_error) VALUES(?,?,?,?,?,?,0,NULL) "+
  "ON CONFLICT(asset_key) DO UPDATE SET due_at=MIN(kurosns_media_retention_queue.due_at,excluded.due_at),source=excluded.source",
  assetKey,publicId,resourceType,createdAt,expiry,String(source).slice(0,32)
 ));
 return true;
}
async function enqueueCloudinaryMediaValue(env,value,dueAt,source="content"){
 let items=value;
 if(typeof items==="string"){
  try{items=JSON.parse(items)}catch{items=[items]}
 }
 if(!Array.isArray(items))items=items&&typeof items==="object"?[items]:[];
 let queued=0;
 for(const item of items){
  const url=typeof item==="string"?item:String(item?.url||item?.secure_url||"");
  const asset=cloudinaryMediaFromUrl(url,env.CLOUDINARY_CLOUD_NAME);
  if(asset&&await enqueueCloudinaryMediaAsset(env,{...asset,createdAt:dueAt-CLOUDINARY_MEDIA_RETENTION_MS},dueAt,source))queued++;
 }
 return queued;
}
async function enqueueCloudinaryUpload(env,data,uploadedAt){
 const asset={
  publicId:String(data?.public_id||""),
  resourceType:String(data?.resource_type||""),
  createdAt:uploadedAt
 };
 return await enqueueCloudinaryMediaAsset(env,asset,uploadedAt+CLOUDINARY_MEDIA_RETENTION_MS,"upload");
}
async function cloudinaryMediaHasReferences(env,publicId){
 const pattern="%"+String(publicId||"")+"%";
 const checks=[
  [env.DB_POSTS,"SELECT 1 FROM posts WHERE media_json LIKE ? LIMIT 1",[pattern]],
  [env.DB_SOCIAL,"SELECT 1 FROM stories WHERE media_json LIKE ? LIMIT 1",[pattern]],
  [env.DB_DM,"SELECT 1 FROM direct_messages WHERE deleted_at IS NULL AND media_json LIKE ? LIMIT 1",[pattern]],
  [env.DB_GROUP,"SELECT 1 FROM group_messages WHERE deleted_at IS NULL AND media_json LIKE ? LIMIT 1",[pattern]],
  [env.DB_COMMUNITY,"SELECT 1 FROM community_messages WHERE deleted_at IS NULL AND media_json LIKE ? LIMIT 1",[pattern]],
  [env.DB_GROUP,"SELECT 1 FROM group_conversations WHERE avatar_url LIKE ? OR settings_json LIKE ? LIMIT 1",[pattern,pattern]],
  [env.DB_COMMUNITY,"SELECT 1 FROM communities WHERE settings_json LIKE ? LIMIT 1",[pattern]],
  [env.DB_POSTS,"SELECT 1 FROM market_news_account_settings WHERE avatar_url LIKE ? LIMIT 1",[pattern]],
  [env.DB_SOCIAL,"SELECT 1 FROM market_news_official_profile WHERE avatar_url LIKE ? LIMIT 1",[pattern]],
  [env.DB_SOCIAL,"SELECT 1 FROM bots WHERE icon_url LIKE ? OR banner_url LIKE ? OR social_links_json LIKE ? LIMIT 1",[pattern,pattern,pattern]]
 ];
 for(const [db,sql,args] of checks){
  if(!db)continue;
  if(await first(stmt(db,sql,...args)))return true;
 }
 return false;
}
export async function deleteCloudinaryMediaAfterContentRemoval(env,value,source="manual-delete"){
 if(!env?.DB_SOCIAL)return{queued:0,retained:0,deleted:0,pending:0,disabled:true};
 const values=[];
 const collect=input=>{
  if(input==null)return;
  if(typeof input==="string"){
   const raw=input.trim();if(!raw)return;
   try{const parsed=JSON.parse(raw);if(parsed!==raw){collect(parsed);return}}catch{}
   values.push(raw);return;
  }
  if(Array.isArray(input)){for(const item of input)collect(item);return}
  if(typeof input==="object"){
   const url=String(input.url||input.secure_url||"").trim();
   if(url){values.push(url);return}
   for(const child of Object.values(input))collect(child);
  }
 };
 collect(value);
 let queued=0,retained=0;
 const seen=new Set(),deletedAt=now();
 for(const url of values){
  const asset=cloudinaryMediaFromUrl(url,env.CLOUDINARY_CLOUD_NAME);
  if(!asset)continue;
  const key=asset.resourceType+":"+asset.publicId;
  if(seen.has(key))continue;
  seen.add(key);
  if(await cloudinaryMediaHasReferences(env,asset.publicId)){retained++;continue}
  if(await enqueueCloudinaryMediaAsset(env,{...asset,createdAt:deletedAt},deletedAt,source))queued++;
 }
 if(!queued)return{queued,retained,deleted:0,pending:0,disabled:false};
 const cleanup=await deleteExpiredCloudinaryMedia(env,now());
 return{queued,retained,...cleanup};
}

async function deleteExpiredCloudinaryMedia(env,currentTime){
 if(!env.DB_SOCIAL)return{deleted:0,pending:0,disabled:true};
 const rows=await all(stmt(env.DB_SOCIAL,
  "SELECT asset_key,public_id,resource_type FROM kurosns_media_retention_queue WHERE due_at<=? ORDER BY due_at ASC LIMIT ?",
  currentTime,CLOUDINARY_MEDIA_BATCH
 ));
 if(!rows.length)return{deleted:0,pending:0,disabled:false};
 const eligibleRows=[];
 for(const row of rows){
  if(await cloudinaryMediaHasReferences(env,row.public_id)){
   await run(stmt(env.DB_SOCIAL,"UPDATE kurosns_media_retention_queue SET due_at=?,last_error=NULL WHERE asset_key=?",currentTime+86400000,row.asset_key));
   continue;
  }
  eligibleRows.push(row);
 }
 if(!eligibleRows.length)return{deleted:0,pending:0,disabled:false,retained:rows.length};
 const apiKey=String(env.CLOUDINARY_API_KEY||"").trim();
 const apiSecret=String(env.CLOUDINARY_API_SECRET||"").trim();
 const cloudName=String(env.CLOUDINARY_CLOUD_NAME||"").trim();
 if(!apiKey||!apiSecret||!cloudName){
  console.warn("[kuro-sns-retention] Cloudinary deletion is queued; CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET are not configured");
  return{deleted:0,pending:eligibleRows.length,disabled:true};
 }
 let deleted=0;
 for(const resourceType of CLOUDINARY_MEDIA_RESOURCE_TYPES){
  const batch=eligibleRows.filter(row=>row.resource_type===resourceType);
  for(let offset=0;offset<batch.length;offset+=CLOUDINARY_MEDIA_BATCH){
   const chunk=batch.slice(offset,offset+CLOUDINARY_MEDIA_BATCH);
   if(!chunk.length)continue;
   const endpoint="https://api.cloudinary.com/v1_1/"+encodeURIComponent(cloudName)+"/resources/"+resourceType+"/upload";
   const form=new URLSearchParams();
   for(const row of chunk)form.append("public_ids[]",String(row.public_id));
   form.set("invalidate","true");
   try{
    const response=await fetch(endpoint,{
     method:"DELETE",
     headers:{authorization:"Basic "+btoa(apiKey+":"+apiSecret),accept:"application/json","content-type":"application/x-www-form-urlencoded"},
     body:form.toString()
    });
    const result=await parse(response);
    if(!response.ok)throw new Error("Cloudinary Admin API HTTP "+response.status+": "+String(result?.error?.message||"delete failed"));
    const outcomes=result?.deleted&&typeof result.deleted==="object"?result.deleted:{};
    for(const row of chunk){
     const outcome=String(outcomes[String(row.public_id)]||"");
     if(outcome==="deleted"||outcome==="not_found"){
      await run(stmt(env.DB_SOCIAL,"DELETE FROM kurosns_media_retention_queue WHERE asset_key=?",row.asset_key));
      deleted++;
     }else{
      await run(stmt(env.DB_SOCIAL,
       "UPDATE kurosns_media_retention_queue SET attempts=attempts+1,last_error=? WHERE asset_key=?",
       ("Cloudinary did not confirm deletion: "+outcome).slice(0,1000),row.asset_key
      ));
     }
    }
   }catch(error){
    const message=String(error?.message||error).slice(0,1000);
    for(const row of chunk){
     await run(stmt(env.DB_SOCIAL,
      "UPDATE kurosns_media_retention_queue SET attempts=attempts+1,last_error=? WHERE asset_key=?",
      message,row.asset_key
     ));
    }
    console.error("[kuro-sns-retention] Cloudinary asset batch deletion failed",{resourceType,count:chunk.length,error:message});
   }
  }
 }
 const remaining=await first(stmt(env.DB_SOCIAL,"SELECT COUNT(*) AS total FROM kurosns_media_retention_queue WHERE due_at<=?",currentTime));
 return{deleted,pending:Number(remaining?.total||0),disabled:false};
}


// All user content is retained for 30 days. Threads, pins and bookmarks do not extend retention.
const RETENTION_DAY_MS=86400000;
const RETENTION_POST_DAYS=30;
const RETENTION_CHAT_DAYS=30;
const RETENTION_DELETED_CHAT_DAYS=30;
const RETENTION_POST_SCAN_LIMIT=100;
const RETENTION_POST_ROOT_LIMIT=20;
const RETENTION_MESSAGE_BATCH=200;
const RETENTION_ID_BATCH=80;
function retentionChunks(values,size=RETENTION_ID_BATCH){
 const result=[];
 for(let i=0;i<values.length;i+=size)result.push(values.slice(i,i+size));
 return result;
}
async function deleteRetentionRows(db,table,column,values){
 if(!db||!Array.isArray(values)||!values.length)return;
 const ids=[...new Set(values.map(value=>String(value||"")).filter(Boolean))];
 for(const chunk of retentionChunks(ids)){
  const placeholders=chunk.map(()=>"?").join(",");
  await run(stmt(db,"DELETE FROM "+table+" WHERE "+column+" IN ("+placeholders+")",...chunk));
 }
}
async function selectRetentionIds(db,table,filterColumn,values){
 if(!db||!Array.isArray(values)||!values.length)return [];
 const found=[];
 for(const chunk of retentionChunks([...new Set(values.map(value=>String(value||"")).filter(Boolean))])){
  const placeholders=chunk.map(()=>"?").join(",");
  const rows=await all(stmt(db,"SELECT id FROM "+table+" WHERE "+filterColumn+" IN ("+placeholders+")",...chunk));
  for(const row of rows)if(row?.id)found.push(String(row.id));
 }
 return [...new Set(found)];
}
async function deleteReportedCommentThread(env,commentId){
 const rows=await all(stmt(env.DB_COMMENTS,
  "WITH RECURSIVE comment_tree(id,depth) AS ("+
  "SELECT id,0 FROM comments WHERE id=? UNION ALL "+
  "SELECT child.id,comment_tree.depth+1 FROM comments child JOIN comment_tree ON child.parent_id=comment_tree.id"+
  ") SELECT id,depth FROM comment_tree ORDER BY depth DESC,id ASC",
  commentId
 ));
 const commentIds=[...new Set(rows.map(row=>String(row.id||"")).filter(Boolean))];
 if(!commentIds.includes(String(commentId)))return false;
 await deleteRetentionRows(env.DB_LIKES,"comment_reactions","comment_id",commentIds);
 await deleteRetentionRows(env.DB_COMMENTS,"comment_edits","comment_id",commentIds);
 await deleteRetentionRows(env.DB_COMMENTS,"comment_reports","comment_id",commentIds);
 await deleteRetentionRows(env.DB_COMMENTS,"comments","id",commentIds);
 return true;
}
async function deleteReportedPostThread(env,rootId){
 const threadRows=await all(stmt(env.DB_POSTS,
  "WITH RECURSIVE post_tree(id,depth,created_at) AS ("+
  "SELECT id,0,created_at FROM posts WHERE id=? UNION ALL "+
  "SELECT p.id,post_tree.depth+1,p.created_at FROM posts p JOIN post_tree ON p.parent_id=post_tree.id"+
  ") SELECT id,depth,created_at,media_json FROM post_tree JOIN posts USING(id) ORDER BY depth DESC,id ASC",
  rootId
 ));
 const postIds=[...new Set(threadRows.map(row=>String(row.id||"")).filter(Boolean))];
 if(!postIds.includes(String(rootId)))return false;
 const commentIds=await selectRetentionIds(env.DB_COMMENTS,"comments","post_id",postIds);
 const pollIds=await selectRetentionIds(env.DB_SOCIAL,"polls","post_id",postIds);
 await deleteRetentionRows(env.DB_LIKES,"post_reactions","post_id",postIds);
 await deleteRetentionRows(env.DB_LIKES,"comment_reactions","comment_id",commentIds);
 await deleteRetentionRows(env.DB_SOCIAL,"poll_votes","poll_id",pollIds);
 await deleteRetentionRows(env.DB_SOCIAL,"polls","id",pollIds);
 await deleteRetentionRows(env.DB_COMMENTS,"comment_edits","comment_id",commentIds);
 await deleteRetentionRows(env.DB_COMMENTS,"comment_reports","comment_id",commentIds);
 await deleteRetentionRows(env.DB_COMMENTS,"comments","id",commentIds);
 await deleteRetentionRows(env.DB_POSTS,"post_edits","post_id",postIds);
 await deleteRetentionRows(env.DB_POSTS,"post_reposts","post_id",postIds);
 await deleteRetentionRows(env.DB_POSTS,"post_bookmarks","post_id",postIds);
 const childIds=threadRows.filter(row=>String(row.id)!==String(rootId))
  .sort((a,b)=>Number(b.depth||0)-Number(a.depth||0)).map(row=>String(row.id));
 await deleteRetentionRows(env.DB_POSTS,"posts","id",childIds);
 await deleteRetentionRows(env.DB_POSTS,"posts","id",[rootId]);
 await deleteCloudinaryMediaAfterContentRemoval(env,threadRows.map(row=>row.media_json),"moderation-post-delete");
 return true;
}

async function cleanupExpiredPostRoots(env,cutoff,currentTime){
 if(!env.DB_POSTS)return 0;
 const candidates=await all(stmt(env.DB_POSTS,
  "SELECT id FROM posts WHERE parent_id IS NULL AND created_at<? ORDER BY created_at ASC LIMIT ?",
  cutoff,RETENTION_POST_SCAN_LIMIT
 ));
 let deletedRoots=0;
 for(const candidate of candidates){
  if(deletedRoots>=RETENTION_POST_ROOT_LIMIT)break;
  const rootId=String(candidate?.id||"");
  if(!rootId)continue;
  const threadRows=await all(stmt(env.DB_POSTS,
   "WITH RECURSIVE post_tree(id,depth,created_at) AS ("+
   "SELECT id,0,created_at FROM posts WHERE id=? UNION ALL "+
   "SELECT p.id,post_tree.depth+1,p.created_at FROM posts p JOIN post_tree ON p.parent_id=post_tree.id"+
   ") SELECT id,depth,created_at,media_json FROM post_tree JOIN posts USING(id) ORDER BY depth DESC,id ASC",
   rootId
  ));
  if(!threadRows.length)continue;
  const postIds=[...new Set(threadRows.map(row=>String(row.id||"")).filter(Boolean))];
  if(!postIds.includes(rootId))continue;
  for(const row of threadRows)await enqueueCloudinaryMediaValue(env,row.media_json,Number(row.created_at||0)+CLOUDINARY_MEDIA_RETENTION_MS,"post");

  // The root post is the thread's retention anchor. Once it reaches 30 days,
  // the complete reply/comment/poll thread is removed, including saved items.
  const commentIds=await selectRetentionIds(env.DB_COMMENTS,"comments","post_id",postIds);
  const pollIds=await selectRetentionIds(env.DB_SOCIAL,"polls","post_id",postIds);

  // Remove cross-database references before deleting the source posts.
  await deleteRetentionRows(env.DB_LIKES,"post_reactions","post_id",postIds);
  await deleteRetentionRows(env.DB_LIKES,"comment_reactions","comment_id",commentIds);
  await deleteRetentionRows(env.DB_SOCIAL,"poll_votes","poll_id",pollIds);
  await deleteRetentionRows(env.DB_SOCIAL,"polls","id",pollIds);
  await deleteRetentionRows(env.DB_COMMENTS,"comment_edits","comment_id",commentIds);
  await deleteRetentionRows(env.DB_COMMENTS,"comment_reports","comment_id",commentIds);
  await deleteRetentionRows(env.DB_COMMENTS,"comments","id",commentIds);
  await deleteRetentionRows(env.DB_POSTS,"post_edits","post_id",postIds);
  await deleteRetentionRows(env.DB_POSTS,"post_reposts","post_id",postIds);
  await deleteRetentionRows(env.DB_POSTS,"post_bookmarks","post_id",postIds);

  // Delete descendants deepest-first and the root last. If a batch fails,
  // the root remains discoverable and the next Cron run can safely retry.
  const childIds=threadRows
   .filter(row=>String(row.id)!==rootId)
   .sort((a,b)=>Number(b.depth||0)-Number(a.depth||0))
   .map(row=>String(row.id));
  await deleteRetentionRows(env.DB_POSTS,"posts","id",childIds);
  await deleteRetentionRows(env.DB_POSTS,"posts","id",[rootId]);
  deletedRoots++;
 }
 return deletedRoots;
}
async function cleanupOldMessageRows(env,db,table,retentionCutoff,deletedCutoff,relatedTables=[],crossDatabaseDeletes=[]){
 if(!db)return 0;
 const rows=await all(stmt(db,
  "SELECT m.id,m.media_json,m.created_at FROM "+table+" m WHERE "+
  "(m.deleted_at IS NOT NULL AND m.deleted_at<?) OR "+
  "(m.deleted_at IS NULL AND m.created_at<?) "+
  "ORDER BY CASE WHEN m.deleted_at IS NOT NULL THEN m.deleted_at ELSE m.created_at END ASC,m.id ASC LIMIT ?",
  deletedCutoff,retentionCutoff,RETENTION_MESSAGE_BATCH
 ));
 const ids=[...new Set(rows.map(row=>String(row?.id||"")).filter(Boolean))];
 for(const row of rows)await enqueueCloudinaryMediaValue({DB_SOCIAL:env?.DB_SOCIAL||db,CLOUDINARY_CLOUD_NAME:env?.CLOUDINARY_CLOUD_NAME},row.media_json,Number(row.created_at||0)+CLOUDINARY_MEDIA_RETENTION_MS,"chat");
 if(!ids.length)return 0;
 for(const [otherDb,otherTable,otherColumn] of crossDatabaseDeletes){
  await deleteRetentionRows(otherDb,otherTable,otherColumn,ids);
 }
 for(const [relatedTable,relatedColumn] of relatedTables){
  await deleteRetentionRows(db,relatedTable,relatedColumn,ids);
 }
 await deleteRetentionRows(db,table,"id",ids);
 return ids.length;
}
async function cleanupExpiredStories(env,currentTime,limit=500){
 const db=env.DB_SOCIAL;
 if(!db)return 0;
 const cutoff=currentTime-STORY_LIFETIME_MS;
 const expired=await all(stmt(db,
  "SELECT id,media_json,created_at FROM stories WHERE created_at<=? OR (expires_at IS NOT NULL AND expires_at<=?) ORDER BY created_at ASC LIMIT ?",
  cutoff,currentTime,Math.max(1,Math.min(1000,Number(limit)||500))
 ));
 if(!expired.length)return 0;
 for(const story of expired){
  await enqueueCloudinaryMediaValue(env,story.media_json,Number(story.created_at||0)+CLOUDINARY_MEDIA_RETENTION_MS,"story");
 }
 for(let offset=0;offset<expired.length;offset+=80){
  const ids=expired.slice(offset,offset+80).map(row=>String(row.id||"")).filter(Boolean);
  if(!ids.length)continue;
  if(env.DB_LIKES)await deleteRetentionRows(env.DB_LIKES,"story_reactions","story_id",ids);
  await deleteRetentionRows(db,"story_views","story_id",ids);
  await deleteRetentionRows(db,"stories","id",ids);
 }
 return expired.length;
}

async function cleanupRetentionData(env,currentTime){
 const changeCutoff=currentTime-RETENTION_CHAT_DAYS*RETENTION_DAY_MS;
 let chatChanges=0;
 for(const db of [env.DB_DM,env.DB_GROUP]){
  if(!db)continue;
  await ensureChatChangeLogSchema(db);
  const result=await run(stmt(db,"DELETE FROM kuro_chat_message_changes WHERE created_at<?",changeCutoff));
  chatChanges+=Number(result?.meta?.changes||0);
 }
 const postCutoff=currentTime-RETENTION_POST_DAYS*RETENTION_DAY_MS;
 const chatCutoff=currentTime-RETENTION_CHAT_DAYS*RETENTION_DAY_MS;
 const deletedChatCutoff=currentTime-RETENTION_DELETED_CHAT_DAYS*RETENTION_DAY_MS;
 const counts={chatChanges,
  posts:await cleanupExpiredPostRoots(env,postCutoff,currentTime),
  directMessages:await cleanupOldMessageRows(env,env.DB_DM,"direct_messages",chatCutoff,deletedChatCutoff,[
   ["direct_read_receipts","message_id"],["direct_reactions","message_id"],["direct_pins","message_id"]
  ]),
  groupMessages:await cleanupOldMessageRows(env,env.DB_GROUP,"group_messages",chatCutoff,deletedChatCutoff,[
   ["group_read_receipts","message_id"],["group_reactions","message_id"],["group_pins","message_id"]
  ]),
  communityMessages:await cleanupOldMessageRows(env,env.DB_COMMUNITY,"community_messages",chatCutoff,deletedChatCutoff,[
   ["community_message_reads","message_id"],["community_pins","message_id"]
  ],[
   [env.DB_LIKES,"community_message_reactions","message_id"]
  ])
 };
 const pendingMessages=async(db,table)=>{
  if(!db)return 0;
  const row=await first(stmt(db,"SELECT COUNT(*) AS total FROM "+table+" WHERE (deleted_at IS NOT NULL AND deleted_at<?) OR (deleted_at IS NULL AND created_at<?)",deletedChatCutoff,chatCutoff));
  return Number(row?.total)||0;
 };
 const pendingPostRow=env.DB_POSTS?await first(stmt(env.DB_POSTS,"SELECT COUNT(*) AS total FROM posts WHERE parent_id IS NULL AND created_at<?",postCutoff)):null;
 counts.pendingPosts=Number(pendingPostRow?.total)||0;
 counts.pendingDirectMessages=await pendingMessages(env.DB_DM,"direct_messages");
 counts.pendingGroupMessages=await pendingMessages(env.DB_GROUP,"group_messages");
 counts.pendingCommunityMessages=await pendingMessages(env.DB_COMMUNITY,"community_messages");
 return counts;
}

const bad=(m,s=400)=>json({error:m},s);
const MAX_JSON_BODY_BYTES=64*1024;
export async function readRequestBytesLimited(request,maxBytes){
 const limit=Math.max(1,Math.floor(Number(maxBytes)||0));
 const declared=Number(request.headers.get("content-length")||0);
 if(Number.isFinite(declared)&&declared>limit)throw Object.assign(new Error("リクエスト本文が大きすぎます"),{status:413});
 const reader=request.body&&request.body.getReader?request.body.getReader():null;
 if(!reader)return new Uint8Array();
 const chunks=[];let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   if(!value)continue;
   total+=value.byteLength;
   if(total>limit){
    try{await reader.cancel()}catch{}
    throw Object.assign(new Error("リクエスト本文が大きすぎます"),{status:413});
   }
   chunks.push(value);
  }
 }finally{
  try{reader.releaseLock()}catch{}
 }
 const output=new Uint8Array(total);let offset=0;
 for(const chunk of chunks){output.set(chunk,offset);offset+=chunk.byteLength;}
 return output;
}
export async function readJsonBody(request,maxBytes=MAX_JSON_BODY_BYTES){
 const bytes=await readRequestBytesLimited(request,maxBytes);
 if(!bytes.byteLength)return {};
 try{return JSON.parse(new TextDecoder().decode(bytes))}catch{return {}}
}
const body=async r=>{const b=await readJsonBody(r);return b&&typeof b==="object"?b:{}};
const KURO_ID_PATTERN=/^KURO-[A-Z0-9]{16}$/i;
async function createKuroIdGateIdentity(value){
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("kuro-auth-kuro-id:"+String(value).toUpperCase()));
 const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
 return "kuroid_"+hash.slice(0,16);
}
async function sha256Hex(value){
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(String(value)));
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}
function apiWriteRateRule(path,method){
 if(!["POST","PUT","PATCH","DELETE"].includes(method))return null;
 if(method==="POST"&&path==="/posts")return{bucket:"posts",userLimit:15,userWindowMs:10*60*1000,ipLimit:80,ipWindowMs:10*60*1000};
 if(method==="POST"&&/^\/(?:conversations\/[^/]+\/messages|channels\/[^/]+\/messages)$/.test(path))return{bucket:"messages",userLimit:50,userWindowMs:60*1000,ipLimit:240,ipWindowMs:60*1000};
 if(method==="POST"&&/^\/uploads(?:\/video\/(?:sign|complete))?$/.test(path))return{bucket:"uploads",userLimit:12,userWindowMs:5*60*1000,ipLimit:40,ipWindowMs:5*60*1000};
 return{bucket:"writes",userLimit:180,userWindowMs:60*1000,ipLimit:900,ipWindowMs:60*1000};
}
async function consumeApiRateLimit(env,subject,bucket,limit,windowMs){
 const subjectHash=await sha256Hex("kurosns-api-rate:"+String(subject));
 const stub=env.REALTIME.get(env.REALTIME.idFromName("api-rate:"+subjectHash.slice(0,40)));
 const response=await stub.fetch("https://api-rate-limit.internal/rate-limit",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({bucket,limit,windowMs})
 });
 if(!response.ok)throw new Error("API rate-limit service returned HTTP "+response.status);
 const result=await response.json();
 if(!result||typeof result.allowed!=="boolean")throw new Error("API rate-limit service returned an invalid response");
 return result;
}
export async function enforceApiWriteRateLimit(request,env,user){
 const method=String(request.method||"").toUpperCase();
 const path=new URL(request.url).pathname.replace(/^\/api/,"").replace(/\/$/,"")||"/";
 const rule=apiWriteRateRule(path,method);
 if(!rule||!user||!String(user.id||""))return null;
 if(String(env.RATE_LIMITS_REQUIRED||"").toLowerCase()!=="true")return null;
 if(!env.REALTIME||typeof env.REALTIME.idFromName!=="function"||typeof env.REALTIME.get!=="function"){
  if(String(env.RATE_LIMITS_REQUIRED||"").toLowerCase()==="true")return json({error:"リクエスト保護サービスを利用できません。時間をおいて再度お試しください"},503);
  return null;
 }
 const checks=[consumeApiRateLimit(env,"user:"+user.id,rule.bucket,rule.userLimit,rule.userWindowMs)];
 const ip=String(request.headers.get("CF-Connecting-IP")||"").trim();
 if(ip&&ip.length<=64)checks.push(consumeApiRateLimit(env,"ip:"+ip,rule.bucket,rule.ipLimit,rule.ipWindowMs));
 let decisions;
 try{decisions=await Promise.all(checks)}
 catch(error){
  console.error("[kuro-sns-rate-limit] request check failed",String(error?.message||error).slice(0,180));
  if(String(env.RATE_LIMITS_REQUIRED||"").toLowerCase()==="true")return json({error:"リクエスト保護サービスでエラーが発生しました。時間をおいて再度お試しください"},503);
  return null;
 }
 const blocked=decisions.find(result=>!result.allowed);
 if(!blocked)return null;
 const retryAfter=Math.max(1,Math.min(86400,Math.ceil(Number(blocked.retryAfterSeconds)||1)));
 const response=json({error:"リクエストが多すぎます。しばらく待ってから再度お試しください",retryAfterSeconds:retryAfter},429);
 response.headers.set("retry-after",String(retryAfter));
 return response;
}
export async function enforceApiPublicReadRateLimit(request,env){
 const method=String(request?.method||"").toUpperCase();
 if(method!=="GET")return null;
 const path=new URL(request.url).pathname.replace(/^\/api/,"").replace(/\/$/,"")||"/";
 let rule=null;
 if(path==="/hashtags/suggest")rule={bucket:"public-hashtags",limit:20,windowMs:60*1000};
 else if(/^\/public\/users\/[^/]+$/.test(path))rule={bucket:"public-user-stats",limit:30,windowMs:60*1000};
 else if(isGuestPublicReadRequest(request))rule={bucket:"public-reads",limit:120,windowMs:60*1000};
 if(!rule)return null;
 if(String(env?.RATE_LIMITS_REQUIRED||"").toLowerCase()!=="true")return null;
 const ip=String(request.headers.get("CF-Connecting-IP")||"").trim();
 if(!ip||ip.length>64)return json({error:"公開APIのリクエスト保護を利用できません。時間をおいて再度お試しください"},503);
 if(!env.REALTIME||typeof env.REALTIME.idFromName!=="function"||typeof env.REALTIME.get!=="function"){
  return json({error:"公開APIのリクエスト保護サービスを利用できません。時間をおいて再度お試しください"},503);
 }
 let decision;
 try{
  decision=await consumeApiRateLimit(env,"ip:"+ip,rule.bucket,rule.limit,rule.windowMs);
 }catch(error){
  console.error("[kuro-sns-public-read-limit] request check failed",String(error?.message||error).slice(0,180));
  return json({error:"公開APIのリクエスト保護サービスでエラーが発生しました。時間をおいて再度お試しください"},503);
 }
 if(decision.allowed)return null;
 const retryAfter=Math.max(1,Math.min(86400,Math.ceil(Number(decision.retryAfterSeconds)||1)));
 const response=json({error:"リクエストが多すぎます。しばらく待ってから再度お試しください",retryAfterSeconds:retryAfter},429);
 response.headers.set("retry-after",String(retryAfter));
 return response;
}
async function cloudinarySha1Hex(value){
 const digest=await crypto.subtle.digest("SHA-1",new TextEncoder().encode(String(value)));
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}
async function destroyCloudinaryUpload(env,resourceType,publicId){
 const cloudName=String(env.CLOUDINARY_CLOUD_NAME||"").trim();
 const apiKey=String(env.CLOUDINARY_API_KEY||"").trim();
 const apiSecret=String(env.CLOUDINARY_API_SECRET||"").trim();
 if(!cloudName||!apiKey||!apiSecret)return false;
 const timestamp=Math.floor(Date.now()/1000);
 const params={invalidate:"true",public_id:String(publicId),timestamp:String(timestamp)};
 const canonical=Object.keys(params).sort().map(key=>key+"="+params[key]).join("&");
 const signature=await cloudinarySha1Hex(canonical+apiSecret);
 const form=new URLSearchParams({...params,api_key:apiKey,signature});
 const response=await fetch("https://api.cloudinary.com/v1_1/"+encodeURIComponent(cloudName)+"/"+encodeURIComponent(resourceType)+"/destroy",{method:"POST",body:form});
 const result=await parse(response);
 return response.ok&&String(result?.result||"")==="ok";
}
function randomHex(bytes=24){
 return Array.from(crypto.getRandomValues(new Uint8Array(bytes)),byte=>byte.toString(16).padStart(2,"0")).join("");
}
async function handleSupabaseProxy(request,env){
 const url=new URL(request.url);
 const path=url.pathname.replace(/^\/api\/supabase-proxy(?=\/)/,"");
 const method=request.method.toUpperCase();
 const origin=normalizeOrigin(request.headers.get("origin"));
 const hasOriginHeader=Boolean(request.headers.get("origin"));
 const fetchSite=String(request.headers.get("sec-fetch-site")||"").toLowerCase();
 const referrerOrigin=normalizeOrigin(request.headers.get("referer"));
 const requestOrigin=normalizeOrigin(url.origin);
 const sameOriginRead=!hasOriginHeader&&["GET","HEAD"].includes(method)&&allowedOrigins(env).has(requestOrigin)&&(fetchSite==="same-origin"||referrerOrigin===requestOrigin);
 const avatarUuid="[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
 const avatarUploadFilename="avatar-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.(?:jpg|jpeg|png|webp)";
 const avatarUploadRoute=new RegExp("^/storage/v1/object/avatars/"+avatarUuid+"/"+avatarUploadFilename+"$","i").test(path)&&method==="POST";
 const avatarPublicReadRoute=new RegExp("^/storage/v1/object/public/avatars/"+avatarUuid+"/[A-Za-z0-9_-]{1,120}\\.(?:jpg|jpeg|png|webp)$","i").test(path)&&method==="GET";
 if((!origin||!allowedOrigins(env).has(origin))&&!sameOriginRead&&!(avatarPublicReadRoute&&!hasOriginHeader))return bad("Origin not allowed",403);
 if(!env.SUPABASE_URL||!env.SUPABASE_ANON_KEY)return bad("Supabase環境変数が未設定です",503);
 const authRoute=/^\/auth\/v1\/[A-Za-z0-9/_-]+$/.test(path);
 const profileRoute=path==="/rest/v1/profiles"&&["GET","POST","PATCH"].includes(method);
 const usernameAuthRoute=path==="/functions/v1/username-auth"&&method==="POST";
 const deleteAccountFunctionRoute=path==="/functions/v1/delete-account"&&method==="POST";
 const followsRoute=path==="/rest/v1/follows"&&["GET","HEAD","POST","DELETE"].includes(method);
 // External-account access is scoped to the exact tables used by the profile UI.
 // Supabase RLS remains the authority for ownership and public visibility.
 const externalAccountsRoute=path==="/rest/v1/account_external_accounts"&&["GET","POST","PATCH","DELETE"].includes(method);
 const externalAccountVerificationsRoute=path==="/rest/v1/account_external_account_verifications"&&method==="GET";
 // This Edge Function verifies the caller's linked OAuth identity; keep its JWT check enabled in Supabase.
 const externalAccountVerificationFunctionRoute=path==="/functions/v1/external-account-verification"&&method==="POST";
 const pushSubscriptionsRoute=path==="/rest/v1/push_subscriptions"&&["POST","DELETE"].includes(method);
 const sendChatPushRoute=path==="/functions/v1/send-chat-push"&&["GET","POST"].includes(method);
 if(!(authRoute&&["GET","POST","PUT","PATCH","DELETE"].includes(method))&&!profileRoute&&!followsRoute&&!externalAccountsRoute&&!externalAccountVerificationsRoute&&!externalAccountVerificationFunctionRoute&&!usernameAuthRoute&&!deleteAccountFunctionRoute&&!pushSubscriptionsRoute&&!sendChatPushRoute&&!avatarUploadRoute&&!avatarPublicReadRoute)return bad("Supabase proxy route is not allowed",404);
 const headers=new Headers();
 for(const name of ["accept","content-type","prefer","range","x-client-info","x-supabase-api-version","accept-profile","content-profile","cache-control","x-upsert","x-file-size","x-metadata"]){
  const value=request.headers.get(name);if(value)headers.set(name,value);
 }
 // The Worker validates this origin before proxying; forward it so Supabase Edge Functions
 // can apply their own clientApp-specific origin policy. Public avatar GETs may be no-CORS
 // image requests, so they do not require or synthesize an Origin header.
 if(origin)headers.set("origin",origin);
 const authorization=request.headers.get("authorization");
 if(authorization&&!/^Bearer\s+kuro-sns-cloudflare-proxy$/i.test(authorization))headers.set("authorization",authorization);
 headers.set("apikey",env.SUPABASE_ANON_KEY);
 let requestBody;
 if(!["GET","HEAD"].includes(method)){
  const maxBodyBytes=avatarUploadRoute?5*1024*1024:1024*1024;
  const declared=Number(request.headers.get("content-length")||0);
  if(declared>maxBodyBytes)return bad("Request body is too large",413);
  requestBody=await readRequestBytesLimited(request,maxBodyBytes);
 }
 const target=env.SUPABASE_URL.replace(/\/$/,"")+path+url.search;
 const upstream=await fetch(target,{method,headers,body:requestBody,redirect:"manual"});
 const responseHeaders=new Headers();
 for(const name of ["content-type","cache-control","content-range","content-length","etag","last-modified","accept-ranges","content-disposition","preference-applied","content-location","location","retry-after","x-total-count"]){
  const value=upstream.headers.get(name);if(value)responseHeaders.set(name,value);
 }
 return new Response(upstream.body,{status:upstream.status,statusText:upstream.statusText,headers:responseHeaders});
}
async function handleAuthGate(request,env){
 if(request.method!=="POST")return bad("Method not allowed",405);
 const b=await body(request),operation=String(b.operation||""),authAction=String(b.authAction||"");
 const identity=String(b.identity||b.username||"").trim();
 if(!["login","register"].includes(authAction)||!identity||identity.length>254)return bad("不正な認証リクエストです",400);
 let gateIdentity=identity.toLowerCase();
 if(KURO_ID_PATTERN.test(identity))gateIdentity=await createKuroIdGateIdentity(identity);
 const identityHash=await sha256Hex("kuro-auth-identity:"+gateIdentity);
 if(operation==="issue"){
  const origin=normalizeOrigin(request.headers.get("origin"));
  if(!origin||!allowedOrigins(env).has(origin))return bad("Origin not allowed",403);
  const validUsername=/^[A-Za-z0-9_]{3,24}$/.test(identity);
  const validEmail=/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(identity)&&identity.length<=254;
  if(!(validUsername||validEmail||KURO_ID_PATTERN.test(identity)))return bad("ログインIDを確認してください",400);
  const ip=String(request.headers.get("CF-Connecting-IP")||"").trim();
  if(!ip||ip.length>64)return bad("認証保護サービスを利用できません",503);
  const ipHash=await sha256Hex("kuro-auth-ip:"+ip),shard=ipHash.slice(0,16);
  const token=shard+randomHex(24);
  const stub=env.REALTIME.get(env.REALTIME.idFromName("auth-gate:"+shard));
  const response=await stub.fetch("https://auth-gate.internal/issue",{
   method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify({identityHash,authAction,token})
  });
  return json(await parse(response),response.status);
 }
 if(operation==="consume"){
  const token=String(b.token||"").toLowerCase();
  if(!/^[a-f0-9]{64}$/.test(token))return bad("認証情報の有効期限が切れたか無効です",403);
  const shard=token.slice(0,16);
  const stub=env.REALTIME.get(env.REALTIME.idFromName("auth-gate:"+shard));
  const response=await stub.fetch("https://auth-gate.internal/consume",{
   method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify({identityHash,authAction,token})
  });
  return json(await parse(response),response.status);
 }
 return bad("Unsupported auth gate operation",400);
}
// [2026-12-15 追加] superAdmin はフロントの表示制御用。実際の認可は各APIで isSuperAdmin(u) を判定する。
function profile(u,env){return{id:u.id,name:u.name,handle:u.handle,avatar:u.avatar,bio:u.bio,link:u.link,socials:u.socials||{},kuroId:u.kuroId||"",superAdmin:isSuperAdmin(u),reportAdmin:isReportAdmin(u,env)};}
function realtimeSenderFields(user){
 return{senderId:user.id,senderName:user.name||"ユーザー",senderHandle:user.handle||"",senderAvatar:user.avatar||"",name:user.name||"ユーザー",handle:user.handle||"",avatar:user.avatar||""};
}
async function resolveUserId(env,value,token){
 const raw=String(value||"").trim();
 if(PROFILE_UUID.test(raw)){const row=await getSupabaseProfile(env,token,raw);return row?String(row.id):null;}
 const row=await getSupabaseProfileByUsername(env,token,raw);
 return row?String(row.id):null;
}
function withRealtimeEventId(event){
 return{...event,eventId:String(event.eventId||id())};
}
async function publishRealtimeOnce(env,userId,event){
 if(!env.REALTIME)return{ok:false,retryable:true,reason:"realtime_binding_unavailable"};
 try{
  const stub=env.REALTIME.get(env.REALTIME.idFromName("user:"+userId));
  const response=await stub.fetch("https://realtime.internal/publish",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(event)});
  if(response&&response.ok===false){
   const status=Number(response.status)||0;
   return{ok:false,retryable:status===429||status>=500,status,reason:"http_"+status};
  }
  const result=await parse(response);
  if(result?.duplicate===true&&result?.ok===true)return{ok:true,retryable:false,duplicate:true,delivered:0};
  // Only an explicit, well-formed "no live sockets" acknowledgement is offline.
  // A malformed or incomplete 2xx response can mean a publish protocol failure;
  // retry it instead of silently dropping an event as if the recipient were offline.
  if(!result||typeof result!=="object"||Array.isArray(result)||result.ok!==true||
     typeof result.connected!=="boolean"||typeof result.delivered!=="number"||
     !Number.isFinite(result.delivered)||result.delivered<0){
   return{ok:false,retryable:true,status:Number(response?.status)||0,reason:"invalid_publish_ack"};
  }
  const delivered=Number(result.delivered);
  if(result.connected===false&&delivered===0)return{ok:false,retryable:false,reason:"no_connected_clients",delivered};
  if(result.connected!==true||delivered<1)return{ok:false,retryable:true,status:Number(response?.status)||0,reason:"invalid_publish_ack",delivered};
  return{ok:true,retryable:false,delivered};
 }catch(error){
  return{ok:false,retryable:true,reason:String(error&&error.message||error).slice(0,240)};
 }
}
async function publishRealtimeWithRetries(env,userId,event,maxAttempts=3){
 let result={ok:false,retryable:true,reason:"not_attempted"};
 for(let attempt=1;attempt<=maxAttempts;attempt++){
  result=await publishRealtimeOnce(env,userId,event);
  if(result.ok||!result.retryable)break;
  if(attempt<maxAttempts)await new Promise(resolve=>setTimeout(resolve,20*attempt));
 }
 return result;
}
async function enqueueRealtimeDelivery(env,userId,event,reason="transient_delivery_failure"){
 if(!env.REALTIME_RETRY_QUEUE)return false;
 const packet=withRealtimeEventId(event);
 try{
  await env.REALTIME_RETRY_QUEUE.send({
   version:1,
   userId:String(userId),
   event:packet,
   queuedAt:now(),
   lastError:String(reason||"delivery_failed").slice(0,240)
  },{contentType:"json"});
  return true;
 }catch(error){
  console.error("[kuro-sns-worker] realtime retry enqueue failed",{userId,eventId:packet.eventId,error:String(error&&error.message||error).slice(0,200)});
  return false;
 }
}
export function realtimeRetryDelaySeconds(attempts){
 const exponent=Math.min(6,Math.max(0,Math.floor(Number(attempts)||1)-1));
 return Math.min(300,5*(2**exponent));
}
function hasDurableChatFallback(event){
 const conversationId=String(event?.conversationId||"").trim();
 if(!conversationId)return false;
 const type=String(event?.type||"");
 if(type==="message")return !!String(event?.message?.id||"").trim();
 if(type==="message_update"){
  const action=String(event?.action||"");
  const messageId=String(event?.messageId||event?.message?.id||"").trim();
  return !!messageId&&["edit","delete","reaction","read"].includes(action);
 }
 if(type==="read_receipt"){
  return !!String(event?.readerId||"").trim()&&Array.isArray(event?.messageIds)&&event.messageIds.length>0;
 }
 return false;
}
export async function processRealtimeRetryBatch(batch,env){
 const messages=Array.isArray(batch?.messages)?batch.messages:[];
 let acknowledged=0,retried=0,offlineAcknowledged=0;
 // Work serially within a batch so queued events do not overtake each other.
 for(const message of messages){
  const payload=message?.body;
  const userId=String(payload?.userId||"").trim();
  const event=payload?.event&&typeof payload.event==="object"&&!Array.isArray(payload.event)?payload.event:null;
  if(!userId||userId.length>128||!event||!String(event.eventId||"")){
   message?.retry?.({delaySeconds:realtimeRetryDelaySeconds(message?.attempts)});
   retried++;
   continue;
  }
  const result=await publishRealtimeOnce(env,userId,event);
  if(result.ok){
   message.ack();
   acknowledged++;
  }else if(result.reason==="no_connected_clients"&&hasDurableChatFallback(event)){
   // Chat content was committed to D1 before realtime publish. An offline
   // recipient catches it up from message history / the mutation change log
   // after reconnecting, so retrying a transient queue item would only send it
   // to the DLQ while the recipient remains offline.
   logRealtimeNormalOutcome("offline",userId,event);
   message.ack();
   acknowledged++;
   offlineAcknowledged++;
  }else{
   const delaySeconds=realtimeRetryDelaySeconds(message.attempts);
   console.warn("[kuro-sns-worker] queued realtime delivery retry",{userId,eventId:event.eventId,status:result.status||null,attempts:message.attempts||1,delaySeconds,reason:result.reason});
   message.retry({delaySeconds});
   retried++;
  }
 }
 const summary={received:messages.length,acknowledged,retried};
 if(offlineAcknowledged)summary.offlineAcknowledged=offlineAcknowledged;
 return summary;
}
function shouldSampleRealtimeOutcomeLog(eventId){
 const value=String(eventId||"");
 let hash=2166136261;
 for(let index=0;index<value.length;index++){
  hash^=value.charCodeAt(index);
  hash=Math.imul(hash,16777619);
 }
 return((hash>>>0)%10)===0;
}
function logRealtimeNormalOutcome(outcome,userId,event){
 if(!shouldSampleRealtimeOutcomeLog(event?.eventId))return;
 console.info("[kuro-sns-worker] realtime delivery "+outcome,{
  outcome,userId,eventId:String(event?.eventId||""),
  reason:outcome==="offline"?"no_connected_clients":null
 });
}
async function broadcast(env,userId,event){
 if(!userId||!event||typeof event!=="object")return"failed";
 const packet=withRealtimeEventId(event);
 const result=await publishRealtimeWithRetries(env,userId,packet,3);
 if(result.ok){logRealtimeNormalOutcome("delivered",userId,packet);return"delivered";}
 // An offline recipient receives persisted chat changes through the incremental
 // /changes endpoint after reconnecting; sample these separately from real failures.
 if(result.reason==="no_connected_clients"){logRealtimeNormalOutcome("offline",userId,packet);return"offline";}
 if(!result.retryable){
  console.warn("[kuro-sns-worker] realtime publish rejected permanently",{userId,eventId:packet.eventId,status:result.status||null,reason:result.reason});
  return"failed";
 }
 const queued=await enqueueRealtimeDelivery(env,userId,packet,result.reason||"realtime_publish_failed");
 if(queued){
  console.warn("[kuro-sns-worker] realtime event queued for retry",{userId,eventId:packet.eventId,status:result.status||null,reason:result.reason});
  return"queued";
 }
 console.error("[kuro-sns-worker] realtime delivery failed and could not be queued",{userId,eventId:packet.eventId,status:result.status||null,reason:result.reason});
 return"failed";
}

const REALTIME_FANOUT_CONCURRENCY=24;
export async function broadcastToRecipients(env,recipients,events,concurrency=REALTIME_FANOUT_CONCURRENCY,beforeRecipient=null){
 const recipientIds=[...new Set((Array.isArray(recipients)?recipients:[]).map(value=>String(value||"").trim()).filter(Boolean))];
 const eventList=(Array.isArray(events)?events:[events]).filter(event=>event&&typeof event==="object");
 if(!recipientIds.length||!eventList.length)return{recipientCount:recipientIds.length,deliveredRecipients:0,failedRecipients:0};
 const workerCount=Math.max(1,Math.min(recipientIds.length,Math.floor(Number(concurrency)||1)));
 let cursor=0,deliveredRecipients=0,queuedRecipients=0,offlineRecipients=0,failedRecipients=0;
 await Promise.all(Array.from({length:workerCount},async()=>{
  while(true){
   const index=cursor++;
   if(index>=recipientIds.length)return;
   const userId=recipientIds[index];
   let recipientState="delivered";
   if(typeof beforeRecipient==="function"){
    try{
     const beforeState=await beforeRecipient(userId);
     if(beforeState==="queued"||beforeState==="failed")recipientState=beforeState;
    }catch(error){
     console.warn("[kuro-sns-worker] recipient pre-delivery failed",{userId,reason:String(error&&error.message||error).slice(0,160)});
     recipientState="failed";
    }
   }
   // Once one event is deferred, defer later events for this recipient too.
   // Offline recipients need no queue: their persisted changes are caught up on reconnect.
   for(const event of eventList){
    if(recipientState==="offline")break;
    if(recipientState==="queued"||recipientState==="failed"){
     const queued=await enqueueRealtimeDelivery(env,userId,event,"ordered_after_deferred_event");
     if(!queued)recipientState="failed";
     else if(recipientState!=="failed")recipientState="queued";
     continue;
    }
    const state=await broadcast(env,userId,event);
    if(state!=="delivered")recipientState=state;
   }
   if(recipientState==="delivered")deliveredRecipients++;
   else if(recipientState==="queued")queuedRecipients++;
   else if(recipientState==="offline")offlineRecipients++;
   else failedRecipients++;
  }
 }));
 return{recipientCount:recipientIds.length,deliveredRecipients,queuedRecipients,...(offlineRecipients?{offlineRecipients}:{}),failedRecipients};
}
async function broadcastChatMutation(env,conversationId,group,actorId,event){
 const db=group?env.DB_GROUP:env.DB_DM;
 const eventId=String(event.eventId||id());
 const packet={...event,eventId,conversationId:String(conversationId),group:!!group};
 await recordChatMessageChange(db,conversationId,actorId,packet);
 const recipients=group
  ?await all(stmt(env.DB_GROUP,"SELECT user_id FROM group_members WHERE group_id=? AND user_id<>? AND left_at IS NULL",conversationId,actorId))
  :await all(stmt(env.DB_DM,"SELECT user_id FROM direct_participants WHERE conversation_id=? AND user_id<>?",conversationId,actorId));
 if(!recipients.length)return{recipientCount:0,deliveredRecipients:0,queuedRecipients:0,failedRecipients:0};
 return broadcastToRecipients(env,recipients.map(row=>String(row.user_id||"").trim()).filter(Boolean),{
  type:"message_update",
  ...packet
 });
}
async function blocked(env,a,b){
 if(!a||!b||a===b)return false;
 return !!await first(stmt(env.DB_SOCIAL,"SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?) LIMIT 1",a,b,b,a));
}
const directConversationPairSchemaReadyDbs=new WeakSet();
async function ensureDirectConversationPairSchema(db){
 if(!db||typeof db.prepare!=="function")throw new Error("DM database is unavailable");
 if(directConversationPairSchemaReadyDbs.has(db))return;
 await run(stmt(db,"CREATE TABLE IF NOT EXISTS direct_conversation_pairs(pair_key TEXT PRIMARY KEY,conversation_id TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL)"));
 await run(stmt(db,"INSERT OR IGNORE INTO direct_conversation_pairs(pair_key,conversation_id,created_at) SELECT p1.user_id||':'||p2.user_id,c.id,c.created_at FROM direct_conversations c JOIN direct_participants p1 ON p1.conversation_id=c.id JOIN direct_participants p2 ON p2.conversation_id=c.id AND p1.user_id<p2.user_id WHERE c.kind='direct' AND (SELECT COUNT(*) FROM direct_participants pc WHERE pc.conversation_id=c.id)=2 ORDER BY c.updated_at DESC,c.created_at DESC,c.id DESC"));
 directConversationPairSchemaReadyDbs.add(db);
}
async function ensureDirectConversation(env,userA,userB,createdAt=now()){
 const a=String(userA||""),b=String(userB||"");
 if(!a||!b||a===b)throw Object.assign(new Error("DMの参加者を確認できません"),{status:400});
 const db=env.DB_DM;
 await ensureDirectConversationPairSchema(db);
 const pairKey=[a,b].sort().join(":");
 let pair=await first(stmt(db,"SELECT conversation_id FROM direct_conversation_pairs WHERE pair_key=?",pairKey));
 let created=false;
 if(!pair){
  const candidateId=id();
  await run(stmt(db,"INSERT OR IGNORE INTO direct_conversation_pairs(pair_key,conversation_id,created_at) VALUES(?,?,?)",pairKey,candidateId,createdAt));
  pair=await first(stmt(db,"SELECT conversation_id FROM direct_conversation_pairs WHERE pair_key=?",pairKey));
  if(!pair)throw new Error("DMの会話IDを確保できませんでした");
  created=String(pair.conversation_id||"")===candidateId;
 }
 const conversationId=String(pair?.conversation_id||"");
 if(!conversationId)throw new Error("DMの会話IDを確保できませんでした");
 const existing=await first(stmt(db,"SELECT id FROM direct_conversations WHERE id=?",conversationId));
 if(!existing){
  await run(stmt(db,"INSERT OR IGNORE INTO direct_conversations(id,kind,title,created_by,created_at,updated_at,payload) VALUES(?,?,?,?,?,?,?)",conversationId,"direct",null,a,createdAt,createdAt,"{}"));
 }
 await run(stmt(db,"INSERT OR IGNORE INTO direct_participants(conversation_id,user_id,joined_at) VALUES(?,?,?),(?,?,?)",conversationId,a,createdAt,conversationId,b,createdAt));
 return{id:conversationId,created};
}
const DEFAULT_NOTIFICATION_PREFS=Object.freeze({follow:true,mention:true,reply:true,like:true,quote:true,dm:true,community:true});
const DEFAULT_COMMUNITY_NOTIFICATION_SETTINGS=Object.freeze({notificationMode:"mentions",channelNotifications:{},desktopNotifications:false});
const DEFAULT_MOTION_SETTINGS=Object.freeze({allOff:false,transitionsOff:false,hoverOff:false,loadingOff:false,decorationsOff:false,autoplayOff:false});
function cleanMotionSettings(value){
 const source=value&&typeof value==="object"&&!Array.isArray(value)?value:{};
 return Object.fromEntries(Object.keys(DEFAULT_MOTION_SETTINGS).map(key=>[key,source[key]===true]));
}
function cleanNotificationSettings(preferences,mutedWords){
 const source=preferences&&typeof preferences==="object"&&!Array.isArray(preferences)?preferences:{};
 const notificationPrefs={...DEFAULT_NOTIFICATION_PREFS};
 for(const key of Object.keys(DEFAULT_NOTIFICATION_PREFS))if(typeof source[key]==="boolean")notificationPrefs[key]=source[key];
 const words=[...new Set((Array.isArray(mutedWords)?mutedWords:[]).map(value=>String(value||"").trim().toLowerCase().slice(0,100)).filter(Boolean))].slice(0,50);
 const hasMotionSettings=!!(source.motionSettings&&typeof source.motionSettings==="object"&&!Array.isArray(source.motionSettings));
 const motionSettingsConfigured=typeof source.motionSettingsConfigured==="boolean"?source.motionSettingsConfigured:hasMotionSettings;
 return{notificationPrefs,mutedWords:words,motionSettings:cleanMotionSettings(source.motionSettings),motionSettingsConfigured};
}
function cleanCommunityNotificationSettings(value){
 const source=value&&typeof value==="object"&&!Array.isArray(value)?value:{};
 const rawChannels=source.channelNotifications&&typeof source.channelNotifications==="object"&&!Array.isArray(source.channelNotifications)?source.channelNotifications:{};
 const channelNotifications={};
 for(const [channelId,mode] of Object.entries(rawChannels).slice(0,200)){
  const id=String(channelId||"").trim();
  if(!id||id.length>128)continue;
  if(mode==="none"||mode==="mentions")channelNotifications[id]=mode;
 }
 return{
  notificationMode:source.notificationMode==="none"?"none":"mentions",
  channelNotifications,
  desktopNotifications:source.desktopNotifications===true
 };
}
async function getNotificationSettings(env,userId){
 const row=await first(stmt(env.DB_SOCIAL,"SELECT preferences_json,muted_words_json FROM notification_preferences WHERE user_id=? LIMIT 1",userId));
 let preferences={},mutedWords=[];
 try{preferences=JSON.parse(row&&row.preferences_json||"{}")}catch{}
 try{mutedWords=JSON.parse(row&&row.muted_words_json||"[]")}catch{}
 return cleanNotificationSettings(preferences,mutedWords);
}
async function getCommunityNotificationSettings(env,userId,communityId){
 const row=await first(stmt(env.DB_COMMUNITY,"SELECT settings_json FROM community_notification_preferences WHERE user_id=? AND community_id=? LIMIT 1",userId,communityId));
 let value={};
 try{value=JSON.parse(row&&row.settings_json||"{}")}catch{}
 return cleanCommunityNotificationSettings(value);
}
function notificationPassesGlobalSettings(settings,kind,text,extra={}){
 // Moderation notices are mandatory and bypass user notification preferences and mute words.
 if(kind==="moderation"||extra.moderation===true)return true;
 if(settings.notificationPrefs[kind]===false)return false;
 if(extra.communityId&&extra.channelId&&settings.notificationPrefs.community===false)return false;
 const normalized=(String(text||"")+" "+String(extra.snippet||"")).toLowerCase();
 return !settings.mutedWords.some(word=>normalized.includes(word));
}
async function communityNotificationAllowed(env,userId,kind,extra={},cache=null){
 const communityId=String(extra.communityId||""),channelId=String(extra.channelId||"");
 if(!communityId||!channelId)return true;
 try{
  let settings=cache instanceof Map?cache.get(communityId):null;
  if(!settings){
   settings=await getCommunityNotificationSettings(env,userId,communityId);
   if(cache instanceof Map)cache.set(communityId,settings);
  }
  const mode=settings.channelNotifications[channelId]||settings.notificationMode;
  if(mode==="none")return false;
  if(mode==="mentions")return kind==="mention"||kind==="reply";
  return true;
 }catch(error){
  console.warn("[community-notifications] preference lookup failed; preserving delivery",String(error&&error.message||error).slice(0,160));
  return true;
 }
}
async function notificationAllowed(env,userId,kind,text,extra={}){
 const settings=await getNotificationSettings(env,userId);
 if(!notificationPassesGlobalSettings(settings,kind,text,extra))return false;
 return communityNotificationAllowed(env,userId,kind,extra);
}
function notificationAllowedFromSettings(bundle,kind,text,extra={}){
 if(!bundle||!bundle.global)return true;
 if(!notificationPassesGlobalSettings(bundle.global,kind,text,extra))return false;
 const communityId=String(extra.communityId||""),channelId=String(extra.channelId||"");
 if(!communityId||!channelId||bundle.community===null)return true;
 const settings=bundle.community||cleanCommunityNotificationSettings(DEFAULT_COMMUNITY_NOTIFICATION_SETTINGS);
 const mode=settings.channelNotifications[channelId]||settings.notificationMode;
 if(mode==="none")return false;
 if(mode==="mentions")return kind==="mention"||kind==="reply";
 return true;
}
const RECIPIENT_SETTINGS_BATCH_SIZE=200;
async function loadRecipientNotificationSettings(env,recipientIds,communityId=null){
 const ids=[...new Set((recipientIds||[]).map(value=>String(value||"").trim()).filter(Boolean))];
 const defaults=()=>({
  global:cleanNotificationSettings({},[]),
  community:communityId?cleanCommunityNotificationSettings(DEFAULT_COMMUNITY_NOTIFICATION_SETTINGS):null
 });
 const settingsByUser=new Map(ids.map(userId=>[userId,defaults()]));
 for(let offset=0;offset<ids.length;offset+=RECIPIENT_SETTINGS_BATCH_SIZE){
  const batch=ids.slice(offset,offset+RECIPIENT_SETTINGS_BATCH_SIZE),marks=batch.map(()=>"?").join(",");
  const globalRows=await all(stmt(env.DB_SOCIAL,
   "SELECT user_id,preferences_json,muted_words_json FROM notification_preferences WHERE user_id IN ("+marks+")",
   ...batch
  ));
  for(const row of globalRows){
   let preferences={},mutedWords=[];
   try{preferences=JSON.parse(row.preferences_json||"{}")}catch{}
   try{mutedWords=JSON.parse(row.muted_words_json||"[]")}catch{}
   const bundle=settingsByUser.get(String(row.user_id));
   if(bundle)bundle.global=cleanNotificationSettings(preferences,mutedWords);
  }
  if(communityId){
   try{
    const communityRows=await all(stmt(env.DB_COMMUNITY,
     "SELECT user_id,settings_json FROM community_notification_preferences WHERE community_id=? AND user_id IN ("+marks+")",
     communityId,...batch
    ));
    for(const row of communityRows){
     let value={};try{value=JSON.parse(row.settings_json||"{}")}catch{}
     const bundle=settingsByUser.get(String(row.user_id));
     if(bundle)bundle.community=cleanCommunityNotificationSettings(value);
    }
   }catch(error){
    console.warn("[community-notifications] batched preference lookup failed; preserving delivery",String(error&&error.message||error).slice(0,160));
    for(const userId of batch){const bundle=settingsByUser.get(userId);if(bundle)bundle.community=null;}
   }
  }
 }
 return settingsByUser;
}
async function loadMutedRecipientIds(db,table,scopeColumn,scopeId,recipientIds){
 const ids=[...new Set((recipientIds||[]).map(value=>String(value||"").trim()).filter(Boolean))],muted=new Set();
 for(let offset=0;offset<ids.length;offset+=RECIPIENT_SETTINGS_BATCH_SIZE){
  const batch=ids.slice(offset,offset+RECIPIENT_SETTINGS_BATCH_SIZE),marks=batch.map(()=>"?").join(",");
  const rows=await all(stmt(db,"SELECT user_id FROM "+table+" WHERE "+scopeColumn+"=? AND muted=1 AND user_id IN ("+marks+")",scopeId,...batch));
  for(const row of rows)muted.add(String(row.user_id));
 }
 return muted;
}

const PUSH_ENCODER=new TextEncoder();
function pushBase64UrlToBytes(value){
 const input=String(value||"").trim();
 if(!/^[A-Za-z0-9_-]+$/.test(input))throw new Error("Invalid push key encoding");
 const base64=input.replace(/-/g,"+").replace(/_/g,"/");
 const binary=atob(base64+"=".repeat((4-base64.length%4)%4));
 return Uint8Array.from(binary,char=>char.charCodeAt(0));
}
function pushBytesToBase64Url(value){
 const bytes=value instanceof Uint8Array?value:new Uint8Array(value);
 let binary="";for(let i=0;i<bytes.length;i++)binary+=String.fromCharCode(bytes[i]);
 return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
}
function pushConcatBytes(){
 const arrays=Array.from(arguments),length=arrays.reduce((sum,value)=>sum+value.length,0);
 const output=new Uint8Array(length);let offset=0;
 for(const value of arrays){output.set(value,offset);offset+=value.length;}
 return output;
}
async function pushHmacSha256(keyBytes,messageBytes){
 const key=await crypto.subtle.importKey("raw",keyBytes,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return new Uint8Array(await crypto.subtle.sign("HMAC",key,messageBytes));
}
async function pushHkdfExtract(salt,inputKeyMaterial){return pushHmacSha256(salt,inputKeyMaterial);}
async function pushHkdfExpand(pseudorandomKey,info,length){
 const blocks=[];let previous=new Uint8Array(0),produced=0;
 for(let counter=1;produced<length;counter++){
  if(counter>255)throw new Error("Push HKDF output too long");
  previous=await pushHmacSha256(pseudorandomKey,pushConcatBytes(previous,info,new Uint8Array([counter])));
  blocks.push(previous);produced+=previous.length;
 }
 return pushConcatBytes.apply(null,blocks).slice(0,length);
}
function pushGetVapidConfig(env){
 const publicKey=String(env?.VAPID_PUBLIC_KEY||"BN3fQ4-nQyE5a60n8UY0VWvk-mjtyOnMcfq7UvT5sXSIZPuwzQi7D01Dit-EJiZeRx1Tb5k73P4a2Dad_MtaElw").trim();
 const privateKey=String(env?.VAPID_PRIVATE_KEY||"").trim();
 const subject=String(env?.VAPID_SUBJECT||"mailto:admin@kurosns.cc.cd").trim();
 if(!publicKey||!privateKey||!subject)throw Object.assign(new Error("プッシュ通知のVAPID設定が不足しています"),{status:503});
 let subjectUrl,publicBytes,privateBytes;
 try{subjectUrl=new URL(subject);publicBytes=pushBase64UrlToBytes(publicKey);privateBytes=pushBase64UrlToBytes(privateKey)}
 catch(_){throw Object.assign(new Error("プッシュ通知のVAPID設定が正しくありません"),{status:503})}
 if(!["https:","mailto:"].includes(subjectUrl.protocol)||publicBytes.length!==65||publicBytes[0]!==4||privateBytes.length!==32){
  throw Object.assign(new Error("プッシュ通知のVAPID鍵形式が正しくありません"),{status:503});
 }
 return{publicKey,privateKey,subject,publicBytes,privateBytes};
}
function pushValidateEndpoint(value){
 const endpoint=String(value||"").trim();
 if(!endpoint||endpoint.length>2048)throw new Error("通知登録先が正しくありません");
 let url;try{url=new URL(endpoint)}catch(_){throw new Error("通知登録先が正しくありません")}
 const host=url.hostname.toLowerCase();
 const allowed=host==="fcm.googleapis.com"||host==="web.push.apple.com"||host.endsWith(".push.services.mozilla.com");
 if(url.protocol!=="https:"||url.username||url.password||url.hash||!allowed||(url.port&&url.port!=="443"))throw new Error("対応するHTTPS通知サービスの登録先のみ利用できます");
 return url.href;
}
function pushNormalizeSubscription(value,origin){
 if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("通知登録データが正しくありません");
 const endpoint=pushValidateEndpoint(value.endpoint),keys=value.keys&&typeof value.keys==="object"?value.keys:{};
 const p256dh=String(keys.p256dh||""),auth=String(keys.auth||"");
 if(!/^[A-Za-z0-9_-]{80,100}$/.test(p256dh)||!/^[A-Za-z0-9_-]{20,30}$/.test(auth))throw new Error("通知登録キーが正しくありません");
 const publicBytes=pushBase64UrlToBytes(p256dh),authBytes=pushBase64UrlToBytes(auth);
 if(publicBytes.length!==65||publicBytes[0]!==4||authBytes.length!==16)throw new Error("通知登録キーの長さが正しくありません");
 const expirationTime=value.expirationTime==null?null:Number(value.expirationTime);
 if(expirationTime!==null&&(!Number.isFinite(expirationTime)||expirationTime<0))throw new Error("通知登録の有効期限が正しくありません");
 return{endpoint,expirationTime,origin,keys:{p256dh,auth}};
}
async function pushCreateVapidJwt(endpoint,env){
 const config=pushGetVapidConfig(env),audience=new URL(endpoint).origin;
 const jwk={kty:"EC",crv:"P-256",x:pushBytesToBase64Url(config.publicBytes.slice(1,33)),y:pushBytesToBase64Url(config.publicBytes.slice(33,65)),d:pushBytesToBase64Url(config.privateBytes),ext:true,key_ops:["sign"]};
 const key=await crypto.subtle.importKey("jwk",jwk,{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
 const header=pushBytesToBase64Url(PUSH_ENCODER.encode(JSON.stringify({typ:"JWT",alg:"ES256"})));
 const payload=pushBytesToBase64Url(PUSH_ENCODER.encode(JSON.stringify({aud:audience,exp:Math.floor(Date.now()/1000)+12*60*60,sub:config.subject})));
 const input=header+"."+payload;
 const signature=new Uint8Array(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,PUSH_ENCODER.encode(input)));
 if(signature.length!==64)throw new Error("Web Push署名形式が正しくありません");
 const verifyKey=await crypto.subtle.importKey("raw",config.publicBytes,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
 if(!await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},verifyKey,signature,PUSH_ENCODER.encode(input)))throw new Error("VAPID公開鍵と秘密鍵が一致しません");
 return input+"."+pushBytesToBase64Url(signature);
}
async function pushEncryptPayload(subscription,payloadText){
 const keys=subscription?.keys&&typeof subscription.keys==="object"?subscription.keys:{};
 const receiverPublicKey=pushBase64UrlToBytes(keys.p256dh),authSecret=pushBase64UrlToBytes(keys.auth);
 if(receiverPublicKey.length!==65||receiverPublicKey[0]!==4||authSecret.length!==16)throw new Error("Push subscription encryption keys are invalid");
 const receiverKey=await crypto.subtle.importKey("raw",receiverPublicKey,{name:"ECDH",namedCurve:"P-256"},false,[]);
 const senderPair=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
 const senderPublicKey=new Uint8Array(await crypto.subtle.exportKey("raw",senderPair.publicKey));
 const sharedSecret=new Uint8Array(await crypto.subtle.deriveBits({name:"ECDH",public:receiverKey},senderPair.privateKey,256));
 const keyInfo=pushConcatBytes(PUSH_ENCODER.encode("WebPush: info\0"),receiverPublicKey,senderPublicKey);
 const inputKeyMaterial=await pushHkdfExpand(await pushHkdfExtract(authSecret,sharedSecret),keyInfo,32);
 const salt=crypto.getRandomValues(new Uint8Array(16));
 const prk=await pushHkdfExtract(salt,inputKeyMaterial);
 const cek=await pushHkdfExpand(prk,PUSH_ENCODER.encode("Content-Encoding: aes128gcm\0"),16);
 const nonce=await pushHkdfExpand(prk,PUSH_ENCODER.encode("Content-Encoding: nonce\0"),12);
 const message=PUSH_ENCODER.encode(String(payloadText||""));
 const plaintext=pushConcatBytes(message,new Uint8Array([2]));
 const aesKey=await crypto.subtle.importKey("raw",cek,{name:"AES-GCM"},false,["encrypt"]);
 const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce,tagLength:128},aesKey,plaintext));
 if(ciphertext.length>4096)throw new Error("Push payload exceeds the Web Push record limit");
 return pushConcatBytes(salt,new Uint8Array([0,0,16,0,senderPublicKey.length]),senderPublicKey,ciphertext);
}
async function pushSendWeb(subscription,payload,env){
 const endpoint=pushValidateEndpoint(subscription?.endpoint),config=pushGetVapidConfig(env);
 const jwt=await pushCreateVapidJwt(endpoint,env);
 const encrypted=await pushEncryptPayload(subscription,JSON.stringify(payload));
 const response=await fetch(endpoint,{method:"POST",headers:{
  "Authorization":"vapid t="+jwt+", k="+config.publicKey,
  "Content-Encoding":"aes128gcm","Content-Type":"application/octet-stream",
  "TTL":"86400","Urgency":payload.requireInteraction?"high":"normal"
 },body:encrypted,signal:AbortSignal.timeout(10000)});
 if(!response.ok){const error=new Error("Push service returned HTTP "+response.status);error.statusCode=response.status;throw error}
 return response.status;
}
function pushOriginForSubscription(value){
 const candidate=String(value||"");
 const origin=normalizeOrigin(candidate);
 return origin&&new Set(["https://kurosns.cc.cd","https://www.kurosns.cc.cd","https://kuro2.cc.cd","https://www.kuro2.cc.cd"]).has(origin)?origin:"https://kurosns.cc.cd";
}
function pushUrlForPayload(origin,payload){
 const url=new URL("/",pushOriginForSubscription(origin));
 if(payload?.notificationId)url.searchParams.set("notification",String(payload.notificationId));
 if(payload?.callId){
  url.searchParams.set("call",String(payload.callId));
  if(payload.conversationId)url.searchParams.set("conversationId",String(payload.conversationId));
  if(payload.conversationType)url.searchParams.set("conversationType",String(payload.conversationType));
 }
 return url.href;
}
async function pushSendToUser(env,userId,payload={},endpointOnly=null){
 const db=env?.DB_SOCIAL;
 if(!db||!PROFILE_UUID.test(String(userId||"")))return{ok:false,sent:0,registered:0,skipped:"push_database_unavailable"};
 let rows=[];
 try{
  rows=await all(stmt(db,"SELECT id,endpoint,subscription_json,origin FROM push_subscriptions WHERE user_id=?"+(endpointOnly?" AND endpoint=?":"")+" LIMIT 20",...(endpointOnly?[String(userId),String(endpointOnly)]:[String(userId)])));
 }catch(error){console.warn("[kuro-sns-push] subscription read failed",String(error?.message||error).slice(0,140));return{ok:false,sent:0,registered:0,skipped:"push_subscription_table_unavailable"}}
 if(!rows.length)return{ok:false,sent:0,registered:0,skipped:"no_subscription"};
 const results=await Promise.all(rows.map(async row=>{
  try{
   const subscription=JSON.parse(String(row.subscription_json||"{}"));
   if(!subscription||typeof subscription!=="object"||String(subscription.endpoint||"")!==String(row.endpoint||""))throw new Error("Stored subscription is invalid");
   const origin=pushOriginForSubscription(row.origin||subscription.origin);
   const data={...payload,url:String(payload.url||pushUrlForPayload(origin,payload)),suppressWhenActive:payload.suppressWhenActive!==false};
   await pushSendWeb(subscription,data,env);
   return{id:String(row.id),ok:true,stale:false};
  }catch(error){
   const status=Number(error?.statusCode)||0;
   console.warn("[kuro-sns-push] delivery failed",{status,reason:String(error?.message||error).slice(0,120)});
   return{id:String(row.id),ok:false,stale:status===404||status===410,status};
  }
 }));
 const stale=results.filter(item=>item.stale).map(item=>item.id);
 if(stale.length){
  try{
   for(let offset=0;offset<stale.length;offset+=80){
    const batch=stale.slice(offset,offset+80),marks=batch.map(()=>"?").join(",");
    await run(stmt(db,"DELETE FROM push_subscriptions WHERE user_id=? AND id IN ("+marks+")",String(userId),...batch));
   }
  }catch(error){console.warn("[kuro-sns-push] stale subscription cleanup failed",String(error?.message||error).slice(0,120))}
 }
 const sent=results.filter(item=>item.ok).length;
 return{ok:sent>0,sent,registered:results.length,failed:results.filter(item=>!item.ok&&!item.stale).length,pruned:stale.length};
}
async function pushSendToUsers(env,userIds,payload,ctx=null){
 const ids=[...new Set((userIds||[]).map(String).filter(value=>PROFILE_UUID.test(value)))];
 const task=Promise.all(ids.map(userId=>pushSendToUser(env,userId,payload))).then(results=>({
  ok:results.some(item=>item.ok),sent:results.reduce((sum,item)=>sum+(Number(item.sent)||0),0),
  registered:results.reduce((sum,item)=>sum+(Number(item.registered)||0),0),
  failed:results.reduce((sum,item)=>sum+(Number(item.failed)||0),0),
  skipped:results.every(item=>item.skipped==="no_subscription")?"no_subscription":null
 }));
 if(ctx&&typeof ctx.waitUntil==="function"){ctx.waitUntil(task);return{ok:true,queued:true,recipients:ids.length}}
 return await task;
}
async function pushSendViaSupabase(env,user,event){
 const base=String(env?.SUPABASE_URL||"").replace(/\/+$/,"");
 const anon=String(env?.SUPABASE_ANON_KEY||"");
 const accessToken=String(user?._accessToken||"");
 if(!base||!anon||!accessToken)return{ok:false,sent:0,registered:0,error:"Supabase push bridge is not configured"};
 try{
  const response=await fetch(base+"/functions/v1/send-chat-push",{
   method:"POST",
   headers:{
    "authorization":"Bearer "+accessToken,
    "apikey":anon,
    "content-type":"application/json",
    "accept":"application/json"
   },
   body:JSON.stringify(event||{}),
   signal:AbortSignal.timeout(12000)
  });
  const raw=await response.text();
  let data={};try{data=raw?JSON.parse(raw):{}}catch(_){}
  if(!response.ok)return{...data,ok:false,status:response.status,error:data.error||"Push delivery failed"};
  return{...data,ok:Number(data.sent||0)>0||data.ok===true};
 }catch(error){
  console.warn("[kuro-sns-push] Edge delivery failed",String(error?.message||error).slice(0,160));
  return{ok:false,sent:0,registered:0,error:String(error?.message||error).slice(0,160)};
 }
}
async function handlePushSubscriptionRoute(request,env,user,p,m){
 const origin=normalizeOrigin(request.headers.get("origin"));
 if(!origin||!allowedOrigins(env).has(origin))return bad("Origin not allowed",403);
 if(p==="/push/subscriptions"&&m==="POST"){
  const input=await body(request);let subscription;
  try{subscription=pushNormalizeSubscription(input.subscription,origin)}catch(error){return bad(String(error?.message||"通知登録データが正しくありません"),400)}
  const db=env.DB_SOCIAL;if(!db)return bad("通知データベースに接続できません",503);
  const current=await first(stmt(db,"SELECT COUNT(*) AS count FROM push_subscriptions WHERE user_id=?",user.id));
  const existing=await first(stmt(db,"SELECT id FROM push_subscriptions WHERE endpoint=? LIMIT 1",subscription.endpoint));
  if(!existing&&Number(current?.count||0)>=10)return bad("このアカウントに登録できる通知端末は10台までです",429);
  const ts=now(),subscriptionId=id();
  await run(stmt(db,"INSERT INTO push_subscriptions(id,user_id,endpoint,subscription_json,origin,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,subscription_json=excluded.subscription_json,origin=excluded.origin,updated_at=excluded.updated_at",
   subscriptionId,user.id,subscription.endpoint,JSON.stringify(subscription),origin,ts,ts));
  return json({ok:true,registered:true,origin});
 }
 if(p==="/push/subscriptions"&&m==="DELETE"){
  const input=await body(request);let endpoint;
  try{endpoint=pushValidateEndpoint(input.endpoint)}catch(error){return bad(String(error?.message||"通知登録先が正しくありません"),400)}
  const result=await run(stmt(env.DB_SOCIAL,"DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?",user.id,endpoint));
  return json({ok:true,deleted:Number(result?.meta?.changes||0)});
 }
 if(p==="/push/test"&&m==="POST"){
  const input=await body(request);let endpoint;
  try{endpoint=pushValidateEndpoint(input.endpoint)}catch(error){return bad(String(error?.message||"通知登録先が正しくありません"),400)}
  const result=await pushSendToUser(env,user.id,{
   title:"KURO SNS",body:"この端末のプッシュ通知テストです",tag:"kuro-push-test-"+Date.now(),suppressWhenActive:false
  },endpoint);
  if(!result.sent)return json({...result,error:result.skipped==="no_subscription"?"通知端末が登録されていません":"テスト通知を送信できませんでした"},502);
  return json({...result,ok:true});
 }
 return null;
}
async function handlePushEventRoute(request,env,user){
 const input=await body(request);
 const result=await pushSendViaSupabase(env,user,input);
 return json(result);
}
async function saveNotificationSettings(env,userId,value){
 const source=value&&typeof value==="object"?value:{};
 const sourceHasMotionSettings=!!(source.motionSettings&&typeof source.motionSettings==="object"&&!Array.isArray(source.motionSettings));
 let storedMotionSettings=sourceHasMotionSettings?source.motionSettings:null;
 let motionSettingsConfigured=typeof source.motionSettingsConfigured==="boolean"?source.motionSettingsConfigured:sourceHasMotionSettings;
 if(!sourceHasMotionSettings){
  const existing=await first(stmt(env.DB_SOCIAL,"SELECT preferences_json FROM notification_preferences WHERE user_id=? LIMIT 1",userId));
  let existingPreferences={};
  try{existingPreferences=JSON.parse(existing&&existing.preferences_json||"{}")}catch{}
  storedMotionSettings=existingPreferences.motionSettings;
  const existingHasMotionSettings=!!(storedMotionSettings&&typeof storedMotionSettings==="object"&&!Array.isArray(storedMotionSettings));
  motionSettingsConfigured=typeof existingPreferences.motionSettingsConfigured==="boolean"?existingPreferences.motionSettingsConfigured:existingHasMotionSettings;
 }
 const settings=cleanNotificationSettings({...((source.notificationPrefs&&typeof source.notificationPrefs==="object"&&!Array.isArray(source.notificationPrefs))?source.notificationPrefs:{}),motionSettings:storedMotionSettings,motionSettingsConfigured},source.mutedWords);
 const storedPreferences={...settings.notificationPrefs,motionSettings:settings.motionSettings,motionSettingsConfigured:settings.motionSettingsConfigured};
 await run(stmt(env.DB_SOCIAL,"INSERT INTO notification_preferences(user_id,preferences_json,muted_words_json,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET preferences_json=excluded.preferences_json,muted_words_json=excluded.muted_words_json,updated_at=excluded.updated_at",userId,JSON.stringify(storedPreferences),JSON.stringify(settings.mutedWords),now()));
 return settings;
}
async function saveCommunityNotificationSettings(env,userId,communityId,value){
 const settings=cleanCommunityNotificationSettings(value);
 await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_notification_preferences(user_id,community_id,settings_json,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id,community_id) DO UPDATE SET settings_json=excluded.settings_json,updated_at=excluded.updated_at",userId,communityId,JSON.stringify(settings),now()));
 return settings;
}
async function hmacSha256Hex(secret,value){
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const signature=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(value)));
 return Array.from(signature,byte=>byte.toString(16).padStart(2,"0")).join("");
}
function safeHexEqual(left,right){
 if(typeof left!=="string"||typeof right!=="string"||left.length!==right.length)return false;
 let diff=0;for(let i=0;i<left.length;i++)diff|=left.charCodeAt(i)^right.charCodeAt(i);
 return diff===0;
}
async function notify(env,userId,actorId,kind,text,extra={},ctx=null,actorUser=null,options=null){
 if(!userId||!actorId||userId===actorId)return null;
 if(await blocked(env,actorId,userId))return null;
 const settingsBundle=options&&options.settingsBundle||null;
 const allowed=settingsBundle
  ?notificationAllowedFromSettings(settingsBundle,kind,text,extra)
  :await notificationAllowed(env,userId,kind,text,extra);
 if(!allowed)return null;
 const notification={id:id(),user_id:userId,actor_id:actorId,kind,body:text,payload:JSON.stringify(extra),created_at:now()};
 await run(stmt(env.DB_SOCIAL,"INSERT INTO notifications(id,user_id,actor_id,kind,body,payload,created_at) VALUES(?,?,?,?,?,?,?)",notification.id,userId,actorId,kind,text,notification.payload,notification.created_at));
 const deliveryState=await broadcast(env,userId,{type:"notification",notification:{id:notification.id,kind,text,ts:notification.created_at,...extra}});
 const hasChatMessage=!!(extra.conversationId&&extra.messageId);
 const pushEvent=hasChatMessage
  ?{type:"sns_message",conversationId:String(extra.conversationId),conversationType:extra.group?"group":"dm",messageId:String(extra.messageId),allowedRecipientIds:[String(userId)]}
  :{type:"worker_notification",notificationId:notification.id,targetUserId:String(userId),allowedRecipientIds:[String(userId)]};
 const pushTask=actorUser&&actorUser._accessToken
  ?pushSendViaSupabase(env,actorUser,pushEvent)
  :Promise.resolve({ok:false,sent:0,registered:0,skipped:"no_authenticated_push_context"});
 if(ctx&&typeof ctx.waitUntil==="function")ctx.waitUntil(pushTask);
 else await pushTask;
 return options&&options.includeDeliveryState?{notification,deliveryState}:notification;
}
async function notifyMentions(env,actor,text,extra={},skipIds=[],allowIds=null,ctx=null){
 const value=String(text||"");
 const matches=value.matchAll(/@([A-Za-z0-9_]{3,24})/g);
 const handles=[...new Set([...matches].map(match=>match[1].toLowerCase()))];
 const skipped=new Set([String(actor.id),...(skipIds||[]).map(String)]);
 const allowed=allowIds===null?null:new Set((allowIds||[]).map(String));
 if(!extra.direct&&/(^|\s)@everyone(?=\s|$)/i.test(value)&&allowed){
  for(const targetId of allowed){
   if(skipped.has(String(targetId)))continue;
   await notify(env,targetId,actor.id,"mention",String(actor.name||"ユーザー")+"さんが全員にメンションしました",{...extra,all:true,handle:actor.handle||"",snippet:value.slice(0,180)},ctx,actor);
  }
 }
 for(const handle of handles){
  if(handle==="everyone"||handle===String(actor.handle||"").toLowerCase())continue;
  const target=await resolveUserId(env,handle,actor._accessToken);
  if(!target||skipped.has(String(target))||(allowed&&!allowed.has(String(target))))continue;
  await notify(env,target,actor.id,"mention",String(actor.name||"ユーザー")+"さんがあなたをメンションしました",{...extra,handle:actor.handle||"",snippet:value.slice(0,180)},ctx,actor);
 }
}

const OFFICIAL_COMMUNITY_ID="kuro-sns-official-v1";
const OFFICIAL_COMMUNITY_ADMIN_HANDLE="kuro_admin";
const OFFICIAL_COMMUNITY_MEMBER_ROLE_ID="kuro-sns-official-member-role";
const OFFICIAL_COMMUNITY_ADMIN_ROLE_ID="kuro-sns-official-admin-role";
const OFFICIAL_COMMUNITY_CHANNEL_ID="kuro-sns-official-general";
async function resolveOfficialCommunityAdminId(env,token){
 const query=new URLSearchParams({select:"id,username",username:"eq."+OFFICIAL_COMMUNITY_ADMIN_HANDLE,limit:"1"});
 const rows=await supabaseRest(env,token,"profiles?"+query.toString());
 const admin=Array.isArray(rows)?rows.find(row=>String(row.username||"").toLowerCase()===OFFICIAL_COMMUNITY_ADMIN_HANDLE):null;
 const adminId=String(admin&&admin.id||"");
 if(!PROFILE_UUID.test(adminId))throw Object.assign(new Error("公式コミュニティ管理者 kuro_admin のプロフィールを確認できません"),{status:503});
 return adminId;
}
async function ensureOfficialCommunity(env,token,userId){
 const db=env.DB_COMMUNITY;
 if(!db)throw Object.assign(new Error("コミュニティデータベースに接続できません"),{status:503});
 const adminId=await resolveOfficialCommunityAdminId(env,token);
 const ts=now();
 await run(stmt(db,"INSERT OR IGNORE INTO communities(id,name,description,owner_id,invite_code,settings_json,created_at,updated_at) VALUES(?,?,?,?,NULL,?,?,?)",
  OFFICIAL_COMMUNITY_ID,"KURO SNS 公式コミュニティ","KURO SNSの公式コミュニティです。お知らせや交流に利用できます。",adminId,JSON.stringify({official:true}),ts,ts));
 await run(stmt(db,"UPDATE communities SET owner_id=?,updated_at=? WHERE id=?",adminId,ts,OFFICIAL_COMMUNITY_ID));
 await run(stmt(db,"INSERT OR IGNORE INTO community_roles(id,community_id,name,color,permissions_json,position,is_default) VALUES(?,?,?,?,?,?,?)",
  OFFICIAL_COMMUNITY_ADMIN_ROLE_ID,OFFICIAL_COMMUNITY_ID,"admin","#635BFF",JSON.stringify({all:true}),100,0));
 await run(stmt(db,"INSERT OR IGNORE INTO community_roles(id,community_id,name,color,permissions_json,position,is_default) VALUES(?,?,?,?,?,?,?)",
  OFFICIAL_COMMUNITY_MEMBER_ROLE_ID,OFFICIAL_COMMUNITY_ID,"member","#777777",JSON.stringify({sendMessages:true,attachFiles:true}),0,1));
 await run(stmt(db,"INSERT OR IGNORE INTO community_channels(id,community_id,name,topic,channel_type,position,created_at) VALUES(?,?,?,?,?,?,?)",
  OFFICIAL_COMMUNITY_CHANNEL_ID,OFFICIAL_COMMUNITY_ID,"雑談","KURO SNSの利用者同士で交流しましょう。","text",0,ts));
 const bootstrapped=await first(stmt(db,"SELECT 1 FROM community_system_state WHERE key=?","official_community_members_v1"));
 if(!bootstrapped){
  let offset=0,complete=false;
  try{
   while(offset<50000){
    const query=new URLSearchParams({select:"id",order:"id.asc",limit:"1000",offset:String(offset)});
    const rows=await supabaseRest(env,token,"profiles?"+query.toString());
    if(!Array.isArray(rows))throw new Error("プロフィール一覧を取得できません");
    for(const row of rows){
     const memberId=String(row&&row.id||"");
     if(!PROFILE_UUID.test(memberId))continue;
     const roleId=memberId===adminId?OFFICIAL_COMMUNITY_ADMIN_ROLE_ID:OFFICIAL_COMMUNITY_MEMBER_ROLE_ID;
     await run(stmt(db,"INSERT OR IGNORE INTO community_members(community_id,user_id,role_id,joined_at) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM community_opt_outs WHERE community_id=? AND user_id=?)",
      OFFICIAL_COMMUNITY_ID,memberId,roleId,ts,OFFICIAL_COMMUNITY_ID,memberId));
    }
    if(rows.length<1000){complete=true;break;}
    offset+=rows.length;
   }
   if(complete)await run(stmt(db,"INSERT OR REPLACE INTO community_system_state(key,value,updated_at) VALUES(?,?,?)","official_community_members_v1","profiles_backfilled",now()));
  }catch(error){
   console.warn("[kuro-sns-worker] official community profile backfill will retry",String(error&&error.message||error));
  }
 }
 const currentRole=String(userId)===adminId?OFFICIAL_COMMUNITY_ADMIN_ROLE_ID:OFFICIAL_COMMUNITY_MEMBER_ROLE_ID;
 await run(stmt(db,"INSERT OR IGNORE INTO community_members(community_id,user_id,role_id,joined_at) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM community_opt_outs WHERE community_id=? AND user_id=?)",
  OFFICIAL_COMMUNITY_ID,String(userId),currentRole,now(),OFFICIAL_COMMUNITY_ID,String(userId)));
 await run(stmt(db,"UPDATE community_members SET role_id=? WHERE community_id=? AND role_id=? AND user_id<>?",OFFICIAL_COMMUNITY_MEMBER_ROLE_ID,OFFICIAL_COMMUNITY_ID,OFFICIAL_COMMUNITY_ADMIN_ROLE_ID,adminId));
 await run(stmt(db,"DELETE FROM community_opt_outs WHERE community_id=? AND user_id=?",OFFICIAL_COMMUNITY_ID,adminId));
 await run(stmt(db,"INSERT OR IGNORE INTO community_members(community_id,user_id,role_id,joined_at) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM community_opt_outs WHERE community_id=? AND user_id=?)",OFFICIAL_COMMUNITY_ID,adminId,OFFICIAL_COMMUNITY_ADMIN_ROLE_ID,ts,OFFICIAL_COMMUNITY_ID,adminId));
 await run(stmt(db,"UPDATE community_members SET role_id=? WHERE community_id=? AND user_id=?",OFFICIAL_COMMUNITY_ADMIN_ROLE_ID,OFFICIAL_COMMUNITY_ID,adminId));
 return adminId;
}

const AGORA_APP_ID="18a40acb90be4881b4134a71782c7c26";
const AGORA_TOKEN_TTL=3600;
const agoraEncoder=new TextEncoder();
function agoraConcat(parts){
 const length=parts.reduce((sum,part)=>sum+part.length,0),out=new Uint8Array(length);
 let offset=0;for(const part of parts){out.set(part,offset);offset+=part.length;}return out;
}
function agoraU16(value){const out=new Uint8Array(2);new DataView(out.buffer).setUint16(0,value,true);return out;}
function agoraU32(value){const out=new Uint8Array(4);new DataView(out.buffer).setUint32(0,value>>>0,true);return out;}
function agoraPackBytes(value){return agoraConcat([agoraU16(value.length),value]);}
function agoraPackString(value){return agoraPackBytes(agoraEncoder.encode(String(value)));}
async function agoraHmac(keyBytes,messageBytes){
 const key=await crypto.subtle.importKey("raw",keyBytes,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return new Uint8Array(await crypto.subtle.sign("HMAC",key,messageBytes));
}
function agoraBase64(bytes){
 let binary="";for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+0x8000,bytes.length)));
 return btoa(binary);
}
async function buildAgoraRtcToken(channel,uid,certificate){
 const issueTs=Math.floor(Date.now()/1000),ttl=AGORA_TOKEN_TTL;
 const saltBytes=crypto.getRandomValues(new Uint8Array(4));
 const salt=(new DataView(saltBytes.buffer).getUint32(0,true)%99999999)+1;
 // Match Agora AccessToken2 exactly: HMAC key is the little-endian timestamp/salt,
 // and the message is the App Certificate / previous signing value.
 let signing=await agoraHmac(agoraU32(issueTs),agoraEncoder.encode(certificate));
 signing=await agoraHmac(agoraU32(salt),signing);
 const privilegeMap=agoraConcat([
  agoraU16(3),agoraU16(1),agoraU32(ttl),agoraU16(2),agoraU32(ttl),agoraU16(3),agoraU32(ttl)
 ]);
 const rtcService=agoraConcat([agoraU16(1),privilegeMap,agoraPackString(channel),agoraPackString(String(uid))]);
 const signingInfo=agoraConcat([
  agoraPackString(AGORA_APP_ID),agoraU32(issueTs),agoraU32(ttl),agoraU32(salt),agoraU16(1),rtcService
 ]);
 const signature=await agoraHmac(signing,signingInfo);
 const content=agoraConcat([agoraPackBytes(signature),signingInfo]);
 const compressed=await new Response(new Blob([content]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer();
 return "007"+agoraBase64(new Uint8Array(compressed));
}
async function getCallParticipants(env,kind,conversationId,userId){
 if(!PROFILE_UUID.test(String(conversationId||"")))throw Object.assign(new Error("会話IDが正しくありません"),{status:400});
 let rows=[];
 if(kind==="dm"){
  if(!env.DB_DM)throw Object.assign(new Error("個別チャットDBに接続できません"),{status:503});
  rows=await all(stmt(env.DB_DM,"SELECT user_id FROM direct_participants WHERE conversation_id=?",conversationId));
 }else if(kind==="group"){
  if(!env.DB_GROUP)throw Object.assign(new Error("グループチャットDBに接続できません"),{status:503});
  rows=await all(stmt(env.DB_GROUP,"SELECT user_id FROM group_members WHERE group_id=? AND left_at IS NULL",conversationId));
 }else{
  throw Object.assign(new Error("通話の種類が正しくありません"),{status:400});
 }
 const members=[...new Set(rows.map(row=>String(row.user_id||"")).filter(value=>PROFILE_UUID.test(value)))];
 if(!members.includes(String(userId)))throw Object.assign(new Error("このトークに参加していないため通話できません"),{status:403});
 if(members.length<2)throw Object.assign(new Error("通話相手がいません"),{status:409});
 return members;
}
async function persistAgoraCallHistory(env,conversationType,conversationId,callId,actor,signalType,mode){
 const db=conversationType==="dm"?env.DB_DM:env.DB_GROUP;
 const table=conversationType==="dm"?"direct_messages":"group_messages";
 const keyColumn=conversationType==="dm"?"conversation_id":"group_id";
 const conversationTable=conversationType==="dm"?"direct_conversations":"group_conversations";
 const ts=now(),participants=await getCallParticipants(env,conversationType,conversationId,actor.id);
 const existing=await first(stmt(db,"SELECT id,payload,created_at FROM "+table+" WHERE "+keyColumn+"=? AND json_extract(payload,'$.callHistory.callId')=? LIMIT 1",conversationId,callId));
 if(!existing&&signalType==="invite"){
  const history={callId,mode,status:"ringing",callerId:String(actor.id),callerName:String(actor.name||actor.handle||"ユーザー"),participants,startedAt:ts,connectedAt:null,endedAt:null,durationSeconds:0};
  const messageId=id(),bodyText=mode==="video"?"ビデオ通話を発信しました":"音声通話を発信しました",payload=JSON.stringify({callHistory:history});
  if(conversationType==="dm")await run(stmt(db,"INSERT INTO direct_messages(id,conversation_id,sender_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",messageId,conversationId,actor.id,bodyText,"[]",null,payload,ts));
  else await run(stmt(db,"INSERT INTO group_messages(id,group_id,sender_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",messageId,conversationId,actor.id,bodyText,"[]",null,payload,ts));
  await run(stmt(db,"UPDATE "+conversationTable+" SET updated_at=? WHERE id=?",ts,conversationId));
  const message={id:messageId,senderId:String(actor.id),text:bodyText,media:[],ts,callHistory:history};
  await Promise.all(participants.map(memberId=>broadcast(env,memberId,{type:"message",conversationId,group:conversationType==="group",message})));
  return history;
 }
 if(!existing)return null;
 let history={};try{history=JSON.parse(existing.payload||"{}").callHistory||{}}catch{}
 if(String(history.callId||"")!==callId)return null;
 if(["completed","missed","declined","busy","cancelled"].includes(String(history.status||"")))return history;
 if(signalType==="accept"&&String(actor.id)!==String(history.callerId||"")&&history.status==="ringing")history={...history,status:"connected",connectedAt:ts,acceptedBy:String(actor.id)};
 else if((signalType==="reject"||signalType==="busy")&&conversationType==="group"&&history.status==="ringing"){
  const responses=history.responses&&typeof history.responses==="object"?history.responses:{};
  history={...history,responses:{...responses,[String(actor.id)]:signalType==="reject"?"declined":"busy"}};
 }else if(signalType==="reject"&&conversationType==="dm"&&history.status==="ringing")history={...history,status:"declined",endedAt:ts,durationSeconds:0};
 else if(signalType==="busy"&&conversationType==="dm"&&history.status==="ringing")history={...history,status:"busy",endedAt:ts,durationSeconds:0};
 else if(signalType==="timeout"&&String(actor.id)===String(history.callerId||"")&&history.status==="ringing")history={...history,status:"missed",endedAt:ts,durationSeconds:0};
 else if(signalType==="end"){
  const connectedAt=Number(history.connectedAt||0),callerEnded=String(actor.id)===String(history.callerId||"");
  history={...history,status:connectedAt?"completed":callerEnded?"cancelled":"missed",endedAt:ts,durationSeconds:connectedAt?Math.max(0,Math.floor((ts-connectedAt)/1000)):0};
 }
 const duration=Number(history.durationSeconds||0);
 const bodyText=history.status==="completed"?(history.mode==="video"?"ビデオ通話":"音声通話")+"・"+Math.floor(duration/60)+"分"+(duration%60)+"秒":history.status==="missed"?"不在着信":history.status==="declined"?"応答なし":history.status==="busy"?"相手は通話中です":history.status==="cancelled"?"発信をキャンセルしました":history.mode==="video"?"ビデオ通話":"音声通話";
 const activeCallGuard=(signalType==="timeout"||signalType==="accept")?" AND json_extract(payload,'$.callHistory.status')='ringing'":"";
 await run(stmt(db,"UPDATE "+table+" SET body=?,payload=? WHERE id=? AND "+keyColumn+"=?"+activeCallGuard,bodyText,JSON.stringify({callHistory:history}),existing.id,conversationId));
 await run(stmt(db,"UPDATE "+conversationTable+" SET updated_at=? WHERE id=?",ts,conversationId));
 if(signalType==="timeout"||signalType==="accept"){
  const latest=await first(stmt(db,"SELECT payload FROM "+table+" WHERE id=? AND "+keyColumn+"=? LIMIT 1",existing.id,conversationId));
  if(latest){try{history=JSON.parse(latest.payload||"{}").callHistory||history}catch{}}
  if((signalType==="timeout"&&history.status!=="missed")||(signalType==="accept"&&history.status!=="connected"))return history;
 }
 const message={id:existing.id,senderId:String(history.callerId||actor.id),text:bodyText,media:[],ts:Number(existing.created_at||ts),callHistory:history,delivery:"sent"};
 await Promise.all(participants.map(memberId=>broadcast(env,memberId,{type:"message",conversationId,group:conversationType==="group",message})));
 return history;
}
async function handleAgoraCallRoute(request,env,user,kind,ctx){
 const input=await body(request);
 const conversationType=String(input.conversationType||"");
 const conversationId=String(input.conversationId||"");
 const callId=String(input.callId||"");
 if(!PROFILE_UUID.test(callId))return bad("通話IDが正しくありません",400);
 const members=await getCallParticipants(env,conversationType,conversationId,user.id);
 const streamType=kind==="token"&&input.streamType==="screen"?"screen":"camera";
 const digest=await sha256Hex(streamType==="screen"?"kuro-agora-screen-uid:"+user.id+":"+callId:"kuro-agora-uid:"+user.id);
 let uid=(Number.parseInt(digest.slice(0,8),16)>>>0)||1;
 if(streamType==="screen"){const cameraDigest=await sha256Hex("kuro-agora-uid:"+user.id),cameraUid=(Number.parseInt(cameraDigest.slice(0,8),16)>>>0)||1;if(uid===cameraUid)uid=uid===4294967295?1:uid+1;}
 if(kind==="token"){
  const channel="kuro_"+(await sha256Hex("kuro-agora-call:"+conversationType+":"+conversationId+":"+callId)).slice(0,48);
  const certificate=String(env.AGORA_APP_CERTIFICATE||"").trim();
  if(/^[0-9a-f]{32}$/i.test(certificate)){
   const token=await buildAgoraRtcToken(channel,uid,certificate);
   return json({appId:AGORA_APP_ID,channel,uid,token,tokenRequired:true,expiresAt:Date.now()+AGORA_TOKEN_TTL*1000});
  }
  // Explicit opt-in only: App-ID-only testing requires App Certificate authentication
  // to be disabled for this Agora project. Never enable this for production.
  if(String(env.AGORA_TEST_MODE||"").trim().toLowerCase()==="true"){
   return json({appId:AGORA_APP_ID,channel,uid,token:"",tokenRequired:false,testMode:true});
  }
  return bad("AgoraのApp Certificateが未設定です。テスト接続を使う場合はCloudflareでAGORA_TEST_MODE=trueを明示してください",503);
 }
 const signalType=String(input.signalType||"");
 const mode=input.mode==="video"?"video":"audio";
 if(!["invite","accept","reject","end","busy","timeout","screen_start","screen_stop"].includes(signalType))return bad("通話イベントが正しくありません",400);
 const isScreenSignal=signalType==="screen_start"||signalType==="screen_stop";
 const screenAgoraUid=Number(input.screenAgoraUid||0);
 if(isScreenSignal){
  const expectedDigest=await sha256Hex("kuro-agora-screen-uid:"+user.id+":"+callId);
  let expectedUid=(Number.parseInt(expectedDigest.slice(0,8),16)>>>0)||1;
  const cameraDigest=await sha256Hex("kuro-agora-uid:"+user.id),cameraUid=(Number.parseInt(cameraDigest.slice(0,8),16)>>>0)||1;
  if(expectedUid===cameraUid)expectedUid=expectedUid===4294967295?1:expectedUid+1;
  if(!Number.isInteger(screenAgoraUid)||screenAgoraUid!==expectedUid)return bad("画面共有IDが正しくありません",400);
 }
 if(!env.REALTIME)return bad("通話通知用Realtimeが利用できません",503);
 const callHistory=isScreenSignal?null:await persistAgoraCallHistory(env,conversationType,conversationId,callId,user,signalType,mode);
 if(signalType==="timeout"&&callHistory?.status!=="missed")return json({ok:true,ignored:true,status:String(callHistory?.status||"unknown")});
 if(signalType==="accept"&&callHistory?.status!=="connected")return json({ok:true,ignored:true,status:String(callHistory?.status||"unknown")});
 const event={
  type:"call_signal",signalType,callId,conversationType,conversationId,
  fromUserId:String(user.id),fromName:String(user.name||user.handle||"ユーザー"),
  fromHandle:String(user.handle||""),fromAvatar:String(user.avatar||""),fromAgoraUid:uid,mode,...(isScreenSignal?{screenAgoraUid}:{}),at:Date.now()
 };
 const recipients=members.filter(memberId=>memberId!==String(user.id));
 await Promise.all(recipients.map(async memberId=>{
  const stub=env.REALTIME.get(env.REALTIME.idFromName("user:"+memberId));
  await stub.fetch("https://internal/publish",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(event)});
 }));
 // Screen-share state is transient media signaling; do not invoke push delivery or call-history writes.
 if(isScreenSignal)return json({ok:true,notified:recipients.length,push:{ok:true,sent:0,registered:0,skipped:"screen_signal"}});
 // Call pushes use Supabase Edge delivery after Worker-side participant/history verification.
 let pushResult={ok:false,sent:0,registered:0,skipped:"not_attempted"};
 try{
  const allowedRecipients=[];
  if(signalType==="invite"){
   for(const memberId of recipients){
    if(await notificationAllowed(env,memberId,"dm",user.name+"さんから着信があります"))allowedRecipients.push(memberId);
   }
  }else{
   allowedRecipients.push(...recipients);
  }
  pushResult=await pushSendViaSupabase(env,user,{
   type:signalType==="invite"?"call_invite":"call_clear",
   senderId:String(user.id),
   callId,conversationId,conversationType,mode,
   fromName:String(user.name||user.handle||"KURO SNSユーザー").slice(0,60),
   fromAvatar:String(user.avatar||"").slice(0,2048),
   fromAgoraUid:uid,
   allowedRecipientIds:allowedRecipients
  });
 }catch(error){
  pushResult={ok:false,error:String(error?.message||error).slice(0,160)};
  console.warn("[kuro-sns-call] Worker push delivery failed",pushResult);
 }
 return json({ok:true,notified:recipients.length,push:pushResult});
}

const REPORT_TARGET_TYPES=new Set(["post","comment","story","dm","group_message","community_message","user"]);
const REPORT_REASONS=new Set(["スパム","嫌がらせ・いじめ","不適切な内容","なりすまし","詐欺・なりすまし誘導","個人情報","権利侵害","その他"]);
function parseReportMedia(value){try{const parsed=JSON.parse(value||"[]");return Array.isArray(parsed)?parsed.filter(item=>item&&typeof item==="object").slice(0,12).map(item=>({type:String(item.type||"image").slice(0,20),url:cleanPublicUrl(item.url||"")})).filter(item=>item.url):[]}catch{return[]}}
async function getReportTarget(env,user,type,targetId,enforceMembership=true){
 const actorId=String(user?.id||"");let row=null,authorId="",textValue="",mediaValue="[]",createdAt=0,extra={};
 if(type==="post"){row=await first(stmt(env.DB_POSTS,"SELECT id,author_id,body,media_json,created_at,parent_id FROM posts WHERE id=?",targetId));if(row){authorId=String(row.author_id||"");textValue=String(row.body||"");mediaValue=row.media_json;createdAt=row.created_at;extra.parentId=row.parent_id||null}}
 else if(type==="comment"){row=await first(stmt(env.DB_COMMENTS,"SELECT id,author_id,body,created_at,post_id FROM comments WHERE id=?",targetId));if(row){authorId=String(row.author_id||"");textValue=String(row.body||"");createdAt=row.created_at;extra.postId=row.post_id}}
 else if(type==="story"){row=await first(stmt(env.DB_SOCIAL,"SELECT id,author_id,body,media_json,created_at,expires_at FROM stories WHERE id=? AND expires_at>?",targetId,now()));if(row){authorId=String(row.author_id||"");textValue=String(row.body||"");mediaValue=row.media_json;createdAt=row.created_at}}
 else if(type==="dm"){row=enforceMembership?await first(stmt(env.DB_DM,"SELECT m.id,m.conversation_id,m.sender_id,m.body,m.media_json,m.created_at FROM direct_messages m JOIN direct_participants p ON p.conversation_id=m.conversation_id AND p.user_id=? WHERE m.id=? AND m.deleted_at IS NULL",actorId,targetId)):await first(stmt(env.DB_DM,"SELECT id,conversation_id,sender_id,body,media_json,created_at FROM direct_messages WHERE id=? AND deleted_at IS NULL",targetId));if(row){authorId=String(row.sender_id||"");textValue=String(row.body||"");mediaValue=row.media_json;createdAt=row.created_at;extra.conversationId=row.conversation_id}}
 else if(type==="group_message"){row=enforceMembership?await first(stmt(env.DB_GROUP,"SELECT m.id,m.group_id,m.sender_id,m.body,m.media_json,m.created_at FROM group_messages m JOIN group_members gm ON gm.group_id=m.group_id AND gm.user_id=? AND gm.left_at IS NULL WHERE m.id=? AND m.deleted_at IS NULL",actorId,targetId)):await first(stmt(env.DB_GROUP,"SELECT id,group_id,sender_id,body,media_json,created_at FROM group_messages WHERE id=? AND deleted_at IS NULL",targetId));if(row){authorId=String(row.sender_id||"");textValue=String(row.body||"");mediaValue=row.media_json;createdAt=row.created_at;extra.groupId=row.group_id}}
 else if(type==="community_message"){row=enforceMembership?await first(stmt(env.DB_COMMUNITY,"SELECT m.id,m.channel_id,m.author_id,m.body,m.media_json,m.created_at,c.community_id,c.name AS channel_name FROM community_messages m JOIN community_channels c ON c.id=m.channel_id JOIN community_members cm ON cm.community_id=c.community_id AND cm.user_id=? WHERE m.id=? AND m.deleted_at IS NULL",actorId,targetId)):await first(stmt(env.DB_COMMUNITY,"SELECT m.id,m.channel_id,m.author_id,m.body,m.media_json,m.created_at,c.community_id,c.name AS channel_name FROM community_messages m JOIN community_channels c ON c.id=m.channel_id WHERE m.id=? AND m.deleted_at IS NULL",targetId));if(row){authorId=String(row.author_id||"");textValue=String(row.body||"");mediaValue=row.media_json;createdAt=row.created_at;extra.channelId=row.channel_id;extra.communityId=row.community_id;extra.channelName=row.channel_name}}
 else if(type==="user"){const profileRow=await getSupabaseProfile(env,user._accessToken,targetId);if(!profileRow)return null;const person=profileFromRow(profileRow);return{id:targetId,type,authorId:targetId,author:{id:targetId,name:person.name||"ユーザー",handle:person.handle||"",avatar:person.avatar||""},text:"アカウント: @"+String(person.handle||""),media:[],createdAt:null}}
 if(!row)return null;const profileRow=authorId?await getSupabaseProfile(env,user._accessToken,authorId):null;const person=profileRow?profileFromRow(profileRow):null;
 return{id:targetId,type,authorId,author:person?{id:authorId,name:person.name||"ユーザー",handle:person.handle||"",avatar:person.avatar||""}:{id:authorId,name:"ユーザー",handle:"",avatar:""},text:textValue,media:parseReportMedia(mediaValue),createdAt:createdAt||null,...extra};
}
async function removeReportedContent(env,user,report){
 const targetId=String(report.target_id||""),type=String(report.target_type||""),at=now();
 if(type==="post")return await deleteReportedPostThread(env,targetId);
 if(type==="comment")return await deleteReportedCommentThread(env,targetId);
 if(type==="story"){const row=await first(stmt(env.DB_SOCIAL,"SELECT id,media_json FROM stories WHERE id=?",targetId));if(!row)return false;if(env.DB_LIKES)await run(stmt(env.DB_LIKES,"DELETE FROM story_reactions WHERE story_id=?",targetId));await run(stmt(env.DB_SOCIAL,"DELETE FROM stories WHERE id=?",targetId));await deleteCloudinaryMediaAfterContentRemoval(env,row.media_json,"moderation-story-delete")}
 else if(type==="dm"){const row=await first(stmt(env.DB_DM,"SELECT conversation_id,media_json FROM direct_messages WHERE id=? AND deleted_at IS NULL",targetId));if(!row)return false;await run(stmt(env.DB_DM,"UPDATE direct_messages SET deleted_at=?,media_json='[]' WHERE id=?",at,targetId));await deleteCloudinaryMediaAfterContentRemoval(env,row.media_json,"moderation-dm-delete");await broadcastChatMutation(env,row.conversation_id,false,user.id,{action:"delete",eventId:"chat-report-delete:"+row.conversation_id+":"+targetId+":"+at,messageId:targetId,deletedAt:at})}
 else if(type==="group_message"){const row=await first(stmt(env.DB_GROUP,"SELECT group_id,media_json FROM group_messages WHERE id=? AND deleted_at IS NULL",targetId));if(!row)return false;await run(stmt(env.DB_GROUP,"UPDATE group_messages SET deleted_at=?,media_json='[]' WHERE id=?",at,targetId));await deleteCloudinaryMediaAfterContentRemoval(env,row.media_json,"moderation-group-delete");await broadcastChatMutation(env,row.group_id,true,user.id,{action:"delete",eventId:"chat-report-delete:"+row.group_id+":"+targetId+":"+at,messageId:targetId,deletedAt:at})}
 else if(type==="community_message"){
  const row=await first(stmt(env.DB_COMMUNITY,"SELECT m.id,m.channel_id,c.community_id,m.media_json FROM community_messages m JOIN community_channels c ON c.id=m.channel_id WHERE m.id=? AND m.deleted_at IS NULL",targetId));
  if(!row)return false;
  await run(stmt(env.DB_COMMUNITY,"UPDATE community_messages SET deleted_at=?,media_json='[]' WHERE id=?",at,targetId));
  await deleteCloudinaryMediaAfterContentRemoval(env,row.media_json,"moderation-community-delete");
  const recipients=await all(stmt(env.DB_COMMUNITY,"SELECT user_id FROM community_members WHERE community_id=?",row.community_id));
  await broadcastToRecipients(env,recipients.map(item=>String(item.user_id||"")).filter(Boolean),{
   type:"community_message",eventId:"community-report-delete:"+row.channel_id+":"+targetId+":"+at,
   communityId:row.community_id,channelId:row.channel_id,
   message:{id:targetId,deleted:true,deletedAt:at}
  });
 }
 else return false;
 return true;
}

const MODERATION_DELETE_REASON_LABELS=Object.freeze({
 "spam":"スパム",
 "harassment":"誹謗中傷・嫌がらせ",
 "inappropriate":"不適切な内容",
 "rights":"権利侵害",
 "personal_information":"個人情報",
 "other":"その他"
});
const MODERATION_TARGET_LABELS=Object.freeze({
 post:"投稿",comment:"コメント",story:"ストーリー",dm:"個人チャット",
 group_message:"グループチャット",community_message:"コミュニティのメッセージ"
});
const moderationNotificationOutboxReadyDbs=new WeakSet();
async function ensureModerationNotificationOutboxSchema(db){
 if(!db||moderationNotificationOutboxReadyDbs.has(db))return;
 await run(stmt(db,"CREATE TABLE IF NOT EXISTS moderation_notification_outbox (id TEXT PRIMARY KEY,report_id TEXT NOT NULL UNIQUE,recipient_id TEXT NOT NULL,actor_id TEXT,target_type TEXT NOT NULL,target_id TEXT NOT NULL,reason_code TEXT NOT NULL,reason_text TEXT NOT NULL,reason_detail TEXT NOT NULL DEFAULT '',moderator_id TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'prepared',attempts INTEGER NOT NULL DEFAULT 0,last_error TEXT NOT NULL DEFAULT '',delivery_state TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,sent_at INTEGER)"));
 await run(stmt(db,"CREATE INDEX IF NOT EXISTS idx_moderation_notification_outbox_state ON moderation_notification_outbox(state,created_at)"));
 moderationNotificationOutboxReadyDbs.add(db);
}
async function moderationTargetStillExists(env,type,targetId){
 let row=null;
 if(type==="post")row=await first(stmt(env.DB_POSTS,"SELECT id FROM posts WHERE id=? LIMIT 1",targetId));
 else if(type==="comment")row=await first(stmt(env.DB_COMMENTS,"SELECT id FROM comments WHERE id=? LIMIT 1",targetId));
 else if(type==="story")row=await first(stmt(env.DB_SOCIAL,"SELECT id FROM stories WHERE id=? LIMIT 1",targetId));
 else if(type==="dm")row=await first(stmt(env.DB_DM,"SELECT id FROM direct_messages WHERE id=? AND deleted_at IS NULL LIMIT 1",targetId));
 else if(type==="group_message")row=await first(stmt(env.DB_GROUP,"SELECT id FROM group_messages WHERE id=? AND deleted_at IS NULL LIMIT 1",targetId));
 else if(type==="community_message")row=await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_messages WHERE id=? AND deleted_at IS NULL LIMIT 1",targetId));
 return !!row;
}
async function deliverModerationNotification(env,outbox){
 const recipientId=String(outbox.recipient_id||"");
 if(!recipientId)throw new Error("削除通知の宛先がありません");
 const targetLabel=MODERATION_TARGET_LABELS[String(outbox.target_type||"")]||"コンテンツ";
 const reasonText=String(outbox.reason_text||"その他");
 const detail=String(outbox.reason_detail||"").trim();
 const textValue="KURO SNS運営によりあなたの"+targetLabel+"が削除されました。\n削除理由："+reasonText+(detail?"\n詳細："+detail:"");
 const extra={
  moderation:true,systemActorName:"KURO SNS運営",title:targetLabel+"が削除されました",
  targetType:String(outbox.target_type||""),targetId:String(outbox.target_id||""),
  reasonCode:String(outbox.reason_code||"other"),reasonText,reasonDetail:detail,
  reportId:String(outbox.report_id||""),deletedAt:Number(outbox.created_at||now())
 };
 const payload=JSON.stringify(extra);
 // Reusing the outbox ID as the notification ID makes retries idempotent.
 await run(stmt(env.DB_SOCIAL,
  "INSERT OR IGNORE INTO notifications(id,user_id,actor_id,kind,body,payload,created_at) VALUES(?,?,?,?,?,?,?)",
  String(outbox.id),recipientId,null,"moderation",textValue,payload,Number(outbox.created_at||now())
 ));
 let deliveryState="failed",lastError="";
 try{
  deliveryState=await broadcast(env,recipientId,{
   type:"notification",eventId:"moderation-delete:"+String(outbox.id),
   notification:{id:String(outbox.id),kind:"moderation",text:textValue,ts:Number(outbox.created_at||now()),read:false,...extra}
  });
 }catch(error){lastError=String(error?.message||error).slice(0,300);}
 const sent=deliveryState==="delivered"||deliveryState==="queued";
 await run(stmt(env.DB_SOCIAL,
  "UPDATE moderation_notification_outbox SET state=?,attempts=attempts+1,last_error=?,delivery_state=?,sent_at=? WHERE id=?",
  sent?"sent":"ready",lastError||(sent?"":"リアルタイム通知の配信に失敗しました"),deliveryState,sent?now():null,String(outbox.id)
 ));
 return{sent,deliveryState};
}
async function flushModerationNotificationOutbox(env){
 if(!env?.DB_SOCIAL)return{checked:0,sent:0};
 await ensureModerationNotificationOutboxSchema(env.DB_SOCIAL);
 const pending=await all(stmt(env.DB_SOCIAL,"SELECT * FROM moderation_notification_outbox WHERE state='prepared' ORDER BY created_at ASC LIMIT 50"));
 const promoted=[];
 for(const row of pending){
  try{
   const exists=await moderationTargetStillExists(env,String(row.target_type||""),String(row.target_id||""));
   // Recover a deletion that completed just before a Worker interruption.
   if(!exists){
    await run(stmt(env.DB_SOCIAL,"UPDATE moderation_notification_outbox SET state='ready',last_error='' WHERE id=? AND state='prepared'",row.id));
    promoted.push({...row,state:"ready"});
   }
  }catch(error){console.warn("[kuro-sns-moderation] outbox reconcile failed",String(error?.message||error).slice(0,160));}
 }
 const ready=await all(stmt(env.DB_SOCIAL,"SELECT * FROM moderation_notification_outbox WHERE state='ready' ORDER BY created_at ASC LIMIT 50"));
 const rows=[...promoted,...ready.filter(row=>!promoted.some(item=>String(item.id)===String(row.id)))];
 let sent=0;
 for(const row of rows){
  try{const result=await deliverModerationNotification(env,row);if(result.sent)sent++;}
  catch(error){console.error("[kuro-sns-moderation] notification retry failed",{id:row.id,error:String(error?.message||error).slice(0,200)});}
 }
 return{checked:pending.length+ready.length,sent};
}


function cleanBotProfileUrl(value){
 const cleaned=cleanPublicUrl(value);if(!cleaned)return "";
 try{return new URL(cleaned).protocol==="https:"?cleaned.slice(0,2048):""}catch{return ""}
}
function cleanBotSocialLinks(value){
 const source=value&&typeof value==="object"&&!Array.isArray(value)?value:{},result={};
 for(const key of ["x","instagram","github","youtube","discord","tiktok"]){const raw=String(source[key]||"").trim();if(!raw)continue;const cleaned=cleanBotProfileUrl(raw);if(cleaned)result[key]=cleaned.slice(0,500)}
 return result;
}
function botSocialLinksFromRow(row){try{return cleanBotSocialLinks(JSON.parse(row?.social_links_json||"{}"))}catch{return{}}}
function botProfileFromRow(row){
 return{id:String(row.bot_user_id||""),botId:String(row.id||""),name:String(row.name||"Bot"),handle:String(row.handle||""),avatar:String(row.icon_url||""),bio:String(row.description||""),banner:String(row.banner_url||""),link:String(row.website_url||""),socials:botSocialLinksFromRow(row),isBot:true,botStatus:String(row.status||"")};
}
async function getBotProfilesByUserIds(env,userIds){
 const ids=[...new Set((Array.isArray(userIds)?userIds:[]).map(value=>String(value||"")).filter(value=>PROFILE_UUID.test(value)))],profiles=new Map();
 if(!env.DB_SOCIAL||!ids.length)return profiles;
 for(let offset=0;offset<ids.length;offset+=80){const chunk=ids.slice(offset,offset+80),marks=chunk.map(()=>"?").join(","),rows=await all(stmt(env.DB_SOCIAL,"SELECT id,bot_user_id,owner_user_id,handle,name,description,icon_url,banner_url,website_url,social_links_json,status,visibility FROM bots WHERE bot_user_id IN ("+marks+") AND status<>'deleted'",...chunk));for(const row of rows)profiles.set(String(row.bot_user_id),botProfileFromRow(row))}
 return profiles;
}
const BOT_PERMISSION_KEYS=["readMessages","sendMessages","useCommands"];
function botPermissionSet(value){
 const input=value&&typeof value==="object"&&!Array.isArray(value)?value:{};
 return Object.fromEntries(BOT_PERMISSION_KEYS.map(key=>[key,input[key]===true]));
}
function botBase64Url(bytes){
 return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
}
function botBase64UrlDecode(value){
 const normalized=String(value||"").replace(/-/g,"+").replace(/_/g,"/");
 const padded=normalized+"=".repeat((4-normalized.length%4)%4);
 const raw=atob(padded);
 return Uint8Array.from(raw,char=>char.charCodeAt(0));
}
async function botSha256Hex(value){
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(String(value)));
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}
async function botHmacHex(secret,value){
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(String(secret)),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const signature=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(String(value)));
 return Array.from(new Uint8Array(signature),byte=>byte.toString(16).padStart(2,"0")).join("");
}
async function botEncryptionKey(env){
 // Prefer a dedicated Bot key. The existing, already-provisioned notification secret
 // is a secure fallback so first production rollout does not require exposing or
 // replacing any existing Worker secret. Domain separation prevents key reuse.
 const secret=String(env.BOT_WEBHOOK_ENCRYPTION_KEY||env.KURO_SNS_NOTIFICATION_SECRET||"");
 if(secret.length<32)throw Object.assign(new Error("Bot Webhook暗号化用の32文字以上のWorker Secretが必要です"),{status:503});
 const raw=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("kuro-sns-bot-webhook:v1:"+secret));
 return crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt","decrypt"]);
}
async function botEncryptSecret(env,secret){
 const key=await botEncryptionKey(env),iv=crypto.getRandomValues(new Uint8Array(12));
 const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(String(secret)));
 return{ciphertext:botBase64Url(encrypted),iv:botBase64Url(iv)};
}
async function botDecryptSecret(env,ciphertext,iv){
 const key=await botEncryptionKey(env);
 const decrypted=await crypto.subtle.decrypt({name:"AES-GCM",iv:botBase64UrlDecode(iv)},key,botBase64UrlDecode(ciphertext));
 return new TextDecoder().decode(decrypted);
}
function botRandomSecret(prefix){
 const bytes=crypto.getRandomValues(new Uint8Array(32));
 return String(prefix||"")+botBase64Url(bytes);
}
function botCleanWebhookUrl(value){
 const raw=String(value||"").trim().slice(0,2048);
 let parsed;
 try{parsed=new URL(raw)}catch{return ""}
 if(parsed.protocol!=="https:"||parsed.username||parsed.password||parsed.hash)return "";
 const host=String(parsed.hostname||"").toLowerCase();
 if(parsed.port&&parsed.port!=="443")return "";
 if(host.includes(":"))return ""; // IPv6 literal targets are not accepted for user-configured callbacks.
 if(!host||host==="localhost"||host.endsWith(".localhost")||host.endsWith(".local")||host.endsWith(".internal")||host==="metadata.google.internal")return "";
 if(host==="169.254.169.254"||host==="metadata.google.internal"||host==="127.0.0.1"||host==="::1")return "";
 const ipv4=host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
 if(ipv4){
  const octets=ipv4.slice(1).map(Number);
  if(octets.some(value=>value>255))return "";
  const [a,b]=octets;
  if(a===0||a===10||a===127||a>=224||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===100&&b>=64&&b<=127))return "";
 }
 return parsed.href;
}

const BOT_GITHUB_EVENTS=new Set(["issues","pull_request","pull_request_review","issue_comment"]);
const BOT_GITHUB_ACTIONS={
 issues:new Set(["opened","edited","assigned","unassigned","closed","reopened","labeled","unlabeled","milestoned","demilestoned"]),
 pull_request:new Set(["opened","edited","assigned","unassigned","review_requested","review_request_removed","ready_for_review","converted_to_draft","closed","reopened","synchronize"]),
 pull_request_review:new Set(["submitted","edited","dismissed"]),
 issue_comment:new Set(["created"])
};
function botGithubRepository(value){
 const repository=String(value||"").trim();
 return /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository)?repository:"";
}
function botGithubEventText(eventName,payload,repository){
 const item=payload.issue||payload.pull_request||{};
 const number=Number(item.number||0);
 const title=String(item.title||"（タイトルなし）").replace(/[\u0000-\u001f]/g," ").slice(0,180);
 const action=String(payload.action||"");
 const sender=String(payload.sender?.login||"GitHub").replace(/[^A-Za-z0-9_.-]/g,"").slice(0,39)||"GitHub";
 const assignees=Array.isArray(item.assignees)?item.assignees.map(user=>String(user?.login||"").trim()).filter(Boolean):[];
 if(payload.assignee?.login&&!assignees.includes(String(payload.assignee.login)))assignees.push(String(payload.assignee.login));
 const link=String(item.html_url||payload.comment?.html_url||"");
 let safeLink="";
 try{const parsed=new URL(link);if(parsed.protocol==="https:"&&parsed.hostname==="github.com"&&parsed.pathname.toLowerCase().startsWith("/"+repository.toLowerCase()+"/"))safeLink=parsed.href}catch{}
 const actionNames={opened:"作成",edited:"更新",assigned:"担当者を追加",unassigned:"担当者を解除",closed:"クローズ",reopened:"再オープン",labeled:"ラベル追加",unlabeled:"ラベル解除",milestoned:"マイルストーン設定",demilestoned:"マイルストーン解除",review_requested:"レビュー依頼",review_request_removed:"レビュー依頼解除",ready_for_review:"レビュー可能",converted_to_draft:"下書きへ変更",synchronize:"ブランチ更新",submitted:"レビュー投稿",dismissed:"レビュー却下",created:"コメント投稿"};
 let kind=eventName==="issues"?"Issue":eventName==="pull_request"?"Pull Request":eventName==="pull_request_review"?"レビュー":"コメント";
 let actionLabel=actionNames[action]||"更新";
 if(eventName==="pull_request_review"){
  const state=String(payload.review?.state||"").toLowerCase();
  actionLabel="レビュー"+({approved:"承認",changes_requested:"変更要求",commented:"コメント",dismissed:"却下"}[state]||"投稿");
 }
 if(eventName==="issue_comment")actionLabel="コメント投稿";
 const lines=["【GitHub】"+repository,kind+" #"+(number||"—")+" "+actionLabel,title];
 if(assignees.length)lines.push("担当者: "+assignees.map(name=>"@"+name).join(", "));
 if(eventName==="pull_request"&&action==="review_requested"){
  const reviewer=payload.requested_reviewer?.login||payload.requested_team?.name||payload.requested_team?.slug;
  if(reviewer)lines.push("レビュー担当: "+String(reviewer).slice(0,100));
 }
 if(eventName==="pull_request_review"){
  const state=String(payload.review?.state||"").toLowerCase();
  if(state)lines.push("レビュー結果: "+state);
 }
 if(eventName==="issue_comment"){
  const comment=String(payload.comment?.body||"").replace(/[\u0000-\u001f]/g," ").trim().slice(0,180);
  if(comment)lines.push("コメント: "+comment);
 }
 lines.push("実行者: @"+sender);
 if(safeLink)lines.push(safeLink);
 return lines.join("\n").slice(0,4000);
}
async function sendGithubBotCommunityMessage(env,integration,bot,text){
 if(!env.DB_COMMUNITY)throw Object.assign(new Error("コミュニティデータベースに接続できません"),{status:503});
 const installation=await first(stmt(env.DB_SOCIAL,"SELECT permissions_json FROM bot_installations WHERE bot_id=? AND community_id=? AND status='active'",bot.id,integration.community_id));
 if(!installation||!botPermissionSet(JSON.parse(installation.permissions_json||"{}")).sendMessages)throw Object.assign(new Error("Botの送信権限またはコミュニティ追加が無効です"),{status:409});
 const channel=await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_channels WHERE id=? AND community_id=?",integration.channel_id,integration.community_id));
 if(!channel)throw Object.assign(new Error("通知先チャンネルが存在しません"),{status:404});
 const messageId=id(),ts=now(),botMeta={id:bot.id,name:bot.name,handle:bot.handle||"",description:bot.description||"",icon:bot.icon_url||""};
 const payload={bot:botMeta,source:{provider:"github",repository:integration.repository_full_name}};
 await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_messages(id,channel_id,author_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",messageId,integration.channel_id,bot.bot_user_id,text,"[]",null,JSON.stringify(payload),ts));
 const recipients=await all(stmt(env.DB_COMMUNITY,"SELECT user_id FROM community_members WHERE community_id=? AND user_id<>?",integration.community_id,bot.bot_user_id));
 const message={id:messageId,uid:bot.bot_user_id,name:bot.name,handle:bot.handle||"",avatar:bot.icon_url||"",bio:bot.description||"",text,ts,mine:false,isBot:true,botId:bot.id};
 await broadcastToRecipients(env,recipients.map(row=>row.user_id),{type:"community_message",eventId:"bot:github:"+messageId,communityId:integration.community_id,channelId:integration.channel_id,message});
 return messageId;
}
async function handleGithubBotIntegrationWebhook(request,env,integrationId){
 if(request.method!=="POST")return bad("POST required",405);
 if(!env.DB_SOCIAL||!env.DB_COMMUNITY)return bad("Bot database is unavailable",503);
 const integration=await first(stmt(env.DB_SOCIAL,"SELECT * FROM bot_integrations WHERE id=? AND provider='github' AND active=1",integrationId));
 if(!integration)return bad("GitHub integration not found or disabled",404);
 const raw=await request.text();
 if(new TextEncoder().encode(raw).byteLength>1024*1024)return bad("Payload too large",413);
 const signature=String(request.headers.get("x-hub-signature-256")||"").toLowerCase();
 if(!/^sha256=[a-f0-9]{64}$/.test(signature))return bad("Invalid GitHub webhook signature",401);
 let secret;
 try{secret=await botDecryptSecret(env,integration.secret_ciphertext,integration.secret_iv)}catch(error){console.error("[kuro-bot-github] secret decrypt failed",String(error?.message||error));return bad("Webhook secret unavailable",503)}
 const expected=await botHmacHex(secret,raw),actual=signature.slice(7);
 let diff=0;for(let index=0;index<64;index++)diff|=expected.charCodeAt(index)^actual.charCodeAt(index);
 if(diff!==0)return bad("Invalid GitHub webhook signature",401);
 const eventName=String(request.headers.get("x-github-event")||"").toLowerCase();
 if(eventName==="ping")return json({ok:true,pong:true});
 const deliveryId=String(request.headers.get("x-github-delivery")||"").slice(0,200);
 if(!/^[A-Za-z0-9-]{8,200}$/.test(deliveryId))return bad("Invalid GitHub delivery ID",400);
 let payload;try{payload=raw?JSON.parse(raw):{}}catch{return bad("Invalid JSON payload",400)}
 const repository=botGithubRepository(payload.repository?.full_name);
 if(!repository||repository.toLowerCase()!==String(integration.repository_full_name||"").toLowerCase())return bad("Repository does not match this integration",403);
 const receivedAt=now();
 // Atomically claim each GitHub delivery so concurrent retries cannot post duplicates.
 const inserted=await first(stmt(env.DB_SOCIAL,"INSERT INTO bot_integration_deliveries(id,integration_id,delivery_id,event_type,status,received_at) VALUES(?,?,?,?,?,?) ON CONFLICT(integration_id,delivery_id) DO NOTHING RETURNING id",id(),integrationId,deliveryId,eventName,"processing",receivedAt));
 let claimed=!!inserted;
 if(!claimed){
  const retry=await first(stmt(env.DB_SOCIAL,"UPDATE bot_integration_deliveries SET status='processing',event_type=?,received_at=?,error='' WHERE integration_id=? AND delivery_id=? AND status='failed' RETURNING id",eventName,receivedAt,integrationId,deliveryId));
  claimed=!!retry;
 }
 if(!claimed){
  const existing=await first(stmt(env.DB_SOCIAL,"SELECT status FROM bot_integration_deliveries WHERE integration_id=? AND delivery_id=?",integrationId,deliveryId));
  return json({ok:true,duplicate:true,status:String(existing?.status||"processing")});
 }
 let events=[];try{events=JSON.parse(integration.events_json||"[]")}catch{}
 const action=String(payload.action||"");
 if(!BOT_GITHUB_EVENTS.has(eventName)||!events.includes(eventName)||!BOT_GITHUB_ACTIONS[eventName]?.has(action)){
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_integration_deliveries SET status='ignored',delivered_at=?,error='' WHERE integration_id=? AND delivery_id=?",now(),integrationId,deliveryId));
  return json({ok:true,ignored:true});
 }
 const bot=await first(stmt(env.DB_SOCIAL,"SELECT id,bot_user_id,handle,name,description,icon_url,status FROM bots WHERE id=? AND status IN ('draft','approved')",integration.bot_id));
 if(!bot){
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_integration_deliveries SET status='failed',delivered_at=?,error=? WHERE integration_id=? AND delivery_id=?",now(),"Bot is unavailable",integrationId,deliveryId));
  return bad("Bot is unavailable",503);
 }
 try{
  const text=botGithubEventText(eventName,payload,repository);
  await sendGithubBotCommunityMessage(env,integration,bot,text);
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_integration_deliveries SET status='delivered',delivered_at=?,error='' WHERE integration_id=? AND delivery_id=?",now(),integrationId,deliveryId));
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_integrations SET last_event_at=?,last_error='' WHERE id=?",now(),integrationId));
  return json({ok:true,delivered:true});
 }catch(error){
  const message=String(error?.message||error).slice(0,200);
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_integration_deliveries SET status='failed',delivered_at=?,error=? WHERE integration_id=? AND delivery_id=?",now(),message,integrationId,deliveryId)).catch(()=>{});
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_integrations SET last_error=? WHERE id=?",message,integrationId)).catch(()=>{});
  console.warn("[kuro-bot-github] notification delivery failed",{integrationId,error:message});
  return bad("GitHub notification delivery failed",503);
 }
}

async function isBotReviewer(user,env){
 if(isSuperAdmin(user))return true;
 const ids=new Set(String(env?.BOT_REVIEWER_USER_IDS||"").split(/[;,\r\n]+/).map(value=>value.trim().toLowerCase()).filter(Boolean));
 const handles=new Set(String(env?.BOT_REVIEWER_HANDLES||"").split(/[;,\r\n]+/).map(value=>value.trim().replace(/^@/,"").toLowerCase()).filter(Boolean));
 if(ids.has(String(user?.id||"").toLowerCase())||handles.has(String(user?.handle||"").replace(/^@/,"").toLowerCase()))return true;
 try{return await hasReportModerationAccess(user,env)}catch(error){console.warn("[kuro-bot] reviewer permission lookup failed",String(error?.message||error));return false}
}
async function enforceBotRateLimit(env,botId,limit=120,bucket="default"){
 if(!env.DB_SOCIAL)throw Object.assign(new Error("Bot database is unavailable"),{status:503});
 const windowStart=Math.floor(now()/60000)*60000;
 const row=await first(stmt(env.DB_SOCIAL,
  "INSERT INTO bot_api_rate_limits(bot_id,bucket,window_start,request_count) VALUES(?,?,?,1) ON CONFLICT(bot_id,bucket) DO UPDATE SET request_count=CASE WHEN bot_api_rate_limits.window_start=excluded.window_start THEN bot_api_rate_limits.request_count+1 ELSE 1 END,window_start=excluded.window_start RETURNING request_count",
  String(botId),String(bucket),windowStart
 ));
 if(Number(row?.request_count||0)>limit)throw Object.assign(new Error("Bot API rate limit exceeded"),{status:429});
}
async function authenticateBotRequest(request,env){
 const authorization=String(request.headers.get("authorization")||"");
 const match=authorization.match(/^Bot\s+(kurobot_[A-Za-z0-9_-]{32,})$/i);
 if(!match)throw Object.assign(new Error("有効なBotトークンが必要です"),{status:401});
 const token=match[1],hash=await botSha256Hex(token);
 const row=await first(stmt(env.DB_SOCIAL,
  "SELECT b.id,b.bot_user_id,b.owner_user_id,b.handle,b.name,b.description,b.icon_url,b.banner_url,b.website_url,b.social_links_json,b.visibility,b.status,t.id AS token_id FROM bot_tokens t JOIN bots b ON b.id=t.bot_id WHERE t.token_hash=? AND t.revoked_at IS NULL LIMIT 1",
  hash
 ));
 if(!row||row.status==="suspended"||row.status==="deleted")throw Object.assign(new Error("Botトークンが無効か、Botが停止されています"),{status:401});
 await run(stmt(env.DB_SOCIAL,"UPDATE bot_tokens SET last_used_at=? WHERE id=?",now(),row.token_id));
 await enforceBotRateLimit(env,row.id,120);
 return row;
}
async function botWebhookDeliver(env,botId,event){
 const hook=await first(stmt(env.DB_SOCIAL,"SELECT url,events_json,secret_ciphertext,secret_iv FROM bot_webhooks WHERE bot_id=? AND active=1",botId));
 if(!hook)return false;
 let events=[];try{events=JSON.parse(hook.events_json||"[]")}catch{}
 if(event.type!=="bot.test"&&!events.includes(event.type))return false;
 try{
  const secret=await botDecryptSecret(env,hook.secret_ciphertext,hook.secret_iv);
  const bodyText=JSON.stringify(event),signature=await botHmacHex(secret,bodyText);
  const response=await fetch(hook.url,{
   method:"POST",
   headers:{"content-type":"application/json","user-agent":"KURO-SNS-Bot-Webhook/1.0","x-kuro-bot-event":event.type,"x-kuro-bot-delivery":event.id,"x-kuro-bot-signature":"sha256="+signature},
   body:bodyText,
   signal:AbortSignal.timeout(5000),
   redirect:"error"
  });
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_webhooks SET last_delivery_at=?,last_status_code=?,last_error=? WHERE bot_id=?",now(),response.status,response.ok?"":("HTTP "+response.status),botId));
  if(!response.ok)console.warn("[kuro-bot] webhook delivery failed",{botId,status:response.status});
  return response.ok;
 }catch(error){
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_webhooks SET last_delivery_at=?,last_status_code=NULL,last_error=? WHERE bot_id=?",now(),String(error?.message||error).slice(0,200),botId)).catch(()=>{});
  console.warn("[kuro-bot] webhook delivery error",{botId,error:String(error?.message||error).slice(0,160)});
  return false;
 }
}
async function dispatchCommunityBotEvent(env,communityId,event){
 if(!env.DB_SOCIAL)return;
 const rows=await all(stmt(env.DB_SOCIAL,
  "SELECT b.id AS bot_id,bi.permissions_json FROM bot_installations bi JOIN bots b ON b.id=bi.bot_id WHERE bi.community_id=? AND bi.status='active' AND b.status IN ('approved','draft') AND b.visibility IN ('public','private') LIMIT 100",
  communityId
 ));
 await Promise.allSettled(rows.map(async row=>{
  const permissions=botPermissionSet(JSON.parse(row.permissions_json||"{}"));
  if(!permissions.readMessages)return;
  await botWebhookDeliver(env,row.bot_id,event);
 }));
}
async function handleExternalBotApi(request,env,bot,ctx){
 const url=new URL(request.url),path=url.pathname.replace(/^\/api\/bot\/v1/,"").replace(/\/$/,"")||"/",method=request.method;
 if(path==="/me"&&method==="GET")return json({id:bot.id,botUserId:bot.bot_user_id,handle:bot.handle||"",name:bot.name,description:bot.description,iconUrl:bot.icon_url||"",bannerUrl:bot.banner_url||"",websiteUrl:bot.website_url||"",socialLinks:botSocialLinksFromRow(bot),status:bot.status,visibility:bot.visibility});
 if(path==="/commands"&&method==="GET"){
  const communityId=String(url.searchParams.get("communityId")||"");
  if(!PROFILE_UUID.test(communityId))return bad("communityIdが正しくありません",400);
  const installation=await first(stmt(env.DB_SOCIAL,"SELECT permissions_json FROM bot_installations WHERE bot_id=? AND community_id=? AND status='active'",bot.id,communityId));
  if(!installation)return bad("Botがこのコミュニティに追加されていません",403);
  if(!botPermissionSet(JSON.parse(installation.permissions_json||"{}")).useCommands)return bad("このBotにはコマンド実行権限がありません",403);
  const rows=await all(stmt(env.DB_SOCIAL,"SELECT name,description,options_json FROM bot_commands WHERE bot_id=? AND enabled=1 ORDER BY name ASC",bot.id));
  return json(rows.map(row=>{let options=[];try{options=JSON.parse(row.options_json||"[]")}catch{}return{name:row.name,description:row.description,options}}));
 }
 const messageMatch=path.match(/^\/communities\/([^/]+)\/channels\/([^/]+)\/messages$/);
 if(messageMatch&&method==="POST"){
  if(!env.DB_COMMUNITY)return bad("コミュニティデータベースに接続できません",503);
  await enforceBotRateLimit(env,bot.id,20,"messages");
  const communityId=messageMatch[1],channelId=messageMatch[2];
  const installation=await first(stmt(env.DB_SOCIAL,"SELECT permissions_json FROM bot_installations WHERE bot_id=? AND community_id=? AND status='active'",bot.id,communityId));
  if(!installation)return bad("Botがこのコミュニティに追加されていません",403);
  const permissions=botPermissionSet(JSON.parse(installation.permissions_json||"{}"));
  if(!permissions.sendMessages)return bad("このBotにはメッセージ送信権限がありません",403);
  const channel=await first(stmt(env.DB_COMMUNITY,"SELECT id,community_id,name FROM community_channels WHERE id=? AND community_id=?",channelId,communityId));
  if(!channel)return bad("チャンネルが見つかりません",404);
  const b=await body(request),messageText=String(b.text||"").trim().slice(0,5000);
  if(!messageText)return bad("メッセージを入力してください",400);
  const moderationFailure=await checkCommunityPostModeration(env,communityId,channelId,bot.bot_user_id,messageText,now());
  if(moderationFailure)return bad(moderationFailure.message,moderationFailure.status);
  const messageId=id(),ts=now(),botMeta={id:bot.id,name:bot.name,icon:bot.icon_url||""};
  const payload={bot:botMeta};
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_messages(id,channel_id,author_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",messageId,channelId,bot.bot_user_id,messageText,"[]",null,JSON.stringify(payload),ts));
  const recipients=await all(stmt(env.DB_COMMUNITY,"SELECT user_id FROM community_members WHERE community_id=? AND user_id<>?",communityId,bot.bot_user_id));
  const message={id:messageId,uid:bot.bot_user_id,name:bot.name,handle:bot.handle||"",avatar:bot.icon_url||"",bio:bot.description||"",text:messageText,ts,mine:false,isBot:true,botId:bot.id};
  const event={type:"community_message",eventId:"bot:"+messageId,communityId,channelId,message};
  await broadcastToRecipients(env,recipients.map(row=>row.user_id),event);
  return json(message,201);
 }
 if(path==="/webhook/test"&&method==="POST"){
  const hook=await first(stmt(env.DB_SOCIAL,"SELECT url FROM bot_webhooks WHERE bot_id=? AND active=1",bot.id));
  if(!hook)return bad("Webhookが設定されていません",404);
  const ok=await botWebhookDeliver(env,bot.id,{id:id(),type:"bot.test",createdAt:now(),data:{botId:bot.id}});
  return ok?json({ok:true}):bad("Webhookへ送信できませんでした",502);
 }
 return bad("Bot API endpoint not found",404);
}
async function handleUserBotRoute(request,env,user,ctx,path,method,url){
 if(!env.DB_SOCIAL)return bad("Bot database is unavailable",503);
 if(path==="/bots"&&method==="GET"){
  const rows=await all(stmt(env.DB_SOCIAL,"SELECT id,bot_user_id,handle,name,description,icon_url,banner_url,website_url,social_links_json,category,visibility,status,created_at,updated_at,submitted_at,review_note FROM bots WHERE owner_user_id=? AND status<>'deleted' ORDER BY updated_at DESC LIMIT 100",user.id));
  return json({items:rows.map(row=>({...row,iconUrl:row.icon_url||"",bannerUrl:row.banner_url||"",websiteUrl:row.website_url||"",socialLinks:botSocialLinksFromRow(row)}))});
 }
 if(path==="/bots"&&method==="POST"){
  const b=await body(request),name=String(b.name||"").trim().slice(0,32),description=String(b.description||"").trim().slice(0,500);
  if(name.length<2)return bad("Bot名は2〜32文字で入力してください",400);
  if(!description)return bad("Botの説明を入力してください",400);
  const visibility=b.visibility==="public"?"public":"private";
  const category=String(b.category||"utility").slice(0,32);
  const iconUrl=cleanPublicUrl(b.iconUrl).slice(0,2048),bannerUrl=cleanBotProfileUrl(b.bannerUrl),websiteUrl=cleanBotProfileUrl(b.websiteUrl),socials=cleanBotSocialLinks(b.socials);
  const botId=id(),botUserId=id(),handle="bot_"+botId.replace(/-/g,"").slice(0,16).toLowerCase(),ts=now();
  await run(stmt(env.DB_SOCIAL,"INSERT INTO bots(id,bot_user_id,owner_user_id,handle,name,description,icon_url,banner_url,website_url,social_links_json,category,visibility,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",botId,botUserId,user.id,handle,name,description,iconUrl,bannerUrl,websiteUrl,JSON.stringify(socials),category,visibility,"draft",ts,ts));
  return json({id:botId,botUserId,handle,name,description,iconUrl,bannerUrl,websiteUrl,socialLinks:socials,category,visibility,status:"draft",createdAt:ts},201);
 }
 if(path==="/bots/directory"&&method==="GET"){
  const q=String(url.searchParams.get("q")||"").trim().slice(0,60);
  const rows=q
   ?await all(stmt(env.DB_SOCIAL,"SELECT id,bot_user_id,handle,name,description,icon_url,banner_url,website_url,social_links_json,category,created_at FROM bots WHERE visibility='public' AND status='approved' AND (handle LIKE ? OR name LIKE ? OR description LIKE ? OR category LIKE ?) ORDER BY created_at DESC LIMIT 60","%"+q+"%","%"+q+"%","%"+q+"%","%"+q+"%"))
   :await all(stmt(env.DB_SOCIAL,"SELECT id,bot_user_id,handle,name,description,icon_url,banner_url,website_url,social_links_json,category,created_at FROM bots WHERE visibility='public' AND status='approved' ORDER BY created_at DESC LIMIT 60"));
  return json({items:rows.map(row=>({...row,iconUrl:row.icon_url||"",bannerUrl:row.banner_url||"",websiteUrl:row.website_url||"",socialLinks:botSocialLinksFromRow(row)}))});
 }
 if(path==="/bots/review/queue"&&method==="GET"){
  if(!await isBotReviewer(user,env))return bad("Bot審査権限がありません",403);
  const rows=await all(stmt(env.DB_SOCIAL,"SELECT id,name,description,icon_url,category,owner_user_id,submitted_at FROM bots WHERE visibility='public' AND status='pending' ORDER BY submitted_at ASC LIMIT 100"));
  return json({items:rows});
 }
 const reviewMatch=path.match(/^\/bots\/([^/]+)\/review$/);
 if(reviewMatch&&method==="POST"){
  if(!await isBotReviewer(user,env))return bad("Bot審査権限がありません",403);
  const actionBody=await body(request),action=String(actionBody.action||"");
  if(!["approve","reject","suspend","restore"].includes(action))return bad("審査操作が正しくありません",400);
  const current=await first(stmt(env.DB_SOCIAL,"SELECT id,status,visibility FROM bots WHERE id=? AND status<>'deleted'",reviewMatch[1]));
  if(!current)return bad("Botが見つかりません",404);
  if(action==="restore"&&current.status!=="suspended")return bad("停止中のBotのみ再開できます",409);
  const status=action==="approve"?"approved":action==="reject"?"rejected":action==="suspend"?"suspended":"approved";
  const note=String(actionBody.note||"").trim().slice(0,500);
  const ts=now();
  await run(stmt(env.DB_SOCIAL,"UPDATE bots SET status=?,reviewed_by=?,reviewed_at=?,review_note=?,updated_at=? WHERE id=?",status,user.id,ts,note,ts,current.id));
  return json({ok:true,id:current.id,status,reviewNote:note});
 }
 const communityBotsMatch=path.match(/^\/communities\/([^/]+)\/bots$/);
 if(communityBotsMatch&&method==="GET"){
  const communityId=communityBotsMatch[1];
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_members WHERE community_id=? AND user_id=?",communityId,user.id));
  if(!member&&!isSuperAdmin(user))return bad("コミュニティに参加していません",403);
  const rows=await all(stmt(env.DB_SOCIAL,"SELECT b.id,b.bot_user_id,b.handle,b.name,b.description,b.icon_url,b.banner_url,b.website_url,b.social_links_json,b.category,b.status,bi.permissions_json,bi.installed_at FROM bot_installations bi JOIN bots b ON b.id=bi.bot_id WHERE bi.community_id=? AND bi.status='active' ORDER BY bi.installed_at DESC",communityId));
  return json({items:rows.map(row=>({...row,iconUrl:row.icon_url||"",bannerUrl:row.banner_url||"",websiteUrl:row.website_url||"",socialLinks:botSocialLinksFromRow(row),permissions:botPermissionSet(JSON.parse(row.permissions_json||"{}"))}))});
 }
 const uninstallMatch=path.match(/^\/communities\/([^/]+)\/bots\/([^/]+)$/);
 if(uninstallMatch&&method==="DELETE"){
  const [communityId,botId]=uninstallMatch.slice(1);
  const community=await first(stmt(env.DB_COMMUNITY,"SELECT owner_id FROM communities WHERE id=?",communityId));
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT cr.permissions_json FROM community_members cm LEFT JOIN community_roles cr ON cr.id=cm.role_id WHERE cm.community_id=? AND cm.user_id=?",communityId,user.id));
  if(!community||(!member&&!isSuperAdmin(user)))return bad("権限がありません",403);
  if(String(community.owner_id)!==String(user.id)&&!communityRoleAllows(member,"manageMembers"))return bad("Botの管理権限がありません",403);
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_installations SET status='removed',revoked_at=? WHERE bot_id=? AND community_id=? AND status='active'",now(),botId,communityId));
  return json({ok:true});
 }
 const botIdMatch=path.match(/^\/bots\/([^/]+)(?:\/(.*))?$/);
 if(!botIdMatch)return bad("Bot API route not found",404);
 const botId=botIdMatch[1],subpath=botIdMatch[2]||"";
 const bot=await first(stmt(env.DB_SOCIAL,"SELECT * FROM bots WHERE id=? AND status<>'deleted'",botId));
 if(!bot)return bad("Botが見つかりません",404);
 const isOwner=String(bot.owner_user_id)===String(user.id);
 const publicInstallRequest=subpath==="installations"&&method==="POST"&&bot.visibility==="public"&&bot.status==="approved";
 if(!isOwner&&!isSuperAdmin(user)&&!publicInstallRequest)return bad("このBotを管理する権限がありません",403);
 if(!subpath&&method==="GET"){
  return json({id:bot.id,botUserId:bot.bot_user_id,handle:bot.handle||"",name:bot.name,description:bot.description,iconUrl:bot.icon_url||"",bannerUrl:bot.banner_url||"",websiteUrl:bot.website_url||"",socialLinks:botSocialLinksFromRow(bot),category:bot.category,visibility:bot.visibility,status:bot.status,reviewNote:bot.review_note||"",createdAt:bot.created_at,updatedAt:bot.updated_at});
 }
 if(!subpath&&method==="PATCH"){
  if(!isOwner)return bad("Botプロフィールを編集できるのは作成者のみです",403);
  const b=await body(request),name=String(b.name===undefined?bot.name:b.name).trim().slice(0,32),description=String(b.description===undefined?bot.description:b.description).trim().slice(0,500);
  if(name.length<2||!description)return bad("Bot名と説明を確認してください",400);
  const iconUrl=b.iconUrl===undefined?bot.icon_url:cleanPublicUrl(b.iconUrl).slice(0,2048);
  const bannerUrl=b.bannerUrl===undefined?bot.banner_url:cleanBotProfileUrl(b.bannerUrl);
  const websiteUrl=b.websiteUrl===undefined?bot.website_url:cleanBotProfileUrl(b.websiteUrl);
  const existingSocials=botSocialLinksFromRow(bot),socials=b.socials===undefined?existingSocials:cleanBotSocialLinks(b.socials);
  const category=String(b.category===undefined?bot.category:b.category).slice(0,32);
  const visibility=b.visibility===undefined?bot.visibility:String(b.visibility);
  if(!["private","public"].includes(visibility))return bad("公開設定が正しくありません",400);
  const visibilityChanged=visibility!==String(bot.visibility);
  const status=visibilityChanged?"draft":String(bot.status);
  const submittedAt=visibilityChanged?null:bot.submitted_at;
  const reviewNote=visibilityChanged?"":String(bot.review_note||"");
  await run(stmt(env.DB_SOCIAL,"UPDATE bots SET name=?,description=?,icon_url=?,banner_url=?,website_url=?,social_links_json=?,category=?,visibility=?,status=?,submitted_at=?,review_note=?,updated_at=? WHERE id=?",name,description,iconUrl,bannerUrl,websiteUrl,JSON.stringify(socials),category,visibility,status,submittedAt,reviewNote,now(),botId));
  return json({ok:true,visibility,status});
 }
 if(subpath==="publish"&&method==="POST"){
  if(bot.visibility==="public"&&bot.status==="pending")return bad("すでに公開審査中です",409);
  const ts=now();
  await run(stmt(env.DB_SOCIAL,"UPDATE bots SET visibility='public',status='pending',submitted_at=?,review_note='',updated_at=? WHERE id=?",ts,ts,botId));
  return json({ok:true,status:"pending",visibility:"public"});
 }
 if(subpath==="tokens"&&method==="GET"){
  const rows=await all(stmt(env.DB_SOCIAL,"SELECT id,token_prefix,created_at,last_used_at,revoked_at FROM bot_tokens WHERE bot_id=? ORDER BY created_at DESC LIMIT 50",botId));
  return json({items:rows});
 }
 if(subpath==="tokens"&&method==="POST"){
  const token=botRandomSecret("kurobot_"),tokenId=id(),ts=now();
  await run(stmt(env.DB_SOCIAL,"INSERT INTO bot_tokens(id,bot_id,token_hash,token_prefix,created_at) VALUES(?,?,?,?,?)",tokenId,botId,await botSha256Hex(token),token.slice(0,18),ts));
  return json({id:tokenId,token,tokenPrefix:token.slice(0,18),createdAt:ts},201);
 }
 const tokenRevokeMatch=subpath.match(/^tokens\/([^/]+)$/);
 if(tokenRevokeMatch&&method==="DELETE"){
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_tokens SET revoked_at=? WHERE id=? AND bot_id=? AND revoked_at IS NULL",now(),tokenRevokeMatch[1],botId));
  return json({ok:true});
 }
 if(subpath==="commands"&&method==="GET"){
  const rows=await all(stmt(env.DB_SOCIAL,"SELECT name,description,options_json,enabled FROM bot_commands WHERE bot_id=? ORDER BY name",botId));
  return json({items:rows.map(row=>{let options=[];try{options=JSON.parse(row.options_json||"[]")}catch{}return{name:row.name,description:row.description,options,enabled:!!row.enabled}})});
 }
 if(subpath==="commands"&&method==="PUT"){
  const b=await body(request),commands=Array.isArray(b.commands)?b.commands:[];
  if(commands.length>25)return bad("コマンドは25個まで登録できます",400);
  const normalized=[],seen=new Set();
  for(const item of commands){
   const name=String(item?.name||"").trim().toLowerCase(),description=String(item?.description||"").trim().slice(0,100);
   if(!/^[a-z0-9_-]{1,32}$/.test(name)||!description||seen.has(name))return bad("コマンド名または説明が正しくありません",400);
   seen.add(name);
   const options=Array.isArray(item.options)?item.options.slice(0,10).map(option=>({name:String(option?.name||"").trim().toLowerCase().slice(0,32),description:String(option?.description||"").trim().slice(0,100),type:["string","number","boolean"].includes(option?.type)?option.type:"string",required:option?.required===true})): [];
   if(options.some(option=>!/^[a-z0-9_-]{1,32}$/.test(option.name)||!option.description))return bad("コマンド引数が正しくありません",400);
   normalized.push({name,description,options});
  }
  const statements=[stmt(env.DB_SOCIAL,"DELETE FROM bot_commands WHERE bot_id=?",botId),...normalized.map(item=>stmt(env.DB_SOCIAL,"INSERT INTO bot_commands(bot_id,name,description,options_json,enabled,updated_at) VALUES(?,?,?,?,1,?)",botId,item.name,item.description,JSON.stringify(item.options),now()))];
  await env.DB_SOCIAL.batch(statements);
  return json({ok:true,commands:normalized});
 }
 if(subpath==="webhook"&&method==="GET"){
  const hook=await first(stmt(env.DB_SOCIAL,"SELECT url,events_json,active,last_delivery_at,last_status_code,last_error FROM bot_webhooks WHERE bot_id=?",botId));
  if(!hook)return json({configured:false});
  let events=[];try{events=JSON.parse(hook.events_json||"[]")}catch{}
  return json({configured:true,url:hook.url,events,active:!!hook.active,lastDeliveryAt:hook.last_delivery_at,lastStatusCode:hook.last_status_code,lastError:hook.last_error||""});
 }
 if(subpath==="webhook"&&method==="POST"){
  const b=await body(request),target=botCleanWebhookUrl(b.url);
  if(!target)return bad("Webhook URLには安全なHTTPS公開URLを指定してください",400);
  const allowedEvents=["message.created","command.invoked"],events=[...new Set((Array.isArray(b.events)?b.events:[]).map(value=>String(value)).filter(value=>allowedEvents.includes(value)))];
  if(!events.length)return bad("少なくとも1つの対応イベントを選択してください",400);
  const secret=botRandomSecret(""),encrypted=await botEncryptSecret(env,secret),ts=now();
  await run(stmt(env.DB_SOCIAL,"INSERT INTO bot_webhooks(bot_id,url,events_json,secret_ciphertext,secret_iv,active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?) ON CONFLICT(bot_id) DO UPDATE SET url=excluded.url,events_json=excluded.events_json,secret_ciphertext=excluded.secret_ciphertext,secret_iv=excluded.secret_iv,active=1,updated_at=excluded.updated_at,last_error='',last_status_code=NULL",botId,target,JSON.stringify(events),encrypted.ciphertext,encrypted.iv,ts,ts));
  return json({ok:true,url:target,events,secret,warning:"署名シークレットは今回のみ表示されます。安全に保存してください。"},201);
 }
 if(subpath==="webhook"&&method==="DELETE"){
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_webhooks SET active=0,updated_at=? WHERE bot_id=?",now(),botId));
  return json({ok:true});
 }
 
 if(subpath==="integration-options"&&method==="GET"){
  if(!env.DB_COMMUNITY)return bad("コミュニティデータベースに接続できません",503);
  const installations=await all(stmt(env.DB_SOCIAL,"SELECT community_id,permissions_json FROM bot_installations WHERE bot_id=? AND status='active' ORDER BY installed_at DESC LIMIT 500",botId));
  const communityIds=[];
  for(const row of installations){
   let permissionData={};try{permissionData=JSON.parse(row.permissions_json||"{}")}catch{}
   if(botPermissionSet(permissionData).sendMessages&&PROFILE_UUID.test(String(row.community_id||"")))communityIds.push(String(row.community_id));
  }
  const uniqueCommunityIds=[...new Set(communityIds)];
  if(!uniqueCommunityIds.length)return json({items:[],reason:installations.length?"send_messages_permission_required":"bot_not_installed"});
  const items=[];
  // Active installation + sendMessages grant is the community-side consent.
  // The Bot owner need not remain a member to configure their own Bot.
  for(let offset=0;offset<uniqueCommunityIds.length;offset+=80){
   const chunk=uniqueCommunityIds.slice(offset,offset+80),marks=chunk.map(()=>"?").join(",");
   const rows=await all(stmt(env.DB_COMMUNITY,"SELECT c.id AS community_id,c.name AS community_name,ch.id AS channel_id,ch.name AS channel_name,ch.position FROM communities c JOIN community_channels ch ON ch.community_id=c.id WHERE c.id IN ("+marks+") ORDER BY c.name,ch.position,ch.created_at LIMIT 1000",...chunk));
   items.push(...rows);
  }
  return json({items,reason:items.length?"":"no_channels"});
 }
if(subpath==="integrations"&&method==="GET"){
  const rows=await all(stmt(env.DB_SOCIAL,"SELECT id,provider,name,repository_full_name,community_id,channel_id,events_json,active,created_at,last_event_at,last_error FROM bot_integrations WHERE bot_id=? ORDER BY created_at DESC LIMIT 100",botId));
  const items=await Promise.all(rows.map(async row=>{
   const community=env.DB_COMMUNITY?await first(stmt(env.DB_COMMUNITY,"SELECT c.name AS community_name,ch.name AS channel_name FROM communities c LEFT JOIN community_channels ch ON ch.id=? AND ch.community_id=c.id WHERE c.id=?",row.channel_id,row.community_id)):null;
   let events=[];try{events=JSON.parse(row.events_json||"[]")}catch{}
   return{...row,events,active:!!row.active,community_name:community?.community_name||"",channel_name:community?.channel_name||""};
  }));
  return json({items});
 }
 if(subpath==="integrations"&&method==="POST"){
  if(!env.DB_COMMUNITY)return bad("コミュニティデータベースに接続できません",503);
  const b=await body(request),repository=botGithubRepository(b.repository),communityId=String(b.communityId||""),channelId=String(b.channelId||"");
  if(!repository)return bad("GitHubリポジトリは owner/repository 形式で入力してください",400);
  if(!PROFILE_UUID.test(communityId)||!PROFILE_UUID.test(channelId))return bad("通知先コミュニティまたはチャンネルが正しくありません",400);
  const events=[...new Set((Array.isArray(b.events)?b.events:[]).map(value=>String(value)).filter(value=>BOT_GITHUB_EVENTS.has(value)))];
  if(!events.length)return bad("少なくとも1つのGitHubイベントを選択してください",400);
  // Ownership of this Bot is checked above. The active installation and
  // sendMessages grant are the community-side authorization.
  const channel=await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_channels WHERE id=? AND community_id=?",channelId,communityId));
  if(!channel)return bad("通知先チャンネルが見つかりません",404);
  const installation=await first(stmt(env.DB_SOCIAL,"SELECT permissions_json FROM bot_installations WHERE bot_id=? AND community_id=? AND status='active'",botId,communityId));
  if(!installation||!botPermissionSet(JSON.parse(installation.permissions_json||"{}")).sendMessages)return bad("このコミュニティにBotを追加し、メッセージ送信権限を許可してください",403);
  const integrationId=id(),secret=botRandomSecret("kurogh_"),encrypted=await botEncryptSecret(env,secret),ts=now();
  try{
   await run(stmt(env.DB_SOCIAL,"INSERT INTO bot_integrations(id,bot_id,provider,name,repository_full_name,community_id,channel_id,events_json,secret_ciphertext,secret_iv,active,created_at,updated_at) VALUES(?,?,'github',?,?,?,?,?,?,?,1,?,?)",integrationId,botId,repository,repository,communityId,channelId,JSON.stringify(events),encrypted.ciphertext,encrypted.iv,ts,ts));
  }catch(error){
   if(/UNIQUE|constraint/i.test(String(error?.message||error)))return bad("このBotには同じGitHubリポジトリがすでに登録されています",409);
   throw error;
  }
  const webhookUrl=new URL("/api/bot/integrations/github/"+integrationId+"/webhook",url.origin).href;
  return json({ok:true,id:integrationId,repository,events,webhookUrl,secret,warning:"Webhookシークレットは今回のみ表示されます。GitHubリポジトリのWebhook設定へ安全に保存してください。"},201);
 }
 const githubIntegrationMatch=subpath.match(/^integrations\/([^/]+)(?:\/(rotate-secret))?$/);
 if(githubIntegrationMatch&&githubIntegrationMatch[2]==="rotate-secret"&&method==="POST"){
  const integration=await first(stmt(env.DB_SOCIAL,"SELECT id,repository_full_name FROM bot_integrations WHERE id=? AND bot_id=? AND provider='github'",githubIntegrationMatch[1],botId));
  if(!integration)return bad("GitHub連携が見つかりません",404);
  const secret=botRandomSecret("kurogh_"),encrypted=await botEncryptSecret(env,secret);
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_integrations SET secret_ciphertext=?,secret_iv=?,updated_at=?,active=1,last_error='' WHERE id=?",encrypted.ciphertext,encrypted.iv,now(),integration.id));
  const webhookUrl=new URL("/api/bot/integrations/github/"+integration.id+"/webhook",url.origin).href;
  return json({ok:true,id:integration.id,repository:integration.repository_full_name,webhookUrl,secret,warning:"GitHub側のWebhook secretも新しい値へ変更してください。"},200);
 }
 if(githubIntegrationMatch&&method==="DELETE"){
  await run(stmt(env.DB_SOCIAL,"UPDATE bot_integrations SET active=0,updated_at=? WHERE id=? AND bot_id=? AND provider='github'",now(),githubIntegrationMatch[1],botId));
  return json({ok:true});
 }

 const installMatch=subpath==="installations";
 if(installMatch&&method==="POST"){
  const b=await body(request),communityId=String(b.communityId||"");
  if(!PROFILE_UUID.test(communityId))return bad("コミュニティIDが正しくありません",400);
  if(bot.visibility==="public"&&bot.status!=="approved")return bad("公開審査が完了していないBotは追加できません",409);
  if(bot.visibility==="private"&&!isOwner)return bad("非公開Botは作成者のみ追加できます",403);
  const community=await first(stmt(env.DB_COMMUNITY,"SELECT owner_id FROM communities WHERE id=?",communityId));
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT cr.permissions_json FROM community_members cm LEFT JOIN community_roles cr ON cr.id=cm.role_id WHERE cm.community_id=? AND cm.user_id=?",communityId,user.id));
  if(!community||(!member&&!isSuperAdmin(user)))return bad("コミュニティに参加していません",403);
  if(String(community.owner_id)!==String(user.id)&&!communityRoleAllows(member,"manageMembers"))return bad("Botを追加する管理権限がありません",403);
  const permissions=botPermissionSet(b.permissions),ts=now(),installationId=id();
  await run(stmt(env.DB_SOCIAL,"INSERT INTO bot_installations(id,bot_id,community_id,installed_by,permissions_json,status,installed_at) VALUES(?,?,?,?,?,'active',?) ON CONFLICT(bot_id,community_id) DO UPDATE SET installed_by=excluded.installed_by,permissions_json=excluded.permissions_json,status='active',installed_at=excluded.installed_at,revoked_at=NULL",installationId,botId,communityId,user.id,JSON.stringify(permissions),ts));
  return json({ok:true,id:installationId,botId,communityId,permissions},201);
 }
 if(subpath==="installations"&&method==="GET"){
  const rows=await all(stmt(env.DB_SOCIAL,"SELECT community_id,permissions_json,status,installed_at FROM bot_installations WHERE bot_id=? ORDER BY installed_at DESC",botId));
  const communityIds=[...new Set(rows.map(row=>String(row.community_id||"")).filter(value=>PROFILE_UUID.test(value)))];
  const marks=communityIds.map(()=>"?").join(",");
  const communityRows=communityIds.length&&env.DB_COMMUNITY
   ?await all(stmt(env.DB_COMMUNITY,"SELECT id,name FROM communities WHERE id IN ("+marks+")",...communityIds))
   :[];
  const names=new Map(communityRows.map(row=>[String(row.id),String(row.name||"コミュニティ")]));
  return json({items:rows.map(row=>({...row,community_name:names.get(String(row.community_id))||"コミュニティ",permissions:botPermissionSet(JSON.parse(row.permissions_json||"{}"))}))});
 }
 return bad("Bot route not found",404);
}
async function routeUserBotFeature(request,env,user,ctx,path,method,url){
 if(path==="/bots"||path.startsWith("/bots/")||/^\/communities\/[^/]+\/bots(?:\/|$)/.test(path)){
  return handleUserBotRoute(request,env,user,ctx,path,method,url);
 }
 return null;
}
async function dispatchBotCommunityMessage(env,ctx,communityId,channelId,message){
 const messageData={id:message.id,authorId:message.uid,authorName:message.name,text:String(message.text||"").slice(0,1000),createdAt:message.ts};
 const tasks=[dispatchCommunityBotEvent(env,communityId,{id:id(),type:"message.created",createdAt:now(),data:{communityId,channelId,message:messageData}})];
 const command=String(message.text||"").trim().match(/^\/([a-z0-9_-]{1,32})(?:\s+([\s\S]*))?$/i);
 if(command&&env.DB_SOCIAL){
  const name=String(command[1]).toLowerCase(),rows=await all(stmt(env.DB_SOCIAL,
   "SELECT b.id AS bot_id,bi.permissions_json FROM bot_commands c JOIN bots b ON b.id=c.bot_id JOIN bot_installations bi ON bi.bot_id=b.id WHERE c.name=? AND c.enabled=1 AND b.status IN ('approved','draft') AND bi.community_id=? AND bi.status='active' LIMIT 20",
   name,communityId
  ));
  for(const row of rows){
   let permissions={};try{permissions=botPermissionSet(JSON.parse(row.permissions_json||"{}"))}catch{}
   if(!permissions.useCommands)continue;
   tasks.push(botWebhookDeliver(env,row.bot_id,{id:id(),type:"command.invoked",createdAt:now(),data:{communityId,channelId,command:{name,arguments:String(command[2]||"").slice(0,1000)},message:messageData}}));
  }
 }
 const task=Promise.allSettled(tasks);
 if(ctx&&typeof ctx.waitUntil==="function")ctx.waitUntil(task);
 else await task;
}

async function route(request,env,u,ctx){
 const url=new URL(request.url),p=url.pathname.replace(/^\/api/,"").replace(/\/$/,"")||"/",m=request.method;
 if(p==="/calls/token"&&m==="POST")return handleAgoraCallRoute(request,env,u,"token");
 if(p==="/calls/signal"&&m==="POST")return handleAgoraCallRoute(request,env,u,"signal",ctx);
 if(p==="/health")return json({app:"kuro-sns",status:"ok",backend:"cloudflare-d1",auth:"supabase"});
 const botFeatureResponse=await routeUserBotFeature(request,env,u,ctx,p,m,url);
 if(botFeatureResponse)return botFeatureResponse;
 if(p==="/push/subscriptions"&&(m==="POST"||m==="DELETE"))return await handlePushSubscriptionRoute(request,env,u,p,m);
 if(p==="/push/test"&&m==="POST")return await handlePushSubscriptionRoute(request,env,u,p,m);
 if(p==="/push/events"&&m==="POST")return await handlePushEventRoute(request,env,u);

 if(p==="/internal/push-targets"&&m==="POST"){
  const b=await body(request);
  const followTargetId=String(b.followTargetId||"");
  if(followTargetId){
   if(!PROFILE_UUID.test(followTargetId)||followTargetId===String(u.id))return bad("フォロー通知の対象が正しくありません",400);
   const following=await getSupabaseFollowingIds(env,u._accessToken,u.id);
   if(!following.has(followTargetId))return bad("フォロー操作を確認できません",403);
   return json({verified:true,recipientIds:[followTargetId],followTargetId});
  }
  const notificationId=String(b.notificationId||"");
  if(notificationId){
   const targetUserId=String(b.targetUserId||"");
   if(!PROFILE_UUID.test(notificationId)||!PROFILE_UUID.test(targetUserId)||targetUserId===String(u.id)||!env.DB_SOCIAL)return bad("通知情報が正しくありません",400);
   const notification=await first(stmt(env.DB_SOCIAL,"SELECT user_id,actor_id,kind,body,payload FROM notifications WHERE id=? AND user_id=? AND actor_id=?",notificationId,targetUserId,u.id));
   if(!notification)return bad("通知の送信元を確認できません",403);
   return json({verified:true,recipientIds:[targetUserId],kind:String(notification.kind||""),message:String(notification.body||""),payload:String(notification.payload||"{}")});
  }
  const postId=String(b.postId||"");
  if(postId){
   if(!PROFILE_UUID.test(postId)||!env.DB_POSTS||!env.DB_LIKES)return bad("投稿データベースに接続できません",503);
   const post=await first(stmt(env.DB_POSTS,"SELECT author_id FROM posts WHERE id=? AND parent_id IS NULL",postId));
   if(!post||String(post.author_id||"")!==String(b.targetUserId||""))return bad("投稿の通知先を確認できません",403);
   const liked=await first(stmt(env.DB_LIKES,"SELECT 1 AS liked FROM post_reactions WHERE user_id=? AND post_id=? AND reaction='like' LIMIT 1",u.id,postId));
   if(!liked)return bad("いいね操作を確認できません",403);
   return json({verified:true,recipientIds:[String(post.author_id)],postId});
  }
  const conversationId=String(b.conversationId||""),conversationType=String(b.conversationType||"");
  if(!PROFILE_UUID.test(conversationId)||!["dm","group"].includes(conversationType))return bad("会話情報が正しくありません",400);
  const db=conversationType==="dm"?env.DB_DM:env.DB_GROUP;
  const table=conversationType==="dm"?"direct_messages":"group_messages";
  const keyColumn=conversationType==="dm"?"conversation_id":"group_id";
  if(!db)return bad("チャットデータベースに接続できません",503);
  const messageId=String(b.messageId||"");
  if(messageId){
   if(!PROFILE_UUID.test(messageId))return bad("メッセージIDが正しくありません",400);
   const message=await first(stmt(db,"SELECT id,sender_id,body,deleted_at FROM "+table+" WHERE id=? AND "+keyColumn+"=?",messageId,conversationId));
   if(!message||String(message.sender_id)!==String(u.id)||message.deleted_at)return bad("送信済みメッセージを確認できません",403);
   const members=await getCallParticipants(env,conversationType,conversationId,u.id);
   return json({verified:true,recipientIds:members.filter(memberId=>memberId!==String(u.id)),message:String(message.body||"")});
  }
  const callId=String(b.callId||"");
  if(!PROFILE_UUID.test(callId))return bad("通話IDが正しくありません",400);
  const historyRow=await first(stmt(db,"SELECT payload FROM "+table+" WHERE "+keyColumn+"=? AND json_valid(payload)=1 AND json_extract(payload,'$.callHistory.callId')=? LIMIT 1",conversationId,callId));
  if(!historyRow)return bad("通話履歴が見つかりません",404);
  let history={};try{history=JSON.parse(historyRow.payload||"{}").callHistory||{}}catch{}
  if(String(history.callerId||"")!==String(u.id)&&b.allowNonCallerClear!==true)return bad("この通話の発信者ではありません",403);
  const members=await getCallParticipants(env,conversationType,conversationId,u.id);
  return json({verified:true,recipientIds:members.filter(memberId=>memberId!==String(u.id)),callStatus:String(history.status||"")});
 }
 if(p==="/stickers"&&m==="GET"){
  return json({packs:await getPublicStickerPacks(env),source:"kuro-sns-social"});
 }
 if(p==="/me"&&m==="GET"){await ensureOfficialCommunity(env,u._accessToken,u.id);return json(profile(u,env));}
 if(p==="/me"&&m==="PATCH"){
  const b=await body(request);
  const values={
   display_name:String(b.name!==undefined?b.name:u.name).trim().slice(0,60)||u.name,
   bio:String(b.bio!==undefined?b.bio:u.bio).slice(0,160),
   website:cleanPublicUrl(b.link,u.link).slice(0,500),
   avatar_url:cleanPublicUrl(b.avatar,u.avatar)||null,
   social_links:cleanSocialLinks(b.socials,u.socials),
   updated_at:new Date().toISOString()
  };
  const query=new URLSearchParams({id:"eq."+u.id,select:PROFILE_COLUMNS});
  const rows=await supabaseRest(env,u._accessToken,"profiles?"+query.toString(),{method:"PATCH",body:values,prefer:"return=representation"});
  if(!Array.isArray(rows)||!rows[0])return bad("Supabaseプロフィールが見つからないか、更新権限がありません",404);
  Object.assign(u,profileFromRow(rows[0]));
  const publishProfileUpdate=async()=>{
   try{
    const recipients=await getProfileUpdateRecipients(env,u._accessToken,u.id);
    if(recipients.length){
     const delivery=await broadcastToRecipients(env,recipients,{
      type:"profile_updated",userId:String(u.id),handle:String(u.handle||""),updatedAt:values.updated_at
     });
     if(delivery.failedRecipients)console.warn("[kuro-sns-worker] profile update realtime delivery incomplete",delivery);
    }
   }catch(error){
    console.warn("[kuro-sns-worker] profile update realtime fanout failed",String(error?.message||error).slice(0,180));
   }
  };
  if(ctx&&typeof ctx.waitUntil==="function")ctx.waitUntil(publishProfileUpdate());
  else await publishProfileUpdate();
  return json(profile(u,env));
 }
 if(p==="/posts"&&m==="GET"){
  const limit=Math.min(50,Math.max(1,Number(url.searchParams.get("limit")||20))),cursor=Math.max(0,Number(url.searchParams.get("cursor")||0)),author=url.searchParams.get("author"),q=String(url.searchParams.get("q")||"").trim(),rawTag=String(url.searchParams.get("tag")||"").trim(),tag=rawTag?normalizeHashtag(rawTag):"",tab=String(url.searchParams.get("tab")||""),afterRaw=url.searchParams.has("after")?String(url.searchParams.get("after")):null,afterId=String(url.searchParams.get("afterId")||"");
  if(rawTag&&!tag)return bad("ハッシュタグの形式が正しくありません",400);
  if(!u.id&&(tab==="following"||tab==="saved"))return bad("このタイムラインにはログインが必要です",401);
  let followingIds=[];
  if(tab==="following"){
   const followed=await getSupabaseFollowingIds(env,u._accessToken,u.id);
   for(const target of followed){
    if(target===u.id||await blocked(env,u.id,target))continue;
    followingIds.push(target);
   }
   if(!followingIds.length)return json({items:[],next:null,followingIds:[]});
  }
  const followingFilter=followingIds.length?" AND author_id IN ("+followingIds.map(value=>"'"+value+"'").join(",")+")":"";
  let visibleRows=[],next=null;
  if(tab==="saved"){
   const rows=await all(stmt(env.DB_POSTS,
    "SELECT p.* FROM posts p INNER JOIN post_bookmarks b ON b.post_id=p.id WHERE b.user_id=? AND p.parent_id IS NULL AND (?='' OR p.author_id=?) AND (?='' OR p.body LIKE ?) ORDER BY b.created_at DESC LIMIT ? OFFSET ?",
    u.id,author||"",author||"",q,q?"%"+q+"%":"%",limit+1,cursor));
   next=rows.length>limit?String(cursor+limit):null;
   for(const row of rows.slice(0,limit)){
    if(tag&&!extractHashtags(row.body).includes(tag))continue;
    if(await blocked(env,u.id,row.author_id))continue;
    visibleRows.push(row);
   }
  }else if(afterRaw!==null&&tab!=="popular"&&!tag){
   const after=Number(afterRaw);
   if(!Number.isFinite(after)||after<0)return bad("投稿差分カーソルが正しくありません",400);
   const rows=await all(stmt(env.DB_POSTS,
    "SELECT * FROM posts WHERE parent_id IS NULL AND (?='' OR author_id=?) AND (?='' OR body LIKE ?) AND (created_at>? OR (created_at=? AND id>?))"+followingFilter+" ORDER BY created_at ASC,id ASC LIMIT ?",
    author||"",author||"",q,"%"+q+"%",after,after,afterId,limit+1
   ));
   const page=rows.slice(0,limit),last=page[page.length-1];
   next=rows.length>limit&&last?{after:last.created_at,afterId:last.id}:null;
   for(const row of page)if(!await blocked(env,u.id,row.author_id))visibleRows.push(row);
  }else if(tag){
   const batchSize=200;let scanOffset=cursor,exhausted=false;const matches=[];
   while(matches.length<=limit&&!exhausted){
    const candidates=await all(stmt(env.DB_POSTS,"SELECT * FROM posts WHERE parent_id IS NULL AND (?='' OR author_id=?) AND body LIKE ?"+followingFilter+" ORDER BY created_at DESC LIMIT ? OFFSET ?",author||"",author||"","%#"+tag+"%",batchSize,scanOffset));
    for(let i=0;i<candidates.length;i++){
     const row=candidates[i];
     if(!extractHashtags(row.body).includes(tag))continue;
     if(q&&!String(row.body||"").toLowerCase().includes(q.toLowerCase()))continue;
     if(await blocked(env,u.id,row.author_id))continue;
     if(matches.length===limit){next=String(scanOffset+i);break;}
     matches.push(row);
    }
    if(next!==null)break;
    scanOffset+=candidates.length;
    if(candidates.length<batchSize)exhausted=true;
   }
   visibleRows=matches;
  }else{
   const rows=await all(stmt(env.DB_POSTS,"SELECT * FROM posts WHERE parent_id IS NULL AND (?='' OR author_id=?) AND (?='' OR body LIKE ?)"+followingFilter+" ORDER BY created_at DESC LIMIT ? OFFSET ?",author||"",author||"",q,"%"+q+"%",limit+1,cursor));
   next=rows.length>limit?String(cursor+limit):null;
   for(const row of rows.slice(0,limit))if(!await blocked(env,u.id,row.author_id))visibleRows.push(row);
  }
  const quoteIds=[...new Set(visibleRows.map(row=>String(row.quote_post_id||"")).filter(Boolean))];
  const quoteRows=quoteIds.length?await all(stmt(env.DB_POSTS,"SELECT * FROM posts WHERE id IN ("+quoteIds.map(()=>"?").join(",")+")",...quoteIds)):[];
  const visibleQuoteRows=[];
  for(const quoteRow of quoteRows)if(!await blocked(env,u.id,quoteRow.author_id))visibleQuoteRows.push(quoteRow);
  const quoteById=new Map(visibleQuoteRows.map(row=>[String(row.id),row]));
  const profileIds=[...visibleRows.map(row=>row.author_id),...visibleQuoteRows.map(row=>row.author_id)];
  const profiles=await getSupabaseProfiles(env,u._accessToken,[...new Set(profileIds.map(String))]);
  const quoteCountIds=[...new Set([...visibleRows.map(row=>String(row.id)),...quoteIds])];
  const quoteCounts=quoteCountIds.length?await all(stmt(env.DB_POSTS,"SELECT quote_post_id,COUNT(*) AS n FROM posts WHERE quote_post_id IN ("+quoteCountIds.map(()=>"?").join(",")+") GROUP BY quote_post_id",...quoteCountIds)):[];
  const quoteCountById=new Map(quoteCounts.map(row=>[String(row.quote_post_id),Number(row.n||0)]));
  const postIds=visibleRows.map(row=>String(row.id));
  const postPlaceholders=postIds.map(()=>"?").join(",");
  const [reactionRows,repostRows,replyRows,savedRows]=postIds.length?await Promise.all([
   all(stmt(env.DB_LIKES,"SELECT post_id,COUNT(*) AS n,MAX(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS mine FROM post_reactions WHERE post_id IN ("+postPlaceholders+") AND reaction='like' GROUP BY post_id",u.id,...postIds)),
   all(stmt(env.DB_POSTS,"SELECT post_id,COUNT(*) AS n,MAX(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS mine FROM post_reposts WHERE post_id IN ("+postPlaceholders+") GROUP BY post_id",u.id,...postIds)),
   all(stmt(env.DB_POSTS,"SELECT parent_id,COUNT(*) AS n FROM posts WHERE parent_id IN ("+postPlaceholders+") GROUP BY parent_id",...postIds)),
   all(stmt(env.DB_POSTS,"SELECT post_id FROM post_bookmarks WHERE user_id=? AND post_id IN ("+postPlaceholders+")",u.id,...postIds))
  ]):[[],[],[],[]];
  const reactionByPostId=new Map(reactionRows.map(row=>[String(row.post_id),row]));
  const repostByPostId=new Map(repostRows.map(row=>[String(row.post_id),row]));
  const replyCountByPostId=new Map(replyRows.map(row=>[String(row.parent_id),Number(row.n||0)]));
  const savedPostIds=new Set(savedRows.map(row=>String(row.post_id)));
  const items=[];
  for(const row of visibleRows){
   const person=profiles.get(String(row.author_id)),authorProfile=person?profileFromRow(person):null;
   const quotedRow=quoteById.get(String(row.quote_post_id||""))||null;
   const quotedPerson=quotedRow&&profiles.get(String(quotedRow.author_id)),quotedProfile=quotedPerson?profileFromRow(quotedPerson):null;
   const quotedMedia=quotedRow?readPostMedia(quotedRow.media_json):[];
   const quotedPost=quotedRow?{id:quotedRow.id,uid:quotedRow.author_id,name:quotedProfile?.name||(quotedRow.author_id===u.id?u.name:"ユーザー"),handle:quotedProfile?.handle||"",avatar:quotedProfile?.avatar||"",text:quotedRow.body,media:quotedMedia,img:quotedMedia[0]?.url||"",ts:quotedRow.created_at}:null;
   const metricsId=String(row.id),reactions=reactionByPostId.get(metricsId),repost=repostByPostId.get(metricsId);
   const media=readPostMedia(row.media_json);
   items.push({id:row.id,uid:row.author_id,name:authorProfile?.name||(row.author_id===u.id?u.name:"ユーザー"),handle:authorProfile?.handle||"",avatar:authorProfile?.avatar||"",bio:authorProfile?.bio||"",text:row.body,media,img:media[0]?.url||"",ts:row.created_at,likes:Number(reactions?.n||0),reposts:Number(repost?.n||0),liked:Number(reactions?.mine||0)>0,reposted:Number(repost?.mine||0)>0,saved:savedPostIds.has(metricsId),mine:row.author_id===u.id,replies:replyCountByPostId.get(metricsId)||0,quoteCount:quoteCountById.get(metricsId)||0,quotedPost,quoteUnavailable:!!row.quote_post_id&&!quotedPost});
  }
  return json({items,next,...(tab==="following"?{followingIds}:{})});
 }
 if(p==="/posts"&&m==="POST"){
  const b=await body(request),postId=id(),ts=now(),text=String(b.text||""),quotePostId=String(b.quotePostId||"").trim().slice(0,128); if([...text].length>200)return bad("投稿本文は200文字以内で入力してください",400);
  const submittedMedia=Array.isArray(b.media)?b.media.slice():[];
  if(!submittedMedia.length&&b.img)submittedMedia.push(b.img);
  let media=[];
  try{media=normalizePostMedia(submittedMedia)}catch(error){return bad(error.message||"添付メディアが正しくありません",400)}
  let quotedRow=null;
  if(quotePostId){
   quotedRow=await first(stmt(env.DB_POSTS,"SELECT id,author_id,parent_id,body,media_json,created_at FROM posts WHERE id=?",quotePostId));
   if(!quotedRow)return bad("引用元の投稿が見つかりません",404);
   if(await blocked(env,u.id,quotedRow.author_id))return bad("この投稿は引用できません",404);
  }
  if(!text&&!media.length&&!quotePostId)return bad("文章またはメディアを追加してください");
  await run(stmt(env.DB_POSTS,"INSERT INTO posts(id,author_id,parent_id,quote_post_id,body,media_json,payload,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",postId,u.id,b.parent||null,quotePostId||null,text,JSON.stringify(media),"{}",ts,ts));
  if(b.parent){
   const parentPost=await first(stmt(env.DB_POSTS,"SELECT author_id FROM posts WHERE id=?",String(b.parent)));
   if(parentPost){
    await notify(env,parentPost.author_id,u.id,"reply",u.name+"さんがあなたの投稿に返信しました",{postId:String(b.parent),replyPostId:postId,handle:u.handle,snippet:text.slice(0,180)},ctx,u);
    if(String(parentPost.author_id)!==String(u.id))await broadcast(env,String(parentPost.author_id),{type:"post_reply",postId:String(b.parent),replyId:postId,eventId:id()});
   }
  }else{
   // 投稿イベントは作者のフォロワーにだけ配信する。ブロック関係は配信前に除外する。
   const followerQuery=new URLSearchParams({select:"follower_id",following_id:"eq."+u.id,follower_id:"neq."+u.id,order:"created_at.desc",limit:"1000"});
   const followerRows=await supabaseRest(env,u._accessToken,"follows?"+followerQuery.toString());
   const followers=[];
   for(const row of Array.isArray(followerRows)?followerRows:[]){
    const followerId=String(row.follower_id||"");
    if(!PROFILE_UUID.test(followerId)||await blocked(env,u.id,followerId))continue;
    followers.push({user_id:followerId});
   }
   const postEvent={type:"post",eventId:id(),post:{id:postId,uid:u.id,name:u.name,handle:u.handle,avatar:u.avatar||"",bio:u.bio||"",text,media,img:media[0]?.url||"",ts,likes:0,reposts:0,liked:false,reposted:false,mine:false,replies:0,quotePostId:quotePostId||null}};
   const fanout=Promise.allSettled(followers.map(row=>broadcast(env,String(row.user_id),postEvent)));
   if(ctx&&typeof ctx.waitUntil==="function")ctx.waitUntil(fanout);else await fanout;
  }
  await notifyMentions(env,u,text,{postId},[],null,ctx);
  let quotedPost=null;
  if(quotedRow){
   const quotedProfiles=await getSupabaseProfiles(env,u._accessToken,[quotedRow.author_id]),quotedPerson=quotedProfiles.get(String(quotedRow.author_id)),quotedProfile=quotedPerson?profileFromRow(quotedPerson):null;
    const quotedMedia=readPostMedia(quotedRow.media_json);
    quotedPost={id:quotedRow.id,uid:quotedRow.author_id,name:quotedProfile?.name||(quotedRow.author_id===u.id?u.name:"ユーザー"),handle:quotedProfile?.handle||"",avatar:quotedProfile?.avatar||"",text:quotedRow.body,media:quotedMedia,img:quotedMedia[0]?.url||"",ts:quotedRow.created_at};
   await notify(env,quotedRow.author_id,u.id,"quote",u.name+"さんがあなたの投稿を引用しました",{postId,quotedPostId:quotePostId,handle:u.handle},ctx,u);
  }
  return json({id:postId,uid:u.id,name:u.name,handle:u.handle,avatar:u.avatar,text,media,img:media[0]?.url||"",ts,likes:0,reposts:0,liked:false,reposted:false,mine:true,quotePostId:quotePostId||null,quoteCount:0,quotedPost},201);
 }
 let x=p.match(/^\/posts\/([^/]+)$/);
 if(x&&m==="GET"){
  const row=await first(stmt(env.DB_POSTS,"SELECT * FROM posts WHERE id=?",x[1]));
  if(!row)return bad("投稿が見つかりません",404);
  const quotedRow=row.quote_post_id?await first(stmt(env.DB_POSTS,"SELECT * FROM posts WHERE id=?",String(row.quote_post_id))):null;
  const quoteVisible=!!(quotedRow&&!await blocked(env,u.id,quotedRow.author_id));
  // Replies are stored as posts with parent_id; include legacy comments during migration.
  // Fetch only the latest page. Older replies are loaded by an explicit cursor request.
  const replyLimit=Math.min(50,Math.max(1,Number(url.searchParams.get("limit")||20)));
  const replyBefore=String(url.searchParams.get("before")||""),replyBeforeId=String(url.searchParams.get("beforeId")||"");
  const replyCursor=replyBefore?" AND (created_at<? OR (created_at=? AND id<?))":"";
  const childPosts=replyBefore
   ?await all(stmt(env.DB_POSTS,"SELECT * FROM posts WHERE parent_id=?"+replyCursor+" ORDER BY created_at DESC,id DESC LIMIT ?",x[1],replyBefore,replyBefore,replyBeforeId,replyLimit+1))
   :await all(stmt(env.DB_POSTS,"SELECT * FROM posts WHERE parent_id=? ORDER BY created_at DESC,id DESC LIMIT ?",x[1],replyLimit+1));
  const legacyComments=replyBefore
   ?await all(stmt(env.DB_COMMENTS,"SELECT * FROM comments WHERE post_id=?"+replyCursor+" ORDER BY created_at DESC,id DESC LIMIT ?",x[1],replyBefore,replyBefore,replyBeforeId,replyLimit+1))
   :await all(stmt(env.DB_COMMENTS,"SELECT * FROM comments WHERE post_id=? ORDER BY created_at DESC,id DESC LIMIT ?",x[1],replyLimit+1));
  const replyCandidates=[...childPosts,...legacyComments].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))||String(b.id).localeCompare(String(a.id)));
  const replyHasMore=replyCandidates.length>replyLimit,replyPage=replyCandidates.slice(0,replyLimit),replyLast=replyPage[replyPage.length-1];
  const replyNext=replyHasMore&&replyLast?{before:replyLast.created_at,beforeId:replyLast.id}:null;
  const profileIds=[row.author_id,...replyPage.map(item=>item.author_id),...(quoteVisible?[quotedRow.author_id]:[])];
  const profiles=await getSupabaseProfiles(env,u._accessToken,[...new Set(profileIds.map(String))]);
  const author=profiles.get(String(row.author_id)),authorProfile=author?profileFromRow(author):null;
  const quotedPerson=quoteVisible&&profiles.get(String(quotedRow.author_id)),quotedProfile=quotedPerson?profileFromRow(quotedPerson):null;
  const quotedMedia=quoteVisible?readPostMedia(quotedRow.media_json):[];
  const quotedPost=quoteVisible?{id:quotedRow.id,uid:quotedRow.author_id,name:quotedProfile?.name||(quotedRow.author_id===u.id?u.name:"ユーザー"),handle:quotedProfile?.handle||"",avatar:quotedProfile?.avatar||"",text:quotedRow.body,media:quotedMedia,img:quotedMedia[0]?.url||"",ts:quotedRow.created_at}:null;
  const quoteCount=await first(stmt(env.DB_POSTS,"SELECT COUNT(*) AS n FROM posts WHERE quote_post_id=?",row.id));
  const mapReply=item=>{const person=profiles.get(String(item.author_id));const authorData=person?profileFromRow(person):null;const media=readPostMedia(item.media_json);return{id:item.id,postId:item.parent_id||item.post_id,parent:item.parent_id||null,uid:item.author_id,name:authorData?.name||(item.author_id===u.id?u.name:"ユーザー"),handle:authorData?.handle||"",avatar:authorData?.avatar||"",bio:authorData?.bio||"",text:item.body,media,img:media[0]?.url||"",ts:item.created_at,mine:item.author_id===u.id,replies:0};};
  const replies=replyPage.slice().reverse().map(mapReply);
  return json({
   post:{id:row.id,uid:row.author_id,name:authorProfile?.name||(row.author_id===u.id?u.name:"ユーザー"),handle:authorProfile?.handle||"",avatar:authorProfile?.avatar||"",bio:authorProfile?.bio||"",text:row.body,media:readPostMedia(row.media_json),img:readPostMedia(row.media_json)[0]?.url||"",ts:row.created_at,mine:row.author_id===u.id,quoteCount:Number(quoteCount?.n||0),quotedPost,quoteUnavailable:!!row.quote_post_id&&!quotedPost},
   replies,
   next:replyNext
  });
 }
 if(x&&m==="DELETE"){
  const r=await first(stmt(env.DB_POSTS,"SELECT author_id,media_json FROM posts WHERE id=?",x[1]));
  if(!r)return bad("投稿が見つかりません",404);
  if(r.author_id!==u.id&&!isSuperAdmin(u))return bad("削除権限がありません",403);
  await run(stmt(env.DB_POSTS,"DELETE FROM posts WHERE id=?",x[1]));
  await run(stmt(env.DB_COMMENTS,"DELETE FROM comments WHERE post_id=?",x[1]));
  await deleteCloudinaryMediaAfterContentRemoval(env,r.media_json,"post-delete");
  return json({ok:true});
 }
 if(x&&m==="PATCH"){const b=await body(request),r=await first(stmt(env.DB_POSTS,"SELECT * FROM posts WHERE id=?",x[1]));if(!r)return bad("投稿が見つかりません",404);if(r.author_id!==u.id)return bad("編集権限がありません",403);const nextText=String(b.text||"");if([...nextText].length>200)return bad("投稿本文は200文字以内で入力してください",400);await run(stmt(env.DB_POSTS,"INSERT INTO post_edits(id,post_id,editor_id,body,edited_at) VALUES(?,?,?,?,?)",id(),x[1],u.id,r.body,now()));await run(stmt(env.DB_POSTS,"UPDATE posts SET body=?,updated_at=? WHERE id=?",nextText,now(),x[1]));return json({ok:true});}
 x=p.match(/^\/posts\/([^/]+)\/(like|repost|save)$/);
 if(x&&(m==="PUT"||m==="DELETE")){
  const [postId,kind]=x.slice(1);
  if(kind==="like"){
   const post=await first(stmt(env.DB_POSTS,"SELECT author_id FROM posts WHERE id=?",postId));
   if(!post)return bad("投稿が見つかりません",404);
   if(await blocked(env,u.id,post.author_id))return bad("この投稿は操作できません",404);
   if(m==="PUT"){
    const inserted=await first(stmt(env.DB_LIKES,"INSERT OR IGNORE INTO post_reactions(user_id,post_id,reaction,created_at) VALUES(?,?,?,?) RETURNING user_id",u.id,postId,"like",now()));
    if(inserted)await notify(env,post.author_id,u.id,"like",u.name+"さんがあなたの投稿にいいねしました",{postId,handle:u.handle},ctx,u);
   }else await run(stmt(env.DB_LIKES,"DELETE FROM post_reactions WHERE user_id=? AND post_id=? AND reaction='like'",u.id,postId));
   const [existing,count]=await Promise.all([
    first(stmt(env.DB_LIKES,"SELECT 1 AS liked FROM post_reactions WHERE user_id=? AND post_id=? AND reaction='like' LIMIT 1",u.id,postId)),
    first(stmt(env.DB_LIKES,"SELECT COUNT(*) AS n FROM post_reactions WHERE post_id=? AND reaction='like'",postId))
   ]);
   const likes=Number(count?.n||0);
   await broadcast(env,String(post.author_id),{type:"post_reaction",postId,likes,eventId:id()});
   return json({ok:true,liked:!!existing,likes});
  }else if(kind==="repost"){
   const post=await first(stmt(env.DB_POSTS,"SELECT author_id FROM posts WHERE id=?",postId));
   if(!post)return bad("投稿が見つかりません",404);
   if(await blocked(env,u.id,post.author_id))return bad("この投稿は操作できません",404);
   if(m==="PUT")await run(stmt(env.DB_POSTS,"INSERT OR IGNORE INTO post_reposts(user_id,post_id,created_at) VALUES(?,?,?)",u.id,postId,now()));
   else await run(stmt(env.DB_POSTS,"DELETE FROM post_reposts WHERE user_id=? AND post_id=?",u.id,postId));
   const [existing,count]=await Promise.all([
    first(stmt(env.DB_POSTS,"SELECT 1 AS reposted FROM post_reposts WHERE user_id=? AND post_id=? LIMIT 1",u.id,postId)),
    first(stmt(env.DB_POSTS,"SELECT COUNT(*) AS n FROM post_reposts WHERE post_id=?",postId))
   ]);
   return json({ok:true,reposted:!!existing,reposts:Number(count?.n||0)});
  }else{
   if(m==="PUT")await run(stmt(env.DB_POSTS,"INSERT OR IGNORE INTO post_bookmarks(user_id,post_id,created_at) VALUES(?,?,?)",u.id,postId,now()));
   else await run(stmt(env.DB_POSTS,"DELETE FROM post_bookmarks WHERE user_id=? AND post_id=?",u.id,postId));
  }
  return json({ok:true});
 }
 x=p.match(/^\/posts\/([^/]+)\/comments$/);
 if(x&&m==="GET"){
  const rows=await all(stmt(env.DB_COMMENTS,"SELECT * FROM comments WHERE post_id=? ORDER BY created_at ASC LIMIT 100",x[1]));
  const profiles=await getSupabaseProfiles(env,u._accessToken,rows.map(row=>row.author_id));
  return json({items:rows.map(row=>{const person=profiles.get(String(row.author_id));const author=person?profileFromRow(person):null;return{id:row.id,postId:row.post_id,parent:row.parent_id,uid:row.author_id,name:author?.name||(row.author_id===u.id?u.name:"ユーザー"),handle:author?.handle||"",avatar:author?.avatar||"",bio:author?.bio||"",text:row.body,ts:row.created_at,mine:row.author_id===u.id};})});
 }
 if(x&&m==="POST"){
  const b=await body(request),cid=id(),ts=now(),commentText=String(b.text||"").slice(0,5000);
  const post=await first(stmt(env.DB_POSTS,"SELECT author_id FROM posts WHERE id=?",x[1]));
  if(!post)return bad("投稿が見つかりません",404);
  await run(stmt(env.DB_COMMENTS,"INSERT INTO comments(id,post_id,parent_id,author_id,body,payload,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",cid,x[1],b.parent||null,u.id,commentText,"{}",ts,ts));
  const recipients=new Set([String(post.author_id)]);
  if(b.parent){
   const parentComment=await first(stmt(env.DB_COMMENTS,"SELECT author_id FROM comments WHERE id=? AND post_id=?",String(b.parent),x[1]));
   if(parentComment)recipients.add(String(parentComment.author_id));
  }
  for(const recipientId of recipients){
   await notify(env,recipientId,u.id,"reply",u.name+"さんがあなたの投稿に返信しました",{postId:x[1],commentId:cid,handle:u.handle,snippet:commentText.slice(0,180)},ctx,u);
   if(String(recipientId)!==String(u.id))await broadcast(env,recipientId,{type:"post_comment",postId:String(x[1]),commentId:cid,eventId:id()});
  }
  await notifyMentions(env,u,commentText,{postId:x[1],commentId:cid},[],null,ctx);
  return json({id:cid,postId:x[1],uid:u.id,text:commentText,ts,mine:true},201);
 }
 x=p.match(/^\/comments\/([^/]+)$/);
 if(x&&m==="DELETE"){const c=await first(stmt(env.DB_COMMENTS,"SELECT author_id FROM comments WHERE id=?",x[1]));if(!c)return bad("コメントが見つかりません",404);if(c.author_id!==u.id&&!isSuperAdmin(u))return bad("削除権限がありません",403); /* [2026-12-15] スーパー管理者も可 */await run(stmt(env.DB_COMMENTS,"DELETE FROM comments WHERE id=?",x[1]));return json({ok:true});}
 x=p.match(/^\/comments\/([^/]+)\/like$/);
 if(x&&(m==="PUT"||m==="DELETE")){
  const comment=await first(stmt(env.DB_COMMENTS,"SELECT author_id,post_id FROM comments WHERE id=?",x[1]));
  if(!comment)return bad("コメントが見つかりません",404);
  if(m==="PUT"){
   const inserted=await first(stmt(env.DB_LIKES,"INSERT OR IGNORE INTO comment_reactions(user_id,comment_id,reaction,created_at) VALUES(?,?,?,?) RETURNING user_id",u.id,x[1],"like",now()));
   if(inserted)await notify(env,comment.author_id,u.id,"like",u.name+"さんがあなたの返信にいいねしました",{postId:comment.post_id,commentId:x[1],handle:u.handle},ctx,u);
  }else await run(stmt(env.DB_LIKES,"DELETE FROM comment_reactions WHERE user_id=? AND comment_id=? AND reaction='like'",u.id,x[1]));
  await broadcast(env,String(comment.author_id),{type:"comment_reaction",postId:String(comment.post_id),commentId:String(x[1]),eventId:id()});
  return json({ok:true});
 }
 if(p==="/stories"&&m==="GET"){
  const storyNow=now(),storyCutoff=storyNow-STORY_LIFETIME_MS;
  const rows=await all(stmt(env.DB_SOCIAL,"SELECT * FROM stories WHERE created_at>? AND (expires_at IS NULL OR expires_at>?) ORDER BY created_at DESC LIMIT 100",storyCutoff,storyNow));
  const profiles=await getSupabaseProfiles(env,u._accessToken,rows.map(row=>row.author_id));
  const storyIds=rows.map(row=>String(row.id)).filter(Boolean);
  const reactionRows=storyIds.length
   ? await all(stmt(env.DB_LIKES,"SELECT story_id,user_id,reaction FROM story_reactions WHERE story_id IN ("+storyIds.map(()=>"?").join(",")+")",...storyIds))
   : [];
  const reactionsByStory=new Map();
  for(const reaction of reactionRows){
   const storyId=String(reaction.story_id),emoji=String(reaction.reaction||"❤️");
   if(!reactionsByStory.has(storyId))reactionsByStory.set(storyId,{});
   const grouped=reactionsByStory.get(storyId);
   if(!Array.isArray(grouped[emoji]))grouped[emoji]=[];
   grouped[emoji].push(String(reaction.user_id));
  }
  return json({items:rows.map(row=>{
   const extra=JSON.parse(row.payload||"{}"),person=profiles.get(String(row.author_id)),author=person?profileFromRow(person):null;
   const createdAt=Number(row.created_at)||0,expiresAt=Math.min(Number(row.expires_at)||createdAt+STORY_LIFETIME_MS,createdAt+STORY_LIFETIME_MS);
   return{...extra,id:row.id,uid:row.author_id,name:author?.name||(row.author_id===u.id?u.name:"ユーザー"),handle:author?.handle||(row.author_id===u.id?u.handle:""),avatar:author?.avatar||(row.author_id===u.id?u.avatar:""),bio:author?.bio||"",text:row.body,img:JSON.parse(row.media_json||"[]")[0]||"",ts:createdAt,expiresAt,mine:row.author_id===u.id,reactions:reactionsByStory.get(String(row.id))||{}};
  })});
 }
 if(p==="/stories"&&m==="POST"){const b=await body(request);if(b.img&&!cloudinaryMediaFromUrl(String(b.img),env.CLOUDINARY_CLOUD_NAME))return bad("画像はアプリからアップロードしたものだけ使えます",400);const sid=id(),ts=now(),expiresAt=ts+STORY_LIFETIME_MS;await run(stmt(env.DB_SOCIAL,"INSERT INTO stories(id,author_id,body,media_json,expires_at,created_at,payload) VALUES(?,?,?,?,?,?,?)",sid,u.id,String(b.text||"").slice(0,2000),JSON.stringify(b.img?[b.img]:[]),expiresAt,ts,"{}"));return json({id:sid,uid:u.id,text:b.text||"",img:b.img||"",ts,expiresAt,mine:true},201);}
 x=p.match(/^\/stories\/([^/]+)$/);
 if(x&&m==="DELETE"){
  const storyNow=now(),storyCutoff=storyNow-STORY_LIFETIME_MS;
  const story=await first(stmt(env.DB_SOCIAL,"SELECT author_id,media_json FROM stories WHERE id=? AND created_at>? AND (expires_at IS NULL OR expires_at>?)",x[1],storyCutoff,storyNow));
  if(!story)return bad("ストーリーが見つかりません",404);
  if(story.author_id!==u.id&&!isSuperAdmin(u))return bad("削除権限がありません",403); // [2026-12-15] スーパー管理者も可
  await run(stmt(env.DB_LIKES,"DELETE FROM story_reactions WHERE story_id=?",x[1]));
  await run(stmt(env.DB_SOCIAL,"DELETE FROM stories WHERE id=?",x[1]));
  await deleteCloudinaryMediaAfterContentRemoval(env,story.media_json,"story-delete");
  return json({ok:true});
 }
 x=p.match(/^\/stories\/([^/]+)\/react$/);
 if(x&&m==="PUT"){
  const b=await body(request),emoji=String(b.emoji||"❤️");
  const choices=new Set(["❤️","😂","😮","🔥","👏"]);
  if(!choices.has(emoji))return bad("このリアクションは利用できません",400);
  const storyNow=now(),storyCutoff=storyNow-STORY_LIFETIME_MS;
  const story=await first(stmt(env.DB_SOCIAL,"SELECT author_id FROM stories WHERE id=? AND created_at>? AND (expires_at IS NULL OR expires_at>?)",x[1],storyCutoff,storyNow));
  if(!story)return bad("ストーリーが見つかりません",404);
  if(String(story.author_id)===String(u.id))return bad("自分のストーリーにはリアクションできません",403);
  const existing=await first(stmt(env.DB_LIKES,"SELECT reaction FROM story_reactions WHERE user_id=? AND story_id=?",u.id,x[1]));
  if(existing&&String(existing.reaction)===emoji){
   await run(stmt(env.DB_LIKES,"DELETE FROM story_reactions WHERE user_id=? AND story_id=?",u.id,x[1]));
  }else{
   await run(stmt(env.DB_LIKES,"INSERT INTO story_reactions(user_id,story_id,reaction,created_at) VALUES(?,?,?,?) ON CONFLICT(user_id,story_id) DO UPDATE SET reaction=excluded.reaction,created_at=excluded.created_at",u.id,x[1],emoji,now()));
   if(!existing)await notify(env,story.author_id,u.id,"like",u.name+"さんがあなたのストーリーにリアクションしました",{storyId:x[1],handle:u.handle},ctx,u);
  }
  const rows=await all(stmt(env.DB_LIKES,"SELECT user_id,reaction FROM story_reactions WHERE story_id=?",x[1]));
  const reactions={};
  for(const row of rows){
   const key=String(row.reaction||"❤️");
   if(!Array.isArray(reactions[key]))reactions[key]=[];
   reactions[key].push(String(row.user_id));
  }
  return json({ok:true,reactions});
 }
 if(p==="/conversations"&&m==="GET"){
  const direct=await all(stmt(env.DB_DM,"SELECT c.*, (SELECT dm.body FROM direct_messages dm WHERE dm.conversation_id=c.id AND dm.deleted_at IS NULL ORDER BY dm.created_at DESC,dm.id DESC LIMIT 1) AS last_message_body, (SELECT dm.media_json FROM direct_messages dm WHERE dm.conversation_id=c.id AND dm.deleted_at IS NULL ORDER BY dm.created_at DESC,dm.id DESC LIMIT 1) AS last_message_media_json, (SELECT COUNT(*) FROM direct_messages dm WHERE dm.conversation_id=c.id AND dm.sender_id<>? AND dm.deleted_at IS NULL AND dm.created_at>COALESCE(p.last_read_at,0)) AS unread_count,p.last_read_at AS last_read_at FROM direct_conversations c JOIN direct_participants p ON p.conversation_id=c.id WHERE p.user_id=? ORDER BY c.updated_at DESC,c.id DESC",u.id,u.id));
  const groups=await all(stmt(env.DB_GROUP,"SELECT g.*,(SELECT gm.body FROM group_messages gm WHERE gm.group_id=g.id AND gm.deleted_at IS NULL ORDER BY gm.created_at DESC,gm.id DESC LIMIT 1) AS last_message_body,(SELECT gm.media_json FROM group_messages gm WHERE gm.group_id=g.id AND gm.deleted_at IS NULL ORDER BY gm.created_at DESC,gm.id DESC LIMIT 1) AS last_message_media_json,(SELECT COUNT(*) FROM group_messages gm WHERE gm.group_id=g.id AND gm.sender_id<>? AND gm.deleted_at IS NULL AND json_extract(gm.payload,'$.systemEvent') IS NULL AND gm.created_at>COALESCE(m.last_read_at,0)) AS unread_count,m.last_read_at AS last_read_at,COALESCE((SELECT muted FROM group_member_settings ms WHERE ms.group_id=g.id AND ms.user_id=m.user_id),0) AS muted FROM group_conversations g JOIN group_members m ON m.group_id=g.id WHERE m.user_id=? AND m.left_at IS NULL ORDER BY g.updated_at DESC",u.id,u.id));
  let peers=[];
  if(direct.length){
   const marks=direct.map(()=>"?").join(",");
   peers=await all(stmt(env.DB_DM,"SELECT conversation_id,user_id FROM direct_participants WHERE conversation_id IN ("+marks+") AND user_id<>?",...direct.map(row=>row.id),u.id));
  }
  const peerByConversation=new Map(peers.map(row=>[String(row.conversation_id),String(row.user_id)]));
  const profiles=await getSupabaseProfiles(env,u._accessToken,peers.map(row=>row.user_id));
  const directItems=direct.map(row=>{
   const peerId=peerByConversation.get(String(row.id)),profileRow=peerId?profiles.get(peerId):null,person=profileRow?profileFromRow(profileRow):null;
   let media=[];try{media=JSON.parse(row.last_message_media_json||"[]")}catch{}
   const last=String(row.last_message_body||"").trim()||mediaPreview(media);
   return{id:row.id,name:person?.name||"チャット",handle:person?.handle||"",avatar:person?.avatar||"",bio:person?.bio||"",last,unread:Number(row.unread_count||0),lastReadAt:Number(row.last_read_at||0),group:false,ts:row.updated_at};
  });
  const groupItems=groups.map(row=>{
   let media=[],settings={};try{media=JSON.parse(row.last_message_media_json||"[]")}catch{}try{settings=JSON.parse(row.settings_json||"{}")}catch{}
   const last=String(row.last_message_body||"").trim()||mediaPreview(media);
   return{id:row.id,name:row.title,group:true,avatar:row.avatar_url||"",description:String(settings.description||""),last,unread:Number(row.unread_count||0),lastReadAt:Number(row.last_read_at||0),muted:Number(row.muted)===1,ts:row.updated_at};
  });
  return json([...directItems,...groupItems].sort((a,b)=>(b.ts||0)-(a.ts||0)));
 }
 x=p.match(/^\/groups\/([^/]+)$/);
 if(x&&m==="GET"){
  const group=await first(stmt(env.DB_GROUP,"SELECT g.*,m.role AS viewer_role,COALESCE(ms.muted,0) AS muted FROM group_conversations g JOIN group_members m ON m.group_id=g.id LEFT JOIN group_member_settings ms ON ms.group_id=g.id AND ms.user_id=m.user_id WHERE g.id=? AND m.user_id=? AND m.left_at IS NULL",x[1],u.id));
  if(!group)return bad("グループに参加していません",403);
  const members=await all(stmt(env.DB_GROUP,"SELECT user_id,role,joined_at FROM group_members WHERE group_id=? AND left_at IS NULL ORDER BY joined_at ASC,user_id ASC",x[1]));
  const profiles=await getSupabaseProfiles(env,u._accessToken,members.map(row=>row.user_id));
  let settings={};try{settings=JSON.parse(group.settings_json||"{}")}catch{}
  return json({id:group.id,name:group.title,description:String(settings.description||""),avatar:group.avatar_url||"",muted:Number(group.muted)===1,group:true,createdBy:group.created_by,role:String(group.viewer_role||"member"),participants:members.map(row=>row.user_id),members:members.map(row=>{const profile=profiles.get(String(row.user_id)),person=profile?profileFromRow(profile):null;return{id:row.user_id,name:person?.name||"ユーザー",handle:person?.handle||"",avatar:person?.avatar||"",role:String(row.role||"member"),joinedAt:row.joined_at||null};})});
 }
 if(p==="/conversations/group"&&m==="POST"){
  const b=await body(request);
  if(!Array.isArray(b.handles))return bad("招待メンバーの形式が正しくありません",400);
  const handles=b.handles;
  // Match the existing group-member endpoint and reject oversized input before
  // performing any Supabase lookups or D1 writes. Count raw input as well as
  // deduplicated members so duplicate handles cannot amplify server work.
  if(handles.length>50)return bad("グループに招待できるメンバーは50人までです",400);
  const memberIds=[];
  for(const handle of handles){
   const resolved=await resolveUserId(env,handle,u._accessToken);
   if(!resolved||resolved===u.id||memberIds.includes(resolved))continue;
   // Keep block semantics consistent with POST /groups/:id/members. The
   // blocked() lookup checks both directions, so either user's block is final.
   if(env.DB_SOCIAL&&await blocked(env,u.id,resolved))return bad("ブロック関係にあるユーザーはグループに追加できません",403);
   memberIds.push(resolved);
  }
  if(!memberIds.length)return bad("グループに追加するメンバーを選んでください");
  const avatar=String(b.avatarUrl||"").trim().slice(0,1000);
  if(avatar){try{if(new URL(avatar).protocol!=="https:")return bad("グループ画像はHTTPS URLを指定してください");}catch{return bad("グループ画像URLが正しくありません");}}
  const gid=id(),ts=now(),title=String(b.name||"グループ").trim().slice(0,40)||"グループ";
  await run(stmt(env.DB_GROUP,"INSERT INTO group_conversations(id,title,created_by,avatar_url,created_at,updated_at) VALUES(?,?,?,?,?,?)",gid,title,u.id,avatar,ts,ts));
  await run(stmt(env.DB_GROUP,"INSERT INTO group_members(group_id,user_id,role,joined_at) VALUES(?,?,?,?)",gid,u.id,"member",ts));
  for(const member of memberIds)await run(stmt(env.DB_GROUP,"INSERT OR IGNORE INTO group_members(group_id,user_id,role,joined_at) VALUES(?,?,?,?)",gid,member,"member",ts));
  await appendGroupSystemEvent(env,gid,u.id,{type:"group_created",actorName:u.name,text:u.name+"さんがグループを作成しました"});
  const profiles=await getSupabaseProfiles(env,u._accessToken,memberIds);
  for(const member of memberIds){const row=profiles.get(String(member)),person=row?profileFromRow(row):null,name=person?.name||"ユーザー";await appendGroupSystemEvent(env,gid,member,{type:"member_joined",actorName:name,targetId:member,targetName:name,text:name+"さんがグループに参加しました"});}
  return json({id:gid,name:title,avatar,group:true,participants:[u.id,...memberIds]},201);
 }
 x=p.match(/^\/groups\/([^/]+)\/members$/);
 if(x&&m==="POST"){
  const groupId=x[1];
  const actor=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",groupId,u.id));
  if(!actor)return bad("グループに参加していません",403);
  const b=await body(request),identifiers=[...(Array.isArray(b.userIds)?b.userIds:[]),...(Array.isArray(b.handles)?b.handles:[])].slice(0,50),memberIds=[];
  for(const identifier of identifiers){
   const target=await resolveUserId(env,identifier,u._accessToken);
   if(!target||target===u.id||memberIds.includes(target))continue;
   if(env.DB_SOCIAL&&(await blocked(env,u.id,target)||await blocked(env,target,u.id)))continue;
   memberIds.push(target);
  }
  if(!memberIds.length)return bad("追加できるユーザーを選んでください");
  const added=[];
  for(const target of memberIds){
   const active=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",groupId,target));
   if(active)continue;
   await run(stmt(env.DB_GROUP,"INSERT INTO group_members(group_id,user_id,role,joined_at,left_at) VALUES(?,?,?,?,NULL) ON CONFLICT(group_id,user_id) DO UPDATE SET role='member',joined_at=excluded.joined_at,left_at=NULL",groupId,target,"member",now()));
   added.push(target);
  }
  const profiles=await getSupabaseProfiles(env,u._accessToken,added);
  for(const target of added){
   const row=profiles.get(String(target)),person=row?profileFromRow(row):null,name=person?.name||"ユーザー";
   await appendGroupSystemEvent(env,groupId,u.id,{
    type:"member_added",actorName:u.name,targetId:target,targetName:name,
    text:u.name+"さんが"+name+"さんをグループに追加しました"
   });
  }
  if(!added.length){const recipients=await all(stmt(env.DB_GROUP,"SELECT user_id FROM group_members WHERE group_id=? AND left_at IS NULL",groupId));for(const row of recipients)await broadcast(env,row.user_id,{type:"group_membership",groupId});}
  return json({ok:true,added,alreadyMember:memberIds.filter(target=>!added.includes(target))},201);
 }
 x=p.match(/^\/groups\/([^/]+)\/members\/([^/]+)$/);
 if(x&&m==="DELETE"){
  const groupId=x[1],targetId=decodeURIComponent(x[2]);
  if(targetId===u.id)return bad("自分が退出する場合はグループから退出を選んでください",400);
  const actor=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",groupId,u.id));
  if(!actor)return bad("グループに参加していません",403);
  const target=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",groupId,targetId));
  if(!target)return bad("このユーザーはグループに参加していません",404);
  const targetProfiles=await getSupabaseProfiles(env,u._accessToken,[targetId]),targetRow=targetProfiles.get(String(targetId)),targetProfile=targetRow?profileFromRow(targetRow):null,targetName=targetProfile?.name||"ユーザー";
  await run(stmt(env.DB_GROUP,"UPDATE group_members SET left_at=? WHERE group_id=? AND user_id=? AND left_at IS NULL",now(),groupId,targetId));
  await appendGroupSystemEvent(env,groupId,u.id,{type:"member_removed",actorName:u.name,targetId,targetName,text:u.name+"さんが"+targetName+"さんをグループから削除しました"});
  await broadcast(env,targetId,{type:"group_removed",groupId,removedBy:u.id});
  return json({ok:true,removed:targetId});
 }
 x=p.match(/^\/groups\/([^/]+)\/settings$/);
 if(x&&m==="PATCH"){
  const member=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id));
  if(!member)return bad("グループに参加していません",403);
  const b=await body(request),muted=b.muted===true||b.muted===1;
  await run(stmt(env.DB_GROUP,"INSERT INTO group_member_settings(group_id,user_id,muted,updated_at) VALUES(?,?,?,?) ON CONFLICT(group_id,user_id) DO UPDATE SET muted=excluded.muted,updated_at=excluded.updated_at",x[1],u.id,muted?1:0,now()));
  return json({ok:true,muted});
 }
 x=p.match(/^\/groups\/([^/]+)\/pins$/);
 if(x&&m==="GET"){
  const member=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id));
  if(!member)return bad("グループに参加していません",403);
  const rows=await all(stmt(env.DB_GROUP,"SELECT p.message_id,p.pinned_by,p.created_at,m.sender_id,m.body,m.media_json,m.created_at AS message_created_at FROM group_pins p JOIN group_messages m ON m.id=p.message_id WHERE p.group_id=? AND m.deleted_at IS NULL ORDER BY p.created_at DESC LIMIT 50",x[1]));
  const ids=[...new Set(rows.flatMap(row=>[row.sender_id,row.pinned_by]))];
  const profiles=await getSupabaseProfiles(env,u._accessToken,ids);
  return json({items:rows.map(row=>{const sender=profiles.get(String(row.sender_id)),person=sender?profileFromRow(sender):null;let media=[];try{media=JSON.parse(row.media_json||"[]")}catch{}return{id:row.message_id,text:row.body,media,img:mediaUrl(media[0])||"",senderId:row.sender_id,name:person?.name||"ユーザー",handle:person?.handle||"",avatar:person?.avatar||"",pinnedBy:row.pinned_by,createdAt:row.created_at,messageCreatedAt:row.message_created_at};})});
 }
 if(x&&m==="POST"){
  const member=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id));
  if(!member)return bad("グループに参加していません",403);
  const b=await body(request),messageId=String(b.messageId||"");
  if(!messageId)return bad("固定するメッセージを指定してください");
  const message=await first(stmt(env.DB_GROUP,"SELECT id FROM group_messages WHERE id=? AND group_id=? AND deleted_at IS NULL",messageId,x[1]));
  if(!message)return bad("メッセージが見つかりません",404);
  await run(stmt(env.DB_GROUP,"INSERT INTO group_pins(group_id,message_id,pinned_by,created_at) VALUES(?,?,?,?) ON CONFLICT(group_id,message_id) DO NOTHING",x[1],messageId,u.id,now()));
  const recipients=await all(stmt(env.DB_GROUP,"SELECT user_id FROM group_members WHERE group_id=? AND left_at IS NULL",x[1]));
  for(const row of recipients)await broadcast(env,row.user_id,{type:"group_pins",groupId:x[1]});
  return json({ok:true});
 }
 x=p.match(/^\/groups\/([^/]+)\/pins\/([^/]+)$/);
 if(x&&m==="DELETE"){
  const member=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id));
  if(!member)return bad("グループに参加していません",403);
  await run(stmt(env.DB_GROUP,"DELETE FROM group_pins WHERE group_id=? AND message_id=?",x[1],x[2]));
  return json({ok:true});
 }
 x=p.match(/^\/groups\/([^/]+)\/search$/);
 if(x&&m==="GET"){
  const member=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id));
  if(!member)return bad("グループに参加していません",403);
  const query=String(url.searchParams.get("q")||"").trim().slice(0,100);
  if(!query)return bad("検索語を入力してください");
  const rows=await all(stmt(env.DB_GROUP,"SELECT m.*,(SELECT MAX(rr.read_at) FROM group_read_receipts rr WHERE rr.message_id=m.id AND rr.user_id<>?) AS read_at,EXISTS(SELECT 1 FROM group_pins gp WHERE gp.group_id=m.group_id AND gp.message_id=m.id) AS pinned FROM group_messages m WHERE m.group_id=? AND m.deleted_at IS NULL AND m.body LIKE ? ORDER BY m.created_at DESC,m.id DESC LIMIT 50",u.id,x[1],"%"+query+"%"));
  const profiles=await getSupabaseProfiles(env,u._accessToken,rows.map(row=>row.sender_id));
  const items=rows.reverse().map(row=>{const profile=profiles.get(String(row.sender_id)),person=profile?profileFromRow(profile):null;let media=[];try{media=JSON.parse(row.media_json||"[]")}catch{}return{id:row.id,uid:row.sender_id,mine:row.sender_id===u.id,name:person?.name||(row.sender_id===u.id?u.name:"ユーザー"),handle:person?.handle||"",avatar:person?.avatar||"",text:row.body,media,img:mediaUrl(media[0])||"",ts:row.created_at,edited:!!row.edited_at,readAt:row.read_at||null,pinned:!!row.pinned};});
  return json({items,next:null});
 }
 x=p.match(/^\/groups\/([^/]+)\/invites$/);
 if(x&&m==="POST"){
  const groupId=x[1];
  if(!env.DB_GROUP||!env.DB_DM||!env.DB_SOCIAL)return bad("グループ招待サービスに接続できません。",503);
  const actor=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",groupId,u.id));
  if(!actor)return bad("グループに参加していません",403);
  const b=await body(request),handles=Array.isArray(b.handles)?b.handles.slice(0,50):[],targets=[];
  const note=String(b.message||"").trim().slice(0,300)||"一緒に話しませんか？グループに招待します。";
  for(const handle of handles){const target=await resolveUserId(env,handle,u._accessToken);if(target&&target!==u.id&&!targets.includes(target)&&!(await blocked(env,u.id,target)||await blocked(env,target,u.id)))targets.push(target);}
  if(!targets.length)return bad("招待するユーザーを選んでください");
  const group=await first(stmt(env.DB_GROUP,"SELECT title,avatar_url FROM group_conversations WHERE id=?",groupId));
  if(!group)return bad("グループが見つかりません",404);
  const invited=[],alreadyMember=[],alreadyInvited=[],notFollowing=[];
  const followingIds=await getSupabaseFollowingIds(env,u._accessToken,u.id);
  for(const target of targets){
   if(!followingIds.has(String(target))){notFollowing.push(target);continue;}
   const active=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",groupId,target));
   if(active){alreadyMember.push(target);continue;}

   // Reuse an earlier pending record when delivery was interrupted after the invite row was saved.
   let pending=await first(stmt(env.DB_GROUP,"SELECT id,created_at,conversation_id,message_id FROM group_invites WHERE group_id=? AND invitee_id=? AND status='pending' LIMIT 1",groupId,target));
   let inviteId=String(pending?.id||id()),conversationId=String(pending?.conversation_id||""),messageId="";
   if(pending?.message_id&&pending?.conversation_id){
    const delivered=await first(stmt(env.DB_DM,"SELECT id FROM direct_messages WHERE id=? AND conversation_id=?",pending.message_id,pending.conversation_id));
    if(delivered){alreadyInvited.push(target);continue;}
   }
   let stage="invite_record";
   try{
    if(!pending){
     const inserted=await first(stmt(env.DB_GROUP,"INSERT INTO group_invites(id,group_id,inviter_id,invitee_id,status,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(group_id,invitee_id) WHERE status='pending' DO NOTHING RETURNING id",inviteId,groupId,u.id,target,"pending",now()));
     if(inserted){
      pending={id:inserted.id,created_at:now(),conversation_id:null,message_id:null};
      inviteId=String(inserted.id);
     }else{
      pending=await first(stmt(env.DB_GROUP,"SELECT id,created_at,conversation_id,message_id FROM group_invites WHERE group_id=? AND invitee_id=? AND status='pending' LIMIT 1",groupId,target));
      if(!pending)throw new Error("招待レコードを確認できませんでした");
      inviteId=String(pending.id);
      if(pending.message_id&&pending.conversation_id){
       const delivered=await first(stmt(env.DB_DM,"SELECT id FROM direct_messages WHERE id=? AND conversation_id=?",pending.message_id,pending.conversation_id));
       if(delivered){alreadyInvited.push(target);continue;}
      }
      conversationId=String(pending.conversation_id||"");
     }
    }

    stage="conversation_lookup";
    if(conversationId){
     const valid=await first(stmt(env.DB_DM,"SELECT c.id FROM direct_conversations c JOIN direct_participants me ON me.conversation_id=c.id JOIN direct_participants peer ON peer.conversation_id=c.id WHERE c.id=? AND me.user_id=? AND peer.user_id=? AND c.kind='direct' LIMIT 1",conversationId,u.id,target));
     if(!valid)conversationId="";
    }
    if(!conversationId){
     const existing=await first(stmt(env.DB_DM,"SELECT c.id FROM direct_conversations c JOIN direct_participants me ON me.conversation_id=c.id JOIN direct_participants peer ON peer.conversation_id=c.id WHERE me.user_id=? AND peer.user_id=? AND c.kind='direct' ORDER BY c.updated_at DESC,c.created_at DESC LIMIT 1",u.id,target));
     conversationId=String(existing?.id||"");
    }
    if(!conversationId){
     const ensured=await ensureDirectConversation(env,u.id,target,now());
     conversationId=ensured.id;
    }

    stage="participants";
    await run(stmt(env.DB_DM,"INSERT OR IGNORE INTO direct_participants(conversation_id,user_id,joined_at) VALUES(?,?,?)",conversationId,u.id,now()));
    await run(stmt(env.DB_DM,"INSERT OR IGNORE INTO direct_participants(conversation_id,user_id,joined_at) VALUES(?,?,?)",conversationId,target,now()));

    stage="message";
    messageId=id();
    const createdAt=now();
    const groupInvite={id:inviteId,groupId,groupName:String(group.title||"グループ"),groupAvatar:String(group.avatar_url||""),inviterId:u.id,inviterName:u.name,inviterHandle:u.handle,inviterAvatar:u.avatar||"",message:note,status:"pending",createdAt};
    await run(stmt(env.DB_DM,"INSERT INTO direct_messages(id,conversation_id,sender_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",messageId,conversationId,u.id,note,"[]",null,JSON.stringify({groupInvite}),createdAt));

    stage="conversation_update";
    await run(stmt(env.DB_DM,"UPDATE direct_conversations SET updated_at=? WHERE id=?",createdAt,conversationId));
    stage="invite_link";
    const linked=await run(stmt(env.DB_GROUP,"UPDATE group_invites SET conversation_id=?,message_id=? WHERE id=? AND status='pending'",conversationId,messageId,inviteId));
    if(linked?.meta&&Number(linked.meta.changes)===0)throw new Error("招待DMを招待レコードに紐付けできませんでした");
   }catch(error){
    console.error("[group-invite] DM delivery failed",{stage,groupId,inviteId,error:String(error?.message||error)});
    return bad("招待DMを保存できませんでした。未配達の招待は再送できます。",503);
   }

   invited.push(target);
   try{
    await notify(env,target,u.id,"dm",u.name+"さんから「"+String(group.title||"グループ")+"」への招待がDMで届きました",{conversationId,group:true,groupId,groupInviteId:inviteId,handle:u.handle},ctx,u);
   }catch(error){
    console.error("[group-invite] notification failed after DM delivery",{groupId,inviteId,error:String(error?.message||error)});
   }
   try{
    await broadcast(env,target,{type:"message",conversationId,message:{id:messageId,text:note,ts:now(),senderId:u.id,name:u.name,handle:u.handle,avatar:u.avatar||"",groupInvite:{id:inviteId,groupId,groupName:String(group.title||"グループ"),groupAvatar:String(group.avatar_url||""),inviterId:u.id,inviterName:u.name,message:note,status:"pending"}}});
    await broadcast(env,target,{type:"group_invite",inviteId,groupId,conversationId});
   }catch(error){
    console.error("[group-invite] realtime broadcast failed after DM delivery",{groupId,inviteId,error:String(error?.message||error)});
   }
  }
  return json({ok:true,invited,alreadyMember,alreadyInvited,notFollowing},201);
 }
 if(p==="/group-invites"&&m==="GET"){
  const rows=await all(stmt(env.DB_GROUP,"SELECT i.id,i.group_id,i.inviter_id,i.created_at,g.title AS group_name,g.avatar_url FROM group_invites i JOIN group_conversations g ON g.id=i.group_id WHERE i.invitee_id=? AND i.status='pending' ORDER BY i.created_at DESC LIMIT 50",u.id));
  const profiles=await getSupabaseProfiles(env,u._accessToken,rows.map(row=>row.inviter_id));
  return json({items:rows.map(row=>{const profile=profiles.get(String(row.inviter_id)),person=profile?profileFromRow(profile):null;return{id:row.id,groupId:row.group_id,groupName:row.group_name,groupAvatar:row.avatar_url||"",inviterId:row.inviter_id,inviterName:person?.name||"ユーザー",inviterHandle:person?.handle||"",inviterAvatar:person?.avatar||"",createdAt:row.created_at};})});
 }
 x=p.match(/^\/group-invites\/([^/]+)$/);
 if(x&&m==="POST"){
  const invite=env.DB_DM
   ?await first(stmt(env.DB_GROUP,"SELECT i.id,i.group_id,i.inviter_id,i.invitee_id,i.status,i.conversation_id,g.title AS group_name FROM group_invites i JOIN group_conversations g ON g.id=i.group_id WHERE i.id=? AND i.invitee_id=?",x[1],u.id))
   :await first(stmt(env.DB_GROUP,"SELECT id,group_id,status FROM group_invites WHERE id=? AND invitee_id=?",x[1],u.id));
  if(!invite||invite.status!=="pending")return bad("この招待は見つからないか、すでに処理されています",404);
  const b=await body(request),action=String(b.action||"");
  if(!["accept","decline"].includes(action))return bad("招待への操作が正しくありません");
  const ts=now(),nextStatus=action==="accept"?"accepted":"declined";
  if(env.DB_DM){
   const changed=await first(stmt(env.DB_GROUP,"UPDATE group_invites SET status=?,responded_at=? WHERE id=? AND invitee_id=? AND status='pending' RETURNING id",nextStatus,ts,x[1],u.id));
   if(!changed)return bad("この招待はすでに処理されています",409);
  }else{
   await run(stmt(env.DB_GROUP,"UPDATE group_invites SET status=?,responded_at=? WHERE id=? AND invitee_id=? AND status='pending'",nextStatus,ts,x[1],u.id));
  }
  if(action==="accept"){
   await run(stmt(env.DB_GROUP,"INSERT INTO group_members(group_id,user_id,role,joined_at,left_at) VALUES(?,?, 'member',?,NULL) ON CONFLICT(group_id,user_id) DO UPDATE SET role='member',joined_at=excluded.joined_at,left_at=NULL",invite.group_id,u.id,ts));
   await appendGroupSystemEvent(env,invite.group_id,u.id,{type:"member_joined",actorName:u.name,targetId:u.id,targetName:u.name,text:u.name+"さんがグループに参加しました"});
  }else{
   const recipients=await all(stmt(env.DB_GROUP,"SELECT user_id FROM group_members WHERE group_id=? AND left_at IS NULL",invite.group_id));
   for(const row of recipients)await broadcast(env,row.user_id,{type:"group_membership",groupId:invite.group_id});
  }
  if(env.DB_DM&&invite.conversation_id){
   const responseId=id(),responseText=action==="accept"?"「"+String(invite.group_name||"グループ")+"」への招待を承認しました。":"「"+String(invite.group_name||"グループ")+"」への招待を辞退しました。";
   const groupInviteResponse={id:invite.id,groupId:invite.group_id,groupName:String(invite.group_name||"グループ"),action,status:nextStatus};
   await run(stmt(env.DB_DM,"INSERT INTO direct_messages(id,conversation_id,sender_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",responseId,invite.conversation_id,u.id,responseText,"[]",null,JSON.stringify({groupInviteResponse}),ts));
   await run(stmt(env.DB_DM,"UPDATE direct_conversations SET updated_at=? WHERE id=?",ts,invite.conversation_id));
   await notify(env,invite.inviter_id,u.id,"dm",u.name+"さんが「"+String(invite.group_name||"グループ")+"」への招待を"+(action==="accept"?"承認しました":"辞退しました"),{conversationId:invite.conversation_id,group:true,groupId:invite.group_id,groupInviteId:invite.id,handle:u.handle},ctx,u);
   await broadcast(env,invite.inviter_id,{type:"message",conversationId:invite.conversation_id,message:{id:responseId,text:responseText,ts,senderId:u.id,name:u.name,handle:u.handle,avatar:u.avatar||"",groupInviteResponse}});
  }
  return json({ok:true,accepted:action==="accept",status:nextStatus,groupId:invite.group_id});
 }
 x=p.match(/^\/community-invites\/([^/]+)$/);
 if(x&&m==="POST"){
  const invite=await first(stmt(env.DB_COMMUNITY,"SELECT i.id,i.community_id,i.inviter_id,i.invitee_id,i.status,i.conversation_id,c.name AS community_name FROM community_member_invites i JOIN communities c ON c.id=i.community_id WHERE i.id=? AND i.invitee_id=?",x[1],u.id));
  if(!invite||invite.status!=="pending")return bad("この招待は見つからないか、すでに処理されています",404);
  const b=await body(request),action=String(b.action||"");
  if(!["accept","decline"].includes(action))return bad("招待への操作が正しくありません");
  const ts=now();
  if(action==="accept"){
   if(await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_bans WHERE community_id=? AND user_id=?",invite.community_id,u.id)))return bad("このコミュニティには参加できません",403);
   const currentMember=await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_members WHERE community_id=? AND user_id=?",invite.community_id,u.id));
   const defaultRole=await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_roles WHERE community_id=? AND is_default=1",invite.community_id));
   const changed=await first(stmt(env.DB_COMMUNITY,"UPDATE community_member_invites SET status='accepted',responded_at=? WHERE id=? AND invitee_id=? AND status='pending' RETURNING id",ts,x[1],u.id));
   if(!changed)return bad("この招待はすでに処理されています",409);
   if(!currentMember){
    await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_members(community_id,user_id,role_id,joined_at) VALUES(?,?,?,?)",invite.community_id,u.id,defaultRole?.id||null,ts));
    await appendCommunitySystemEvent(env,invite.community_id,u.id,{type:"member_joined",actorName:u.name,targetId:u.id,targetName:u.name,text:u.name+"さんがコミュニティに参加しました"});
    await appendCommunityWelcomeMessage(env,invite.community_id,u.id);
   }
  }else{
   const changed=await first(stmt(env.DB_COMMUNITY,"UPDATE community_member_invites SET status='declined',responded_at=? WHERE id=? AND invitee_id=? AND status='pending' RETURNING id",ts,x[1],u.id));
   if(!changed)return bad("この招待はすでに処理されています",409);
  }
  const nextStatus=action==="accept"?"accepted":"declined",responseId=id(),responseText=action==="accept"?"「"+String(invite.community_name||"コミュニティ")+"」への招待を承認しました。":"「"+String(invite.community_name||"コミュニティ")+"」への招待を辞退しました。";
  if(env.DB_DM&&invite.conversation_id){
   const communityInviteResponse={id:invite.id,communityId:invite.community_id,communityName:String(invite.community_name||"コミュニティ"),action,status:nextStatus};
   await run(stmt(env.DB_DM,"INSERT INTO direct_messages(id,conversation_id,sender_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",responseId,invite.conversation_id,u.id,responseText,"[]",null,JSON.stringify({communityInviteResponse}),ts));
   await run(stmt(env.DB_DM,"UPDATE direct_conversations SET updated_at=? WHERE id=?",ts,invite.conversation_id));
   await notify(env,invite.inviter_id,u.id,"dm",u.name+"さんが「"+String(invite.community_name||"コミュニティ")+"」への招待を"+(action==="accept"?"承認しました":"辞退しました"),{conversationId:invite.conversation_id,community:true,communityId:invite.community_id,communityInviteId:invite.id,handle:u.handle},ctx,u);
   await broadcast(env,invite.inviter_id,{type:"message",conversationId:invite.conversation_id,message:{id:responseId,text:responseText,ts,senderId:u.id,name:u.name,handle:u.handle,avatar:u.avatar||"",communityInviteResponse}});
  }
  return json({ok:true,accepted:action==="accept",status:nextStatus,communityId:invite.community_id});
 }
 x=p.match(/^\/groups\/([^/]+)$/);
 if(x&&m==="PATCH"){
  const b=await body(request),member=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id));
  if(!member)return bad("グループに参加していません",403);
  const current=await first(stmt(env.DB_GROUP,"SELECT title,avatar_url,settings_json FROM group_conversations WHERE id=?",x[1]));
  if(!current)return bad("グループが見つかりません",404);
  const title=b.name!==undefined?String(b.name||"").trim().slice(0,40):current.title;
  if(!title)return bad("グループ名を入力してください");
  let avatar=current.avatar_url||"";
  if(b.avatarUrl!==undefined){
   const value=String(b.avatarUrl||"").trim().slice(0,1000);
   if(value){try{const parsed=new URL(value);if(parsed.protocol!=="https:")return bad("グループ画像はHTTPS URLを指定してください");}catch{return bad("グループ画像URLが正しくありません");}}
   avatar=value;
  }
  let settings={};try{settings=JSON.parse(current.settings_json||"{}")}catch{}
  if(b.description!==undefined)settings.description=String(b.description||"").trim().slice(0,160);
  const oldTitle=String(current.title||""),oldAvatar=String(current.avatar_url||"");
  await run(stmt(env.DB_GROUP,"UPDATE group_conversations SET title=?,avatar_url=?,settings_json=?,updated_at=? WHERE id=?",title,avatar,JSON.stringify(settings),now(),x[1]));
  if(title!==oldTitle)await appendGroupSystemEvent(env,x[1],u.id,{type:"group_renamed",actorName:u.name,oldName:oldTitle,newName:title,text:u.name+"さんがグループ名を「"+oldTitle+"」から「"+title+"」に変更しました"});
  if(avatar!==oldAvatar)await appendGroupSystemEvent(env,x[1],u.id,{type:"group_avatar_changed",actorName:u.name,text:u.name+"さんがグループ画像を変更しました"});
  if(title===oldTitle&&avatar===oldAvatar){const recipients=await all(stmt(env.DB_GROUP,"SELECT user_id FROM group_members WHERE group_id=? AND left_at IS NULL",x[1]));for(const row of recipients)await broadcast(env,row.user_id,{type:"group_membership",groupId:x[1]});}
  return json({ok:true,id:x[1],name:title,avatar,description:String(settings.description||"")});
 }
 if(x&&m==="DELETE"){
  const groupId=x[1],member=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",groupId,u.id));
  if(!member)return bad("グループに参加していません",403);
  await run(stmt(env.DB_GROUP,"UPDATE group_members SET left_at=? WHERE group_id=? AND user_id=? AND left_at IS NULL",now(),groupId,u.id));
  await appendGroupSystemEvent(env,groupId,u.id,{type:"member_left",actorName:u.name,targetId:u.id,targetName:u.name,text:u.name+"さんがグループから退出しました"});
  await broadcast(env,u.id,{type:"group_membership",groupId});
  return json({ok:true});
 }
 if(p==="/conversations"&&m==="POST"){
  const b=await body(request),other=await resolveUserId(env,b.userId||b.handle||"",u._accessToken);
  if(!other)return bad("相手ユーザーが見つかりません",404);
  if(other===u.id)return bad("自分自身とのDMは作成できません",400);
  if(!env.DB_SOCIAL)return bad("ブロック情報データベースに接続できません",503);
  if(await blocked(env,u.id,other))return bad("ブロック関係があるためDMを開始できません",403);
  const otherProfileRow=await getSupabaseProfile(env,u._accessToken,other);
  if(!otherProfileRow)return bad("相手ユーザーのプロフィールが見つかりません",404);
  const otherProfile=profileFromRow(otherProfileRow),ts=now();
  const conversation=await ensureDirectConversation(env,u.id,other,ts);
  return json({id:conversation.id,name:otherProfile.name,handle:otherProfile.handle,avatar:otherProfile.avatar,group:false,...(conversation.created?{}:{existing:true})},conversation.created?201:200);
 }
  x=p.match(/^\/conversations\/([^/]+)\/search$/);
  if(x&&m==="GET"){
   const conversationId=x[1],member=await first(stmt(env.DB_DM,"SELECT 1 FROM direct_participants WHERE conversation_id=? AND user_id=?",conversationId,u.id));
   if(!member)return bad("会話に参加していません",403);
   const query=String(url.searchParams.get("q")||"").trim().slice(0,100);if(!query)return json({items:[],next:null});
   const rows=await all(stmt(env.DB_DM,"SELECT * FROM direct_messages WHERE conversation_id=? AND deleted_at IS NULL AND body LIKE ? ORDER BY created_at DESC,id DESC LIMIT 50",conversationId,"%"+query+"%"));
   const visible=[];for(const row of rows)if(!await blocked(env,u.id,String(row.sender_id)))visible.push(row);
   const profiles=await getSupabaseProfiles(env,u._accessToken,visible.map(row=>row.sender_id));
   return json({items:visible.reverse().map(row=>{const profile=profiles.get(String(row.sender_id)),person=profile?profileFromRow(profile):null;let media=[];try{media=JSON.parse(row.media_json||"[]")}catch{}return{id:row.id,uid:row.sender_id,mine:String(row.sender_id)===String(u.id),name:person?.name||(String(row.sender_id)===String(u.id)?u.name:"ユーザー"),handle:person?.handle||"",avatar:person?.avatar||"",text:row.body,media,img:mediaUrl(media[0])||"",ts:row.created_at,edited:!!row.edited_at,conversationId,group:false};}),next:null});
  }
 x=p.match(/^\/conversations\/([^/]+)\/read$/);
 if(x&&m==="POST"){
  const conversationId=String(x[1]),direct=env.DB_DM?await first(stmt(env.DB_DM,"SELECT 1 FROM direct_participants WHERE conversation_id=? AND user_id=?",conversationId,u.id)):null;
  const group=!direct&&env.DB_GROUP?await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",conversationId,u.id)):null;
  if(!direct&&!group)return bad("会話に参加していません",403);
  const isGroup=!direct,db=isGroup?env.DB_GROUP:env.DB_DM,table=isGroup?"group_messages":"direct_messages";
  const keyColumn=isGroup?"group_id":"conversation_id",membershipTable=isGroup?"group_members":"direct_participants";
  const receiptTable=isGroup?"group_read_receipts":"direct_read_receipts",readAt=now();
  const membershipKey=isGroup?"group_id":"conversation_id";
  const previousReadRow=await first(stmt(db,"SELECT COALESCE(last_read_at,0) AS last_read_at FROM "+membershipTable+" WHERE "+membershipKey+"=? AND user_id=?",conversationId,u.id));
  const previousReadAt=Math.max(0,Number(previousReadRow?.last_read_at)||0);
  const inserted=await run(stmt(db,"INSERT OR IGNORE INTO "+receiptTable+"(message_id,user_id,read_at) SELECT id,?,? FROM "+table+" WHERE "+keyColumn+"=? AND sender_id<>? AND deleted_at IS NULL AND created_at>=? AND created_at<=?",u.id,readAt,conversationId,u.id,previousReadAt,readAt));
  await run(stmt(db,"UPDATE "+membershipTable+" SET last_read_at=MAX(COALESCE(last_read_at,0),?) WHERE "+membershipKey+"=? AND user_id=?",readAt,conversationId,u.id));
  const readRows=await all(stmt(db,"SELECT m.id FROM "+table+" m JOIN "+receiptTable+" rr ON rr.message_id=m.id WHERE m."+keyColumn+"=? AND m.sender_id<>? AND m.deleted_at IS NULL AND m.created_at>=? AND m.created_at<=? AND rr.user_id=? AND rr.read_at=? ORDER BY m.created_at DESC,m.id DESC",conversationId,u.id,previousReadAt,readAt,u.id,readAt));
  const messageIds=readRows.map(row=>String(row.id||"")).filter(Boolean);
  const reader={name:u.name||"ユーザー",handle:u.handle||"",avatar:u.avatar||""};
  const readEventRoot=id();
  for(let offset=0;offset<messageIds.length;offset+=100){
   const batch=messageIds.slice(offset,offset+100);
   const chunkIndex=Math.floor(offset/100);
   await recordChatMessageChange(db,conversationId,u.id,{
    type:"read_receipt",action:"read",
    eventId:"chat-read:"+conversationId+":"+readEventRoot+":"+chunkIndex,
    messageId:batch[0],readerId:String(u.id),reader,
    readAt,messageIds:batch,group:isGroup
   });
  }
  const recipients=isGroup
   ?await all(stmt(db,"SELECT user_id FROM group_members WHERE group_id=? AND user_id<>? AND left_at IS NULL",conversationId,u.id))
   :await all(stmt(db,"SELECT user_id FROM direct_participants WHERE conversation_id=? AND user_id<>?",conversationId,u.id));
  if(messageIds.length&&recipients.length){
   await broadcastToRecipients(env,recipients.map(row=>String(row.user_id||"").trim()).filter(Boolean),{
    type:"read_receipt",eventId:"chat-read-push:"+conversationId+":"+readEventRoot,
    conversationId,group:isGroup,readerId:String(u.id),
    reader,readAt,messageIds
   });
  }
  return json({ok:true,readAt,updated:Number(inserted?.meta?.changes||0)});
 }
 x=p.match(/^\/conversations\/([^/]+)\/changes$/);
 if(x&&m==="GET"){
  const conversationId=String(x[1]),direct=env.DB_DM?await first(stmt(env.DB_DM,"SELECT 1 FROM direct_participants WHERE conversation_id=? AND user_id=?",conversationId,u.id)):null;
  const group=!direct&&env.DB_GROUP?await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",conversationId,u.id)):null;
  if(!direct&&!group)return bad("会話に参加していません",403);
  const isGroup=!direct,db=isGroup?env.DB_GROUP:env.DB_DM;
  await ensureChatChangeLogSchema(db);
  const after=Math.max(0,Number(url.searchParams.get("after")||0)||0),afterId=String(url.searchParams.get("afterId")||"");
  const limit=Math.min(100,Math.max(1,Number(url.searchParams.get("limit")||100)));
  const rows=await all(stmt(db,"SELECT event_id,payload_json,created_at FROM kuro_chat_message_changes WHERE conversation_id=? AND (created_at>? OR (created_at=? AND event_id>?)) ORDER BY created_at ASC,event_id ASC LIMIT ?",conversationId,after,after,afterId,limit+1));
  const hasMore=rows.length>limit,page=rows.slice(0,limit),last=page[page.length-1];
  const next=hasMore&&last?{after:Number(last.created_at)||0,afterId:String(last.event_id||"")}:null;
  const items=page.map(row=>{let event={};try{event=JSON.parse(row.payload_json||"{}")}catch{}return{...event,type:String(event.action||"")==="read"?"read_receipt":"message_update",eventId:String(row.event_id||event.eventId||""),conversationId,group:isGroup,ts:Number(row.created_at)||0};});
  return json({items,next});
 }
 x=p.match(/^\/conversations\/([^/]+)\/messages\/([^/]+)\/readers$/);
 if(x&&m==="GET"){
  const direct=await first(stmt(env.DB_DM,"SELECT 1 FROM direct_participants WHERE conversation_id=? AND user_id=?",x[1],u.id));
  if(direct)return bad("個別チャットの既読一覧には対応していません",400);
  const group=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id));
  if(!group)return bad("会話に参加していません",403);
  const message=await first(stmt(env.DB_GROUP,"SELECT id,sender_id FROM group_messages WHERE id=? AND group_id=? AND deleted_at IS NULL",x[2],x[1]));
  if(!message)return bad("メッセージが見つかりません",404);
  if(String(message.sender_id)!==String(u.id))return bad("自分が送信したメッセージの既読一覧だけ取得できます",403);
  const receipts=await all(stmt(env.DB_GROUP,"SELECT rr.user_id,rr.read_at FROM group_read_receipts rr JOIN group_members gm ON gm.group_id=? AND gm.user_id=rr.user_id AND gm.left_at IS NULL WHERE rr.message_id=? AND rr.user_id<>? ORDER BY rr.read_at DESC",x[1],x[2],u.id));
  const profiles=await getSupabaseProfiles(env,u._accessToken,receipts.map(row=>row.user_id));
  return json({items:receipts.map(row=>{const profile=profiles.get(String(row.user_id)),person=profile?profileFromRow(profile):null;return{id:row.user_id,name:person?.name||"ユーザー",handle:person?.handle||"",avatar:person?.avatar||"",readAt:row.read_at};})});
 }
 x=p.match(/^\/conversations\/([^/]+)\/messages$/);
 if(x&&m==="GET"){
  const direct=await first(stmt(env.DB_DM,"SELECT 1 FROM direct_participants WHERE conversation_id=? AND user_id=?",x[1],u.id));
  const limit=Math.min(60,Math.max(1,Number(url.searchParams.get("limit")||20)));
  const before=String(url.searchParams.get("before")||"");
  const beforeId=String(url.searchParams.get("beforeId")||"");
  const after=String(url.searchParams.get("after")||"");
  const afterId=String(url.searchParams.get("afterId")||"");
  let rows,db,table,receiptTable;
  if(direct){db=env.DB_DM;table="direct_messages";receiptTable="direct_read_receipts";}
  else{
   const group=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id));
   if(!group)return bad("会話に参加していません",403);
   db=env.DB_GROUP;table="group_messages";receiptTable="group_read_receipts";
  }
  const pinnedSelect=direct?"0 AS pinned":"EXISTS(SELECT 1 FROM group_pins gp WHERE gp.group_id=m.group_id AND gp.message_id=m.id) AS pinned";
  const cursorFilter=after?"AND (m.created_at>? OR (m.created_at=? AND m.id>?)) ":before?"AND (m.created_at<? OR (m.created_at=? AND m.id<?)) ":"";
  const direction=after?"ASC":"DESC";
  const sql="SELECT m.*, "+pinnedSelect+",(SELECT MAX(rr.read_at) FROM "+receiptTable+" rr WHERE rr.message_id=m.id AND rr.user_id<>?) AS read_at FROM "+table+" m WHERE m."+(direct?"conversation_id":"group_id")+"=? AND m.deleted_at IS NULL "+cursorFilter+"ORDER BY m.created_at "+direction+",m.id "+direction+" LIMIT ?";
  rows=after?await all(stmt(db,sql,u.id,x[1],after,after,afterId,limit+1)):before?await all(stmt(db,sql,u.id,x[1],before,before,beforeId,limit+1)):await all(stmt(db,sql,u.id,x[1],limit+1));
  const hasMore=rows.length>limit,page=rows.slice(0,limit),last=page[page.length-1];
  const next=hasMore&&last?(after?{after:last.created_at,afterId:last.id}:before?{before:last.created_at,beforeId:last.id}:null):null;
  if(!after)page.reverse();
  const profiles=await getSupabaseProfiles(env,u._accessToken,page.map(row=>row.sender_id));
  let readCounts=new Map(),groupMemberCount=0;
  const ownMessageIds=!direct?page.filter(row=>String(row.sender_id)===String(u.id)).map(row=>String(row.id)):[];
  if(!direct&&page.length){
   const countMarks=ownMessageIds.map(()=>"?").join(",");
   const [memberCountRow,countRows]=await Promise.all([
    first(stmt(env.DB_GROUP,"SELECT COUNT(*) AS count FROM group_members WHERE group_id=? AND left_at IS NULL",x[1])),
    ownMessageIds.length?all(stmt(env.DB_GROUP,"SELECT rr.message_id,COUNT(*) AS count FROM group_read_receipts rr JOIN group_members gm ON gm.group_id=? AND gm.user_id=rr.user_id AND gm.left_at IS NULL WHERE rr.message_id IN ("+countMarks+") AND rr.user_id<>? GROUP BY rr.message_id",x[1],...ownMessageIds,u.id)):[]
   ]);
   groupMemberCount=Number(memberCountRow?.count||0);
   for(const row of countRows)readCounts.set(String(row.message_id),Number(row.count||0));
  }
  const reactionTable=direct?"direct_reactions":"group_reactions";
  const reactionIds=page.map(row=>String(row.id));
  const reactionRows=reactionIds.length
   ?await all(stmt(db,"SELECT message_id,user_id,reaction FROM "+reactionTable+" WHERE message_id IN ("+reactionIds.map(()=>"?").join(",")+") ORDER BY created_at ASC",...reactionIds))
   :[];
  const reactionsByMessage=new Map();
  for(const row of reactionRows){
   const messageId=String(row.message_id),emoji=String(row.reaction||"");
   if(!emoji)continue;
   if(!reactionsByMessage.has(messageId))reactionsByMessage.set(messageId,{});
   const reactions=reactionsByMessage.get(messageId);
   if(!Array.isArray(reactions[emoji]))reactions[emoji]=[];
   reactions[emoji].push(String(row.user_id));
  }
  const inviteIds=[...new Set(page.flatMap(row=>{try{const inviteId=JSON.parse(row.payload||"{}").groupInvite?.id;return inviteId?[String(inviteId)]:[]}catch{return[]}}))];
  const inviteStatuses=new Map();
  if(inviteIds.length){
   const marks=inviteIds.map(()=>"?").join(",");
   const statuses=await all(stmt(env.DB_GROUP,"SELECT id,status FROM group_invites WHERE id IN ("+marks+")",...inviteIds));
   for(const status of statuses)inviteStatuses.set(String(status.id),String(status.status||"pending"));
  }
  const communityInviteIds=[...new Set(page.flatMap(row=>{try{const inviteId=JSON.parse(row.payload||"{}").communityInvite?.id;return inviteId?[String(inviteId)]:[]}catch{return[]}}))];
  const communityInviteStatuses=new Map();
  if(communityInviteIds.length){
   const marks=communityInviteIds.map(()=>"?").join(",");
   const statuses=await all(stmt(env.DB_COMMUNITY,"SELECT id,status FROM community_member_invites WHERE id IN ("+marks+")",...communityInviteIds));
   for(const status of statuses)communityInviteStatuses.set(String(status.id),String(status.status||"pending"));
  }
  const items=page.map(row=>{
   const extras=JSON.parse(row.payload||"{}");
   if(extras.sticker)extras.sticker=normalizeStoredSticker(extras.sticker);
   if(extras.groupInvite&&inviteStatuses.has(String(extras.groupInvite.id)))extras.groupInvite={...extras.groupInvite,status:inviteStatuses.get(String(extras.groupInvite.id))};
   if(extras.communityInvite&&communityInviteStatuses.has(String(extras.communityInvite.id)))extras.communityInvite={...extras.communityInvite,status:communityInviteStatuses.get(String(extras.communityInvite.id))};
   const profileRow=profiles.get(String(row.sender_id)),person=profileRow?profileFromRow(profileRow):null;
   const mine=String(row.sender_id)===String(u.id),readCount=!direct&&mine?Number(readCounts.get(String(row.id))||0):0;
   const readTotal=!direct&&mine?Math.max(0,groupMemberCount-1):0;
   const media=JSON.parse(row.media_json||"[]");return{...extras,id:row.id,uid:row.sender_id,mine,name:person?.name||(mine?u.name:"ユーザー"),handle:person?.handle||"",avatar:person?.avatar||"",bio:person?.bio||"",text:row.body,media,img:mediaUrl(media[0])||"",ts:row.created_at,edited:!!row.edited_at,readAt:row.read_at||null,readBy:[],readCount,readTotal,pinned:!!row.pinned,reactions:reactionsByMessage.get(String(row.id))||{},replyTo:row.reply_to||extras.replyTo||null};
  });
  return json({items,next});
 }
 if(x&&m==="POST"){
  const b=await body(request),mid=clientMessageId(b.clientId),ts=now(),messageText=String(b.text||"").slice(0,5000),media=normalizeChatMedia(b),sticker=await normalizeSticker(b.sticker,env);
  const profileShare=b.profileShare&&typeof b.profileShare==="object"?{
   id:String(b.profileShare.id||"").slice(0,80),
   name:String(b.profileShare.name||"ユーザー").slice(0,80),
   handle:String(b.profileShare.handle||"").replace(/^@/,"").slice(0,80),
   avatar:String(b.profileShare.avatar||"").slice(0,1000),
   bio:String(b.profileShare.bio||"").slice(0,180)
  }:null;
  if(profileShare&&!profileShare.handle&&!profileShare.id)return bad("共有するプロフィールを確認できません",400);
  if(!messageText&&!media.length&&!sticker&&!profileShare)return bad("文章、メディア、スタンプ、またはプロフィールを追加してください",400);
  const direct=await first(stmt(env.DB_DM,"SELECT 1 FROM direct_participants WHERE conversation_id=? AND user_id=?",x[1],u.id));
  if(direct){
   if(!env.DB_SOCIAL)return bad("ブロック情報データベースに接続できません",503);
   
   const recipients=await all(stmt(env.DB_DM,"SELECT user_id FROM direct_participants WHERE conversation_id=? AND user_id<>?",x[1],u.id));
   for(const recipient of recipients){
    if(await blocked(env,u.id,String(recipient.user_id||"")))return bad("ブロック関係があるためメッセージを送信できません",403);
   }
   const existing=await first(stmt(env.DB_DM,"SELECT id,sender_id,body,media_json,payload,created_at FROM direct_messages WHERE id=? AND conversation_id=?",mid,x[1]));
   if(existing){
    if(String(existing.sender_id)!==String(u.id))return bad("メッセージIDが既に使用されています",409);
    let prior={},priorMedia=[];
    try{prior=JSON.parse(existing.payload||"{}")}catch{}
    try{priorMedia=JSON.parse(existing.media_json||"[]")}catch{}
    
    const message={id:existing.id,text:existing.body||"",img:mediaUrl(priorMedia[0])||"",media:priorMedia,ts:existing.created_at,...realtimeSenderFields(u),replyTo:prior.replyTo||null,storyReply:prior.storyReply||null,forwardedFrom:prior.forwardedFrom||null,sticker:normalizeStoredSticker(prior.sticker),profileShare:prior.profileShare||null};
    await broadcastToRecipients(env,recipients.map(row=>String(row.user_id)),{type:"message",eventId:"chat:"+x[1]+":"+mid+":message",conversationId:x[1],group:false,message});
    return json({id:existing.id,mine:true,name:u.name,text:existing.body||"",img:mediaUrl(priorMedia[0])||"",media:priorMedia,ts:existing.created_at,replyTo:prior.replyTo||null,storyReply:prior.storyReply||null,forwardedFrom:prior.forwardedFrom||null,sticker:normalizeStoredSticker(prior.sticker),profileShare:prior.profileShare||null});
   }
   await run(stmt(env.DB_DM,"INSERT INTO direct_messages(id,conversation_id,sender_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",mid,x[1],u.id,messageText,JSON.stringify(media),b.replyTo?.id||null,JSON.stringify({replyTo:b.replyTo||null,storyReply:b.storyReply||null,forwardedFrom:b.forwardedFrom||null,sticker:sticker,profileShare}),ts));
   await run(stmt(env.DB_DM,"UPDATE direct_conversations SET updated_at=? WHERE id=?",ts,x[1]));
   
   const messageEvent={type:"message",eventId:"chat:"+x[1]+":"+mid+":message",conversationId:x[1],group:false,message:{id:mid,text:messageText,img:mediaUrl(media[0])||"",media,ts,...realtimeSenderFields(u),replyTo:b.replyTo||null,storyReply:b.storyReply||null,forwardedFrom:b.forwardedFrom||null,sticker:sticker,profileShare}};
   const delivery=await broadcastToRecipients(env,recipients.map(row=>String(row.user_id)),messageEvent);
   if(delivery.failedRecipients)console.error("[kuro-sns-worker] DM message realtime delivery failed",{conversationId:x[1],messageId:mid,...delivery});
   await Promise.all(recipients.map(async recipient=>{
    try{await notify(env,recipient.user_id,u.id,"dm",u.name+"さんからメッセージが届きました",{conversationId:x[1],messageId:mid,handle:u.handle},ctx,u)}
    catch(error){console.warn("[kuro-sns-worker] DM notification failed after message delivery",{conversationId:x[1],messageId:mid,recipientId:recipient.user_id,error:String(error?.message||error).slice(0,160)})}
   }));
   try{await notifyMentions(env,u,messageText,{conversationId:x[1],messageId:mid,direct:true},[],recipients.map(recipient=>recipient.user_id),ctx)}
   catch(error){console.warn("[kuro-sns-worker] DM mention notification failed",{conversationId:x[1],messageId:mid,error:String(error?.message||error).slice(0,160)})}
  }else{
   const group=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id));
   if(!group)return bad("会話に参加していません",403);
   const existing=await first(stmt(env.DB_GROUP,"SELECT id,sender_id,body,media_json,payload,created_at FROM group_messages WHERE id=? AND group_id=?",mid,x[1]));
   if(existing){
    if(String(existing.sender_id)!==String(u.id))return bad("メッセージIDが既に使用されています",409);
    let prior={},priorMedia=[];
    try{prior=JSON.parse(existing.payload||"{}")}catch{}
    try{priorMedia=JSON.parse(existing.media_json||"[]")}catch{}
    const recipients=await all(stmt(env.DB_GROUP,"SELECT user_id FROM group_members WHERE group_id=? AND user_id<>? AND left_at IS NULL",x[1],u.id));
    const message={id:existing.id,text:existing.body||"",img:mediaUrl(priorMedia[0])||"",media:priorMedia,ts:existing.created_at,...realtimeSenderFields(u),replyTo:prior.replyTo||null,storyReply:prior.storyReply||null,forwardedFrom:prior.forwardedFrom||null,sticker:normalizeStoredSticker(prior.sticker),profileShare:prior.profileShare||null};
    await broadcastToRecipients(env,recipients.map(row=>String(row.user_id)),{type:"message",eventId:"chat:"+x[1]+":"+mid+":message",conversationId:x[1],group:true,message});
    return json({id:existing.id,mine:true,name:u.name,text:existing.body||"",img:mediaUrl(priorMedia[0])||"",media:priorMedia,ts:existing.created_at,replyTo:prior.replyTo||null,storyReply:prior.storyReply||null,forwardedFrom:prior.forwardedFrom||null,sticker:normalizeStoredSticker(prior.sticker),profileShare:prior.profileShare||null});
   }
   await run(stmt(env.DB_GROUP,"INSERT INTO group_messages(id,group_id,sender_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",mid,x[1],u.id,messageText,JSON.stringify(media),b.replyTo?.id||null,JSON.stringify({replyTo:b.replyTo||null,storyReply:b.storyReply||null,forwardedFrom:b.forwardedFrom||null,sticker:sticker,profileShare}),ts));
   await run(stmt(env.DB_GROUP,"UPDATE group_conversations SET updated_at=? WHERE id=?",ts,x[1]));
   const recipients=await all(stmt(env.DB_GROUP,"SELECT user_id FROM group_members WHERE group_id=? AND user_id<>? AND left_at IS NULL",x[1],u.id));
   const recipientIds=[...new Set(recipients.map(row=>String(row.user_id||"").trim()).filter(Boolean))];
   const [notificationSettingsByUser,mutedRecipientIds]=await Promise.all([
    loadRecipientNotificationSettings(env,recipientIds),
    loadMutedRecipientIds(env.DB_GROUP,"group_member_settings","group_id",x[1],recipientIds)
   ]);
   const notificationRecipientIds=recipientIds.filter(userId=>!mutedRecipientIds.has(userId));
   const messageEvent={type:"message",eventId:"chat:"+x[1]+":"+mid+":message",conversationId:x[1],group:true,message:{id:mid,text:messageText,img:mediaUrl(media[0])||"",media,ts,...realtimeSenderFields(u),replyTo:b.replyTo||null,storyReply:b.storyReply||null,forwardedFrom:b.forwardedFrom||null,sticker:sticker,profileShare}};
   const delivery=await broadcastToRecipients(env,recipientIds,messageEvent,REALTIME_FANOUT_CONCURRENCY);
   if(delivery.failedRecipients)console.error("[kuro-sns-worker] group message realtime delivery failed",{conversationId:x[1],messageId:mid,...delivery});
   await Promise.all(notificationRecipientIds.map(async recipientId=>{
    try{await notify(env,recipientId,u.id,"dm",u.name+"さんからグループメッセージが届きました",{conversationId:x[1],group:true,messageId:mid,handle:u.handle},ctx,u,{settingsBundle:notificationSettingsByUser.get(recipientId),includeDeliveryState:true})}
    catch(error){console.warn("[kuro-sns-worker] group notification failed after message delivery",{conversationId:x[1],messageId:mid,recipientId,error:String(error?.message||error).slice(0,160)})}
   }));
   if(b.replyTo&&b.replyTo.id){
    try{
     const parent=await first(stmt(env.DB_GROUP,"SELECT sender_id,body FROM group_messages WHERE id=? AND group_id=? AND deleted_at IS NULL",String(b.replyTo.id),x[1]));
     if(parent&&notificationRecipientIds.includes(String(parent.sender_id)))await notify(env,parent.sender_id,u.id,"reply",u.name+"さんがあなたのメッセージに返信しました",{conversationId:x[1],group:true,messageId:mid,replyTo:String(b.replyTo.id),snippet:messageText.slice(0,180)},ctx,u);
    }catch(error){console.warn("[kuro-sns-worker] group reply notification failed",{conversationId:x[1],messageId:mid,error:String(error?.message||error).slice(0,160)})}
   }
   try{await notifyMentions(env,u,messageText,{conversationId:x[1],group:true,messageId:mid},[],notificationRecipientIds,ctx)}
   catch(error){console.warn("[kuro-sns-worker] group mention notification failed",{conversationId:x[1],messageId:mid,error:String(error?.message||error).slice(0,160)})}
  }
  return json({id:mid,mine:true,name:u.name,text:messageText,img:mediaUrl(media[0])||"",media,ts,replyTo:b.replyTo||null,storyReply:b.storyReply||null,forwardedFrom:b.forwardedFrom||null,sticker,profileShare},201);
 }
 x=p.match(/^\/conversations\/([^/]+)\/messages\/([^/]+)$/);
 if(x&&m==="PATCH"){
  const b=await body(request),messageText=String(b.text||"").slice(0,5000),editedAt=now();
  const direct=await first(stmt(env.DB_DM,"SELECT sender_id FROM direct_messages WHERE id=? AND conversation_id=? AND deleted_at IS NULL",x[2],x[1]));
  if(direct){
   if(direct.sender_id!==u.id)return bad("自分のメッセージだけ編集できます",403);
   await run(stmt(env.DB_DM,"UPDATE direct_messages SET body=?,edited_at=? WHERE id=?",messageText,editedAt,x[2]));
   await broadcastChatMutation(env,x[1],false,u.id,{action:"edit",eventId:"chat-edit:"+x[1]+":"+x[2]+":"+editedAt,message:{id:x[2],text:messageText,edited:true,editedAt}});
   return json({ok:true,editedAt});
  }
  const group=await first(stmt(env.DB_GROUP,"SELECT sender_id FROM group_messages WHERE id=? AND group_id=? AND deleted_at IS NULL",x[2],x[1]));
  if(!group)return bad("メッセージが見つかりません",404);
  if(group.sender_id!==u.id)return bad("自分のメッセージだけ編集できます",403);
  const member=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id));
  if(!member)return bad("グループに参加していません",403);
  await run(stmt(env.DB_GROUP,"UPDATE group_messages SET body=?,edited_at=? WHERE id=?",messageText,editedAt,x[2]));
  await broadcastChatMutation(env,x[1],true,u.id,{action:"edit",eventId:"chat-edit:"+x[1]+":"+x[2]+":"+editedAt,message:{id:x[2],text:messageText,edited:true,editedAt}});
  return json({ok:true,editedAt});
 }
 if(x&&m==="DELETE"){
  const deletedAt=now();
  const direct=await first(stmt(env.DB_DM,"SELECT sender_id,media_json FROM direct_messages WHERE id=? AND conversation_id=? AND deleted_at IS NULL",x[2],x[1]));
  if(direct){
   if(direct.sender_id!==u.id&&!isSuperAdmin(u))return bad("自分のメッセージだけ削除できます",403);
   await run(stmt(env.DB_DM,"UPDATE direct_messages SET deleted_at=?,media_json='[]' WHERE id=?",deletedAt,x[2]));
   await deleteCloudinaryMediaAfterContentRemoval(env,direct.media_json,"dm-delete");
   await broadcastChatMutation(env,x[1],false,u.id,{action:"delete",eventId:"chat-delete:"+x[1]+":"+x[2]+":"+deletedAt,messageId:x[2],deletedAt});
   return json({ok:true});
  }
  const group=await first(stmt(env.DB_GROUP,"SELECT sender_id,media_json FROM group_messages WHERE id=? AND group_id=? AND deleted_at IS NULL",x[2],x[1]));
  if(!group)return bad("メッセージが見つかりません",404);
  if(group.sender_id!==u.id&&!isSuperAdmin(u))return bad("自分のメッセージだけ削除できます",403);
  const member=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id));
  if(!member)return bad("グループに参加していません",403);
  await run(stmt(env.DB_GROUP,"UPDATE group_messages SET deleted_at=?,media_json='[]' WHERE id=?",deletedAt,x[2]));
  await deleteCloudinaryMediaAfterContentRemoval(env,group.media_json,"group-message-delete");
  await broadcastChatMutation(env,x[1],true,u.id,{action:"delete",eventId:"chat-delete:"+x[1]+":"+x[2]+":"+deletedAt,messageId:x[2],deletedAt});
  return json({ok:true});
 }
 x=p.match(/^\/conversations\/([^/]+)\/messages\/([^/]+)\/reactions$/);
 if(x&&m==="PUT"){
  const b=await body(request),emoji=String(b.emoji||"❤️").slice(0,32);
  if(!emoji)return bad("リアクションを指定してください",400);
  const direct=await first(stmt(env.DB_DM,"SELECT sender_id FROM direct_messages WHERE id=? AND conversation_id=? AND deleted_at IS NULL",x[2],x[1]));
  let group=false,db,table,existing,messageSender="";
  if(direct){
   const member=await first(stmt(env.DB_DM,"SELECT 1 FROM direct_participants WHERE conversation_id=? AND user_id=?",x[1],u.id));
   if(!member)return bad("会話に参加していません",403);
   db=env.DB_DM;table="direct_reactions";messageSender=String(direct.sender_id||"");
   existing=await first(stmt(db,"SELECT 1 FROM "+table+" WHERE message_id=? AND user_id=? AND reaction=?",x[2],u.id,emoji));
  }else{
   const row=await first(stmt(env.DB_GROUP,"SELECT sender_id FROM group_messages WHERE id=? AND group_id=? AND deleted_at IS NULL",x[2],x[1]));
   if(!row)return bad("メッセージが見つかりません",404);
   const member=await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id));
   if(!member)return bad("グループに参加していません",403);
   group=true;db=env.DB_GROUP;table="group_reactions";messageSender=String(row.sender_id||"");
   existing=await first(stmt(db,"SELECT 1 FROM "+table+" WHERE message_id=? AND user_id=? AND reaction=?",x[2],u.id,emoji));
  }
  const active=typeof b.active==="boolean"?b.active:!existing;
  if(active)await run(stmt(db,"INSERT INTO "+table+"(message_id,user_id,reaction,created_at) VALUES(?,?,?,?) ON CONFLICT(message_id,user_id,reaction) DO NOTHING",x[2],u.id,emoji,now()));
  else await run(stmt(db,"DELETE FROM "+table+" WHERE message_id=? AND user_id=? AND reaction=?",x[2],u.id,emoji));
  const reactionRows=await all(stmt(db,"SELECT user_id,reaction FROM "+table+" WHERE message_id=? ORDER BY created_at ASC",x[2]));
  const reactions={};
  for(const row of reactionRows){
   const key=String(row.reaction||"");if(!key)continue;
   if(!Array.isArray(reactions[key]))reactions[key]=[];
   reactions[key].push(String(row.user_id));
  }
  const eventAt=now();
  await broadcastChatMutation(env,x[1],group,u.id,{action:"reaction",eventId:"chat-reaction:"+x[1]+":"+x[2]+":"+u.id+":"+eventAt,message:{id:x[2],reactions}});
  if(active&&messageSender&&messageSender!==u.id){
   try{
    const muted=group?await first(stmt(env.DB_GROUP,"SELECT muted FROM group_member_settings WHERE group_id=? AND user_id=?",x[1],messageSender)):null;
    if(!group||Number(muted?.muted)!==1)await notify(env,messageSender,u.id,"like",u.name+"さんがあなたのメッセージにリアクションしました",{conversationId:x[1],group,messageId:x[2],emoji},ctx,u);
   }catch(error){console.warn("[kuro-sns-worker] chat reaction notification failed",{conversationId:x[1],messageId:x[2],error:String(error?.message||error).slice(0,160)})}
  }
  return json({ok:true,active,reactions});
 }
 x=p.match(/^\/conversations\/([^/]+)\/notifications\/read$/);
 if(x&&m==="POST"){
  const direct=env.DB_DM?await first(stmt(env.DB_DM,"SELECT 1 FROM direct_participants WHERE conversation_id=? AND user_id=?",x[1],u.id)):null;
  const group=env.DB_GROUP?await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",x[1],u.id)):null;
  if(!direct&&!group)return bad("会話に参加していません",403);
  if(!env.DB_SOCIAL)return bad("通知データベースに接続できません",503);
  const updatedNotifications=await all(stmt(env.DB_SOCIAL,"UPDATE notifications SET read_at=? WHERE user_id=? AND kind='dm' AND read_at IS NULL AND json_valid(payload)=1 AND json_extract(payload,'$.conversationId')=? RETURNING id",now(),u.id,x[1]));
  return json({ok:true,updated:updatedNotifications.length});
 }
 if(p==="/groups"&&m==="POST"){
  const b=await body(request),gid=id(),ts=now(),title=String(b.name||"グループ").trim().slice(0,40)||"グループ",avatar=String(b.avatarUrl||"").trim().slice(0,1000);
  if(avatar){try{if(new URL(avatar).protocol!=="https:")return bad("グループ画像はHTTPS URLを指定してください");}catch{return bad("グループ画像URLが正しくありません");}}
  await run(stmt(env.DB_GROUP,"INSERT INTO group_conversations(id,title,created_by,avatar_url,created_at,updated_at) VALUES(?,?,?,?,?,?)",gid,title,u.id,avatar,ts,ts));
  await run(stmt(env.DB_GROUP,"INSERT INTO group_members(group_id,user_id,role,joined_at) VALUES(?,?,?,?)",gid,u.id,"member",ts));
  for(const member of (b.userIds||[]).map(String).filter(v=>v!==u.id).slice(0,99))await run(stmt(env.DB_GROUP,"INSERT OR IGNORE INTO group_members(group_id,user_id,role,joined_at) VALUES(?,?,?,?)",gid,member,"member",ts));
  await appendGroupSystemEvent(env,gid,u.id,{type:"group_created",actorName:u.name,text:u.name+"さんがグループを作成しました"});
  return json({id:gid,name:title,avatar,group:true},201);
 }
 if(p==="/communities"&&m==="GET"){
  await ensureOfficialCommunity(env,u._accessToken,u.id);
  // [2026-12-15 追加] スーパー管理者は参加していないコミュニティも含め全件を owner 相当で見る。
  const rows=isSuperAdmin(u)
   ?await all(stmt(env.DB_COMMUNITY,"SELECT c.*,m.role_id AS role_id,r.name AS role,r.permissions_json AS role_permissions_json,(SELECT COUNT(*) FROM community_members cm2 WHERE cm2.community_id=c.id) AS member_count FROM communities c LEFT JOIN community_members m ON m.community_id=c.id AND m.user_id=? LEFT JOIN community_roles r ON r.id=m.role_id ORDER BY c.created_at DESC",u.id))
   :await all(stmt(env.DB_COMMUNITY,"SELECT c.*,m.role_id AS role_id,r.name AS role,r.permissions_json AS role_permissions_json,(SELECT COUNT(*) FROM community_members cm2 WHERE cm2.community_id=c.id) AS member_count FROM communities c JOIN community_members m ON m.community_id=c.id LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.user_id=? ORDER BY c.created_at DESC",u.id));
  const optedOut=await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_opt_outs WHERE community_id=? AND user_id=?",OFFICIAL_COMMUNITY_ID,u.id));
  const items=rows.map(r=>{let permissions={};try{permissions=JSON.parse(r.role_permissions_json||"{}")}catch{}const settings=parseCommunitySettings(r.settings_json);return{id:r.id,name:r.name,desc:r.description,invite:r.invite_code,role:isSuperAdmin(u)?"owner":(r.role||"member"),roleId:r.role_id||null,permissions:isSuperAdmin(u)?{all:true,manageChannels:true,manageMembers:true,manageInvites:true,moderateMessages:true,sendMessages:true,attachFiles:true}:(permissions&&typeof permissions==="object"&&!Array.isArray(permissions)?permissions:{}),superAdmin:isSuperAdmin(u),iconImage:cleanPublicUrl(settings.iconImage),members:Number(r.member_count||0),official:String(r.id)===OFFICIAL_COMMUNITY_ID,icon:String(r.id)===OFFICIAL_COMMUNITY_ID?"K":undefined,joinApproval:settings.joinApproval===true,welcomeMessage:String(settings.welcomeMessage||""),moderationSettings:normalizeCommunityModerationSettings(settings.moderationSettings)||normalizeCommunityModerationSettings({})}});
  const available=optedOut?[{id:OFFICIAL_COMMUNITY_ID,name:"KURO SNS 公式コミュニティ",desc:"KURO SNSの公式コミュニティです。お知らせや交流に利用できます。",official:true}]:[];
  return json({items,available});
 }
 if(p==="/communities"&&m==="POST"){
  const b=await body(request),cid=id(),ts=now(),invite="KURO-"+crypto.randomUUID().slice(0,8).toUpperCase(),chid=id(),roleIds={};
  const initialSettings={iconImage:"",joinApproval:b.joinApproval===true,welcomeMessage:String(b.welcomeMessage||"").trim().slice(0,500)};if(b.iconImage){const icon=cleanPublicUrl(String(b.iconImage));if(!icon)return bad("コミュニティアイコンのURLが正しくありません",400);initialSettings.iconImage=icon;}
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO communities(id,name,description,owner_id,invite_code,settings_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",cid,String(b.name||"新しいコミュニティ").slice(0,60),String(b.desc||"").slice(0,500),u.id,invite,JSON.stringify(initialSettings),ts,ts));
  const roles=[{name:"owner",color:"#635BFF",permissions:{all:true},position:100,isDefault:0},{name:"admin",color:"#EF4444",permissions:{all:true,manageChannels:true,manageMembers:true,manageInvites:true,moderateMessages:true,sendMessages:true,attachFiles:true},position:80,isDefault:0},{name:"moderator",color:"#3B82F6",permissions:{manageChannels:true,manageMembers:true,moderateMessages:true,sendMessages:true,attachFiles:true},position:40,isDefault:0},{name:"member",color:"#777777",permissions:{sendMessages:true,attachFiles:true},position:0,isDefault:1}];
  for(const role of roles){const roleId=id();roleIds[role.name]=roleId;await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_roles(id,community_id,name,color,permissions_json,position,is_default) VALUES(?,?,?,?,?,?,?)",roleId,cid,role.name,role.color,JSON.stringify(role.permissions),role.position,role.isDefault));}
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_members(community_id,user_id,role_id,joined_at) VALUES(?,?,?,?)",cid,u.id,roleIds.owner,ts));
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_channels(id,community_id,name,position,created_at) VALUES(?,?,?,?,?)",chid,cid,"雑談",0,ts));
  await appendCommunitySystemEvent(env,cid,u.id,{type:"community_created",actorName:u.name,text:u.name+"さんがコミュニティを作成しました"});
  return json({id:cid,name:b.name,desc:b.desc||"",role:"owner",roleId:roleIds.owner,members:1,invite,iconImage:initialSettings.iconImage,joinApproval:initialSettings.joinApproval,welcomeMessage:initialSettings.welcomeMessage},201);
 }
 if(p==="/communities/official/join"&&m==="POST"){
  const adminId=await ensureOfficialCommunity(env,u._accessToken,u.id);
  if(await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_bans WHERE community_id=? AND user_id=?",OFFICIAL_COMMUNITY_ID,u.id)))return bad("このコミュニティには参加できません",403);
  await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_opt_outs WHERE community_id=? AND user_id=?",OFFICIAL_COMMUNITY_ID,u.id));
  const alreadyMember=await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_members WHERE community_id=? AND user_id=?",OFFICIAL_COMMUNITY_ID,u.id));
  const roleId=String(u.id)===adminId?OFFICIAL_COMMUNITY_ADMIN_ROLE_ID:OFFICIAL_COMMUNITY_MEMBER_ROLE_ID;
  await run(stmt(env.DB_COMMUNITY,"INSERT OR IGNORE INTO community_members(community_id,user_id,role_id,joined_at) VALUES(?,?,?,?)",OFFICIAL_COMMUNITY_ID,u.id,roleId,now()));
  if(String(u.id)===adminId)await run(stmt(env.DB_COMMUNITY,"UPDATE community_members SET role_id=? WHERE community_id=? AND user_id=?",OFFICIAL_COMMUNITY_ADMIN_ROLE_ID,OFFICIAL_COMMUNITY_ID,u.id));
  if(!alreadyMember)await appendCommunitySystemEvent(env,OFFICIAL_COMMUNITY_ID,u.id,{type:"member_joined",actorName:u.name,targetId:u.id,targetName:u.name,text:u.name+"さんがコミュニティに参加しました"});
  return json({id:OFFICIAL_COMMUNITY_ID,name:"KURO SNS 公式コミュニティ",desc:"KURO SNSの公式コミュニティです。お知らせや交流に利用できます。",role:String(u.id)===adminId?"admin":"member",official:true},201);
 }
 if(p==="/communities/join"&&m==="POST"){
  const b=await body(request),code=String(b.code||"").trim().toUpperCase(),community=await first(stmt(env.DB_COMMUNITY,"SELECT * FROM communities WHERE invite_code=?",code));
  if(!community)return bad("招待コードが見つかりません",404);
  if(await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_bans WHERE community_id=? AND user_id=?",community.id,u.id)))return bad("このコミュニティには参加できません",403);
  const exists=await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_members WHERE community_id=? AND user_id=?",community.id,u.id));
  if(exists)return bad("すでに参加しています",409);
  let communitySettings={};try{communitySettings=JSON.parse(community.settings_json||"{}")}catch{}
  if(communitySettings.joinApproval===true&&String(community.id)!==OFFICIAL_COMMUNITY_ID){
   const pending=await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_join_requests WHERE community_id=? AND user_id=? AND status='pending'",community.id,u.id));
   if(pending)return json({pendingApproval:true,requestId:pending.id,communityId:community.id,name:community.name},202);
   const requestId=id(),ts=now();
   await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_join_requests(id,community_id,user_id,status,created_at) VALUES(?,?,?,'pending',?)",requestId,community.id,u.id,ts));
   const administrators=await all(stmt(env.DB_COMMUNITY,"SELECT m.user_id FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND (m.user_id=? OR r.name IN ('owner','admin'))",community.id,community.owner_id));
   for(const administrator of administrators){
    if(String(administrator.user_id)===String(u.id))continue;
    await notify(env,administrator.user_id,u.id,"community",u.name+"さんから「"+community.name+"」への参加申請が届きました",{communityId:community.id,joinRequestId:requestId},ctx,u);
   }
   return json({pendingApproval:true,requestId,communityId:community.id,name:community.name},202);
  }
  const adminId=String(community.id)===OFFICIAL_COMMUNITY_ID?await resolveOfficialCommunityAdminId(env,u._accessToken):"";
  const role=String(community.id)===OFFICIAL_COMMUNITY_ID
   ?{id:String(u.id)===adminId?OFFICIAL_COMMUNITY_ADMIN_ROLE_ID:OFFICIAL_COMMUNITY_MEMBER_ROLE_ID}
   :await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_roles WHERE community_id=? AND is_default=1",community.id));
  if(String(community.id)===OFFICIAL_COMMUNITY_ID)await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_opt_outs WHERE community_id=? AND user_id=?",OFFICIAL_COMMUNITY_ID,u.id));
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_members(community_id,user_id,role_id,joined_at) VALUES(?,?,?,?)",community.id,u.id,role?.id||null,now()));
  await appendCommunitySystemEvent(env,community.id,u.id,{type:"member_joined",actorName:u.name,targetId:u.id,targetName:u.name,text:u.name+"さんがコミュニティに参加しました"});
  await appendCommunityWelcomeMessage(env,community.id,u.id);
  return json({id:community.id,name:community.name,desc:community.description,role:String(community.id)===OFFICIAL_COMMUNITY_ID&&String(u.id)===adminId?"admin":"member",official:String(community.id)===OFFICIAL_COMMUNITY_ID},201);
 }
 x=p.match(/^\/communities\/([^/]+)\/join-requests$/);
 if(x&&m==="GET"){
  const actor=await first(stmt(env.DB_COMMUNITY,"SELECT r.name AS role,r.permissions_json FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],u.id));
  if(!isSuperAdmin(u)&&!communityRoleAllows(actor,"manageMembers"))return bad("参加申請を確認する権限がありません",403);
  const rows=await all(stmt(env.DB_COMMUNITY,"SELECT id,user_id,created_at FROM community_join_requests WHERE community_id=? AND status='pending' ORDER BY created_at ASC",x[1]));
  const profiles=await getSupabaseProfiles(env,u._accessToken,rows.map(row=>row.user_id));
  return json(rows.map(row=>{const profile=profiles.get(String(row.user_id)),person=profile?profileFromRow(profile):null;return{id:row.id,userId:row.user_id,name:person?.name||"ユーザー",handle:person?.handle||"",avatar:person?.avatar||"",createdAt:row.created_at}}));
 }
 x=p.match(/^\/communities\/([^/]+)\/join-requests\/([^/]+)$/);
 if(x&&m==="POST"){
  const actor=await first(stmt(env.DB_COMMUNITY,"SELECT r.name AS role,r.permissions_json FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],u.id));
  if(!isSuperAdmin(u)&&!communityRoleAllows(actor,"manageMembers"))return bad("参加申請を処理する権限がありません",403);
  const b=await body(request),action=String(b.action||"");
  if(!["approve","reject"].includes(action))return bad("操作が正しくありません");
  const requestRow=await first(stmt(env.DB_COMMUNITY,"SELECT * FROM community_join_requests WHERE id=? AND community_id=? AND status='pending'",x[2],x[1]));
  if(!requestRow)return bad("参加申請が見つからないか、処理済みです",404);
  if(action==="approve"&&await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_bans WHERE community_id=? AND user_id=?",x[1],requestRow.user_id)))return bad("このユーザーは参加できません",403);
  const ts=now();
  await run(stmt(env.DB_COMMUNITY,"UPDATE community_join_requests SET status=?,responded_at=?,reviewed_by=? WHERE id=?",action==="approve"?"approved":"rejected",ts,u.id,x[2]));
  if(action==="approve"){
   const role=await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_roles WHERE community_id=? AND is_default=1",x[1]));
   await run(stmt(env.DB_COMMUNITY,"INSERT OR IGNORE INTO community_members(community_id,user_id,role_id,joined_at) VALUES(?,?,?,?)",x[1],requestRow.user_id,role?.id||null,ts));
   await appendCommunitySystemEvent(env,x[1],u.id,{type:"member_joined",actorName:u.name,targetId:requestRow.user_id,targetName:"新しいメンバー",text:"新しいメンバーがコミュニティに参加しました"});
   await appendCommunityWelcomeMessage(env,x[1],requestRow.user_id);
  }
  await notify(env,requestRow.user_id,u.id,"community",action==="approve"?"コミュニティへの参加申請が承認されました":"コミュニティへの参加申請が却下されました",{communityId:x[1],joinRequestId:x[2],status:action},ctx,u);
  return json({ok:true,status:action==="approve"?"approved":"rejected"});
 }
 x=p.match(/^\/communities\/([^/]+)$/);
 if(x&&m==="PATCH"){
  const b=await body(request),member=await first(stmt(env.DB_COMMUNITY,"SELECT r.name,r.permissions_json FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],u.id));
  const hasModerationSettings=Object.prototype.hasOwnProperty.call(b,"moderationSettings");
  const hasGeneralChanges=["name","desc","iconImage","joinApproval","welcomeMessage"].some(key=>Object.prototype.hasOwnProperty.call(b,key));
  if(!hasModerationSettings&&!hasGeneralChanges)return bad("更新する設定がありません",400);
  if(hasGeneralChanges&&!isSuperAdmin(u)&&(!member||!["owner","admin"].includes(member.name)))return bad("コミュニティ編集権限がありません",403);
  if(hasModerationSettings&&!isSuperAdmin(u)&&!communityRoleAllows(member,"moderateMessages"))return bad("モデレーション設定を変更する権限がありません",403);
  const current=await first(stmt(env.DB_COMMUNITY,"SELECT name,description,settings_json FROM communities WHERE id=?",x[1]));
  if(!current)return bad("コミュニティが見つかりません",404);
  const nextName=b.name?String(b.name).trim().slice(0,60):String(current.name||""),description=b.desc!=null?String(b.desc).slice(0,500):String(current.description||"");
  const settings=parseCommunitySettings(current.settings_json);
  if(Object.prototype.hasOwnProperty.call(b,"iconImage")){const raw=String(b.iconImage||"").trim(),icon=raw?cleanPublicUrl(raw):"";if(raw&&!icon)return bad("コミュニティアイコンのURLが正しくありません",400);settings.iconImage=icon;}
  if(b.joinApproval!==undefined)settings.joinApproval=b.joinApproval===true;
  if(b.welcomeMessage!==undefined)settings.welcomeMessage=String(b.welcomeMessage||"").trim().slice(0,500);
  if(hasModerationSettings){
   const moderation=normalizeCommunityModerationSettings(b.moderationSettings);
   if(!moderation)return bad("モデレーション設定の値が正しくありません",400);
   settings.moderationSettings=moderation;
  }
  await run(stmt(env.DB_COMMUNITY,"UPDATE communities SET name=?,description=?,settings_json=?,updated_at=? WHERE id=?",nextName,description,JSON.stringify(settings),now(),x[1]));
  if(nextName!==String(current.name||""))await appendCommunitySystemEvent(env,x[1],u.id,{type:"community_renamed",actorName:u.name,oldName:current.name,newName:nextName,text:u.name+"さんがコミュニティ名を「"+current.name+"」から「"+nextName+"」に変更しました"});
  return json({ok:true,iconImage:settings.iconImage||"",joinApproval:settings.joinApproval===true,welcomeMessage:String(settings.welcomeMessage||""),moderationSettings:normalizeCommunityModerationSettings(settings.moderationSettings)||normalizeCommunityModerationSettings({})});
 }
  if(x&&m==="DELETE"){
   if(String(x[1])===OFFICIAL_COMMUNITY_ID)return bad("公式コミュニティは削除できません",403);
   const community=await first(stmt(env.DB_COMMUNITY,"SELECT owner_id,settings_json FROM communities WHERE id=?",x[1]));
   if(!community)return bad("コミュニティが見つかりません",404);
   if(community.owner_id!==u.id&&!isSuperAdmin(u))return bad("削除できるのはオーナーだけです",403);
   const channels=await all(stmt(env.DB_COMMUNITY,"SELECT id FROM community_channels WHERE community_id=?",x[1]));
   const mediaValues=[];
   for(const channel of channels){
    const messages=await all(stmt(env.DB_COMMUNITY,"SELECT media_json FROM community_messages WHERE channel_id=?",channel.id));
    mediaValues.push(...messages.map(row=>row.media_json));
    await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_messages WHERE channel_id=?",channel.id));
   }
   await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_channels WHERE community_id=?",x[1]));
   await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_members WHERE community_id=?",x[1]));
   await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_roles WHERE community_id=?",x[1]));
   await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_invites WHERE community_id=?",x[1]));
   await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_member_invites WHERE community_id=?",x[1]));
   await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_bans WHERE community_id=?",x[1]));
   await run(stmt(env.DB_COMMUNITY,"DELETE FROM communities WHERE id=?",x[1]));
   let communitySettings={};try{communitySettings=JSON.parse(community.settings_json||"{}")}catch{}
   if(communitySettings.iconImage)mediaValues.push(communitySettings.iconImage);
   await deleteCloudinaryMediaAfterContentRemoval(env,mediaValues,"community-delete");
   return json({ok:true});
  }
 x=p.match(/^\/communities\/([^/]+)\/leave$/);
 if(x&&m==="POST"){
  const communityId=x[1],member=await first(stmt(env.DB_COMMUNITY,"SELECT r.name AS role FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",communityId,u.id));
  if(!member)return bad("参加していません",404);
  if(String(communityId)===OFFICIAL_COMMUNITY_ID){
   const adminId=await resolveOfficialCommunityAdminId(env,u._accessToken);
   if(String(u.id)===adminId)return bad("公式管理者は退出できません",403);
   await appendCommunitySystemEvent(env,communityId,u.id,{type:"member_left",actorName:u.name,targetId:u.id,targetName:u.name,text:u.name+"さんがコミュニティから退出しました"});
   await run(stmt(env.DB_COMMUNITY,"INSERT OR REPLACE INTO community_opt_outs(community_id,user_id,left_at) VALUES(?,?,?)",OFFICIAL_COMMUNITY_ID,u.id,now()));
   await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_members WHERE community_id=? AND user_id=?",OFFICIAL_COMMUNITY_ID,u.id));
   return json({ok:true,left:true});
  }
  if(member.role==="owner"){
   const next=await first(stmt(env.DB_COMMUNITY,"SELECT user_id FROM community_members WHERE community_id=? AND user_id<>? ORDER BY joined_at LIMIT 1",communityId,u.id));
   if(next){
    const ownerRole=await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_roles WHERE community_id=? AND name='owner'",communityId));
    await run(stmt(env.DB_COMMUNITY,"UPDATE community_members SET role_id=? WHERE community_id=? AND user_id=?",ownerRole?.id||null,communityId,next.user_id));
    await run(stmt(env.DB_COMMUNITY,"UPDATE communities SET owner_id=? WHERE id=?",next.user_id,communityId));
   }else{
    await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_channels WHERE community_id=?",communityId));
    await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_roles WHERE community_id=?",communityId));
    await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_member_invites WHERE community_id=?",communityId));
    await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_members WHERE community_id=?",communityId));
    await run(stmt(env.DB_COMMUNITY,"DELETE FROM communities WHERE id=?",communityId));
    return json({ok:true});
   }
  }
  await appendCommunitySystemEvent(env,communityId,u.id,{type:"member_left",actorName:u.name,targetId:u.id,targetName:u.name,text:u.name+"さんがコミュニティから退出しました"});
  await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_members WHERE community_id=? AND user_id=?",communityId,u.id));
  return json({ok:true});
 }
 x=p.match(/^\/communities\/([^/]+)\/invite$/);
 if(x&&m==="POST"){
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT r.name,r.permissions_json FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],u.id));
  if(!isSuperAdmin(u)&&!communityRoleAllows(member,"manageInvites"))return bad("招待コードの管理権限がありません",403);
  const code="KURO-"+crypto.randomUUID().slice(0,8).toUpperCase();
  await run(stmt(env.DB_COMMUNITY,"UPDATE communities SET invite_code=?,updated_at=? WHERE id=?",code,now(),x[1]));
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_invites(code,community_id,created_by,created_at) VALUES(?,?,?,?)",code,x[1],u.id,now()));
  return json({invite:code});
 }
 x=p.match(/^\/communities\/([^/]+)\/member-invites$/);
 if(x&&m==="POST"){
  const communityId=x[1],actor=await first(stmt(env.DB_COMMUNITY,"SELECT r.name,r.permissions_json FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",communityId,u.id));
  if(!isSuperAdmin(u)&&!communityRoleAllows(actor,"manageInvites"))return bad("メンバーを招待する権限がありません",403);
  if(!env.DB_DM)return bad("DMデータベースに接続できません",503);
  const community=await first(stmt(env.DB_COMMUNITY,"SELECT id,name FROM communities WHERE id=?",communityId));
  if(!community)return bad("コミュニティが見つかりません",404);
  const b=await body(request),rawIds=Array.isArray(b.userIds)?b.userIds.slice(0,50):[],rawHandles=Array.isArray(b.handles)?b.handles.slice(0,50):[];
  const requestedIds=[...new Set(rawIds.map(value=>String(value||"").trim()).filter(Boolean))],validIds=requestedIds.filter(value=>PROFILE_UUID.test(value));
  const note=String(b.message||"").trim().slice(0,300)||"一緒に参加しませんか？コミュニティに招待します。";
  const targets=[],targetSet=new Set(),failed=[];
  for(const value of requestedIds.filter(value=>!PROFILE_UUID.test(value)))failed.push({userId:value.slice(0,80),reason:"ユーザーIDが正しくありません"});
  if(validIds.length){
   try{
    const profiles=await getSupabaseProfiles(env,u._accessToken,validIds);
    for(const target of validIds){
     if(!profiles.has(target)){failed.push({userId:target,reason:"ユーザーを確認できません"});continue}
     if(target===u.id){failed.push({userId:target,reason:"自分自身には招待できません"});continue}
     if(!targetSet.has(target)){targetSet.add(target);targets.push(target)}
    }
   }catch(error){
    console.warn("[community-invite] batch profile lookup failed",{communityId,error:String(error&&error.message||error)});
    for(const target of validIds)failed.push({userId:target,reason:"招待先ユーザーを確認できません"});
   }
  }
  for(const value of rawHandles){
   const handle=String(value||"").trim().replace(/^@/,"");
   if(!handle)continue;
   try{
    const target=await resolveUserId(env,handle,u._accessToken);
    if(!target){failed.push({userId:handle.slice(0,80),reason:"ユーザーを確認できません"});continue}
    if(target===u.id){failed.push({userId:handle.slice(0,80),reason:"自分自身には招待できません"});continue}
    if(!targetSet.has(target)){targetSet.add(target);targets.push(target)}
   }catch(error){
    console.warn("[community-invite] user lookup failed",{communityId,handle,error:String(error&&error.message||error)});
    failed.push({userId:handle.slice(0,80),reason:"招待先ユーザーを確認できません"});
   }
  }
  if(!requestedIds.length&&!rawHandles.length)return bad("招待するユーザーを選んでください");
  if(!targets.length)return json({ok:false,invited:[],alreadyMember:[],alreadyInvited:[],notFollowing:[],failed},200);
  let followingIds;
  try{followingIds=await getSupabaseFollowingIds(env,u._accessToken,u.id)}
  catch(error){console.error("[community-invite] following list lookup failed",{communityId,error:String(error&&error.message||error)});return bad("フォロー一覧を確認できません。時間をおいて再試行してください",503)}
  const invited=[],alreadyMember=[],alreadyInvited=[],notFollowing=[];
  for(const target of targets){
   let inviteId="",conversationId="",messageId="",committed=false;
   try{
    if(!followingIds.has(target)){notFollowing.push(target);continue}
    if(env.DB_SOCIAL&&(await blocked(env,u.id,target)||await blocked(env,target,u.id))){failed.push({userId:target,reason:"ブロック関係があるため招待できません"});continue}
    if(await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_members WHERE community_id=? AND user_id=?",communityId,target))){alreadyMember.push(target);continue}
    inviteId=id();
    const ts=now(),inserted=await first(stmt(env.DB_COMMUNITY,"INSERT INTO community_member_invites(id,community_id,inviter_id,invitee_id,status,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(community_id,invitee_id) WHERE status='pending' DO NOTHING RETURNING id",inviteId,communityId,u.id,target,"pending",ts));
    if(!inserted){alreadyInvited.push(target);continue}
    const directConversation=await ensureDirectConversation(env,u.id,target,ts);
    conversationId=directConversation.id;
    messageId=id();
    const communityInvite={id:inviteId,communityId,communityName:String(community.name||"コミュニティ"),inviterId:u.id,inviterName:u.name,inviterHandle:u.handle,inviterAvatar:u.avatar||"",message:note,status:"pending",createdAt:ts};
    await run(stmt(env.DB_DM,"INSERT INTO direct_messages(id,conversation_id,sender_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",messageId,conversationId,u.id,note,"[]",null,JSON.stringify({communityInvite}),ts));
    await run(stmt(env.DB_DM,"UPDATE direct_conversations SET updated_at=? WHERE id=?",ts,conversationId));
    await run(stmt(env.DB_COMMUNITY,"UPDATE community_member_invites SET conversation_id=?,message_id=? WHERE id=?",conversationId,messageId,inviteId));
    committed=true;invited.push(target);
    try{await notify(env,target,u.id,"dm",u.name+"さんから「"+String(community.name||"コミュニティ")+"」への招待がDMで届きました",{conversationId,community:true,communityId,communityInviteId:inviteId,handle:u.handle},ctx,u)}
    catch(error){console.warn("[community-invite] notification delivery failed after DM save",{communityId,target,error:String(error&&error.message||error)})}
    await broadcast(env,target,{type:"message",conversationId,message:{id:messageId,text:note,ts,senderId:u.id,name:u.name,handle:u.handle,avatar:u.avatar||"",communityInvite}});
    await broadcast(env,target,{type:"community_invite",inviteId,communityId,conversationId});
   }catch(error){
    console.error("[community-invite] recipient delivery failed",{communityId,target,error:String(error&&error.message||error)});
    if(!committed){
     if(messageId)try{await run(stmt(env.DB_DM,"DELETE FROM direct_messages WHERE id=? AND conversation_id=?",messageId,conversationId))}catch(cleanupError){console.warn("[community-invite] message cleanup failed",String(cleanupError&&cleanupError.message||cleanupError))}
     // Keep the pair reservation and empty conversation: a concurrent request may already have received this ID.
     if(inviteId)try{await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_member_invites WHERE id=? AND status='pending'",inviteId))}catch(cleanupError){console.warn("[community-invite] invite cleanup failed",String(cleanupError&&cleanupError.message||cleanupError))}
    }
    failed.push({userId:target,reason:String(error&&error.message||"送信に失敗しました").slice(0,160)});
   }
  }
  return json({ok:invited.length>0||failed.length===0,invited,alreadyMember,alreadyInvited,notFollowing,failed},invited.length?201:200);
 }
 x=p.match(/^\/communities\/([^/]+)\/transfer-owner$/);
 if(x&&m==="POST"){
  const communityId=String(x[1]);
  if(communityId===OFFICIAL_COMMUNITY_ID)return bad("公式コミュニティのオーナーは移行できません",403);
  const b=await body(request),targetId=String(b.userId||b.targetUserId||"");
  if(!targetId||targetId===u.id)return bad("移行先のメンバーを選択してください");
  const community=await first(stmt(env.DB_COMMUNITY,"SELECT owner_id FROM communities WHERE id=?",communityId));
  if(!community)return bad("コミュニティが見つかりません",404);
  if(String(community.owner_id)!==String(u.id))return bad("オーナー本人のみ移行できます",403);
  const [oldOwner,target,ownerRole,adminRole]=await Promise.all([
   first(stmt(env.DB_COMMUNITY,"SELECT user_id FROM community_members WHERE community_id=? AND user_id=?",communityId,u.id)),
   first(stmt(env.DB_COMMUNITY,"SELECT user_id FROM community_members WHERE community_id=? AND user_id=?",communityId,targetId)),
   first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_roles WHERE community_id=? AND name='owner'",communityId)),
   first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_roles WHERE community_id=? AND name='admin'",communityId))
  ]);
  if(!oldOwner)return bad("現在のオーナーのメンバー情報が見つかりません",409);
  if(!target)return bad("移行先はこのコミュニティの参加メンバーではありません",404);
  if(!ownerRole||!adminRole)return bad("オーナーまたは管理者ロールが見つかりません",409);
  if(typeof env.DB_COMMUNITY.batch!=="function")return bad("権限移行を実行できるデータベース機能がありません",503);
  const ts=now();
  const transferResults=await env.DB_COMMUNITY.batch([
   stmt(env.DB_COMMUNITY,"UPDATE community_members SET role_id=? WHERE community_id=? AND user_id=? AND EXISTS (SELECT 1 FROM communities WHERE id=? AND owner_id=?) AND EXISTS (SELECT 1 FROM community_members WHERE community_id=? AND user_id=?)",adminRole.id,communityId,u.id,communityId,u.id,communityId,targetId),
   stmt(env.DB_COMMUNITY,"UPDATE community_members SET role_id=? WHERE community_id=? AND user_id=? AND EXISTS (SELECT 1 FROM communities WHERE id=? AND owner_id=?) AND EXISTS (SELECT 1 FROM community_members WHERE community_id=? AND user_id=?)",ownerRole.id,communityId,targetId,communityId,u.id,communityId,u.id),
   stmt(env.DB_COMMUNITY,"UPDATE communities SET owner_id=?,updated_at=? WHERE id=? AND owner_id=? AND EXISTS (SELECT 1 FROM community_members WHERE community_id=? AND user_id=?) AND EXISTS (SELECT 1 FROM community_members WHERE community_id=? AND user_id=?)",targetId,ts,communityId,u.id,communityId,u.id,communityId,targetId)
  ]);
  if(!Array.isArray(transferResults)||transferResults.length!==3||transferResults.some(result=>result?.success===false||Number(result?.meta?.changes??0)<1))return bad("オーナー移行が競合しました。画面を更新して再度お試しください",409);
  try{await appendCommunitySystemEvent(env,communityId,u.id,{type:"owner_transferred",actorName:u.name,targetId,text:u.name+"さんが"+targetId+"さんにコミュニティのオーナーを移行しました。旧オーナーは管理者になりました。"})}
  catch(error){console.warn("[community-owner-transfer] system event delivery failed",String(error&&error.message||error))}
  return json({ok:true,communityId,previousOwnerId:u.id,ownerId:targetId,previousOwnerRole:"admin",role:"owner"});
 }
 x=p.match(/^\/communities\/([^/]+)\/members\/([^/]+)$/);
 if(x&&m==="PUT"){
  const adminId=String(x[1])===OFFICIAL_COMMUNITY_ID?await resolveOfficialCommunityAdminId(env,u._accessToken):"",b=await body(request),actor=await first(stmt(env.DB_COMMUNITY,"SELECT r.name,r.permissions_json FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],u.id));
  if(!isSuperAdmin(u)&&!communityRoleAllows(actor,"manageMembers"))return bad("メンバーのロールを変更する権限がありません",403);
  const target=await first(stmt(env.DB_COMMUNITY,"SELECT r.name FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],x[2]));
  if(!target)return bad("メンバーが見つかりません",404);
  const requestedRoleId=String(b.roleId||""),requestedRole=String(b.role||"member");
  const roleById=requestedRoleId?await first(stmt(env.DB_COMMUNITY,"SELECT id,name FROM community_roles WHERE community_id=? AND id=?",x[1],requestedRoleId)):null;
  const role=roleById||await first(stmt(env.DB_COMMUNITY,"SELECT id,name FROM community_roles WHERE community_id=? AND name=?",x[1],requestedRole));
  if(!role)return bad("ロールが見つかりません",404);
  if(target.name==="owner"||role.name==="owner")return bad("オーナーの役割はこの操作では変更できません",403);
  if(!isSuperAdmin(u)&&actor?.name!=="owner"&&(target.name==="admin"||role.name==="admin"))return bad("管理者ロールの変更はオーナーのみ可能です",403); // [2026-12-15] スーパー管理者も可
  if(String(x[1])===OFFICIAL_COMMUNITY_ID){if(String(x[2])===adminId&&role.name!=="admin")return bad("公式管理者の権限は変更できません",403);if(role.name==="admin"&&String(x[2])!==adminId)return bad("公式管理者は指定されたアカウントに限定されています",403);}
  await run(stmt(env.DB_COMMUNITY,"UPDATE community_members SET role_id=? WHERE community_id=? AND user_id=?",role.id,x[1],x[2]));
  await appendCommunitySystemEvent(env,x[1],u.id,{type:"member_role_changed",actorName:u.name,targetId:x[2],text:u.name+"さんがメンバーの役職を変更しました"});
  return json({ok:true,role:role.name,roleId:role.id});
 }
 if(x&&m==="DELETE"){
  const actor=await first(stmt(env.DB_COMMUNITY,"SELECT r.name,r.permissions_json FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],u.id));
  const target=await first(stmt(env.DB_COMMUNITY,"SELECT r.name FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],x[2]));
  if(!target||x[2]===u.id||(!isSuperAdmin(u)&&!communityRoleAllows(actor,"manageMembers")))return bad("メンバーを退出させる権限がありません",403);
  if(target.name==="owner")return bad("オーナーは退出させられません",403);
  if(!isSuperAdmin(u)&&actor?.name!=="owner"&&target.name!=="member")return bad("同等以上のロールは退出させられません",403);
  await appendCommunitySystemEvent(env,x[1],u.id,{type:url.searchParams.get("ban")==="1"?"member_banned":"member_removed",actorName:u.name,targetId:x[2],text:u.name+"さんがコミュニティのメンバーを"+(url.searchParams.get("ban")==="1"?"BANしました":"削除しました")});
  await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_members WHERE community_id=? AND user_id=?",x[1],x[2]));
  if(url.searchParams.get("ban")==="1")await run(stmt(env.DB_COMMUNITY,"INSERT OR REPLACE INTO community_bans(community_id,user_id,actor_id,created_at) VALUES(?,?,?,?)",x[1],x[2],u.id,now()));
  return json({ok:true});
 }
 x=p.match(/^\/communities\/([^/]+)\/bans$/);
 if(x&&m==="GET"){
  const actor=await first(stmt(env.DB_COMMUNITY,"SELECT r.name,r.permissions_json FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],u.id));
  if(!isSuperAdmin(u)&&!communityRoleAllows(actor,"manageMembers"))return bad("BAN一覧を表示する権限がありません",403);
  const rows=await all(stmt(env.DB_COMMUNITY,"SELECT user_id FROM community_bans WHERE community_id=? ORDER BY created_at DESC",x[1]));
  const profiles=await getSupabaseProfiles(env,u._accessToken,rows.map(row=>row.user_id));
  return json(rows.map(row=>{const profileRow=profiles.get(String(row.user_id)),person=profileRow?profileFromRow(profileRow):null;return{id:row.user_id,name:person?.name||(row.user_id===u.id?u.name:"ユーザー"),handle:person?.handle||"",avatar:person?.avatar||"",bio:person?.bio||""};}));
 }
 x=p.match(/^\/communities\/([^/]+)\/bans\/([^/]+)$/);
 if(x&&m==="DELETE"){
  const actor=await first(stmt(env.DB_COMMUNITY,"SELECT r.name,r.permissions_json FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],u.id));
  if(!isSuperAdmin(u)&&!communityRoleAllows(actor,"manageMembers"))return bad("BAN解除権限がありません",403);
  await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_bans WHERE community_id=? AND user_id=?",x[1],x[2]));
  return json({ok:true});
 }
 x=p.match(/^\/communities\/([^/]+)\/channels$/);
 if(x&&m==="GET"){
  // Resolve membership, channel preferences, and unread counts in one indexed query.
  // The seed row preserves the membership check even when the community has no channels.
  const rows=await all(stmt(env.DB_COMMUNITY,`
   WITH scoped_channels AS (
    SELECT id,name,topic,position
    FROM community_channels
    WHERE community_id=?
   ),
   unread_counts AS (
    SELECT m.channel_id,COUNT(*) AS unread
    FROM community_messages m
    INNER JOIN scoped_channels c ON c.id=m.channel_id
    LEFT JOIN community_channel_settings message_setting
     ON message_setting.channel_id=m.channel_id AND message_setting.user_id=?
    WHERE m.author_id<>?
      AND m.deleted_at IS NULL
      AND m.created_at>COALESCE(message_setting.last_read_at,0)
    GROUP BY m.channel_id
   )
   SELECT
    EXISTS(SELECT 1 FROM community_members WHERE community_id=? AND user_id=?) AS is_member,
    c.id,c.name,c.topic,
    COALESCE(channel_setting.muted,0) AS muted,
    COALESCE(channel_setting.last_read_at,0) AS last_read_at,
    COALESCE(unread_counts.unread,0) AS unread
   FROM (SELECT 1) AS seed
   LEFT JOIN scoped_channels c ON 1=1
   LEFT JOIN community_channel_settings channel_setting
    ON channel_setting.channel_id=c.id AND channel_setting.user_id=?
   LEFT JOIN unread_counts ON unread_counts.channel_id=c.id
   ORDER BY c.position
  `,x[1],u.id,u.id,x[1],u.id,u.id));
  const member=Number(rows[0]?.is_member||0)===1;
  if(!member&&!isSuperAdmin(u))return bad("コミュニティに参加していません",403); // [2026-12-15] スーパー管理者は未参加でも閲覧可
  if(member)await syncConnectedCommunityPresence(env,u.id,x[1],true);
  return json(rows.filter(channel=>channel.id).map(channel=>({
   id:channel.id,name:channel.name,topic:channel.topic,
   unread:Number(channel.unread||0),
   lastReadAt:Number(channel.last_read_at||0),
   muted:Number(channel.muted)===1
  })));
 }
 if(x&&m==="POST"){
  const b=await body(request),member=await first(stmt(env.DB_COMMUNITY,"SELECT r.name AS role,r.permissions_json FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],u.id));
  if(!isSuperAdmin(u)&&!communityRoleAllows(member,"manageChannels"))return bad("チャンネルを管理できる権限がありません",403);
  const channelName=String(b.name||"新しいチャンネル").trim().slice(0,50);
  if(!channelName)return bad("チャンネル名を入力してください",400);
  const chid=id(),ts=now();
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_channels(id,community_id,name,position,created_at) VALUES(?,?,?,?,?)",chid,x[1],channelName,Date.now(),ts));
  return json({id:chid,name:channelName,topic:""},201);
 }
 x=p.match(/^\/communities\/([^/]+)\/roles$/);
 if(x&&m==="GET"){
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_members WHERE community_id=? AND user_id=?",x[1],u.id));
  if(!member&&!isSuperAdmin(u))return bad("コミュニティに参加していません",403); // [2026-12-15] スーパー管理者は未参加でも閲覧可
  const rows=await all(stmt(env.DB_COMMUNITY,"SELECT id,name,display_name,color,permissions_json,position,is_default FROM community_roles WHERE community_id=? ORDER BY position DESC,name ASC",x[1]));
  return json(rows.map(role=>{let permissions={};try{permissions=JSON.parse(role.permissions_json||"{}")}catch{}return{id:role.id,name:role.name,displayName:role.display_name||null,color:role.color||"#777777",permissions:permissions&&typeof permissions==="object"&&!Array.isArray(permissions)?permissions:{},position:Number(role.position||0),isDefault:Number(role.is_default)===1,isBuiltIn:["owner","admin","moderator","member"].includes(String(role.name))}}));
 }
 if(x&&m==="POST"){
  const actor=await first(stmt(env.DB_COMMUNITY,"SELECT r.name FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],u.id));
  if(!isSuperAdmin(u)&&(!actor||!["owner","admin"].includes(actor.name)))return bad("ロールを管理できるのはオーナーまたは管理者だけです",403); // [2026-12-15] スーパー管理者も可
  const b=await body(request),name=String(b.name||"").trim().slice(0,24),color=String(b.color||"#64748b");
  if(!name)return bad("ロール名を入力してください",400);
  if(["owner","admin","moderator","member"].includes(name.toLowerCase()))return bad("この名前は標準ロールに使用されています",409);
  if(!/^#[0-9a-f]{6}$/i.test(color))return bad("ロールカラーが正しくありません",400);
  const count=await first(stmt(env.DB_COMMUNITY,"SELECT COUNT(*) AS count FROM community_roles WHERE community_id=? AND name NOT IN ('owner','admin','moderator','member')",x[1]));
  if(Number(count?.count||0)>=50)return bad("作成できるカスタムロールは50個までです",409);
  const duplicate=await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_roles WHERE community_id=? AND lower(name)=lower(?)",x[1],name));
  if(duplicate)return bad("同じ名前のロールがあります",409);
  const position=await first(stmt(env.DB_COMMUNITY,"SELECT COALESCE(MAX(position),0)+10 AS position FROM community_roles WHERE community_id=?",x[1]));
  const roleId=id(),permissions=normalizeCommunityRolePermissions(b.permissions),sortPosition=Number(position?.position||10);
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_roles(id,community_id,name,color,permissions_json,position,is_default) VALUES(?,?,?,?,?,?,0)",roleId,x[1],name,color,JSON.stringify(permissions),sortPosition));
  await appendCommunitySystemEvent(env,x[1],u.id,{type:"role_created",actorName:u.name,text:u.name+"さんがロール「"+name+"」を作成しました"});
  return json({id:roleId,name,color,permissions,position:sortPosition,isDefault:false,isBuiltIn:false},201);
 }
 x=p.match(/^\/communities\/([^/]+)\/roles\/([^/]+)$/);
 if(x&&m==="PATCH"){
  const actor=await first(stmt(env.DB_COMMUNITY,"SELECT r.name FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],u.id));
  if(!isSuperAdmin(u)&&(!actor||!["owner","admin"].includes(actor.name)))return bad("ロールを管理できるのはオーナーまたは管理者だけです",403); // [2026-12-15] スーパー管理者も可
  const current=await first(stmt(env.DB_COMMUNITY,"SELECT id,name,display_name,color,permissions_json,position,is_default FROM community_roles WHERE community_id=? AND id=?",x[1],x[2]));
  if(!current)return bad("ロールが見つかりません",404);
  const b=await body(request),builtIn=["owner","admin","moderator","member"].includes(String(current.name));
  // Built-in role keys must stay stable because authorization checks depend on them.
  // Owners can rename their visible labels without changing those internal keys.
  const nextName=builtIn?current.name:String(b.name!==undefined?b.name:current.name).trim().slice(0,24);
  const displayNameWasSent=Object.prototype.hasOwnProperty.call(b,"displayName");
  const rawDisplayName=displayNameWasSent?b.displayName:(builtIn?(current.display_name||null):nextName);
  const displayName=rawDisplayName==null||String(rawDisplayName).trim()===""?null:String(rawDisplayName).trim().slice(0,24);
  if(!nextName)return bad("ロール名を入力してください",400);
  if(!builtIn&&["owner","admin","moderator","member"].includes(nextName.toLowerCase()))return bad("この名前は標準ロールに使用されています",409);
  if(displayNameWasSent&&!displayName)return bad("ロール名を入力してください",400);
  if(!builtIn&&!displayName)return bad("ロール名を入力してください",400);
  const color=current.name==="owner"?String(current.color||"#64748b"):String(b.color!==undefined?b.color:current.color||"#64748b");
  if(!/^#[0-9a-f]{6}$/i.test(color))return bad("ロールカラーが正しくありません",400);
  if(!builtIn){
   const duplicate=await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_roles WHERE community_id=? AND lower(name)=lower(?) AND id<>?",x[1],nextName,x[2]));
   if(duplicate)return bad("同じ名前のロールがあります",409);
  }
  if(displayName){
   const duplicateLabel=await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_roles WHERE community_id=? AND lower(COALESCE(NULLIF(display_name,''),name))=lower(?) AND id<>?",x[1],displayName,x[2]));
   if(duplicateLabel)return bad("同じ名前のロールがあります",409);
  }
  const previousPermissions=parseCommunitySettings(current.permissions_json);
  const permissions=current.name==="owner"||b.permissions===undefined?previousPermissions:normalizeCommunityRolePermissions(b.permissions);
  await run(stmt(env.DB_COMMUNITY,"UPDATE community_roles SET name=?,display_name=?,color=?,permissions_json=? WHERE community_id=? AND id=?",nextName,displayName,color,JSON.stringify(permissions),x[1],x[2]));
  const eventRoleLabel=displayName||current.display_name||nextName;
  await appendCommunitySystemEvent(env,x[1],u.id,{type:"role_updated",actorName:u.name,text:u.name+"さんがロール「"+eventRoleLabel+"」を更新しました"});
  return json({id:current.id,name:nextName,displayName:displayName||null,color,permissions,position:Number(current.position||0),isDefault:Number(current.is_default)===1,isBuiltIn:builtIn});
 }
 if(x&&m==="DELETE"){
  const actor=await first(stmt(env.DB_COMMUNITY,"SELECT r.name FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?",x[1],u.id));
  if(!isSuperAdmin(u)&&(!actor||!["owner","admin"].includes(actor.name)))return bad("ロールを管理できるのはオーナーまたは管理者だけです",403); // [2026-12-15] スーパー管理者も可
  const role=await first(stmt(env.DB_COMMUNITY,"SELECT id,name,is_default FROM community_roles WHERE community_id=? AND id=?",x[1],x[2]));
  if(!role)return bad("ロールが見つかりません",404);
  if(Number(role.is_default)===1||["owner","admin","moderator","member"].includes(String(role.name)))return bad("標準ロールは削除できません",403);
  const defaultRole=await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_roles WHERE community_id=? AND is_default=1",x[1]));
  await run(stmt(env.DB_COMMUNITY,"UPDATE community_members SET role_id=? WHERE community_id=? AND role_id=?",defaultRole?.id||null,x[1],x[2]));
  await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_roles WHERE community_id=? AND id=?",x[1],x[2]));
  await appendCommunitySystemEvent(env,x[1],u.id,{type:"role_deleted",actorName:u.name,text:u.name+"さんがロール「"+role.name+"」を削除しました"});
  return json({ok:true});
 }
 x=p.match(/^\/communities\/([^/]+)\/members$/);
 if(x&&m==="GET"){
  const viewer=await first(stmt(env.DB_COMMUNITY,"SELECT 1 AS ok FROM community_members WHERE community_id=? AND user_id=?",x[1],u.id));
  if(!viewer&&!isSuperAdmin(u))return bad("コミュニティに参加していません",403);
  const rows=await all(stmt(env.DB_COMMUNITY,"SELECT m.user_id,m.role_id AS role_id,r.name AS role FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=?",x[1]));
  const profiles=await getSupabaseProfiles(env,u._accessToken,rows.map(row=>row.user_id));
  const botRows=env.DB_SOCIAL?await all(stmt(env.DB_SOCIAL,"SELECT b.id,b.bot_user_id,b.handle,b.name,b.description,b.icon_url,b.status FROM bot_installations bi JOIN bots b ON b.id=bi.bot_id WHERE bi.community_id=? AND bi.status='active' AND b.status IN ('draft','approved') ORDER BY bi.installed_at DESC",x[1])):[];
  const onlineIds=new Set([String(u.id)]);
  if(env.REALTIME){
   try{
    const presenceStub=env.REALTIME.get(env.REALTIME.idFromName("community:"+x[1]));
    const presenceResponse=await presenceStub.fetch("https://realtime.internal/presence?communityId="+encodeURIComponent(x[1]));
    if(presenceResponse.ok){
     const presence=await parse(presenceResponse);
     for(const memberId of Array.isArray(presence.userIds)?presence.userIds:[])onlineIds.add(String(memberId));
    }
   }catch(error){console.warn("[community-presence] snapshot unavailable",{communityId:x[1],error:String(error?.message||error)});}
  }
  const humanMembers=rows.map(row=>{const person=profiles.get(String(row.user_id));const data=person?profileFromRow(person):null;return{id:row.user_id,name:data?.name||(row.user_id===u.id?u.name:"ユーザー"),handle:data?.handle||"",avatar:data?.avatar||"",bio:data?.bio||"",role:row.role||"member",roleId:row.role_id||null,online:onlineIds.has(String(row.user_id)),isBot:false};});
  const installedBots=botRows.map(row=>({id:String(row.bot_user_id),botId:String(row.id),name:String(row.name||"Bot"),handle:String(row.handle||""),avatar:String(row.icon_url||""),bio:String(row.description||""),role:"bot",roleId:null,online:false,isBot:true,status:String(row.status||"")}));
  return json([...humanMembers,...installedBots]);
 }
  x=p.match(/^\/communities\/([^/]+)\/messages$/);
 if(x&&m==="GET"){
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_members WHERE community_id=? AND user_id=?",x[1],u.id));
  if(!member&&!isSuperAdmin(u))return bad("権限がありません",403); // [2026-12-15] スーパー管理者は未参加でも閲覧可
  const rows=await all(stmt(env.DB_COMMUNITY,"SELECT * FROM community_messages WHERE channel_id=? AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 200",url.searchParams.get("channel")||""));
  const profiles=await getSupabaseProfiles(env,u._accessToken,rows.map(row=>row.author_id));
  return json(rows.map(row=>{const profileRow=profiles.get(String(row.author_id)),person=profileRow?profileFromRow(profileRow):null;return{id:row.id,uid:row.author_id,name:person?.name||(row.author_id===u.id?u.name:"ユーザー"),handle:person?.handle||"",avatar:person?.avatar||"",bio:person?.bio||"",text:row.body,ts:row.created_at,mine:row.author_id===u.id};}));
 }
  x=p.match(/^\/channels\/([^/]+)\/settings$/);
 if(x&&m==="PATCH"){
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_channels c JOIN community_members m ON m.community_id=c.community_id WHERE c.id=? AND m.user_id=?",x[1],u.id));
  if(!member&&!isSuperAdmin(u))return bad("チャンネルに参加していません",403); // [2026-12-15] スーパー管理者は未参加でも可
  const b=await body(request),muted=b.muted===true||b.muted===1,ts=now();
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_channel_settings(channel_id,user_id,muted,updated_at) VALUES(?,?,?,?) ON CONFLICT(channel_id,user_id) DO UPDATE SET muted=excluded.muted,updated_at=excluded.updated_at",x[1],u.id,muted?1:0,ts));
  return json({ok:true,muted});
 }
 x=p.match(/^\/channels\/([^/]+)\/read$/);
 if(x&&m==="POST"){
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_channels c JOIN community_members m ON m.community_id=c.community_id WHERE c.id=? AND m.user_id=?",x[1],u.id));
  if(!member&&!isSuperAdmin(u))return bad("チャンネルに参加していません",403); // [2026-12-15] スーパー管理者は未参加でも可
  const ts=now();
  await run(stmt(env.DB_COMMUNITY,"INSERT OR IGNORE INTO community_message_reads(message_id,user_id,read_at) SELECT id,?,? FROM community_messages WHERE channel_id=? AND author_id<>? AND deleted_at IS NULL AND created_at<=?",u.id,ts,x[1],u.id,ts));
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_channel_settings(channel_id,user_id,muted,last_read_at,updated_at) VALUES(?,?,0,?,?) ON CONFLICT(channel_id,user_id) DO UPDATE SET last_read_at=excluded.last_read_at,updated_at=excluded.updated_at",x[1],u.id,ts,ts));
  return json({ok:true,lastReadAt:ts});
 }
 x=p.match(/^\/channels\/([^/]+)\/notifications\/read$/);
 if(x&&m==="POST"){
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_channels c JOIN community_members m ON m.community_id=c.community_id WHERE c.id=? AND m.user_id=?",x[1],u.id));
  if(!member&&!isSuperAdmin(u))return bad("チャンネルに参加していません",403);
  if(!env.DB_SOCIAL)return bad("通知データベースに接続できません",503);
  const updatedNotifications=await all(stmt(env.DB_SOCIAL,"UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL AND json_valid(payload)=1 AND json_extract(payload,'$.channelId')=? RETURNING id",now(),u.id,x[1]));
  return json({ok:true,updated:updatedNotifications.length});
 }
 x=p.match(/^\/channels\/([^/]+)\/pins$/);
 if(x&&m==="GET"){
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT c.community_id FROM community_channels c JOIN community_members m ON m.community_id=c.community_id WHERE c.id=? AND m.user_id=?",x[1],u.id));
  if(!member&&!isSuperAdmin(u))return bad("チャンネルに参加していません",403); // [2026-12-15] スーパー管理者は未参加でも可
  const rows=await all(stmt(env.DB_COMMUNITY,"SELECT p.message_id,p.pinned_by,p.created_at,m.body,m.media_json,m.author_id,m.created_at AS message_created_at FROM community_pins p JOIN community_messages m ON m.id=p.message_id WHERE p.channel_id=? AND m.deleted_at IS NULL ORDER BY p.created_at DESC LIMIT 50",x[1]));
  const profiles=await getSupabaseProfiles(env,u._accessToken,rows.map(row=>row.author_id));
  return json({items:rows.map(row=>{const profile=profiles.get(String(row.author_id)),person=profile?profileFromRow(profile):null;let media=[];try{media=JSON.parse(row.media_json||"[]")}catch{}return{id:row.message_id,text:row.body,media,img:media[0]?.url||media[0]||"",name:person?.name||"ユーザー",handle:person?.handle||"",avatar:person?.avatar||"",pinnedBy:row.pinned_by,createdAt:row.created_at,messageCreatedAt:row.message_created_at}})});
 }
 x=p.match(/^\/channels\/([^/]+)\/pins$/);
 if(x&&m==="POST"){
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT r.name AS role,r.permissions_json FROM community_channels c JOIN community_members m ON m.community_id=c.community_id LEFT JOIN community_roles r ON r.id=m.role_id WHERE c.id=? AND m.user_id=?",x[1],u.id));
  if(!isSuperAdmin(u)&&!communityRoleAllows(member,"moderateMessages"))return bad("メッセージを固定できる権限がありません",403);
  const b=await body(request),message=await first(stmt(env.DB_COMMUNITY,"SELECT id FROM community_messages WHERE id=? AND channel_id=? AND deleted_at IS NULL",String(b.messageId||""),x[1]));
  if(!message)return bad("固定するメッセージが見つかりません",404);
  await run(stmt(env.DB_COMMUNITY,"INSERT OR IGNORE INTO community_pins(channel_id,message_id,pinned_by,created_at) VALUES(?,?,?,?)",x[1],message.id,u.id,now()));
  return json({ok:true});
 }
 x=p.match(/^\/channels\/([^/]+)\/pins\/([^/]+)$/);
 if(x&&m==="DELETE"){
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT r.name AS role,r.permissions_json FROM community_channels c JOIN community_members m ON m.community_id=c.community_id LEFT JOIN community_roles r ON r.id=m.role_id WHERE c.id=? AND m.user_id=?",x[1],u.id));
  if(!isSuperAdmin(u)&&!communityRoleAllows(member,"moderateMessages"))return bad("メッセージを固定できる権限がありません",403);
  await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_pins WHERE channel_id=? AND message_id=?",x[1],x[2]));
  return json({ok:true});
 }
x=p.match(/^\/channels\/([^/]+)\/messages\/([^/]+)\/readers$/);
 if(x&&m==="GET"){
  const channel=await first(stmt(env.DB_COMMUNITY,"SELECT community_id FROM community_channels WHERE id=?",x[1]));
  if(!channel)return bad("チャンネルが見つかりません",404);
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_members WHERE community_id=? AND user_id=?",channel.community_id,u.id));
  if(!member&&!isSuperAdmin(u))return bad("チャンネルに参加していません",403);
  const message=await first(stmt(env.DB_COMMUNITY,"SELECT id,author_id FROM community_messages WHERE id=? AND channel_id=? AND deleted_at IS NULL",x[2],x[1]));
  if(!message)return bad("メッセージが見つかりません",404);
  if(String(message.author_id)!==String(u.id))return bad("自分が送信したメッセージの既読一覧だけ取得できます",403);
  const readers=await all(stmt(env.DB_COMMUNITY,"SELECT r.user_id,r.read_at FROM community_message_reads r JOIN community_members m ON m.community_id=? AND m.user_id=r.user_id WHERE r.message_id=? AND r.user_id<>? ORDER BY r.read_at DESC",channel.community_id,x[2],u.id));
  const profiles=await getSupabaseProfiles(env,u._accessToken,readers.map(row=>row.user_id));
  return json({items:readers.map(row=>{const profile=profiles.get(String(row.user_id)),person=profile?profileFromRow(profile):null;return{id:row.user_id,name:person?.name||"ユーザー",handle:person?.handle||"",avatar:person?.avatar||"",readAt:row.read_at};})});
 }
 x=p.match(/^\/channels\/([^/]+)\/messages$/);
 if(x&&m==="GET"){
  const channelId=x[1],member=await first(stmt(env.DB_COMMUNITY,"SELECT cc.community_id,cr.permissions_json,cm.user_id AS member_user_id FROM community_channels cc LEFT JOIN community_members cm ON cm.community_id=cc.community_id AND cm.user_id=? LEFT JOIN community_roles cr ON cr.id=cm.role_id WHERE cc.id=?",u.id,channelId));
  if(!member||(!member.member_user_id&&!isSuperAdmin(u)))return bad("チャンネルに参加していません",403); // スーパー管理者は未参加でも閲覧可。コミュニティIDはチャンネルから取得する。
  const limit=Math.min(60,Math.max(1,Number(url.searchParams.get("limit")||50)));
  const before=String(url.searchParams.get("before")||""),beforeId=String(url.searchParams.get("beforeId")||"");
  const after=String(url.searchParams.get("after")||""),afterId=String(url.searchParams.get("afterId")||"");
  const cursorFilter=after?"AND (m.created_at>? OR (m.created_at=? AND m.id>?)) ":before?"AND (m.created_at<? OR (m.created_at=? AND m.id<?)) ":"";
  const direction=after?"ASC":"DESC";
  const sql="SELECT m.*,EXISTS(SELECT 1 FROM community_pins p WHERE p.channel_id=m.channel_id AND p.message_id=m.id) AS pinned FROM community_messages m WHERE m.channel_id=? AND m.deleted_at IS NULL "+cursorFilter+"ORDER BY m.created_at "+direction+",m.id "+direction+" LIMIT ?";
  const rows=after?await all(stmt(env.DB_COMMUNITY,sql,channelId,after,after,afterId,limit+1)):before?await all(stmt(env.DB_COMMUNITY,sql,channelId,before,before,beforeId,limit+1)):await all(stmt(env.DB_COMMUNITY,sql,channelId,limit+1));
  const hasMore=rows.length>limit,page=rows.slice(0,limit),last=page[page.length-1];
  const next=hasMore&&last?(after?{after:last.created_at,afterId:last.id}:{before:last.created_at,beforeId:last.id}):null;
  if(!after)page.reverse();
  const messageIds=page.map(row=>String(row.id)),authorIds=page.map(row=>String(row.author_id));
  const marks=messageIds.map(()=>"?").join(",");
  const ownMessageIds=page.filter(row=>String(row.author_id)===String(u.id)).map(row=>String(row.id));
  const ownMarks=ownMessageIds.map(()=>"?").join(",");
  const [memberCountRow,readCountRows,reactionRows]=await Promise.all([
   first(stmt(env.DB_COMMUNITY,"SELECT COUNT(*) AS count FROM community_members WHERE community_id=?",member.community_id)),
   ownMessageIds.length?all(stmt(env.DB_COMMUNITY,"SELECT message_id,COUNT(*) AS count FROM community_message_reads WHERE message_id IN ("+ownMarks+") AND user_id<>? GROUP BY message_id",...ownMessageIds,u.id)):[],
   messageIds.length&&env.DB_LIKES?all(stmt(env.DB_LIKES,"SELECT message_id,user_id,reaction FROM community_message_reactions WHERE message_id IN ("+marks+")",...messageIds)):[]
  ]);
  const memberCount=Number(memberCountRow?.count||0),readCounts=new Map(readCountRows.map(row=>[String(row.message_id),Number(row.count||0)]));
  const [profiles,botProfiles]=await Promise.all([getSupabaseProfiles(env,u._accessToken,authorIds),getBotProfilesByUserIds(env,authorIds)]);
  const reactions=new Map();
  for(const reaction of reactionRows){const key=String(reaction.message_id),emoji=String(reaction.reaction||"❤️");if(!reactions.has(key))reactions.set(key,{});if(!Array.isArray(reactions.get(key)[emoji]))reactions.get(key)[emoji]=[];reactions.get(key)[emoji].push(String(reaction.user_id));}
  const items=page.map(row=>{
   const profile=profiles.get(String(row.author_id)),person=profile?profileFromRow(profile):null;let extras={},media=[];
   try{extras=JSON.parse(row.payload||"{}")}catch{}try{media=JSON.parse(row.media_json||"[]")}catch{}
   if(extras.sticker)extras.sticker=normalizeStoredSticker(extras.sticker);
   const mine=String(row.author_id)===String(u.id),readCount=mine?Number(readCounts.get(String(row.id))||0):0;
   const bot=botProfiles.get(String(row.author_id));
   return{...extras,id:row.id,uid:row.author_id,name:bot?.name||extras.bot?.name||person?.name||(mine?u.name:"ユーザー"),handle:bot?.handle||extras.bot?.handle||person?.handle||"",avatar:bot?.avatar||extras.bot?.icon||person?.avatar||"",bio:bot?.bio||extras.bot?.description||person?.bio||"",banner:bot?.banner||"",link:bot?.link||"",socials:bot?.socials||{},text:row.body,img:media[0]?.url||media[0]||"",media,ts:row.created_at,mine,isBot:!!bot||!!extras.bot,botId:bot?.botId||extras.bot?.id||"",edited:!!row.edited_at,replyTo:extras.replyTo||row.reply_to||null,pinned:!!row.pinned,reactions:reactions.get(String(row.id))||{},readBy:[],readCount,readTotal:mine?Math.max(0,memberCount-1):0};
  });
  // 投票・イベントIDをページ単位で集約し、N+1クエリを固定数のバッチ取得へ置き換える。
  const pollIds=[...new Set(items.map(item=>String(item.pollId||"").trim()).filter(Boolean))];
  const eventIds=[...new Set(items.map(item=>String(item.eventId||"").trim()).filter(Boolean))];
  const pollMarks=pollIds.map(()=>"?").join(",");
  const eventMarks=eventIds.map(()=>"?").join(",");
  const [pollRows,eventRows]=await Promise.all([
   pollIds.length?all(stmt(env.DB_COMMUNITY,"SELECT * FROM community_polls WHERE channel_id=? AND id IN ("+pollMarks+")",channelId,...pollIds)):[],
   eventIds.length?all(stmt(env.DB_COMMUNITY,"SELECT * FROM community_events WHERE channel_id=? AND id IN ("+eventMarks+")",channelId,...eventIds)):[]
  ]);
  const validPollIds=pollRows.map(row=>String(row.id));
  const validEventIds=eventRows.map(row=>String(row.id));
  const validPollMarks=validPollIds.map(()=>"?").join(",");
  const validEventMarks=validEventIds.map(()=>"?").join(",");
  const [voteRows,rsvpRows]=await Promise.all([
   validPollIds.length?all(stmt(env.DB_COMMUNITY,
    "SELECT poll_id,option_index,COUNT(*) AS count,SUM(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS mine FROM community_poll_votes WHERE poll_id IN ("+validPollMarks+") GROUP BY poll_id,option_index",
    u.id,...validPollIds
   )):[],
   validEventIds.length?all(stmt(env.DB_COMMUNITY,
    "SELECT event_id,status,COUNT(*) AS count,SUM(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS mine FROM community_event_rsvps WHERE event_id IN ("+validEventMarks+") GROUP BY event_id,status",
    u.id,...validEventIds
   )):[]
  ]);
  const pollsById=new Map(pollRows.map(row=>[String(row.id),row]));
  const eventsById=new Map(eventRows.map(row=>[String(row.id),row]));
  const votesByPollId=new Map();
  for(const row of voteRows){
   const key=String(row.poll_id);
   if(!votesByPollId.has(key))votesByPollId.set(key,{counts:{},userVotes:[],total:0});
   const aggregate=votesByPollId.get(key),optionIndex=Number(row.option_index),count=Number(row.count||0);
   aggregate.counts[String(row.option_index)]=count;
   aggregate.total+=count;
   if(Number(row.mine||0)>0)aggregate.userVotes.push(optionIndex);
  }
  const rsvpsByEventId=new Map();
  for(const row of rsvpRows){
   const key=String(row.event_id);
   if(!rsvpsByEventId.has(key))rsvpsByEventId.set(key,{counts:{},myStatus:""});
   const aggregate=rsvpsByEventId.get(key);
   aggregate.counts[String(row.status)]=Number(row.count||0);
   if(Number(row.mine||0)>0)aggregate.myStatus=String(row.status||"");
  }
  for(const item of items){
   if(item.pollId){
    const poll=pollsById.get(String(item.pollId));
    if(poll){
     let options=[];try{options=JSON.parse(poll.options_json||"[]")}catch{}
     const aggregate=votesByPollId.get(String(poll.id))||{counts:{},userVotes:[],total:0};
     item.poll={id:poll.id,question:poll.question,options,allowMultiple:!!poll.allow_multiple,endsAt:poll.ends_at,counts:aggregate.counts,userVotes:aggregate.userVotes,total:aggregate.total};
    }
   }
   if(item.eventId){
    const event=eventsById.get(String(item.eventId));
    if(event){
     const aggregate=rsvpsByEventId.get(String(event.id))||{counts:{},myStatus:""};
     item.event={id:event.id,title:event.title,description:event.description,location:event.location,startsAt:event.starts_at,endsAt:event.ends_at,counts:aggregate.counts,myStatus:aggregate.myStatus};
    }
   }
  }
  return json({items,next});
 }
 if(x&&m==="POST"){
  const channelId=x[1],member=await first(stmt(env.DB_COMMUNITY,"SELECT cc.community_id,cr.permissions_json,cc.name AS channel_name,cm.user_id AS member_user_id FROM community_channels cc LEFT JOIN community_members cm ON cm.community_id=cc.community_id AND cm.user_id=? LEFT JOIN community_roles cr ON cr.id=cm.role_id WHERE cc.id=?",u.id,channelId));
  if(!member||(!member.member_user_id&&!isSuperAdmin(u)))return bad("チャンネルに参加していません",403); // スーパー管理者は未参加でも送信可能。コミュニティIDはチャンネルから取得する。
  if(!isSuperAdmin(u)&&!communityRoleAllows(member,"sendMessages"))return bad("送信権限がありません",403);
  const b=await body(request),mid=clientMessageId(b.clientId),ts=now(),messageText=String(b.text||"").slice(0,5000),media=normalizeChatMedia(b);
  const replyInfo=b.replyTo&&typeof b.replyTo==="object"?b.replyTo:null,replyId=replyInfo?String(replyInfo.id||""):String(b.replyTo||"");
  const sticker=await normalizeSticker(b.sticker,env);
  if(!isSuperAdmin(u)&&(media.length>0||sticker)&&!communityRoleAllows(member,"attachFiles"))return bad("画像・ファイルを添付する権限がありません",403);
  if(!messageText&&!media.length&&!sticker&&!b.pollId&&!b.eventId)return bad("文章、メディア、またはスタンプを追加してください",400);
  const payload={replyTo:replyInfo,forwardedFrom:b.forwardedFrom||null,sticker};
  if(b.pollId)payload.pollId=String(b.pollId);if(b.eventId)payload.eventId=String(b.eventId);
  const existing=await first(stmt(env.DB_COMMUNITY,"SELECT id,author_id,body,media_json,reply_to,payload,created_at FROM community_messages WHERE id=? AND channel_id=?",mid,channelId));
  if(existing){if(String(existing.author_id)!==String(u.id))return bad("メッセージIDが既に使用されています",409);let prior={},priorMedia=[];try{prior=JSON.parse(existing.payload||"{}")}catch{}try{priorMedia=JSON.parse(existing.media_json||"[]")}catch{}return json({id:existing.id,uid:u.id,name:u.name,handle:u.handle,text:existing.body||"",img:priorMedia[0]?.url||priorMedia[0]||"",media:priorMedia,ts:existing.created_at,mine:true,replyTo:prior.replyTo||existing.reply_to||null,forwardedFrom:prior.forwardedFrom||null,sticker:normalizeStoredSticker(prior.sticker)});}
  const moderationFailure=await checkCommunityPostModeration(env,member.community_id,channelId,u.id,messageText,ts);
  if(moderationFailure)return bad(moderationFailure.message,moderationFailure.status);
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_messages(id,channel_id,author_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",mid,channelId,u.id,messageText,JSON.stringify(media),replyId||null,JSON.stringify(payload),ts));
  const recipients=await all(stmt(env.DB_COMMUNITY,"SELECT m.user_id FROM community_members m JOIN community_channels c ON c.community_id=m.community_id WHERE c.id=? AND m.user_id<>?",channelId,u.id));
  const recipientIds=[...new Set(recipients.map(row=>String(row.user_id||"").trim()).filter(Boolean))];
  const [notificationSettingsByUser,mutedRecipientIds]=await Promise.all([
   loadRecipientNotificationSettings(env,recipientIds,member.community_id),
   loadMutedRecipientIds(env.DB_COMMUNITY,"community_channel_settings","channel_id",channelId,recipientIds)
  ]);
  const notificationRecipientIds=recipientIds.filter(userId=>!mutedRecipientIds.has(userId));
  const messageEvent={type:"community_message",channelId,message:{id:mid,text:messageText,img:media[0]?.url||media[0]||"",media,ts,...realtimeSenderFields(u),replyTo:replyInfo,forwardedFrom:payload.forwardedFrom,sticker:normalizeStoredSticker(payload.sticker)}};
  await broadcastToRecipients(env,recipientIds,messageEvent,REALTIME_FANOUT_CONCURRENCY,async recipientId=>{
   if(mutedRecipientIds.has(recipientId))return "delivered";
   const result=await notify(env,recipientId,u.id,"community",u.name+"さんが #"+String(member.channel_name||"チャンネル")+" に投稿しました",{communityId:member.community_id,channelId,messageId:mid,handle:u.handle},ctx,u,{settingsBundle:notificationSettingsByUser.get(recipientId),includeDeliveryState:true});
   return result?.deliveryState||"delivered";
  });
  if(replyId){
   const parent=await first(stmt(env.DB_COMMUNITY,"SELECT author_id,body FROM community_messages WHERE id=? AND channel_id=? AND deleted_at IS NULL",replyId,channelId));
   if(parent&&notificationRecipientIds.includes(String(parent.author_id)))await notify(env,parent.author_id,u.id,"reply",u.name+"さんがあなたのメッセージに返信しました",{communityId:member.community_id,channelId,messageId:mid,replyTo:replyId,snippet:messageText.slice(0,180)},ctx,u);
  }
  await notifyMentions(env,u,messageText,{communityId:member.community_id,channelId,messageId:mid},[],notificationRecipientIds,ctx);
  await dispatchBotCommunityMessage(env,ctx,member.community_id,channelId,{id:mid,uid:u.id,name:u.name,text:messageText,ts});
  return json({id:mid,uid:u.id,name:u.name,handle:u.handle,text:messageText,img:media[0]?.url||media[0]||"",media,ts,mine:true,replyTo:replyInfo,forwardedFrom:payload.forwardedFrom,sticker:payload.sticker},201);
 }
 x=p.match(/^\/channels\/([^/]+)$/);
 if(x&&m==="PATCH"){
  const b=await body(request),member=await first(stmt(env.DB_COMMUNITY,"SELECT c.community_id,r.name AS role,r.permissions_json FROM community_channels c LEFT JOIN community_members m ON m.community_id=c.community_id AND m.user_id=? LEFT JOIN community_roles r ON r.id=m.role_id WHERE c.id=?",u.id,x[1]));
  if(!member)return bad("チャンネルが見つかりません",404);
  if(!isSuperAdmin(u)&&(!member.role||!communityRoleAllows(member,"manageChannels")))return bad("チャンネルを管理できる権限がありません",403);
  await run(stmt(env.DB_COMMUNITY,"UPDATE community_channels SET name=COALESCE(?,name),topic=COALESCE(?,topic) WHERE id=?",b.name?String(b.name).trim().slice(0,50):null,b.topic!=null?String(b.topic).slice(0,200):null,x[1]));
  return json({ok:true});
 }
 if(x&&m==="DELETE"){
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT c.community_id,r.name AS role,r.permissions_json FROM community_channels c LEFT JOIN community_members m ON m.community_id=c.community_id AND m.user_id=? LEFT JOIN community_roles r ON r.id=m.role_id WHERE c.id=?",u.id,x[1]));
  if(!member)return bad("チャンネルが見つかりません",404);
  if(!isSuperAdmin(u)&&(!member.role||!communityRoleAllows(member,"manageChannels")))return bad("チャンネルを管理できる権限がありません",403);
  const count=await first(stmt(env.DB_COMMUNITY,"SELECT COUNT(*) AS n FROM community_channels WHERE community_id=?",member.community_id));
  if(Number(count?.n||0)<=1)return bad("最後のチャンネルは削除できません",409);
  const channelMessages=await all(stmt(env.DB_COMMUNITY,"SELECT media_json FROM community_messages WHERE channel_id=?",x[1]));
  await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_messages WHERE channel_id=?",x[1]));
  await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_channels WHERE id=?",x[1]));
  await deleteCloudinaryMediaAfterContentRemoval(env,channelMessages.map(row=>row.media_json),"channel-delete");
  return json({ok:true});
 }
 x=p.match(/^\/channels\/([^/]+)\/messages\/([^/]+)$/);
 if(x&&m==="PATCH"){
  const b=await body(request),message=await first(stmt(env.DB_COMMUNITY,"SELECT * FROM community_messages WHERE id=? AND channel_id=?",x[2],x[1]));
  if(!message)return bad("メッセージが見つかりません",404);
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT c.community_id,r.name AS role,r.permissions_json,m.user_id AS member_user_id FROM community_channels c LEFT JOIN community_members m ON m.community_id=c.community_id AND m.user_id=? LEFT JOIN community_roles r ON r.id=m.role_id WHERE c.id=?",u.id,x[1]));
  if(!member)return bad("チャンネルが見つかりません",404);
  if(!member.member_user_id&&!isSuperAdmin(u))return bad("チャンネルに参加していません",403);
  if(String(message.author_id)!==String(u.id)&&!isSuperAdmin(u)&&!communityRoleAllows(member,"moderateMessages"))return bad("編集権限がありません",403);
  await run(stmt(env.DB_COMMUNITY,"UPDATE community_messages SET body=?,edited_at=? WHERE id=?",String(b.text||"").slice(0,5000),now(),x[2]));
  return json({ok:true});
 }
 if(x&&m==="DELETE"){
  const message=await first(stmt(env.DB_COMMUNITY,"SELECT * FROM community_messages WHERE id=? AND channel_id=?",x[2],x[1]));
  if(!message)return bad("メッセージが見つかりません",404);
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT c.community_id,r.name AS role,r.permissions_json,m.user_id AS member_user_id FROM community_channels c LEFT JOIN community_members m ON m.community_id=c.community_id AND m.user_id=? LEFT JOIN community_roles r ON r.id=m.role_id WHERE c.id=?",u.id,x[1]));
  if(!member)return bad("チャンネルが見つかりません",404);
  if(!member.member_user_id&&!isSuperAdmin(u))return bad("チャンネルに参加していません",403);
  if(String(message.author_id)!==String(u.id)&&!isSuperAdmin(u)&&!communityRoleAllows(member,"moderateMessages"))return bad("削除権限がありません",403);
  await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_messages WHERE id=?",x[2]));
  await deleteCloudinaryMediaAfterContentRemoval(env,message.media_json,"community-message-delete");
  return json({ok:true});
 }
 x=p.match(/^\/channels\/([^/]+)\/messages\/([^/]+)\/reactions$/);
 if(x&&m==="PUT"){
  const message=await first(stmt(env.DB_COMMUNITY,"SELECT m.author_id,c.community_id,c.id AS channel_id FROM community_messages m JOIN community_channels c ON c.id=m.channel_id JOIN community_members cm ON cm.community_id=c.community_id AND cm.user_id=? WHERE m.id=? AND m.channel_id=? AND m.deleted_at IS NULL",u.id,x[2],x[1]));
  if(!message)return bad("メッセージが見つかりません",404);
  const b=await body(request),emoji=String(b.emoji||"❤️");
  const existing=await first(stmt(env.DB_LIKES,"SELECT reaction FROM community_message_reactions WHERE message_id=? AND user_id=?",x[2],u.id));
  await run(stmt(env.DB_LIKES,"INSERT INTO community_message_reactions(message_id,user_id,reaction,created_at) VALUES(?,?,?,?) ON CONFLICT(message_id,user_id) DO UPDATE SET reaction=excluded.reaction,created_at=excluded.created_at",x[2],u.id,emoji,now()));
  if(!existing&&message.author_id!==u.id){
   const setting=await first(stmt(env.DB_COMMUNITY,"SELECT muted FROM community_channel_settings WHERE channel_id=? AND user_id=?",message.channel_id,message.author_id));
   if(Number(setting?.muted)!==1)await notify(env,message.author_id,u.id,"like",u.name+"さんがあなたのコミュニティメッセージにリアクションしました",{communityId:message.community_id,channelId:x[1],messageId:x[2],emoji},ctx,u);
  }
  return json({ok:true});
 }
 x=p.match(/^\/communities\/([^/]+)\/polls$/);
 if(x&&m==="POST"){
  const b=await body(request),channelId=String(b.channelId||""),member=await first(stmt(env.DB_COMMUNITY,"SELECT cc.id,cc.name,cm.community_id,cr.permissions_json FROM community_channels cc JOIN community_members cm ON cm.community_id=cc.community_id LEFT JOIN community_roles cr ON cr.id=cm.role_id WHERE cc.id=? AND cc.community_id=? AND cm.user_id=?",channelId,x[1],u.id));
  if(!member&&!isSuperAdmin(u))return bad("チャンネルを選択してください",403); // [2026-12-15] スーパー管理者は未参加でも可
  if(!isSuperAdmin(u)&&!communityRoleAllows(member,"sendMessages"))return bad("投票を作成する権限がありません",403);
  const question=String(b.question||"").trim().slice(0,240),options=[...new Set((Array.isArray(b.options)?b.options:[]).map(value=>String(value||"").trim().slice(0,100)).filter(Boolean))].slice(0,8);
  if(!question||options.length<2)return bad("質問と2つ以上の選択肢を入力してください",400);
  const ts=now(),moderationFailure=await checkCommunityPostModeration(env,x[1],channelId,u.id,[question,...options].join(" "),ts);
  if(moderationFailure)return bad(moderationFailure.message,moderationFailure.status);
  const pollId=id(),messageId=id(),endsAt=Number(b.endsAt)||null;
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_polls(id,community_id,channel_id,created_by,question,options_json,allow_multiple,ends_at,created_at) VALUES(?,?,?,?,?,?,?,?,?)",pollId,x[1],channelId,u.id,question,JSON.stringify(options),b.allowMultiple?1:0,endsAt,ts));
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_messages(id,channel_id,author_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",messageId,channelId,u.id,"【投票】"+question,"[]",null,JSON.stringify({pollId}),ts));
  const recipients=await all(stmt(env.DB_COMMUNITY,"SELECT user_id FROM community_members WHERE community_id=? AND user_id<>?",x[1],u.id));
  const recipientIds=[...new Set(recipients.map(row=>String(row.user_id||"").trim()).filter(Boolean))];
  const [notificationSettingsByUser,mutedRecipientIds]=await Promise.all([
   loadRecipientNotificationSettings(env,recipientIds,x[1]),
   loadMutedRecipientIds(env.DB_COMMUNITY,"community_channel_settings","channel_id",channelId,recipientIds)
  ]);
  const messageEvent={type:"community_message",channelId,message:{id:messageId,text:"【投票】"+question,ts,...realtimeSenderFields(u),pollId}};
  await broadcastToRecipients(env,recipientIds,messageEvent,REALTIME_FANOUT_CONCURRENCY,async recipientId=>{
   if(mutedRecipientIds.has(recipientId))return "delivered";
   const result=await notify(env,recipientId,u.id,"community","新しい投票が作成されました",{communityId:x[1],channelId,messageId,pollId},ctx,u,{settingsBundle:notificationSettingsByUser.get(recipientId),includeDeliveryState:true});
   return result?.deliveryState||"delivered";
  });
  return json({id:pollId,messageId,question,options,allowMultiple:!!b.allowMultiple,endsAt},201);
 }
 x=p.match(/^\/community-polls\/([^/]+)\/votes$/);
 if(x&&m==="POST"){
  const poll=await first(stmt(env.DB_COMMUNITY,"SELECT p.*,m.user_id FROM community_polls p JOIN community_members m ON m.community_id=p.community_id AND m.user_id=? WHERE p.id=?",u.id,x[1]));
  if(!poll)return bad("投票が見つからないか、参加権限がありません",404);
  if(poll.ends_at&&Number(poll.ends_at)<=now())return bad("この投票は終了しました",409);
  let options=[];try{options=JSON.parse(poll.options_json||"[]")}catch{}
  const b=await body(request),selected=[...new Set((Array.isArray(b.options)?b.options:[]).map(Number))];
  if(!selected.length||selected.some(index=>!Number.isInteger(index)||index<0||index>=options.length))return bad("選択肢が正しくありません",400);
  if(!Number(poll.allow_multiple)&&selected.length>1)return bad("この投票では1つだけ選択できます",400);
  await run(stmt(env.DB_COMMUNITY,"DELETE FROM community_poll_votes WHERE poll_id=? AND user_id=?",x[1],u.id));
  for(const optionIndex of selected)await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_poll_votes(poll_id,option_index,user_id,created_at) VALUES(?,?,?,?)",x[1],optionIndex,u.id,now()));
  const votes=await all(stmt(env.DB_COMMUNITY,"SELECT option_index,COUNT(*) AS count FROM community_poll_votes WHERE poll_id=? GROUP BY option_index",x[1]));
  return json({ok:true,counts:Object.fromEntries(votes.map(row=>[String(row.option_index),Number(row.count||0)])),selected});
 }
 x=p.match(/^\/communities\/([^/]+)\/events$/);
 if(x&&m==="POST"){
  const b=await body(request),channelId=String(b.channelId||""),member=await first(stmt(env.DB_COMMUNITY,"SELECT cc.id,cc.name,cm.community_id,cr.permissions_json FROM community_channels cc JOIN community_members cm ON cm.community_id=cc.community_id LEFT JOIN community_roles cr ON cr.id=cm.role_id WHERE cc.id=? AND cc.community_id=? AND cm.user_id=?",channelId,x[1],u.id));
  if(!member&&!isSuperAdmin(u))return bad("チャンネルを選択してください",403); // [2026-12-15] スーパー管理者は未参加でも可
  if(!isSuperAdmin(u)&&!communityRoleAllows(member,"sendMessages"))return bad("イベントを作成する権限がありません",403);
  const title=String(b.title||"").trim().slice(0,120),description=String(b.description||"").trim().slice(0,1000),location=String(b.location||"").trim().slice(0,180),startsAt=Number(b.startsAt);
  if(!title||!Number.isFinite(startsAt)||startsAt<=0)return bad("イベント名と開催日時を入力してください",400);
  const ts=now(),moderationFailure=await checkCommunityPostModeration(env,x[1],channelId,u.id,[title,description,location].join(" "),ts);
  if(moderationFailure)return bad(moderationFailure.message,moderationFailure.status);
  const eventId=id(),messageId=id(),endsAt=Number(b.endsAt)||null;
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_events(id,community_id,channel_id,created_by,title,description,location,starts_at,ends_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",eventId,x[1],channelId,u.id,title,description,location,startsAt,endsAt,ts));
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_messages(id,channel_id,author_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",messageId,channelId,u.id,"【イベント】"+title,"[]",null,JSON.stringify({eventId}),ts));
  const recipients=await all(stmt(env.DB_COMMUNITY,"SELECT user_id FROM community_members WHERE community_id=? AND user_id<>?",x[1],u.id));
  const recipientIds=[...new Set(recipients.map(row=>String(row.user_id||"").trim()).filter(Boolean))];
  const [notificationSettingsByUser,mutedRecipientIds]=await Promise.all([
   loadRecipientNotificationSettings(env,recipientIds,x[1]),
   loadMutedRecipientIds(env.DB_COMMUNITY,"community_channel_settings","channel_id",channelId,recipientIds)
  ]);
  const messageEvent={type:"community_message",channelId,message:{id:messageId,text:"【イベント】"+title,ts,...realtimeSenderFields(u),eventId}};
  await broadcastToRecipients(env,recipientIds,messageEvent,REALTIME_FANOUT_CONCURRENCY,async recipientId=>{
   if(mutedRecipientIds.has(recipientId))return "delivered";
   const result=await notify(env,recipientId,u.id,"community","新しいイベントが告知されました",{communityId:x[1],channelId,messageId,eventId},ctx,u,{settingsBundle:notificationSettingsByUser.get(recipientId),includeDeliveryState:true});
   return result?.deliveryState||"delivered";
  });
  return json({id:eventId,messageId,title,description,location,startsAt,endsAt},201);
 }
 x=p.match(/^\/community-events\/([^/]+)\/rsvp$/);
 if(x&&m==="POST"){
  const event=await first(stmt(env.DB_COMMUNITY,"SELECT e.id,e.community_id FROM community_events e JOIN community_members m ON m.community_id=e.community_id AND m.user_id=? WHERE e.id=?",u.id,x[1]));
  if(!event)return bad("イベントが見つからないか、参加権限がありません",404);
  const b=await body(request),status=String(b.status||"");
  if(!["going","interested","declined"].includes(status))return bad("参加状況が正しくありません",400);
  await run(stmt(env.DB_COMMUNITY,"INSERT INTO community_event_rsvps(event_id,user_id,status,updated_at) VALUES(?,?,?,?) ON CONFLICT(event_id,user_id) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at",x[1],u.id,status,now()));
  const rows=await all(stmt(env.DB_COMMUNITY,"SELECT status,COUNT(*) AS count FROM community_event_rsvps WHERE event_id=? GROUP BY status",x[1]));
  return json({ok:true,counts:Object.fromEntries(rows.map(row=>[row.status,Number(row.count||0)])),status});
 }
 x=p.match(/^\/communities\/([^/]+)\/search$/);
 if(x&&m==="GET"){
  const member=await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_members WHERE community_id=? AND user_id=?",x[1],u.id));
  if(!member&&!isSuperAdmin(u))return bad("コミュニティに参加していません",403); // [2026-12-15] スーパー管理者は未参加でも閲覧可
  const q="%"+String(url.searchParams.get("q")||"").slice(0,100)+"%";
  const rows=await all(stmt(env.DB_COMMUNITY,"SELECT m.*,c.name AS channel_name FROM community_messages m JOIN community_channels c ON c.id=m.channel_id WHERE c.community_id=? AND m.body LIKE ? AND m.deleted_at IS NULL ORDER BY m.created_at DESC LIMIT 50",x[1],q));
  const profiles=await getSupabaseProfiles(env,u._accessToken,rows.map(row=>row.author_id));
  return json(rows.map(row=>{const profileRow=profiles.get(String(row.author_id)),person=profileRow?profileFromRow(profileRow):null;return{id:row.id,chid:row.channel_id,channel:row.channel_name,name:person?.name||(row.author_id===u.id?u.name:"ユーザー"),handle:person?.handle||"",avatar:person?.avatar||"",bio:person?.bio||"",text:row.body,ts:row.created_at};}));
 }
 const communityNotificationSettingsMatch=p.match(/^\/communities\/([^/]+)\/notification-settings$/);
 if(communityNotificationSettingsMatch&&(m==="GET"||m==="PUT")){
  const communityId=String(communityNotificationSettingsMatch[1]||"");
  const membership=await first(stmt(env.DB_COMMUNITY,"SELECT 1 AS member FROM community_members WHERE community_id=? AND user_id=? LIMIT 1",communityId,u.id));
  if(!membership)return bad("コミュニティに参加していません",403);
  if(m==="GET")return json(await getCommunityNotificationSettings(env,u.id,communityId));
  return json(await saveCommunityNotificationSettings(env,u.id,communityId,await body(request)));
 }
 if(p==="/notification-settings"&&m==="GET")return json(await getNotificationSettings(env,u.id));
 if(p==="/notification-settings"&&m==="PUT"){
  const settings=await saveNotificationSettings(env,u.id,await body(request));
  return json(settings);
 }
 if(p==="/notifications/follow"&&m==="POST"){
  const b=await body(request),targetUserId=String(b.targetUserId||"");
  if(!PROFILE_UUID.test(targetUserId)||targetUserId===String(u.id))return bad("フォロー通知の対象が正しくありません",400);
  if(!env.DB_SOCIAL)return bad("通知データベースに接続できません",503);
  const following=await getSupabaseFollowingIds(env,u._accessToken,u.id);
  if(!following.has(targetUserId))return bad("フォロー関係を確認できません",403);
  let followBack=false;
  try{
   const targetFollowing=await getSupabaseFollowingIds(env,u._accessToken,targetUserId);
   followBack=targetFollowing.has(String(u.id));
  }catch(error){
   console.warn("[follow-notification] reciprocal relation lookup failed",String(error?.message||error).slice(0,160));
  }
  const kind=followBack?"follow_back":"follow";
  const recent=await first(stmt(env.DB_SOCIAL,
   "SELECT id FROM notifications WHERE user_id=? AND actor_id=? AND kind IN ('follow','follow_back') AND created_at>=? ORDER BY created_at DESC LIMIT 1",
   targetUserId,u.id,now()-60000
  ));
  if(recent)return json({ok:true,duplicate:true,notificationId:String(recent.id)});
  const message=String(u.name||u.handle||"ユーザー")+"さんがあなたをフォローしました";
  const notification=await notify(env,targetUserId,u.id,kind,message,{handle:String(u.handle||"")},ctx,u);
  return json({ok:true,notificationId:notification?.id||null,skipped:notification?null:"notification_disabled_or_blocked"});
 }
 if(p==="/notifications"&&m==="GET"){
  const paged=url.searchParams.has("limit")||url.searchParams.has("before")||url.searchParams.has("after");
  const retentionCutoff=Date.now()-30*86400000;
  const after=String(url.searchParams.get("after")||""),afterId=String(url.searchParams.get("afterId")||"");
  const before=String(url.searchParams.get("before")||""),beforeId=String(url.searchParams.get("beforeId")||"");
  const limit=Math.min(60,Math.max(1,Number(url.searchParams.get("limit")||20)));
  const rows=after
   ?await all(stmt(env.DB_SOCIAL,"SELECT * FROM notifications WHERE user_id=? AND created_at>=? AND (created_at>? OR (created_at=? AND id>?)) ORDER BY created_at ASC,id ASC LIMIT ?",u.id,retentionCutoff,after,after,afterId,limit+1))
   :before
    ?await all(stmt(env.DB_SOCIAL,"SELECT * FROM notifications WHERE user_id=? AND created_at>=? AND (created_at<? OR (created_at=? AND id<?)) ORDER BY created_at DESC,id DESC LIMIT ?",u.id,retentionCutoff,before,before,beforeId,limit+1))
    :await all(stmt(env.DB_SOCIAL,"SELECT * FROM notifications WHERE user_id=? AND created_at>=? ORDER BY created_at DESC,id DESC LIMIT ?",u.id,retentionCutoff,limit+1));
  const page=rows.slice(0,limit),last=page[page.length-1],hasMore=rows.length>limit;
  const next=hasMore&&last?(after?{after:last.created_at,afterId:last.id}:{before:last.created_at,beforeId:last.id}):null;
  const settings=await getNotificationSettings(env,u.id),communitySettingsCache=new Map(),allowed=[];
  for(const row of page){
   const extra=JSON.parse(row.payload||"{}");
   if(!notificationPassesGlobalSettings(settings,row.kind,row.body,extra))continue;
   if(!await communityNotificationAllowed(env,u.id,row.kind,extra,communitySettingsCache))continue;
   allowed.push(row);
  }
  const profiles=await getSupabaseProfiles(env,u._accessToken,allowed.map(row=>row.actor_id));
  const items=allowed.map(row=>{const extra=JSON.parse(row.payload||"{}"),profileRow=profiles.get(String(row.actor_id)),actor=profileRow?profileFromRow(profileRow):null;const text=row.kind==="follow"?((actor?.name||"ユーザー")+"さんがあなたをフォローしました"):row.body;return{...extra,id:row.id,text,actorId:row.actor_id,actorName:extra.systemActorName||actor?.name||"",actorHandle:actor?.handle||"",actorAvatar:actor?.avatar||"",actorBio:actor?.bio||"",ts:row.created_at,read:!!row.read_at,kind:row.kind};});
  // Count all retained unread notifications without fetching their rows.
  let unreadCount;
  if(url.searchParams.get("includeUnreadCount")==="1"){
   const countRow=await first(stmt(env.DB_SOCIAL,"SELECT COUNT(*) AS count FROM notifications WHERE user_id=? AND created_at>=? AND read_at IS NULL",u.id,retentionCutoff));
   unreadCount=Math.max(0,Number(countRow?.count)||0);
  }
  return json(paged?{items,next,...(unreadCount===undefined?{}:{unreadCount})}:items);
 }
 if(p==="/notifications/read"&&m==="POST"){
  // With ids, mark only those owned notifications; without ids, mark the current unread snapshot.
  // D1 permits 100 bound variables; the two fixed values leave room for at most 98 IDs.
  const readRequest=await body(request);
  let notificationIds=[];
  if(Object.prototype.hasOwnProperty.call(readRequest||{},"ids")){
   if(!Array.isArray(readRequest.ids)||!readRequest.ids.length||readRequest.ids.length>200)return bad("通知IDを1〜200件で指定してください",400);
   notificationIds=[...new Set(readRequest.ids.map(value=>String(value||"")).filter(value=>PROFILE_UUID.test(value)))];
   if(!notificationIds.length)return bad("通知IDが正しくありません",400);
  }else{
   const rows=await all(stmt(env.DB_SOCIAL,"SELECT id FROM notifications WHERE user_id=? AND read_at IS NULL ORDER BY created_at DESC",u.id));
   notificationIds=[...new Set(rows.map(row=>String(row.id||"")).filter(value=>PROFILE_UUID.test(value)))];
  }
  const readAt=now();
  let updated=0;
  for(let offset=0;offset<notificationIds.length;offset+=90){
   const batch=notificationIds.slice(offset,offset+90),placeholders=batch.map(()=>"?").join(",");
   const result=await run(stmt(env.DB_SOCIAL,
    "UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL AND id IN ("+placeholders+")",
    readAt,u.id,...batch
   ));
   updated+=Number(result?.meta?.changes||0);
  }
  return json({ok:true,updated});
 }
 x=p.match(/^\/notifications\/([^/]+)\/read$/);
 if(x&&m==="POST"){
  const notificationId=String(x[1]||"");
  if(!PROFILE_UUID.test(notificationId))return bad("通知IDが正しくありません",400);
  const owned=await first(stmt(env.DB_SOCIAL,"SELECT id FROM notifications WHERE id=? AND user_id=? LIMIT 1",notificationId,u.id));
  if(!owned)return bad("通知が見つかりません",404);
  // Save the local read receipt first; bridge synchronization must not block the UI.
  const result=await run(stmt(env.DB_SOCIAL,"UPDATE notifications SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL",now(),notificationId,u.id));
  const updated=Number(result?.meta?.changes||0);
  return json({ok:true,updated});
 }
 x=p.match(/^\/users\/([^/]+)\/block$/);
 if(x&&(m==="PUT"||m==="DELETE")){
  const target=await resolveUserId(env,x[1],u._accessToken);
  if(!target)return bad("ユーザーが見つかりません",404);
  if(target===u.id)return bad("自分自身はブロックできません",400);
  if(!env.DB_SOCIAL)return bad("ブロック情報データベースに接続できません",503);
  if(m==="PUT"){
   await run(stmt(env.DB_SOCIAL,"INSERT INTO blocks(blocker_id,blocked_id,created_at) VALUES(?,?,?) ON CONFLICT(blocker_id,blocked_id) DO NOTHING",u.id,target,now()));
   try{
    const followsQuery=new URLSearchParams({follower_id:"eq."+u.id,following_id:"eq."+target});
    await supabaseRest(env,u._accessToken,"follows?"+followsQuery.toString(),{method:"DELETE",prefer:"return=minimal"});
   }catch(error){console.warn("[kuro-sns-worker] blocked user follow cleanup failed",{userId:u.id,targetId:target,error:String(error?.message||error).slice(0,160)})}
   return json({ok:true,blocked:true});
  }
  const removed=await run(stmt(env.DB_SOCIAL,"DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?",u.id,target));
  return json({ok:true,blocked:false,updated:Number(removed?.meta?.changes||0)});
 }
 x=p.match(/^\/users\/([^/]+)$/);
 if(x&&m==="GET"){
  const requestedHandle=String(x[1]||"").trim().toLowerCase();
  if(env.DB_SOCIAL&&/^[a-z0-9_]{3,32}$/.test(requestedHandle)){
   const botRow=await first(stmt(env.DB_SOCIAL,
    "SELECT b.id,b.bot_user_id,b.owner_user_id,b.handle,b.name,b.description,b.icon_url,b.banner_url,b.website_url,b.social_links_json,b.status,b.visibility FROM bots b WHERE lower(b.handle)=? AND b.status<>'deleted' LIMIT 1",
    requestedHandle
   ));
   if(botRow){
    let canView=(botRow.visibility==="public"&&botRow.status==="approved")||String(botRow.owner_user_id)===String(u.id);
    if(!canView&&env.DB_COMMUNITY&&["draft","approved"].includes(String(botRow.status))){
     const installations=await all(stmt(env.DB_SOCIAL,
      "SELECT community_id FROM bot_installations WHERE bot_id=? AND status='active' ORDER BY installed_at DESC LIMIT 100",
      botRow.id
     ));
     const communityIds=[...new Set(installations.map(row=>String(row.community_id||"")).filter(Boolean))];
     if(communityIds.length){
      const placeholders=communityIds.map(()=>"?").join(",");
      const membership=await first(stmt(env.DB_COMMUNITY,
       "SELECT 1 AS ok FROM community_members WHERE user_id=? AND community_id IN ("+placeholders+") LIMIT 1",
       u.id,...communityIds
      ));
      canView=!!membership;
     }
    }
    if(canView){
     const postCount=env.DB_POSTS?await first(stmt(env.DB_POSTS,"SELECT COUNT(*) AS posts FROM posts WHERE author_id=? AND parent_id IS NULL",botRow.bot_user_id)):null;
     return json({...botProfileFromRow(botRow),posts:Number(postCount?.posts||0),followers:0,following:0,isMe:String(botRow.owner_user_id)===String(u.id),isFollowing:false});
    }
   }
  }
  const target=await resolveUserId(env,x[1],u._accessToken);
  if(!target)return bad("ユーザーが見つかりません",404);
  if(await blocked(env,u.id,target))return bad("ブロック中のユーザーです",403);
  const row=await getSupabaseProfile(env,u._accessToken,target);
  if(!row)return bad("ユーザーが見つかりません",404);
  const person=profileFromRow(row);
  const [followers,following,postCount,relationRows]=await Promise.all([
   getSupabaseFollowCount(env,u._accessToken,"following_id",target),
   getSupabaseFollowCount(env,u._accessToken,"follower_id",target),
   first(stmt(env.DB_POSTS,"SELECT COUNT(*) AS posts FROM posts WHERE author_id=? AND parent_id IS NULL",target)),
   u.id
    ?supabaseRest(env,u._accessToken,"follows?"+new URLSearchParams({select:"follower_id",follower_id:"eq."+u.id,following_id:"eq."+target,limit:"1"}).toString())
    :Promise.resolve([])
  ]);
  const relation=!!u.id&&Array.isArray(relationRows)&&relationRows.length>0;
  return json({...person,followers,following,posts:Number(postCount?.posts||0),isMe:target===u.id,isFollowing:relation});
 }
 x=p.match(/^\/users\/([^/]+)\/(followers|following)$/);
 if(x&&m==="GET"){
  const target=await resolveUserId(env,x[1],u._accessToken);
  if(!target)return bad("ユーザーが見つかりません",404);
  if(await blocked(env,u.id,target))return bad("ブロック中のユーザーです",403);
  const isFollowers=x[2]==="followers";
  const relationColumn=isFollowers?"following_id":"follower_id";
  const idColumn=isFollowers?"follower_id":"following_id";
  const followQuery=new URLSearchParams({select:idColumn,[relationColumn]:"eq."+target,order:"created_at.desc",limit:"100"});
  const rows=await supabaseRest(env,u._accessToken,"follows?"+followQuery.toString());
  const visibleIds=[];
  for(const row of Array.isArray(rows)?rows:[]){
   const personId=String(row[idColumn]||"");
   if(PROFILE_UUID.test(personId)&&!await blocked(env,u.id,personId))visibleIds.push(personId);
  }
  const people=await getSupabaseProfiles(env,u._accessToken,visibleIds);
  return json(visibleIds.map(personId=>people.get(personId)).filter(Boolean).map(profileFromRow));
 }
 x=p.match(/^\/users\/([^/]+)\/follow$/);
 if(x&&(m==="PUT"||m==="DELETE")){
  const target=await resolveUserId(env,x[1],u._accessToken);
  if(!target)return bad("ユーザーが見つかりません",404);
  if(target===u.id)return bad("自分自身はフォローできません");
  if(await blocked(env,u.id,target))return bad("ブロック関係があるため操作できません",403);
  const query=new URLSearchParams({select:"follower_id",follower_id:"eq."+u.id,following_id:"eq."+target,limit:"1"});
  if(m==="PUT"){
   const existing=await supabaseRest(env,u._accessToken,"follows?"+query.toString());
   let inserted=false;
   if(!Array.isArray(existing)||!existing.length){
    const rows=await supabaseRest(env,u._accessToken,"follows?on_conflict=follower_id%2Cfollowing_id",{
     method:"POST",body:{follower_id:u.id,following_id:target},prefer:"resolution=ignore-duplicates,return=representation"
    });
    inserted=Array.isArray(rows)&&rows.length>0;
   }
   if(inserted)await notify(env,target,u.id,"follow","新しいフォローがあります",{},ctx,u);
  }else{
   await supabaseRest(env,u._accessToken,"follows?"+query.toString(),{method:"DELETE",prefer:"return=minimal"});
  }
  return json({ok:true});
 }
 if(p==="/followed-users"&&m==="GET"){
  const followingIds=[...await getSupabaseFollowingIds(env,u._accessToken,u.id)];
  if(!followingIds.length)return json([]);
  const profiles=await getSupabaseProfiles(env,u._accessToken,followingIds);
  const blockedIds=new Set();
  for(let offset=0;offset<followingIds.length;offset+=300){
   const chunk=followingIds.slice(offset,offset+300),marks=chunk.map(()=>"?").join(",");
   const rows=await all(stmt(env.DB_SOCIAL,
    "SELECT blocker_id,blocked_id FROM blocks WHERE (blocker_id=? AND blocked_id IN ("+marks+")) OR (blocked_id=? AND blocker_id IN ("+marks+"))",
    u.id,...chunk,u.id,...chunk
   ));
   for(const row of rows)blockedIds.add(String(row.blocker_id)===u.id?String(row.blocked_id):String(row.blocker_id));
  }
  const query=String(url.searchParams.get("q")||"").trim().toLocaleLowerCase();
  const people=followingIds.filter(target=>target!==u.id&&!blockedIds.has(target)&&profiles.has(target)).map(target=>{
   const person=profileFromRow(profiles.get(target));
   return {...person,isFollowing:true};
  }).filter(person=>!query||person.name.toLocaleLowerCase().includes(query)||person.handle.toLocaleLowerCase().includes(query));
  people.sort((a,b)=>a.name.localeCompare(b.name));
  return json(people);
 }
  if(p==="/search"&&m==="GET"){
   const query=String(url.searchParams.get("q")||"").trim().slice(0,80),type=String(url.searchParams.get("type")||"posts").toLowerCase();
   if(!query)return json({items:[],next:null});
   if(!["posts","users","communities","hashtags","messages","images"].includes(type))return bad("検索分類が正しくありません",400);
   const pattern="%"+query+"%";
   if(type==="users"){
    const safeQuery=query.replace(/[^\p{L}\p{N}_ -]/gu," ").replace(/\s+/g," ").trim();
    if(!safeQuery)return json({items:[],next:null});
    const params=new URLSearchParams({select:PROFILE_COLUMNS,order:"updated_at.desc",limit:"50"});
    if(safeQuery)params.set("or","(username.ilike.*"+safeQuery+"*,display_name.ilike.*"+safeQuery+"*)");
    const rows=await supabaseRest(env,u._accessToken,"profiles?"+params.toString()),items=[];
    const botRows=env.DB_SOCIAL?await all(stmt(env.DB_SOCIAL,"SELECT id,bot_user_id,handle,name,description,icon_url,banner_url,website_url,social_links_json,status FROM bots WHERE visibility='public' AND status='approved' AND (handle LIKE ? OR name LIKE ? OR description LIKE ?) ORDER BY updated_at DESC LIMIT 20","%"+safeQuery+"%","%"+safeQuery+"%","%"+safeQuery+"%")):[];
    for(const botRow of botRows)items.push({...botProfileFromRow(botRow),kind:"bot",isFollowing:false,followers:0,following:0,posts:0});
    for(const row of Array.isArray(rows)?rows:[]){if(String(row.id)===String(u.id)||await blocked(env,u.id,String(row.id)))continue;items.push({...profileFromRow(row),kind:"user"});if(items.length>=40)break}
    return json({items:items.slice(0,40),next:null});
   }
   if(type==="communities"){
    const rows=await all(stmt(env.DB_COMMUNITY,"SELECT c.id,c.name,c.description,c.settings_json,COUNT(cm2.user_id) AS member_count,EXISTS(SELECT 1 FROM community_members mine WHERE mine.community_id=c.id AND mine.user_id=?) AS is_member FROM communities c LEFT JOIN community_members cm2 ON cm2.community_id=c.id WHERE c.name LIKE ? OR c.description LIKE ? GROUP BY c.id ORDER BY c.updated_at DESC LIMIT 60",u.id,pattern,pattern));
    const items=rows.filter(row=>{const settings=parseCommunitySettings(row.settings_json);return Number(row.is_member)===1||(settings.discoverable!==false&&settings.private!==true)||String(row.id)===String(OFFICIAL_COMMUNITY_ID)&&!settings.private}).slice(0,40).map(row=>({id:row.id,name:row.name,desc:row.description||"",members:Number(row.member_count||0),isMember:Number(row.is_member)===1,official:String(row.id)===String(OFFICIAL_COMMUNITY_ID),kind:"community"}));
    return json({items,next:null});
   }
   if(type==="messages"){
    const directRows=env.DB_DM?await all(stmt(env.DB_DM,"SELECT m.*,c.id AS target_id FROM direct_messages m JOIN direct_participants p ON p.conversation_id=m.conversation_id AND p.user_id=? JOIN direct_conversations c ON c.id=m.conversation_id WHERE m.deleted_at IS NULL AND m.body LIKE ? ORDER BY m.created_at DESC,m.id DESC LIMIT 30",u.id,pattern)):[];
    const groupRows=env.DB_GROUP?await all(stmt(env.DB_GROUP,"SELECT m.*,g.title AS target_name FROM group_messages m JOIN group_members gm ON gm.group_id=m.group_id AND gm.user_id=? AND gm.left_at IS NULL JOIN group_conversations g ON g.id=m.group_id WHERE m.deleted_at IS NULL AND m.body LIKE ? AND json_extract(m.payload,'$.systemEvent') IS NULL ORDER BY m.created_at DESC,m.id DESC LIMIT 30",u.id,pattern)):[];
    const communityRows=env.DB_COMMUNITY?await all(stmt(env.DB_COMMUNITY,"SELECT m.*,ch.name AS channel_name,ch.community_id,c.name AS community_name FROM community_messages m JOIN community_channels ch ON ch.id=m.channel_id LEFT JOIN community_members cm ON cm.community_id=ch.community_id AND cm.user_id=? JOIN communities c ON c.id=ch.community_id WHERE (cm.user_id IS NOT NULL OR ?=1) AND m.deleted_at IS NULL AND m.body LIKE ? ORDER BY m.created_at DESC,m.id DESC LIMIT 30",u.id,isSuperAdmin(u)?1:0,pattern)):[];
    const candidates=[...directRows.map(row=>({...row,searchKind:"direct",conversationId:row.conversation_id,conversationName:"トーク",senderId:row.sender_id})),...groupRows.map(row=>({...row,searchKind:"group",conversationId:row.group_id,conversationName:row.target_name||"グループ",senderId:row.sender_id})),...communityRows.map(row=>({...row,searchKind:"community",senderId:row.author_id}))];
    const allowed=[];for(const row of candidates)if(!await blocked(env,u.id,String(row.senderId)))allowed.push(row);
    allowed.sort((a,b)=>(Number(b.created_at)||0)-(Number(a.created_at)||0));
    const page=allowed.slice(0,50),profiles=await getSupabaseProfiles(env,u._accessToken,page.map(row=>row.senderId));
    const items=page.map(row=>{const profile=profiles.get(String(row.senderId)),person=profile?profileFromRow(profile):null;return{id:row.id,kind:row.searchKind,conversationId:row.conversationId||"",conversationName:row.conversationName||row.community_name||"トーク",group:row.searchKind==="group",communityId:row.community_id||"",channelId:row.channel_id||"",channelName:row.channel_name||"",name:person?.name||(String(row.senderId)===String(u.id)?u.name:"ユーザー"),handle:person?.handle||"",avatar:person?.avatar||"",text:row.body||"",ts:row.created_at}});
    return json({items,next:null});
   }
   const rows=await all(stmt(env.DB_POSTS,"SELECT * FROM posts WHERE parent_id IS NULL AND (body LIKE ? OR media_json LIKE ?) ORDER BY created_at DESC LIMIT 150",pattern,pattern));
   const visible=[];for(const row of rows){
    if(await blocked(env,u.id,String(row.author_id)))continue;
    let media=[];try{media=JSON.parse(row.media_json||"[]")}catch{}media=Array.isArray(media)?media:[];
    if(type==="hashtags"){const tag=normalizeHashtag(query);if(!tag||!extractHashtags(row.body).includes(tag))continue}
    else if(type==="images"){media=media.filter(item=>String(item&&typeof item==="object"?item.type||"image":"image").toLowerCase()==="image");if(!media.length)continue}
    visible.push({...row,media});if(visible.length>=40)break;
   }
   const profiles=await getSupabaseProfiles(env,u._accessToken,visible.map(row=>row.author_id));
   const items=visible.map(row=>{const profile=profiles.get(String(row.author_id)),person=profile?profileFromRow(profile):null,imageMedia=row.media.filter(item=>String(item&&typeof item==="object"?item.type||"image":"image").toLowerCase()==="image");return{id:row.id,kind:type,authorId:row.author_id,name:person?.name||(String(row.author_id)===String(u.id)?u.name:"ユーザー"),handle:person?.handle||"",avatar:person?.avatar||"",text:row.body||"",media:row.media,imageUrl:mediaUrl(imageMedia[0]||row.media[0])||"",ts:row.created_at}});
   return json({items,next:null});
  }
 if(p==="/users"&&m==="GET"){
  const rawQuery=String(url.searchParams.get("q")||"").trim().slice(0,80);
  const safeQuery=rawQuery.replace(/[^\p{L}\p{N}_ -]/gu," ").replace(/\s+/g," ").trim();
  const params=new URLSearchParams({select:PROFILE_COLUMNS,order:"updated_at.desc",limit:"50"});
  if(safeQuery)params.set("or","(username.ilike.*"+safeQuery+"*,display_name.ilike.*"+safeQuery+"*)");
  const [people,followingIds]=await Promise.all([
   supabaseRest(env,u._accessToken,"profiles?"+params.toString()),
   getSupabaseFollowingIds(env,u._accessToken,u.id)
  ]);
  const visible=[];
  for(const row of Array.isArray(people)?people:[]){
   if(String(row.id)===u.id||await blocked(env,u.id,String(row.id)))continue;
   visible.push({...profileFromRow(row),isFollowing:followingIds.has(String(row.id))});
  }
  return json(visible);
 }
 if(p==="/trends"&&m==="GET"){
  const rows=await all(stmt(env.DB_POSTS,"SELECT body,created_at FROM posts WHERE parent_id IS NULL ORDER BY created_at DESC LIMIT 1500"));
  const counts=new Map(),recentCounts=new Map(),dayAgo=Date.now()-86400000;
  for(const row of rows){
   const stamp=Date.parse(String(row.created_at||""))||Number(row.created_at)||0;
   for(const tag of extractHashtags(row.body)){
    counts.set(tag,(counts.get(tag)||0)+1);
    if(stamp>=dayAgo)recentCounts.set(tag,(recentCounts.get(tag)||0)+1);
   }
  }
  return json([...counts.entries()].sort((a,b)=>(recentCounts.get(b[0])||0)-(recentCounts.get(a[0])||0)||b[1]-a[1]).slice(0,10).map(([tag,count])=>({tag:"#"+tag,count,recentCount:recentCounts.get(tag)||0})));
 }
 if(p==="/blocked-users"&&m==="GET"){
  const rows=await all(stmt(env.DB_SOCIAL,"SELECT blocked_id FROM blocks WHERE blocker_id=? ORDER BY created_at DESC",u.id));
  const profiles=await getSupabaseProfiles(env,u._accessToken,rows.map(row=>row.blocked_id));
  return json(rows.map(row=>{const person=profiles.get(String(row.blocked_id));const data=person?profileFromRow(person):null;return{id:row.blocked_id,name:data?.name||"ユーザー",handle:data?.handle||"",avatar:data?.avatar||"",bio:data?.bio||""};}));
 }
 if(p==="/reports"&&m==="POST"){
   const b=await body(request),type=String(b.type||"").trim(),targetId=String(b.id||"").trim();
   if(!REPORT_TARGET_TYPES.has(type))return bad("通報対象の種類が正しくありません",400);
   if(!PROFILE_UUID.test(targetId))return bad("通報対象IDが正しくありません",400);
   const reason=String(b.reason||"その他").trim(),details=String(b.details||"").trim().slice(0,1000);
   if(!REPORT_REASONS.has(reason))return bad("通報理由を選択してください",400);
   if(type==="user"&&targetId===String(u.id))return bad("自分自身は通報できません",400);
   const target=await getReportTarget(env,u,type,targetId,true);
   if(!target)return bad("通報対象が見つからないか、閲覧できません",404);
   if(String(target.authorId)===String(u.id))return bad("自分のコンテンツは通報できません",400);
   const cutoff=now()-24*60*60*1000;
   const recent=await first(stmt(env.DB_SOCIAL,"SELECT COUNT(*) AS n FROM reports WHERE reporter_id=? AND created_at>=?",u.id,cutoff));
   if(Number(recent?.n||0)>=20)return bad("通報回数の上限に達しました。時間をおいて再度お試しください",429);
   const duplicate=await first(stmt(env.DB_SOCIAL,"SELECT id FROM reports WHERE reporter_id=? AND target_type=? AND target_id=? AND created_at>=? LIMIT 1",u.id,type,targetId,cutoff));
   if(duplicate)return bad("この内容は既に通報されています",409);
   const reportId=id(),createdAt=now();
   await run(stmt(env.DB_SOCIAL,"INSERT INTO reports(id,reporter_id,target_type,target_id,reason,details,status,created_at) VALUES(?,?,?,?,?,?,?,?)",reportId,u.id,type,targetId,reason,details,"received",createdAt));
   return json({ok:true,id:reportId,status:"received"},201);
  }
  if(p==="/reports"&&m==="GET"){
   const status=String(url.searchParams.get("status")||"").trim(),limit=Math.max(1,Math.min(100,Number(url.searchParams.get("limit"))||50));
   if(status&&!["received","reviewing","resolved","dismissed"].includes(status))return bad("通報ステータスが正しくありません",400);
   const reportAdmin=await hasReportModerationAccess(u,env);
   let where=reportAdmin?"1=1":"reporter_id=?",args=reportAdmin?[]:[u.id];if(status){where+=" AND status=?";args.push(status)}
   const rows=await all(stmt(env.DB_SOCIAL,"SELECT id,reporter_id,target_type,target_id,reason,details,status,created_at,reviewed_by,reviewed_at,resolution_note FROM reports WHERE "+where+" ORDER BY created_at DESC LIMIT ?",...args,limit));
   const profiles=await getSupabaseProfiles(env,u._accessToken,rows.map(row=>row.reporter_id));
   return json(rows.map(row=>{const profileRow=profiles.get(String(row.reporter_id)),person=profileRow?profileFromRow(profileRow):null;return{...row,reporter:{id:row.reporter_id,name:person?.name||"ユーザー",handle:person?.handle||"",avatar:person?.avatar||""}}}));
  }
  const reportMatch=p.match(/^\/reports\/([^/]+)$/);
  if(reportMatch&&m==="GET"){
   const reportId=String(reportMatch[1]||"");if(!PROFILE_UUID.test(reportId))return bad("通報IDが正しくありません",400);
   const report=await first(stmt(env.DB_SOCIAL,"SELECT * FROM reports WHERE id=?",reportId));if(!report)return bad("通報が見つかりません",404);
   const reportAdmin=await hasReportModerationAccess(u,env);
   if(!reportAdmin&&String(report.reporter_id)!==String(u.id))return bad("閲覧権限がありません",403);
   const target=await getReportTarget(env,u,String(report.target_type||""),String(report.target_id||""),false);
   const reporterRow=await getSupabaseProfile(env,u._accessToken,report.reporter_id),reporter=reporterRow?profileFromRow(reporterRow):null;
   return json({report:{...report,reporter:{id:report.reporter_id,name:reporter?.name||"ユーザー",handle:reporter?.handle||"",avatar:reporter?.avatar||""}},target});
  }
  if(reportMatch&&m==="PATCH"){
   if(!await hasReportModerationAccess(u,env))return bad("通報を管理する権限がありません。KUROLABのModerator以上の管理者権限が必要です",403);
   const reportId=String(reportMatch[1]||"");if(!PROFILE_UUID.test(reportId))return bad("通報IDが正しくありません",400);
   const report=await first(stmt(env.DB_SOCIAL,"SELECT id FROM reports WHERE id=?",reportId));if(!report)return bad("通報が見つかりません",404);
   const b=await body(request),status=String(b.status||"");if(!["received","reviewing","resolved","dismissed"].includes(status))return bad("処理状態が正しくありません",400);
   const note=String(b.resolutionNote||"").trim().slice(0,500),reviewedAt=status==="received"?null:now(),reviewedBy=status==="received"?null:u.id;
   await run(stmt(env.DB_SOCIAL,"UPDATE reports SET status=?,reviewed_by=?,reviewed_at=?,resolution_note=? WHERE id=?",status,reviewedBy,reviewedAt,note,reportId));
   return json({ok:true,id:reportId,status});
  }
  const reportActionMatch=p.match(/^\/reports\/([^/]+)\/action$/);
  if(reportActionMatch&&m==="POST"){
   if(!await hasReportModerationAccess(u,env))return bad("通報を管理する権限がありません。KUROLABのModerator以上の管理者権限が必要です",403);
   const reportId=String(reportActionMatch[1]||"");if(!PROFILE_UUID.test(reportId))return bad("通報IDが正しくありません",400);
   const report=await first(stmt(env.DB_SOCIAL,"SELECT * FROM reports WHERE id=?",reportId));if(!report)return bad("通報が見つかりません",404);
   const b=await body(request);if(String(b.action||"")!=="delete_content")return bad("処理内容が正しくありません",400);
   const targetType=String(report.target_type||"");
   if(targetType==="user")return bad("ユーザーアカウントの削除はこの画面から実行できません",400);
   const submittedReasonCode=String(b.removalReasonCode||"").trim();
   const legacyResolutionNote=String(b.resolutionNote||"").trim().slice(0,500);
   // Older Kuroadmin builds do not send a reason code. Preserve their operator-entered
   // resolution note as an explicit "other" reason until the new admin UI is deployed.
   const reasonCode=submittedReasonCode||"other";
   const reasonText=MODERATION_DELETE_REASON_LABELS[reasonCode];
   const reasonDetail=submittedReasonCode
    ?String(b.removalReasonDetail||"").trim().slice(0,500)
    :(legacyResolutionNote&&legacyResolutionNote!=="通報に基づき対象コンテンツを削除"
      ?legacyResolutionNote
      :"通報内容の確認と運営による審査の結果、削除が必要と判断されました。");
   if(!reasonText)return bad("削除理由を選択してください",400);
   if(reasonCode==="other"&&!reasonDetail)return bad("「その他」の場合は削除理由の詳細を入力してください",400);
   await ensureModerationNotificationOutboxSchema(env.DB_SOCIAL);
   let outbox=await first(stmt(env.DB_SOCIAL,"SELECT * FROM moderation_notification_outbox WHERE report_id=? LIMIT 1",reportId));
   if(outbox&&String(outbox.reason_code)!==reasonCode)return bad("この通報には別の削除理由で処理待ち・処理済みの記録があります。通報履歴を確認してください",409);
   if(outbox&&String(outbox.state)==="sent")return json({ok:true,id:reportId,status:"resolved",contentRemoved:true,notificationSent:true,duplicate:true});
   if(!outbox){
    const target=await getReportTarget(env,u,targetType,String(report.target_id||""),false);
    if(!target||!PROFILE_UUID.test(String(target.authorId||"")))return bad("削除対象または投稿主を確認できません",404);
    const outboxId=id(),createdAt=now();
    await run(stmt(env.DB_SOCIAL,
     "INSERT OR IGNORE INTO moderation_notification_outbox(id,report_id,recipient_id,actor_id,target_type,target_id,reason_code,reason_text,reason_detail,moderator_id,state,attempts,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
     outboxId,reportId,String(target.authorId),null,targetType,String(report.target_id),reasonCode,reasonText,reasonDetail,String(u.id),"prepared",0,createdAt
    ));
    outbox=await first(stmt(env.DB_SOCIAL,"SELECT * FROM moderation_notification_outbox WHERE report_id=? LIMIT 1",reportId));
   }
   if(!outbox)return bad("削除通知の準備に失敗しました",503);
   if(String(outbox.state)==="cancelled")return bad("この削除処理はキャンセルされています。対象を再確認してください",409);
   if(String(outbox.state)==="prepared"){
    const exists=await moderationTargetStillExists(env,targetType,String(report.target_id||""));
    if(exists){
     const removed=await removeReportedContent(env,u,report);
     if(!removed&&await moderationTargetStillExists(env,targetType,String(report.target_id||""))){
      await run(stmt(env.DB_SOCIAL,"UPDATE moderation_notification_outbox SET state='cancelled',last_error='content_removal_failed' WHERE id=? AND state='prepared'",outbox.id));
      return bad("対象コンテンツを削除できませんでした。投稿はそのまま残っています",503);
     }
    }
    await run(stmt(env.DB_SOCIAL,"UPDATE moderation_notification_outbox SET state='ready',last_error='' WHERE id=? AND state='prepared'",outbox.id));
   }
   const note=String(b.resolutionNote||"通報に基づき対象コンテンツを削除").trim().slice(0,500);
   await run(stmt(env.DB_SOCIAL,"UPDATE reports SET status='resolved',reviewed_by=?,reviewed_at=?,resolution_note=? WHERE id=?",u.id,now(),note,reportId));
   outbox=await first(stmt(env.DB_SOCIAL,"SELECT * FROM moderation_notification_outbox WHERE id=? LIMIT 1",outbox.id));
   const delivery=await deliverModerationNotification(env,outbox);
   return json({ok:true,id:reportId,status:"resolved",contentRemoved:true,notificationSent:delivery.sent,notificationDelivery:delivery.deliveryState});
  }
  if(p==="/uploads/video/sign"&&m==="POST"){
   const cloudName=String(env.CLOUDINARY_CLOUD_NAME||"").trim();
   const apiKey=String(env.CLOUDINARY_API_KEY||"").trim();
   const apiSecret=String(env.CLOUDINARY_API_SECRET||"").trim();
   if(!cloudName||!apiKey||!apiSecret)return bad("Cloudinaryの認証設定が未完了です",503);
   const b=await body(request);
   const mime=String(b.mime||"").toLowerCase();
   const size=Number(b.size||0);
   if(!VIDEO_POST_MIME_TYPES.has(mime))return bad("動画はMP4・WebM・MOVに対応しています",415);
   if(!Number.isSafeInteger(size)||size<=0)return bad("動画ファイルの容量を確認できません",400);
   if(size>MAX_VIDEO_UPLOAD_BYTES)return bad("動画は100MB以下にしてください。現在のCloudinary契約上限です",413);
   const ownerId=String(u.id||"").replace(/[^A-Za-z0-9_-]/g,"").slice(0,64);
   if(!ownerId)return bad("ログイン情報を確認できません",401);
   const timestamp=Math.floor(Date.now()/1000);
   const folder="kurosns/user-media-30d";
   const publicId="kurosns_"+ownerId+"_"+randomHex(18);
   const tags="kurosns_retention_30d";
   const context="app=kurosns|retention=30_days|owner="+ownerId;
   const params={context,folder,public_id:publicId,tags,timestamp:String(timestamp)};
   const canonical=Object.keys(params).sort().map(key=>key+"="+params[key]).join("&");
   const signature=await cloudinarySha1Hex(canonical+apiSecret);
   return json({cloudName,apiKey,timestamp,signature,publicId,folder,tags,context,resourceType:"video",maxBytes:MAX_VIDEO_UPLOAD_BYTES,maxDurationSeconds:MAX_VIDEO_DURATION_SECONDS,expiresAt:timestamp+3600});
  }
  if(p==="/uploads/video/complete"&&m==="POST"){
   const cloudName=String(env.CLOUDINARY_CLOUD_NAME||"").trim();
   const apiKey=String(env.CLOUDINARY_API_KEY||"").trim();
   const apiSecret=String(env.CLOUDINARY_API_SECRET||"").trim();
   if(!cloudName||!apiKey||!apiSecret)return bad("Cloudinaryの認証設定が未完了です",503);
   const b=await body(request);
   const ownerId=String(u.id||"").replace(/[^A-Za-z0-9_-]/g,"").slice(0,64);
   const publicId=String(b.publicId||"").trim();
   const version=String(b.version||"").trim();
   const suppliedSignature=String(b.signature||"").trim().toLowerCase();
   if(!ownerId||!publicId.startsWith("kurosns_"+ownerId+"_"))return bad("この動画を登録する権限がありません",403);
   if(!/^\d{1,16}$/.test(version)||!/^[a-f0-9]{40}$/.test(suppliedSignature))return bad("Cloudinaryの完了情報が正しくありません",400);
   const expectedSignature=await cloudinarySha1Hex("public_id="+publicId+"&version="+version+apiSecret);
   let signatureDiff=expectedSignature.length^suppliedSignature.length;
   for(let index=0;index<Math.max(expectedSignature.length,suppliedSignature.length);index++)signatureDiff|=(expectedSignature.charCodeAt(index)||0)^(suppliedSignature.charCodeAt(index)||0);
   if(signatureDiff!==0)return bad("Cloudinaryの署名を確認できませんでした",403);
   const endpoint="https://api.cloudinary.com/v1_1/"+encodeURIComponent(cloudName)+"/resources/video/upload/"+encodeURIComponent(publicId);
   let detailsResponse,details;
   try{
    detailsResponse=await fetch(endpoint,{headers:{authorization:"Basic "+btoa(apiKey+":"+apiSecret),accept:"application/json"}});
    details=await parse(detailsResponse);
   }catch(error){
    console.error("[kurosns-video] Cloudinary metadata lookup failed",String(error?.message||error).slice(0,240));
    await enqueueCloudinaryUpload(env,{public_id:publicId,resource_type:"video"},now());
    return bad("動画の保存状態を確認できませんでした。時間をおいて再度お試しください",502);
   }
   if(!detailsResponse.ok||String(details?.public_id||"")!==publicId||String(details?.resource_type||"")!=="video"){
    await enqueueCloudinaryUpload(env,{public_id:publicId,resource_type:"video"},now());
    return bad("Cloudinaryに保存された動画を確認できませんでした",502);
   }
   const secureUrl=String(details.secure_url||"").trim();
   let parsedUrl;
   try{parsedUrl=new URL(secureUrl)}catch{return bad("Cloudinaryから動画URLを取得できませんでした",502)}
   if(parsedUrl.protocol!=="https:"||parsedUrl.hostname!=="res.cloudinary.com"||!parsedUrl.pathname.startsWith("/"+cloudName+"/video/upload/"))return bad("Cloudinaryの動画URLが正しくありません",502);
   const bytes=Number(details.bytes||0);
   const duration=Number(details.duration||0);
   if(!Number.isFinite(bytes)||bytes<=0||bytes>MAX_VIDEO_UPLOAD_BYTES){
    try{await destroyCloudinaryUpload(env,"video",publicId)}catch(error){console.warn("[kurosns-video] oversized upload cleanup failed",String(error?.message||error).slice(0,160))}
    return bad("動画は100MB以下にしてください。現在のCloudinary契約上限です",413);
   }
   if(!Number.isFinite(duration)||duration<=0||duration>MAX_VIDEO_DURATION_SECONDS){
    try{await destroyCloudinaryUpload(env,"video",publicId)}catch(error){console.warn("[kurosns-video] duration-limit cleanup failed",String(error?.message||error).slice(0,160))}
    return bad("動画は3分以内のものを選択してください",415);
   }
   const uploadedAt=Date.parse(String(details.created_at||""))||now();
   await enqueueCloudinaryUpload(env,details,uploadedAt);
   return json({url:secureUrl,type:"video",resourceType:"video",format:String(details.format||""),bytes,publicId,assetId:String(details.asset_id||""),createdAt:uploadedAt,duration});
  }
  if(p==="/uploads"&&m==="POST"){
   const cloudName=String(env.CLOUDINARY_CLOUD_NAME||"").trim();
   const apiKey=String(env.CLOUDINARY_API_KEY||"").trim();
   const apiSecret=String(env.CLOUDINARY_API_SECRET||"").trim();
   if(!cloudName||!apiKey||!apiSecret)return bad("Cloudinaryの認証設定が未完了です",503);
   const contentType=String(request.headers.get("content-type")||"application/octet-stream").split(";")[0].trim().toLowerCase();
   const isVideo=contentType.startsWith("video/");
   const isImage=contentType.startsWith("image/");
   if(isVideo&&!VIDEO_POST_MIME_TYPES.has(contentType))return bad("動画はMP4・WebM・MOVに対応しています",415);
   if(isImage&&!/^image\/(?:jpeg|png|webp|gif|avif|heic|heif|bmp|tiff?)$/.test(contentType))return bad("写真はJPEG・PNG・WebP・GIF・AVIF・HEIC・BMP・TIFF形式に対応しています",415);
   if(!isImage&&!isVideo&&!UPLOAD_OTHER_MIME_TYPES.test(contentType))return bad("このファイル形式はアップロードできません（音声・PDF・Office文書・テキスト・ZIPに対応しています）",415);
   const maxBytes=isVideo?50*1024*1024:10*1024*1024;
   const declaredLength=Number(request.headers.get("content-length")||0);
   if(declaredLength>maxBytes)return bad(isVideo?"動画は50MB以下にしてください":"画像・音声・文書は10MB以下にしてください",413);
   let fileBytes;
   try{fileBytes=await readRequestBytesLimited(request,maxBytes)}
   catch(error){if(Number(error?.status)===413)return bad(isVideo?"動画は50MB以下にしてください":"画像・音声・文書は10MB以下にしてください",413);throw error}
   if(!fileBytes.byteLength)return bad("アップロードするファイルが空です",400);
   const form=new FormData();
   form.append("file",new Blob([fileBytes],{type:contentType}));
   form.append("folder","kurosns/user-media-30d");
   form.append("tags","kurosns_retention_30d");
   form.append("context","app=kurosns|retention=30_days");
   let r;
   try{
    r=await fetch("https://api.cloudinary.com/v1_1/"+encodeURIComponent(cloudName)+"/auto/upload",{
     method:"POST",
     headers:{Authorization:"Basic "+btoa(apiKey+":"+apiSecret)},
     body:form
    });
   }catch(error){
    console.error(JSON.stringify({event:"kurosns_cloudinary_upload_network_error",message:String(error?.message||error).slice(0,240),ray:String(request.headers.get("cf-ray")||"")}));
    return bad("Cloudinaryに接続できませんでした。時間をおいて再度お試しください",502);
   }
   const data=await parse(r);
   if(!r.ok){
    const reason=String(data?.error?.message||r.headers.get("X-Cld-Error")||"Cloudinary rejected the upload").slice(0,300);
    console.error(JSON.stringify({event:"kurosns_cloudinary_upload_rejected",status:r.status,reason,ray:String(request.headers.get("cf-ray")||"")}));
    if(r.status===401)return bad("CloudinaryのAPI Secretが一致しません。Cloudflare WorkerのCLOUDINARY_API_SECRETをCloudinaryの現在のAPI Secretに更新してください",502);
    if(r.status===403)return bad("Cloudinaryがアップロードを拒否しました: "+reason,502);
    if(r.status===413)return bad("アップロードするファイルの容量がCloudinaryの上限を超えています",413);
    if(r.status===400)return bad("Cloudinaryのアップロード設定エラー: "+reason,502);
    return bad("Cloudinaryへのアップロードに失敗しました（HTTP "+r.status+"): "+reason,502);
   }
   if(!data.secure_url){
    console.error(JSON.stringify({event:"kurosns_cloudinary_upload_missing_url",resourceType:String(data.resource_type||""),ray:String(request.headers.get("cf-ray")||"")}));
    return bad("CloudinaryからメディアURLが返されませんでした",502);
   }
   const resourceType=String(data.resource_type||(isVideo?"video":""));
   if(isVideo&&resourceType!=="video")return bad("Cloudinaryで動画として保存できませんでした",502);
   const uploadedAt=Date.parse(String(data.created_at||""))||now();
   if(data.public_id&&data.resource_type)await enqueueCloudinaryUpload(env,data,uploadedAt);
   return json({url:data.secure_url,resourceType,format:String(data.format||""),bytes:Number(data.bytes||fileBytes.byteLength),publicId:String(data.public_id||""),assetId:String(data.asset_id||""),createdAt:uploadedAt});
  }
 return bad("未対応のAPIルートです: "+m+" "+p,404);
}
export async function handleKuroAdminUserSocialStats(request, env = {}) {
  if (request.method !== "POST") return bad("POST required", 405);
  const secret = String(env?.KURO_SNS_NOTIFICATION_SECRET || "");
  if (!secret) return bad("Admin statistics bridge is not configured", 503);

  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 4096) return bad("Request too large", 413);
  const timestamp = String(request.headers.get("x-kuro-sns-timestamp") || "");
  const signature = String(request.headers.get("x-kuro-sns-signature") || "").toLowerCase();
  const timestampNumber = Number(timestamp);
  if (!/^[0-9]{10,16}$/.test(timestamp) ||
      !Number.isFinite(timestampNumber) ||
      Math.abs(Date.now() - timestampNumber) > 300000 ||
      !/^[a-f0-9]{64}$/.test(signature)) {
    return bad("Invalid bridge signature", 401);
  }
  const expected = await hmacSha256Hex(secret, timestamp + "." + raw);
  if (!safeHexEqual(signature, expected)) return bad("Invalid bridge signature", 401);

  let input;
  try { input = raw ? JSON.parse(raw) : {}; } catch { return bad("Invalid JSON body", 400); }
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      input.action !== "get_user_social_stats" ||
      !PROFILE_UUID.test(String(input.user_id || ""))) {
    return bad("Invalid social statistics request", 400);
  }
  const userId = String(input.user_id);
  const requiredBindings = ["DB_POSTS", "DB_COMMENTS", "DB_LIKES", "DB_SOCIAL", "DB_DM", "DB_GROUP"];
  if (requiredBindings.some(name => !env[name] || typeof env[name].prepare !== "function")) {
    return bad("SNS statistics database is unavailable", 503);
  }

  try {
    const [
      postsRow, postRepliesRow, commentsRow, postIds, commentIds,
      likesGivenRow, directMessagesRow, groupMessagesRow,
      groupsJoinedRow, conversationsRow
    ] = await Promise.all([
      first(stmt(env.DB_POSTS, "SELECT COUNT(*) AS total FROM posts WHERE author_id=? AND parent_id IS NULL", userId)),
      first(stmt(env.DB_POSTS, "SELECT COUNT(*) AS total FROM posts WHERE author_id=? AND parent_id IS NOT NULL", userId)),
      first(stmt(env.DB_COMMENTS, "SELECT COUNT(*) AS total FROM comments WHERE author_id=?", userId)),
      all(stmt(env.DB_POSTS, "SELECT id FROM posts WHERE author_id=?", userId)),
      all(stmt(env.DB_COMMENTS, "SELECT id FROM comments WHERE author_id=?", userId)),
      first(stmt(env.DB_LIKES,
        "SELECT (SELECT COUNT(*) FROM post_reactions WHERE user_id=? AND reaction='like') + " +
        "(SELECT COUNT(*) FROM comment_reactions WHERE user_id=? AND reaction='like') AS total",
        userId, userId)),
      first(stmt(env.DB_DM,
        "SELECT COUNT(*) AS total FROM direct_messages WHERE sender_id=? AND deleted_at IS NULL " +
        "AND json_extract(payload,'$.callHistory') IS NULL " +
        "AND json_extract(payload,'$.groupInviteResponse') IS NULL " +
        "AND json_extract(payload,'$.communityInviteResponse') IS NULL", userId)),
      first(stmt(env.DB_GROUP,
        "SELECT COUNT(*) AS total FROM group_messages WHERE sender_id=? AND deleted_at IS NULL " +
        "AND json_extract(payload,'$.systemEvent') IS NULL", userId)),
      first(stmt(env.DB_GROUP,
        "SELECT COUNT(*) AS total FROM group_members WHERE user_id=? AND left_at IS NULL", userId)),
      first(stmt(env.DB_DM,
        "SELECT COUNT(DISTINCT conversation_id) AS total FROM direct_participants WHERE user_id=?", userId))
    ]);

     const [followers,following]=await Promise.all([
      getSupabaseFollowCount(env,"","following_id",userId),
      getSupabaseFollowCount(env,"","follower_id",userId)
     ]);
    const countReceivedLikes = async (table, idColumn, rows) => {
      const ids = rows.map(row => String(row?.id || "")).filter(Boolean);
      if (!ids.length) return 0;
      const row = await first(stmt(env.DB_LIKES,
        "SELECT COUNT(*) AS total FROM " + table + " WHERE reaction='like' " +
        "AND " + idColumn + " IN (SELECT value FROM json_each(?))",
        JSON.stringify(ids)));
      return Number(row?.total || 0);
    };
    const [postLikesReceived, commentLikesReceived] = await Promise.all([
      countReceivedLikes("post_reactions", "post_id", postIds),
      countReceivedLikes("comment_reactions", "comment_id", commentIds)
    ]);

    return json({
      ok: true,
      social: {
        available: true,
        posts: Number(postsRow?.total || 0),
        replies: Number(postRepliesRow?.total || 0) + Number(commentsRow?.total || 0),
        likes_given: Number(likesGivenRow?.total || 0),
        likes_received: postLikesReceived + commentLikesReceived,
        followers,
        following,
        direct_messages_sent: Number(directMessagesRow?.total || 0),
        group_messages_sent: Number(groupMessagesRow?.total || 0),
        groups_joined: Number(groupsJoinedRow?.total || 0),
        direct_conversations: Number(conversationsRow?.total || 0),
        source: "kurosns-live-d1+supabase"
      }
    });
  } catch (error) {
    console.error("[KURO SNS] admin social statistics query failed", String(error?.message || error).slice(0, 180));
    return bad("SNS statistics query failed", 503);
  }
}



async function handleMarketNewsDelivery(payload,env){
 const articleId=String(payload.articleId||"").trim().slice(0,100);
 const title=String(payload.title||"").trim().slice(0,300);
 const summary=String(payload.summary||"").trim().slice(0,1800);
 const articleBody=String(payload.body||"").trim().slice(0,10000);
 const category=String(payload.category||"ニュース").trim().slice(0,60)||"ニュース";
 const importance=String(payload.importance||"normal").trim().slice(0,24)||"normal";
 const publishedAt=String(payload.publishedAt||"").slice(0,64);
 const postEnabled=payload.postEnabled===true;
 const chatEnabled=payload.chatEnabled===true;
 if(!/^[A-Za-z0-9_-]{1,100}$/.test(articleId)||!title||(!summary&&!articleBody))return bad("Invalid Market News article",400);
 if(!postEnabled&&!chatEnabled)return json({ok:true,skipped:true,reason:"all_delivery_disabled",chatDelivered:0,chatFailed:0});
 if(!env.DB_SOCIAL||(postEnabled&&!env.DB_POSTS)||(chatEnabled&&!env.DB_DM))return bad("Market News delivery database is unavailable",503);
 if(!env.SUPABASE_URL||!env.SUPABASE_ANON_KEY)return bad("Supabase public profile access is unavailable",503);
 const publicToken=String(env.SUPABASE_ANON_KEY);
 const configuredUserId=String(env.KURO_MARKET_NEWS_USER_ID||"").trim();
 let officialRow=null;
 if(PROFILE_UUID.test(configuredUserId))officialRow=await getSupabaseProfile(env,publicToken,configuredUserId);
 if(!officialRow)officialRow=await getSupabaseProfileByUsername(env,publicToken,"kuro_market_news");
 if(!officialRow||!PROFILE_UUID.test(String(officialRow.id||"")))return bad("KURO MARKET NEWS account was not found",503);
 const authorId=String(officialRow.id),author=profileFromRow(officialRow),createdAt=now();
 const postText=[title,summary,articleBody].filter(Boolean).join("\n\n").slice(0,10000);
 const messageText=[title,summary,articleBody].filter(Boolean).join("\n\n").slice(0,10000);
 await run(stmt(env.DB_SOCIAL,
  "CREATE TABLE IF NOT EXISTS market_news_deliveries(article_id TEXT PRIMARY KEY,post_id TEXT NOT NULL,post_status TEXT NOT NULL DEFAULT 'pending',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)"
 ));
 await run(stmt(env.DB_SOCIAL,
  "INSERT OR IGNORE INTO market_news_official_profile(id,display_name,bio,avatar_url,website,updated_at) VALUES(1,'KURO MARKET NEWS','KURO MARKET公式ニュースアカウント','','',?)",
  createdAt
 ));
 const candidatePostId=id();
 await run(stmt(env.DB_SOCIAL,
  "INSERT OR IGNORE INTO market_news_deliveries(article_id,post_id,post_status,created_at,updated_at) VALUES(?,?,'pending',?,?)",
  articleId,candidatePostId,createdAt,createdAt
 ));
 const delivery=await first(stmt(env.DB_SOCIAL,
  "SELECT post_id,post_status FROM market_news_deliveries WHERE article_id=? LIMIT 1",articleId
 ));
 if(!delivery||!delivery.post_id)return bad("Market News delivery record could not be created",503);
 const postId=String(delivery.post_id);
 let postDelivered=false;
 if(postEnabled){
  const existing=await first(stmt(env.DB_POSTS,"SELECT id FROM posts WHERE id=? AND author_id=? LIMIT 1",postId,authorId));
  if(!existing){
   await run(stmt(env.DB_POSTS,
    "INSERT OR IGNORE INTO posts(id,author_id,parent_id,quote_post_id,body,media_json,payload,created_at,updated_at) VALUES(?,?,NULL,NULL,?,'[]',?,?,?)",
    postId,authorId,postText,JSON.stringify({source:"kuro-market-news",articleId,category,importance,publishedAt}),createdAt,createdAt
   ));
  }
  const stored=await first(stmt(env.DB_POSTS,"SELECT id FROM posts WHERE id=? AND author_id=? LIMIT 1",postId,authorId));
  if(!stored)return bad("Market News post could not be saved",503);
  await run(stmt(env.DB_SOCIAL,
   "UPDATE market_news_deliveries SET post_status='delivered',updated_at=? WHERE article_id=?",
   now(),articleId
  ));
  postDelivered=true;
 }
 let chatDelivered=0,chatFailed=0,followers=[];
 if(postDelivered||chatEnabled){
  try{
   const query=new URLSearchParams({select:"follower_id",following_id:"eq."+authorId,order:"created_at.desc",limit:"1000"});
   const rows=await supabaseRest(env,publicToken,"follows?"+query.toString());
   followers=[...new Set((Array.isArray(rows)?rows:[]).map(row=>String(row.follower_id||"")).filter(value=>PROFILE_UUID.test(value)&&value!==authorId))];
  }catch(error){
   console.error("[KURO MARKET NEWS] follower list lookup failed",String(error?.message||error).slice(0,160));
   if(chatEnabled)chatFailed=1;
  }
 }
 const realtimePost=postDelivered?{
  type:"post",
  eventId:"market-news-post:"+articleId,
  post:{id:postId,uid:authorId,name:author.name,handle:author.handle,avatar:author.avatar||"",bio:author.bio||"",text:postText,media:[],img:"",ts:createdAt,likes:0,reposts:0,liked:false,reposted:false,mine:false,replies:0}
 }:null;
 for(const followerId of followers){
  try{
   if(await blocked(env,authorId,followerId)||await blocked(env,followerId,authorId))continue;
   if(realtimePost)await broadcast(env,followerId,realtimePost);
   if(!chatEnabled)continue;
   const directConversation=await ensureDirectConversation(env,authorId,followerId,createdAt);
   const conversationId=directConversation.id;
   const existingMessage=await first(stmt(env.DB_DM,
    "SELECT id FROM direct_messages WHERE conversation_id=? AND sender_id=? AND json_valid(payload)=1 AND json_extract(payload,'$.marketNews.articleId')=? LIMIT 1",
    conversationId,authorId,articleId
   ));
   if(existingMessage){chatDelivered++;continue;}
   const messageId=id(),messageAt=now();
   const marketNews={articleId,title,category,importance,publishedAt,postId:postDelivered?postId:null};
   await run(stmt(env.DB_DM,
    "INSERT INTO direct_messages(id,conversation_id,sender_id,body,media_json,reply_to,payload,created_at) VALUES(?,?,?,?,?,?,?,?)",
    messageId,conversationId,authorId,messageText,"[]",null,JSON.stringify({marketNews}),messageAt
   ));
   await run(stmt(env.DB_DM,"UPDATE direct_conversations SET updated_at=? WHERE id=?",messageAt,conversationId));
   try{
    await notify(env,followerId,authorId,"dm","KURO MARKETから新しいニュースが届きました",{conversationId,marketNews:true,marketNewsArticleId:articleId,handle:author.handle});
   }catch(error){
    console.warn("[KURO MARKET NEWS] DM notification failed after message save",String(error?.message||error).slice(0,120));
   }
   await broadcast(env,followerId,{
    type:"message",
    conversationId,
    group:false,
    message:{id:messageId,senderId:authorId,name:author.name,handle:author.handle,avatar:author.avatar||"",text:messageText,media:[],img:"",ts:messageAt,marketNews}
   });
   chatDelivered++;
  }catch(error){
   chatFailed++;
   console.error("[KURO MARKET NEWS] follower delivery failed",{followerId,error:String(error?.message||error).slice(0,160)});
  }
 }
 return json({ok:true,articleId,postId:postDelivered?postId:null,delivered:postDelivered?1:0,chatDelivered,chatFailed});
}

async function handleInternalMarketNews(request,env){
 const secrets=[String(env?.KURO_MARKET_NEWS_SECRET||"").trim()].filter(Boolean);
 if(!secrets.length)return bad("Market News bridge is not configured",503);
 if(request.method!=="POST")return bad("POST required",405);
 const raw=await request.text();
 if(new TextEncoder().encode(raw).byteLength>20000)return bad("Request too large",413);
 const timestamp=String(request.headers.get("x-kuro-market-timestamp")||"");
 const signature=String(request.headers.get("x-kuro-market-signature")||"").toLowerCase();
 const stamp=Number(timestamp);
 if(!/^\d{10,16}$/.test(timestamp)||!Number.isFinite(stamp)||Math.abs(Date.now()-stamp)>5*60*1000||!/^[a-f0-9]{64}$/.test(signature))return bad("Invalid Market News signature",401);
 let signatureValid=false;
 for(const secret of secrets){
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signed=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode("kuro-market-news:v1\n"+timestamp+"\n"+raw)));
  const expected=Array.from(signed,b=>b.toString(16).padStart(2,"0")).join("");
  let diff=0;for(let i=0;i<64;i++)diff|=expected.charCodeAt(i)^signature.charCodeAt(i);
  if(diff===0)signatureValid=true;
 }
 if(!signatureValid)return bad("Invalid Market News signature",401);
 let payload;try{payload=raw?JSON.parse(raw):{}}catch{return bad("Invalid JSON",400)}
 const action=String(payload.action||"");
 const db=env.DB_SOCIAL;
 if(!db)return bad("Social database is unavailable",503);
 await run(stmt(db,"CREATE TABLE IF NOT EXISTS market_news_official_profile(id INTEGER PRIMARY KEY CHECK(id=1),display_name TEXT NOT NULL DEFAULT 'KURO MARKET NEWS',bio TEXT NOT NULL DEFAULT '',avatar_url TEXT NOT NULL DEFAULT '',website TEXT NOT NULL DEFAULT '',updated_at INTEGER NOT NULL)"));
 await run(stmt(db,"INSERT OR IGNORE INTO market_news_official_profile(id,display_name,bio,avatar_url,website,updated_at) VALUES(1,'KURO MARKET NEWS','KURO MARKET公式ニュースアカウント','','',?)",now()));
 if(action==="get_profile"){
  const row=await first(stmt(db,"SELECT display_name,bio,avatar_url,website FROM market_news_official_profile WHERE id=1"));
  return json({ok:true,profile:{username:"kuro_market_news",display_name:String(row?.display_name||"KURO MARKET NEWS"),bio:String(row?.bio||""),avatar_url:String(row?.avatar_url||""),website:String(row?.website||"")}});
 }
 if(action==="update_profile"){
  const displayName=String(payload.displayName||"").trim().slice(0,60),bio=String(payload.bio||"").trim().slice(0,500);
  const avatarUrl=String(payload.avatarUrl||"").trim().slice(0,2048),website=String(payload.website||"").trim().slice(0,2048);
  for(const value of [avatarUrl,website])if(value){let parsed;try{parsed=new URL(value)}catch{return bad("Invalid profile URL",400)}if(parsed.protocol!=="https:")return bad("Profile URLs must use HTTPS",400)}
  if(!displayName)return bad("Display name is required",400);
  await run(stmt(db,"UPDATE market_news_official_profile SET display_name=?,bio=?,avatar_url=?,website=?,updated_at=? WHERE id=1",displayName,bio,avatarUrl,website,now()));
  return json({ok:true,profile:{username:"kuro_market_news",display_name:displayName,bio,avatar_url:avatarUrl,website}});
 }
 if(action==="publish"||(!action&&payload.articleId))return await handleMarketNewsDelivery(payload,env);
 return bad("Unsupported Market News action",400);
}

export function isGuestPublicReadRequest(request){
 if(!request||request.method!=="GET")return false;
 const url=new URL(request.url);
 const path=url.pathname.replace(/^\/api/,"").replace(/\/$/,"")||"/";
 if(path==="/posts"){
  const tab=String(url.searchParams.get("tab")||"");
  return tab!=="following"&&tab!=="saved";
 }
 if(/^\/posts\/[^/]+$/.test(path))return true;
 if(/^\/users\/[^/]+$/.test(path)||path==="/users")return true;
 if(path==="/trends"||path==="/stickers")return true;
 if(path==="/search"){
  return ["posts","users","communities","hashtags","images"].includes(String(url.searchParams.get("type")||"posts").toLowerCase());
 }
 return false;
}

export default {async fetch(request,env,ctx){
 const url=new URL(request.url);
 try{
  if(request.method==="OPTIONS")return corsPreflight(request,env);
  const githubBotWebhook=url.pathname.match(/^\/api\/bot\/integrations\/github\/([^/]+)\/webhook$/);
   if(githubBotWebhook)return cors(await handleGithubBotIntegrationWebhook(request,env,githubBotWebhook[1]),request,env);
   if(url.pathname.startsWith("/api/bot/v1/")){
   const bot=await authenticateBotRequest(request,env);
   return cors(await handleExternalBotApi(request,env,bot,ctx),request,env);
  }
  if(url.pathname==="/api/supabase-proxy"||url.pathname.startsWith("/api/supabase-proxy/"))return cors(await handleSupabaseProxy(request,env),request,env);
  if(url.pathname==="/api/auth-gate")return cors(await handleAuthGate(request,env),request,env);
  if(url.pathname==="/api/health")return cors(json({app:"kuro-sns",status:"ok",backend:"cloudflare-d1",auth:"supabase"}),request,env);
  if(url.pathname==="/api/admin/user-social-stats")return cors(await handleKuroAdminUserSocialStats(request,env),request,env);
  if(url.pathname==="/api/internal/market-news")return cors(await handleInternalMarketNews(request,env),request,env);
  if(url.pathname==="/api/hashtags/suggest"&&request.method==="GET"){
   const publicReadLimit=await enforceApiPublicReadRateLimit(request,env);
   if(publicReadLimit)return cors(publicReadLimit,request,env);
   const query=normalizeHashtag(url.searchParams.get("q")||"").slice(0,30);
   const rows=await all(stmt(env.DB_POSTS,"SELECT body FROM posts WHERE parent_id IS NULL ORDER BY created_at DESC LIMIT 1500"));
   const counts=new Map();
   for(const row of rows)for(const tag of extractHashtags(row.body)){
    if(query&&!tag.startsWith(query))continue;
    counts.set(tag,(counts.get(tag)||0)+1);
   }
   return cors(json([...counts.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,8).map(([tag,count])=>({tag,count}))),request,env);
  }
  const publicProfileMatch=url.pathname.match(/^\/api\/public\/users\/([^/]+)$/);
  if(publicProfileMatch&&request.method==="GET"){
   const publicReadLimit=await enforceApiPublicReadRateLimit(request,env);
   if(publicReadLimit)return cors(publicReadLimit,request,env);
   const target=String(publicProfileMatch[1]||"");
   if(!PROFILE_UUID.test(target))return cors(bad("ユーザーIDが正しくありません",400),request,env);
   const [followers,following]=await Promise.all([
    getSupabaseFollowCount(env,"","following_id",target),
    getSupabaseFollowCount(env,"","follower_id",target)
   ]);
   return cors(json({followers,following}),request,env);
  }
  if(url.pathname==="/api/push/public-key"&&request.method==="GET"){
   try{return cors(json({publicKey:pushGetVapidConfig(env).publicKey}),request,env)}
   catch(error){return cors(json({error:String(error?.message||"Push is not configured")},Number(error?.status)||503),request,env)}
  }
  const hasAuthorization=!!String(request.headers.get("authorization")||"").trim();
  const publicRead=!hasAuthorization&&!!env.SUPABASE_ANON_KEY&&isGuestPublicReadRequest(request);
  if(publicRead){
   const publicReadLimit=await enforceApiPublicReadRateLimit(request,env);
   if(publicReadLimit)return cors(publicReadLimit,request,env);
  }
  const user=publicRead
   ?{id:"",_accessToken:String(env.SUPABASE_ANON_KEY),email:"",name:"ゲスト",handle:"",avatar:""}
   :await auth(request,env);
  const rateLimitResponse=await enforceApiWriteRateLimit(request,env,user);
  if(rateLimitResponse)return cors(rateLimitResponse,request,env);
  const realtime=url.pathname.match(/^\/api\/realtime\/(user|dm|group|channel):([A-Za-z0-9_-]+)$/);
  if(realtime){
   if(!env.REALTIME)return bad("Durable Objectsのバインディングが未設定です",503);
   const [,kind,roomId]=realtime;
   let allowed=false;
   if(kind==="user")allowed=roomId===user.id;
   if(kind==="dm")allowed=!!await first(stmt(env.DB_DM,"SELECT 1 FROM direct_participants WHERE conversation_id=? AND user_id=?",roomId,user.id));
   if(kind==="group")allowed=!!await first(stmt(env.DB_GROUP,"SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND left_at IS NULL",roomId,user.id));
   if(kind==="channel")allowed=!!await first(stmt(env.DB_COMMUNITY,"SELECT 1 FROM community_channels c JOIN community_members m ON m.community_id=c.community_id WHERE c.id=? AND m.user_id=?",roomId,user.id));
   if(!allowed)return bad("リアルタイムルームに参加していません",403);
   const roomName=kind==="user"?"user:"+roomId:kind+":"+roomId;
   const stub=env.REALTIME.get(env.REALTIME.idFromName(roomName));
   const target=new URL(request.url);target.pathname="/ws";target.searchParams.set("userId",user.id);target.searchParams.set("roomKind",kind);
   try{
    const response=await stub.fetch(new Request(target.toString(),request));
    if(response.status!==101){
     let detail="";try{detail=(await response.clone().text()).slice(0,240)}catch(_){}
     console.error("[kuro-sns-realtime] Durable Object rejected WebSocket upgrade",{
      roomKind:kind,status:response.status,contentType:response.headers.get("content-type")||"",
      detail,cfRay:String(request.headers.get("cf-ray")||"")
     });
    }
    return response;
   }catch(error){
    console.error("[kuro-sns-realtime] Durable Object WebSocket handoff failed",{
     roomKind:kind,message:String(error?.message||error),cfRay:String(request.headers.get("cf-ray")||"")
    });
    throw error;
   }
  }
  return cors(await route(request,env,user,ctx),request,env);
 }catch(e){
  const status=Number(e?.status)||500;
  const details={path:url.pathname,method:request.method,status,error:String(e?.message||e),...(e?.d1OriginalError?{d1Error:String(e.d1OriginalError),d1Attempts:Number(e.d1Attempts)||0}:{}),...(status>=500?{stack:String(e?.stack||"").slice(0,1800)}:{})};
  if(status>=500)console.error("[kuro-sns-worker] request failed",details);
  else console.info("[kuro-sns-worker] request rejected",details);
  try{return cors(json({error:e.message||"Internal Server Error"},status),request,env);}
  catch(corsError){console.error("[kuro-sns-worker] error response failed",String(corsError?.message||corsError));return json({error:"Internal Server Error"},500);}
 }
 },
 async queue(batch,env){
  return await processRealtimeRetryBatch(batch,env);
 },
 async scheduled(controller,env,ctx){
  const currentTime=Date.now();
  const moderationDelivery=await flushModerationNotificationOutbox(env);
  if(moderationDelivery.sent)console.info("[kuro-sns-moderation] deletion notices delivered",moderationDelivery);
  if(String(controller?.cron||"")==="*/15 * * * *"){
   const removed=await cleanupExpiredStories(env,currentTime,500);
   if(removed)console.info("[kuro-sns-retention] expired stories removed",removed);
   return;
  }
  if(env.DB_SOCIAL){
   await cleanupExpiredStories(env,currentTime,500);
   const notificationCutoff=currentTime-30*86400000;
   await run(stmt(env.DB_SOCIAL,"DELETE FROM notifications WHERE created_at<?",notificationCutoff));
  }
  const cleaned=await cleanupRetentionData(env,currentTime);
  const completed=cleaned.chatChanges+cleaned.posts+cleaned.directMessages+cleaned.groupMessages+cleaned.communityMessages;
  if(completed>0)console.info("[kuro-sns-retention] cleanup completed",cleaned);
  const pending=cleaned.pendingPosts+cleaned.pendingDirectMessages+cleaned.pendingGroupMessages+cleaned.pendingCommunityMessages;
  if(pending>0)console.warn("[kuro-sns-retention] overdue content remains after this run",cleaned);
  const media=await deleteExpiredCloudinaryMedia(env,currentTime);
   if(media.deleted||media.pending)console.info("[kuro-sns-retention] Cloudinary media cleanup",media);
 }
 };
const COMMUNITY_PRESENCE_TTL_MS=90_000;
export class RealtimeHub {
 constructor(state,env){this.state=state;this.env=env;this.sessions=new Map();this.publishQueue=Promise.resolve();this.presenceQueue=Promise.resolve();}
 async registerUserPresence(meta){
  if(!this.env.DB_COMMUNITY||!this.env.REALTIME)return;
  const rows=await all(stmt(this.env.DB_COMMUNITY,"SELECT community_id FROM community_members WHERE user_id=?",meta.userId));
  meta.communityIds=[...new Set(rows.map(row=>String(row.community_id||"")).filter(Boolean))];
  await Promise.allSettled(meta.communityIds.map(communityId=>this.sendCommunityPresence(communityId,"join",meta)));
 }
 async heartbeatUserPresence(meta){
  if(meta.roomKind!=="user"||meta.closed)return;
  await meta.presenceReady;
  await Promise.allSettled((meta.communityIds||[]).map(communityId=>this.sendCommunityPresence(communityId,"heartbeat",meta)));
 }
 async leaveUserPresence(meta){
  if(meta.roomKind!=="user")return;
  await meta.presenceReady;
  await Promise.allSettled((meta.communityIds||[]).map(communityId=>this.sendCommunityPresence(communityId,"leave",meta)));
 }
 async sendCommunityPresence(communityId,operation,meta){
  if(!this.env.REALTIME)return;
  const stub=this.env.REALTIME.get(this.env.REALTIME.idFromName("community:"+communityId));
  const url="https://realtime.internal/presence/"+operation+"?communityId="+encodeURIComponent(communityId);
  const response=await stub.fetch(url,{
   method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify({userId:meta.userId,sessionId:meta.sessionId})
  });
  if(!response.ok)throw new Error("community presence "+operation+" failed: HTTP "+response.status);
 }
 async broadcastCommunityPresence(communityId,userId,online){
  if(!this.env.DB_COMMUNITY||!this.env.REALTIME||!communityId)return;
  const members=await all(stmt(this.env.DB_COMMUNITY,"SELECT user_id FROM community_members WHERE community_id=?",communityId));
  const at=Date.now(),event={type:"community_presence",eventId:"community-presence:"+communityId+":"+userId+":"+(online?"online":"offline")+":"+at,communityId,userId,online,at};
  await Promise.allSettled(members.map(row=>publishRealtimeOnce(this.env,String(row.user_id||""),event)));
 }
 async readCommunityPresence(communityId=""){
  const resolvedCommunityId=String(communityId||await this.state.storage.get("meta:community-id")||"");
  const entries=await this.state.storage.list({prefix:"presence:"});
  const currentTime=Date.now(),onlineIds=new Set(),expiredUserIds=new Set();
  let nextExpiry=Infinity;
  for(const [key,value] of entries){
   const userId=String(key).split(":")[1]||"",lastSeen=Number(value&&value.lastSeen||0);
   if(!userId||lastSeen<=currentTime-COMMUNITY_PRESENCE_TTL_MS){
    await this.state.storage.delete(key);
    if(userId)expiredUserIds.add(userId);
    continue;
   }
   onlineIds.add(userId);
   nextExpiry=Math.min(nextExpiry,lastSeen+COMMUNITY_PRESENCE_TTL_MS+1000);
  }
  for(const userId of expiredUserIds)if(!onlineIds.has(userId))await this.broadcastCommunityPresence(resolvedCommunityId,userId,false);
  if(Number.isFinite(nextExpiry))await this.state.storage.setAlarm(Math.max(currentTime+1000,nextExpiry));
  else await this.state.storage.deleteAlarm();
  return [...onlineIds];
 }
 async mutateCommunityPresence(operation,input,communityId){
  const userId=String(input&&input.userId||""),sessionId=String(input&&input.sessionId||"");
  if(!PROFILE_UUID.test(userId)||!PROFILE_UUID.test(sessionId)||!communityId)return json({ok:false,error:"invalid_presence_identity"},400);
  const task=this.presenceQueue.then(async()=>{
   await this.state.storage.put("meta:community-id",String(communityId));
   const before=(await this.readCommunityPresence(communityId)).includes(userId);
   const key="presence:"+userId+":"+sessionId;
   if(operation==="leave")await this.state.storage.delete(key);
   else{
    await this.state.storage.put(key,{lastSeen:Date.now()});
    const alarm=await this.state.storage.getAlarm();
    if(!alarm)await this.state.storage.setAlarm(Date.now()+COMMUNITY_PRESENCE_TTL_MS+1000);
   }
   const after=(await this.readCommunityPresence(communityId)).includes(userId);
   if(before!==after)await this.broadcastCommunityPresence(communityId,userId,after);
   return json({ok:true,online:after});
  });
  this.presenceQueue=task.catch(error=>{console.error("[community-presence] update failed",String(error?.message||error));});
  return await task;
 }
 async alarm(){
  const task=this.presenceQueue.then(()=>this.readCommunityPresence());
  this.presenceQueue=task.catch(error=>{console.error("[community-presence] expiry failed",String(error?.message||error));});
  await task;
 }
 async claimEventId(eventId){
  const storage=this.state&&this.state.storage;
  if(!storage||typeof storage.transaction!=="function")return true;
  const timestamp=Date.now(),expiresAt=timestamp+24*60*60*1000;
  return storage.transaction(async tx=>{
   const stored=await tx.get("realtime:recent-event-ids");
   const current=Array.isArray(stored)?stored:[];
   const active=current.filter(item=>item&&typeof item.id==="string"&&Number(item.expiresAt)>timestamp);
   if(active.some(item=>item.id===eventId)){
    if(active.length!==current.length)await tx.put("realtime:recent-event-ids",active);
    return false;
   }
   active.push({id:eventId,expiresAt});
   if(active.length>2000)active.splice(0,active.length-2000);
   await tx.put("realtime:recent-event-ids",active);
   return true;
  });
 }
 async publishEvent(event){
  const ready=[];
  for(const socket of this.sessions.keys()){
   if(socket.readyState!==1){this.sessions.delete(socket);continue;}
   ready.push(socket);
  }
  if(!ready.length)return json({ok:true,duplicate:false,connected:false,delivered:0});
  const stableEventId=String(event.eventId||"").slice(0,200);
  const eventId=stableEventId||id();
  // Claim stable IDs only when at least one live session can receive the event.
  if(stableEventId&&!await this.claimEventId(stableEventId))return json({ok:true,duplicate:true,connected:true,delivered:0});
  const packet=JSON.stringify({...event,eventId,at:Date.now()});
  let delivered=0;
  for(const socket of ready){
   try{socket.send(packet);delivered++}catch{this.sessions.delete(socket);}
  }
  return json({ok:true,duplicate:false,connected:delivered>0,delivered});
 }
 async fetch(request){
  const url=new URL(request.url),path=url.pathname;
  if(path==="/presence/community"&&request.method==="POST"){
   const input=await request.json().catch(()=>null);
   const userId=String(input&&input.userId||""),communityId=String(input&&input.communityId||""),active=input&&input.active===true;
   if(!PROFILE_UUID.test(userId)||!PROFILE_UUID.test(communityId))return json({ok:false,error:"invalid_presence_identity"},400);
   const sessions=[...this.sessions.values()].filter(meta=>meta.roomKind==="user"&&meta.userId===userId&&!meta.closed);
   const results=await Promise.allSettled(sessions.map(async meta=>{
    await meta.presenceReady;
    const current=new Set(meta.communityIds||[]),wasActive=current.has(communityId);
    if(active===wasActive)return;
    if(active){current.add(communityId);meta.communityIds=[...current];}
    else{current.delete(communityId);meta.communityIds=[...current];}
    await this.sendCommunityPresence(communityId,active?"join":"leave",meta);
   }));
   const failures=results.filter(result=>result.status==="rejected").length;
   return json({ok:failures===0,sessions:sessions.length,failed:failures},failures?503:200);
  }
  if(path==="/presence"&&request.method==="GET"){
   const communityId=String(url.searchParams.get("communityId")||"");
   if(communityId)await this.state.storage.put("meta:community-id",communityId);
   const task=this.presenceQueue.then(()=>this.readCommunityPresence(communityId));
   this.presenceQueue=task.catch(error=>{console.error("[community-presence] snapshot failed",String(error?.message||error));});
   return json({userIds:await task});
  }
  const presenceMutation=path.match(/^\/presence\/(join|heartbeat|leave)$/);
  if(presenceMutation&&request.method==="POST"){
   const input=await request.json().catch(()=>null);
   return await this.mutateCommunityPresence(presenceMutation[1],input,String(url.searchParams.get("communityId")||""));
  }
  if(request.method==="POST"&&path==="/rate-limit"){
   const input=await request.json().catch(()=>null);
   const bucket=String(input?.bucket||"");
   const limit=Number(input?.limit),windowMs=Number(input?.windowMs);
   if(!/^[a-z0-9:_-]{1,80}$/.test(bucket)||!Number.isSafeInteger(limit)||limit<1||limit>10000||!Number.isSafeInteger(windowMs)||windowMs<1000||windowMs>86400000)return json({allowed:false,error:"invalid_rate_limit_request"},400);
   const now=Date.now();
   const decision=await this.state.storage.transaction(async tx=>{
    const key="rate-limit:"+bucket,current=await tx.get(key);
    const active=!!(current&&Number.isFinite(current.windowStartedAt)&&now>=current.windowStartedAt&&now-current.windowStartedAt<windowMs);
    const windowStartedAt=active?current.windowStartedAt:now;
    const count=active?Math.max(0,Number(current.count)||0)+1:1;
    await tx.put(key,{windowStartedAt,count});
    return{allowed:count<=limit,count,remaining:Math.max(0,limit-count),retryAfterSeconds:Math.max(1,Math.ceil((windowStartedAt+windowMs-now)/1000))};
   });
   return json(decision);
  }
  if(request.method==="POST"&&path==="/issue"){
   const input=await request.json().catch(()=>null);
   const identityHash=String(input?.identityHash||""),authAction=String(input?.authAction||""),token=String(input?.token||"");
   if(!/^[a-f0-9]{64}$/.test(identityHash)||!["login","register"].includes(authAction)||!/^[a-f0-9]{64}$/.test(token))return json({success:false,error:"invalid_auth_gate_request"},400);
   const tokenHash=await sha256Hex("kuro-auth-token:"+token),now=Date.now(),expiresAt=now+120000;
   const result=await this.state.storage.transaction(async tx=>{
    const current=await tx.get("auth:attempts");
    const active=!!(current&&Number.isFinite(current.windowStartedAt)&&now-current.windowStartedAt<600000);
    const attempts=active?Number(current.attempts||0)+1:1;
    const windowStartedAt=active?current.windowStartedAt:now;
    await tx.put("auth:attempts",{windowStartedAt,attempts});
    const existing=await tx.list({prefix:"auth:token:"});
    for(const [key,value] of existing)if(!value||Number(value.expiresAt)<=now)await tx.delete(key);
    const configuredLimit=Number(this.env.AUTH_GATE_TEMPORARY_ATTEMPT_LIMIT);
    const temporaryLimitUntil=Date.parse(String(this.env.AUTH_GATE_TEMPORARY_LIMIT_UNTIL||""));
    const maxAttempts=Number.isInteger(configuredLimit)&&configuredLimit>8&&configuredLimit<=50&&Number.isFinite(temporaryLimitUntil)&&now<temporaryLimitUntil?configuredLimit:8;
    if(attempts>maxAttempts)return {limited:true};
    await tx.put("auth:token:"+tokenHash,{identityHash,authAction,expiresAt});
    return {limited:false};
   });
   if(result.limited)return json({success:false,error:"rate_limited",message:"試行回数が多すぎます。10分ほど待ってから再度お試しください。"},429);
   return json({success:true,token,expiresAt});
  }
  if(request.method==="POST"&&path==="/consume"){
   const input=await request.json().catch(()=>null);
   const identityHash=String(input?.identityHash||""),authAction=String(input?.authAction||""),token=String(input?.token||"").toLowerCase();
   if(!/^[a-f0-9]{64}$/.test(identityHash)||!["login","register"].includes(authAction)||!/^[a-f0-9]{64}$/.test(token))return json({success:false,error:"auth_gate_token_invalid"},403);
   const tokenHash=await sha256Hex("kuro-auth-token:"+token),now=Date.now();
   const consumed=await this.state.storage.transaction(async tx=>{
    const key="auth:token:"+tokenHash,record=await tx.get(key);
    if(!record||record.authAction!==authAction||record.identityHash!==identityHash||Number(record.expiresAt)<=now)return false;
    await tx.delete(key);
    return true;
   });
   return consumed?json({success:true,source:"durable-object"}):json({success:false,error:"auth_gate_token_invalid",message:"認証の有効期限が切れたか、確認情報が無効です。もう一度お試しください。"},403);
  }
  if(request.method==="POST"&&path==="/publish"){
   const event=await request.json().catch(()=>null);
   if(!event||typeof event!=="object"||Array.isArray(event))return json({ok:false,error:"invalid_event"},400);
   // Requests to one user room are serialized so successive events cannot
   // overtake each other while earlier sends are still being processed.
   const delivery=this.publishQueue.then(()=>this.publishEvent(event));
   this.publishQueue=delivery.catch(error=>{console.error("[RealtimeHub] queued publish failed",String(error&&error.message||error));return null;});
   return await delivery;
  }
  if(request.headers.get("Upgrade")!=="websocket")return new Response("WebSocket required",{status:426});
  const pair=new WebSocketPair(),client=pair[0],server=pair[1];server.accept();
  const socketUrl=new URL(request.url),userId=socketUrl.searchParams.get("userId")||"anonymous";
  const meta={userId,roomKind:String(socketUrl.searchParams.get("roomKind")||""),sessionId:id(),communityIds:[],closed:false};
  this.sessions.set(server,meta);
  if(meta.roomKind==="user")meta.presenceReady=this.registerUserPresence(meta).catch(error=>{console.error("[community-presence] registration failed",{userId,error:String(error?.message||error)});});
  server.addEventListener("message",event=>{
   let data;try{data=JSON.parse(event.data)}catch{return;}
   if(data.type==="ping"){
    try{server.send(JSON.stringify({type:"pong",at:Date.now()}))}catch{}
    if(meta.roomKind==="user")void this.heartbeatUserPresence(meta).catch(error=>console.warn("[community-presence] heartbeat failed",String(error?.message||error)));
   }
   if(data.type==="typing"||data.type==="presence"){
    const packet=JSON.stringify({...data,userId,at:Date.now()});
    for(const [socket] of this.sessions)if(socket!==server&&socket.readyState===1)try{socket.send(packet)}catch{}
   }
  });
  const cleanup=()=>{
   if(meta.closed)return;
   meta.closed=true;this.sessions.delete(server);
   if(meta.roomKind==="user")void this.leaveUserPresence(meta).catch(error=>console.warn("[community-presence] disconnect cleanup failed",String(error?.message||error)));
  };
  server.addEventListener("close",cleanup);server.addEventListener("error",cleanup);
  return new Response(null,{status:101,webSocket:client,headers:{"Sec-WebSocket-Protocol":"kuro-sns"}});
 }
}
// Frontend pagination defaults and on-demand loaders are versioned alongside this Worker.
