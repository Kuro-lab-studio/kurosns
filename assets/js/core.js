
/* =====================================================================
 *  Kuro SNS — 接続設定
 *  公式公開サイトはCloudflare Worker / Supabaseを使うRemoteAPIで動作します。LocalAPIは未設定の開発・テスト環境専用です。

 *  RemoteAPI が呼ぶエンドポイント(JSON, 認証は Authorization: Bearer <token>):
 *   POST /login {name,handle,password} -> {token,user}      GET /me -> user
 *   PATCH /me {name,bio,link,socials:{x,instagram,discord,line}}
 *   GET /posts?q=&cursor=&author=  -> {items:[post],next:cursor|null}
 *   GET /stories -> [{id,uid,name,handle,avatar,text,img,ts,expiresAt}]  POST /stories {text,img}  DELETE /stories/:id
 *   POST /posts {text,img,parent}   DELETE /posts/:id   PUT|DELETE /posts/:id/(like|repost)
 *   GET|POST /communities    GET|POST /communities/:id/channels
 *   GET|POST /channels/:id/messages
 *   GET|POST /conversations ({handle})   GET|POST /conversations/:id/messages   POST /conversations/:id/read
 *   GET /notifications   POST /notifications/:id/read   POST /notifications/read   POST /uploads (画像の生バイト, Content-Type=image/*) -> {url}
 *   GET /users?q=   GET /users/:handle   PUT|DELETE /users/:handle/follow   GET /posts/:id -> {post,replies}   GET /events (SSE)
 *   コミュニティ: GET|POST /communities  POST /communities/join {code}  PATCH|DELETE /communities/:id  POST .../leave|invite
 *     GET .../members  PUT|DELETE .../members/:uid(?ban=1)  GET .../bans  DELETE .../bans/:uid  GET .../search?q=
 *     PATCH|DELETE /channels/:id  PATCH|DELETE /channels/:id/messages/:mid   POST /me/password  DELETE /me
 *   PUT|DELETE /posts/:id/save (ブックマーク)   GET /trends -> [{tag,count}]
 *   GET /posts は ?tab=following|saved も受け付けます。post に replies(件数)・avatar、notif に postId|handle を含めると画面遷移します
 *  データ形:
 *   user  {id,name,handle,bio,link,posts?,followers?,following?}
 *   post  {id,uid,name,handle,text,img,ts,likes,reposts,liked,reposted,mine}
 *   conv  {id,name,handle,last,ts,unread}        msg {id,mine,name,text,img,ts}   (channel msgも同形)
 *   notif {id,text,ts,read}                       ts は UNIX ミリ秒
 *  リアルタイム: WebSocket 等で受信したら  Kuro.refresh()  を呼ぶと表示中の画面が更新されます。
 *   例) const ws=new WebSocket('wss://...'); ws.onmessage=()=>Kuro.refresh();
 * ===================================================================== */
const KURO_CONFIG = window.KURO_SNS_CONFIG || {};
const API_BASE_RAW = String(KURO_CONFIG.apiBase || '/api');
const API_BASE = API_BASE_RAW.endsWith('/') ? API_BASE_RAW.slice(0,-1) : API_BASE_RAW;
// Route Supabase REST and Edge Functions through the dedicated KURO SNS Worker on both domains.
const SUPABASE_PROXY_BASE = String(KURO_CONFIG.supabaseProxyBase || (API_BASE + '/supabase-proxy')).replace(/\/+$/,'');
const KURO_SUPABASE_URL_RAW = String(KURO_CONFIG.supabaseUrl || '');
const KURO_SUPABASE_URL = KURO_SUPABASE_URL_RAW.endsWith('/') ? KURO_SUPABASE_URL_RAW.slice(0,-1) : KURO_SUPABASE_URL_RAW;
const REMOTE_API_ENABLED = !!(KURO_CONFIG.apiBase && KURO_SUPABASE_URL && KURO_CONFIG.supabaseAnonKey);
// Shared UUID validator used by post, chat, invite, and push-notification flows.
var UUID_RE = window.UUID_RE || /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
window.UUID_RE = UUID_RE;

// Register the offline app shell on normal desktop startup; push permission is not requested.
if("serviceWorker" in navigator && !window.location.pathname.startsWith("/mobile/")){
  navigator.serviceWorker.register("/sw.js",{scope:"/",updateViaCache:"none"})
    .catch(error=>console.warn("KURO SNS offline shell registration failed:",error));
}

const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const h=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};

/* "/" focuses the active screen's primary composer without inserting a slash. */
(function installKuroSlashFocusShortcut(){
  if(window.__kuroSlashFocusShortcutInstalled)return;
  window.__kuroSlashFocusShortcutInstalled=true;

  const isVisible=element=>!!(
    element&&element.isConnected&&
    element.getAttribute('aria-hidden')!=='true'&&
    element.getClientRects().length
  );
  const isUsableInput=element=>!!(
    isVisible(element)&&
    !element.disabled&&
    !element.readOnly&&
    element.matches('input,textarea')
  );
  const isEditable=element=>!!(
    element&&(
      element.isContentEditable||
      (element.matches&&element.matches('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'))
    )
  );
  const hasOpenModal=()=>[
    '#dlg','#ask','#compose-modal','[role="dialog"]','[aria-modal="true"]','dialog[open]'
  ].some(selector=>[...document.querySelectorAll(selector)].some(isVisible));

  document.addEventListener('keydown',event=>{
    if(
      event.defaultPrevented||
      event.key!=='/'||
      event.repeat||
      event.isComposing||
      event.keyCode===229||
      event.ctrlKey||event.metaKey||event.altKey
    )return;

    // Do not steal "/" from a field where the user is already typing.
    if(isEditable(document.activeElement)||isEditable(event.target)||hasOpenModal())return;

    const activeView=document.querySelector('.view.active');
    if(!activeView)return;

    // When a post's inline reply panel is open, use that composer first.
    const inlineReplies=[...activeView.querySelectorAll(
      '.inline-thread:not([hidden]) .inline-thread-composer textarea'
    )].filter(isUsableInput);
    let target=inlineReplies.length?inlineReplies[inlineReplies.length-1]:null;

    if(!target){
      const selectorByView={
        'view-home':'#composer',
        'view-chat':'#msg',
        'view-community':'#cinput',
        'view-thread':'#rtext',
        'view-search':'#kuro-search-input'
      };
      const selector=selectorByView[activeView.id];
      target=selector?activeView.querySelector(selector):null;
    }

    if(!isUsableInput(target))return;

    event.preventDefault();
    try{target.focus({preventScroll:true})}
    catch(_){target.focus()}
    if(typeof target.setSelectionRange==='function'){
      try{
        const end=target.value.length;
        target.setSelectionRange(end,end);
      }catch(_){}
    }
  });
})();

const OFFICIAL_PUBLIC_HOSTS = new Set(['kurosns.cc.cd','www.kurosns.cc.cd','kuro2.cc.cd','www.kuro2.cc.cd']);
const IS_OFFICIAL_PUBLIC_HOST = OFFICIAL_PUBLIC_HOSTS.has(String(window.location.hostname||'').toLowerCase());
const LOCAL_DEMO_MODE_ALLOWED = !REMOTE_API_ENABLED && !IS_OFFICIAL_PUBLIC_HOST && window.KURO_SNS_ENABLE_LOCAL_DEMO === true;
// The browser-only demo login is generated only in unconfigured non-production development builds.
// Keeping it out of static HTML prevents crawlers from mistaking it for the official account system.
if (LOCAL_DEMO_MODE_ALLOWED && !$('#llocalform')) {
  const panel = $('#auth-login-panel');
  if (panel) {
    const form = h('div','auth-form');
    form.id = 'llocalform';
    const identifierLabel = h('label',null,'IDまたは名前');
    identifierLabel.htmlFor = 'local-lidentifier';
    const identifier = h('input');
    identifier.id = 'local-lidentifier';
    identifier.type = 'text';
    identifier.required = true;
    identifier.maxLength = 40;
    identifier.autocomplete = 'username';
    identifier.placeholder = 'IDまたは表示名';
    identifierLabel.appendChild(identifier);
    const passwordLabel = h('label',null,'パスワード');
    passwordLabel.htmlFor = 'local-lpass';
    const password = h('input');
    password.id = 'local-lpass';
    password.type = 'password';
    password.required = true;
    password.minLength = 6;
    password.autocomplete = 'current-password';
    password.placeholder = 'パスワード（6文字以上）';
    passwordLabel.appendChild(password);
    const note = h('p','auth-description','開発・テスト環境専用のローカルモードです。公式サイトのアカウントや他の端末とは共有されません。');
    const submit = h('button','auth-primary','はじめる');
    submit.type = 'button';
    submit.dataset.submit = '';
    form.append(identifierLabel,passwordLabel,note,submit);
    const switcher = $('#auth-login-switch',panel);
    panel.insertBefore(form,switcher||null);
  }
}

/* [2026-12-15] Message actions (reactions/reply/delete...) open on
   long-press (touch/pen, ~450ms) or right-click, not on a plain tap/click.
   Moving/scrolling cancels the long-press. Links and buttons inside the
   message keep their own tap behavior. Enter/Space still opens the menu
   for keyboard users. */
/* [2026-12-16] iOS SafariはCSSのuser-select:noneだけでは長押し中に
   青いテキスト選択（ハンドル・コピー等のコールアウト）を始めることが
   あるため、メッセージ領域(.msgs)内で選択が始まった瞬間に解除する。
   リンク等の除外要素や吹き出し外（時刻・アバター）でも効く。
   コピーは長押しメニューの「コピー」項目から可能。入力欄は対象外。 */
(function installMessageSelectionGuard(){
  if(window.__kuroMessageSelectionGuard)return;window.__kuroMessageSelectionGuard=true;
  const inMessages=node=>{
    const el=node&&(node.nodeType===1?node:node.parentElement);
    return !!(el&&el.closest&&el.closest('.msgs'));
  };
  document.addEventListener('selectionchange',()=>{
    try{
      const selection=window.getSelection&&window.getSelection();
      if(selection&&selection.rangeCount&&inMessages(selection.anchorNode))selection.removeAllRanges();
    }catch(_){}
  });
  document.addEventListener('selectstart',event=>{if(inMessages(event.target))event.preventDefault()},true);
  document.addEventListener('contextmenu',event=>{if(inMessages(event.target))event.preventDefault()},true);
})();
function attachMessageLongPress(el,open,excludeSelector){
  let timer=null,startX=0,startY=0,fired=false;
  const cancel=()=>{if(timer){clearTimeout(timer);timer=null}};
  // [2026-12-15] 長押し時の青いテキスト選択を出さない・残さない
  const clearSelection=()=>{try{const selection=window.getSelection&&window.getSelection();if(selection&&selection.rangeCount)selection.removeAllRanges()}catch(_){}};
  el.addEventListener('selectstart',event=>event.preventDefault());
  const excluded=event=>!!event.target.closest('button,a,input,textarea,select'+(excludeSelector?','+excludeSelector:''));
  let clearTimer=null;
  const stopClearing=()=>{if(clearTimer){clearInterval(clearTimer);clearTimer=null}};
  el.addEventListener('pointerdown',event=>{
    if(event.pointerType==='mouse')return;
    // [2026-12-16] リンク等の除外要素でも選択解除だけは行う（メニューは出さない）
    clearSelection();stopClearing();clearTimer=setInterval(clearSelection,50);
    if(excluded(event))return;
    fired=false;startX=event.clientX;startY=event.clientY;cancel();
    const point={clientX:event.clientX,clientY:event.clientY,currentTarget:el};
    timer=setTimeout(()=>{timer=null;fired=true;clearSelection();setTimeout(clearSelection,0);setTimeout(clearSelection,120);if(navigator.vibrate)navigator.vibrate(10);open(point)},450);
  });
  el.addEventListener('pointermove',event=>{if(timer&&(Math.abs(event.clientX-startX)>10||Math.abs(event.clientY-startY)>10))cancel()});
  ['pointerup','pointercancel','pointerleave'].forEach(type=>el.addEventListener(type,()=>{cancel();stopClearing();clearSelection()}));
  el.addEventListener('click',event=>{
    if(excluded(event))return;
    event.stopPropagation();
    if(fired){event.preventDefault();fired=false}
  });
  el.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();cancel();clearSelection();open(event)});
  el.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();open(event)}});
}
/* [2026-12-15] On mobile the message long-press menu opens as a bottom
   sheet (full width, dimmed backdrop, swipe-down / backdrop tap to close)
   instead of a floating box at the touch point that covered the input
   bar and ran off-screen. Desktop keeps the right-click popover. */
function messageMenuBackdrop(){
  let backdrop=$('#messagemenubackdrop');
  if(!backdrop){
    backdrop=h('div','message-menu-backdrop');backdrop.id='messagemenubackdrop';backdrop.hidden=true;
    backdrop.addEventListener('click',()=>{closeChatMessageMenu();closeCommunityMessageMenu()});
    document.body.appendChild(backdrop);
  }
  return backdrop;
}
function presentMessageMenu(menu){
  const sheet=window.innerWidth<=760;
  menu.classList.toggle('sheet',sheet);
  messageMenuBackdrop().hidden=!sheet;
  if(sheet&&!menu.dataset.sheetSwipe){
    menu.dataset.sheetSwipe='1';
    let startY=null;
    menu.addEventListener('pointerdown',event=>{startY=menu.scrollTop<=0?event.clientY:null});
    menu.addEventListener('pointermove',event=>{
      if(startY!=null&&event.clientY-startY>70){startY=null;closeChatMessageMenu();closeCommunityMessageMenu()}
    });
    ['pointerup','pointercancel'].forEach(type=>menu.addEventListener(type,()=>{startY=null}));
  }
}
function dismissMessageMenuBackdrop(){const backdrop=$('#messagemenubackdrop');if(backdrop)backdrop.hidden=true}
const ic=n=>{const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('class','i');s.innerHTML='<use href="#'+n+'"/>';return s};
function avatarRetrySource(source,attempt){
  if(!attempt||/^data:|^blob:/i.test(String(source||'')))return source;
  try{
    const url=new URL(source,window.location.href);
    // Also match Worker proxy URLs such as /api/supabase-proxy/storage/...
    if(/(?:^|\/)storage\/v1\/object\/public\/avatars\//i.test(url.pathname)){
      url.searchParams.set('_kuro_avatar_retry',String(attempt)+'-'+Date.now());
      return url.href;
    }
  }catch(_){}
  return source;
}
const av=(name,px,url)=>{
  const initial=[...String(name||'')][0]||'?';
  const e=h('div','avatar c'+(([...String(name||'')].reduce((a,c)=>a+c.charCodeAt(0),0)%5)+1),initial);
  e.style.cssText='width:'+px+'px;height:'+px+'px;font-size:'+px*.38+'px';
  const source=avatarImageSource(url);
  e.dataset.avatarState=source?'loading':'missing';
  if(source){
    const loadAttempt=attempt=>{
      e.textContent='';
      const image=h('img');image.alt='';image.decoding='async';image.loading='lazy';
      image.onload=()=>{e.dataset.avatarState='loaded';e.dataset.avatarRetryCount=String(attempt)};
      image.onerror=()=>{
        if(attempt<2){
          e.dataset.avatarState='retrying';
          e.dataset.avatarRetryCount=String(attempt+1);
          window.setTimeout(()=>loadAttempt(attempt+1),attempt===0?350:1200);
          return;
        }
        e.dataset.avatarState='failed';
        let host='unknown';try{host=new URL(source,window.location.href).host}catch(_){}
        console.warn('KURO SNS avatar image failed after retries',{host});
        image.remove();e.textContent=initial;
      };
      image.src=avatarRetrySource(source,attempt);
      e.appendChild(image);
    };
    loadAttempt(0);
  }
  return e;
};
const formatMessageDateTime=value=>{
  const raw=Number(value),date=new Date(raw>0&&raw<1e12?raw*1000:raw);
  if(Number.isNaN(date.getTime()))return tm(value);
  return date.toLocaleString('ja-JP',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
};
const tm=ts=>new Date(ts).toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'});
/* [2026-12-15] トーク一覧の時刻をLINE風に: 今日=時刻 / 昨日 / それ以前=日付（年が違えば年付き） */
const listTime=ts=>{const d=new Date(ts);if(isNaN(d))return'';const now=new Date(),day=x=>new Date(x.getFullYear(),x.getMonth(),x.getDate()).getTime(),diff=Math.round((day(now)-day(d))/86400000);if(diff<=0)return tm(ts);if(diff===1)return'昨日';return (d.getFullYear()!==now.getFullYear()?d.getFullYear()+'/':'')+(d.getMonth()+1)+'/'+d.getDate()};
const ago=ts=>{const m=Math.floor((Date.now()-ts)/6e4);return m<1?'たった今':m<60?m+'分':m<1440?Math.floor(m/60)+'時間':new Date(ts).toLocaleDateString('ja-JP',{month:'numeric',day:'numeric'})};
const safeImg=u=>/^(https?:\/\/|data:image\/|\/)/.test(u||'')?u:'';
function optimizedImageUrl(value){
  const source=safeImg(value);if(!source)return '';
  try{
    const url=new URL(source,window.location.href),marker='/image/upload/';
    if(url.hostname!=='res.cloudinary.com'||!url.pathname.includes(marker))return source;
    const index=url.pathname.indexOf(marker),suffix=url.pathname.slice(index+marker.length),first=suffix.split('/')[0];
    if(/(?:^|,)f_(?:auto|webp|avif)(?:,|$)/.test(first))return url.href;
    url.pathname=url.pathname.slice(0,index+marker.length)+'f_auto,q_auto/'+suffix;
    return url.href;
  }catch(_){return source}
}
// KURO SNS custom stickers are served from the SNS Cloudinary asset space.
function kuroStickerImageSource(value){
  const safe=safeImg(value);
  if(!safe)return "";
  try{
    const imageUrl=new URL(safe,window.location.href);
    if(imageUrl.origin==="https://res.cloudinary.com"&&
       imageUrl.pathname.startsWith("/obh7ipic/image/upload/")&&
       imageUrl.pathname.includes("/kurosns/stickers/"))return imageUrl.href;
  }catch(_){}
  return "";
}
function avatarImageSource(value){
  const safe=safeImg(value);
  if(!safe||!KURO_SUPABASE_URL||!API_BASE)return safe;
  try{
    const imageUrl=new URL(safe,window.location.href);
    const supabaseOrigin=new URL(KURO_SUPABASE_URL).origin;
    const isProjectStorage=imageUrl.hostname==='cprvpphlfpmiegjiutjn.supabase.co';
    // Profiles created through the canonical Worker domain may contain a direct
    // Storage URL. Normalize it too, including when viewed from kuro2.cc.cd.
    const isCanonicalWorkerStorage=imageUrl.origin==='https://api.kurosns.cc.cd';
    // Existing profiles may still store the former KUROLAB API proxy URL.
    // Rewrite only this exact legacy host and avatar-only proxy path.
    const legacyProxyPrefix='/kurosns-api/api/supabase-proxy';
    const isLegacyAvatar=imageUrl.hostname==='kurolab.cc.cd'&&
      imageUrl.pathname.startsWith(legacyProxyPrefix+'/storage/v1/object/public/avatars/');
    const storagePath=isLegacyAvatar?imageUrl.pathname.slice(legacyProxyPrefix.length):imageUrl.pathname;
    const isAvatarStoragePath=/^\/storage\/v1\/object\/public\/avatars\//i.test(storagePath);
    if((isAvatarStoragePath&&(imageUrl.origin===supabaseOrigin||isProjectStorage||isCanonicalWorkerStorage))||isLegacyAvatar){
      return SUPABASE_PROXY_BASE+storagePath+imageUrl.search;
    }
  }catch(_){}
  return safe;
}
const bottom=e=>{e.scrollTop=e.scrollHeight};
function normalizeSearchTag(value){
  const tag=String(value||'').trim().replace(/^#/,'').normalize('NFC');
  return /^[\p{L}\p{N}_-]{1,64}$/u.test(tag)?tag.toLocaleLowerCase('ja-JP'):'';
}
function extractSearchHashtags(value){
  const tags=new Set();
  for(const match of String(value||'').normalize('NFC').matchAll(/#([\p{L}\p{N}_-]{1,64})(?![\p{L}\p{N}_-])/gu)){
    const tag=normalizeSearchTag(match[1]);if(tag)tags.add(tag);
  }
  return [...tags];
}
function postHashtagMatches(text,value){
  const target=normalizeSearchTag(value);if(!target)return false;
  return extractSearchHashtags(text).includes(target);
}
function searchHashtag(value){
  const tag=normalizeSearchTag(value);if(!tag)return;
  openKuroSearch('#'+tag,'hashtags');
}
function rich(el,t){
  const re=/(https?:\/\/[^\s<]+)|(#[\p{L}\p{N}_-]{1,64})(?![\p{L}\p{N}_-])|(@[A-Za-z0-9_.\u3040-\u30ff\u4e00-\u9fff]+)/gu;let i=0,m;
  while((m=re.exec(t))){
    if(m.index>i)el.append(t.slice(i,m.index));const [x,url,tag,men]=m;let a;
    if(url){a=h('a','lnk',x);a.href=url;a.target='_blank';a.rel='noopener noreferrer'}
    else{a=h('button','lnk',x);a.type='button';a.onclick=tag?()=>searchHashtag(x):()=>openUser(x.slice(1))}
    el.appendChild(a);i=m.index+x.length;
  }
  if(i<t.length)el.append(t.slice(i));
}
document.addEventListener('click',e=>{const i=e.target.closest('.pimg');if(i){$('#lbi').src=i.src;$('#lb').hidden=false}else if(e.target.closest('#lb'))$('#lb').hidden=true});
const setBadge=(s,n)=>{const e=$(s);e.textContent=n;e.style.display=n?'':'none'};
function toast(m){const t=$('#toast');t.textContent=m;t.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>t.classList.remove('show'),2400)}
function autoGrowMessageInput(input){ /* [2026-12-15] 入力欄を内容に合わせて伸縮（最大6行はCSS側） */
  if(!input||input.tagName!=='TEXTAREA')return;
  input.style.height='auto';input.style.height=input.scrollHeight+'px';
}
function sub(sel,fn){const f=document.querySelector(sel);if(!f)return;const onEnter=e=>{
  if(e.key!=='Enter'||e.isComposing||e.keyCode===229)return;
  // メンション候補のEnter選択中は候補側の処理を優先する
  if(typeof kuroMentionPickerState!=='undefined'&&kuroMentionPickerState&&kuroMentionPickerState.input===e.target)return;
  if(e.target.tagName!=='INPUT'&&e.target.tagName!=='TEXTAREA')return;
  if(e.target.tagName==='TEXTAREA'&&e.shiftKey)return;
  if(e.__kuroComposerEnterHandled)return;
  e.__kuroComposerEnterHandled=true;e.preventDefault();e.stopImmediatePropagation();fn();
};
  // 親コンテナではなく入力欄自身に登録し、他の親要素のイベント処理に妨げられないようにする
  f.querySelectorAll('input,textarea').forEach(input=>input.addEventListener('keydown',onEnter,true));
  f.querySelectorAll('[data-submit]').forEach(b=>b.onclick=()=>fn())}
function ask(title,withInput=true,init='',max=40){return new Promise(res=>{const m=$('#ask'),i=$('#ainput');$('#atitle').textContent=title;i.style.display=withInput?'':'none';i.maxLength=max;i.value=init;m.hidden=false;(withInput?i:$('#aok')).focus();
  const done=v=>{m.hidden=true;res(v)};$('#aok').onclick=()=>done(withInput?i.value.trim():true);$('#acancel').onclick=()=>done(null);
  i.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229)$('#aok').click()}})}
addEventListener('error',e=>toast('エラー: '+e.message));
addEventListener('unhandledrejection',e=>{e.preventDefault();console.error(e.reason);toast(e.reason&&e.reason.friendly?e.reason.message:'通信に失敗しました')});

/* ---------- LocalAPI (ブラウザ内保存) ---------- */
const KEY='kuro-sns-v1';
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6);
let mem=null,ls=true,dbCache=null,dbCacheReady=false,dbVersion=0;
try{localStorage.setItem('_t','1');localStorage.removeItem('_t')}catch(e){ls=false}
let discoverCache=null,trendsCache=null;
window.KuroPostCache=window.KuroPostCache||new Map();
function clearPostCache(){if(window.KuroPostCache&&typeof window.KuroPostCache.clear==='function')window.KuroPostCache.clear()}
function invalidateDBCache(){dbCache=null;dbCacheReady=false;dbVersion++;discoverCache=null;trendsCache=null;clearPostCache()}
const createLocalDBFromCurrentUser=()=>({
  user:{...ME},
  posts:[],stories:[],comms:[],chm:{},convs:[],msgs:{},notifs:[],
  mutedConversations:{},reports:[],blockedUsers:[],interests:[],
  following:[],followingByUser:{},followedByUser:{},prototypes:{}
});
const db=()=>{
  if(!ls){
    if(!mem&&ME&&ME.id){
      mem=createLocalDBFromCurrentUser();
      ensureDemoData(mem);
      dbCache=mem;dbCacheReady=true;
    }
    return mem;
  }
  if(dbCacheReady&&dbCache)return dbCache;
  if(dbCacheReady&&!dbCache&&!(ME&&ME.id))return null;
  try{
    const raw=localStorage.getItem(KEY);
    dbCache=raw?JSON.parse(raw):null;
    dbCacheReady=true;
    // ログイン済みなのに保存データが null / 消失している場合は、
    // 現在のユーザー情報を基に空のローカルDBを復旧する。
    if(!dbCache&&ME&&ME.id){
      dbCache=createLocalDBFromCurrentUser();
      ensureDemoData(dbCache);
      put(dbCache);
    }
    return dbCache;
  }catch(e){
    dbCacheReady=false;
    return null;
  }
};
const put=d=>{
  if(!ls){mem=JSON.parse(JSON.stringify(d));dbCache=mem;dbCacheReady=true}
  else{const serialized=JSON.stringify(d);localStorage.setItem(KEY,serialized);dbCache=JSON.parse(serialized);dbCacheReady=true}
  dbVersion++;discoverCache=null;trendsCache=null;clearPostCache();
};
window.KuroLocalDB={read:db,write:put,invalidate:invalidateDBCache,get version(){return dbVersion}};
function cachePost(post){
  if(!post||post.id==null||!window.KuroPostCache)return;
  const key=String(post.id),cache=window.KuroPostCache;
  cache.delete(key);cache.set(key,post);
  while(cache.size>300)cache.delete(cache.keys().next().value);
}
const mut=f=>{const d=db();const r=f(d);put(d);return r};
const friendly=m=>Object.assign(new Error(m),{friendly:true});
function ensureDemoData(d){
  d.posts=Array.isArray(d.posts)?d.posts:[];
  d.stories=Array.isArray(d.stories)?d.stories:[];
  d.convs=Array.isArray(d.convs)?d.convs:[];
  d.msgs=d.msgs&&typeof d.msgs==='object'?d.msgs:{};
  d.mutedConversations=d.mutedConversations&&typeof d.mutedConversations==='object'?d.mutedConversations:{};
  Object.values(d.msgs).forEach(list=>{if(Array.isArray(list))list.forEach(message=>{if(message&&!message.mine&&typeof message.read!=='boolean')message.read=false})});
  d.notifs=Array.isArray(d.notifs)?d.notifs:[];
  d.interests=Array.isArray(d.interests)?d.interests:[];
  d.users=Array.isArray(d.users)?d.users:[];
  const demoUserIds=new Set(['demo-user-game','demo-user-pixel','demo-user-daily','demo-user-friend']);
  const demoConversationIds=new Set(['demo-conv-pixel']);
  const demoContentIds=new Set(['demo-post-game-1','demo-post-pixel-1','demo-post-daily-1','demo-reply-pixel-1','demo-reply-game-1','demo-story-game','demo-story-pixel','demo-notif-1','demo-msg-pixel-1']);
  const isDemoRecord=item=>!!(item&&(item.demo===true||item.isDemo===true||item.is_demo===true||String(item.id||'').toLowerCase().startsWith('demo-')||String(item.uid||'').toLowerCase().startsWith('demo-')||String(item.handle||'').toLowerCase().endsWith('_demo')));
  d.posts=d.posts.filter(item=>!demoContentIds.has(String(item?.id))&&!demoUserIds.has(String(item?.uid))&&!isDemoRecord(item));
  d.stories=d.stories.filter(item=>!demoContentIds.has(String(item?.id))&&!demoUserIds.has(String(item?.uid))&&!isDemoRecord(item));
  d.notifs=d.notifs.filter(item=>!demoContentIds.has(String(item?.id))&&!item?.demo&&!demoUserIds.has(String(item?.actorId))&&!isDemoRecord(item));
  d.users=d.users.filter(user=>!demoUserIds.has(String(user?.id))&&!String(user?.handle||'').endsWith('_demo')&&!user?.demo&&!isDemoRecord(user));
  d.following=Array.isArray(d.following)?d.following.filter(id=>!demoUserIds.has(String(id))&&!String(id).toLowerCase().startsWith('demo-')):[];
  d.followingByUser=d.followingByUser&&typeof d.followingByUser==='object'?d.followingByUser:{};
  d.followedByUser=d.followedByUser&&typeof d.followedByUser==='object'?d.followedByUser:{};
  for(const map of [d.followingByUser,d.followedByUser]){
    demoUserIds.forEach(id=>delete map[id]);
    Object.keys(map).forEach(id=>{if(String(id).toLowerCase().startsWith('demo-'))delete map[id];else if(Array.isArray(map[id]))map[id]=map[id].filter(value=>!demoUserIds.has(String(value))&&!String(value).toLowerCase().startsWith('demo-'))});
  }
  d.convs=d.convs.filter(conversation=>!demoConversationIds.has(String(conversation?.id))&&!String(conversation?.handle||'').endsWith('_demo')&&!isDemoRecord(conversation));
  demoConversationIds.forEach(id=>delete d.msgs[id]);
  Object.keys(d.msgs).forEach(id=>{if(String(id).toLowerCase().startsWith('demo-'))delete d.msgs[id];else if(Array.isArray(d.msgs[id]))d.msgs[id]=d.msgs[id].filter(message=>!demoContentIds.has(String(message?.id))&&!demoUserIds.has(String(message?.uid))&&!isDemoRecord(message))});
  delete d.demoSeeded;
  d.comms=Array.isArray(d.comms)?d.comms.filter(c=>!isDemoRecord(c)):[];
  d.comms.forEach(c=>{
    c.channels=Array.isArray(c.channels)?c.channels.filter(channel=>!isDemoRecord(channel)):[];
    if(!Array.isArray(c.members)||!c.members.length)c.members=[{id:d.user.id,name:d.user.name,handle:d.user.handle,avatar:d.user.avatar||'',role:'owner',online:true}];
    if(!c.invite)c.invite='KURO-'+uid().toUpperCase();
    if(!Array.isArray(c.bans))c.bans=[];
    c.channels=Array.isArray(c.channels)?c.channels:[{id:uid(),name:'雑談',topic:''}];
  });
  d.reports=Array.isArray(d.reports)?d.reports:[];
  d.blockedUsers=Array.isArray(d.blockedUsers)?d.blockedUsers:[];
  const prototypeDefaults={drafts:[],scheduled:[],polls:[],lists:[],events:[],mutedWords:[],notificationPrefs:{follow:true,mention:true,reply:true,like:false,dm:true,community:true}};
  d.prototypes=d.prototypes&&typeof d.prototypes==='object'?d.prototypes:{};
  Object.keys(prototypeDefaults).forEach(key=>{if(d.prototypes[key]==null)d.prototypes[key]=prototypeDefaults[key]});
  ['drafts','scheduled','polls','lists','events','mutedWords'].forEach(key=>{if(!Array.isArray(d.prototypes[key]))d.prototypes[key]=[]});
  d.prototypes.notificationPrefs={...prototypeDefaults.notificationPrefs,...(d.prototypes.notificationPrefs||{})};
  d.chm=d.chm&&typeof d.chm==='object'?d.chm:{};
  return d;
}
const needServer=async()=>{throw friendly('この機能はサーバーに接続しているときだけ使えます')};
const localCommunitySummary=(c,d)=>({id:c.id,name:c.name,desc:c.desc||'',iconImage:c.iconImage||'',joinApproval:c.joinApproval===true,welcomeMessage:c.welcomeMessage||'',role:(c.members||[]).find(m=>String(m.id)===String(d.user.id))?.role||'member',members:(c.members||[]).length,unread:0,invite:c.invite||''});
const localCommunityUsers=(d)=>new Map([[String(d.user.id),d.user],...(d.users||[]).map(u=>[String(u.id),u])]);
async function hashLocalPassword(password,salt){
  if(!crypto||!crypto.subtle)throw friendly('このブラウザではローカルパスワード認証を利用できません');
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:120000,hash:'SHA-256'},key,256);
  return Array.from(new Uint8Array(bits),b=>b.toString(16).padStart(2,'0')).join('');
}
const LocalAPI={
  me:async()=>{const d=db();if(!d||d.out)return null;ensureDemoData(d);put(d);return{...d.user,posts:d.posts.filter(p=>p.uid===d.user.id).length}},
  stories:async()=>{const d=db();if(!Array.isArray(d.stories))d.stories=[];const active=d.stories.filter(s=>s.expiresAt>Date.now());if(active.length!==d.stories.length){d.stories=active;put(d)}return active.map(s=>({...s,reactions:Object.fromEntries(Object.entries(s.reactions||{}).map(([emoji,ids])=>[emoji,Array.isArray(ids)?ids.slice():[]])),mine:String(s.uid)===String(d.user.id)}))},
  createStory:async b=>mut(d=>{d.stories=d.stories||[];const ts=Date.now(),s={id:uid(),uid:d.user.id,name:d.user.name,handle:d.user.handle,avatar:d.user.avatar||'',text:b.text||'',img:b.img||'',ts,expiresAt:ts+86400000,mine:true};d.stories.push(s);return s}),
  deleteStory:async id=>mut(d=>{d.stories=(d.stories||[]).filter(s=>s.id!==id)}),
  reactStory:async(id,emoji)=>mut(d=>{
    const story=(d.stories||[]).find(item=>String(item.id)===String(id));
    if(!story||String(story.uid)===String(d.user.id))throw friendly('このストーリーにはリアクションできません');
    story.reactions=story.reactions||{};
    const userId=String(d.user.id),current=(story.reactions[emoji]||[]).map(String),already=current.includes(userId);
    Object.keys(story.reactions).forEach(key=>{
      story.reactions[key]=(story.reactions[key]||[]).filter(value=>String(value)!==userId);
      if(!story.reactions[key].length)delete story.reactions[key];
    });
    if(!already)(story.reactions[emoji]=story.reactions[emoji]||[]).push(userId);
    return {...story,reactions:Object.fromEntries(Object.entries(story.reactions).map(([key,ids])=>[key,ids.slice()]))};
  }),

  login:async({identifier,password})=>{
    let d=db();
    const value=String(identifier||'').trim().replace(/^@/,'');
    if(!value)throw friendly('IDまたは名前を入力してください');
    if(!d)d={user:{id:uid(),name:value,handle:value.toLowerCase().replace(/[^a-z0-9_]/g,'_').slice(0,20)||'kuro_user',bio:'',link:''},posts:[],stories:[],comms:[{id:uid(),name:'はじめてのコミュニティ',channels:[{id:uid(),name:'雑談'}]}],chm:{},convs:[],msgs:{},notifs:[{id:uid(),text:'Kuro SNS へようこそ!',ts:Date.now(),read:false}]};
    else if(d.user&&!([d.user.id,d.user.handle,d.user.name].some(v=>String(v||'').toLowerCase()===value.toLowerCase())))throw friendly('IDまたは名前が一致しません');
    if(!password||password.length<6)throw friendly('パスワードは6文字以上で入力してください');
    const salt=d.localAuth&&d.localAuth.salt?d.localAuth.salt:(()=>{const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')})();
    const digest=await hashLocalPassword(password,salt);
    if(d.localAuth&&d.localAuth.hash&&d.localAuth.hash!==digest)throw friendly('パスワードが正しくありません');
    d.localAuth={salt,hash:digest};
    d.out=false;ensureDemoData(d);put(d);return d.user
  },
  logout:async()=>{const d=db();if(d){d.out=true;put(d)}},
  updateMe:async b=>mut(d=>{Object.assign(d.user,b);d.posts.forEach(p=>{if(p.uid===d.user.id)p.name=d.user.name});return d.user}),
  feed:async({q,cursor,author,tab,collectionId,tag,limit})=>{
    const d=db(),i=+cursor||0,pageSize=Math.min(50,Math.max(1,Number(limit)||20)),blocked=new Set((d.blockedUsers||[]).map(String)),query=(q||'').toLowerCase(),hashtag=tag?normalizeSearchTag(tag):'',collectionMap=d.prototypes?.postCollectionMap||{},collectionNames=new Map((d.prototypes?.savedCollections||[]).map(item=>[String(item.id),String(item.name||'')]));
    const mutedTerms=(d.prototypes?.mutedWords||[]).map(term=>String(term).trim().toLowerCase()).filter(Boolean);
    let a=d.posts.filter(p=>{
      const assigned=String(collectionMap[p.id]||'');
      const collectionMatch=!collectionId||(collectionId==='__uncategorized__'?!assigned:assigned===String(collectionId));
      return !p.parent&&!blocked.has(String(p.uid))&&!mutedTerms.some(term=>(p.text||'').toLowerCase().includes(term))&&(!author||String(p.uid)===String(author))&&(tab!=='saved'||p.saved)&&(tab!=='following'||(d.following||[]).map(String).includes(String(p.uid)))&&(!query||(p.text||'').toLowerCase().includes(query))&&(!tag||(hashtag&&postHashtagMatches(p.text,hashtag)))&&collectionMatch;
    });
    const followedIds=new Set((d.following||[]).map(String)),viewerTags=new Set(),quoteCounts=new Map(),now=Date.now();
    d.posts.filter(post=>String(post.uid)===String(d.user.id)).forEach(post=>{
      for(const match of String(post.text||'').matchAll(/[#＃]([\p{L}\p{N}_]{1,30})/gu))viewerTags.add(match[1].normalize('NFKC').toLocaleLowerCase());
    });
    d.posts.forEach(post=>{if(post.quotePostId){const id=String(post.quotePostId);quoteCounts.set(id,(quoteCounts.get(id)||0)+1)}});
    const timeOf=post=>Number(post.ts)||0;
    const engagementOf=post=>Math.max(0,Number(post.likes)||0)*2+Math.max(0,Number(post.reposts)||0)*3+Math.max(0,Number(post.replies)||0)*2+Math.max(Math.max(0,Number(post.quoteCount)||0),quoteCounts.get(String(post.id))||0)*2;
    const ageHoursOf=post=>Math.max(0,(now-timeOf(post))/3600000);
    const interestOf=post=>[...String(post.text||'').matchAll(/[#＃]([\p{L}\p{N}_]{1,30})/gu)].reduce((count,match)=>count+(viewerTags.has(match[1].normalize('NFKC').toLocaleLowerCase())?1:0),0);
    if(tab==='popular'){
      a.sort((x,y)=>engagementOf(y)-engagementOf(x)||timeOf(y)-timeOf(x));
    }else if(!tab||tab==='recommended'){
      const recommendationScore=post=>engagementOf(post)*0.7+12*Math.exp(-ageHoursOf(post)/72)+interestOf(post)*6+(followedIds.has(String(post.uid))?1:0);
      a.sort((x,y)=>recommendationScore(y)-recommendationScore(x)||timeOf(y)-timeOf(x));
    }else{
      a.sort((x,y)=>timeOf(y)-timeOf(x));
    }
    const items=a.slice(i,i+pageSize).map(p=>{
      const quoted=d.posts.find(item=>p.quotePostId&&String(item.id)===String(p.quotePostId));
      const quoteProfile=quoted?((quoted.uid===d.user.id)?d.user:(d.users||[]).find(user=>String(user.id)===String(quoted.uid))||{}):{};
      return {...p,avatar:String(p.uid)===String(d.user.id)?d.user.avatar:(d.users||[]).find(u=>String(u.id)===String(p.uid))?.avatar||'',mine:String(p.uid)===String(d.user.id),collectionId:String(collectionMap[p.id]||''),collectionName:collectionNames.get(String(collectionMap[p.id]||''))||'',quoteCount:d.posts.filter(item=>String(item.quotePostId||'')===String(p.id)).length,quotedPost:quoted?{id:quoted.id,uid:quoted.uid,name:quoted.name||quoteProfile.name||'ユーザー',handle:quoted.handle||quoteProfile.handle||'',avatar:quoted.avatar||quoteProfile.avatar||'',text:quoted.text||'',img:quoted.img||'',ts:quoted.ts}:null,quoteUnavailable:!!p.quotePostId&&!quoted};
    });
    return{items,next:a.length>i+pageSize?String(i+pageSize):null}
  },
  createPost:async b=>mut(d=>{
    const quotePostId=String(b.quotePostId||'').trim(),quoted=quotePostId?d.posts.find(item=>String(item.id)===quotePostId):null;
    if(quotePostId&&!quoted)throw friendly('引用元の投稿が見つかりません');
    const post={id:uid(),uid:d.user.id,name:d.user.name,handle:d.user.handle,text:b.text||'',img:b.img||'',ts:Date.now(),likes:0,reposts:0,liked:false,reposted:false,parent:b.parent||null,quotePostId:quotePostId||null,replies:0,quoteCount:0,quotedPost:quoted?{id:quoted.id,uid:quoted.uid,name:quoted.name,handle:quoted.handle,avatar:quoted.avatar||'',text:quoted.text||'',img:quoted.img||'',ts:quoted.ts}:null};
    d.posts.push(post);if(b.parent){const parent=d.posts.find(x=>x.id===b.parent);if(parent)parent.replies++}
    return post;
  }),
  editPost:async(id,text)=>mut(d=>{const p=d.posts.find(x=>String(x.id)===String(id));if(!p||String(p.uid)!==String(d.user.id))throw friendly('自分の投稿だけ編集できます');if(p.text!==text){p.history=Array.isArray(p.history)?p.history:[];p.history.push({text:p.text||'',editedAt:Date.now()});p.history=p.history.slice(-10);p.text=text;p.editedAt=Date.now()}return p}),
  deletePost:async id=>mut(d=>{const removed=new Set([String(id)]);let changed=true;while(changed){changed=false;d.posts.forEach(p=>{if(p.parent&&removed.has(String(p.parent))&&!removed.has(String(p.id))){removed.add(String(p.id));changed=true}})}d.posts=d.posts.filter(p=>!removed.has(String(p.id)))}),
  react:async(id,k,on)=>mut(d=>{const p=d.posts.find(x=>x.id===id);if(k==='save'){p.saved=on;return}const f=k==='like'?['likes','liked']:['reposts','reposted'];p[f[1]]=on;p[f[0]]=Math.max(0,p[f[0]]+(on?1:-1))}),
  setPinnedPost:async id=>mut(d=>{
    if(id!=null){
      const target=d.posts.find(post=>String(post.id)===String(id));
      if(!target||String(target.uid)!==String(d.user.id)||target.parent)throw friendly('自分の通常投稿だけ固定できます');
    }
    d.posts.forEach(post=>{if(String(post.uid)===String(d.user.id))post.pinned=id!=null&&String(post.id)===String(id)});
    return id==null?null:String(id);
  }),
  setPostCollection:async(id,collectionId)=>mut(d=>{
    const post=d.posts.find(item=>String(item.id)===String(id));
    if(!post||!post.saved)throw friendly('保存済みの投稿だけ整理できます');
    d.prototypes=d.prototypes||{};d.prototypes.postCollectionMap=d.prototypes.postCollectionMap||{};
    if(collectionId){
      const exists=(d.prototypes.savedCollections||[]).some(item=>String(item.id)===String(collectionId));
      if(!exists)throw friendly('コレクションが見つかりません');
      d.prototypes.postCollectionMap[String(id)]=String(collectionId);
    }else delete d.prototypes.postCollectionMap[String(id)];
  }),

  communities:async()=>{const d=db();return d.comms.filter(c=>(c.members||[]).some(m=>String(m.id)===String(d.user.id))).map(c=>localCommunitySummary(c,d))},
  createCommunity:async(options,desc)=>mut(d=>{const config=options&&typeof options==='object'?options:{name:options,desc};const c={id:uid(),name:config.name,desc:config.desc||'',iconImage:config.iconImage||'',joinApproval:config.joinApproval===true,welcomeMessage:config.welcomeMessage||'',invite:'KURO-'+uid().toUpperCase(),members:[{id:d.user.id,name:d.user.name,handle:d.user.handle,avatar:d.user.avatar||'',role:'owner',online:true}],bans:[],channels:[{id:uid(),name:'雑談',topic:''}]};d.comms.push(c);return localCommunitySummary(c,d)}),
  updateCommunity:async(id,b)=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(id));if(!c)throw friendly('コミュニティが見つかりません');const me=(c.members||[]).find(m=>String(m.id)===String(d.user.id));if(!me||!['owner','admin'].includes(me.role))throw friendly('編集権限がありません');Object.assign(c,b)}),
  deleteCommunity:async id=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(id));if(!c)throw friendly('コミュニティが見つかりません');const me=(c.members||[]).find(m=>String(m.id)===String(d.user.id));if(!me||me.role!=='owner')throw friendly('削除できるのはオーナーだけです');c.channels.forEach(ch=>delete d.chm[ch.id]);d.comms=d.comms.filter(x=>x!==c)}),
  joinCommunity:async code=>mut(d=>{const c=d.comms.find(x=>String(x.invite||'').toLowerCase()===String(code||'').trim().toLowerCase());if(!c)throw friendly('招待コードが見つかりません');if((c.bans||[]).map(String).includes(String(d.user.id)))throw friendly('このコミュニティには参加できません');if((c.members||[]).some(m=>String(m.id)===String(d.user.id)))throw friendly('既に参加しています');c.members.push({id:d.user.id,name:d.user.name,handle:d.user.handle,avatar:d.user.avatar||'',role:'member',online:true});return localCommunitySummary(c,d)}),
  leaveCommunity:async id=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(id));if(!c)throw friendly('コミュニティが見つかりません');const index=(c.members||[]).findIndex(m=>String(m.id)===String(d.user.id));if(index<0)throw friendly('参加していません');const wasOwner=c.members[index].role==='owner';c.members.splice(index,1);if(wasOwner&&c.members.length)c.members[0].role='owner';if(!c.members.length){c.channels.forEach(ch=>delete d.chm[ch.id]);d.comms=d.comms.filter(x=>x!==c)}}),
  resetInvite:async id=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(id)),me=c&&(c.members||[]).find(m=>String(m.id)===String(d.user.id));if(!me||!['owner','admin'].includes(me.role))throw friendly('招待コードを再発行する権限がありません');c.invite='KURO-'+uid().toUpperCase();return{invite:c.invite}}),
  setRole:async(cId,uId,role)=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(cId)),me=c&&(c.members||[]).find(m=>String(m.id)===String(d.user.id)),target=c&&(c.members||[]).find(m=>String(m.id)===String(uId));if(!me||me.role!=='owner'||!target||String(target.id)===String(me.id))throw friendly('役職を変更する権限がありません');if(['admin','moderator','member'].includes(role)){if(target.role==='owner')throw friendly('オーナーの役職はここから変更できません');target.role=role}else throw friendly('無効な役職です')}),
  transferCommunityOwner:async(cId,uId)=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(cId)),me=c&&(c.members||[]).find(m=>String(m.id)===String(d.user.id)),target=c&&(c.members||[]).find(m=>String(m.id)===String(uId));if(!c||!me||me.role!=='owner'||!target||String(target.id)===String(me.id))throw friendly('オーナーを移行する権限がありません');me.role='admin';target.role='owner';c.ownerId=String(uId);return{ok:true,ownerId:String(uId)}}),
  kick:async(cId,uId,ban)=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(cId)),me=c&&(c.members||[]).find(m=>String(m.id)===String(d.user.id)),index=c&&(c.members||[]).findIndex(m=>String(m.id)===String(uId)),target=c&&c.members[index],rank={owner:4,admin:3,moderator:2,member:1};if(!me||!target||String(target.id)===String(me.id)||rank[me.role]<=rank[target.role]||rank[me.role]<2)throw friendly('このメンバーを退出させる権限がありません');c.members.splice(index,1);if(ban){c.bans=c.bans||[];if(!c.bans.map(String).includes(String(uId)))c.bans.push(String(uId))}}),
  bans:async id=>{const d=db(),c=d.comms.find(x=>String(x.id)===String(id));if(!c)return[];const lookup=localCommunityUsers(d);return(c.bans||[]).map(uid=>lookup.get(String(uid))).filter(Boolean).map(u=>({id:u.id,name:u.name,handle:u.handle,avatar:u.avatar||''}))},
  unban:async(cId,uId)=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(cId)),me=c&&(c.members||[]).find(m=>String(m.id)===String(d.user.id));if(!me||!['owner','admin','moderator'].includes(me.role))throw friendly('BANを解除する権限がありません');c.bans=(c.bans||[]).filter(id=>String(id)!==String(uId))}),
  members:async id=>{const d=db(),c=d.comms.find(x=>String(x.id)===String(id));if(!c)return[];const lookup=localCommunityUsers(d);return(c.members||[]).map(m=>{const u=lookup.get(String(m.id))||m;return{id:m.id,name:u.name||m.name||'ユーザー',handle:u.handle||m.handle||'',avatar:u.avatar||m.avatar||'',role:m.role||'member',online:String(m.id)===String(d.user.id)}})},
  channels:async c=>db().comms.find(x=>x.id===c).channels.map(x=>({...x,topic:x.topic||'',unread:0})),
  createChannel:async(c,n)=>mut(d=>{d.comms.find(x=>x.id===c).channels.push({id:uid(),name:n,topic:''})}),
  updateChannel:async(id,b)=>mut(d=>{for(const c of d.comms){const x=c.channels.find(y=>y.id===id);if(x)Object.assign(x,b)}}),
  deleteChannel:async id=>mut(d=>{for(const c of d.comms){const i=c.channels.findIndex(y=>y.id===id);if(i>=0){if(c.channels.length<2)throw friendly('最後のチャンネルは削除できません');c.channels.splice(i,1);delete d.chm[id]}}}),
  chMessages:async i=>{
    const d=db(),community=(d.comms||[]).find(item=>(item.channels||[]).some(channel=>String(channel.id)===String(i))&&(item.members||[]).some(member=>String(member.id)===String(d.user.id)));
    const membership=community&&(community.members||[]).find(member=>String(member.id)===String(d.user.id));
    const permissionContext=community?{id:community.id,role:membership&&membership.role||'member'}:null;
    const canModerate=!!(permissionContext&&hasCommunityPermission(permissionContext,'moderateMessages'));
    return(d.chm[i]||[]).map(m=>{
      const mine=m.uid!=null?String(m.uid)===String(d.user.id):String(m.handle||'')===String(d.user.handle||'');
      return{...m,mine,canDelete:mine||canModerate};
    });
  },
  sendChMessage:async(i,b)=>mut(d=>{const message={id:uid(),uid:d.user.id,name:d.user.name,handle:d.user.handle,text:b.text,img:b.img,ts:Date.now()};if(b.replyTo)message.replyTo=b.replyTo;(d.chm[i]=d.chm[i]||[]).push(message);return message}),
  reactChMessage:async(ch,id,emoji)=>mut(d=>{const message=(d.chm[ch]||[]).find(item=>String(item.id)===String(id));if(!message)throw friendly('メッセージが見つかりません');message.reactions=message.reactions||{};const userId=String(d.user.id),current=(message.reactions[emoji]||[]).map(String),already=current.includes(userId);Object.keys(message.reactions).forEach(key=>{message.reactions[key]=(message.reactions[key]||[]).filter(value=>String(value)!==userId);if(!message.reactions[key].length)delete message.reactions[key]});if(!already)(message.reactions[emoji]=message.reactions[emoji]||[]).push(userId);return message;}),
  editChMessage:async(ch,id,t)=>mut(d=>{const m=d.chm[ch].find(x=>x.id===id);m.text=t;m.edited=true}),
  deleteChMessage:async(ch,id)=>mut(d=>{d.chm[ch]=d.chm[ch].filter(x=>x.id!==id)}),
  searchComm:async(cid,q)=>{const d=db(),c=d.comms.find(x=>x.id===cid),L=q.toLowerCase(),out=[];c.channels.forEach(ch=>(d.chm[ch.id]||[]).forEach(m=>{if((m.text||'').toLowerCase().includes(L))out.push({id:m.id,chid:ch.id,channel:ch.name,name:m.name,handle:m.handle,avatar:'',text:m.text,ts:m.ts})}));return out.sort((a,b)=>b.ts-a.ts).slice(0,50)},
  deleteAccount:async()=>{if(ls)localStorage.removeItem(KEY);else mem=null;invalidateDBCache()},
  convs:async()=>{const d=db();return d.convs.map(c=>{const messages=d.msgs[c.id]||[],m=messages[messages.length-1],unread=messages.filter(x=>!x.systemEvent&&!x.mine&&!x.read).length;return{...c,last:m?(m.text||'[画像]'):'',ts:m&&m.ts,unread,muted:!!d.mutedConversations[c.id]}}).sort((a,b)=>(b.ts||0)-(a.ts||0))},
  createConv:async hd=>mut(d=>{hd=hd.replace(/^@/,'');let c=d.convs.find(x=>x.handle===hd&&!x.group);if(!c){const u=(d.users||[]).find(x=>x.handle===hd)||{};c={id:uid(),name:u.name||hd,handle:hd,avatar:u.avatar||'',group:false,participants:[d.user.id,...(u.id?[u.id]:[])]};d.convs.push(c);d.msgs[c.id]=d.msgs[c.id]||[]}return c}),
  createGroupConv:async(name,handles,avatarUrl)=>mut(d=>{
   const selected=[...new Set((handles||[]).map(h=>String(h).replace(/^@/,'')).filter(Boolean))].map(handle=>(d.users||[]).find(u=>u.handle===handle)).filter(Boolean);
   if(!selected.length)throw friendly('グループに追加するメンバーを選んでください');
   const c={id:uid(),name:String(name||'').trim()||selected.map(u=>u.name).slice(0,2).join('・')+' グループ',handle:'',avatar:String(avatarUrl||''),group:true,createdBy:d.user.id,participants:[d.user.id,...selected.map(u=>u.id)]};
   d.convs.push(c);
   d.msgs[c.id]=[{id:uid(),mine:false,systemEvent:{type:'group_created'},text:(d.user.name||'ユーザー')+'さんがグループを作成しました',ts:Date.now()}];
   selected.forEach(user=>d.msgs[c.id].push({id:uid(),mine:false,systemEvent:{type:'member_joined'},text:(user.name||'ユーザー')+'さんがグループに参加しました',ts:Date.now()}));
   return c;
  }),
  updateGroupConv:async(id,patch)=>mut(d=>{
   const c=d.convs.find(x=>String(x.id)===String(id)&&x.group);
   if(!c||!(c.participants||[]).map(String).includes(String(d.user.id)))throw friendly('このグループに参加していません');
   const messages=d.msgs[id]=d.msgs[id]||[],oldName=c.name,oldAvatar=c.avatar||'';
   if(patch.name!==undefined)c.name=String(patch.name||'').trim().slice(0,40);
   if(patch.description!==undefined)c.description=String(patch.description||'').trim().slice(0,160);
   if(patch.avatarUrl!==undefined)c.avatar=String(patch.avatarUrl||'');
   if(oldName!==c.name)messages.push({id:uid(),mine:false,systemEvent:{type:'group_renamed'},text:(d.user.name||'ユーザー')+'さんがグループ名を「'+oldName+'」から「'+c.name+'」に変更しました',ts:Date.now()});
   if(oldAvatar!==c.avatar)messages.push({id:uid(),mine:false,systemEvent:{type:'group_avatar_changed'},text:(d.user.name||'ユーザー')+'さんがグループ画像を変更しました',ts:Date.now()});
   return c;
  }),
  addGroupMembers:async(id,handles)=>mut(d=>{
   const c=d.convs.find(x=>String(x.id)===String(id)&&x.group);
   if(!c||!(c.participants||[]).map(String).includes(String(d.user.id)))throw friendly('このグループに参加していません');
   const known=new Set((c.participants||[]).map(String)),added=[];
   (handles||[]).forEach(handle=>{const user=(d.users||[]).find(item=>item.handle===String(handle).replace(/^@/,''));if(user&&(d.following||[]).map(String).includes(String(user.id))&&!known.has(String(user.id))){known.add(String(user.id));added.push(user)}});
   if(!added.length)throw friendly('追加できるユーザーがいません');
   c.participants=[...known];
   const messages=d.msgs[id]=d.msgs[id]||[];
   added.forEach(user=>messages.push({id:uid(),mine:false,systemEvent:{type:'member_joined'},text:(user.name||'ユーザー')+'さんがグループに参加しました',ts:Date.now()}));
   return{ok:true,added:added.map(user=>user.id)};
  }),
  removeGroupMember:async(id,userId)=>mut(d=>{
   const c=d.convs.find(x=>String(x.id)===String(id)&&x.group);
   if(!c||!(c.participants||[]).map(String).includes(String(d.user.id)))throw friendly('このグループに参加していません');
   if(String(userId)===String(d.user.id))throw friendly('自分が退出する場合はグループから退出を選んでください');
   if(!(c.participants||[]).map(String).includes(String(userId)))throw friendly('このユーザーはグループに参加していません');
   const person=(d.users||[]).find(user=>String(user.id)===String(userId));
   c.participants=(c.participants||[]).filter(memberId=>String(memberId)!==String(userId));
   (d.msgs[id]=d.msgs[id]||[]).push({id:uid(),mine:false,systemEvent:{type:'member_removed'},text:(d.user.name||'ユーザー')+'さんが'+(person?.name||'ユーザー')+'さんをグループから削除しました',ts:Date.now()});
   return{ok:true};
  }),
  groupInfo:async id=>{const d=db(),c=d.convs.find(x=>String(x.id)===String(id)&&x.group);if(!c)throw friendly('グループが見つかりません');const people=[...(d.users||[]),d.user].filter(Boolean),lookup=new Map(people.map(user=>[String(user.id),user]));const members=(c.participants||[]).map(userId=>{const person=lookup.get(String(userId));return person?{id:person.id,name:person.name||'ユーザー',handle:person.handle||'',avatar:person.avatar||'',role:'member'}:{id:userId,name:'ユーザー',handle:'',avatar:'',role:'member'}});return{...c,role:'member',members,participants:members.map(member=>member.id)}},
  leaveGroupConv:async id=>mut(d=>{const index=d.convs.findIndex(x=>String(x.id)===String(id)&&x.group);if(index<0)throw friendly('グループが見つかりません');d.convs.splice(index,1);delete d.msgs[id]}),
  stickerPacks:async()=>({packs:[]}),
  messages:async i=>(db().msgs[i]||[]).map(m=>({...m})),
  sendMessage:async(i,b)=>mut(d=>{const c=d.convs.find(x=>String(x.id)===String(i));if(!c)throw friendly('トークが見つかりません');const message={id:uid(),mine:true,name:d.user.name,handle:d.user.handle,text:b.text||'',img:b.img||'',media:Array.isArray(b.media)?b.media:[],ts:Date.now(),delivery:'sent'};if(b.replyTo)message.replyTo={...b.replyTo};if(b.storyReply)message.storyReply={...b.storyReply};if(b.profileShare)message.profileShare={...b.profileShare};(d.msgs[i]=d.msgs[i]||[]).push(message);return message}),
  editMessage:async(i,id,text)=>mut(d=>{const m=(d.msgs[i]||[]).find(x=>String(x.id)===String(id));if(!m||!m.mine)throw friendly('自分のメッセージだけ編集できます');m.text=text;m.edited=true;m.editedAt=Date.now();return m}),
  deleteMessage:async(i,id)=>mut(d=>{const list=d.msgs[i]||[],m=list.find(x=>String(x.id)===String(id));if(!m||!m.mine)throw friendly('自分のメッセージだけ削除できます');d.msgs[i]=list.filter(x=>String(x.id)!==String(id))}),
  reactMessage:async(i,id,emoji)=>mut(d=>{
    const message=(d.msgs[i]||[]).find(item=>String(item.id)===String(id));
    if(!message)throw friendly('メッセージが見つかりません');
    message.reactions=message.reactions||{};
    const userId=String(d.user.id),current=(message.reactions[emoji]||[]).map(String),already=current.includes(userId);
    Object.keys(message.reactions).forEach(key=>{
      message.reactions[key]=(message.reactions[key]||[]).filter(value=>String(value)!==userId);
      if(!message.reactions[key].length)delete message.reactions[key];
    });
    if(!already)(message.reactions[emoji]=message.reactions[emoji]||[]).push(userId);
    return message;
  }),

  markRead:async i=>mut(d=>{(d.msgs[i]||[]).forEach(m=>{if(!m.mine&&!m.read){m.read=true;m.readAt=Date.now()}})}),
  setConvMuted:async(i,muted)=>mut(d=>{d.mutedConversations[i]=!!muted}),
  post:async id=>{const d=db(),f=p=>{if(!p)return null;const u=p.uid===d.user.id?d.user:(d.users||[]).find(x=>x.id===p.uid)||{};return{...p,avatar:u.avatar||'',mine:p.uid===d.user.id}};return{post:f(d.posts.find(x=>x.id===id)),replies:d.posts.filter(x=>x.parent===id).map(f)}},
  user:async hd=>{const d=db();if(hd===d.user.handle)return{...d.user,posts:d.posts.filter(p=>p.uid===d.user.id&&!p.parent).length,followers:(d.followedByUser[d.user.id]||[]).length,following:(d.following||[]).length,isMe:true,isMutual:false,commonFollowing:[]};const u=(d.users||[]).find(x=>x.handle===hd);if(!u)throw new Error('ユーザーが見つかりません');if((d.blockedUsers||[]).map(String).includes(String(u.id)))throw friendly('ブロック中のユーザーのプロフィールは表示できません');const common=(d.following||[]).filter(id=>(d.followingByUser[u.id]||[]).includes(id));return{...u,posts:d.posts.filter(p=>p.uid===u.id&&!p.parent).length,followers:(d.followedByUser[u.id]||[]).length,following:(d.followingByUser[u.id]||[]).length,isFollowing:(d.following||[]).includes(u.id),isMutual:(d.following||[]).includes(u.id)&&(d.followingByUser[u.id]||[]).includes(d.user.id),commonFollowing:common.map(id=>{const person=id===d.user.id?d.user:(d.users||[]).find(x=>x.id===id);return person?{id:person.id,name:person.name,handle:person.handle}:null}).filter(Boolean),isMe:false}},
  follow:async(hd,on)=>mut(d=>{const u=(d.users||[]).find(x=>x.handle===hd);if(!u)throw new Error('ユーザーが見つかりません');d.following=d.following||[];d.following=d.following.filter(id=>id!==u.id);if(on)d.following.push(u.id);d.followingByUser[d.user.id]=d.following.slice();d.followedByUser[u.id]=d.followedByUser[u.id]||[];d.followedByUser[u.id]=d.followedByUser[u.id].filter(id=>id!==d.user.id);if(on)d.followedByUser[u.id].push(d.user.id)}),
  users:async q=>{const d=db(),query=(q||'').toLowerCase(),blocked=new Set((d.blockedUsers||[]).map(String));return(d.users||[]).filter(u=>u.id!==d.user.id&&!blocked.has(String(u.id))&&(!query||u.handle.toLowerCase().includes(query)||u.name.toLowerCase().includes(query))).map(u=>({...u,isFollowing:(d.following||[]).includes(u.id)}))},
  search:async(query,type)=>{
    const d=db(),q=String(query||'').replace(/^#/,'').trim().toLocaleLowerCase(),blocked=new Set((d.blockedUsers||[]).map(String));
    const includes=value=>String(value||'').toLocaleLowerCase().includes(q);
    if(type==='users')return(d.users||[]).filter(user=>String(user.id)!==String(d.user.id)&&!blocked.has(String(user.id))&&(includes(user.name)||includes(user.handle))).slice(0,40);
    if(type==='communities')return(d.comms||[]).filter(community=>(community.members||[]).some(member=>String(member.id)===String(d.user.id))&&(includes(community.name)||includes(community.desc))).map(community=>({id:community.id,name:community.name,desc:community.desc||'',members:(community.members||[]).length}));
    if(type==='messages')return Object.entries(d.msgs||{}).flatMap(([conversationId,messages])=>(Array.isArray(messages)?messages:[]).filter(message=>includes(message.text)).map(message=>({...message,kind:'direct',conversationId,conversationName:(d.convs||[]).find(conversation=>String(conversation.id)===String(conversationId))?.name||'トーク'}))).slice(-40).reverse();
    const rows=(d.posts||[]).filter(post=>!post.parent&&!blocked.has(String(post.uid)));
    return rows.filter(post=>{const text=String(post.text||'');if(type==='hashtags')return extractSearchHashtags(text).includes(q);if(type==='images')return !!(post.img||(Array.isArray(post.media)&&post.media.some(media=>String(media&&media.type||'image')==='image')))&&(!q||includes(text));return includes(text)}).slice(0,40).map(post=>({...post,kind:type}));
  },
  followedUsers:async()=>{const d=db(),blocked=new Set((d.blockedUsers||[]).map(String)),following=new Set((d.following||[]).map(String));return(d.users||[]).filter(u=>String(u.id)!==String(d.user.id)&&!blocked.has(String(u.id))&&following.has(String(u.id))).map(u=>({...u,isFollowing:true}))},
  reportContent:async(type,targetId,reason,details='')=>mut(d=>{d.reports=d.reports||[];if(d.reports.some(item=>String(item.type||'post')===String(type)&&String(item.targetId||item.postId)===String(targetId)))throw friendly('この内容は既に報告されています');d.reports.push({id:uid(),type:String(type),targetId:String(targetId),reporterId:d.user.id,reason:String(reason||'その他'),details:String(details||'').slice(0,1000),ts:Date.now(),status:'received'});d.notifs.push({id:uid(),text:'通報を受け付けました。ご協力ありがとうございます。',ts:Date.now(),read:false});return true}),
   reportPost:async(id,reason)=>LocalAPI.reportContent('post',id,reason),
  blockUser:async userId=>mut(d=>{if(String(userId)===String(d.user.id))throw friendly('自分自身はブロックできません');d.blockedUsers=d.blockedUsers||[];if(!d.blockedUsers.map(String).includes(String(userId)))d.blockedUsers.push(String(userId));d.following=(d.following||[]).filter(id=>String(id)!==String(userId));d.followingByUser[d.user.id]=d.following.slice();d.followedByUser[d.user.id]=(d.followedByUser[d.user.id]||[]).filter(id=>String(id)!==String(userId));d.followingByUser[userId]=(d.followingByUser[userId]||[]).filter(id=>String(id)!==String(d.user.id))}),
  blockedUsers:async()=>{const d=db(),lookup=localCommunityUsers(d);return(d.blockedUsers||[]).map(id=>lookup.get(String(id))).filter(Boolean)},
  unblockUser:async userId=>mut(d=>{d.blockedUsers=(d.blockedUsers||[]).filter(id=>String(id)!==String(userId))}),
  reports:async()=>db().reports.slice().reverse(),
  relationships:async hd=>{const d=db(),u=hd===d.user.handle?d.user:(d.users||[]).find(x=>x.handle===hd);if(!u)throw new Error('ユーザーが見つかりません');const lookup=new Map([[d.user.id,d.user],...(d.users||[]).map(x=>[x.id,x])]);const toUsers=(ids,ownerId)=>ids.map(id=>lookup.get(id)).filter(Boolean).map(x=>{const ownerFollows=(d.followingByUser[ownerId]||[]).includes(x.id),personFollows=(d.followingByUser[x.id]||[]).includes(ownerId);return{id:x.id,name:x.name,handle:x.handle,avatar:x.avatar||'',isFollowing:ownerFollows,isMutual:ownerFollows&&personFollows,viewerFollows:(d.following||[]).some(id=>String(id)===String(x.id))}});return{followers:toUsers(d.followedByUser[u.id]||[],u.id),following:toUsers(u.id===d.user.id?d.following:(d.followingByUser[u.id]||[]),u.id)}},
  interests:async()=>db().interests.slice(),
  setInterests:async tags=>mut(d=>{d.interests=[...new Set((Array.isArray(tags)?tags:[]).map(x=>String(x).replace(/^#/,'').trim().toLowerCase()).filter(x=>/^[\p{L}\p{N}_-]{1,24}$/u.test(x)))].slice(0,8)}),
  discoverUsers:async()=>{
    const d=db();
    if(!d||!d.user)return{users:[],interestOptions:[],selectedInterests:[]};
    if(discoverCache&&discoverCache.version===dbVersion&&Date.now()-discoverCache.createdAt<15000)return discoverCache.value;
    const now=Date.now(),currentFollowing=d.following||[],currentFollowers=d.followedByUser[d.user.id]||[];
    const currentFollowingSet=new Set(currentFollowing),currentFollowersSet=new Set(currentFollowers);
    const extractTags=value=>new Set(extractSearchHashtags(value));
    const extractTerms=value=>new Set((String(value||'').toLowerCase().match(/[a-z0-9]{2,}|[\u3040-\u30ff\u4e00-\u9fff]{2,}/g)||[])
      .filter(term=>!['です','ます','する','いる','ある','こと','もの','今日','これ','それ','ため','から','まで','よう','新しい'].includes(term)));
    const ownTags=new Set(d.interests||[]),ownTerms=new Set(),optionsCount=Object.create(null);
    const indexed=new Map();
    for(const post of d.posts||[]){
      if(post.parent)continue;
      const userId=String(post.uid),tags=extractTags(post.text),terms=extractTerms(post.text);
      let entry=indexed.get(userId);
      if(!entry){entry={count:0,tags:new Set(),terms:new Set(),latestPost:null,latestStoryAt:0};indexed.set(userId,entry);}
      entry.count++;
      tags.forEach(tag=>{entry.tags.add(tag);optionsCount[tag]=(optionsCount[tag]||0)+1;});
      terms.forEach(term=>entry.terms.add(term));
      if(!entry.latestPost||(post.ts||0)>(entry.latestPost.ts||0))entry.latestPost=post;
      if(userId===String(d.user.id)){tags.forEach(tag=>ownTags.add(tag));terms.forEach(term=>ownTerms.add(term));}
    }
    for(const story of d.stories||[]){
      const userId=String(story.uid);
      let entry=indexed.get(userId);
      if(!entry){entry={count:0,tags:new Set(),terms:new Set(),latestPost:null,latestStoryAt:0};indexed.set(userId,entry);}
      entry.latestStoryAt=Math.max(entry.latestStoryAt,story.ts||0);
    }
    const interestOptions=Object.entries(optionsCount)
      .sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
      .map(([tag,count])=>({tag,count}));
    const lookup=new Map([[String(d.user.id),d.user],...(d.users||[]).map(user=>[String(user.id),user])]);
    const blockedUsers=new Set((d.blockedUsers||[]).map(String));
     const candidates=(d.users||[]).filter(user=>String(user.id)!==String(d.user.id)&&!blockedUsers.has(String(user.id))).map(user=>{
      const entry=indexed.get(String(user.id))||{count:0,tags:new Set(),terms:new Set(),latestPost:null,latestStoryAt:0};
      const interestMatches=[...entry.tags].filter(tag=>ownTags.has(tag));
      const contentMatches=[...entry.terms].filter(term=>ownTerms.has(term));
      const theirFollowing=d.followingByUser[user.id]||[],theirFollowers=d.followedByUser[user.id]||[];
      const theirFollowingSet=new Set(theirFollowing),theirFollowersSet=new Set(theirFollowers);
      const commonFollowing=currentFollowing.filter(id=>theirFollowingSet.has(id)).map(id=>lookup.get(String(id))).filter(Boolean).map(person=>({id:person.id,name:person.name,handle:person.handle}));
      const commonFollowers=currentFollowers.filter(id=>theirFollowersSet.has(id)).map(id=>lookup.get(String(id))).filter(Boolean).map(person=>({id:person.id,name:person.name,handle:person.handle}));
      const latestPostAt=entry.latestPost?.ts||0;
      const lastActiveAt=Math.max(latestPostAt,entry.latestStoryAt,Number(user.lastActiveAt)||0);
      const hoursAgo=lastActiveAt?Math.max(0,(now-lastActiveAt)/36e5):Infinity;
      const activityScore=hoursAgo<24?5:hoursAgo<168?3:hoursAgo<720?1:0;
      const isFollowing=currentFollowingSet.has(user.id);
      const isMutual=isFollowing&&theirFollowingSet.has(d.user.id);
      const score=interestMatches.length*6+contentMatches.length*1.5+commonFollowing.length*4+commonFollowers.length*2+activityScore+(isMutual?5:0);
      const reasons=[];
      if(interestMatches.length)reasons.push('興味タグ一致: '+interestMatches.map(tag=>'#'+tag).join('・'));
      if(contentMatches.length)reasons.push('投稿内容が近い');
      if(commonFollowing.length)reasons.push('共通フォロー '+commonFollowing.length+'人');
      if(commonFollowers.length)reasons.push('共通のフォロワー '+commonFollowers.length+'人');
      if(hoursAgo<24)reasons.push('24時間以内に活動');else if(hoursAgo<168)reasons.push('最近活動');
      return{...user,posts:entry.count,isFollowing,isMutual,commonFollowing,commonFollowers,interestMatches,contentMatches,lastActiveAt,activityScore,score,reasons,latestPost:entry.latestPost};
    });
    const value={users:candidates,interestOptions,selectedInterests:d.interests||[]};
    discoverCache={version:dbVersion,createdAt:now,value};
    return value;
  },
  simulateIncomingFollow:async()=>mut(d=>{const actor=(d.users||[]).find(u=>u.id!==d.user.id&&!(d.followedByUser[d.user.id]||[]).includes(u.id));if(!actor)return null;d.followedByUser[d.user.id]=d.followedByUser[d.user.id]||[];d.followedByUser[d.user.id].push(actor.id);d.followingByUser[actor.id]=d.followingByUser[actor.id]||[];if(!d.followingByUser[actor.id].includes(d.user.id))d.followingByUser[actor.id].push(d.user.id);const notification={id:uid(),kind:'follow',text:actor.name+'さんがあなたをフォローしました',ts:Date.now(),read:false,handle:actor.handle,actorId:actor.id};d.notifs.push(notification);return notification}),
  trends:async()=>{
    const d=db(),now=Date.now();
    if(trendsCache&&trendsCache.version===dbVersion&&now-trendsCache.createdAt<30000)return trendsCache.value;
    const counts=Object.create(null),since=now-6048e5;
    for(const post of d.posts||[]){
      if(post.parent||(post.ts||0)<=since)continue;
      const tags=new Set(extractSearchHashtags(post.text));
      tags.forEach(tag=>counts[tag]=(counts[tag]||0)+1);
    }
    const value=Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([tag,count])=>({tag:'#'+tag,count}));
    trendsCache={version:dbVersion,createdAt:now,value};
    return value;
  },
  notifs:async()=>db().notifs.slice().reverse(),
  readNotif:async id=>mut(d=>{const n=d.notifs.find(item=>String(item.id)===String(id));if(n)n.read=true}),
  readNotifs:async ids=>mut(d=>{const selected=Array.isArray(ids)?new Set(ids.map(String)):null;d.notifs.forEach(n=>{if(!selected||selected.has(String(n.id)))n.read=true})}),
  prototypeData:async()=>{const d=db();return JSON.parse(JSON.stringify(d.prototypes||{drafts:[],scheduled:[],polls:[],lists:[],events:[],mutedWords:[],notificationPrefs:{},savedCollections:[],postCollectionMap:{}}))},
  savePrototypeData:async patch=>mut(d=>{d.prototypes=d.prototypes||{};Object.entries(patch||{}).forEach(([key,value])=>{d.prototypes[key]=Array.isArray(value)?value.slice():value&&typeof value==='object'?{...value}:value});return d.prototypes}),
  notificationSettings:async()=>{
    const data=db(),stored=data&&data.prototypes||{},defaults={follow:true,mention:true,reply:true,like:true,quote:true,dm:true,community:true};
    return{notificationPrefs:{...defaults,...(stored.notificationPrefs||{})},mutedWords:Array.isArray(stored.mutedWords)?stored.mutedWords.slice():[]};
  },
  saveNotificationSettings:async value=>mut(d=>{
    d.prototypes=d.prototypes||{};
    d.prototypes.notificationPrefs={...(value&&value.notificationPrefs||{})};
    d.prototypes.mutedWords=Array.isArray(value&&value.mutedWords)?value.mutedWords.slice(0,50):[];
    return{notificationPrefs:d.prototypes.notificationPrefs,mutedWords:d.prototypes.mutedWords};
  }),
  communityNotificationSettings:async communityId=>{
    const data=db(),stored=data&&data.communityNotificationPrefs&&data.communityNotificationPrefs[String(communityId)]||{};
    return{notificationMode:stored.notificationMode==="none"?"none":"mentions",channelNotifications:stored.channelNotifications&&typeof stored.channelNotifications==="object"?{...stored.channelNotifications}:{},desktopNotifications:stored.desktopNotifications===true};
  },
  saveCommunityNotificationSettings:async(communityId,value)=>mut(d=>{
    d.communityNotificationPrefs=d.communityNotificationPrefs||{};
    const source=value&&typeof value==="object"?value:{},channels=source.channelNotifications&&typeof source.channelNotifications==="object"?source.channelNotifications:{};
    const channelNotifications=Object.fromEntries(Object.entries(channels).filter(([,mode])=>mode==="none"||mode==="mentions").slice(0,200));
    const saved={notificationMode:source.notificationMode==="none"?"none":"mentions",channelNotifications,desktopNotifications:source.desktopNotifications===true};
    d.communityNotificationPrefs[String(communityId)]=saved;
    return saved;
  }),
  upload:f=>new Promise((res,rej)=>{const i=new Image(),u=URL.createObjectURL(f);i.onload=()=>{const k=Math.min(1,900/Math.max(i.width,i.height)),c=document.createElement('canvas');c.width=i.width*k;c.height=i.height*k;c.getContext('2d').drawImage(i,0,0,c.width,c.height);URL.revokeObjectURL(u);res(c.toDataURL('image/jpeg',.8))};i.onerror=()=>rej(new Error('image'));i.src=u})
};

/* ---------- RemoteAPI (REST) ---------- */
let token=''; try{
  token=localStorage.getItem('kuro-sns-token')||'';
  if(!token)for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);
    if(!key||!/^sb-.+-auth-token$/.test(key))continue;
    try{const session=JSON.parse(localStorage.getItem(key)||'{}');if(session.access_token){token=session.access_token;break}}catch(_){}
  }
}catch(e){}
// Supabase SDKの通信先もCloudflare Workersに固定する。ブラウザからSupabaseへ直接接続しない。
const supabaseProxyFetch=async(input,init)=>{
  const source=new Request(input,init),sourceUrl=new URL(source.url);
  const proxyBase=new URL(KURO_SUPABASE_URL).pathname.replace(/\/$/,'');
  const relativePath=sourceUrl.pathname.startsWith(proxyBase)?sourceUrl.pathname.slice(proxyBase.length):sourceUrl.pathname;
  const target=SUPABASE_PROXY_BASE+relativePath+sourceUrl.search;
  const headers=new Headers(source.headers);
  const requestBody=['GET','HEAD'].includes(source.method)?undefined:await source.arrayBuffer();
  return fetch(target,{method:source.method,headers,body:requestBody,...(source.method==='GET'&&relativePath==='/rest/v1/profiles'?{cache:'no-store'}:{}),redirect:'manual'});
};
const supabaseAuth = REMOTE_API_ENABLED && window.supabase && typeof window.supabase.createClient==='function'
  ? window.supabase.createClient(KURO_SUPABASE_URL,KURO_CONFIG.supabaseAnonKey,{global:{fetch:supabaseProxyFetch},auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}})
  : null;

/* Supabase profiles をアカウント情報の正本として使用する */
const SUPABASE_PROFILE_FIELDS='id,username,display_name,bio,avatar_url,website,social_links';
function mapSupabaseProfile(profile,base={}){
  if(!profile)return base;
  return {...base,id:profile.id||base.id,handle:profile.username||base.handle||'',name:profile.display_name||base.name||profile.username||'ユーザー',bio:profile.bio??base.bio??'',avatar:String(profile.avatar_url||''),link:profile.website||base.link||'',socials:profile.social_links&&typeof profile.social_links==='object'?profile.social_links:(base.socials||{})};
}
const SUPABASE_PROFILE_CACHE_TTL=30000;
const supabaseProfileCache=new Map(),supabaseProfileRequests=new Map();
async function fetchSupabaseProfile({id,username,forceRefresh=false}={}){
  if(!supabaseAuth)return null;
  const normalizedUsername=String(username||'').replace(/^@/,'').trim().toLowerCase();
  const key=id?'id:'+String(id):normalizedUsername?'username:'+normalizedUsername:'';
  if(!key)return null;
  // Public profile screens must be able to bypass both the in-memory cache and an older in-flight request.
  const cached=forceRefresh?null:supabaseProfileCache.get(key);
  if(cached&&cached.expiresAt>Date.now())return cached.value;
  const pending=forceRefresh?null:supabaseProfileRequests.get(key);
  if(pending)return pending;
  const request=(async()=>{
    let query=supabaseAuth.from('profiles').select(SUPABASE_PROFILE_FIELDS).limit(1);
    if(id)query=query.eq('id',id);
    else query=query.eq('username',String(username).replace(/^@/,''));
    const {data,error}=await query.maybeSingle();
    if(error)throw error;
    const value=data||null,expiresAt=Date.now()+(value?SUPABASE_PROFILE_CACHE_TTL:5000);
    // A superseded request must never overwrite the newer profile value in the cache.
    if(supabaseProfileRequests.get(key)===request){
      supabaseProfileCache.set(key,{value,expiresAt});
      if(value&&value.id)supabaseProfileCache.set('id:'+String(value.id),{value,expiresAt});
      if(value&&value.username)supabaseProfileCache.set('username:'+String(value.username).toLowerCase(),{value,expiresAt});
    }
    return value;
  })();
  supabaseProfileRequests.set(key,request);
  try{return await request}
  finally{if(supabaseProfileRequests.get(key)===request)supabaseProfileRequests.delete(key)}
}
async function hydrateSupabaseProfile(base,knownAuthUser){
  if(!supabaseAuth)return base;
  /* [2026-12-15] 高速化: 取得済みの認証ユーザーを渡せるようにして二重取得を避ける */
  const authUser=knownAuthUser||(await supabaseAuth.auth.getUser()).data?.user;
  if(!authUser)return base;
  const profile=await fetchSupabaseProfile({id:authUser.id});
  if(profile)return mapSupabaseProfile(profile,base||{});
  if(!base||!base.handle)return base;
  const fallback={id:authUser.id,username:String(base.handle).replace(/^@/,''),display_name:base.name||authUser.user_metadata&&authUser.user_metadata.name||base.handle,bio:base.bio||'',avatar_url:'',website:base.link||'',social_links:base.socials||{}};
  const {data,error}=await supabaseAuth.from('profiles').upsert(fallback,{onConflict:'id'}).select(SUPABASE_PROFILE_FIELDS).single();
  if(error)throw error;
  return mapSupabaseProfile(data,base);
}
async function saveSupabaseProfile(values){
  if(!supabaseAuth)throw new Error('Supabaseに接続できません');
  const {data,error:authError}=await supabaseAuth.auth.getUser();
  if(authError)throw authError;
  const authUser=data&&data.user;
  if(!authUser)throw new Error('ログインセッションがありません');
  const profile={id:authUser.id,username:String(ME&&ME.handle||authUser.user_metadata&&authUser.user_metadata.handle||'').replace(/^@/,''),display_name:values.name,bio:values.bio||'',avatar_url:values.avatar||'',website:values.link||''};
  if(!profile.username)throw new Error('ユーザーIDを確認できません。再ログインしてください');
  const {data:updated,error}=await supabaseAuth.from('profiles').upsert(profile,{onConflict:'id'}).select(SUPABASE_PROFILE_FIELDS).single();
  if(error)throw error;
  supabaseProfileCache.clear();
  if(updated){
    const entry={value:updated,expiresAt:Date.now()+SUPABASE_PROFILE_CACHE_TTL};
    if(updated.id)supabaseProfileCache.set('id:'+String(updated.id),entry);
    if(updated.username)supabaseProfileCache.set('username:'+String(updated.username).toLowerCase(),entry);
  }
  return mapSupabaseProfile(updated,ME||{});
}
let stickerPacksCache=null,stickerPacksCacheAt=0,stickerPacksPromise=null;
function getCachedStickerPacks(){
  if(stickerPacksCache&&Date.now()-stickerPacksCacheAt<300000)return Promise.resolve(stickerPacksCache);
  if(stickerPacksPromise)return stickerPacksPromise;
  const request=R('GET','/stickers').then(value=>{
    stickerPacksCache=value;stickerPacksCacheAt=Date.now();return value;
  }).finally(()=>{if(stickerPacksPromise===request)stickerPacksPromise=null});
  stickerPacksPromise=request;return request;
}
function storeAuthSession(session){
  if(!session||!session.access_token)return;
  token=session.access_token;
  try{localStorage.setItem('kuro-sns-token',token)}catch(e){}
}
if(supabaseAuth){
  supabaseAuth.auth.onAuthStateChange((event,session)=>{
    if(session){
      storeAuthSession(session);
      if(ME&&es){const previous=es;es=null;previous.onclose=null;try{previous.close()}catch(e){}startEvents()}
    }else if(event==='SIGNED_OUT'){token='';try{localStorage.removeItem('kuro-sns-token')}catch(e){}}
  });
}
let authRefreshPromise=null;
async function refreshAuthToken(){
  if(!supabaseAuth)return false;
  if(!authRefreshPromise){
    authRefreshPromise=(async()=>{
      try{
        const {data,error}=await supabaseAuth.auth.refreshSession();
        if(!error&&data&&data.session&&data.session.access_token){storeAuthSession(data.session);return true}
      }catch(error){console.warn('Supabase API token refresh failed:',error)}
      // 自動リフレッシュと競合して失敗した場合は、更新済みのセッションを取り直す
      try{
        const {data}=await supabaseAuth.auth.getSession();
        if(data&&data.session&&data.session.access_token){storeAuthSession(data.session);return true}
      }catch(_){}
      return false;
    })().finally(()=>{authRefreshPromise=null});
  }
  return authRefreshPromise;
}
/* [2026-12-15] 高速化: APIのたびにセッション確認をしない。トークンは認証状態変化で更新されるため、
   同期は30秒に1回まで・同時実行は1本にまとめる（期限切れは401時の更新で吸収） */
let kuroTokenSyncAt=0,kuroTokenSyncPromise=null;
function syncAuthTokenThrottled(){
  if(!supabaseAuth)return Promise.resolve();
  if(token&&Date.now()-kuroTokenSyncAt<30000)return Promise.resolve();
  if(!kuroTokenSyncPromise){
    kuroTokenSyncPromise=(async()=>{
      try{const {data}=await supabaseAuth.auth.getSession();if(data&&data.session&&data.session.access_token)storeAuthSession(data.session)}catch(error){console.warn('Supabase API token sync failed:',error)}
      kuroTokenSyncAt=Date.now();
    })().finally(()=>{kuroTokenSyncPromise=null});
  }
  return kuroTokenSyncPromise;
}
let IS_GUEST=false;
let guestReturnRoute=null;
const GUEST_PROFILE=Object.freeze({id:"",name:"ゲスト",handle:"",avatar:"",bio:"",link:"",socials:{},superAdmin:false});
function guestPublicReadAllowed(method,path){
 if(String(method||"").toUpperCase()!=="GET")return false;
 const raw=String(path||""),pathname=raw.split("?")[0].replace(/\/$/,"")||"/";
 const params=new URLSearchParams(raw.includes("?")?raw.slice(raw.indexOf("?")+1):"");
 if(pathname==="/posts")return !["following","saved"].includes(String(params.get("tab")||""));
 if(/^\/posts\/[^/]+$/.test(pathname))return true;
 if(pathname==="/users"||/^\/users\/[^/]+$/.test(pathname))return true;
 if(pathname==="/trends"||pathname==="/stickers")return true;
 if(pathname==="/search")return ["posts","users","communities","hashtags","images"].includes(String(params.get("type")||"posts").toLowerCase());
 return false;
}
const R=async(m,p,b)=>{
  if(IS_GUEST&&!guestPublicReadAllowed(m,p)){
    showLoginPrompt();
    throw Object.assign(new Error("この操作にはログインが必要です。ログインまたは新規登録してください。"),{friendly:true,status:401});
  }
  const request=()=>fetch(API_BASE+p,{method:m,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:b?JSON.stringify(b):undefined});
  await syncAuthTokenThrottled();
  // 送信(clientId付きで冪等)・削除・取得など、再試行しても安全なものは
  // 通信エラー/429/5xxで自動再試行する。401はトークンを更新して再試行する。
  const retryable=['GET','DELETE','PATCH','PUT'].includes(m)||!!(b&&b.clientId);
  let response=null,lastError=null,refreshed=false;
  for(let attempt=0;attempt<4;attempt++){
    try{response=await request();lastError=null}catch(error){response=null;lastError=error}
    if(response&&response.status===401&&supabaseAuth&&p!=='/login'&&!refreshed){
      refreshed=true;
      if(await refreshAuthToken())continue;
    }
    const retryableStatus=!!response&&(response.status===429||response.status>=500);
    if((lastError||retryableStatus)&&retryable&&attempt<3){
      await new Promise(resolve=>setTimeout(resolve,attempt===0?600:1500));
      continue;
    }
    break;
  }
  if(!response)throw lastError||new Error('通信に失敗しました');
  if(!response.ok){
    if(response.status===401&&token&&p!=='/login'){token='';try{localStorage.removeItem('kuro-sns-token')}catch(e){}ME=null;if(!IS_GUEST){$('#login').hidden=false;showAuthMode('login')}}
    let message='';try{message=(await response.json()).error}catch(e){}
    throw Object.assign(new Error(message||response.status),{friendly:!!message,status:response.status});
  }
  return response.status===204?null:response.json();
};
async function readSupabaseFollowStats(targetId,viewerId){
  if(!supabaseAuth)throw new Error('Supabaseに接続できません');
  const [followersResult,followingResult,viewerResult,reverseResult]=await Promise.all([
    supabaseAuth.from('follows').select('follower_id',{count:'exact',head:true}).eq('following_id',targetId),
    supabaseAuth.from('follows').select('following_id',{count:'exact',head:true}).eq('follower_id',targetId),
    viewerId&&String(viewerId)!==String(targetId)
      ?supabaseAuth.from('follows').select('follower_id').eq('follower_id',viewerId).eq('following_id',targetId).maybeSingle()
      :Promise.resolve({data:null,error:null}),
    viewerId&&String(viewerId)!==String(targetId)
      ?supabaseAuth.from('follows').select('follower_id').eq('follower_id',targetId).eq('following_id',viewerId).maybeSingle()
      :Promise.resolve({data:null,error:null})
  ]);
  if(followersResult.error)throw followersResult.error;
  if(followingResult.error)throw followingResult.error;
  if(viewerResult.error)throw viewerResult.error;
  if(reverseResult.error)throw reverseResult.error;
  return {followers:Number(followersResult.count)||0,following:Number(followingResult.count)||0,isFollowing:!!viewerResult.data,isMutual:!!reverseResult.data};
}
async function readSupabaseRelationshipUsers(ownerId,kind){
  const followers=kind==='followers';
  const relation=followers
    ?await supabaseAuth.from('follows').select('follower_id,created_at').eq('following_id',ownerId).order('created_at',{ascending:false}).limit(500)
    :await supabaseAuth.from('follows').select('following_id,created_at').eq('follower_id',ownerId).order('created_at',{ascending:false}).limit(500);
  if(relation.error)throw relation.error;
  const ids=(relation.data||[]).map(row=>String(followers?row.follower_id:row.following_id)).filter(Boolean);
  if(!ids.length)return [];
  const profiles=await supabaseAuth.from('profiles').select(SUPABASE_PROFILE_FIELDS).in('id',ids);
  if(profiles.error)throw profiles.error;
  const byId=new Map((profiles.data||[]).map(profile=>[String(profile.id),profile]));
  return ids.map(id=>byId.get(id)).filter(Boolean).map(profile=>mapSupabaseProfile(profile,{id:profile.id,handle:profile.username}));
}
function KuroUploadMime(file){
  const supplied=String(file&&file.type||'').split(';')[0].trim().toLowerCase();
  const aliases={'image/jpg':'image/jpeg','image/pjpeg':'image/jpeg','image/x-png':'image/png'};
  if(supplied&&supplied!=='application/octet-stream')return aliases[supplied]||supplied;
  const extension=String(file&&file.name||'').split('.').pop().toLowerCase();
  const byExtension={
    jpg:'image/jpeg',jpeg:'image/jpeg',jpe:'image/jpeg',jfif:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',
    bmp:'image/bmp',avif:'image/avif',heic:'image/heic',heif:'image/heif',tif:'image/tiff',tiff:'image/tiff',
    mp3:'audio/mpeg',m4a:'audio/mp4',aac:'audio/aac',wav:'audio/wav',ogg:'audio/ogg',opus:'audio/opus',
    pdf:'application/pdf',txt:'text/plain',zip:'application/zip'
  };
  return byExtension[extension]||supplied||'application/octet-stream';
}
async function prepareKuroUploadFile(file){
  const mime=KuroUploadMime(file),limit=10*1024*1024;
  if(!mime.startsWith('image/')||file.size<=limit)return file;
  if(mime==='image/gif')throw new Error('GIF画像は10MB以下にしてください（アニメーションを維持するため自動圧縮しません）');
  if(typeof createImageBitmap!=='function')throw new Error('写真が10MBを超えています。10MB以下の画像を選択してください');
  let bitmap;
  try{bitmap=await createImageBitmap(file)}catch(_){throw new Error('この写真を自動圧縮できませんでした。JPEG・PNG・WebP形式で選び直してください')}
  try{
    const initialScale=Math.min(1,2560/Math.max(bitmap.width,bitmap.height));
    const baseName=String(file.name||'photo').replace(/\.[^.]*$/,'').slice(0,100)||'photo';
    for(const dimensionScale of [1,.82,.66]){
      const width=Math.max(1,Math.round(bitmap.width*initialScale*dimensionScale));
      const height=Math.max(1,Math.round(bitmap.height*initialScale*dimensionScale));
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
      const context=canvas.getContext('2d');
      if(!context)throw new Error('写真を圧縮できませんでした');
      context.drawImage(bitmap,0,0,width,height);
      const outputType=mime==='image/png'?'image/webp':'image/jpeg';
      for(const quality of [.86,.78,.70]){
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,outputType,quality));
        if(blob&&blob.size>0&&blob.size<=limit){
          const extension=blob.type==='image/webp'?'webp':'jpg';
          return new File([blob],baseName+'.'+extension,{type:blob.type,lastModified:Date.now()});
        }
      }
    }
    throw new Error('写真を10MB以下に圧縮できませんでした。小さい画像を選択してください');
  }finally{if(typeof bitmap.close==='function')bitmap.close()}
}
const PROTOTYPE_DATA_DEFAULTS=Object.freeze({drafts:[],scheduled:[],polls:[],lists:[],events:[],mutedWords:[],notificationPrefs:{},savedCollections:[],postCollectionMap:{}});
function prototypeDataStorageKey(){
  const account=String(ME&& (ME.id||ME.userId||ME.user_id||ME.handle)||'guest').trim()||'guest';
  return 'kuro-sns-prototype-data-v1:'+encodeURIComponent(account);
}
function readBrowserPrototypeData(){
  let stored={};
  try{stored=JSON.parse(localStorage.getItem(prototypeDataStorageKey())||'{}')}catch(_){}
  if(!stored||typeof stored!=='object'||Array.isArray(stored))stored={};
  return {...JSON.parse(JSON.stringify(PROTOTYPE_DATA_DEFAULTS)),...stored};
}
function saveBrowserPrototypeData(patch){
  const data=readBrowserPrototypeData();
  Object.entries(patch&&typeof patch==='object'&&!Array.isArray(patch)?patch:{}).forEach(([key,value])=>{
    data[key]=Array.isArray(value)?value.slice():value&&typeof value==='object'?{...value}:value;
  });
  try{localStorage.setItem(prototypeDataStorageKey(),JSON.stringify(data))}
  catch(_){throw new Error('この端末の保存容量が不足しているため保存できませんでした')}
  return readBrowserPrototypeData();
}

const RemoteAPI={
  prototypeData:async()=>readBrowserPrototypeData(),
  savePrototypeData:async patch=>saveBrowserPrototypeData(patch),
  me:async()=>R('GET','/me'),login:async b=>{
    if(!REMOTE_API_ENABLED)throw new Error('Supabase接続設定がありません');
    const identifier=String(b.identifier||b.email||b.handle||'').trim();
    const password=String(b.password||'');
    if(!identifier)throw new Error('ID・メールアドレス・ユーザーネームを入力してください');
    if(!password)throw new Error('パスワードを入力してください');
    const gateResponse=await fetch(API_BASE+'/auth-gate',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({operation:'issue',authAction:'login',identity:identifier})
    });
    const gatePayload=await gateResponse.json().catch(()=>({}));
    if(!gateResponse.ok||!gatePayload.success||!gatePayload.token){
      throw new Error(gatePayload.message||gatePayload.error||'認証保護サービスで確認できませんでした。再度お試しください。');
    }
    const response=await fetch(SUPABASE_PROXY_BASE+'/functions/v1/username-auth',{
      method:'POST',
      headers:{'Content-Type':'application/json',apikey:KURO_CONFIG.supabaseAnonKey},
      body:JSON.stringify({action:'login',clientApp:'kuro-sns',identity:identifier,username:identifier,password,gateToken:gatePayload.token})
    });
    const result=await response.json().catch(()=>({}));
    if(!response.ok||!result.session||!result.session.access_token||!result.session.refresh_token){
      throw new Error(result.error||result.message||'ID・メールアドレス・ユーザーネームまたはパスワードが正しくありません');
    }
    if(supabaseAuth){
      const {data,error}=await supabaseAuth.auth.setSession({
        access_token:result.session.access_token,
        refresh_token:result.session.refresh_token
      });
      if(error)throw error;
      storeAuthSession(data&&data.session||result.session);
    }else{
      storeAuthSession(result.session);
    }
    return R('GET','/me');
  },
  signup:async b=>{
    const username=String(b.username||'').trim();
    const email=String(b.email||'').trim().toLowerCase();
    const password=String(b.password||'');
    if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email))throw new Error('有効なメールアドレスを入力してください。');
    if(!/^[A-Za-z0-9_]{3,24}$/.test(username))throw new Error('ユーザーネームは半角英数字と_の3〜24文字で入力してください。');
    if(password.length<8||password.length>72)throw new Error('パスワードは8〜72文字で入力してください。');
    const gateResponse=await fetch(API_BASE+'/auth-gate',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({operation:'issue',authAction:'register',identity:username})
    });
    const gatePayload=await gateResponse.json().catch(()=>({}));
    if(!gateResponse.ok||!gatePayload.success||!gatePayload.token)throw new Error(gatePayload.message||gatePayload.error||'認証保護サービスで確認できませんでした。再度お試しください。');
    const response=await fetch(SUPABASE_PROXY_BASE+'/functions/v1/username-auth',{
      method:'POST',headers:{'Content-Type':'application/json',apikey:KURO_CONFIG.supabaseAnonKey},
      body:JSON.stringify({action:'register',clientApp:'kuro-sns',identity:username,username,email,password,gateToken:gatePayload.token})
    });
    const result=await response.json().catch(()=>({}));
    if(!response.ok||!result.session||!result.session.access_token||!result.session.refresh_token)throw new Error(result.error||result.message||'アカウントを作成できませんでした。');
    if(!supabaseAuth)throw new Error('Supabase Auth SDKを読み込めませんでした。ページを再読み込みしてください。');
    const {data,error}=await supabaseAuth.auth.setSession({access_token:result.session.access_token,refresh_token:result.session.refresh_token});
    if(error)throw error;
    storeAuthSession(data&&data.session||result.session);
    return R('GET','/me');
  },
  logout:async()=>{
    if(supabaseAuth){const {error}=await supabaseAuth.auth.signOut();if(error)throw error}
    else if(token&&REMOTE_API_ENABLED)try{await fetch(SUPABASE_PROXY_BASE+'/auth/v1/logout',{method:'POST',headers:{authorization:'Bearer '+token}})}catch(_){}
    token='';try{localStorage.removeItem('kuro-sns-token')}catch(e){}
  },
  updateMe:async b=>{
     const updated=await R('PATCH','/me',b);
     // Worker /me is the only profile writer and source of truth for every client.
     supabaseProfileCache.clear();
     supabaseProfileRequests.clear();
     return updated;
   },
  feed:o=>R('GET','/posts?'+new URLSearchParams({limit:20,...Object.fromEntries(Object.entries(o||{}).filter(([,v])=>v))})),
  createPost:b=>R('POST','/posts',b),deletePost:id=>R('DELETE','/posts/'+id),
  react:(id,k,on)=>R(on?'PUT':'DELETE','/posts/'+id+'/'+k),
  stories:()=>R('GET','/stories'),createStory:b=>R('POST','/stories',b),deleteStory:id=>R('DELETE','/stories/'+id),
  stickerPacks:()=>getCachedStickerPacks(),
  communities:()=>R('GET','/communities'),createCommunity:b=>R('POST','/communities',b),
  joinCommunity:code=>R('POST','/communities/join',{code}),joinOfficialCommunity:()=>R('POST','/communities/official/join'),updateCommunity:(id,b)=>R('PATCH','/communities/'+id,b),deleteCommunity:id=>R('DELETE','/communities/'+id),
  leaveCommunity:id=>R('POST','/communities/'+id+'/leave'),resetInvite:id=>R('POST','/communities/'+id+'/invite'),
  members:id=>R('GET','/communities/'+id+'/members'),
  communityRoles:id=>R('GET','/communities/'+id+'/roles').then(roles=>(Array.isArray(roles)?roles:[]).map(role=>({...role,displayName:role.displayName??role.display_name??null}))),
  createCommunityRole:(id,role)=>R('POST','/communities/'+id+'/roles',role),
  updateCommunityRole:(id,roleId,patch)=>R('PATCH','/communities/'+id+'/roles/'+encodeURIComponent(roleId),patch),
  deleteCommunityRole:(id,roleId)=>R('DELETE','/communities/'+id+'/roles/'+encodeURIComponent(roleId)),
  setRole:(c,u,role)=>R('PUT','/communities/'+c+'/members/'+u,{role,roleId:role}),
  transferCommunityOwner:(c,u)=>R('POST','/communities/'+encodeURIComponent(c)+'/transfer-owner',{userId:String(u)}),
  kick:(c,u,ban)=>R('DELETE','/communities/'+c+'/members/'+u+(ban?'?ban=1':'')),
  bans:c=>R('GET','/communities/'+c+'/bans'),unban:(c,u)=>R('DELETE','/communities/'+c+'/bans/'+u),
  searchComm:(c,q)=>R('GET','/communities/'+c+'/search?q='+encodeURIComponent(q)),
  channels:c=>R('GET','/communities/'+c+'/channels'),createChannel:(c,n)=>R('POST','/communities/'+c+'/channels',{name:n}),
  communityJoinRequests:id=>R('GET','/communities/'+id+'/join-requests'),
  reviewCommunityJoinRequest:(communityId,requestId,action)=>R('POST','/communities/'+communityId+'/join-requests/'+requestId,{action}),
  updateChannel:(id,b)=>R('PATCH','/channels/'+id,b),deleteChannel:id=>R('DELETE','/channels/'+id),
  markChannelRead:id=>R('POST','/channels/'+id+'/read'),
  markChannelNotificationsRead:id=>R('POST','/channels/'+encodeURIComponent(id)+'/notifications/read'),
  setChannelMuted:(id,muted)=>R('PATCH','/channels/'+id+'/settings',{muted:!!muted}),
  communityPins:id=>R('GET','/channels/'+id+'/pins'),
  pinCommunityMessage:(channelId,messageId)=>R('POST','/channels/'+channelId+'/pins',{messageId}),
  unpinCommunityMessage:(channelId,messageId)=>R('DELETE','/channels/'+channelId+'/pins/'+encodeURIComponent(messageId)),
  createCommunityPoll:(id,b)=>R('POST','/communities/'+id+'/polls',b),
  voteCommunityPoll:(id,options)=>R('POST','/community-polls/'+id+'/votes',{options}),
  createCommunityEvent:(id,b)=>R('POST','/communities/'+id+'/events',b),
  rsvpCommunityEvent:(id,status)=>R('POST','/community-events/'+id+'/rsvp',{status}),
  editChMessage:(c,m,t)=>R('PATCH','/channels/'+c+'/messages/'+m,{text:t}),deleteChMessage:(c,m)=>R('DELETE','/channels/'+c+'/messages/'+m),
  changePassword:(o,n)=>R('POST','/me/password',{old:o,new:n}),deleteAccount:pw=>R('DELETE','/me',{password:pw}),
  communityReadUsers:(channelId,messageId)=>R('GET','/channels/'+encodeURIComponent(channelId)+'/messages/'+encodeURIComponent(messageId)+'/readers'),
  chMessages:(i,cursor)=>R('GET','/channels/'+i+'/messages?'+new URLSearchParams({limit:50,...(cursor||{})}).toString()),chMessagesAfter:(i,cursor)=>R('GET','/channels/'+i+'/messages?'+new URLSearchParams({limit:60,...(cursor||{})}).toString()),sendChMessage:(i,b)=>R('POST','/channels/'+i+'/messages',b),
  reactChMessage:(ch,id,emoji)=>R('PUT','/channels/'+ch+'/messages/'+id+'/reactions',{emoji}),
  convs:()=>R('GET','/conversations').then(list=>list.map(c=>({...c,muted:c.group?!!c.muted:readChatPrefs()[c.id]?.muted===true}))),createConv:hd=>R('POST','/conversations',{handle:hd.replace(/^@/,'')}),
  createGroupConv:(name,handles,avatarUrl)=>R('POST','/conversations/group',{name,handles,avatarUrl}),
  editMessage:(i,id,text)=>R('PATCH','/conversations/'+i+'/messages/'+id,{text}),
  deleteMessage:(i,id)=>R('DELETE','/conversations/'+i+'/messages/'+id),
  reactMessage:(i,id,emoji,active)=>R('PUT','/conversations/'+i+'/messages/'+id+'/reactions',{emoji,active}),
  reactStory:(id,emoji)=>R('PUT','/stories/'+id+'/react',{emoji}),
  reportContent:(type,id,reason,details='')=>R('POST','/reports',{type,id,reason,details}),
   reportPost:(id,reason)=>R('POST','/reports',{type:'post',id,reason}),
   reports:(status='',limit=50)=>R('GET','/reports?'+new URLSearchParams({...(status?{status}:{}),limit:String(limit)}).toString()),
   reportDetail:id=>R('GET','/reports/'+encodeURIComponent(id)),
   updateReport:(id,status,resolutionNote='')=>R('PATCH','/reports/'+encodeURIComponent(id),{status,resolutionNote}),
   actOnReport:(id,action,resolutionNote='')=>R('POST','/reports/'+encodeURIComponent(id)+'/action',{action,resolutionNote}),
  blockUser:id=>R('PUT','/users/'+id+'/block'),
  unblockUser:id=>R('DELETE','/users/'+id+'/block'),
  blockedUsers:()=>R('GET','/blocked-users'),
  reports:()=>R('GET','/reports'),
  groupInfo:id=>R('GET','/groups/'+id),
  updateGroupConv:(id,patch)=>R('PATCH','/groups/'+id,patch),
  addGroupMembers:(id,userIds)=>R('POST','/groups/'+id+'/members',{userIds}),
  removeGroupMember:(id,userId)=>R('DELETE','/groups/'+id+'/members/'+encodeURIComponent(userId)),
  inviteGroupMembers:(id,handles,message='')=>R('POST','/groups/'+id+'/invites',{handles,message}),
  groupInvites:()=>R('GET','/group-invites'),
  respondGroupInvite:(id,action)=>R('POST','/group-invites/'+id,{action}),
  inviteCommunityMembers:(id,userIds,handles,message='')=>R('POST','/communities/'+id+'/member-invites',{userIds,handles,message}),
  respondCommunityInvite:(id,action)=>R('POST','/community-invites/'+id,{action}),
  groupPins:id=>R('GET','/groups/'+id+'/pins'),
  pinGroupMessage:(id,messageId)=>R('POST','/groups/'+id+'/pins',{messageId}),
  unpinGroupMessage:(id,messageId)=>R('DELETE','/groups/'+id+'/pins/'+encodeURIComponent(messageId)),
  searchGroupMessages:(id,q)=>R('GET','/groups/'+id+'/search?q='+encodeURIComponent(q)),
  search:(query,type)=>R('GET','/search?'+new URLSearchParams({q:String(query||''),type:String(type||'posts')}).toString()),
  searchConversationMessages:(id,q,isGroup=false)=>R('GET',(isGroup?'/groups/':'/conversations/')+encodeURIComponent(id)+'/search?q='+encodeURIComponent(q)),
  leaveGroupConv:id=>R('DELETE','/groups/'+id),
  messages:(i,cursor)=>R('GET','/conversations/'+i+'/messages?'+new URLSearchParams({limit:20,...(cursor||{})}).toString()),messagesAfter:(i,cursor)=>R('GET','/conversations/'+i+'/messages?'+new URLSearchParams({limit:60,...(cursor||{})}).toString()),sendMessage:(i,b)=>R('POST','/conversations/'+i+'/messages',b),markRead:i=>R('POST','/conversations/'+i+'/read'),markConversationNotificationsRead:id=>R('POST','/conversations/'+encodeURIComponent(id)+'/notifications/read'),messageChanges:(i,cursor)=>R('GET','/conversations/'+encodeURIComponent(i)+'/changes?'+new URLSearchParams({limit:100,...(cursor||{})}).toString()),
  groupReadUsers:(conversationId,messageId)=>R('GET','/conversations/'+encodeURIComponent(conversationId)+'/messages/'+encodeURIComponent(messageId)+'/readers'),
  setConvMuted:(id,muted,isGroup=false)=>isGroup?R('PATCH','/groups/'+id+'/settings',{muted:!!muted}):Promise.resolve((()=>{const prefs=readChatPrefs();prefs[id]={...(prefs[id]||{}),muted:!!muted};writeChatPrefs(prefs);return true})()),
  notificationSettings:()=>R('GET','/notification-settings'),
  saveNotificationSettings:value=>R('PUT','/notification-settings',value),
  communityNotificationSettings:id=>R('GET','/communities/'+encodeURIComponent(id)+'/notification-settings'),
  saveCommunityNotificationSettings:(id,value)=>R('PUT','/communities/'+encodeURIComponent(id)+'/notification-settings',value),
  notifsSummary:()=>R('GET','/notifications?limit=20&includeUnreadCount=1'),
  notifs:()=>R('GET','/notifications?limit=20').then(response=>Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[])),notifsPage:cursor=>R('GET','/notifications?'+new URLSearchParams({limit:20,...(cursor||{})}).toString()),notifsAfter:cursor=>R('GET','/notifications?'+new URLSearchParams({limit:60,...(cursor||{})}).toString()),readNotif:async id=>{
    const noticeId=String(id);
    try{return await R('POST','/notifications/'+encodeURIComponent(noticeId)+'/read')}
    catch(primaryError){
      try{return await R('POST','/notifications/read',{ids:[noticeId]})}
      catch(fallbackError){fallbackError.cause=primaryError;throw fallbackError}
    }
  },readNotifs:ids=>R('POST','/notifications/read',Array.isArray(ids)?{ids}:{}),
  trends:()=>R('GET','/trends'),post:(id,cursor)=>R('GET','/posts/'+id+'?'+new URLSearchParams({limit:20,...(cursor||{})}).toString()),user:async h=>{
      const handle=String(h||'').replace(/^@/,'').trim();
      if(!handle)throw new Error('ユーザーIDを確認してください');
      // Public profiles are always read from the same Worker endpoint that writes them.
      return R('GET','/users/'+encodeURIComponent(handle));
    },
  relationships:async h=>{
    if(!supabaseAuth)throw new Error('Supabaseに接続できません');
    const handle=String(h||'').replace(/^@/,'').trim();
    if(!handle)throw new Error('ユーザーIDを確認してください');
    const owner=await fetchSupabaseProfile({username:handle});
    if(!owner)throw new Error('ユーザーが見つかりません');
    const [followers,following,viewerRows]=await Promise.all([
      readSupabaseRelationshipUsers(owner.id,'followers'),
      readSupabaseRelationshipUsers(owner.id,'following'),
      ME&&ME.id
        ?supabaseAuth.from('follows').select('following_id').eq('follower_id',ME.id)
        :Promise.resolve({data:[],error:null})
    ]);
    if(viewerRows.error)throw viewerRows.error;
    const viewerFollowingIds=new Set((viewerRows.data||[]).map(row=>String(row.following_id)));
    const followerIds=new Set(followers.map(person=>String(person.id)));
    const ownerFollowingIds=new Set(following.map(person=>String(person.id)));
    const mutualIds=new Set([...followerIds].filter(id=>ownerFollowingIds.has(id)));
    const decorate=person=>({...person,isMutual:mutualIds.has(String(person.id)),viewerFollows:viewerFollowingIds.has(String(person.id))});
    return {followers:followers.map(decorate),following:following.map(decorate)};
  },
  follow:async(h,on)=>{
    if(IS_GUEST){showLoginPrompt();throw Object.assign(new Error('フォローするにはログインが必要です'),{friendly:true,status:401})}
    if(!supabaseAuth)throw new Error('Supabaseに接続できません');
    const target=await fetchSupabaseProfile({username:String(h||'').replace(/^@/,'').trim()});
    if(!target)throw new Error('フォロー先のユーザーが見つかりません');
    const auth=await supabaseAuth.auth.getUser();
    if(auth.error)throw auth.error;
    const viewer=auth.data&&auth.data.user;
    if(!viewer)throw new Error('フォローするにはログインしてください');
    if(String(viewer.id)===String(target.id))throw new Error('自分自身はフォローできません');
    if(on){
      const result=await supabaseAuth.from('follows').insert({follower_id:viewer.id,following_id:target.id});
      if(result.error&&result.error.code!=='23505')throw result.error;
      if(!result.error){
        try{
          // Follow relationships stay in Supabase; in-app notifications live in SNS D1.
          await R('POST','/notifications/follow',{targetUserId:String(target.id)});
        }catch(error){
          console.warn('KURO SNS follow notification was not created:',error);
        }
      }
    }else{
      const result=await supabaseAuth.from('follows').delete().eq('follower_id',viewer.id).eq('following_id',target.id);
      if(result.error)throw result.error;
    }
    return true;
  },
  users:async q=>{
    const rows=await R('GET','/users?q='+encodeURIComponent(q||''));
    if(!supabaseAuth||!ME)return rows;
    const result=await supabaseAuth.from('follows').select('following_id').eq('follower_id',ME.id);
    if(result.error)throw result.error;
    const following=new Set((result.data||[]).map(row=>String(row.following_id)));
    return (Array.isArray(rows)?rows:[]).map(person=>({...person,isFollowing:following.has(String(person.id))}));
  },
  followedUsers:()=>R('GET','/followed-users'),
  upload:async f=>{
    if(!f||typeof f.size!=='number'||!f.size)throw new Error('アップロードするファイルを確認できません');
    const uploadFile=await prepareKuroUploadFile(f);
    const mime=KuroUploadMime(uploadFile);
    if(uploadFile.size>10*1024*1024)throw new Error(mime.startsWith('image/')?'画像は10MB以下にしてください':'画像・音声・文書は10MB以下にしてください');
    const attempt=()=>fetch(API_BASE+'/uploads',{method:'POST',headers:{'Content-Type':mime,...(token?{Authorization:'Bearer '+token}:{})},body:uploadFile});
    let r;try{r=await attempt()}catch(error){await new Promise(resolve=>setTimeout(resolve,800));r=await attempt()}
    if(r.status===401&&await refreshAuthToken())r=await attempt();
    const data=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(data.error||data.message||('アップロードに失敗しました (HTTP '+r.status+')'));
    if(!data.url)throw new Error('アップロード先からURLが返されませんでした');
    return data.url
  },
  uploadVideo:async file=>{
    const mime=String(file&&file.type||'').toLowerCase();
    if(!['video/mp4','video/webm','video/quicktime'].includes(mime))throw new Error('動画はMP4・WebM・MOVに対応しています');
    if(!file.size||file.size>50*1024*1024)throw new Error('動画は50MB以下にしてください');
    const attemptUpload=()=>fetch(API_BASE+'/uploads',{method:'POST',headers:{'Content-Type':mime,...(token?{Authorization:'Bearer '+token}:{})},body:file});
    let response;try{response=await attemptUpload()}catch(error){await new Promise(resolve=>setTimeout(resolve,800));response=await attemptUpload()}
    if(response.status===401&&await refreshAuthToken())response=await attemptUpload();
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||data.message||('動画のアップロードに失敗しました (HTTP '+response.status+')'));
    if(!data.url)throw new Error('アップロード先から動画URLが返されませんでした');
    return {...data,type:'video',resourceType:data.resourceType||'video'};
  },
  uploadAvatar:async file=>{
    if(!supabaseAuth)throw new Error('Supabaseに接続できません');
    const mime=String(file&&file.type||'').toLowerCase();
    const extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
    const extension=extensions[mime];
    if(!extension)throw new Error('アイコン画像はJPEG・PNG・WebPに対応しています');
    if(!file.size||file.size>5*1024*1024)throw new Error('アイコン画像は5MB以下にしてください');
    const {data:authData,error:authError}=await supabaseAuth.auth.getUser();
    if(authError)throw authError;
    const user=authData&&authData.user;
    if(!user||!user.id)throw new Error('ログインセッションを確認できません');
    const path=String(user.id)+'/avatar-'+crypto.randomUUID()+'.'+extension;
    const {data:uploaded,error}=await supabaseAuth.storage.from('avatars').upload(path,file,{
      cacheControl:'3600',contentType:mime,upsert:false
    });
    if(error)throw error;
    const {data:publicAsset}=supabaseAuth.storage.from('avatars').getPublicUrl(uploaded.path);
    if(!publicAsset||!publicAsset.publicUrl)throw new Error('SupabaseのアイコンURLを取得できません');
    return publicAsset.publicUrl;
  }
};
const CHAT_PREFS_KEY='kuro-sns-chat-prefs-v1';
function chatPrefsStorageKey(){return CHAT_PREFS_KEY+':'+(ME&&ME.id?String(ME.id):'guest')}
function readChatPrefs(){try{return JSON.parse(localStorage.getItem(chatPrefsStorageKey())||'{}')}catch(_){return{}}}
function writeChatPrefs(prefs){try{localStorage.setItem(chatPrefsStorageKey(),JSON.stringify(prefs))}catch(_){}}
let API=(REMOTE_API_ENABLED||IS_OFFICIAL_PUBLIC_HOST)?RemoteAPI:LocalAPI,REMOTE=false;

/* ---------- 共通 ---------- */
let ME=null;
const pick=()=>new Promise(res=>{const f=$('#file');f.value='';f.onchange=()=>res(f.files[0]||null);f.click()});
const pickUpload=async()=>{const f=await pick();return f?API.upload(f):''};
const pickAvatarUpload=async()=>{const f=await pick();return f?(typeof API.uploadAvatar==='function'?API.uploadAvatar(f):API.upload(f)):''};
/* [2026-12-15] 高速化: 画面切替のたびに全再取得しない。リアルタイム更新がある前提で画面ごとに保持期間を延ばす */
const NAVIGATION_CACHE_MS=1800;
const NAVIGATION_CACHE_MS_BY_VIEW={home:20000,chat:10000,community:20000,notif:10000,discover:60000,profile:20000,settings:20000,thread:5000};
const navigationLoads=createBoundedLruMap(32);
let activeNavigationKey='';
const KURO_PERF_LIMIT=80;
const kuroPerfSamples=[];
function recordKuroPerf(label,startedAt,details={}){
  const heap=performance&&performance.memory?performance.memory.usedJSHeapSize:null;
  const sample={label,durationMs:Math.round((performance.now()-startedAt)*100)/100,at:Date.now(),...(heap==null?{}:{heapUsedBytes:heap}),...details};
  kuroPerfSamples.push(sample);
  if(kuroPerfSamples.length>KURO_PERF_LIMIT)kuroPerfSamples.splice(0,kuroPerfSamples.length-KURO_PERF_LIMIT);
  return sample;
}
function getKuroDiagnostics(){
  const memory=performance&&performance.memory?{
    usedJSHeapSize:performance.memory.usedJSHeapSize,
    totalJSHeapSize:performance.memory.totalJSHeapSize,
    jsHeapSizeLimit:performance.memory.jsHeapSizeLimit
  }:null;
  return {
    samples:kuroPerfSamples.slice(),
    domNodeCount:document.querySelectorAll('*').length,
    memory,
    navigationCacheEntries:navigationLoads.size,
    activeNavigationKey,
    realtime:{connected:!!(es&&es.readyState===WebSocket.OPEN),state:es?es.readyState:'closed',lastPongAt:eventsLastPongAt||0},
    liveSync:{lastAt:liveSyncLastAt||0,busy:!!liveSyncBusy,intervalMs:currentLiveSyncInterval(activeSyncView())},
    timestamp:new Date().toISOString()
  };
}
function navigationRouteKey(name){
  let detail='';
  if(name==='home')detail=(feed.q||'')+'|'+(feed.tab||'');
  else if(name==='profile')detail=viewHandle||'self';
  else if(name==='thread')detail=tid||'';
  else if(name==='community')detail=(C.cid||'')+'|'+(C.chid||'');
  else if(name==='discover')detail=discoverMode||'recommended';
  return name+'|'+detail;
}
function runNavigationLoad(name,key,force){
  const now=Date.now(),previous=navigationLoads.get(key);
  if(previous&&previous.promise)return previous.promise;
  if(!force&&previous&&now-previous.loadedAt<(NAVIGATION_CACHE_MS_BY_VIEW[name]||NAVIGATION_CACHE_MS)){
    recordKuroPerf('navigation-cache:'+name,performance.now(),{cached:true});
    return Promise.resolve();
  }
  const loaders={
    search:loadSearch,
    home:()=>{const jobs=[loadFeed(),loadStories()];
      /* [2026-12-15] 高速化: スマホでは非表示の右カラム（トレンド/おすすめ）を取得しない。
         おすすめ分析は最大22回のAPIを呼ぶため、表示される画面幅の時だけ後回しで読む */
      const rightCol=document.querySelector('.rightcol');
      if(rightCol&&getComputedStyle(rightCol).display!=='none'){
        const later=()=>{if(!IS_GUEST)loadUsers().catch(()=>{});loadTrends().catch(()=>{})};
        if(window.requestIdleCallback)requestIdleCallback(later,{timeout:2000});else setTimeout(later,300);
      }
      return Promise.all(jobs)},
    community:loadComms,discover:loadDiscover,chat:loadConvs,notif:loadNotifs,
    profile:loadProfile,thread:loadThread,settings:loadSettingsPage
  };
  const featureName=window.KuroSNSFeatures&&window.KuroSNSFeatures.featureForRoute(name);
  if(featureName&&!window.KuroSNSFeatures.isLoaded(featureName)){
    return window.KuroSNSFeatures.load(featureName).then(()=>runNavigationLoad(name,key,force));
  }
  const loader=loaders[name];if(!loader)return Promise.resolve();
  const startedAt=performance.now(),entry={loadedAt:now,promise:null};navigationLoads.set(key,entry);
  try{
    const result=loader();
    if(result&&typeof result.then==='function'){
      entry.promise=Promise.resolve(result).then(value=>{
        recordKuroPerf('navigation-load:'+name,startedAt,{success:true});
        if(navigationLoads.get(key)===entry){entry.loadedAt=Date.now();entry.promise=null;}
        return value;
      },error=>{
        recordKuroPerf('navigation-load:'+name,startedAt,{success:false,error:String(error&&error.message||error)});
        if(navigationLoads.get(key)===entry)navigationLoads.delete(key);
        throw error;
      });
      return entry.promise;
    }
    recordKuroPerf('navigation-load:'+name,startedAt,{success:true});
    entry.loadedAt=Date.now();return Promise.resolve(result);
  }catch(error){
    recordKuroPerf('navigation-load:'+name,startedAt,{success:false,error:String(error&&error.message||error)});
    navigationLoads.delete(key);return Promise.reject(error);
  }
}
function syncNavigation(n){
  const navTarget=n==='workspace'?workspaceNavRoute:n==='profile-edit'?'profile':n==='thread'?lastView:n;
  $$('.navitem[data-go]').forEach(item=>{
    const active=item.dataset.go===navTarget;
    item.classList.toggle('active',active);
    if(active)item.setAttribute('aria-current','page');
    else item.removeAttribute('aria-current');
  });
}
function go(n,force=false){
  if(IS_GUEST&&(["community","discover","chat","notif","settings","workspace","profile-edit"].includes(n)||(n==="profile"&&!viewHandle))){
    showLoginPrompt();return false;
  }
  const startedAt=performance.now(),target=$('#view-'+n);if(!target)return false;
  const cur=$('.view.active'),key=navigationRouteKey(n);
  if(cur&&cur.id==='view-profile-edit'&&cur.id!=='view-'+n&&!force&&profileEditHasChanges()){
    if(profileEditLeavePending)return false;
    profileEditLeavePending=true;
    ask('保存していない変更があります。破棄して移動しますか？',false).then(confirmed=>{
      profileEditLeavePending=false;
      if(confirmed){profileEditSnapshot=null;go(n,true)}
    });
    return false;
  }
  if(cur===target&&activeNavigationKey===key&&!force){
    syncNavigation(n);
    recordKuroPerf('navigation-dom:'+n,startedAt,{changed:false});
    return false;
  }
  if(cur&&cur.id!=='view-'+n&&cur.id!=='view-thread'&&cur.id!=='view-workspace'&&cur.id!=='view-profile-edit')lastView=cur.id.slice(5);
  $$('.view').forEach(v=>v.classList.toggle('active',v===target));
  if($('#compose-fab'))$('#compose-fab').hidden=n!=='home'||IS_GUEST;
  if(n!=='home'&&!$('#compose-modal').hidden)closeComposerModal();
  syncNavigation(n);
  activeNavigationKey=key;
  recordKuroPerf('navigation-dom:'+n,startedAt,{changed:true});
  runNavigationLoad(n,key,force).catch(error=>{console.error('画面の読み込みに失敗しました:',n,error);toast('画面の読み込みに失敗しました。再度お試しください');});
  if(!IS_GUEST)badges().catch(error=>console.warn('通知バッジの更新に失敗しました',error));
  return true;
}
document.addEventListener('click',e=>{
  const guestLogin=e.target.closest('[data-guest-login],#guest-login-entry');
  if(guestLogin){e.preventDefault();showLoginPrompt();return}
  const t=e.target.closest('[data-go]');if(!t)return;
  if(t.dataset.focus&&IS_GUEST){e.preventDefault();showLoginPrompt();return}
  if(t.dataset.go==='profile')viewHandle=null;go(t.dataset.go);if(t.dataset.focus)setTimeout(()=>$('#composer').focus(),0)
 });
let badgePromise=null,badgeUpdatedAt=0,badgeNotificationCache=[],badgeConversationCache=[],badgeDataReady=false,badgeNotificationUnreadCount=null;
function syncKuroPwaBadge(count){
  const value=Math.max(0,Math.min(999999,Math.floor(Number(count)||0)));
  try{
    if(typeof navigator.setAppBadge==='function'){
      Promise.resolve(navigator.setAppBadge(value)).catch(()=>{});
    }else if(value===0&&typeof navigator.clearAppBadge==='function'){
      Promise.resolve(navigator.clearAppBadge()).catch(()=>{});
    }
  }catch(_){}
  try{
    if(!('serviceWorker' in navigator))return;
    const message={type:'KURO_SYNC_APP_BADGE',count:value};
    navigator.serviceWorker.getRegistration("/").then(registration=>{
      const worker=registration&&(registration.active||registration.waiting||registration.installing);
      if(worker)worker.postMessage(message);
    }).catch(()=>{});
  }catch(_){}
}
function updateLocalBadges(){
  if(!badgeDataReady)return;
  const unreadChats=badgeConversationCache.reduce((total,item)=>total+(!item.muted?(Number(item.unread)||0):0),0);
  const unreadNotifications=Number.isFinite(badgeNotificationUnreadCount)
    ?Math.max(0,badgeNotificationUnreadCount)
    :badgeNotificationCache.filter(item=>!item.read).length;
  setBadge('#navchat',unreadChats);
  setBadge('#navnotif',unreadNotifications);
  syncKuroPwaBadge(unreadChats+unreadNotifications);
}
async function badges(force=false){
  if(badgePromise){
    const pending=badgePromise;
    if(!force)return pending;
    try{await pending}catch(_){}
    if(badgePromise===pending)badgePromise=null;
    return badges(true);
  }
  if(badgeDataReady&&!force){updateLocalBadges();return badgeNotificationCache;}
  const task=(async()=>{
    const [cv,summary]=await Promise.all([
      API.convs(),
      typeof API.notifsSummary==='function'?API.notifsSummary():API.notifs()
    ]);
    const nt=Array.isArray(summary)?summary:(Array.isArray(summary&&summary.items)?summary.items:[]);
    const unreadCount=Number(summary&&summary.unreadCount);
    badgeConversationCache=Array.isArray(cv)?cv.map(item=>({...item})): [];
    badgeNotificationCache=nt;
    badgeNotificationUnreadCount=Number.isFinite(unreadCount)?Math.max(0,unreadCount):null;
    badgeDataReady=true;badgeUpdatedAt=Date.now();updateLocalBadges();return badgeNotificationCache;
  })();
  const tracked=task.finally(()=>{if(badgePromise===tracked)badgePromise=null;});
  badgePromise=tracked;
  return tracked;
}
function refreshAll(){
  if(!ME)return;
  navigationLoads.clear();
  const active=$('.view.active');if(!active)return;
  const v=active.id.slice(5);
  ({home:()=>{$('#feed').scrollTop>80?toast('新しい投稿があります'):loadFeed();loadStories()},community:loadComms,discover:loadDiscover,chat:()=>{loadConvs();conv&&loadMsgs()},notif:loadNotifs,profile:loadProfile,thread:loadThread})[v]?.();
  badges(true);
}

let liveSyncBusy=false;
function activeSyncView(){
  const active=$('.view.active');
  return active?String(active.id||'').replace(/^view-/,''):'';
}
function realtimeConnected(){
  return !!(es&&typeof WebSocket!=='undefined'&&es.readyState===WebSocket.OPEN);
}
function cursorTime(value){
  const numeric=Number(value);
  if(Number.isFinite(numeric))return numeric;
  const parsed=Date.parse(value);
  return Number.isFinite(parsed)?parsed:0;
}
function latestEventCursor(items){
  let latest=null;
  (Array.isArray(items)?items:[]).forEach(item=>{
    if(!item||!item.id||item.delivery==='sending'||item.delivery==='failed')return;
    const ts=cursorTime(item.ts||item.created_at);
    if(!latest||ts>latest._time||(ts===latest._time&&String(item.id)>String(latest.afterId)))latest={after:String(item.ts||item.created_at),afterId:String(item.id),_time:ts};
  });
  return latest?{after:latest.after,afterId:latest.afterId}:null;
}
const REALTIME_CATCHUP_MAX_PAGES = 3;
const realtimeCatchupCursorCache = new Map();
function realtimeCatchupCursorIdentity(type,key){
  const scope=String(ME&&ME.id||'')+'\\u0000'+String(type||'')+'\\u0000'+String(key||'');
  let hash=2166136261;
  for(let i=0;i<scope.length;i++){hash^=scope.charCodeAt(i);hash=Math.imul(hash,16777619);}
  return {scope,storageKey:'kuro:realtime-catchup:v1:'+(hash>>>0).toString(36)};
}
function getRealtimeCatchupCursor(type,key){
  const identity=realtimeCatchupCursorIdentity(type,key);
  if(realtimeCatchupCursorCache.has(identity.scope))return realtimeCatchupCursorCache.get(identity.scope);
  try{
    const stored=JSON.parse(window.localStorage.getItem(identity.storageKey)||'null');
    if(stored&&stored.scope===identity.scope&&stored.cursor&&typeof stored.cursor==='object'){
      realtimeCatchupCursorCache.set(identity.scope,stored.cursor);
      return stored.cursor;
    }
  }catch(_){}
  return null;
}
function saveRealtimeCatchupCursor(type,key,cursor){
  const identity=realtimeCatchupCursorIdentity(type,key);
  if(cursor&&typeof cursor==='object'){
    const saved={...cursor};
    realtimeCatchupCursorCache.set(identity.scope,saved);
    while(realtimeCatchupCursorCache.size>64)realtimeCatchupCursorCache.delete(realtimeCatchupCursorCache.keys().next().value);
    try{window.localStorage.setItem(identity.storageKey,JSON.stringify({scope:identity.scope,cursor:saved}));}catch(_){}
    return saved;
  }
  realtimeCatchupCursorCache.delete(identity.scope);
  try{window.localStorage.removeItem(identity.storageKey);}catch(_){}
  return null;
}
async function runRealtimeCatchupBatch({type,key,cursor,fetchPage,consumePage}){
  let nextCursor=cursor&&typeof cursor==='object'?cursor:null;
  let pages=0;
  while(nextCursor&&pages<REALTIME_CATCHUP_MAX_PAGES){
    const pageCursor=nextCursor;
    saveRealtimeCatchupCursor(type,key,pageCursor);
    const response=await fetchPage(pageCursor);
    const accepted=await consumePage(response);
    if(accepted===false){
      saveRealtimeCatchupCursor(type,key,pageCursor);
      return {pages,nextCursor:pageCursor,hasMore:true,stopped:true};
    }
    pages++;
    const next=response&&!Array.isArray(response)?response.next:null;
    nextCursor=next&&typeof next==='object'?next:null;
    saveRealtimeCatchupCursor(type,key,nextCursor);
  }
  return {pages,nextCursor,hasMore:!!nextCursor};
}
async function syncNewFeedPosts(){
  if(!REMOTE||!$('#view-home').classList.contains('active'))return false;
  const tab=String(feed.tab||'latest'),query=String(feed.q||'');
  if(!['latest','following'].includes(tab)||feed.tag)return false;
  const key=feedCacheKey(tab,query,'','');
  const cached=feedViewCache.get(key);
  const cursor=getRealtimeCatchupCursor('feed',key)||latestEventCursor(cached&&Array.isArray(cached.items)?cached.items:[]);
  if(!cursor){
    await loadFeed(true,{forceFetch:true,preserveScroll:true,silent:true});
    return true;
  }
  await runRealtimeCatchupBatch({
    type:'feed',key,cursor,
    fetchPage:pageCursor=>API.feed({q:query,tab,after:pageCursor.after,afterId:pageCursor.afterId,limit:50}),
    consumePage:response=>{
      if(!$('#view-home').classList.contains('active')||String(feed.tab||'latest')!==tab||String(feed.q||'')!==query)return false;
      const incoming=Array.isArray(response&&response.items)?response.items:[];
      incoming.forEach(insertRealtimePost);
      return true;
    }
  });
  return true;
}
const chatMutationSyncInFlight=new Map();
async function syncChatMutationChanges(conversationId){
 const id=String(conversationId||"");
 if(!REMOTE||!id||!conv||String(conv.id)!==id||!$('#view-chat').classList.contains('active')||!$('#view-chat').classList.contains('convopen')||$('#msgsearch').value.trim()||!realtimeConnected())return false;
 if(chatMutationSyncInFlight.has(id))return chatMutationSyncInFlight.get(id);
 const task=(async()=>{
  let cursor=getRealtimeCatchupCursor('chat-changes',id)||{after:"0",afterId:""},pages=0,hasMore=false;
  while(pages<30&&conv&&String(conv.id)===id&&$('#view-chat').classList.contains('active')){
   const response=await API.messageChanges(id,cursor);
   if(!conv||String(conv.id)!==id||!$('#view-chat').classList.contains('active'))break;
   const items=Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[]);
   items.forEach(event=>{
    const packet={...event,conversationId:id};
    if(String(event.action||'')==='read'||event.type==='read_receipt')applyRealtimeChatRead({...packet,type:'read_receipt'});
    else applyRealtimeChatMessageUpdate({...packet,type:'message_update'});
   });
   pages++;
   const next=response&&!Array.isArray(response)?response.next:null;
   if(next&&typeof next==='object')cursor=next;
   else if(items.length){
    const last=items[items.length-1];
    cursor={after:String(last.ts||last.created_at||cursor.after||"0"),afterId:String(last.eventId||last.event_id||cursor.afterId||"")};
   }
   saveRealtimeCatchupCursor('chat-changes',id,cursor);
   hasMore=!!(next&&typeof next==='object');
   if(!hasMore||!items.length)break;
  }
  if(hasMore&&pages>=30){
   window.setTimeout(()=>{
    if(realtimeConnected()&&document.visibilityState!=='hidden'&&conv&&String(conv.id)===id&&$('#view-chat').classList.contains('active')){
     syncChatMutationChanges(id).catch(error=>console.warn('KURO chat mutation catch-up continuation failed:',error));
    }
   },400);
  }
  return{pages,hasMore};
 })();
 chatMutationSyncInFlight.set(id,task);
 try{return await task}finally{if(chatMutationSyncInFlight.get(id)===task)chatMutationSyncInFlight.delete(id)}
}
window.KuroSNSSyncChatChanges=conversationId=>syncChatMutationChanges(conversationId);
async function syncNewChatMessages(){
  const conversationId=conv&&String(conv.id||'');
  if(!REMOTE||!conversationId||!$('#view-chat').classList.contains('active')||!$('#view-chat').classList.contains('convopen')||$('#msgsearch').value.trim())return false;
  const group=!!conv.group;
  const cursor=getRealtimeCatchupCursor('chat',conversationId)||(String(lastChatMessageKey||'')===conversationId?latestEventCursor(chatMessagesCache):null);
  if(!cursor){await loadMsgs({silent:true,preserveScroll:true});await syncChatMutationChanges(conversationId);return true}
  let nextCursor=cursor,totalPages=0,hasMore=false,stopped=false;
  while(nextCursor&&totalPages<30&&conv&&String(conv.id)===conversationId&&$('#view-chat').classList.contains('active')){
   const batch=await runRealtimeCatchupBatch({
    type:'chat',key:conversationId,cursor:nextCursor,
    fetchPage:pageCursor=>API.messagesAfter(conversationId,pageCursor),
    consumePage:response=>{
     if(!conv||String(conv.id)!==conversationId||!$('#view-chat').classList.contains('active'))return false;
     const items=Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[]);
     items.forEach(message=>appendRealtimeChatMessage({type:'message',conversationId,group,message}));
     return true;
    }
   });
   totalPages+=batch.pages;
   nextCursor=batch.nextCursor;
   hasMore=!!batch.hasMore;
   if(batch.stopped){stopped=true;break}
   if(!hasMore||!batch.pages)break;
  }
  await syncChatMutationChanges(conversationId);
  scheduleChatReadStateRefresh(conversationId);
  // Continue in bounded batches; this avoids both an endless request loop and a 3-page sync ceiling.
  if(hasMore&&nextCursor&&!stopped){
   window.setTimeout(()=>{
    if(realtimeConnected()&&document.visibilityState!=='hidden'&&$('#view-chat').classList.contains('active')&&conv&&String(conv.id)===conversationId){
     syncActiveData({reason:'realtime-connected'}).catch(error=>console.warn('KURO chat catch-up continuation failed:',error));
    }
   },400);
  }
  return true;
}
async function syncNewCommunityMessages(){
  const communityId=String(C.cid||''),channelId=String(C.chid||'');
  if(!REMOTE||!communityId||!channelId||!$('#view-community').classList.contains('active')||$('#cq').value.trim())return false;
  const key=communityId+':'+channelId;
  const cursor=getRealtimeCatchupCursor('community',key)||(communityMessageDisplayKey===key?latestEventCursor(communityMessagesCache):null);
  if(!cursor){await loadChMsgs({silent:true});return true}
  await runRealtimeCatchupBatch({
    type:'community',key,cursor,
    fetchPage:pageCursor=>API.chMessagesAfter(channelId,pageCursor),
    consumePage:response=>{
      if(String(C.cid)!==communityId||String(C.chid)!==channelId||!$('#view-community').classList.contains('active'))return false;
      const items=Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[]);
      items.forEach(message=>appendRealtimeCommunityMessage({type:'community_message',channelId,message}));
      return true;
    }
  });
  return true;
}
let notificationCatchupPromise=null,notificationCatchupTimer=null;
function scheduleNotificationCatchup(){
  if(notificationCatchupTimer)return;
  notificationCatchupTimer=window.setTimeout(()=>{
    notificationCatchupTimer=null;
    if(!REMOTE||document.visibilityState==='hidden'||navigator.onLine===false||!realtimeConnected())return;
    syncNewNotifications().catch(error=>console.warn('Realtime notification catch-up continuation failed:',error));
  },350);
}
async function syncNewNotifications(){
  if(!REMOTE)return false;
  if(notificationCatchupTimer){window.clearTimeout(notificationCatchupTimer);notificationCatchupTimer=null;}
  if(notificationCatchupPromise)return notificationCatchupPromise;
  const task=(async()=>{
    if(!badgeDataReady)await badges(true);
    else if(typeof API.notifsSummary==='function'){
      try{
        const summary=await API.notifsSummary(),unreadCount=Number(summary&&summary.unreadCount);
        if(Number.isFinite(unreadCount)){badgeNotificationUnreadCount=Math.max(0,unreadCount);updateLocalBadges();}
      }catch(error){console.warn('Notification unread count refresh failed:',error);}
    }
    const cursor=getRealtimeCatchupCursor('notifications','all')||latestEventCursor(badgeNotificationCache)||{after:"0",afterId:""};
    return await runRealtimeCatchupBatch({
      type:'notifications',key:'all',cursor,
      fetchPage:pageCursor=>API.notifsAfter(pageCursor),
      consumePage:response=>{
        const items=Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[]);
        items.forEach(notification=>appendRealtimeNotification(notification,false));
        return true;
      }
    });
  })();
  notificationCatchupPromise=task;
  try{
    const result=await task;
    if(result&&result.hasMore)scheduleNotificationCatchup();
    return true;
  }finally{
    if(notificationCatchupPromise===task)notificationCatchupPromise=null;
  }
}

async function syncActiveData(options={}){
  if(!REMOTE||!ME||document.visibilityState==='hidden'||navigator.onLine===false||liveSyncBusy)return false;
  if(String(options.reason||'')!=='realtime-connected')return false;
  liveSyncBusy=true;
  const startedAt=performance.now(),view=activeSyncView(),jobs=[];
  try{
    if(view==='home')jobs.push(syncNewFeedPosts());
    else if(view==='chat')jobs.push(syncNewChatMessages());
    else if(view==='community'&&C.cid&&C.chid)jobs.push(syncNewCommunityMessages());
    else if(view==='thread')jobs.push(loadThread({silent:true,preserveScroll:true}));
    await Promise.all(jobs);
    recordKuroPerf('realtime-catchup:'+view,startedAt,{success:true,reason:'realtime-connected',websocket:realtimeConnected(),incremental:true});
    return true;
  }catch(error){
    recordKuroPerf('realtime-catchup:'+view,startedAt,{success:false,reason:'realtime-connected',error:String(error&&error.message||error)});
    console.warn('KURO SNS realtime catch-up failed:',error);
    return false;
  }finally{
    liveSyncBusy=false;
  }
}
function startLiveSync(){
  // 定期的なデータ同期は廃止。イベント受信と再接続時の差分取得のみを使用する。
}

// 画面表示中はイベントを反映し、再接続時のみカーソル以降を差分回収する。
function insertRealtimePost(post){
  if(!post||!post.id||feed.tab==='saved')return;
  if(feed.tab==='following'&&!feedFollowingIds.has(String(post.uid??post.author_id??'')))return;
  if(feed.q&&!(post.text||'').toLocaleLowerCase().includes(feed.q.toLocaleLowerCase()))return;
  if(feed.tag&&!postHashtagMatches(post.text,feed.tag))return;
  const cacheKey=feedCacheKey();
  const cached=feedViewCache.get(cacheKey);
  if(cached&&!cached.items.some(item=>String(item.id)===String(post.id))){
    cached.items.unshift(post);
    if(cached.cursor!==null&&cached.cursor!==undefined&&Number.isFinite(Number(cached.cursor)))cached.cursor=String(Number(cached.cursor)+1);
    cached.items=sortFeedItems(cached.items,feed.tab).slice(0,200);
    feedViewCache.set(cacheKey,cached);
    if($('#view-home').classList.contains('active')&&feedCacheKey()===cacheKey)feed.cursor=cached.cursor;
  }
  if(!$('#view-home').classList.contains('active'))return;
  const box=$('#posts'),feedBox=$('#feed'),virtualizer=window.KuroFeedVirtualizer,postId=String(post.id);
  if((virtualizer&&virtualizer.has(postId))||box.querySelector('[data-post-id="'+CSS.escape(postId)+'"]'))return;
  const wasAtTop=feedBox.scrollTop<80;
  const item={...post,mine:String(post.uid)===String(ME?.id)};
  if(virtualizer)virtualizer.prepend(item,!wasAtTop);
  else box.insertBefore(postEl(item),box.firstChild);
  $('#empty').style.display='none';
  if(wasAtTop)feedBox.scrollTop=0;
}
function applyRealtimePostReaction(event){
  const postId=String(event&&event.postId||''),likes=Math.max(0,Number(event&&event.likes)||0);
  if(!postId)return;
  const postCache=window.KuroPostCache;
  const cachedPost=postCache&&typeof postCache.get==='function'?postCache.get(postId):null;
  if(cachedPost)cachedPost.likes=likes;
  if(typeof feedViewCache!=='undefined')feedViewCache.forEach(entry=>(Array.isArray(entry&&entry.items)?entry.items:[]).forEach(item=>{if(String(item.id)===postId)item.likes=likes}));
  if(window.KuroFeedVirtualizer)window.KuroFeedVirtualizer.update(postId,{likes});
  document.querySelectorAll('.post[data-post-id]').forEach(article=>{
    if(String(article.dataset.postId)!==postId)return;
    const count=article.querySelector('.act.like .cnt');if(count)count.textContent=String(likes);
  });
}
function notificationActorAvatarUrl(notification){
  const actor=notification&&notification.actor&&typeof notification.actor==='object'?notification.actor:{};
  return notification&&(
    notification.actorAvatar||notification.actor_avatar||notification.actorAvatarUrl||
    notification.avatar||notification.avatar_url||actor.avatar||actor.avatar_url
  )||'';
}
function createNotificationAvatar(notification,kind){
  const source=notificationActorAvatarUrl(notification);
  const name=notification&&(notification.actorName||notification.actor_name||notification.name)||'ユーザー';
  const avatar=source?av(name,44,source):h('div','avatar c5');
  avatar.style.cssText='width:44px;height:44px;flex:none';
  if(!source)avatar.appendChild(ic(kind==='follow'?'user':kind==='dm'?'message':kind==='community'?'users':'bell'));
  return avatar;
}
function updateCommunityNotificationButton(button,channel){
  if(!button)return;
  const muted=!!(channel&&channel.muted);
  button.disabled=!channel;
  button.setAttribute('aria-pressed',String(muted));
  button.setAttribute('aria-label',muted?'通知をONにする':'通知をOFFにする');
  button.title=muted?'通知をONにする':'通知をOFFにする';
  const use=button.querySelector('use');
  if(use)use.setAttribute('href',muted?'#bell-off':'#bell');
}
function appendRealtimeNotification(notification,countUnread=true){
  if(!notification||!notification.id)return;
  if(!Array.isArray(badgeNotificationCache))badgeNotificationCache=[];
  const known=badgeNotificationCache.some(item=>String(item.id)===String(notification.id));
  if(!known){
    badgeNotificationCache.unshift(notification);
    if(countUnread&&!notification.read&&Number.isFinite(badgeNotificationUnreadCount))badgeNotificationUnreadCount++;
  }
  const notificationBox=$('#nlist');if(notificationBox&&Array.isArray(notificationBox._items)&&!notificationBox._items.some(item=>String(item.id)===String(notification.id)))notificationBox._items.unshift(notification);
  updateLocalBadges();
  if(!$('#view-notif').classList.contains('active'))return;
  const kind=getNotificationKind(notification),filter=notificationFilter;
  if(filter!=='all'&&filter!=='unread'&&filter!==kind)return;
  const box=$('#nlist');
  if(box.querySelector('[data-notification-id="'+CSS.escape(String(notification.id))+'"]'))return;
  box.querySelectorAll('.hint').forEach(node=>node.remove());
  const entry=h('div','notif unread'+(kind==='follow'?' notif-follow':''));
  entry.dataset.notificationId=String(notification.id);
  const avatar=createNotificationAvatar(notification,kind);
  const main=h('div','notif-main');main.append(h('span',null,notification.text||'通知'),h('small',null,ago(notification.ts)));
  const label=NOTIFICATION_FILTERS.find(item=>item[0]===kind)?.[1]||'その他';main.appendChild(h('small','notif-kind-label',label+'通知'));
  main.dataset.notificationOpen=String(notification.id);
  notificationItemsById.set(String(notification.id),notification);
  const actions=h('div','notif-actions'),read=h('button','notif-read','既読');read.type='button';read.dataset.notificationRead=String(notification.id);actions.appendChild(read);
  entry.append(avatar,main,actions,h('span','notif-unread-dot'));box.insertBefore(entry,box.firstChild);
  const filters=$('#notif-filters');
  NOTIFICATION_FILTERS.forEach(([value,label])=>{const button=Array.from(filters.children).find(item=>item.textContent.startsWith(label+' '));if(!button)return;const match=button.textContent.match(/(\d+)$/);if(match&&(value==='all'||value==='unread'||value===kind))button.textContent=label+' '+(Number(match[1])+1)});
}
function appendGroupInviteContent(bubble,message,conversationId){
  const communityInvite=message&&message.communityInvite;
  const invite=communityInvite||(message&&message.groupInvite);
  const isCommunity=!!communityInvite;
  const targetName=isCommunity?(invite&&invite.communityName||'コミュニティ'):(invite&&invite.groupName||'グループ');
  const targetId=isCommunity?invite&&invite.communityId:invite&&invite.groupId;
  const respond=isCommunity?API.respondCommunityInvite:API.respondGroupInvite;
  const refreshAfterResponse=async()=>{
    await Promise.all([loadMsgs(),loadConvs(),badges()]);
  };
  const openTargetButton=(community,targetId)=>{
    const button=bx(community?'コミュニティを開く':'グループを開く','ghost',()=>{});
    button.onclick=async event=>{
      event.stopPropagation();
      try{
        if(community){
          C.cid=String(targetId||'');C.chid=null;go('community',true);
          await loadComms();
        }else{
          const conversations=await API.convs(),group=conversations.find(item=>item.group&&String(item.id)===String(targetId));
          if(group)await selectConv(group);else throw new Error('グループを開けませんでした');
        }
      }catch(error){toast(error.message||(community?'コミュニティを開けませんでした':'グループを開けませんでした'))}
    };
    return button;
  };
  const openTarget=()=>openTargetButton(isCommunity,targetId);
  if(invite){
    const card=h('section','dm-group-invite');
    const head=h('div','dm-group-invite-head'),identity=h('div','dm-group-invite-title');
    head.appendChild(av(targetName,48,invite.communityAvatar||invite.groupAvatar||''));
    identity.append(h('b',null,targetName),h('small',null,isCommunity?'コミュニティへの招待':'グループチャットへの招待'));
    head.appendChild(identity);card.appendChild(head);
    card.appendChild(h('div','dm-group-invite-meta','招待者：'+(invite.inviterName||message.name||'ユーザー')+' さん'+(!isCommunity&&Number(invite.memberCount)>0?' ・ 現在 '+Number(invite.memberCount)+'人':'。')));
    const status=String(invite.status||'pending');
    const statusText=status==='accepted'?'参加しました':status==='declined'?'辞退しました':message.mine?'招待を送信しました。相手の返事を待っています。':'あなた宛ての招待です。参加するか選んでください。';
    card.appendChild(h('div','dm-group-invite-status',statusText));
    const actions=h('div','dm-group-invite-actions');
    if(status==='pending'&&!message.mine){
      const accept=bx('参加する','',()=>{}),decline=bx('辞退する','ghost',()=>{});
      accept.onclick=async event=>{
        event.stopPropagation();accept.disabled=true;decline.disabled=true;
        try{
          await respond(invite.id,'accept');await refreshAfterResponse();
          if(isCommunity)await loadComms();
          toast(isCommunity?'コミュニティに参加しました':'グループに参加しました');
        }catch(error){accept.disabled=false;decline.disabled=false;toast(error.message||'参加できませんでした')}
      };
      decline.onclick=async event=>{
        event.stopPropagation();accept.disabled=true;decline.disabled=true;
        try{
          await respond(invite.id,'decline');await refreshAfterResponse();
          toast(isCommunity?'コミュニティ招待を辞退しました':'招待を辞退しました');
        }catch(error){accept.disabled=false;decline.disabled=false;toast(error.message||'辞退できませんでした')}
      };
      actions.append(accept,decline);
    }else if(status==='accepted')actions.appendChild(openTarget());
    if(actions.children.length)card.appendChild(actions);
    bubble.appendChild(card);
  }
  const response=(message&&message.communityInviteResponse)||(message&&message.groupInviteResponse);
  if(response){
    const responseIsCommunity=!!message.communityInviteResponse;
    const accepted=response.action==='accept'||response.status==='accepted';
    const panel=h('div','dm-group-invite-response',accepted?(responseIsCommunity?'コミュニティ招待を承認しました。':'グループ招待を承認しました。'):(responseIsCommunity?'コミュニティ招待を辞退しました。':'グループ招待を辞退しました。'));
    if(accepted){
      panel.appendChild(openTargetButton(responseIsCommunity,responseIsCommunity?response.communityId:response.groupId));
    }
    bubble.appendChild(panel);
  }
}

function appendKuroStickerContent(target,sticker){
  if(!sticker||sticker.id!=="custom"||!sticker.imageUrl)return;
  const source=kuroStickerImageSource(sticker.imageUrl);if(!source)return;
  const image=h("img","kuro-message-sticker");image.src=source;image.alt=String(sticker.name||"スタンプ");image.loading="lazy";image.decoding="async";
  image.addEventListener("click",event=>event.stopPropagation());target.appendChild(image);
}
async function openKuroStickerPicker(onSelect){
  const communityContext=$('#view-community').classList.contains('active')&&!!C.chid;
  const targetContext={kind:communityContext?'community':'chat',id:String(communityContext?C.chid:conv&&conv.id||'')};
  if(!targetContext.id){toast("トークまたはコミュニティを選択してください");return}
  try{
    const result=await API.stickerPacks(),packs=Array.isArray(result)?result:(result&&Array.isArray(result.packs)?result.packs:[]);
    const available=packs.map(pack=>({...pack,stickers:(Array.isArray(pack.stickers)?pack.stickers:[]).filter(sticker=>kuroStickerImageSource(sticker&&sticker.imageUrl))})).filter(pack=>pack.stickers.length);
    if(!available.length){toast("公開中のスタンプパックはまだありません");return}
    const overlay=h("div","kuro-sticker-picker-overlay");
    overlay.setAttribute("role","presentation");
    const panel=h("section","kuro-sticker-picker");
    panel.setAttribute("role","dialog");panel.setAttribute("aria-modal","true");panel.setAttribute("aria-label","スタンプを選択");
    const head=h("div","kuro-sticker-picker-head");
    head.appendChild(h("span",null,"スタンプ"));
    const closeButton=h("button","kuro-sticker-picker-close","×");closeButton.type="button";closeButton.setAttribute("aria-label","閉じる");
    head.appendChild(closeButton);
    const tabs=h("div","kuro-sticker-picker-packs");tabs.setAttribute("role","tablist");
    const grid=h("div","kuro-sticker-picker-grid");
    const hint=h("div","kuro-sticker-picker-hint","スタンプをタップして送信");
    let activeIndex=0,closed=false;
    const close=()=>{
      if(closed)return;closed=true;overlay.remove();
      document.removeEventListener("keydown",onKeyDown);
    };
    const onKeyDown=event=>{if(event.key==="Escape")close()};
    const renderPack=()=>{
      tabs.replaceChildren();grid.replaceChildren();
      available.forEach((pack,index)=>{
        const tab=h("button","kuro-sticker-picker-pack",pack.name||"スタンプ");
        tab.type="button";tab.setAttribute("role","tab");tab.setAttribute("aria-selected",String(index===activeIndex));tab.setAttribute("aria-pressed",String(index===activeIndex));
        tab.onclick=()=>{activeIndex=index;renderPack()};
        tabs.appendChild(tab);
      });
      const pack=available[activeIndex];
      pack.stickers.forEach(sticker=>{
        const source=kuroStickerImageSource(sticker.imageUrl);if(!source)return;
        const button=h("button","kuro-sticker-picker-item");button.type="button";
        button.title=String(sticker.name||"スタンプ");button.setAttribute("aria-label",String(sticker.name||"スタンプ"));
        const image=h("img");image.src=source;image.alt=String(sticker.name||"スタンプ");image.loading="lazy";image.decoding="async";
        button.appendChild(image);
        button.onclick=()=>{
          if(closed)return;
          close();
          const stillSameTarget=targetContext.kind==="community"
            ?$('#view-community').classList.contains('active')&&String(C.chid)===targetContext.id
            :$('#view-chat').classList.contains('active')&&conv&&String(conv.id)===targetContext.id;
          if(!stillSameTarget){toast("送信先が切り替わったため、スタンプの送信を中止しました");return}
          Promise.resolve().then(()=>onSelect({
            id:"custom",packId:String(pack.id),stickerId:String(sticker.id),
            name:sticker.name||"スタンプ",imageUrl:source
          })).catch(error=>toast(error.message||"スタンプを送信できませんでした"));
        };
        grid.appendChild(button);
      });
    };
    closeButton.onclick=close;
    overlay.addEventListener("click",event=>{if(event.target===overlay)close()});
    panel.append(head,tabs,grid,hint);overlay.appendChild(panel);document.body.appendChild(overlay);
    document.addEventListener("keydown",onKeyDown);
    renderPack();
  }catch(error){toast(error.message||"スタンプを読み込めませんでした")}
}

function callHistoryStatusLabel(history){
 const labels={ringing:"呼び出し中",connected:"通話中",completed:"通話終了",missed:"不在着信",declined:"応答なし",busy:"相手は通話中",cancelled:"発信キャンセル"};
 return labels[String(history&&history.status||"")]||"通話履歴";
}
function renderCallHistoryMessageNode(message,conversationId){
 const history=message.callHistory||{},row=h("div","msg call-history-message");
 row.dataset.messageId=String(message.id||"");
 const card=h("div","call-history-card"),head=h("div","call-history-head");
 const video=history.mode==="video",status=callHistoryStatusLabel(history);
 const icon=h("span","call-history-icon",video?"▣":"☎");
 const title=h("b","call-history-title",video?"ビデオ通話":"音声通話");
 const state=h("span","call-history-status",status);
 head.append(icon,title,state);
 const meta=h("div","call-history-meta",history.status==="completed"?"通話時間 "+Math.floor(Number(history.durationSeconds||0)/60)+"分"+(Number(history.durationSeconds||0)%60)+"秒":history.status==="missed"?"応答がありませんでした":history.status==="declined"?"相手が応答しませんでした":history.status==="cancelled"?"発信をキャンセルしました":history.status==="connected"?"通話中":"発信履歴");
 const actions=h("div","call-history-actions");
 const details=h("button","call-history-detail","詳細");
 details.type="button";
 details.onclick=event=>{event.stopPropagation();dlg("通話履歴",(box,close)=>{
  const lines=[
   ["種類",video?"ビデオ通話":"音声通話"],
   ["結果",status],
   ["発信者",String(history.callerName||message.name||"ユーザー")],
   ["日時",new Date(Number(history.startedAt||message.ts||Date.now())).toLocaleString("ja-JP")],
   ["通話時間",history.status==="completed"?Math.floor(Number(history.durationSeconds||0)/60)+"分"+(Number(history.durationSeconds||0)%60)+"秒":"—"],
   ["参加者",String(Array.isArray(history.participants)?history.participants.length:0)+"人"],
   ["グループ応答",history.responses&&typeof history.responses==="object"?Object.values(history.responses).filter(value=>value==="declined").length+"人が辞退・"+Object.values(history.responses).filter(value=>value==="busy").length+"人が通話中":"—"]
  ];
  const list=h("div","call-history-detail-list");
  for(const [label,value] of lines){const item=h("div","call-history-detail-item");item.append(h("small",null,label),h("b",null,value));list.appendChild(item)}
  box.append(list,bx("閉じる","ghost",close));
 },true)};
 const redial=h("button","call-history-redial","もう一度通話");
 redial.type="button";
 redial.onclick=event=>{event.stopPropagation();if(!conv||String(conv.id)!==String(conversationId))return toast("このトークを開いてから再発信してください");startKuroCall(video?"video":"audio")};
 actions.append(details,redial);card.append(head,meta,actions);
 card.onclick=()=>details.click();
 card.onkeydown=event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();details.click()}};
 card.tabIndex=0;card.setAttribute("role","button");card.setAttribute("aria-label","通話履歴の詳細を表示");
 const stamp=h("div","stamp");stamp.appendChild(h("span",null,tm(message.ts)));
 row.append(card,stamp);
 return row;
}
function renderChatMessageNode(m,conversationId,query=''){
  if(m.callHistory)return renderCallHistoryMessageNode(m,conversationId);
  if(m.systemEvent){const holder=h('div');return appendChatSystemEventRow(holder,m)}
  const row=h('div','msg'+(m.mine?' me':''));row.dataset.messageId=String(m.id||'');
  const stamp=h('div','stamp',null);stamp.appendChild(h('span',null,tm(m.ts)));
  if(m.mine){
    if(m.delivery==='sending')stamp.appendChild(h('small','msg-stamp-status','送信中…'));
    else if(m.delivery==='failed'){
      const retry=h('button','msg-stamp-status','送信失敗 · 再送信');retry.type='button';retry.onclick=event=>{event.stopPropagation();retryChatMessage(String(m.clientId||m.id))};stamp.appendChild(retry);
    }else{
      const read=m.readAt||m.read_at||m.status==='read';
      if(conv&&conv.group&&Number(m.readTotal)>0){
        const status=h('button','msg-stamp-status',(m.edited?'編集済み · ':'')+'既読 '+Number(m.readCount||0)+'/'+Number(m.readTotal||0));
        status.title='既読メンバー一覧を開く';
        status.type='button';
        status.onclick=async()=>{
          let count,list;
          dlg('既読メンバー',(box,close)=>{
            count=h('p','hint','既読メンバーを読み込み中…');
            list=h('div','group-settings-members');list.appendChild(h('div','hint','読み込み中…'));
            box.append(count,list,row(bx('閉じる','ghost',close)));
          },true);
          try{
            const response=REMOTE&&typeof API.groupReadUsers==='function'?await API.groupReadUsers(conversationId,m.id):{items:Array.isArray(m.readBy)?m.readBy:[]};
            const readers=Array.isArray(response&&response.items)?response.items:[];
            m.readBy=readers;m.readCount=readers.length;
            count.textContent=readers.length+' / '+Number(m.readTotal||0)+'人が既読';
            list.replaceChildren();
            status.title=readers.map(person=>person.name||'ユーザー').join('、')||'まだ既読メンバーはいません';
            readers.forEach(person=>{
              const item=h('div','group-settings-member'),identity=h('div','group-settings-identity');
              item.appendChild(av(person.name||'ユーザー',38,person.avatar||''));
              identity.append(h('b',null,person.name||'ユーザー'));
              if(person.handle)identity.appendChild(h('small',null,'@'+person.handle));
              item.appendChild(identity);list.appendChild(item);
            });
            if(!readers.length)list.appendChild(h('div','hint','まだ既読メンバーはいません'));
          }catch(error){
            count.textContent='既読メンバーを取得できませんでした';
            list.replaceChildren(h('div','hint',error.message||'読み込みに失敗しました'));
          }
        };
        stamp.appendChild(status);
      }else{ /* [2026-12-15] 編集済みでも既読を表示する */ if(m.edited)stamp.appendChild(h('small','msg-stamp-status','編集済み'));if(read)stamp.appendChild(h('small','msg-stamp-status','既読')) }
    }
  }
  const bubble=h('div','bubble');
  if(m.pinned)bubble.appendChild(h('small','kuro-pinned-label','ピン留め'));
  if(m.storyReply){const quote=h('div','msg-story-quote');quote.append(h('b',null,'ストーリーへの返信'),h('span',null,m.storyReply.text||'画像のストーリー'));bubble.appendChild(quote)}
  if(m.replyTo){const quote=h('div','msg-reply-quote');quote.textContent=(m.replyTo.name||'返信先')+'：'+(m.replyTo.text||'メッセージ');bubble.appendChild(quote)}
  if(m.forwardedFrom){const forwarded=h('div','message-forwarded');forwarded.textContent='転送 · '+String(m.forwardedFrom.name||'メッセージ');bubble.appendChild(forwarded)}
  if(m.profileShare&&typeof m.profileShare==='object'){const p=m.profileShare,card=h('button','chat-profile-share');card.type='button';card.appendChild(av(p.name||'ユーザー',48,p.avatar||''));const info=h('span','chat-profile-share-details');info.append(h('b',null,p.name||'ユーザー'));if(p.handle)info.appendChild(h('small',null,'@'+String(p.handle).replace(/^@/,'')));if(p.bio)info.appendChild(h('small',null,String(p.bio).slice(0,90)));card.append(info,h('span','chat-profile-share-arrow','›'));card.onclick=e=>{e.stopPropagation();if(p.handle&&window.Kuro&&typeof window.Kuro.openProfile==='function')window.Kuro.openProfile(String(p.handle).replace(/^@/,''))};bubble.appendChild(card)}
  if(m.text){const text=h('div');appendChatText(text,m.text,query);bubble.appendChild(text);appendUrlPreview(bubble,m.text)}
  appendKuroStickerContent(bubble,m.sticker);
  if(m.sticker&&m.sticker.id==="custom"&&!m.text&&!m.replyTo&&!m.storyReply&&!m.forwardedFrom&&!m.pinned&&!m.poll&&!m.event&&!(Array.isArray(m.media)&&m.media.length)&&!m.img)bubble.classList.add("sticker-only");
  appendGroupInviteContent(bubble,m,conversationId);appendChatMedia(bubble,m);
  bubble.setAttribute('role','button');bubble.tabIndex=0;bubble.setAttribute('aria-label','メッセージメニューを開く');
  attachMessageLongPress(bubble,event=>openChatMessageMenu(m,event));
  const content=h('div','msg-content');
  content.appendChild(bubble);
  appendChatReactions(m,content,conversationId);
  if(m.mine)row.append(stamp,content);
  else {
    const senderAvatar=av(m.name||conv&&conv.name||'ユーザー',36,m.avatar||m.avatar_url||(!conv?.group?conv?.avatar:''));
    const senderHandle=String(m.handle||m.senderHandle||m.sender_handle||(!conv?.group?conv?.handle:'')||'').trim().replace(/^@/,'');
    if(senderHandle){
      senderAvatar.classList.add('chat-sender-avatar-link');
      senderAvatar.style.cursor='pointer';
      senderAvatar.setAttribute('role','button');
      senderAvatar.setAttribute('tabindex','0');
      senderAvatar.setAttribute('aria-label',(m.name||'相手')+'のプロフィールを表示');
      senderAvatar.title='プロフィールを表示';
      const openSenderProfile=event=>{
        event.stopPropagation();
        if(window.Kuro&&typeof window.Kuro.openProfile==='function')window.Kuro.openProfile(senderHandle);
      };
      senderAvatar.addEventListener('click',openSenderProfile);
      senderAvatar.addEventListener('keydown',event=>{
        if(event.key==='Enter'||event.key===' '){event.preventDefault();openSenderProfile(event)}
      });
    }
    row.append(senderAvatar,content,stamp);
  }
  return row;
}
function conversationMessagePreview(message){
  const media=Array.isArray(message.media)?message.media:[];
  const first=media[0],fallback=message.sticker?'[スタンプ]':first?(first.type==='video'?'[動画]':first.type==='audio'?'[音声]':first.type==='file'?'[ファイル]':'[画像]'):(message.img?'[画像]':'メッセージ');
  return String(message.text||'')||fallback;
}
function updateConversationPreview(conversationId,message,incrementUnread=false){
  const key=String(conversationId),active=$('#view-chat').classList.contains('active')&&$('#view-chat').classList.contains('convopen')&&conv&&String(conv.id)===key;
  const itemData=badgeConversationCache.find(item=>String(item.id)===key);
  if(itemData){
    itemData.last=conversationMessagePreview(message);itemData.ts=message.ts||Date.now();
    if(incrementUnread&&!active)itemData.unread=(Number(itemData.unread)||0)+1;
  }
  const node=Array.from($('#convs').querySelectorAll('[data-conversation-id]')).find(el=>el.dataset.conversationId===key);
  if(node){
    const preview=node.querySelector('.conv-preview')||node.querySelector('.t span');
    if(preview){preview.textContent=conversationMessagePreview(message);preview.classList.toggle('is-unread',!!(itemData&&Number(itemData.unread)>0))}
    const stamp=node.querySelector('.r');
    if(stamp){
      const time=stamp.querySelector('.conv-time');
      if(time)time.textContent=listTime(message.ts||Date.now());
      else stamp.textContent=tm(message.ts||Date.now());
      stamp.querySelectorAll('.badge').forEach(badge=>badge.remove());
      const unread=Number(itemData&&itemData.unread||0);
      if(unread)stamp.appendChild(h('span','badge',unread>99?'99+':unread));
    }
    if(!$('#convq').value.trim()&&node.parentElement){
      const rows=Array.from(node.parentElement.querySelectorAll('[data-conversation-id]'));
      if(node.classList.contains('pinned')){
        const firstPinned=rows.find(el=>el!==node&&el.classList.contains('pinned'));
        node.parentElement.insertBefore(node,firstPinned||node.parentElement.firstChild);
      }else{
        const firstRegular=rows.find(el=>el!==node&&!el.classList.contains('pinned'));
        node.parentElement.insertBefore(node,firstRegular||null);
      }
    }
  }
  if(badgeDataReady)updateLocalBadges();
  else if(incrementUnread&&!active){const current=Number($('#navchat').textContent)||0;setBadge('#navchat',current+1)}
}
function appendRealtimeChatMessage(event){
  const message=event.message,conversationId=String(event.conversationId||'');
  if(!message||!message.id||!conversationId)return;
  const senderId=String(message.senderId||message.sender_id||message.uid||message.authorId||'');
  const isSystem=!!message.systemEvent;
  const isMine=message.mine===true||String(ME&&ME.id||'')===senderId;
  const m={
    ...message,
    uid:senderId||message.uid,
    name:message.name||message.senderName||message.sender_name||'',
    handle:message.handle||message.senderHandle||message.sender_handle||'',
    avatar:message.avatar||message.avatar_url||message.senderAvatar||message.sender_avatar||'',
    mine:isMine
  };
  const active=$('#view-chat').classList.contains('active')&&$('#view-chat').classList.contains('convopen')&&conv&&String(conv.id)===conversationId;
  updateConversationPreview(conversationId,m,!active&&!isSystem&&!isMine);
  if(!active)return;
  const body=$('#chatbody'),existing=body.querySelector('[data-message-id="'+CSS.escape(String(m.id))+'"]');
  if(existing){
    if(m.delivery==='sent'||m.mine)existing.replaceWith(renderChatMessageNode(m,conversationId,$('#msgsearch').value.trim()));
    // [2026-12-15] 既存ノードでも相手の新着なら既読更新と既読表示の再取得を行う
    if(!isMine&&!isSystem){scheduleChatReadReceipt(conversationId,m.ts||m.created_at);scheduleChatReadStateRefresh(conversationId)}
    return;
  }
  if(!body.querySelector('[data-message-id]'))body.replaceChildren();
  const oldHeight=body.scrollHeight,oldTop=body.scrollTop,wasAtBottom=oldHeight-oldTop-body.clientHeight<90;
   if(!isMine&&!isSystem&&typeof window.KuroSNSChatNewMessageArrived==='function')window.KuroSNSChatNewMessageArrived(conversationId,1,wasAtBottom);
  body.appendChild(renderChatMessageNode(m,conversationId,$('#msgsearch').value.trim()));
  if(String(lastChatMessageKey)===conversationId){
    const index=chatMessagesCache.findIndex(item=>String(item.id)===String(m.id));
    if(index>=0)chatMessagesCache[index]={...chatMessagesCache[index],...m};
    else chatMessagesCache.push(m);
    chatMessagesCache.sort((a,b)=>(Number(a.ts)||0)-(Number(b.ts)||0)||String(a.id).localeCompare(String(b.id)));
  }
  if(wasAtBottom)bottom(body);else body.scrollTop=oldTop+(body.scrollHeight-oldHeight);
  if(String(lastChatMessageKey)!==conversationId){lastChatMessageKey=conversationId;chatMessagesCache=[m]}
  lastChatMessageSignature='';
  if(!isMine){
    const readScope={kind:conv&&conv.group?'group':'direct',id:conversationId};
    scheduleChatReadReceipt(conversationId,m.ts||m.created_at);
    scheduleChatReadStateRefresh(conversationId); /* [2026-12-15] 相手の返信時に自分の既読表示を再取得 */
    scheduleChatNotificationAutoRead(readScope);
  }
}

function normalizeCommunityMessage(message){
  const senderId=String(message&& (message.senderId||message.sender_id||message.uid||message.authorId)||'');
  const sender=C.mem.find(member=>String(member.id)===senderId);
  return {
    ...message,
    uid:message.uid||senderId,
    name:message.name||message.senderName||message.sender_name||(sender&&sender.name)||'ユーザー',
    handle:message.handle||message.senderHandle||message.sender_handle||(sender&&sender.handle)||'',
    avatar:message.avatar||message.avatar_url||message.senderAvatar||message.sender_avatar||(sender&&(sender.avatar||sender.avatar_url))||'',
    communityRoleBadge:communityRoleBadgeData(sender||message)
  };
}
function appendRealtimeCommunityMessage(event){
  const message=event.message,channelId=String(event.channelId||'');
  if(!message||!message.id||!channelId)return;
  if(message.deleted===true||message.deletedAt||event.deletedAt){
    if(String(C.chid)===channelId){
      const box=$('#cmsgs'),selector='[data-community-message-id="'+CSS.escape(String(message.id))+'"]';
      const node=box.querySelector(selector);if(node)node.remove();
      communityMessagesCache=communityMessagesCache.filter(item=>String(item.id)!==String(message.id));
      if(typeof communityMessageSeenIds!=='undefined')communityMessageSeenIds.delete(String(message.id));
      communityLastMessageSignature='';
      if(typeof writeMobileChatCache==='function')void writeMobileChatCache('community',String(C.cid)+':'+channelId,communityMessagesCache,communityMessageNext);
    }
    return;
  }
  if(!$('#view-community').classList.contains('active')||String(C.chid)!==channelId||$('#cq').value.trim())return;
  const ch=C.chs.find(item=>String(item.id)===channelId);if(!ch)return;
  const box=$('#cmsgs');
  if(box.querySelector('[data-community-message-id="'+CSS.escape(String(message.id))+'"]'))return;
  if(!box.querySelector('[data-community-message-id]'))box.replaceChildren();
  const wasAtBottom=box.scrollHeight-box.scrollTop-box.clientHeight<90,oldHeight=box.scrollHeight,oldTop=box.scrollTop;
  const senderId=String(message.senderId||message.sender_id||message.uid||message.authorId||'');
  const incoming=normalizeCommunityMessage(message);
  incoming.mine=String(ME&&ME.id||'')===senderId;
  // WebSocketで届いた新着も即時に通知判定する（ポーリング待ちにしない）。
  notifyCommunityMessageUpdates([incoming],cur(),ch,true);
  box.appendChild(msgEl(incoming,ch));communityMessagesCache.push(incoming);communityLastMessageSignature='';
  if(!incoming.mine){
    const readScope={kind:'community',id:channelId,communityId:String(C.cid||'')};
    scheduleCommunityReadReceipt(channelId,incoming.ts||incoming.created_at);
    scheduleCommunityReadStateRefresh(channelId); /* [2026-12-15] 新着時に自分の既読数を再取得 */
    scheduleChatNotificationAutoRead(readScope);
  }
  if(wasAtBottom)bottom(box);else box.scrollTop=oldTop+(box.scrollHeight-oldHeight);
}

let kuroCall=null,kuroAgoraClient=null,kuroLocalAudio=null,kuroLocalVideo=null,kuroAgoraSdkPromise=null,kuroMicEnabled=true,kuroCameraEnabled=true,kuroCallMinimized=false,kuroCallUiState='';
let kuroCallAudioContext=null,kuroCallToneTimer=null,kuroCallToneTimeouts=[],kuroCallToneNodes=new Set();
let kuroCallClockTimer=null,kuroCallClockMode='',kuroCallWaitStartedAt=0,kuroCallStartedAt=0;
function unlockKuroCallAudio(fromUserGesture=false){
 const AudioContextClass=window.AudioContext||window.webkitAudioContext;if(!AudioContextClass||(!kuroCallAudioContext&&!fromUserGesture))return null;
 try{
  if(!kuroCallAudioContext)kuroCallAudioContext=new AudioContextClass();
  if(fromUserGesture&&kuroCallAudioContext.state!=='running')kuroCallAudioContext.resume().catch(()=>{});
  return kuroCallAudioContext;
 }catch(error){console.warn('KURO call audio unavailable:',error);return null}
}
/* KURO SNS lazy feature: calls.playKuroCallTone */
/* KURO SNS lazy feature: calls.clearKuroCallToneTimeouts */
/* KURO SNS lazy feature: calls.stopKuroCallTone */
/* KURO SNS lazy feature: calls.scheduleKuroCallNotes */
/* KURO SNS lazy feature: calls.playKuroCallTonePattern */
/* KURO SNS lazy feature: calls.startKuroCallTone */
/* KURO SNS lazy feature: calls.playKuroCallCue */
/* KURO SNS lazy feature: calls.formatKuroCallTime */
/* KURO SNS lazy feature: calls.updateKuroCallClock */
/* KURO SNS lazy feature: calls.startKuroCallClock */
/* KURO SNS lazy feature: calls.markKuroCallConnected */
function handleKuroCallAudioGesture(event){
 if(event&&event.isTrusted)unlockKuroCallAudio(true);
}
document.addEventListener('pointerdown',handleKuroCallAudioGesture,{passive:true});
document.addEventListener('keydown',handleKuroCallAudioGesture);

/* KURO SNS lazy feature: calls.loadKuroAgoraSdk */
/* KURO SNS lazy feature: calls.kuroCallPayload */
/* KURO SNS lazy feature: calls.clearKuroCallPushNotification */
/* KURO SNS lazy feature: calls.restoreKuroCallFromPush */

/* KURO SNS lazy feature: calls.syncKuroCallMiniBar */
/* KURO SNS lazy feature: calls.setKuroCallMinimized */
/* KURO SNS lazy feature: calls.updateKuroCallStatus */
/* KURO SNS lazy feature: calls.renderKuroCallUi */


/* KURO SNS lazy feature: calls.getKuroCallRemoteProfile */
/* KURO SNS lazy feature: calls.addKuroCallTile */
/* KURO SNS lazy feature: calls.setKuroCallTileVideo */
/* KURO SNS lazy feature: calls.updateKuroCallVisualMode */
/* KURO SNS lazy feature: calls.syncKuroCallHeaderAvatar */
/* KURO SNS lazy feature: calls.rememberKuroCallParticipant */

/* KURO SNS lazy feature: calls.requestKuroCallToken */
/* KURO SNS lazy feature: calls.joinKuroAgoraCall */
/* KURO SNS lazy feature: calls.finishKuroCall */
/* KURO SNS lazy feature: calls.startKuroCall */
/* KURO SNS lazy feature: calls.answerKuroCall */
/* KURO SNS lazy feature: calls.rejectKuroCall */
/* KURO SNS lazy feature: calls.handleKuroCallSignal */
$('#chatcallaudio')?.addEventListener('click',()=>{const open=$('#chatcallchoices').hidden;$('#chatcallchoices').hidden=!open;$('#chatcallaudio').setAttribute('aria-expanded',String(open))});
$('#chatcallvoice')?.addEventListener('click',()=>{$('#chatcallchoices').hidden=true;$('#chatcallaudio').setAttribute('aria-expanded','false');startKuroCall('audio')});
$('#chatcallvideo')?.addEventListener('click',()=>{$('#chatcallchoices').hidden=true;$('#chatcallaudio').setAttribute('aria-expanded','false');startKuroCall('video')});
/* KURO SNS lazy feature: calls.setKuroCallControlLabel */
/* KURO SNS lazy feature: calls.toggleKuroCallMic */
/* KURO SNS lazy feature: calls.toggleKuroCallCamera */
/* KURO SNS lazy feature: calls.toggleKuroCallScreenShare */


$('#kuroCallMinimize')?.addEventListener('click',()=>setKuroCallMinimized(true));
$('#kuroCallMiniRestore')?.addEventListener('click',()=>setKuroCallMinimized(false));
$('#kuroCallMiniMic')?.addEventListener('click',()=>toggleKuroCallMic());
$('#kuroCallMiniCamera')?.addEventListener('click',()=>toggleKuroCallCamera());
$('#kuroCallMiniEnd')?.addEventListener('click',()=>finishKuroCall(true));
$('#kuroCallAccept')?.addEventListener('click',()=>answerKuroCall());
$('#kuroCallReject')?.addEventListener('click',()=>rejectKuroCall());
$('#kuroCallEnd')?.addEventListener('click',()=>finishKuroCall(true));
$('#kuroCallMic')?.addEventListener('click',()=>toggleKuroCallMic());
$('#kuroCallCamera')?.addEventListener('click',()=>toggleKuroCallCamera());
$('#kuroCallShareScreen')?.addEventListener('click',()=>toggleKuroCallScreenShare());


(function enableKuroCallMiniDragging(){
 const bar=$('#kuroCallMiniBar'),handle=$('#kuroCallMiniHead');
 if(!bar||!handle||!window.matchMedia('(pointer:fine)').matches)return;
 let drag=null;
 handle.addEventListener('pointerdown',event=>{
  if(event.button!==0||event.target.closest('button'))return;
  const rect=bar.getBoundingClientRect();
  drag={x:event.clientX,y:event.clientY,left:rect.left,top:rect.top};
  try{handle.setPointerCapture(event.pointerId)}catch(_){}
  event.preventDefault();
 });
 handle.addEventListener('pointermove',event=>{
  if(!drag)return;
  const maxLeft=Math.max(8,window.innerWidth-bar.offsetWidth-8);
  const maxTop=Math.max(8,window.innerHeight-bar.offsetHeight-8);
  const left=Math.min(maxLeft,Math.max(8,drag.left+event.clientX-drag.x));
  const top=Math.min(maxTop,Math.max(8,drag.top+event.clientY-drag.y));
  bar.style.left=left+'px';bar.style.top=top+'px';bar.style.right='auto';bar.style.bottom='auto';
 });
 const stop=()=>{drag=null};
 handle.addEventListener('pointerup',stop);handle.addEventListener('pointercancel',stop);
})();
/* KURO SNS lazy feature: calls.syncKuroCallKeyboardOffset */
if(window.visualViewport){
 window.visualViewport.addEventListener('resize',syncKuroCallKeyboardOffset);
 window.visualViewport.addEventListener('scroll',syncKuroCallKeyboardOffset);
}
window.addEventListener('resize',syncKuroCallKeyboardOffset);
syncKuroCallKeyboardOffset();

function applyRealtimeChatRead(event){
  const conversationId=String(event&&event.conversationId||''),readerId=String(event&&event.readerId||'');
  if(!conversationId||!readerId||readerId===String(ME&&ME.id||'')||String(lastChatMessageKey)!==conversationId)return;
  const messageIds=new Set((Array.isArray(event.messageIds)?event.messageIds:[]).map(String).filter(Boolean));
  if(!messageIds.size)return;
  const isGroup=event.group===true,readAt=event.readAt||Date.now(),source=event.reader&&typeof event.reader==='object'?event.reader:{};
  const reader={id:readerId,name:String(source.name||'ユーザー'),handle:String(source.handle||''),avatar:String(source.avatar||''),readAt};
  const changed=[];
  chatMessagesCache.forEach(message=>{
    if(!message||!messageIds.has(String(message.id))||message.mine!==true)return;
    if(isGroup){
      const readers=Array.isArray(message.readBy)?message.readBy.slice():[];
      const existingIndex=readers.findIndex(person=>String(person&&person.id||'')===readerId);
      if(existingIndex>=0)readers[existingIndex]={...readers[existingIndex],...reader,readAt};
      else readers.push(reader);
      message.readBy=readers;
      message.readCount=readers.length;
      message.readAt=message.readAt||readAt;
      message.read_at=message.read_at||readAt;
    }else{
      message.readAt=readAt;
      message.read_at=readAt;
      message.read=true;
      message.status='read';
    }
    changed.push(message);
  });
  if(!changed.length)return;
  lastChatMessageSignature='';
  const active=$('#view-chat').classList.contains('active')&&$('#view-chat').classList.contains('convopen')&&conv&&String(conv.id)===conversationId;
  if(active){
    const body=$('#chatbody'),query=$('#msgsearch').value.trim();
    changed.forEach(message=>{
      const node=body.querySelector('[data-message-id="'+CSS.escape(String(message.id))+'"]');
      if(node)node.replaceWith(renderChatMessageNode(message,conversationId,query));
    });
  }
  if(typeof writeMobileChatCache==='function'){
    Promise.resolve(writeMobileChatCache('conversation',conversationId,chatMessagesCache,chatMessageNext))
      .catch(error=>console.warn('既読状態の端末キャッシュ保存に失敗しました',error));
  }
}

function applyRealtimeChatMessageUpdate(event){
  const conversationId=String(event&&event.conversationId||''),messageId=String(event&&((event.message&&event.message.id)||event.messageId)||'');
  const action=String(event&&event.action||'');
  if(!conversationId||!messageId||!['edit','delete','reaction'].includes(action))return;
  const selected=!!(conv&&String(conv.id)===conversationId);
  const chatViewActive=$('#view-chat').classList.contains('active');
  if(selected){
   const index=chatMessagesCache.findIndex(message=>String(message&&message.id||'')===messageId);
   const body=$('#chatbody'),node=body&&body.querySelector('[data-message-id="'+CSS.escape(messageId)+'"]');
   if(action==='delete'){
    if(index>=0)chatMessagesCache.splice(index,1);
    if(node)node.remove();
   }else if(index>=0){
    const updated={...chatMessagesCache[index],...(event.message||{})};
    chatMessagesCache[index]=updated;
    if(node&&typeof window.renderChatMessageUpdate==='function'){
     Promise.resolve(window.renderChatMessageUpdate(conversationId,messageId,updated))
      .catch(error=>console.warn('KURO chat realtime update render failed:',error));
    }
   }else if(chatViewActive){
    Promise.resolve(loadMsgs({silent:true,preserveScroll:true}))
     .catch(error=>console.warn('KURO chat realtime update refresh failed:',error));
   }
   lastChatMessageSignature='';
   if(typeof writeMobileChatCache==='function'){
    Promise.resolve(writeMobileChatCache('conversation',conversationId,chatMessagesCache,chatMessageNext))
     .catch(error=>console.warn('KURO chat update cache save failed:',error));
   }
  }
  if(chatViewActive){
   Promise.resolve(loadConvs({preserveScroll:true}))
    .catch(error=>console.warn('KURO chat list refresh after message update failed:',error));
  }
}
const realtimeSeenEventIds=new Set();
function handleRealtimeEvent(raw){
  let event;try{event=JSON.parse(raw.data)}catch(error){console.warn('Realtime event parse failed',error);return}
  if(!event||typeof event!=='object')return;
  const eventId=String(event.eventId||'');
  if(eventId){if(realtimeSeenEventIds.has(eventId))return;realtimeSeenEventIds.add(eventId);if(realtimeSeenEventIds.size>2048)realtimeSeenEventIds.delete(realtimeSeenEventIds.values().next().value)}
  if(event.type==='pong'){eventsLastPongAt=Date.now();return}
  if(event.type==='post')insertRealtimePost(event.post);
  else if(event.type==='post_reply'||event.type==='post_comment'||event.type==='comment_reaction'){
    if($('#view-thread').classList.contains('active')&&String(tid||'')===String(event.postId||''))loadThread({silent:true,preserveScroll:true});
  }else if(event.type==='post_reaction')applyRealtimePostReaction(event);
  else if(event.type==='profile_updated'){
    const changedId=String(event.userId||''),changedHandle=String(event.handle||'').replace(/^@/,'').toLowerCase();
    supabaseProfileCache.clear();
    supabaseProfileRequests.clear();
    const active=activeSyncView();
    const viewingChangedProfile=$('#view-profile').classList.contains('active')&&(
      String(viewHandle||'').replace(/^@/,'').toLowerCase()===changedHandle||
      (!viewHandle&&ME&&String(ME.id)===changedId)
    );
    if(viewingChangedProfile)loadProfile({preserveScroll:true}).catch(error=>console.warn('Realtime profile refresh failed:',error));
    if(active==='home')loadFeed().catch(error=>console.warn('Realtime author profile refresh failed:',error));
    else if(active==='chat'){
      loadConvs({preserveScroll:true}).catch(error=>console.warn('Realtime chat profile refresh failed:',error));
      if(conv&&!conv.group)loadMsgs({silent:true}).catch(error=>console.warn('Realtime direct-message profile refresh failed:',error));
    }
  }else if(event.type==='notification'){
    appendRealtimeNotification(event.notification);
    
  }else if(event.type==='read_receipt')applyRealtimeChatRead(event);
  else if(event.type==='message_update')applyRealtimeChatMessageUpdate(event);
  else if(event.type==='message')appendRealtimeChatMessage(event);
  else if(event.type==='call_signal')handleKuroCallSignal(event);
  else if(event.type==='group_invite'){
    const button=$('#groupinvites');if(button)button.textContent='招待 ●';
  }
  else if(event.type==='group_pins'){
    if(conv&&conv.group&&String(conv.id)===String(event.groupId))loadMsgs({silent:true}).catch(error=>console.warn('固定メッセージ更新失敗',error));
  }
  else if(event.type==='group_membership'){
    loadConvs({preserveScroll:true}).catch(error=>console.warn('グループ一覧の更新に失敗しました',error));
    const selectedGroupId=conv&&conv.group?String(conv.id):'';
    if(selectedGroupId&&selectedGroupId===String(event.groupId)){
      API.groupInfo(selectedGroupId).then(info=>{
        if(!conv||String(conv.id)!==selectedGroupId)return;
        conv={...conv,name:info.name||conv.name,avatar:info.avatar||'',description:info.description||'',muted:!!info.muted,members:Array.isArray(info.members)?info.members:conv.members||[],participants:info.participants||[]};
        $('#chname').textContent=conv.name;$('#chav').replaceChildren(av(conv.name,44,conv.avatar));
        syncChatHeader();
        loadMsgs({silent:true}).catch(error=>console.warn('グループメッセージの更新に失敗しました',error));
      }).catch(error=>{
        if(conv&&String(conv.id)===selectedGroupId){
          clearSelectedConversation();
          $('#view-chat').classList.remove('convopen');
        }
      });
    }
  }else if(event.type==='group_removed'){
    if(conv&&String(conv.id)===String(event.groupId)){clearSelectedConversation();$('#view-chat').classList.remove('convopen');toast('グループから削除されました')}
    loadConvs({preserveScroll:true}).catch(error=>console.warn('グループ一覧の更新に失敗しました',error));
  }else if(event.type==='community_presence'){
    if($('#view-community').classList.contains('active')&&String(C.cid||'')===String(event.communityId||'')){
      loadMembers({silent:true}).catch(error=>console.warn('コミュニティオンライン状態の更新に失敗しました',error));
    }
  }else if(event.type==='community_message'){
    appendRealtimeCommunityMessage(event);
    const systemType=String(event.message&&event.message.systemEvent&&event.message.systemEvent.type||'');
    if(String(C.cid||'')===String(event.communityId||'')&&['member_role_changed','role_updated','role_deleted','role_created','owner_transferred','member_removed','member_banned','member_left','member_joined','member_added'].includes(systemType)){
      loadMembers({silent:true}).catch(error=>console.warn('コミュニティメンバー情報のイベント更新に失敗しました',error));
    }
  }
}
let es=null,eventsRetryTimer=null,eventsHeartbeatTimer=null,eventsLastPongAt=0,eventsRetryDelay=1000,eventsManuallyStopped=false;
function scheduleEventsReconnect(){
  if(eventsManuallyStopped||!REMOTE||!token||!ME||eventsRetryTimer)return;
  eventsRetryTimer=setTimeout(()=>{eventsRetryTimer=null;startEvents()},eventsRetryDelay);
  eventsRetryDelay=Math.min(eventsRetryDelay*2,30000);
}
function stopEvents(){
  eventsManuallyStopped=true;clearTimeout(eventsRetryTimer);eventsRetryTimer=null;
  if(eventsHeartbeatTimer){clearInterval(eventsHeartbeatTimer);eventsHeartbeatTimer=null}
  const socket=es;es=null;if(socket){socket.onclose=null;try{socket.close()}catch(_){}}
}
function realtimeSocketBaseCandidates(){
  const candidates=[];
  try{
    const apiUrl=new URL(API_BASE,window.location.href);
    apiUrl.protocol=apiUrl.protocol==='https:'?'wss:':'ws:';
    apiUrl.search='';apiUrl.hash='';
    const primary=apiUrl.origin+apiUrl.pathname.replace(/\/+$/,'');
    if(primary)candidates.push(primary);
    // kuro2 is a routed hostname; retry through the canonical Worker custom domain
    // if the route-level WebSocket handshake fails before it opens.
    if(apiUrl.hostname.toLowerCase()==='kuro2.cc.cd'){
      apiUrl.hostname='api.kurosns.cc.cd';
      const fallback=apiUrl.origin+apiUrl.pathname.replace(/\/+$/,'');
      if(fallback&&!candidates.includes(fallback))candidates.push(fallback);
    }
  }catch(_){}
  return candidates.length?candidates:[String(API_BASE||'/api')];
}
let eventsSocketBaseIndex=0;
let eventsStarting=false;
async function startEvents(){
  if(!REMOTE||es||eventsStarting||!token||!ME||eventsManuallyStopped)return;
  if(eventsRetryTimer){clearTimeout(eventsRetryTimer);eventsRetryTimer=null;}
  eventsStarting=true;
  try{
    // WebSocket接続前にSupabase SDKから最新セッションを取得し、期限切れトークンを使わない。
    if(supabaseAuth){
      const {data,error}=await supabaseAuth.auth.getSession();
      if(error)throw error;
      if(data&&data.session&&data.session.access_token)storeAuthSession(data.session);
      else return;
    }
    if(!token||!ME||eventsManuallyStopped||es)return;
    const socketBases=realtimeSocketBaseCandidates();
    const socketBaseIndex=eventsSocketBaseIndex%socketBases.length;
    const socketBase=socketBases[socketBaseIndex];
    let socketOpened=false;
    const socket=new WebSocket(socketBase+'/realtime/user:'+encodeURIComponent(ME.id),['kuro-sns','bearer.'+token]);es=socket;
    socket.onopen=()=>{
      socketOpened=true;eventsSocketBaseIndex=socketBaseIndex;
      if(eventsRetryTimer){clearTimeout(eventsRetryTimer);eventsRetryTimer=null;}
      eventsRetryDelay=1000;eventsLastPongAt=Date.now();
      if(eventsHeartbeatTimer)clearInterval(eventsHeartbeatTimer);
      eventsHeartbeatTimer=window.setInterval(()=>{
        if(es!==socket||socket.readyState!==WebSocket.OPEN)return;
        if(Date.now()-eventsLastPongAt>60000){try{socket.close()}catch(_){};return}
        try{socket.send(JSON.stringify({type:'ping'}))}catch(_){try{socket.close()}catch(__){}}
      },25000);
      syncNewNotifications().catch(error=>console.warn('Realtime notification catch-up failed:',error));
      syncActiveData({force:true,reason:'realtime-connected'}).catch(error=>console.warn('Realtime reconnect sync failed:',error));
    };
    socket.onmessage=handleRealtimeEvent;
    socket.onclose=event=>{
      if(es===socket)es=null;
      if(eventsHeartbeatTimer){clearInterval(eventsHeartbeatTimer);eventsHeartbeatTimer=null}
      if(!socketOpened&&socketBases.length>1){
        eventsSocketBaseIndex=(socketBaseIndex+1)%socketBases.length;
        console.warn('Realtime WebSocket handshake failed; switching API host',{
          host:new URL(socketBase).host,code:event.code
        });
      }else eventsSocketBaseIndex=socketBaseIndex;
      scheduleEventsReconnect();
    };
    socket.onerror=()=>{
      console.warn('Realtime WebSocket error',{host:new URL(socketBase).host});
      try{socket.close()}catch(_){}
    };
  }catch(error){console.warn('Realtime connection failed',error);es=null;scheduleEventsReconnect()}
  finally{eventsStarting=false}
}
function resumeRealtime(){
  if(document.visibilityState==='hidden'||navigator.onLine===false)return;
  if(realtimeConnected()){
    if(eventsRetryTimer){clearTimeout(eventsRetryTimer);eventsRetryTimer=null;}
    syncNewNotifications().catch(error=>console.warn('Realtime notification catch-up failed:',error));
    syncActiveData({reason:'realtime-connected'}).catch(error=>console.warn('Realtime resume catch-up failed:',error));
    return;
  }
  if(!es||es.readyState===WebSocket.CLOSED){
    if(eventsRetryTimer){clearTimeout(eventsRetryTimer);eventsRetryTimer=null;}
    es=null;eventsRetryDelay=1000;startEvents();
  }
}
addEventListener('online',resumeRealtime);
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible')resumeRealtime();
});


window.Kuro={refresh:refreshAll,get api(){return API},get me(){return ME},get remote(){return REMOTE},getDiagnostics:getKuroDiagnostics,openProfile:handle=>{viewHandle=handle===ME?.handle?null:handle;go('profile')},setReplyParent:id=>{replyParentId=id?String(id):null;const input=$('#rtext');if(input)input.placeholder=replyParentId?'この返信に返信しています':'返信を投稿'}};
addEventListener('storage',e=>{if(e.key===KEY){invalidateDBCache();refreshAll()}});

/* ---------- ホーム ---------- */
const ta=$('#composer'),pb=$('#postbtn');let pimg='',pvideoFile=null,pvideoPreviewUrl='',feed={q:'',tag:'',cursor:null,tab:'latest'};
const composeFab=$('#compose-fab'),composeModal=$('#compose-modal'),composeModalBody=$('#compose-modal-body');
const composerElement=ta.closest('.composer'),composerHomeParent=composerElement.parentNode,composerHomeNextSibling=composerElement.nextSibling;
let composeReturnFocus=null;
/* KURO SNS lazy feature: posts.openComposerModal */
/* KURO SNS lazy feature: posts.closeComposerModal */
composeFab.addEventListener('click',openComposerModal);
$('#compose-close').addEventListener('click',closeComposerModal);
composeModal.addEventListener('click',event=>{if(event.target===composeModal)closeComposerModal()});
/* KURO SNS lazy feature: home.upd */
/* KURO SNS lazy feature: posts.clearVideoAttachment */
/* KURO SNS lazy feature: posts.renderComposerVideoPreview */
/* KURO SNS lazy feature: posts.setImg */
/* KURO SNS lazy feature: posts.setVideoFile */
ta.addEventListener('input',()=>{upd();scheduleHashtagSuggestions()});
const hashtagSuggest=$('#hashtag-suggest');
let hashtagSuggestItems=[],hashtagSuggestActive=0,hashtagSuggestToken=null,hashtagSuggestTimer=0,hashtagSuggestRequest=0;
/* KURO SNS lazy feature: posts.hideHashtagSuggestions */
/* KURO SNS lazy feature: posts.hashtagTokenAtCaret */
const DEFAULT_HASHTAG_SUGGESTIONS=['ゲーム','日常','写真','音楽','雑談'];
/* KURO SNS lazy feature: posts.renderHashtagSuggestions */
/* KURO SNS lazy feature: posts.insertHashtagSuggestion */
/* KURO SNS lazy feature: posts.scheduleHashtagSuggestions */

ta.addEventListener('keydown',e=>{
 if(!hashtagSuggest.hidden&&hashtagSuggestItems.length&&(e.key==='ArrowDown'||e.key==='ArrowUp')){
  e.preventDefault();hashtagSuggestActive=(hashtagSuggestActive+(e.key==='ArrowDown'?1:-1)+hashtagSuggestItems.length)%hashtagSuggestItems.length;
  [...hashtagSuggest.querySelectorAll('[role="option"]')].forEach((item,index)=>item.setAttribute('aria-selected',String(index===hashtagSuggestActive)));
  return;
 }
 if(!hashtagSuggest.hidden&&e.key==='Enter'&&!e.ctrlKey&&!e.metaKey){
  const item=hashtagSuggestItems[hashtagSuggestActive];if(item){e.preventDefault();insertHashtagSuggestion(item.tag);return}
 }
 if(e.key==='Escape'&&!hashtagSuggest.hidden){e.preventDefault();hideHashtagSuggestions();return}
 if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();pb.click()}
});
document.addEventListener('click',event=>{if(!event.target.closest('.composer'))hideHashtagSuggestions()});
$('#imgbtn').onclick=async()=>{try{const file=await pick();if(!file)return;if(!KuroUploadMime(file).startsWith('image/'))throw new Error('画像ファイルを選択してください');setImg(await API.upload(file))}catch(error){toast(error.message||'画像を添付できませんでした')}};
$('#videobtn').onclick=()=>{const input=$('#video-file');input.value='';input.onchange=()=>{const file=input.files&&input.files[0];if(!file)return;const mime=String(file.type||'').toLowerCase();if(!['video/mp4','video/webm','video/quicktime'].includes(mime)){toast('動画はMP4・WebM・MOVに対応しています');return}if(file.size>50*1024*1024){toast('動画は50MB以下にしてください');return}setVideoFile(file)};input.click()};
pb.onclick=async()=>{
  const text=ta.value.trim(),image=pimg,videoFile=pvideoFile;if(!text&&!image&&!videoFile)return;
  pb.disabled=true;pb.textContent=videoFile?'動画をアップロード中…':'投稿中…';pb.setAttribute('aria-busy','true');
  ta.disabled=true;$('#imgbtn').disabled=true;$('#videobtn').disabled=true;
  try{
    let media=[];if(videoFile){const uploaded=await API.uploadVideo(videoFile);media=[uploaded];pb.textContent='投稿を保存中…'}
    const created=await API.createPost({text,img:image,media});
    ta.value='';setImg('');clearVideoAttachment(false);renderComposerVideoPreview();toast('投稿しました');closeComposerModal();
    if(created&&created.id)insertRealtimePost(created);else await loadFeed();
    $('#feed').scrollTop=0;
    loadTrends().catch(error=>console.warn('トレンド更新に失敗しました',error));
  }catch(error){toast(error.message||'投稿できませんでした。入力内容は保持されています')}
  finally{ta.disabled=false;$('#imgbtn').disabled=false;$('#videobtn').disabled=false;pb.removeAttribute('aria-busy');pb.textContent='投稿';upd()}
};
const openUnifiedSearchFromHome=()=>{const query=String($('#q').value||'').trim();openKuroSearch(query,query.startsWith('#')?'hashtags':'posts')};
$('#q').readOnly=true;$('#q').setAttribute('aria-label','KURO SNS統合検索を開く');$('#q').addEventListener('focus',openUnifiedSearchFromHome);
$('#advanced-search').onclick=openUnifiedSearchFromHome;
$('#more').onclick=()=>loadFeed(false);
/* KURO SNS lazy feature: home.feedPostTimestamp */
/* KURO SNS lazy feature: home.feedPostEngagement */
/* KURO SNS lazy feature: home.sortFeedItems */
/* KURO SNS lazy feature: home.feedEmptyMessage */
function createBoundedLruMap(maxEntries){
  const limit=Math.max(1,Number(maxEntries)||1),cache=new Map();
  cache.get=function(key){
    if(!Map.prototype.has.call(this,key))return undefined;
    const value=Map.prototype.get.call(this,key);
    Map.prototype.delete.call(this,key);Map.prototype.set.call(this,key,value);
    return value;
  };
  cache.set=function(key,value){
    Map.prototype.delete.call(this,key);Map.prototype.set.call(this,key,value);
    while(this.size>limit){const oldest=this.keys().next().value;Map.prototype.delete.call(this,oldest)}
    return this;
  };
  return cache;
}
const feedViewCache=createBoundedLruMap(12);
let feedFollowingIds=new Set();
/* KURO SNS lazy feature: home.feedCacheKey */
/* KURO SNS lazy feature: home.renderCachedFeed */
let feedRequestId=0,feedMoreBusy=false;
/* KURO SNS lazy feature: home.loadFeed */


/* KURO SNS lazy feature: home.refreshSavedCollectionControls */
/* KURO SNS lazy feature: posts.openSavedCollections */
/* KURO SNS lazy feature: posts.openPostCollectionDialog */
/* ---------- ストーリー ---------- */
let storyList=[], storyGroup=[], storyIndex=0,storyLoadRequestId=0,storySeenIds=new Set();
/* KURO SNS lazy feature: home.storySeenStorageKey */
/* KURO SNS lazy feature: home.storySeenKey */
/* KURO SNS lazy feature: home.loadStorySeenIds */
/* KURO SNS lazy feature: home.saveStorySeenIds */
/* KURO SNS lazy feature: home.markStorySeen */
/* KURO SNS lazy feature: home.loadStories */
/* KURO SNS lazy feature: home.latestStoryItem */
/* KURO SNS lazy feature: home.addStoryBubble */
/* KURO SNS lazy feature: home.renderStories */
/* KURO SNS lazy feature: home.openStoryComposer */
/* KURO SNS lazy feature: home.openStoryGroup */
/* KURO SNS lazy feature: home.renderStoryViewer */
/* KURO SNS lazy feature: home.sendStoryReply */
$('#storyreactions').onclick=async event=>{
  const button=event.target.closest('button[data-emoji]'),story=storyGroup[storyIndex];
  if(!button||!story||String(story.uid)===String(ME.id))return;
  button.disabled=true;
  const replyDraft=$('#storyreplytext').value;
  try{const updated=await API.reactStory(story.id,button.dataset.emoji);story.reactions=updated.reactions||{};renderStoryViewer();$('#storyreplytext').value=replyDraft}
  catch(error){toast(error.message||'リアクションできませんでした')}
  finally{button.disabled=false}
};
$('#storyreplysend').onclick=sendStoryReply;
$('#storyreplytext').addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();sendStoryReply()}});
/* KURO SNS lazy feature: home.closeStoryViewer */
$('#storyclose').onclick=closeStoryViewer;
$('#storyviewer').addEventListener('click',e=>{
  const expanded=$('#storycontent .story-caption.expanded');
  if(expanded&&!e.target.closest('.story-caption')){expanded.classList.remove('expanded');expanded.setAttribute('aria-expanded','false');expanded.setAttribute('aria-label','ストーリーの文章を展開');return}
  if(e.target===$('#storyviewer'))closeStoryViewer();
});
$('#storyviewer .story-stage').addEventListener('click',e=>{
  const expanded=$('#storycontent .story-caption.expanded');
  if(expanded&&!e.target.closest('.story-caption')){expanded.classList.remove('expanded');expanded.setAttribute('aria-expanded','false');expanded.setAttribute('aria-label','ストーリーの文章を展開')}
});
$('#storyprev').onclick=()=>{if(storyIndex>0){storyIndex--;renderStoryViewer()}};
$('#storynext').onclick=()=>{if(storyIndex<storyGroup.length-1){storyIndex++;renderStoryViewer()}else closeStoryViewer()};
$('#storydelete').onclick=async()=>{
  const button=$('#storydelete'),s=storyGroup[storyIndex];
  if(!s||String(s.uid)!==String(ME.id)||button.disabled)return;
  button.disabled=true;
  try{
    if(!await ask('このストーリーを削除しますか？',false))return;
    await API.deleteStory(s.id);
    storyList=storyList.filter(x=>String(x.id)!==String(s.id));
    storyGroup=storyGroup.filter(x=>String(x.id)!==String(s.id));
    if(!storyGroup.length){closeStoryViewer()}else{storyIndex=Math.min(storyIndex,storyGroup.length-1);renderStoryViewer()}
    renderStories();toast('ストーリーを削除しました');
  }catch(error){toast(error.message||'ストーリーを削除できませんでした')}
  finally{button.disabled=false}
};

let tid=null,lastView='home',viewHandle=null,replyParentId=null;
let workspaceReturnView='home',workspaceNavRoute='home',workspacePageSequence=0;
/* KURO SNS lazy feature: posts.openPostEditor */
/* KURO SNS lazy feature: posts.openPostSafetyMenu */
/* KURO SNS lazy feature: home.postMediaList */
/* KURO SNS lazy feature: home.quotePreviewCard */
/* KURO SNS lazy feature: posts.openQuoteComposer */
/* KURO SNS lazy feature: home.syncPostLikeState */
/* KURO SNS lazy feature: home.syncPostRepostState */
/* KURO SNS lazy feature: home.syncSavedPostState */
/* KURO SNS lazy feature: home.postEl */
/* KURO SNS lazy feature: posts.openThread */

/* KURO SNS lazy feature: posts.openInlineThread */
/* KURO SNS lazy feature: posts.loadInlineThread */
/* KURO SNS lazy feature: home.openUser */
/* KURO SNS lazy feature: posts.renderReplyBranches */
let threadLoadRequestId=0;
/* KURO SNS lazy feature: posts.loadThread */
$('#tback').onclick=()=>go(lastView);
$('#rtext').addEventListener('input',e=>{$('#rbtn').disabled=!e.target.value.trim()});
$('#rbtn').onclick=async()=>{const t=$('#rtext'),text=t.value.trim();if(!text||!tid)return;t.value='';$('#rbtn').disabled=true;const parent=replyParentId||tid;try{await API.createPost({text,parent});replyParentId=null;t.placeholder='返信を投稿';await loadThread()}finally{$('#rbtn').disabled=!t.value.trim()}};
let savedCollectionFilter='';
$$('#feedtabs button').forEach((b,i)=>{b.setAttribute('role','tab');b.setAttribute('aria-selected',String(i===0));b.tabIndex=i===0?0:-1;b.addEventListener('click',async()=>{if(IS_GUEST&&(i===2||i===3)){showLoginPrompt();return}$('#feedtabs button').forEach(x=>{const active=x===b;x.classList.toggle('on',active);x.setAttribute('aria-selected',String(active));x.tabIndex=active?0:-1});feed.tab=['latest','popular','following','saved'][i];await refreshSavedCollectionControls();await loadFeed()})});
$('#saved-collection-filter').addEventListener('change',()=>{savedCollectionFilter=$('#saved-collection-filter').value;loadFeed()});
$('#saved-collections-manage').onclick=()=>openSavedCollections();
const FEED_DENSITY_KEY='kuro-feed-density-v1';let compactFeed=false;
try{compactFeed=localStorage.getItem(FEED_DENSITY_KEY)==='compact'}catch(_){}
/* KURO SNS lazy feature: home.applyFeedDensity */
$('#feed-density').onclick=()=>{compactFeed=!compactFeed;try{localStorage.setItem(FEED_DENSITY_KEY,compactFeed?'compact':'standard')}catch(_){}applyFeedDensity()};
applyFeedDensity();
let trendsRequestId=0,usersRequestId=0,discoverDataPromise=null,discoverDataCache=null,discoverDataCacheAt=0;
/* [2026-12-15] 高速化: おすすめ分析（最大22回のAPI）は5分キャッシュ。フォロー/興味変更時はforceで取り直す */
/* KURO SNS lazy feature: home.getDiscoverDataShared */
/* KURO SNS lazy feature: home.loadTrends */
/* KURO SNS lazy feature: home.loadUsers */

let discoverMode='recommended',discoverSnapshot=null;
const DISCOVER_PREFS_KEY='kuro-sns-discover-interests-v1';
/* KURO SNS lazy feature: home.readDiscoverPrefs */
/* KURO SNS lazy feature: home.writeDiscoverPrefs */
/* KURO SNS lazy feature: home.getDiscoverData */
/* KURO SNS lazy feature: home.saveDiscoverInterests */
/* KURO SNS lazy feature: home.discoverCard */
/* KURO SNS lazy feature: home.renderDiscover */
let discoverRenderRequestId=0;
/* KURO SNS lazy feature: home.loadDiscover */
$('#discover-tabs').addEventListener('click',e=>{
  const button=e.target.closest('button[data-discover-mode]');if(!button)return;
  discoverMode=button.dataset.discoverMode;renderDiscover(discoverSnapshot||{users:[],interestOptions:[],selectedInterests:[]});
});


/* ---------- ダイアログ部品 ---------- */
const fld=(t,el)=>{const l=h('label');l.append(t,el);return l};
const inp=(v,max,ph)=>{const i=h('input');i.value=v||'';i.maxLength=max;if(ph)i.placeholder=ph;return i};
const bx=(t,cls,fn)=>{const b=h('button','btn'+(cls?' '+cls:''),t);b.type='button';b.onclick=fn;return b};
const row=(...k)=>{const d=h('div');d.style.cssText='display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end';d.append(...k);return d};
const sec=t=>h('div','dsec',t);
function openWorkspacePage(title,build){
  const active=$('.view.active');
  if(active&&active.id!=='view-workspace')workspaceReturnView=active.id.slice(5);
  if(!workspaceReturnView)workspaceReturnView='home';
  workspaceNavRoute=workspaceReturnView==='profile-edit'?'profile':workspaceReturnView==='thread'?(lastView||'home'):workspaceReturnView;
  const pageId=++workspacePageSequence,returnView=workspaceReturnView;
  const content=$('#workspace-content');
  content.classList.remove('relationship-workspace');
  $('#workspace-title').textContent=title;
  $('#workspace-description').textContent='';
  content.replaceChildren();
  go('workspace',true);
  const close=()=>{
    if(pageId!==workspacePageSequence)return;
    workspacePageSequence++;
    content.replaceChildren();
    content.classList.remove('relationship-workspace');
    go(returnView,true);
  };
  $('#workspace-back').onclick=close;
  try{build(content,close)}
  catch(error){close();throw error}
}
function dlg(title,build,wide,keepModal=false){
  if(wide&&!keepModal){openWorkspacePage(title,build);return}
  const m=$('#dlg'),b=$('#dbox');b.innerHTML='';b.style.width=wide?'min(520px,94vw)':'';b.appendChild(h('h2',null,title));build(b,()=>{m.hidden=true});m.hidden=false
}
$('#dlg').addEventListener('mousedown',e=>{if(e.target.id==='dlg')e.target.hidden=true});
window.KuroSNSReportContent=async function(type,targetId,label='コンテンツ'){
 if(!ME||!targetId){toast('通報対象を確認できません');return}
 if(!new Set(['post','comment','story','dm','group_message','community_message','user']).has(String(type))){toast('通報対象の種類が正しくありません');return}
 dlg(label+'を通報',(box,close)=>{
  const reason=h('select');reason.className='field';
  ['スパム','嫌がらせ・いじめ','不適切な内容','なりすまし','詐欺・なりすまし誘導','個人情報','権利侵害','その他'].forEach(value=>{const option=h('option',null,value);option.value=value;reason.appendChild(option)});
  const details=h('textarea','tool-textarea');details.rows=3;details.maxLength=1000;details.placeholder='詳細（任意・1000文字まで）';
  const submit=bx('通報する','danger',async()=>{submit.disabled=true;try{await API.reportContent(type,String(targetId),reason.value,details.value.trim());close();toast('通報を受け付けました。ご協力ありがとうございます。')}catch(error){toast(error.message||'通報を送信できませんでした')}finally{submit.disabled=false}});
  box.append(fld('通報理由',reason),fld('詳細（任意）',details),row(bx('キャンセル','ghost',close),submit));
 },false,true);
};

/* ---------- コミュニティ ---------- */
let C={list:[],available:[],cid:null,chs:[],chid:null,mem:[],mq:''};
let communityListRequestId=0,channelListRequestId=0,memberListRequestId=0,communityMessageRequestId=0,communitySearchRequestId=0,communitySendBusy=false;
const cur=()=>C.list.find(x=>String(x.id)===String(C.cid));
const isAdmin=c=>!!c&&((typeof ME!=='undefined'&&ME&&ME.superAdmin)||c.role==='owner'||c.role==='admin'||c.role==='moderator'||['manageChannels','manageMembers','moderateMessages'].some(permission=>typeof hasCommunityPermission==='function'&&hasCommunityPermission(c,permission)));
const canManageCommunity=c=>!!c&&((typeof ME!=='undefined'&&ME&&ME.superAdmin)||c.role==='owner'||c.role==='admin'); // [2026-12-15] スーパー管理者は全コミュニティを管理可
const canAccessCommunitySettings=c=>!!c&&(canManageCommunity(c)||['manageChannels','manageMembers','manageInvites','moderateMessages'].some(permission=>hasCommunityPermission(c,permission)));
const RL={owner:'オーナー',admin:'管理者',moderator:'モデレーター',member:'メンバー'},RK={owner:4,admin:3,moderator:2,member:1};
const communityRoleCache=createBoundedLruMap(500),communityRoleSyncAt=createBoundedLruMap(500);
const COMMUNITY_ROLE_FALLBACK_COLORS={owner:'#d97706',admin:'#dc2626',moderator:'#2563eb'};
/* KURO SNS lazy feature: community.resolveCommunityRole */
/* KURO SNS lazy feature: community.communityRoleBadgeData */
/* KURO SNS lazy feature: community.hydrateCommunityMembers */
/* KURO SNS lazy feature: community.appendCommunityRoleBadge */
/* KURO SNS lazy feature: community.updateCommunityComposer */
/* KURO SNS lazy feature: community.loadComms */
/* KURO SNS lazy feature: community.renderRail */
/* KURO SNS lazy feature: community.loadChs */
/* KURO SNS lazy feature: community.loadMembers */
/* KURO SNS lazy feature: community.renderMembers */
$('#mq').addEventListener('input',e=>{C.mq=e.target.value.trim();renderMembers()});
function closeCommunityMembers(){
  const pane=$('#members'),toggle=$('#mtoggle');
  if(!pane||!toggle)return;
  pane.classList.remove('show');
  pane.classList.add('closed');
  toggle.setAttribute('aria-expanded','false');
}
function openCommunityMembers(){
  const pane=$('#members'),toggle=$('#mtoggle');
  if(!pane||!toggle||!$('#view-community').classList.contains('active'))return;
  pane.classList.remove('closed');
  pane.classList.add('show');
  toggle.setAttribute('aria-expanded','true');
}
closeCommunityMembers();
$('#mtoggle').setAttribute('aria-controls','members');
$('#mtoggle').onclick=()=>{
  const pane=$('#members');
  if(pane.classList.contains('closed')||window.getComputedStyle(pane).display==='none')openCommunityMembers();
  else closeCommunityMembers();
};
$('#community-members-close').onclick=event=>{event.preventDefault();event.stopPropagation();closeCommunityMembers()};
document.addEventListener('click',event=>{
  const pane=$('#members'),target=event.target;
  if(!pane||pane.classList.contains('closed')||!$('#view-community').classList.contains('active'))return;
  if(pane.contains(target)||(target instanceof Element&&target.closest('#mtoggle')))return;
  closeCommunityMembers();
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!$('#members').classList.contains('closed')&&$('#view-community').classList.contains('active'))closeCommunityMembers();
});

let communityReplyTarget=null;
/* KURO SNS lazy feature: community.clearCommunityReply */
/* KURO SNS lazy feature: community.setCommunityReply */
$('#communityreplycancel').onclick=clearCommunityReply;
/* KURO SNS lazy feature: community.closeCommunityMessageMenu */
/* KURO SNS lazy feature: community.openCommunityMessageMenu */
document.addEventListener('click',event=>{const menu=$('#communitymessagemenu');if(menu&&!menu.hidden&&!menu.contains(event.target)&&!event.target.closest('.cm'))closeCommunityMessageMenu()});
document.addEventListener('keydown',event=>{if(event.key==='Escape')closeCommunityMessageMenu()});
/* KURO SNS lazy feature: community.highlightCommunityMentions */
/* KURO SNS lazy feature: community.jumpToCommunityMessage */
/* KURO SNS lazy feature: community.appendCommunityReactions */
/* KURO SNS lazy feature: community.appendCommunityMedia */
/* KURO SNS lazy feature: community.appendCommunityPoll */
/* KURO SNS lazy feature: community.appendCommunityEvent */
/* KURO SNS lazy feature: community.msgEl */
const communityMessageSeenIds=createBoundedLruMap(160);
let communityMessageDisplayCount=100,communityMessageDisplayStart=0,communityMessageDisplayKey='',communityLastMessageKey='',communityLastMessageSignature='',communityMessagesCache=[],communityMessageNext=null,communityOlderBusy=false;
function renderCommunityMessageWindow(messages,ch,previousLastReadAt=0,previousUnreadCount=0,box=$('#cmsgs')){
  const list=Array.isArray(messages)?messages:[];
  const limit=Math.max(20,Number(communityMessageDisplayCount)||100);
  const draw=()=>{
    const maxStart=Math.max(0,list.length-limit);
    communityMessageDisplayStart=Math.max(0,Math.min(maxStart,Number(communityMessageDisplayStart)||0));
    const start=communityMessageDisplayStart,end=Math.min(list.length,start+limit);
    box.replaceChildren();
    if(!list.length)box.appendChild(h('div','community-empty','#'+(ch&&ch.name||'チャンネル')+' の最初のメッセージを送ってみましょう。'));
    if(start>0||communityMessageNext){
      const older=h('button','community-history-more',start>0?'さらに過去のメッセージを表示':'過去のメッセージを読み込む');
      older.type='button';
      older.onclick=()=>{
        if(start>0){communityMessageDisplayStart=Math.max(0,start-80);draw();box.scrollTop=0}
        else loadChMsgs({older:true,preserveScroll:true});
      };
      box.appendChild(older);

    }
    let unreadMarkerAdded=false;
    for(let index=start;index<end;index++){
      const message=list[index];
      if(!unreadMarkerAdded&&previousLastReadAt>0&&previousUnreadCount>0&&!message.mine&&Number(message.ts)>previousLastReadAt){
        box.appendChild(h('div','unread-divider','未読メッセージ'));unreadMarkerAdded=true;
      }
      box.appendChild(msgEl(message,ch));
    }
    if(end<list.length){
      const newer=h('button','community-history-more','新しいメッセージを表示');
      newer.type='button';
      newer.onclick=()=>{communityMessageDisplayStart=Math.min(maxStart,start+80);draw();box.scrollTop=box.scrollHeight};
      box.appendChild(newer);
    }
  };
  draw();
}
const channelMessagesCache=createBoundedLruMap(6); /* [2026-12-15] チャンネル別メッセージキャッシュ（切替時に即表示） */
/* KURO SNS lazy feature: community.communityMessageMentionsMe */
/* KURO SNS lazy feature: community.notifyCommunityMessageUpdates */

/* [2026-12-15] 高速化: 署名と描画を切り出し、キャッシュ即表示に使う */
/* KURO SNS lazy feature: community.communityMessageSignature */
/* KURO SNS lazy feature: community.renderCommunityMessageList */
/* KURO SNS lazy feature: community.loadChMsgs */
$('#cq').readOnly=true;$('#cq').setAttribute('aria-label','KURO SNS統合検索でメッセージを探す');$('#cq').addEventListener('focus',()=>openKuroSearch(String($('#cq').value||'').trim(),'messages'));
async function runSearch(){
  const requestId=++communitySearchRequestId,q=$('#cq').value.trim(),community=cur(),box=$('#cmsgs');if(!community)return;if(!q)return loadChMsgs();
  const communityId=community.id;box.innerHTML='';box.appendChild(h('div','hint','検索中…'));
  try{const list=await API.searchComm(communityId,q);if(requestId!==communitySearchRequestId||String(C.cid)!==String(communityId)||$('#cq').value.trim()!==q)return;box.innerHTML='';box.appendChild(h('div','sect','「'+q+'」の検索結果 — '+list.length+'件'));
    list.map(normalizeCommunityMessage).forEach(message=>{const b=h('button','cm sres'),w=h('div'),name=h('div','nm');b.type='button';w.style.cssText='flex:1;min-width:0';name.append(h('b',null,message.name),h('span',null,'#'+message.channel+' ・ '+ago(message.ts)));w.append(name,h('div','tx',message.text||'[画像]'));b.append(av(message.name,40,message.avatar),w);b.onclick=()=>{$('#view-community').classList.add('chopen');$('#cq').value='';C.chid=message.chid;loadChs().catch(error=>toast(error.message||'チャンネルを開けませんでした'))};box.appendChild(b)});
    if(!list.length)box.appendChild(h('div','hint','見つかりませんでした'));
  }catch(error){if(requestId===communitySearchRequestId&&String(C.cid)===String(communityId)){box.innerHTML='';box.appendChild(h('div','community-empty','検索できませんでした。'));toast(error.message||'検索に失敗しました')}}
}
async function openForwardDialog(message,source){
  if(!message)return;
  try{
    const [conversationResult,communityResult]=await Promise.allSettled([API.convs(),API.communities()]);
    if(conversationResult.status==='rejected'&&communityResult.status==='rejected')throw conversationResult.reason||communityResult.reason;
    const conversations=conversationResult.status==='fulfilled'&&Array.isArray(conversationResult.value)?conversationResult.value:[];
    const communityResponse=communityResult.status==='fulfilled'?communityResult.value:[];
    const communities=Array.isArray(communityResponse)?communityResponse:(communityResponse&&Array.isArray(communityResponse.items)?communityResponse.items:[]);
    const recentStorageKey='kuro-sns-forward-recents-v1';
    const readRecents=()=>{
      try{const value=JSON.parse(localStorage.getItem(recentStorageKey)||'[]');return Array.isArray(value)?value.filter(item=>typeof item==='string').slice(0,20):[]}
      catch(_){return []}
    };
    const state={
      recentKeys:readRecents(),
      conversations,
      communities,
      channels:new Map(),
      channelsAll:new Set(),
      expanded:new Set(),
      selected:new Map(),
      filter:'all',
      query:'',
      visibleCount:10,
      stage:'select',
      results:new Map(),
      busy:false
    };
    const chatTargets=conversations.filter(item=>item&&item.id).map((item,index)=>{
      const group=!!item.group;
      const name=String(item.name||item.displayName||item.title||(group?'グループチャット':'チャット'));
      return {key:'chat:'+String(item.id),type:'chat',id:String(item.id),name,detail:group?'グループチャット':'個人チャット',group,order:index};
    });
    const communityTargets=communities.filter(item=>item&&item.id).map((item,index)=>{
      const name=String(item.name||'コミュニティ');
      return {key:'community:'+String(item.id),type:'community',id:String(item.id),name,detail:'コミュニティ',order:index,iconImage:item.iconImage||item.avatar||''};
    });
    const allTargets=chatTargets.concat(communityTargets);
    const recentRank=()=>new Map(state.recentKeys.map((key,index)=>[key,index]));
    const sortTargets=items=>{
      const rank=recentRank();
      return items.slice().sort((a,b)=>{
        const ar=rank.has(a.key)?rank.get(a.key):1000+a.order;
        const br=rank.has(b.key)?rank.get(b.key):1000+b.order;
        return ar-br;
      });
    };
    const recordRecent=target=>{
      const key=target.type==='channel'?'community:'+String(target.communityId):target.key;
      state.recentKeys=[key,...state.recentKeys.filter(item=>item!==key)].slice(0,20);
      try{localStorage.setItem(recentStorageKey,JSON.stringify(state.recentKeys))}catch(_){}
    };
    dlg('メッセージを転送',(box,close)=>{
      const modal=$('#dlg'),mobile=!!(document.body&&document.body.classList.contains('kuro-mobile-app'));
      const closeDialog=close;
      let dialogTitle=null;
      let forwardDialogOpen=true;
      let closeOnBackdrop=()=>{},closeOnEscape=()=>{};
      const closeForward=()=>{
        if(!forwardDialogOpen)return;
        forwardDialogOpen=false;
        modal.removeEventListener('mousedown',closeOnBackdrop);
        document.removeEventListener('keydown',closeOnEscape);
        if(mobile){modal.style.alignItems='';modal.style.padding=''}
        box.style.width='';box.style.maxWidth='';box.style.boxSizing='';box.style.padding='';
        if(dialogTitle){dialogTitle.style.fontSize='';dialogTitle.style.margin='';}
        box.style.borderRadius='';box.style.margin='';box.style.paddingBottom='';
        box.style.maxHeight='';box.style.overflowY='';
        closeDialog();
      };
      closeOnBackdrop=event=>{if(event.target===modal)closeForward()};
      closeOnEscape=event=>{if(event.key==='Escape'&&!modal.hidden)closeForward()};
      modal.addEventListener('mousedown',closeOnBackdrop);
      document.addEventListener('keydown',closeOnEscape);
      box.style.width=mobile?'100%':'min(500px,94vw)';
      box.style.maxWidth=mobile?'100%':'min(500px,94vw)';
      box.style.boxSizing='border-box';
      box.style.padding=mobile?'14px 14px 12px':'16px';
      box.style.maxHeight=mobile?'82dvh':'min(74dvh,680px)';
      box.style.overflowY='auto';
      dialogTitle=box.querySelector('h2');
      if(dialogTitle){dialogTitle.style.fontSize='17px';dialogTitle.style.margin='0 0 2px';}
      if(mobile){modal.style.alignItems='flex-end';modal.style.padding='0';box.style.borderRadius='20px 20px 0 0';box.style.margin='0';box.style.paddingBottom='max(22px, env(safe-area-inset-bottom))'}
      const panel=h('div','forward-dialog');
      const selectionScreen=h('div','forward-selection-screen');
      const searchInput=h('input','tool-field');
      searchInput.type='search';
      searchInput.placeholder='チャット・グループ・コミュニティを検索';
      searchInput.setAttribute('aria-label','転送先を検索');
      searchInput.style.width='100%';
      searchInput.style.boxSizing='border-box';
      const filterBar=h('div','forward-filter-bar');
      filterBar.style.display='flex';filterBar.style.gap='6px';filterBar.style.flexWrap='wrap';filterBar.style.margin='6px 0';
      const listTitle=h('div','forward-list-title','最近の転送先');
      listTitle.style.fontWeight='700';listTitle.style.margin='10px 0 6px';
      const list=h('div','forward-target-list');
      list.style.display='flex';list.style.flexDirection='column';list.style.gap='6px';
      const moreButton=bx('さらに表示','ghost',()=>{
        state.visibleCount+=20;
        renderList();
      });
      moreButton.style.width='100%';
      const selectedBar=h('div','forward-selected-bar');
      selectedBar.style.marginTop='4px';
      const selectionFooter=h('div','forward-selection-footer');
      const confirmScreen=h('div','forward-confirm-screen');
      const confirmList=h('div','forward-confirm-list');
      const preview=h('div','community-settings-note');
      preview.textContent=String(message.text||message.event&&message.event.title||message.poll&&message.poll.question||(message.sticker?'スタンプ':'メディア')).slice(0,240);
      const resultScreen=h('div','forward-result-screen');
      const resultSummary=h('div','forward-result-summary');
      const resultList=h('div','forward-result-list');
      const resultActions=h('div','forward-result-actions');
      confirmScreen.hidden=true;resultScreen.hidden=true;
      selectionScreen.append(searchInput,filterBar,listTitle,list,moreButton,selectedBar,selectionFooter);
      confirmScreen.append(confirmList,fld('転送内容',preview));
      resultScreen.append(resultSummary,resultList,resultActions);
      panel.style.display='flex';panel.style.flexDirection='column';panel.style.gap='7px';
      list.style.maxHeight=mobile?'42dvh':'44vh';list.style.overflowY='auto';list.style.gap='0';
      list.style.borderTop='1px solid var(--line)';list.style.borderBottom='1px solid var(--line)';
      listTitle.style.fontSize='12px';listTitle.style.margin='5px 0 3px';
      searchInput.style.height='36px';searchInput.style.padding='0 10px';searchInput.style.fontSize='14px';
      moreButton.style.minHeight='32px';moreButton.style.padding='5px 10px';moreButton.style.fontSize='12px';moreButton.style.marginTop='4px';
      selectedBar.style.marginTop='4px';selectionFooter.style.marginTop='5px';
      confirmIntro.style.padding='0';confirmIntro.style.margin='0 0 6px';confirmIntro.style.fontSize='12px';
      preview.style.padding='8px 10px';preview.style.margin='4px 0';preview.style.fontSize='12px';
      resultSummary.style.fontSize='13px';resultSummary.style.margin='4px 0';
      panel.append(selectionScreen,confirmScreen,resultScreen);
      box.appendChild(panel);
      const filterButtons=new Map();
      [['all','すべて'],['chats','個人・グループ'],['communities','コミュニティ']].forEach(([value,label])=>{
        const button=bx(label,state.filter===value?'':'ghost',()=>{
          state.filter=value;state.visibleCount=10;renderList();
        });
        button.type='button';button.dataset.filter=value;
        button.style.minHeight='29px';button.style.padding='4px 10px';button.style.fontSize='12px';button.style.borderRadius='8px';
        filterBar.appendChild(button);filterButtons.set(value,button);
      });
      function makeTargetRow(target){
        const rowElement=h('label','forward-target-row');
        rowElement.style.display='flex';rowElement.style.flexDirection='row';rowElement.style.alignItems='center';rowElement.style.gap='8px';
        rowElement.style.width='100%';rowElement.style.minWidth='0';
        rowElement.style.minHeight='35px';rowElement.style.padding='4px 8px';rowElement.style.border='0';
        rowElement.style.borderBottom='1px solid var(--line)';rowElement.style.borderRadius='0';
        rowElement.style.cursor='pointer';rowElement.style.boxSizing='border-box';
        const check=h('input');check.type='checkbox';check.checked=state.selected.has(target.key);
        check.style.width='15px';check.style.height='15px';check.style.margin='0';check.style.flex='0 0 15px';
        check.dataset.forwardKey=target.key;check.setAttribute('aria-label',target.name+'を転送先に選択');
        check.onchange=()=>{
          if(check.checked)state.selected.set(target.key,target);
          else state.selected.delete(target.key);
          renderSelected();
        };
        const symbol=target.type==='channel'?'#':target.group?'👥':'👤';
        const avatar=h('span','forward-target-avatar',symbol);
        avatar.style.width='23px';avatar.style.height='23px';avatar.style.flex='0 0 23px';
        avatar.style.display='grid';avatar.style.placeItems='center';avatar.style.fontSize='13px';
        avatar.style.borderRadius=target.group?'7px':'50%';avatar.style.background='var(--surface-2,rgba(127,127,127,.12))';
        const copy=h('span','forward-target-copy');
        copy.style.display='flex';copy.style.flexDirection='row';copy.style.alignItems='center';copy.style.gap='8px';
        copy.style.minWidth='0';copy.style.flex='1';
        const name=h('strong',null,target.name);
        name.style.fontSize='13px';name.style.fontWeight='600';name.style.overflow='hidden';
        name.style.textOverflow='ellipsis';name.style.whiteSpace='nowrap';
        const detail=h('small','forward-target-detail',target.detail);
        detail.style.fontSize='11px';detail.style.color='var(--muted)';detail.style.marginLeft='auto';
        detail.style.whiteSpace='nowrap';detail.style.flex='0 0 auto';
        copy.append(name,detail);rowElement.append(check,avatar,copy);
        return rowElement;
      }
      function makeCommunityRow(target){
        const wrapper=h('div','forward-community-entry');
        const trigger=h('button','forward-community-expand');
        trigger.type='button';trigger.style.display='flex';trigger.style.alignItems='center';trigger.style.gap='8px';
        trigger.style.width='100%';trigger.style.minHeight='35px';trigger.style.padding='4px 8px';trigger.style.border='0';
        trigger.style.borderBottom='1px solid var(--line)';trigger.style.borderRadius='0';
        trigger.style.background='transparent';trigger.style.color='inherit';trigger.style.textAlign='left';
        const avatar=h('span','forward-community-avatar','◈');
        avatar.style.width='23px';avatar.style.height='23px';avatar.style.flex='0 0 23px';avatar.style.display='grid';
        avatar.style.placeItems='center';avatar.style.fontSize='13px';avatar.style.borderRadius='7px';
        avatar.style.background='var(--surface-2,rgba(127,127,127,.12))';
        const copy=h('span','forward-target-copy');
        copy.style.display='flex';copy.style.flexDirection='row';copy.style.alignItems='center';copy.style.gap='8px';
        copy.style.minWidth='0';copy.style.flex='1';
        const communityName=h('strong',null,target.name);
        communityName.style.fontSize='13px';communityName.style.fontWeight='600';communityName.style.minWidth='0';
        communityName.style.flex='1 1 auto';communityName.style.overflow='hidden';communityName.style.textOverflow='ellipsis';communityName.style.whiteSpace='nowrap';
        const communityDetail=h('small','forward-target-detail','コミュニティ');
        communityDetail.style.fontSize='11px';communityDetail.style.color='var(--muted)';communityDetail.style.marginLeft='auto';
        communityDetail.style.whiteSpace='nowrap';communityDetail.style.flex='0 0 auto';
        copy.append(communityName,communityDetail);
        const arrow=h('span','forward-community-arrow',state.expanded.has(target.id)?'⌄':'›');
        arrow.style.fontSize='16px';arrow.style.color='var(--muted)';arrow.style.marginLeft='3px';
        trigger.append(avatar,copy,arrow);
        trigger.setAttribute('aria-expanded',String(state.expanded.has(target.id)));
        trigger.onclick=async()=>{
          if(state.expanded.has(target.id)){state.expanded.delete(target.id);renderList();return}
          state.expanded.add(target.id);
          const cached=state.channels.get(target.id);
          if(!cached){
            state.channels.set(target.id,{loading:true,items:[],error:''});renderList();
            try{
              const response=await API.channels(target.id);
              const items=Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[]);
              state.channels.set(target.id,{loading:false,items,error:''});
            }catch(error){
              state.channels.set(target.id,{loading:false,items:[],error:error&&error.message||'チャンネルを読み込めませんでした'});
            }
          }
          renderList();
        };
        wrapper.appendChild(trigger);
        if(state.expanded.has(target.id)){
          const channelState=state.channels.get(target.id);
          const channelList=h('div','forward-channel-list');
          channelList.style.display='flex';channelList.style.flexDirection='column';channelList.style.gap='0';
          channelList.style.padding='0 0 0 22px';channelList.style.margin='0';
          channelList.style.borderLeft='1px solid var(--line)';
          if(!channelState||channelState.loading){
            const loadingNote=h('div','forward-note','チャンネルを読み込み中…');
            loadingNote.style.padding='6px 8px';loadingNote.style.fontSize='11px';loadingNote.style.color='var(--muted)';
            channelList.appendChild(loadingNote);
          }else if(channelState.error){
            const error=h('div','forward-note',channelState.error);
            error.style.padding='6px 8px';error.style.fontSize='11px';error.style.color='var(--muted)';
            const retry=bx('再読み込み','ghost',async()=>{
              state.channels.set(target.id,{loading:true,items:[],error:''});renderList();
              try{
                const response=await API.channels(target.id);
                const items=Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[]);
                state.channels.set(target.id,{loading:false,items,error:''});
              }catch(error){state.channels.set(target.id,{loading:false,items:[],error:error&&error.message||'チャンネルを読み込めませんでした'})}
              renderList();
            });
            channelList.append(error,retry);
          }else{
            const query=state.query.trim().toLocaleLowerCase();
            const communityMatchesQuery=!!query&&target.name.toLocaleLowerCase().includes(query);
            const channelQuery=communityMatchesQuery?'':query;
            const channels=channelState.items.filter(channel=>{
              if(!channel||!channel.id)return false;
              const label=String(channel.name||'チャンネル');
              return !channelQuery||label.toLocaleLowerCase().includes(channelQuery)||('#'+label).toLocaleLowerCase().includes(channelQuery);
            });
            if(!channels.length){
              const emptyChannels=h('div','forward-note','該当するチャンネルがありません');
              emptyChannels.style.padding='6px 8px';emptyChannels.style.fontSize='11px';emptyChannels.style.color='var(--muted)';
              channelList.appendChild(emptyChannels);
            }
            const channelLimit=state.channelsAll.has(target.id)?channels.length:20;
            channels.slice(0,channelLimit).forEach(channel=>{
              const channelName=String(channel.name||'チャンネル');
              const channelTarget={
                key:'channel:'+String(channel.id),type:'channel',id:String(channel.id),
                name:target.name+' / #'+channelName,detail:'コミュニティ · #'+channelName,
                communityId:target.id,communityName:target.name,order:0
              };
              channelList.appendChild(makeTargetRow(channelTarget));
            });
            if(channels.length>20&&!state.channelsAll.has(target.id)){
              const channelMore=bx('チャンネルをすべて表示','ghost',()=>{
                state.channelsAll.add(target.id);renderList();
              });
              channelList.appendChild(channelMore);
            }
          }
          wrapper.appendChild(channelList);
        }
        return wrapper;
      }
      function renderSelected(){
        selectedBar.innerHTML='';
        const selected=Array.from(state.selected.values());
        const heading=h('div','forward-selected-heading',selected.length?'選択中：'+selected.length+'件':'転送先が選択されていません');
        heading.style.fontWeight='700';heading.style.fontSize='12px';heading.style.marginBottom='4px';
        selectedBar.appendChild(heading);
        if(selected.length){
          const chips=h('div','forward-selected-chips');
          chips.style.display='flex';chips.style.flexWrap='wrap';chips.style.gap='4px';
          selected.forEach(target=>{
            const chip=h('button','forward-selected-chip',target.name+' ×');
            chip.type='button';chip.style.border='1px solid var(--line)';chip.style.borderRadius='999px';
            chip.style.padding='3px 7px';chip.style.fontSize='11px';chip.style.background='transparent';chip.style.color='inherit';
            chip.onclick=()=>{state.selected.delete(target.key);renderList();renderSelected()};
            chips.appendChild(chip);
          });
          selectedBar.appendChild(chips);
        }
        selectionFooter.innerHTML='';
        const actions=row(bx('キャンセル','ghost',closeForward),bx('選択した相手へ','',()=>{
          if(!state.selected.size)return;
          renderConfirm();state.stage='confirm';showStage();
        }));
        const nextButton=actions.lastElementChild;
        if(nextButton)nextButton.disabled=!state.selected.size;
        selectionFooter.appendChild(actions);
      }
      function renderList(){
        list.innerHTML='';
        for(const [value,button] of filterButtons){
          const active=state.filter===value;
          button.classList.toggle('ghost',!active);
          button.setAttribute('aria-pressed',String(active));
        }
        const query=state.query.trim().toLocaleLowerCase();
        const candidates=sortTargets(allTargets.filter(target=>{
          if(state.filter==='chats'&&target.type!=='chat')return false;
          if(state.filter==='communities'&&target.type!=='community')return false;
          if(!query)return true;
          if((target.name+' '+target.detail).toLocaleLowerCase().includes(query))return true;
          if(target.type==='community'){
            const loaded=state.channels.get(target.id);
            return !!(loaded&&Array.isArray(loaded.items)&&loaded.items.some(channel=>String(channel&&channel.name||'').toLocaleLowerCase().includes(query)));
          }
          return false;
        }));
        const limit=state.visibleCount;
        const visible=candidates.slice(0,limit);
        listTitle.textContent=query?'検索結果':(state.filter==='all'?'最近の転送先':state.filter==='chats'?'トーク':'コミュニティ');
        if(!visible.length){const emptyTargets=h('div','forward-note','該当する転送先がありません');emptyTargets.style.padding='10px';emptyTargets.style.fontSize='12px';emptyTargets.style.color='var(--muted)';list.appendChild(emptyTargets)}
        visible.forEach(target=>{
          if(target.type==='chat')list.appendChild(makeTargetRow(target));
          else list.appendChild(makeCommunityRow(target));
        });
        moreButton.hidden=candidates.length<=limit;
        moreButton.textContent='さらに20件表示（残り'+(candidates.length-limit)+'件）';
        renderSelected();
      }
      function renderConfirm(){
        confirmList.innerHTML='';
        Array.from(state.selected.values()).forEach(target=>{
          const item=h('div','forward-confirm-row');
          item.style.display='flex';item.style.alignItems='center';item.style.justifyContent='space-between';
          item.style.gap='6px';item.style.padding='4px 0';item.style.borderBottom='1px solid var(--line)';
          const targetName=h('span',null,target.name);targetName.style.fontSize='13px';item.appendChild(targetName);
          const remove=bx('削除','ghost',()=>{
            state.selected.delete(target.key);renderList();renderConfirm();
            if(!state.selected.size){state.stage='select';showStage()}
          });
          item.appendChild(remove);confirmList.appendChild(item);
        });
      }
      function showStage(){
        selectionScreen.hidden=state.stage!=='select';
        confirmScreen.hidden=state.stage!=='confirm';
        resultScreen.hidden=state.stage!=='results';
      }
      function renderResults(){
        resultSummary.textContent=state.results.size+'件中 '+Array.from(state.results.values()).filter(item=>item.ok).length+'件成功 · '+Array.from(state.results.values()).filter(item=>!item.ok).length+'件失敗';
        resultList.innerHTML='';
        Array.from(state.results.values()).forEach(item=>{
          const rowElement=h('div','forward-result-row');
          rowElement.style.display='flex';rowElement.style.justifyContent='space-between';rowElement.style.gap='8px';rowElement.style.padding='8px 0';
          const resultName=h('span',null,item.target.name);resultName.style.fontSize='12px';
          const resultStatus=h('small',item.ok?'forward-success':'error',item.ok?'送信済み':(item.error||'送信に失敗しました'));
          resultStatus.style.fontSize='11px';rowElement.append(resultName,resultStatus);
          resultList.appendChild(rowElement);
        });
        resultActions.innerHTML='';
        const failed=Array.from(state.results.values()).filter(item=>!item.ok);
        const retry=bx('失敗した相手だけ再試行','',()=>runBatch(failed.map(item=>item.target)));
        retry.disabled=state.busy||!failed.length;
        const done=bx('閉じる','ghost',closeForward);done.disabled=state.busy;
        const actionRow=row(retry,done);
        resultActions.appendChild(actionRow);
        if(state.busy)resultSummary.textContent='転送中… '+resultSummary.textContent;
      }
      async function refreshOpenDestinations(successfulTargets){
        const targetKeys=new Set(successfulTargets.map(target=>target.key));
        try{
          if(conv&&targetKeys.has('chat:'+String(conv.id))&&typeof loadMsgs==='function')await loadMsgs();
        }catch(error){console.warn('転送後のトーク表示更新に失敗しました',error)}
        try{
          if(C&&C.chid&&targetKeys.has('channel:'+String(C.chid))&&typeof loadChMsgs==='function')await loadChMsgs();
        }catch(error){console.warn('転送後のコミュニティ表示更新に失敗しました',error)}
      }
      async function runBatch(targets){
        const jobs=targets.filter(Boolean);
        if(!jobs.length||state.busy)return;
        state.busy=true;state.stage='results';renderResults();showStage();
        const media=Array.isArray(message.media)?message.media:(message.img?[{url:message.img,type:'image'}]:[]);
        const text=String(message.text||message.event&&message.event.title||message.poll&&message.poll.question||'');
        const payload={
          text,media,
          forwardedFrom:{name:message.name||'メンバー',messageId:String(message.id||''),source:source||'message'}
        };
        let cursor=0;
        const successful=[];
        const worker=async()=>{
          while(cursor<jobs.length){
            const target=jobs[cursor++];
            try{
              if(target.type==='chat')await API.sendMessage(target.id,payload);
              else if(target.type==='channel')await API.sendChMessage(target.id,payload);
              else throw new Error('転送先の種類が正しくありません');
              state.results.set(target.key,{target,ok:true,error:''});
              successful.push(target);recordRecent(target);
            }catch(error){
              state.results.set(target.key,{target,ok:false,error:String(error&&error.message||'送信に失敗しました')});
            }
          }
        };
        try{
          await Promise.all(Array.from({length:Math.min(4,jobs.length)},()=>worker()));
          if(successful.length)await refreshOpenDestinations(successful);
        }finally{
          state.busy=false;renderResults();showStage();
        }
      }
      searchInput.addEventListener('input',()=>{
        state.query=searchInput.value||'';state.visibleCount=state.query.trim()?20:10;renderList();
      });
      renderList();showStage();
      // footer actions are rendered inside each stage so their disabled states stay in sync.
      const backButton=bx('戻る','ghost',()=>{state.stage='select';showStage();renderSelected()});
      const sendButton=bx('転送する','',()=>runBatch(Array.from(state.selected.values())));
      const cancelButton=bx('キャンセル','ghost',closeForward);
      const confirmActions=row(cancelButton,backButton,sendButton);
      confirmScreen.appendChild(confirmActions);
      if(conversationResult.status==='rejected'||communityResult.status==='rejected'){
        const warning=h('small','forward-note','一部の転送先一覧を読み込めませんでした。');
        panel.insertBefore(warning,selectionScreen);
      }
    },false,true);
  }catch(error){
    console.error('転送先の読み込みに失敗しました',error);
    toast(error&&error.message||'転送先を読み込めませんでした');
  }
}

const pendingCommunitySends=new Map();
/* KURO SNS lazy feature: community.updateCommunityMessageCache */
/* KURO SNS lazy feature: community.renderCommunityMessageUpdate */
/* KURO SNS lazy feature: community.sendPendingCommunityMessage */
/* KURO SNS lazy feature: community.retryCommunityMessage */
/* KURO SNS lazy feature: community.cSend */
$('#cinput').addEventListener('input',()=>{autoGrowMessageInput($('#cinput'));updateCommunityComposer();void updateKuroMentionPicker($('#cinput'))}); /* [2026-12-15] 自動で高さ調整 */
$('#cinput').addEventListener('keydown',handleKuroMentionKeydown);
$('#csticker').onclick=()=>{if(C.chid&&!communitySendBusy)openKuroStickerPicker(sticker=>cSend({sticker}))};
$('#chsticker').onclick=()=>{if(conv)openKuroStickerPicker(sticker=>sendChat({sticker}))};
sub('#cform',async()=>{const input=$('#cinput'),text=input.value.trim();if(typeof window.KuroSNSSubmitCommunityComposerEdit==='function'&&await window.KuroSNSSubmitCommunityComposerEdit(text))return;if(!text||!C.chid||communitySendBusy)return;input.value='';autoGrowMessageInput(input);closeKuroMentionPicker();updateCommunityComposer();const sent=await cSend({text});if(!sent){input.value=text;autoGrowMessageInput(input);updateCommunityComposer()}});
$('#cimg').onclick=()=>{
  if(!C.chid||communitySendBusy)return;
  const input=h('input');input.type='file';input.multiple=true;input.accept='image/*,video/mp4,video/webm,video/quicktime';input.style.display='none';document.body.appendChild(input);
  input.onchange=async()=>{
    const files=Array.from(input.files||[]).slice(0,6);if(!files.length){input.remove();return}
    const attachments=[];
    try{
      for(const file of files){
        const mime=KuroUploadMime(file);
        if(!file.size||file.size>50*1024*1024)throw new Error('添付ファイルは1件50MB以下にしてください');
        if(mime.startsWith('video/')){
          const uploaded=await API.uploadVideo(file);attachments.push({...uploaded,name:file.name,mime});
        }else if(mime.startsWith('image/')){
          if(file.size>20*1024*1024)throw new Error('画像は1件20MB以下にしてください');
          const url=await API.upload(file);attachments.push({url,type:'image',name:file.name,mime});
        }else throw new Error('画像またはMP4・WebM・MOV動画を選択してください');
      }
      await cSend({media:attachments});toast(attachments.length+'件のメディアを送信しました');
    }catch(error){toast(error.message||'メディアを送信できませんでした')}
    finally{input.remove()}
  };
  input.click();
};

/* ---------- コミュニティの管理ダイアログ ---------- */
/* KURO SNS lazy feature: community.openCommunityCreateTools */
/* KURO SNS lazy feature: community.openCommunityAdminTools */
/* KURO SNS lazy feature: community.runDialogAction */
/* KURO SNS lazy feature: community.openJoinDlg */
const COMMUNITY_SETTINGS_KEY='kuro-community-settings-v1';
let communitySettingsMemory={};
const communityNotificationSettingsCache=new Map(),communityNotificationSettingsLoads=new Map();
/* KURO SNS lazy feature: community.loadCommunityNotificationSettings */
const COMMUNITY_PERMISSION_ITEMS=[
  {id:'manageChannels',label:'チャンネルの作成・編集'},
  {id:'manageMembers',label:'メンバーの管理'},
  {id:'manageInvites',label:'招待コードの管理'},
  {id:'moderateMessages',label:'メッセージの管理'},
  {id:'sendMessages',label:'メッセージの送信'},
  {id:'attachFiles',label:'画像・ファイルの添付'}
];
const COMMUNITY_ROLE_DEFAULTS={
  admin:{manageChannels:true,manageMembers:true,manageInvites:true,moderateMessages:true,sendMessages:true,attachFiles:true},
  moderator:{manageChannels:true,manageMembers:true,manageInvites:false,moderateMessages:true,sendMessages:true,attachFiles:true},
  member:{manageChannels:false,manageMembers:false,manageInvites:false,moderateMessages:false,sendMessages:true,attachFiles:true}
};
/* KURO SNS lazy feature: community.readCommunitySettings */
/* KURO SNS lazy feature: community.writeCommunitySettings */
/* KURO SNS lazy feature: community.recordCommunityAudit */
/* KURO SNS lazy feature: community.settingsHasCustomRoles */
/* KURO SNS lazy feature: community.getCommunityCustomRoles */
/* KURO SNS lazy feature: community.hasCommunityPermission */
/* KURO SNS lazy feature: community.canManageChannels */
/* KURO SNS lazy feature: community.openCommSettings */
$('#cheadbtn').onclick=openCommSettings;
/* KURO SNS lazy feature: community.openChSettings */
/* KURO SNS lazy feature: community.openMember */

/* ---------- 設定 ---------- */
/* KURO SNS lazy feature: settings.loadSettingsPage */


/* ---------- 画面別の管理機能 ---------- */
/* KURO SNS lazy feature: settings.openFeatureModal */

$('#draft-shortcut').onclick=()=>openFeatureModal('drafts');
$('#schedule-shortcut').onclick=()=>openFeatureModal('scheduled');
$('#poll-shortcut').onclick=()=>openFeatureModal('polls');
$('#comm-events-shortcut').onclick=()=>openCommunityCreateTools();
$('#comm-admin-features').onclick=()=>openCommunityAdminTools();
$('#comm-pins').onclick=async()=>{
  if(!C.chid)return;
  try{
    const response=await API.communityPins(C.chid),items=response&&response.items||[];
    dlg('ピン留めされたメッセージ',(box,close)=>{
      if(!items.length)box.appendChild(h('div','hint','固定されたメッセージはありません'));
      items.forEach(item=>{
        const button=h('button','community-pinned-row');button.type='button';
        button.append(h('b',null,item.name||'メンバー'),h('small',null,String(item.text||'[メディア]').slice(0,100)));
        button.onclick=()=>{close();jumpToCommunityMessage(item.id).catch(error=>toast(error.message||'メッセージを開けませんでした'))};
        box.appendChild(button);
      });
      box.appendChild(row(bx('閉じる','ghost',close)));
    },true);
  }catch(error){toast(error.message||'固定メッセージを読み込めませんでした')}
};
$('#comm-notif-mute').onclick=async()=>{
  const channel=C.chs.find(item=>String(item.id)===String(C.chid));if(!channel)return;
  const next=!channel.muted;
  try{await API.setChannelMuted(channel.id,next);channel.muted=next;updateCommunityNotificationButton($('#comm-notif-mute'),channel);toast(next?'このチャンネルの通知をOFFにしました':'このチャンネルの通知をONにしました')}
  catch(error){toast(error.message||'通知設定を変更できませんでした')}
};

/* ---------- トーク ---------- */
let conv=null,chatReplyTarget=null;
const ephemeralChatReplies=new Map();
/* KURO SNS lazy feature: chat.clearChatReply */
/* KURO SNS lazy feature: chat.setChatReply */
/* KURO SNS lazy feature: chat.chatEmptyState */
/* KURO SNS lazy feature: chat.appendChatSystemEventRow */
/* KURO SNS lazy feature: chat.setChatSelectionControls */
/* KURO SNS lazy feature: chat.clearSelectedConversation */
/* KURO SNS lazy feature: chat.buildGroupMemberPicker */
$('#chatreplycancel').onclick=clearChatReply;
/* KURO SNS lazy feature: chat.syncChatHeader */
/* KURO SNS lazy feature: chat.closeChatSettingsMenu */
/* KURO SNS lazy feature: chat.openChatSettingsMenu */
$('#chatsettings').onclick=()=>$('#chatsettingsmenu').hidden?openChatSettingsMenu():closeChatSettingsMenu();
document.addEventListener('click',event=>{
  const menu=$('#chatsettingsmenu'),button=$('#chatsettings');
  if(menu&&!menu.hidden&&!menu.contains(event.target)&&!button.contains(event.target))closeChatSettingsMenu();
});
document.addEventListener('keydown',event=>{if(event.key==='Escape')closeChatSettingsMenu()});

/* KURO SNS lazy feature: chat.updateConversationUnreadState */
/* KURO SNS lazy feature: chat.selectConv */
$('#chback').onclick=()=>$('#view-chat').classList.remove('convopen');
$('#commback').onclick=()=>$('#view-community').classList.remove('chopen');
let conversationListRequestId=0;
/* KURO SNS lazy feature: chat.loadConvs */
let kuroMentionPickerState=null,kuroMentionRequest=0;
/* KURO SNS lazy feature: chat.closeKuroMentionPicker */
/* KURO SNS lazy feature: chat.normalizeKuroMentionPeople */
/* KURO SNS lazy feature: chat.loadKuroMentionPeople */
/* KURO SNS lazy feature: chat.positionKuroMentionPicker */
/* KURO SNS lazy feature: chat.chooseKuroMention */
/* KURO SNS lazy feature: chat.renderKuroMentionPicker */
/* KURO SNS lazy feature: chat.updateKuroMentionPicker */
/* KURO SNS lazy feature: chat.handleKuroMentionKeydown */
document.addEventListener('pointerdown',event=>{
  const state=kuroMentionPickerState,picker=document.getElementById('kuro-mention-picker');
  if(state&&event.target!==state.input&&!(picker&&picker.contains(event.target)))closeKuroMentionPicker();
});
window.addEventListener('resize',positionKuroMentionPicker);
window.addEventListener('scroll',positionKuroMentionPicker,true);

/* KURO SNS lazy feature: chat.appendChatText */

const CHAT_REACTION_EMOJIS=['❤️','😂','😮','👍','🙏','🔥','👏','🥰','🎉','😢'];
/* KURO SNS lazy feature: chat.appendUrlPreview */
/* KURO SNS lazy feature: chat.appendChatMedia */
/* KURO SNS lazy feature: chat.toggleChatMessageReaction */
/* KURO SNS lazy feature: chat.appendChatReactions */
let chatMessageLoadId=0,chatMessageDisplayCount=100,lastChatMessageKey='',lastChatMessageSignature='',chatMessagesCache=[],chatMessageNext=null,chatOlderBusy=false;
let activeChatMenuMessage=null;
/* KURO SNS lazy feature: chat.closeChatMessageMenu */
/* KURO SNS lazy feature: chat.openProfileShareDialog */
/* KURO SNS lazy feature: chat.openChatMessageMenu */
document.addEventListener('click',event=>{const menu=$('#chatmessagemenu');if(menu&&!menu.hidden&&!menu.contains(event.target)&&!event.target.closest('.bubble'))closeChatMessageMenu()});
document.addEventListener('keydown',event=>{if(event.key==='Escape')closeChatMessageMenu()});
/* KURO SNS lazy feature: chat.openChatMessageEditor */
/* KURO SNS lazy feature: chat.loadMsgs */
let conversationSearchTimer=null;$('#convq').addEventListener('input',()=>{clearTimeout(conversationSearchTimer);conversationSearchTimer=setTimeout(loadConvs,180)});
$('#chatsearchtoggle').onclick=()=>openKuroSearch(String($('#msgsearch').value||'').trim(),'messages');
let messageSearchTimer=null;$('#msgsearch').addEventListener('input',()=>{clearTimeout(messageSearchTimer);messageSearchTimer=setTimeout(loadMsgs,180)});
$('#msgsearchclear').onclick=()=>{$('#msgsearch').value='';loadMsgs();$('#msgsearch').focus()};
$('#chatmutebtn').onclick=async()=>{
  if(!conv)return;
  const next=!conv.muted;
  try{
    if(typeof API.setConvMuted!=='function')throw new Error('ミュート設定はこの接続では利用できません');
    await API.setConvMuted(conv.id,next,!!conv.group);
    conv.muted=next;syncChatHeader();await loadConvs();await badges();
    toast(next?'このトークをミュートしました':'このトークのミュートを解除しました');
  }catch(error){toast(error.message||'ミュート設定を変更できませんでした')}
};
const pendingChatSends=new Map();
/* KURO SNS lazy feature: chat.createClientMessageId */
/* KURO SNS lazy feature: chat.updateChatMessageCache */
/* KURO SNS lazy feature: chat.renderChatMessageUpdate */
/* KURO SNS lazy feature: chat.sendPendingChatMessage */
/* KURO SNS lazy feature: chat.retryChatMessage */
/* KURO SNS lazy feature: chat.sendChat */
$('#newgroup').onclick=async()=>{
  try{
    const users=await API.followedUsers();
    dlg('グループチャットを作成',(box,close)=>{
      const name=inp('',40,'グループ名（任意）'),picker=buildGroupMemberPicker(users);
      let avatarUrl='';
      const preview=h('div','group-avatar-preview');
      const drawAvatar=()=>{preview.replaceChildren(av(name.value.trim()||'グループ',64,avatarUrl));};
      name.addEventListener('input',drawAvatar);drawAvatar();
      const chooseImage=bx('画像を設定','ghost',async()=>{
        try{const uploaded=await pickUpload();if(uploaded){avatarUrl=uploaded;drawAvatar()}}
        catch(error){toast(error.message||'グループ画像をアップロードできませんでした')}
      });
      const clearImage=bx('画像を削除','ghost',()=>{avatarUrl='';drawAvatar()});
      const create=bx('作成','',async()=>{
        const handles=picker.getHandles();if(!handles.length)return toast('参加メンバーを1人以上選んでください');
        await runDialogAction(create,'作成中…',async()=>{
          const group=await API.createGroupConv(name.value.trim(),handles,avatarUrl);
          close();await loadConvs();await selectConv(group);
          toast(REMOTE?'グループチャットを作成しました':'グループチャットを作成しました（この端末内のローカル保存です）');
        });
      });
      box.append(fld('グループ名',name),sec('グループ画像'),preview,row(chooseImage,clearImage),fld('メンバー検索',picker.search),picker.count,sec('参加メンバー'),picker.container,row(bx('キャンセル','ghost',close),create));
    },true);
  }catch(error){toast(error.message||'グループチャットを作成できませんでした')}
};
$('#chatgroupinfo').onclick=async()=>{
  if(!conv||!conv.group)return;
  const current=conv;
  try{
    let info=current,infoUnavailable=false;
    if(typeof API.groupInfo==='function'){
      try{info=await API.groupInfo(current.id)}
      catch(error){
        if(!REMOTE)throw error;
        info={...current,members:[]};infoUnavailable=true;
        console.warn('グループのメンバー情報APIはまだ利用できません:',error);
      }
    }
    let pinnedItems=[];
    if(!infoUnavailable&&typeof API.groupPins==='function'){
      try{const pinResponse=await API.groupPins(current.id);pinnedItems=Array.isArray(pinResponse.items)?pinResponse.items:[]}
      catch(error){console.warn('固定メッセージを取得できませんでした',error)}
    }
    const canAttemptRename=true; // Every active group member can change the group name.
    dlg('グループチャット設定',(box,close)=>{
      const intro=h('p','hint','参加メンバーは誰でも他のメンバーを追加・削除できます。');
      const name=inp(info.name||current.name,40,'グループ名');
      name.disabled=!canAttemptRename;
      const description=h('textarea','tool-field');description.maxLength=160;description.rows=3;description.placeholder='このグループについて';description.value=info.description||'';
      const nameSection=h('section','group-settings-section');
      nameSection.append(sec('グループ名'),fld('グループ名',name));
      let avatarUrl=String(info.avatar||current.avatar||''),avatarPreview=av(info.name||current.name,64,avatarUrl);
      const drawGroupAvatar=()=>avatarPreview.replaceChildren(av(name.value.trim()||info.name||current.name,64,avatarUrl));
      const avatarAction=bx('グループ画像を変更','ghost',async()=>{
        try{const uploaded=await pickUpload();if(uploaded){avatarUrl=uploaded;drawGroupAvatar()}}
        catch(error){toast(error.message||'グループ画像を変更できませんでした')}
      });
      const clearAvatar=bx('画像を削除','ghost',()=>{avatarUrl='';drawGroupAvatar()});
      name.addEventListener('input',drawGroupAvatar);
      nameSection.append(sec('グループ画像'),avatarPreview,row(avatarAction,clearAvatar),fld('グループの説明',description));
      if(infoUnavailable)nameSection.appendChild(h('div','hint','設定APIに接続できません。再読み込みしてからお試しください。'));
      else nameSection.appendChild(h('div','hint','グループ名は40文字以内、説明は160文字以内です。'));

      const membersSection=h('section','group-settings-section group-members-panel');
      const members=Array.isArray(info.members)?info.members:[];
      const memberHeading=h('div','group-members-heading');
      const memberTotal=h('span','group-members-total',members.length+'人');
      memberHeading.append(sec('参加メンバー'),memberTotal);
      const memberControls=h('div','group-members-controls');
      const memberSearch=inp('',80,'名前またはユーザーIDで検索');
      memberSearch.type='search';memberSearch.className='tool-field group-members-search';
      memberSearch.setAttribute('aria-label','グループメンバーを検索');
      const memberSearchLabel=fld('メンバーを検索',memberSearch);
      memberSearchLabel.className='group-members-search-label';
      const memberList=h('div','group-settings-members group-members-list');
      const addEditor=h('div','group-members-add-editor');addEditor.hidden=true;
      const memberInfoHint=infoUnavailable?h('div','hint','参加メンバー情報はAPIの更新後に表示されます。'):null;
      const refreshGroupSettings=async message=>{
        close();
        await loadConvs();
        if(conv&&String(conv.id)===String(current.id)){
          try{
            const latest=await API.groupInfo(current.id);
            conv={...conv,name:latest.name||conv.name,participants:latest.participants||[]};
            $('#chatgroupinfo').click();
          }catch(error){console.warn('グループメンバー情報の再取得に失敗しました',error)}
        }
        if(message)toast(message);
      };
      let memberEditMode=false;
      const paintGroupMembers=()=>{
        memberList.replaceChildren();
        const query=memberSearch.value.trim().toLocaleLowerCase();
        const filtered=members.filter(member=>{
          const searchable=((member.name||'')+' '+(member.handle||'')).toLocaleLowerCase();
          return !query||searchable.includes(query);
        });
        if(!filtered.length){
          memberList.appendChild(h('div','hint',members.length?'一致するメンバーがいません':'参加メンバー情報を取得できませんでした。'));
          return;
        }
        filtered.forEach(member=>{
          const item=h('div','group-settings-member group-member-row');
          const identity=h('div','group-settings-identity'),right=h('div','group-settings-role group-member-actions');
          item.appendChild(av(member.name||'ユーザー',44,member.avatar||''));
          identity.append(h('b',null,member.name||'ユーザー'));
          if(member.handle)identity.appendChild(h('small',null,'@'+member.handle));
          const isMe=String(member.id)===String(ME&&ME.id);
          const memberRole=String(member.role||'member');
          const memberRoleLabel=memberRole==='owner'?'オーナー':memberRole==='admin'?'管理者':'メンバー';
          right.appendChild(h('span',memberRole==='owner'?'owner':'',isMe?'あなた'+(memberRole==='owner'?' · オーナー':''):memberRoleLabel));
          if(memberEditMode&&!isMe&&!infoUnavailable){
            const remove=bx('削除','danger group-member-remove',async()=>{
              if(!await ask((member.name||'このユーザー')+'をグループから削除しますか？',false))return;
              await runDialogAction(remove,'削除中…',async()=>{
                await API.removeGroupMember(current.id,member.id);
                await refreshGroupSettings((member.name||'メンバー')+'をグループから削除しました');
              });
            });
            right.appendChild(remove);
          }
          item.append(identity,right);
          memberList.appendChild(item);
        });
      };
      memberSearch.addEventListener('input',paintGroupMembers);
      const editMembers=bx('編集','ghost',()=>{
        memberEditMode=!memberEditMode;
        editMembers.textContent=memberEditMode?'完了':'編集';
        if(addMemberButton)addMemberButton.hidden=!memberEditMode;
        paintGroupMembers();
      });
      let addMemberButton=null;
      if(!infoUnavailable){
        const add=bx('＋ 追加','',async()=>{
          add.disabled=true;
          try{
            const users=await API.followedUsers();
            const existingIds=new Set(members.map(member=>String(member.id)));
            const picker=buildGroupMemberPicker(users,new Set(),existingIds);
            const note=h('textarea','tool-field');
            note.maxLength=300;note.rows=2;note.placeholder='招待メッセージ（任意）';
            const closeAdd=()=>{
              addEditor.hidden=true;memberControls.hidden=false;memberSearchLabel.hidden=false;memberList.hidden=false;
            };
            const head=h('div','group-members-add-head');
            head.append(h('strong','group-members-add-title','追加するメンバーを選択'),bx('戻る','ghost',closeAdd));
            const help=h('p','group-members-add-help','フォロー中のユーザーから選択してください。複数人をまとめて選べます。');
            const actions=h('div','group-members-add-actions');
            const addSelected=bx('追加','',async()=>{
              const userIds=[...new Set(picker.getSelected().map(user=>String(user&&user.id||'')).filter(Boolean))];
              if(!userIds.length)return toast('メンバーを選択してください');
              if(!await ask('選択した'+userIds.length+'人を、このグループに追加しますか？',false))return;
              await runDialogAction(addSelected,'追加中…',async()=>{
                const result=await API.addGroupMembers(current.id,userIds);
                await refreshGroupSettings((result.added||[]).length+'人のメンバーを追加しました');
              });
            });
            const inviteSelected=bx('招待','ghost',async()=>{
              const handles=picker.getHandles();
              if(!handles.length)return toast('招待するメンバーを選択してください');
              if(!await ask('選択した'+handles.length+'人に、グループ招待をDMで送信しますか？',false))return;
              await runDialogAction(inviteSelected,'招待中…',async()=>{
                const result=await API.inviteGroupMembers(current.id,handles,note.value.trim());sendKuroPushNotificationsFromResponse(result);
                const count=(result.invited||[]).length;
                const skipped=(result.alreadyMember||[]).length+(result.alreadyInvited||[]).length+(result.notFollowing||[]).length;
                await refreshGroupSettings(count+'人にDMで招待を送りました'+(skipped?'（'+skipped+'人は対象外または招待済み）':''));
              });
            });
            addSelected.disabled=true;inviteSelected.disabled=true;
            picker.onChange(chosen=>{
              const hasSelection=chosen.length>0;
              addSelected.disabled=!hasSelection;inviteSelected.disabled=!hasSelection;
              addSelected.textContent='追加（'+chosen.length+'人）';
              inviteSelected.textContent='招待（'+chosen.length+'人）';
            });
            actions.append(addSelected,inviteSelected);
            addEditor.replaceChildren(head,help,fld('ユーザーを検索',picker.search),picker.count,picker.container,picker.selectedPreview,fld('招待メッセージ（任意）',note),actions);
            memberControls.hidden=true;memberSearchLabel.hidden=true;memberList.hidden=true;addEditor.hidden=false;
            picker.search.focus();
          }catch(error){toast(error.message||'追加できるメンバーを読み込めませんでした')}
          finally{add.disabled=false}
        });
        addMemberButton=add;
        addMemberButton.hidden=true;
        memberControls.append(editMembers,addMemberButton);
        // メンバー編集を開始したときだけ追加操作を表示する。
      }else{
        editMembers.disabled=true;
      }
      const memberActionHint=infoUnavailable
        ?h('div','hint','メンバー管理APIに接続できないため、追加・削除は現在利用できません。')
        :h('div','hint','追加はすぐに参加、招待は相手が承認してから参加となります。');
      paintGroupMembers();
      membersSection.appendChild(memberHeading);
      if(memberInfoHint)membersSection.appendChild(memberInfoHint);
      membersSection.append(memberControls,memberSearchLabel,memberList,memberActionHint,addEditor);
      const pinsSection=h('section','group-settings-section');
      pinsSection.append(sec('固定メッセージ'));
      if(pinnedItems.length){
        pinnedItems.forEach(pin=>{
          const item=h('div','group-settings-member'),identity=h('div','group-settings-identity'),right=h('div','group-settings-role');
          identity.append(h('b',null,pin.text||'画像メッセージ'),h('small',null,(pin.name||'ユーザー')+' · '+tm(pin.messageCreatedAt)));
          const removePin=bx('解除','ghost',async()=>runDialogAction(removePin,'解除中…',async()=>{
            await API.unpinGroupMessage(current.id,pin.id);
            await refreshGroupSettings('固定メッセージを解除しました');
          }));
          right.appendChild(removePin);item.append(identity,right);pinsSection.appendChild(item);
        });
      }else pinsSection.appendChild(h('div','hint','固定メッセージはありません。'));
      const notificationSection=h('section','group-settings-section');
      notificationSection.append(sec('通知設定'));
      const notificationRow=h('div','group-settings-notification');
      const notificationText=h('div','group-settings-notification-text');
      notificationText.append(h('b',null,'このグループの通知'));
      const mute=bx(current.muted?'ミュート解除':'ミュート','ghost',async()=>{
        const next=!current.muted;
        mute.disabled=true;
        try{
          await API.setConvMuted(current.id,next,true);
          current.muted=next;
          if(conv&&String(conv.id)===String(current.id))conv.muted=next;
          mute.textContent=next?'ミュート解除':'ミュート';
          $('#chatmutebtn').textContent=next?'ミュート中':'ミュート';
          $('#chatmutebtn').setAttribute('aria-pressed',String(next));
          await loadConvs({preserveScroll:true});
          toast(next?'グループをミュートしました':'グループのミュートを解除しました');
        }catch(error){toast(error.message||'通知設定を変更できませんでした')}
        finally{mute.disabled=false}
      });
      notificationRow.append(notificationText,mute);
      notificationSection.appendChild(notificationRow);

      const dangerSection=h('section','group-settings-section group-settings-danger');
      dangerSection.append(sec('グループから退出'));
      dangerSection.appendChild(h('p','hint','退出すると、このグループのメッセージを閲覧できなくなります。'));
      const leave=bx('グループから退出','danger',async()=>runDialogAction(leave,'退出中…',async()=>{
        if(!await ask('このグループから退出しますか？退出すると、このグループのメッセージを閲覧できなくなります。',false))return;
        await API.leaveGroupConv(current.id);
        close();clearSelectedConversation();$('#view-chat').classList.remove('convopen');await loadConvs();toast('グループから退出しました');
      }));
      dangerSection.appendChild(leave);

      const actions=[];
      if(canAttemptRename){
        const save=bx('変更を保存','',async()=>{
          if(!name.value.trim())return toast('グループ名を入力してください');
          if(name.value.trim()===(info.name||current.name)&&description.value.trim()===(info.description||'')&&avatarUrl===(info.avatar||current.avatar||''))return toast('変更はありません');
          await runDialogAction(save,'保存中…',async()=>{
            const patch={name:name.value.trim(),description:description.value.trim(),avatarUrl};
            const result=await API.updateGroupConv(current.id,patch);
            const updated={...current,name:patch.name,description:patch.description,avatar:result.avatar||avatarUrl};
            conv=updated;info.name=updated.name;info.description=updated.description;info.avatar=updated.avatar;
            $('#chname').textContent=updated.name;$('#chav').replaceChildren(av(updated.name,44,updated.avatar));
            await loadConvs();syncChatHeader();toast('グループ情報を更新しました');
            save.disabled=true;
          });
        });
        actions.push(save);
      }
      box.append(intro,nameSection,membersSection,pinsSection,notificationSection,dangerSection);
      if(actions.length)box.appendChild(row(...actions));
    },true);
  }catch(error){toast(error.message||'グループ設定を読み込めませんでした')}
};
$('#groupinvites').onclick=async()=>{
  const button=$('#groupinvites');button.disabled=true;
  try{
    const response=await API.groupInvites(),invites=Array.isArray(response.items)?response.items:[];
    dlg('グループへの招待',(box,close)=>{
      if(!invites.length)box.appendChild(h('div','hint','新しいグループ招待はありません。'));
      invites.forEach(invite=>{
        const card=h('section','group-settings-section'),identity=h('div','group-settings-member');
        identity.appendChild(av(invite.groupName||'グループ',44,invite.groupAvatar||''));
        const details=h('div','group-settings-identity');details.append(h('b',null,invite.groupName||'グループ'),h('small',null,(invite.inviterName||'ユーザー')+' さんからの招待'));
        identity.appendChild(details);card.appendChild(identity);
        const accept=bx('参加する','',async()=>runDialogAction(accept,'参加中…',async()=>{
          await API.respondGroupInvite(invite.id,'accept');close();await loadConvs();toast('グループに参加しました');
          const conversations=await API.convs(),group=conversations.find(item=>String(item.id)===String(invite.groupId));if(group)await selectConv(group);
        }));
        const decline=bx('辞退','ghost',async()=>runDialogAction(decline,'処理中…',async()=>{
          await API.respondGroupInvite(invite.id,'decline');close();toast('招待を辞退しました');
        }));
        card.appendChild(row(accept,decline));box.appendChild(card);
      });
    },true);
    button.textContent='招待'+(invites.length?' ('+invites.length+')':'');
  }catch(error){toast(error.message||'招待を読み込めませんでした')}
  finally{button.disabled=false}
};
$('#newconv').onclick=async()=>{
  const hd=await ask('相手のID(@は不要)');if(!hd)return;
  try{const c=await API.createConv(hd);if(!REMOTE)toast('ローカルモードのため、相手には届きません');selectConv(c)}
  catch(error){toast(error.message||'トークを開始できませんでした')}
};
$('#msg').addEventListener('input',()=>{autoGrowMessageInput($('#msg'));void updateKuroMentionPicker($('#msg'))}); /* [2026-12-15] 自動で高さ調整 */
$('#msg').addEventListener('keydown',handleKuroMentionKeydown);
sub('#chatform',async()=>{
  const input=$('#msg'),text=input.value.trim();if(!conv)return;
  if(typeof window.KuroSNSSubmitChatComposerEdit==='function'&&await window.KuroSNSSubmitChatComposerEdit(text))return;
  if(!text)return;
  input.value='';autoGrowMessageInput(input);closeKuroMentionPicker();
  try{await sendChat({text})}catch(error){input.value=text;autoGrowMessageInput(input);toast(error.message||'送信できませんでした')}
});
$('#chprofileshare').onclick=()=>{if(!conv)return toast('トークを選択してください');void openProfileShareDialog()};
$('#chimg').onclick=()=>{
  if(!conv)return;
  const input=$('#chat-attachment'),button=$('#chimg');input.value='';
  input.onchange=async()=>{
    const files=Array.from(input.files||[]).slice(0,6);if(!files.length)return;
    const attachments=[];
    button.disabled=true;button.setAttribute('aria-busy','true');button.title='添付ファイルを送信中…';
    try{
      for(const file of files){
        const mime=KuroUploadMime(file);
        if(!file.size||file.size>50*1024*1024)throw new Error('添付ファイルは1件50MB以下にしてください');
        if(mime.startsWith('video/')){
          const uploaded=await API.uploadVideo(file);
          attachments.push({...uploaded,name:file.name,mime});
        }else{
          const url=await API.upload(file);
          const type=mime.startsWith('image/')?'image':mime.startsWith('audio/')?'audio':'file';
          attachments.push({url,type,name:file.name,mime:KuroUploadMime(file)});
        }
      }
      await new Promise((resolve,reject)=>{
        const started=sendChat({media:attachments},{silent:true,onDelivery:result=>{
          if(result&&result.ok)resolve(result.message);
          else reject(result&&result.error||new Error('メッセージを保存できませんでした。再度お試しください'));
        }});
        if(!started)reject(new Error('トークを選択してから送信してください'));
      });
      toast(attachments.length+'件のファイルを送信しました');
    }catch(error){toast(error.message||'添付ファイルを送信できませんでした')}
    finally{input.value='';button.disabled=false;button.removeAttribute('aria-busy');button.title='ファイル・動画・音声を添付'}
  };
  input.click();
};

/* ---------- 通知 ---------- */

/* KURO SNS lazy feature: notifications.refreshFollowingFeedAfterFollowChange */
/* KURO SNS lazy feature: notifications.followAndPush */
/* KURO SNS lazy feature: notifications.kuroPushAccessToken */
const KURO_PUSH_FUNCTION_ENDPOINT=SUPABASE_PROXY_BASE+'/functions/v1/send-chat-push';
const KURO_PUSH_SUBSCRIPTIONS_ENDPOINT=SUPABASE_PROXY_BASE+'/rest/v1/push_subscriptions';
async function kuroPushPublicKey(){
  const response=await fetch(KURO_PUSH_FUNCTION_ENDPOINT,{
    method:'GET',credentials:'omit',cache:'no-store',
    headers:{'Accept':'application/json','apikey':String(KURO_CONFIG.supabaseAnonKey||'')}
  });
  const raw=await response.text();
  let data={};try{data=raw?JSON.parse(raw):{}}catch(_){}
  if(!response.ok||!data.publicKey){
    throw new Error(data.message||data.error&&data.error.message||'通知APIの公開鍵を取得できませんでした（HTTP '+response.status+'）。');
  }
  return String(data.publicKey);
}
/* KURO SNS lazy feature: notifications.kuroPushSubscriptionRequest */
// 変更: 呼び出しだけあって未定義だったため追加。サーバー応答に含まれるプッシュ通知指示を送る。
// 通知の失敗で送信自体を失敗扱いにしないよう、例外は投げない。
/* KURO SNS lazy feature: notifications.sendKuroPushNotificationsFromResponse */
// 変更: 英語の生エラー文をそのまま出さず、日本語の案内にする
function sendFailureToastMessage(error){
  const message=String(error&&error.message||'');
  return /[\u3040-\u30ff\u4e00-\u9fff]/.test(message)?message:'メッセージを送信できませんでした。通信状態を確認して再送信してください';
}
/* KURO SNS lazy feature: notifications.sendKuroPushEvent */
/* KURO SNS lazy feature: notifications.kuroPushDecodeKey */
function kuroPushSubscriptionUsesPublicKey(subscription,publicKey){
  try{
    const actualValue=subscription&&subscription.options&&subscription.options.applicationServerKey;
    if(!actualValue)return true;
    const actual=new Uint8Array(actualValue);
    const expected=kuroPushDecodeKey(publicKey);
    if(actual.length!==expected.length)return false;
    for(let index=0;index<expected.length;index++)if(actual[index]!==expected[index])return false;
    return true;
  }catch(_){return false}
}
async function refreshKuroPushStatus(){
  const controls=$('#kuro-push-controls');
  const enable=$('#kuro-push-enable');
  const settingsControls=$('#settings-push-controls');
  const settingsEnable=$('#settings-push-enable');
  if(!controls||!enable)return;

  const notificationSupported=typeof window.Notification==='function';
  const permission=notificationSupported?window.Notification.permission:'unsupported';
  const supported=!!(REMOTE&&supabaseAuth&&'serviceWorker'in navigator&&'PushManager'in window&&notificationSupported);
  const hideActions=()=>{
    document.documentElement.setAttribute('data-kuro-push-permission','granted');
    // The HTML containers have inline display:flex, so hidden alone is not enough.
    controls.hidden=true;
    controls.style.display='none';
    if(enable)enable.hidden=true;
    if(settingsControls){
      settingsControls.hidden=true;
      settingsControls.style.display='none';
    }
    if(settingsEnable)settingsEnable.hidden=true;
  };
  const showAction=(label,disabled=false)=>{
    document.documentElement.removeAttribute('data-kuro-push-permission');
    controls.hidden=false;
    controls.style.display='flex';
    enable.hidden=false;
    enable.disabled=disabled||!supported;
    enable.textContent=label;
    if(settingsControls){
      settingsControls.hidden=false;
      settingsControls.style.display='flex';
    }
    if(settingsEnable){
      settingsEnable.hidden=false;
      settingsEnable.disabled=disabled||!supported;
      settingsEnable.textContent=label;
    }
  };

  // Once browser notification permission is granted, hide both entry points.
  if(permission==='granted'){
    hideActions();
    return;
  }
  if(permission==='denied'){
    showAction('ブラウザ設定で通知を許可してください',true);
    return;
  }
  if(!supported){
    showAction('通知を許可',true);
    return;
  }
  showAction('通知を許可');
}
/* KURO SNS lazy feature: notifications.enableKuroPush */
$('#kuro-push-enable')?.addEventListener('click',enableKuroPush);
$('#settings-push-enable')?.addEventListener('click',enableKuroPush);

let notificationFilter='all';
const NOTIFICATION_FILTERS=[
  ['all','すべて'],['unread','未読'],['follow','フォロー'],['mention','メンション'],['reply','返信'],['like','いいね'],['dm','DM'],['community','コミュニティ'],['moderation','運営']
];
/* KURO SNS lazy feature: notifications.getNotificationKind */
/* KURO SNS lazy feature: notifications.markNotificationRead */
const chatNotificationReadJobs=new Map();
const chatNotificationReadTimers=new Map();
let chatNotificationSnapshotAt=0;
/* KURO SNS lazy feature: notifications.chatNotificationDetails */
/* KURO SNS lazy feature: notifications.notificationHasScopeId */
/* KURO SNS lazy feature: notifications.notificationBelongsToChat */
/* KURO SNS lazy feature: notifications.markChatNotificationsRead */
/* KURO SNS lazy feature: notifications.scheduleChatNotificationAutoRead */
let chatReadReceiptTimers=new Map(),communityReadReceiptTimers=new Map();
let chatReadRefreshTimer=null,communityReadRefreshTimer=null;
// [2026-12-15] read_receiptイベントを取りこぼしても既読表示が追いつくよう、
// 相手の新着・再接続時にサーバーの既読状態を静かに再取得する
/* KURO SNS lazy feature: notifications.scheduleChatReadStateRefresh */
/* KURO SNS lazy feature: notifications.scheduleCommunityReadStateRefresh */
/* KURO SNS lazy feature: notifications.scheduleChatReadReceipt */
/* KURO SNS lazy feature: notifications.scheduleCommunityReadReceipt */
let notificationLoadRequestId=0;
let notificationItemsById=new Map();
/* KURO SNS lazy feature: notifications.loadNotifs */
/* KURO SNS lazy feature: notifications.openNotificationConversation */
const notificationListElement=$('#nlist');
notificationListElement.addEventListener('click',event=>{
  const target=event.target instanceof Element?event.target:null;
  if(!target)return;
  const readButton=target.closest('button[data-notification-read]');
  if(readButton&&notificationListElement.contains(readButton)){
    event.preventDefault();
    event.stopPropagation();
    const item=notificationItemsById.get(String(readButton.dataset.notificationRead||''));
    if(item)void markNotificationRead(item,readButton);
    return;
  }
  const main=target.closest('.notif-main[data-notification-open]');
  if(!main||!notificationListElement.contains(main))return;
  const item=notificationItemsById.get(String(main.dataset.notificationOpen||''));
  if(!item)return;
  void (async()=>{
    const readOk=await markNotificationRead(item);
    if(item.conversationId){await openNotificationConversation(item);return;}
    if(item.postId)openThread(item.postId);
    else if(item.actorHandle)openUser(item.actorHandle);
    else if(item.handle)openUser(item.handle);
    return readOk;
  })().catch(error=>{
    console.error('通知を開けませんでした',error);
    toast(error.message||'通知を開けませんでした');
  });
});
let markingAllNotificationsRead=false;
$('#readall').onclick=async()=>{
  const button=$('#readall');
  if(markingAllNotificationsRead||!button||button.disabled)return;
  markingAllNotificationsRead=true;
  const originalLabel=button.textContent;
  button.disabled=true;
  button.textContent='処理中…';
  button.setAttribute('aria-busy','true');
  try{
    await API.readNotifs();
    const readAt=new Date().toISOString();
    const markCachedItemsRead=items=>(Array.isArray(items)?items:[]).forEach(item=>{
      if(item){item.read=true;item.read_at=item.read_at||readAt;item.readPending=false}
    });
    markCachedItemsRead(badgeNotificationCache);
    if(typeof notificationItemsById!=='undefined'&&notificationItemsById instanceof Map){
      markCachedItemsRead(Array.from(notificationItemsById.values()));
    }
    updateLocalBadges();
    try{
      await Promise.all([loadNotifs({preserveScroll:true}),badges(true)]);
    }catch(refreshError){
      console.warn('一斉既読後の通知再取得に失敗しました',refreshError);
    }
    toast('通知の既読状態を更新しました');
  }catch(error){
    console.error('一斉既読に失敗しました',error);
    toast(error.message||'通知を既読にできませんでした');
  }finally{
    markingAllNotificationsRead=false;
    button.textContent=originalLabel;
    button.removeAttribute('aria-busy');
    const knownItems=typeof notificationItemsById!=='undefined'&&notificationItemsById instanceof Map
      ?Array.from(notificationItemsById.values()):[];
    button.disabled=!knownItems.some(item=>item&&!item.read);
  }
};


/* ---------- プロフィール ---------- */
/* KURO SNS lazy feature: profile.showRelationships */
let ptab=0;
function paintMe(){
  $('#navav').replaceChildren(av(ME.name,44,ME.avatar));$('#myav').replaceChildren(av(ME.name,48,ME.avatar));
  $('#navname').textContent=IS_GUEST?'ゲスト':ME.name+(ME.superAdmin?' 👑最強権限':'');$('#navid').textContent=IS_GUEST?'閲覧中':'@'+ME.handle;
}

const PROFILE_EXTERNAL_ACCOUNT_TABLE='account_external_accounts';
const PROFILE_EXTERNAL_ACCOUNT_LIMIT=30;
const PROFILE_EXTERNAL_CATEGORY_ICONS={game:'🎮',social:'💬',streaming:'📺',other:'🔗'};
const PROFILE_EXTERNAL_CATEGORY_LABELS={game:'ゲーム',social:'SNS・ソーシャル',streaming:'配信',other:'その他'};
/* KURO SNS lazy feature: profile.safeProfileExternalUrl */
/* KURO SNS lazy feature: profile.renderPublicProfileExternalAccounts */
/* KURO SNS lazy feature: profile.mountProfileExternalAccountManager */
/* KURO SNS lazy feature: profile.loadPublicExternalAccounts */
let profileLoadId=0;
/* KURO SNS lazy feature: profile.loadProfile */
$$('#ptabs button').forEach((b,i)=>b.addEventListener('click',()=>{$$('#ptabs button').forEach(x=>{const active=x===b;x.classList.toggle('on',active);x.setAttribute('aria-selected',String(active));x.tabIndex=active?0:-1});ptab=i;$('#pbody').style.display=i===0?'':'none';$('#grid').style.display=i===1?'':'none';$('#profile-lists').style.display=i===2?'':'none'}));
let eav='',profileEditSnapshot=null,profileEditLeavePending=false;
/* KURO SNS lazy feature: profile.profileEditValues */
/* KURO SNS lazy feature: profile.profileEditHasChanges */
/* KURO SNS lazy feature: profile.paintProfileEditor */
/* KURO SNS lazy feature: profile.validateProfileEditUrls */
/* KURO SNS lazy feature: profile.saveProfileEdit */
['#ename','#ebio','#elink'].forEach(selector=>$(selector).addEventListener('input',paintProfileEditor));
$('#eavatar').onclick=async()=>{try{const url=await pickAvatarUpload();if(url){eav=url;paintProfileEditor();toast('Supabaseに写真をアップロードしました。保存すると反映されます')}}catch(error){toast(error.message||'写真を変更できませんでした')}};
$('#eavatar-clear').onclick=()=>{eav='';paintProfileEditor()};
$('#editbtn').onclick=()=>{
  eav=ME.avatar||'';
  $('#ename').value=ME.name||'';$('#ehandle').value=ME.handle||'';
  $('#ebio').value=ME.bio||'';$('#elink').value=ME.link||'';
  paintProfileEditor();profileEditSnapshot=JSON.stringify(profileEditValues());paintProfileEditor();
  go('profile-edit');
  mountProfileExternalAccountManager($('#eexternalaccounts'),ME.id,profileLoadId);
  $('#ename').focus();
};
$('#ecancel').onclick=()=>go('profile');
$('#profile-edit-back').onclick=()=>go('profile');
$('#esave-top').onclick=saveProfileEdit;
sub('#eform',saveProfileEdit);
window.addEventListener('beforeunload',event=>{if(profileEditHasChanges()){event.preventDefault();event.returnValue=''}});

$('#logoutbtn').onclick=async()=>{stopEvents();await API.logout();clearUserScopedRuntimeCaches();userScopedCacheOwnerId='';IS_GUEST=true;ME={...GUEST_PROFILE};closeComposerModal();enter()};

/* ---------- ログイン / 新規登録 / OAuth / 起動 ---------- */
let authMode='login';
function showAuthMode(mode='login'){
  authMode=mode;
  $('#auth-login-panel').hidden=mode!=='login';
  $('#auth-signup-panel').hidden=mode!=='signup';
  $('#auth-tab-login').classList.toggle('active',mode==='login');
  $('#auth-tab-signup').classList.toggle('active',mode==='signup');
  $('#auth-tab-login').setAttribute('aria-selected',String(mode==='login'));
  $('#auth-tab-signup').setAttribute('aria-selected',String(mode==='signup'));
}
$('#auth-tab-login').onclick=()=>showAuthMode('login');
$('#auth-tab-signup').onclick=()=>showAuthMode('signup');
$('#auth-to-signup').onclick=()=>showAuthMode('signup');
$('#auth-to-login').onclick=()=>showAuthMode('login');
function syncGuestChrome(){
  const entry=$('#guest-login-entry');if(entry)entry.hidden=!IS_GUEST;
  const composePrompt=$('#guest-compose-prompt');if(composePrompt)composePrompt.hidden=!IS_GUEST;
  const inlineComposer=$('#view-home .composer');if(inlineComposer)inlineComposer.hidden=IS_GUEST;
  const fab=$('#compose-fab');if(fab)fab.hidden=IS_GUEST||!$('#view-home').classList.contains('active');
  $$('#feedtabs button').forEach((button,index)=>{if(index===2||index===3){button.setAttribute('aria-disabled',String(IS_GUEST));button.title=IS_GUEST?'ログインすると利用できます':'';}});
}
function showLoginPrompt(){
  if(IS_GUEST&&!guestReturnRoute){
    const active=document.querySelector('.view.active');
    guestReturnRoute={view:active?String(active.id||'').replace(/^view-/,''):'home',handle:String(viewHandle||'')};
  }
  showAuthMode('login');
  const message=$('#auth-required-message');if(message)message.hidden=false;
  const continueButton=$('#auth-continue-guest');if(continueButton)continueButton.hidden=false;
  $('#login').hidden=false;
  if(REMOTE&&$('#lhandle'))$('#lhandle').focus();
}
function clearLoginPrompt(){
  const message=$('#auth-required-message');if(message)message.hidden=true;
  const continueButton=$('#auth-continue-guest');if(continueButton)continueButton.hidden=true;
}
function closeLoginPrompt(){
  if(!IS_GUEST)return;
  clearLoginPrompt();
  guestReturnRoute=null;
  $('#login').hidden=true;
}
const guestContinueButton=$('#auth-continue-guest');
if(guestContinueButton)guestContinueButton.onclick=closeLoginPrompt;


sub('#lform',async()=>{
  const identifier=$('#lhandle').value.trim(),password=$('#lpass').value;
  if(!identifier)return toast('ID・メールアドレス・ユーザーネームを入力してください');
  if(!password)return toast('パスワードを入力してください');
  try{IS_GUEST=false;ME=await API.login({identifier,password});clearLoginPrompt();enter()}
  catch(err){IS_GUEST=true;ME={...GUEST_PROFILE};syncGuestChrome();showLoginPrompt();console.error(err);toast('ログインに失敗しました: '+err.message)}
});
sub('#llocalform',async()=>{
  const identifier=$('#local-lidentifier').value.trim(),password=$('#local-lpass').value;
  if(!identifier)return toast('IDまたは名前を入力してください');
  if(!password||password.length<6)return toast('パスワードは6文字以上で入力してください');
  try{IS_GUEST=false;ME=await API.login({identifier,password});clearLoginPrompt();enter()}
  catch(err){IS_GUEST=true;ME={...GUEST_PROFILE};syncGuestChrome();showLoginPrompt();console.error(err);toast('ログインに失敗しました: '+err.message)}
});
sub('#signupform',async()=>{
  const username=$('#signup-username').value.trim();
  const email=$('#signup-email').value.trim().toLowerCase();
  const password=$('#signup-password').value;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)||email.length>254)return toast('有効なメールアドレスを入力してください');
  if(!/^[A-Za-z0-9_]{3,24}$/.test(username))return toast('ユーザーネームは半角英数字と_の3〜24文字で入力してください');
  if(password.length<8||password.length>72)return toast('パスワードは8〜72文字で入力してください');
  if(!REMOTE)return toast('サーバー接続が確認できないため、現在は新規登録できません');
  const button=$('#signupform [data-submit]');if(button)button.disabled=true;
  try{
    IS_GUEST=false;
    ME=await API.signup({username,email,password});clearLoginPrompt();enter();
    toast('KURO共通アカウントを作成しました');
  }catch(err){IS_GUEST=true;ME={...GUEST_PROFILE};syncGuestChrome();showLoginPrompt();console.error(err);toast('新規登録に失敗しました: '+err.message)}
  finally{if(button)button.disabled=false}
});
async function startOAuth(provider){
  if(!REMOTE||!supabaseAuth)return toast('Supabase認証の準備ができていません。設定と通信状態を確認してください');
  try{
    const {error}=await supabaseAuth.auth.signInWithOAuth({
      provider,
      options:{redirectTo:window.location.origin+window.location.pathname}
    });
    if(error)throw error;
  }catch(error){console.error(error);const providerLabel={google:'Google',apple:'Apple',discord:'Discord'}[provider]||provider;toast(providerLabel+'ログインに失敗しました: '+(error.message||'認証エラー'))}
}
const oauthLoginRoot=$('#login');
if(oauthLoginRoot){
  for(const button of Array.from(oauthLoginRoot.querySelectorAll('[data-oauth-provider]'))){
    button.addEventListener('click',()=>startOAuth(button.dataset.oauthProvider));
  }
}

let userScopedCacheOwnerId='';
function clearUserScopedRuntimeCaches(){
  feedViewCache.clear();navigationLoads.clear();feedFollowingIds.clear();
  if(typeof channelMessagesCache!=='undefined')channelMessagesCache.clear();
  communityMessageSeenIds.clear();communityMessagesCache=[];communityMessageNext=null;communityMessageDisplayKey='';communityMessageDisplayStart=0;
  communityRoleCache.clear();communityRoleSyncAt.clear();
  chatMessagesCache=[];chatMessageNext=null;lastChatMessageKey='';lastChatMessageSignature='';
  ephemeralChatReplies.clear();pendingChatSends.clear();conv=null;chatReplyTarget=null;
  window.dispatchEvent(new Event('kuro-sns-account-cache-clear'));
}
function enter(){
  const nextOwner=IS_GUEST?"":String(ME&&ME.id||'');
  if(userScopedCacheOwnerId&&nextOwner&&userScopedCacheOwnerId!==nextOwner)clearUserScopedRuntimeCaches();
  userScopedCacheOwnerId=nextOwner;
  eventsManuallyStopped=IS_GUEST;
  eventsRetryDelay=1000;
  clearLoginPrompt();
  $('#login').hidden=true;
  $('#compose-fab').hidden=IS_GUEST;
  if(IS_GUEST){feed.tab='latest';savedCollectionFilter='';}
  paintMe();
  syncGuestChrome();
  const pendingGuestReturn=guestReturnRoute;
  guestReturnRoute=null;
  go('home');
  syncGuestChrome();
  if(pendingGuestReturn&&pendingGuestReturn.view&&pendingGuestReturn.view!=='home'){
    if(pendingGuestReturn.view==='profile'&&pendingGuestReturn.handle)viewHandle=pendingGuestReturn.handle;
    go(pendingGuestReturn.view);
  }
  const chatParams=new URLSearchParams(window.location.search);
  const directChatTarget=chatParams.get('chat');
  if(directChatTarget){
    chatParams.delete('chat');
    const query=chatParams.toString();
    history.replaceState(history.state,'',window.location.pathname+(query?'?'+query:'')+window.location.hash);
  }
  void window.KuroSNSFeatures.load('home').then(()=>{
    if(!IS_GUEST){upd();startEvents();startLiveSync();}
    window.dispatchEvent(new Event('kuro-sns-ready'));
  }).catch(error=>console.error('KURO SNS home feature load failed:',error));
  if(!IS_GUEST&&directChatTarget&&REMOTE&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(directChatTarget)&&directChatTarget!==nextOwner){
    void window.KuroSNSFeatures.load('chat').then(async module=>{
      go('chat');
      await module.openDirectChatForUser(directChatTarget);
    }).catch(error=>{
      console.error('KURO SNS direct-chat deep link failed:',error);
      if(typeof toast==='function')toast(error&&error.message||'チャットを開けませんでした。');
    });
  }
  if(!IS_GUEST&&REMOTE){
    const motionOwner=String(ME&&ME.id||'');
    void import('./features/motion-settings-sync.js?v=20261226-motion1').then(module=>{
      if(IS_GUEST||String(ME&&ME.id||'')!==motionOwner)return null;
      if(typeof module.syncKuroMotionSettingsForAccount==='function')return module.syncKuroMotionSettingsForAccount();
      return null;
    }).catch(error=>console.warn('KURO SNS account motion settings sync failed:',error));
  }
  if(!IS_GUEST){void window.KuroSNSFeatures.restorePendingCall();}
  void refreshKuroPushStatus();
}
let themeMode='s';
try{const savedTheme=localStorage.getItem('kuro-theme');if(['l','d','s'].includes(savedTheme))themeMode=savedTheme}catch(e){}
const applyTheme=()=>{const dark=themeMode==='d'||(themeMode==='s'&&matchMedia('(prefers-color-scheme:dark)').matches);document.documentElement.classList.toggle('dark',dark)};
const setTheme=mode=>{if(!['l','d','s'].includes(mode))return;themeMode=mode;try{localStorage.setItem('kuro-theme',mode)}catch(e){}applyTheme()};
applyTheme();
try{matchMedia('(prefers-color-scheme:dark)').addEventListener('change',()=>{if(themeMode==='s')applyTheme()})}catch(e){}
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){if(!$('#compose-modal').hidden){closeComposerModal();return}if(!$('#storyviewer').hidden){closeStoryViewer();return}if(!$('#ask').hidden){$('#acancel').click();return}if(!$('#dlg').hidden){$('#dlg').hidden=true;return}if($('#view-workspace').classList.contains('active')){$('#workspace-back').click();return}if($('#view-profile-edit').classList.contains('active')){$('#ecancel').click();return}document.activeElement.blur();return}
  if(!ME||e.ctrlKey||e.metaKey||e.altKey||/INPUT|TEXTAREA/.test(document.activeElement.tagName))return;
  const v=['home','search','community','discover','chat','notif','profile','settings'][+e.key-1];
  if(v){go(v);return}
  if(e.key==='/'){e.preventDefault();openKuroSearch()}
  if(e.key==='n'){e.preventDefault();openComposerModal()}
});
// Home feed: hide the tab header while scrolling down, reveal it while scrolling up.
const homeFeedScroll=$('#feed'),homeFeedHead=$('#view-home .feedhead');
if(homeFeedScroll&&homeFeedHead){
  let lastHomeScrollTop=homeFeedScroll.scrollTop;
  homeFeedScroll.addEventListener('scroll',()=>{
    const currentTop=homeFeedScroll.scrollTop,delta=currentTop-lastHomeScrollTop;
    if(currentTop<=12)homeFeedHead.classList.remove('tabs-collapsed');
    else if(delta>5)homeFeedHead.classList.add('tabs-collapsed');
    else if(delta< -5)homeFeedHead.classList.remove('tabs-collapsed');
    lastHomeScrollTop=currentTop;
  },{passive:true});
}

(async()=>{
  /* [2026-12-15] 高速化: ヘルスチェックとセッション復元を並列に開始し、起動の直列待ちを減らす */
  const sessionRestorePromise=(REMOTE_API_ENABLED&&supabaseAuth)?(async()=>{
    try{
      const {data,error}=await supabaseAuth.auth.getSession();
      if(error)console.warn('Supabase session restore:',error.message);
      if(data&&data.session)storeAuthSession(data.session);
    }catch(error){console.warn('Supabase session restore failed:',error)}
  })():Promise.resolve();
  if(REMOTE_API_ENABLED || IS_OFFICIAL_PUBLIC_HOST){
    API=RemoteAPI;
    if(REMOTE_API_ENABLED){
      try{const r=await fetch(API_BASE+'/health',{cache:'no-store'});REMOTE=r.ok&&(await r.json()).app==='kuro-sns'}
      catch(e){REMOTE=false;console.error('KURO SNS API health check failed:',e)}
    }
  }
  window.dispatchEvent(new Event('kuro-sns-api-ready'));
  const standardLoginForm=$('#lform');
  const localLoginForm=$('#llocalform');
  if(standardLoginForm)standardLoginForm.hidden=!REMOTE_API_ENABLED;
  if(localLoginForm)localLoginForm.hidden=!LOCAL_DEMO_MODE_ALLOWED;
  $('#auth-social-divider').hidden=!REMOTE;
  $('#auth-socials').hidden=!REMOTE;
  $('#auth-login-switch').hidden=!REMOTE;
  $('#lmode').textContent=REMOTE
    ?'サーバー認証でログイン・新規登録できます。'
    :REMOTE_API_ENABLED
      ?'サーバーに接続できません。ローカル保存には切り替えず、接続が復旧するまでログイン・投稿を停止しています。ページを再読み込みしてください。'
      :IS_OFFICIAL_PUBLIC_HOST
        ?'公式サービスのサーバー接続設定を確認できません。ローカルモードでは利用できません。'
        :LOCAL_DEMO_MODE_ALLOWED && ls
          ?'開発・テスト専用のローカルモードです。データはこのブラウザ内に保存され、公式サービスのアカウントや他の端末とは共有されません。'
          :'ローカルモードはこの環境では無効です。';
  showAuthMode('login');
  await sessionRestorePromise;
  const authError=new URLSearchParams(window.location.search).get('error_description')||new URLSearchParams(window.location.hash.replace(/^#/,'')).get('error_description');
  if(authError)toast('認証に失敗しました: '+authError);
  try{ME=await API.me()}
  catch(error){if(Number(error&&error.status)===401)ME=null;else throw error}
  if(ME){
    IS_GUEST=false;
    enter();
    const pendingExternalVerification=new URLSearchParams(window.location.search).get('external-account-verify');
    if(pendingExternalVerification&&/^[0-9a-f-]{36}$/i.test(pendingExternalVerification)){
      setTimeout(()=>$('#editbtn').click(),0);
    }
  }else{
    IS_GUEST=true;ME={...GUEST_PROFILE};enter();
  }
})();
