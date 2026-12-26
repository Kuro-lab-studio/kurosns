/* KURO SNS desktop home module. Uses shared runtime state from core.js. */
import { createFeedVirtualizer } from "./feed-virtualizer.js?v=20261226-feedvirtual3";

function observeKuroPagination(button,root,edge,load){
  if(!button||typeof IntersectionObserver!=='function')return;
  if(button._kuroPageObserver)button._kuroPageObserver.disconnect();
  let busy=false;
  const observer=new IntersectionObserver(entries=>{
    if(busy||!entries.some(entry=>entry.isIntersecting))return;
    busy=true;observer.disconnect();
    Promise.resolve().then(load).catch(error=>console.warn('KURO SNS pagination failed:',error)).finally(()=>{busy=false});
  },{root:root||null,rootMargin:edge==='top'?'650px 0px 0px 0px':'0px 0px 650px 0px',threshold:0});
  button._kuroPageObserver=observer;observer.observe(button);
  button.addEventListener('click',()=>observer.disconnect(),{once:true});
}

const feedVirtualizer=createFeedVirtualizer({
  container:$('#posts'),
  scrollRoot:$('#feed'),
  renderItem:post=>postEl(post)
});
window.KuroFeedVirtualizer=feedVirtualizer;

export function upd(){const n=ta.value.length;$('#cnt2').textContent=n+'/200';$('#cnt2').style.color=n>180?'var(--danger)':'';pb.disabled=!(ta.value.trim()||pimg||pvideoFile)||ta.disabled;ta.style.height='56px';ta.style.height=Math.min(ta.scrollHeight,200)+'px'}

export function feedPostTimestamp(post){
  const numeric=Number(post&&post.ts);
  if(Number.isFinite(numeric)&&numeric>0)return numeric;
  const parsed=Date.parse(post&&(post.created_at||post.createdAt||post.timestamp)||'');
  return Number.isFinite(parsed)?parsed:0;
}

export function feedPostEngagement(post){
  const number=value=>Math.max(0,Number(value)||0);
  const replies=Array.isArray(post&&post.replies)?post.replies.length:number(post&&(post.replyCount??post.reply_count??post.replies));
  return number(post&&(post.likes??post.like_count))*2+
    number(post&&(post.reposts??post.repost_count))*3+
    replies*2+
    number(post&&(post.quoteCount??post.quote_count))*2;
}

export function sortFeedItems(items,tab){
  const rows=Array.isArray(items)?items.slice():[];
  const byNewest=(a,b)=>feedPostTimestamp(b)-feedPostTimestamp(a);
  if(tab==='saved')return rows;
  if(tab==='latest'||tab==='following')return rows.sort(byNewest);
  if(tab==='popular')return rows.sort((a,b)=>feedPostEngagement(b)-feedPostEngagement(a)||byNewest(a,b));
  const now=Date.now();
  const score=post=>{
    const ageHours=Math.max(0,(now-feedPostTimestamp(post))/3600000);
    const serverScore=Number(post&&(post.recommendationScore??post.recommendation_score??post.relevanceScore??post.relevance_score))||0;
    return feedPostEngagement(post)*0.7+12*Math.exp(-ageHours/72)+serverScore;
  };
  return rows.sort((a,b)=>score(b)-score(a)||byNewest(a,b));
}

export function feedEmptyMessage(tab){
  if(tab==='following')return 'フォロー中のユーザーの投稿はまだありません。';
  if(tab==='popular')return '人気の投稿はまだありません。';
  if(tab==='saved')return '保存した投稿はありません。';
  return '投稿はありません。';
}

export function feedCacheKey(tab=feed.tab,query=feed.q,tag=feed.tag,collectionId=tab==='saved'?savedCollectionFilter:''){
  return [tab||'recommended',query||'',tag||'',collectionId||''].join('::');
}

export function removeDeletedPostFromCaches(postId){
  const rootId=String(postId||'').trim();
  if(!rootId)return new Set();
  const deletedIds=new Set([rootId]),removedChildrenByParent=new Map();
  const postCache=window.KuroPostCache;
  const parentIdOf=post=>String(post&&(post.parentId??post.parent_id??post.parent??post.postId)||'').trim();
  // Reply posts loaded in a thread are cached separately. Collect every cached
  // descendant before deleting entries so nested replies cannot survive.
  if(postCache&&typeof postCache.forEach==='function'){
    // The requested post may itself be a reply. Record its parent so that the
    // cached parent's reply counter is decremented exactly once.
    postCache.forEach((post,key)=>{
      if(post&&String(post.id??key)===rootId){
        const parentId=parentIdOf(post);
        if(parentId)removedChildrenByParent.set(parentId,(removedChildrenByParent.get(parentId)||0)+1);
      }
    });
    let expanded=true;
    while(expanded){
      expanded=false;
      postCache.forEach((post,key)=>{
        if(!post||deletedIds.has(String(post.id??key)))return;
        const parentId=parentIdOf(post);
        if(!parentId||!deletedIds.has(parentId))return;
        const childId=String(post.id??key);
        deletedIds.add(childId);
        removedChildrenByParent.set(parentId,(removedChildrenByParent.get(parentId)||0)+1);
        expanded=true;
      });
    }
    deletedIds.forEach(id=>postCache.delete(id));
  }
  feedVirtualizer.remove(deletedIds);
  const prunedPosts=new WeakSet();
  const prunePostReferences=post=>{
    if(!post||typeof post!=='object'||prunedPosts.has(post))return;
    prunedPosts.add(post);
    if(post.quotedPost&&deletedIds.has(String(post.quotedPost.id||''))){
      post.quotedPost=null;
      post.quoteUnavailable=true;
    }
    if(Array.isArray(post.replies)){
      post.replies=post.replies.filter(reply=>reply&&!deletedIds.has(String(reply.id||'')));
      post.replies.forEach(prunePostReferences);
    }
    const decrement=removedChildrenByParent.get(String(post.id||''))||0;
    if(decrement){
      for(const key of ['replies','replyCount','reply_count']){
        if(typeof post[key]==='number')post[key]=Math.max(0,post[key]-decrement);
      }
    }
  };
  // Every feed variant (recommended, following, latest, popular and saved,
  // including query/tag/collection variants) must lose the deleted records.
  if(typeof feedViewCache!=='undefined'&&feedViewCache&&typeof feedViewCache.forEach==='function'){
    feedViewCache.forEach(entry=>{
      if(!entry||!Array.isArray(entry.items))return;
      entry.items=entry.items.filter(item=>item&&!deletedIds.has(String(item.id||'')));
      entry.items.forEach(prunePostReferences);
    });
  }
  // Keep the bounded post/thread cache in sync with feed caches.
  if(postCache&&typeof postCache.forEach==='function')postCache.forEach(prunePostReferences);
  // Remove already-rendered root posts and reply branches without reloading the feed.
  document.querySelectorAll('#posts .post[data-post-id],#view-thread .post[data-post-id]').forEach(article=>{
    if(!deletedIds.has(String(article.dataset.postId||'')))return;
    const branch=article.closest('.reply-branch');
    if(branch)branch.remove();else article.remove();
  });
  document.querySelectorAll('.inline-thread,#rlist').forEach(panel=>{
    if(!Array.isArray(panel._replies))return;
    panel._replies=panel._replies.filter(reply=>reply&&!deletedIds.has(String(reply.id||'')));
    panel._replies.forEach(prunePostReferences);
  });
  // Ignore any feed request that started before deletion and could reinsert it.
  feedRequestId++;
  const box=$('#posts'),empty=$('#empty');
  if(box&&empty&&!feedVirtualizer.count){
    empty.textContent=feedEmptyMessage(feed.tab);
    empty.style.display='block';
  }
  return deletedIds;
}

export function renderCachedFeed(cache,tab){
  const box=$('#posts'),more=$('#more'),empty=$('#empty');
  if(tab==='following')feedFollowingIds=new Set((cache.followingIds||[]).map(String));
  const items=sortFeedItems(cache.items||[],tab);
  feedVirtualizer.setItems(items);
  feed.cursor=cache.cursor||null;
  more.style.display=feed.cursor?'':'none';
  more.disabled=false;
  if(cache.cursor)observeKuroPagination(more,$('#feed'),'bottom',()=>more.click());
  empty.style.display=items.length?'none':'block';
  if(!items.length)empty.textContent=feedEmptyMessage(tab);
}

export async function loadFeed(reset=true,options={}){
  if(!reset&&feedMoreBusy)return;
  if(reset)feed.cursor=null;else feedMoreBusy=true;
  const silent=options.silent===true,preserveScroll=options.preserveScroll===true;
  const scrollRoot=$('#feed'),oldScrollTop=scrollRoot.scrollTop,scrollRect=scrollRoot.getBoundingClientRect();
  const anchorNode=preserveScroll&&oldScrollTop>=80?Array.from($('#posts').querySelectorAll('[data-post-id]')).find(node=>node.getBoundingClientRect().bottom>scrollRect.top):null;
  const anchorId=anchorNode?String(anchorNode.dataset.postId||''):'';
  const anchorTop=anchorNode?anchorNode.getBoundingClientRect().top-scrollRect.top:0;
  const requestId=++feedRequestId,query=feed.q,tag=feed.tag,tab=feed.tab,collectionId=tab==='saved'?savedCollectionFilter:'',cursor=feed.cursor,box=$('#posts'),more=$('#more');
  const modeLabels={'':'最新','latest':'最新','following':'フォロー中','popular':'人気','saved':'保存'};

  const cacheKey=feedCacheKey(tab,query,tag,collectionId);
  if(reset&&options.forceFetch!==true&&feedViewCache.has(cacheKey)){
    renderCachedFeed(feedViewCache.get(cacheKey),tab);
    return;
  }
  if(!reset)more.disabled=true;
  if(reset){
    feedVirtualizer.clear();
    const empty=$('#empty');empty.textContent=(modeLabels[tab]||'おすすめ')+'の投稿を読み込んでいます…';empty.style.display='block';
    more.style.display='none';
  }
  try{
    const r=await API.feed({q:query,tag,cursor,tab,collectionId});
    if(requestId!==feedRequestId||query!==feed.q||tag!==feed.tag||tab!==feed.tab||collectionId!==(feed.tab==='saved'?savedCollectionFilter:''))return;
    const followingIds=tab==='following'&&Array.isArray(r.followingIds)?r.followingIds.map(String):[];
    if(tab==='following')feedFollowingIds=new Set(followingIds);
    // APIの返却順に依存せず、表示中の投稿も新しい順に統一する。
    const items=sortFeedItems(r.items||[],tab);
    if(reset)feedVirtualizer.setItems(items);else feedVirtualizer.append(items);
    const previous=reset?[]:(feedViewCache.get(cacheKey)?.items||[]);
    const merged=new Map(previous.map(post=>[String(post.id),post]));
    items.forEach(post=>merged.set(String(post.id),post));
    feedViewCache.set(cacheKey,{items:[...merged.values()].slice(0,200),cursor:r.next||null,...(tab==='following'?{followingIds}: {})});
    feed.cursor=r.next;
    more.style.display=r.next?'':'none';
    if(r.next)observeKuroPagination(more,scrollRoot,'bottom',()=>more.click());
    const empty=$('#empty'),hasPosts=feedVirtualizer.count>0;
    empty.style.display=hasPosts?'none':'block';
    if(!hasPosts)empty.textContent=feedEmptyMessage(tab);
    if(preserveScroll){
      if(oldScrollTop<80)scrollRoot.scrollTop=0;
      else{
        const anchor=anchorId?box.querySelector('[data-post-id="'+CSS.escape(anchorId)+'"]'):null;
        if(anchor)scrollRoot.scrollTop=Math.max(0,scrollRoot.scrollTop+anchor.getBoundingClientRect().top-scrollRect.top-anchorTop);
        else scrollRoot.scrollTop=oldScrollTop;
      }
    }
  }catch(error){
    if(requestId===feedRequestId){console.error('タイムラインの読み込みに失敗しました',error);if(!silent)toast(error.message||'投稿を読み込めませんでした')}
  }finally{
    if(!reset){feedMoreBusy=false;more.disabled=false}
  }
}

export async function refreshSavedCollectionControls(){
  const filter=$('#saved-collection-filter'),manage=$('#saved-collections-manage');
  const visible=feed.tab==='saved';
  filter.hidden=!visible;manage.hidden=!visible;
  if(!visible)return;
  try{
    const data=await API.prototypeData(),collections=Array.isArray(data.savedCollections)?data.savedCollections:[];
    const valid=new Set(collections.map(item=>String(item.id)));
    if(savedCollectionFilter&&savedCollectionFilter!=='__uncategorized__'&&!valid.has(String(savedCollectionFilter)))savedCollectionFilter='';
    filter.replaceChildren();
    const all=h('option');all.value='';all.textContent='すべての保存';filter.appendChild(all);
    const uncategorized=h('option');uncategorized.value='__uncategorized__';uncategorized.textContent='未分類';filter.appendChild(uncategorized);
    collections.forEach(item=>{const option=h('option');option.value=String(item.id);option.textContent=item.name;filter.appendChild(option)});
    filter.value=savedCollectionFilter;
  }catch(error){console.warn('保存コレクションを読み込めませんでした',error)}
}

const STORY_LIFETIME_MS=24*60*60*1000;
let storyExpiryTimer=null;
function storyExpiresAt(story){
  const createdAt=Number(story&&story.ts||0),maxExpiry=createdAt>0?createdAt+STORY_LIFETIME_MS:0;
  const storedExpiry=Number(story&&story.expiresAt||0);
  return maxExpiry&&storedExpiry?Math.min(maxExpiry,storedExpiry):(maxExpiry||storedExpiry);
}
export function scheduleStoryExpiry(){
  if(storyExpiryTimer)clearTimeout(storyExpiryTimer);
  if(!ME){storyExpiryTimer=null;return}
  storyExpiryTimer=null;
  const expiries=storyList.map(storyExpiresAt).filter(value=>value>Date.now());
  if(!expiries.length)return;
  const nextExpiry=Math.min(...expiries);
  storyExpiryTimer=setTimeout(()=>{purgeExpiredStories()},Math.max(0,Math.min(2147483647,nextExpiry-Date.now()+25)));
}
export function purgeExpiredStories(){
  const now=Date.now(),previousCount=storyList.length;
  storyList=storyList.filter(story=>story&&storyExpiresAt(story)>now);
  let changed=storyList.length!==previousCount;
  if(Array.isArray(storyGroup)&&storyGroup.length){
    const current=storyGroup[storyIndex],currentId=String(current&&current.id||"");
    const nextGroup=storyGroup.filter(story=>story&&storyExpiresAt(story)>now);
    if(nextGroup.length!==storyGroup.length){
      storyGroup=nextGroup;
      const currentIndex=storyGroup.findIndex(story=>String(story.id||"")===currentId);
      storyIndex=currentIndex>=0?currentIndex:Math.min(storyIndex,Math.max(0,storyGroup.length-1));
      changed=true;
      if(!storyGroup.length)closeStoryViewer();
      else renderStoryViewer();
    }
  }
  if(changed&&ME)renderStories();
  if(!ME){storyList=[];storyGroup=[];storyIndex=0;closeStoryViewer()}
  scheduleStoryExpiry();
  return changed;
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)purgeExpiredStories()});
window.addEventListener('pageshow',()=>purgeExpiredStories());

export function storySeenStorageKey(){return 'kuro-story-seen:'+String(ME?.id||'guest')}

export function storySeenKey(story){return String(story.id||String(story.uid)+':'+String(story.ts||0))}

export function loadStorySeenIds(){
  try{
    const saved=JSON.parse(localStorage.getItem(storySeenStorageKey())||'[]');
    storySeenIds=new Set(Array.isArray(saved)?saved.map(String):[]);
  }catch(error){storySeenIds=new Set()}
}

export function saveStorySeenIds(){
  try{localStorage.setItem(storySeenStorageKey(),JSON.stringify([...storySeenIds].slice(-500)))}catch(error){}
}

export function markStorySeen(story){
  if(!story||String(story.uid)===String(ME?.id))return;
  const key=storySeenKey(story);if(storySeenIds.has(key))return;
  storySeenIds.add(key);
  if(storySeenIds.size>500)storySeenIds=new Set([...storySeenIds].slice(-500));
  saveStorySeenIds();renderStories();
}

export async function loadStories(){
  if(!ME||IS_GUEST){
    storyList=[];storyGroup=[];storyIndex=0;
    const storyElement=$('#stories');if(storyElement)storyElement.hidden=true;
    closeStoryViewer();
    return;
  }
  const storyElement=$('#stories');if(storyElement)storyElement.hidden=false;
  const requestId=++storyLoadRequestId,userId=String(ME.id);
  try{
    const result=await API.stories();
    if(requestId!==storyLoadRequestId||!ME||String(ME.id)!==userId)return;
    const items=Array.isArray(result)?result:(Array.isArray(result?.items)?result.items:[]);
    storyList=items.filter(story=>story&&storyExpiresAt(story)>Date.now());
    loadStorySeenIds();
    renderStories();
    scheduleStoryExpiry();
  }catch(error){
    if(requestId===storyLoadRequestId&&ME&&String(ME.id)===userId){
      purgeExpiredStories();
      loadStorySeenIds();
      renderStories();
      console.warn('ストーリーの読み込みに失敗しました',error);
    }
  }
}

export function latestStoryItem(items){
  return items.reduce((latest,item)=>(Number(item.ts)||0)>(Number(latest.ts)||0)?item:latest,items[0]);
}

export function addStoryBubble(button,story){
  const slot=h('span','story-bubble-slot');
  const text=String(story?.text||'').trim();
  if(text){
    const bubble=h('span','story-bubble',text);
    bubble.title='タップして全文を表示';
    bubble.setAttribute('role','button');
    bubble.setAttribute('tabindex','0');
    bubble.setAttribute('aria-label','ストーリーの文章を全文表示');
    bubble.setAttribute('aria-expanded','false');
    let outsideHandler=null,escapeHandler=null;
    const collapse=()=>{
      bubble.classList.remove('expanded');bubble.style.removeProperty('left');bubble.style.removeProperty('top');
      bubble.setAttribute('aria-expanded','false');bubble.title='タップして全文を表示';
      if(outsideHandler)document.removeEventListener('click',outsideHandler);
      if(escapeHandler)document.removeEventListener('keydown',escapeHandler);
      outsideHandler=null;escapeHandler=null;
    };
    const toggle=event=>{
      event.preventDefault();event.stopPropagation();
      if(bubble.classList.contains('expanded')){collapse();return}
      const rect=bubble.getBoundingClientRect(),width=Math.min(300,window.innerWidth-28);
      bubble.style.left=Math.max(14,Math.min(rect.left,window.innerWidth-width-14))+'px';
      bubble.style.top=Math.max(12,Math.min(rect.top,window.innerHeight-120))+'px';
      bubble.classList.add('expanded');bubble.setAttribute('aria-expanded','true');bubble.title='周りを押すと閉じます';
      outsideHandler=e=>{if(e.target===bubble||bubble.contains(e.target))return;e.preventDefault();e.stopPropagation();collapse()};
      escapeHandler=e=>{if(e.key==='Escape'){e.preventDefault();collapse()}};
      document.addEventListener('click',outsideHandler);document.addEventListener('keydown',escapeHandler);
    };
    bubble.addEventListener('click',toggle);
    bubble.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){toggle(event)}});
    slot.appendChild(bubble);
  }
  button.appendChild(slot);
  return text;
}

export function renderStories(){
  setupStoriesAutoHide();
  const box=$('#stories');if(!box)return;box.innerHTML='';
  const own=storyList.filter(s=>String(s.uid)===String(ME.id));
  const ownLatest=own.length?latestStoryItem(own):null;
  const mine=h('button','story');mine.type='button';
  const ownPreview=addStoryBubble(mine,ownLatest);
  mine.setAttribute('aria-label',own.length?(ownPreview?'マイストーリー: '+ownPreview:'自分のストーリーを見る'):'ストーリーを追加');
  const ring=h('div','ring'+(own.length?' own':' add'));
  if(own.length)ring.appendChild(av(ME.name,58,ME.avatar));
  else ring.appendChild(h('span',null,'＋'));
  mine.append(ring,h('span','story-label',own.length?'マイストーリー':'ストーリーを追加'));
  mine.onclick=()=>own.length?openStoryGroup(ME.id):openStoryComposer();
  box.appendChild(mine);
  const grouped=new Map();
  storyList.filter(s=>String(s.uid)!==String(ME.id)).forEach(s=>{if(!grouped.has(s.uid))grouped.set(s.uid,[]);grouped.get(s.uid).push(s)});
  [...grouped.entries()].sort((a,b)=>Math.max(...b[1].map(s=>Number(s.ts)||0))-Math.max(...a[1].map(s=>Number(s.ts)||0))).forEach(([uid,items])=>{
    const latest=latestStoryItem(items),btn=h('button','story');btn.type='button';
    const preview=addStoryBubble(btn,latest);
    btn.setAttribute('aria-label',preview?latest.name+'のストーリー: '+preview:latest.name+'のストーリーを見る');
    const isSeen=items.every(story=>storySeenIds.has(storySeenKey(story)));
    const r=h('div','ring '+(isSeen?'seen':'unseen'));r.appendChild(av(latest.name,58,latest.avatar));
    btn.append(r,h('span','story-label',latest.name));btn.onclick=()=>openStoryGroup(uid);box.appendChild(btn);
  });
}

/* ---------- ストーリー作成エディタ（背景・文字・スタンプ・お絵かき・フィルター） ---------- */
const STORY_CANVAS_W=1080,STORY_CANVAS_H=1920;
const STORY_BG_PRESETS=[
  ['#4f46e5','#8b5cf6','#ec4899'],['#f97316','#ef4444'],['#06b6d4','#3b82f6'],['#22c55e','#14b8a6'],['#facc15','#f97316'],
  ['#0f172a','#334155'],['#111827','#7c3aed'],['#fda4af','#fcd34d'],['#a7f3d0','#93c5fd'],['#ec4899','#f43f5e'],
  ['#000000'],['#ffffff'],['#ef4444'],['#f59e0b'],['#22c55e'],['#3b82f6'],['#8b5cf6'],['#ec4899']
];
const STORY_PATTERNS=[['none','なし'],['dots','ドット'],['stripes','ストライプ'],['grid','格子'],['stars','星']];
const STORY_FILTERS=[['none','なし'],['mono','モノクロ'],['sepia','セピア'],['vivid','あざやか'],['cool','ひんやり'],['warm','あたたか'],['fade','フェード'],['dark','ムーディ']];
const STORY_FONTS=[
  ['sans','ゴシック','-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif'],
  ['serif','明朝','"Hiragino Mincho ProN","Noto Serif JP",serif'],
  ['round','まる','"Hiragino Maru Gothic ProN","M PLUS Rounded 1c","Arial Rounded MT Bold",sans-serif'],
  ['mono','等幅','ui-monospace,Menlo,Consolas,monospace'],
  ['hand','手書き','"Bradley Hand","Segoe Print","Yuji Syuku",cursive'],
  ['impact','極太','Impact,"Arial Black","Hiragino Kaku Gothic StdN",sans-serif']
];
const STORY_TEXT_COLORS=['#ffffff','#000000','#ef4444','#f97316','#facc15','#22c55e','#06b6d4','#3b82f6','#8b5cf6','#ec4899'];
const STORY_TEXT_STYLES=[['plain','なし'],['bg','背景'],['outline','ふち'],['shadow','影'],['neon','ネオン']];
const STORY_STICKERS=['😀','😂','🥹','😍','😎','🤔','😭','🥳','🔥','❤️','💯','✨','🎉','👍','👏','🙏','🌈','⭐','🌸','🍕','🍰','☕','🎮','🎵','🐶','🐱','🌙','☀️','⚡','💀','👀','💬'];
const STORY_INFO_STICKERS=[['time','🕒 時刻'],['date','📅 日付'],['tag','＃タグ'],['me','＠自分']];

function storyFilterPixels(data,kind){
  const clamp=v=>v<0?0:v>255?255:v;
  for(let i=0;i<data.length;i+=4){
    let r=data[i],g=data[i+1],b=data[i+2];
    const lum=.299*r+.587*g+.114*b;
    if(kind==='mono'){r=g=b=lum}
    else if(kind==='sepia'){const nr=.393*r+.769*g+.189*b,ng=.349*r+.686*g+.168*b,nb=.272*r+.534*g+.131*b;r=nr;g=ng;b=nb}
    else if(kind==='vivid'){r=lum+(r-lum)*1.6;g=lum+(g-lum)*1.6;b=lum+(b-lum)*1.6;r=(r-128)*1.08+128;g=(g-128)*1.08+128;b=(b-128)*1.08+128}
    else if(kind==='cool'){r*=.92;b*=1.12;g*=1.02}
    else if(kind==='warm'){r*=1.1;g*=1.03;b*=.88}
    else if(kind==='fade'){r=r*.8+50;g=g*.8+50;b=b*.8+54}
    else if(kind==='dark'){r=(r-128)*1.15+100;g=(g-128)*1.15+98;b=(b-128)*1.15+108;const l=.299*r+.587*g+.114*b;r=l+(r-l)*.8;g=l+(g-l)*.8;b=l+(b-l)*.8}
    data[i]=clamp(r);data[i+1]=clamp(g);data[i+2]=clamp(b);
  }
}
function storyRoundRect(ctx,x,y,w,hh,r){
  r=Math.min(r,w/2,hh/2);ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+hh,r);ctx.arcTo(x+w,y+hh,x,y+hh,r);ctx.arcTo(x,y+hh,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();
}
function storyContrastColor(hex){
  const m=/^#?([0-9a-f]{6})$/i.exec(hex||'');if(!m)return '#000';
  const n=parseInt(m[1],16),r=n>>16,g=(n>>8)&255,b=n&255;
  return (.299*r+.587*g+.114*b)>150?'#000000':'#ffffff';
}
function storyLayerFont(layer){
  const f=STORY_FONTS.find(x=>x[0]===layer.font)||STORY_FONTS[0];
  return (layer.bold?'800 ':'600 ')+layer.size+'px '+f[2];
}
function measureStoryLayer(ctx,layer){
  ctx.font=storyLayerFont(layer);
  const lines=String(layer.text||'').split('\n'),lh=layer.size*1.25;
  let w=0;lines.forEach(l=>{w=Math.max(w,ctx.measureText(l).width)});
  return {lines,lh,w:Math.max(w,layer.size*.6),h:Math.max(lines.length,1)*lh};
}
function drawStoryLayer(ctx,layer,m){
  ctx.save();
  ctx.translate(layer.x*STORY_CANVAS_W,layer.y*STORY_CANVAS_H);ctx.rotate(layer.rot||0);
  ctx.font=storyLayerFont(layer);ctx.textBaseline='middle';
  const pad=layer.size*.28,align=layer.align||'center';
  const ax=align==='left'?-m.w/2:align==='right'?m.w/2:0;
  ctx.textAlign=align;
  if(layer.kind==='emoji'){ctx.textAlign='center';ctx.fillText(layer.text,0,0);ctx.restore();return}
  if(layer.style==='bg'){
    ctx.fillStyle=layer.color;storyRoundRect(ctx,-m.w/2-pad,-m.h/2-pad*.4,m.w+pad*2,m.h+pad*.8,layer.size*.25);ctx.fill();
    ctx.fillStyle=storyContrastColor(layer.color);
  }else ctx.fillStyle=layer.color;
  m.lines.forEach((line,i)=>{
    const y=-m.h/2+m.lh*(i+.5);
    if(layer.style==='outline'){ctx.lineJoin='round';ctx.lineWidth=layer.size*.16;ctx.strokeStyle=storyContrastColor(layer.color);ctx.strokeText(line,ax,y)}
    if(layer.style==='shadow'){ctx.shadowColor='rgba(0,0,0,.55)';ctx.shadowBlur=layer.size*.25;ctx.shadowOffsetY=layer.size*.08}
    if(layer.style==='neon'){ctx.shadowColor=layer.color;ctx.shadowBlur=layer.size*.5;ctx.fillStyle='#fff';ctx.fillText(line,ax,y);ctx.shadowBlur=layer.size*.2;ctx.fillStyle=layer.color}
    ctx.fillText(line,ax,y);
    ctx.shadowColor='transparent';ctx.shadowBlur=0;ctx.shadowOffsetY=0;
  });
  ctx.restore();
}
function drawStoryPattern(ctx,kind){
  if(kind==='none')return;
  ctx.save();ctx.fillStyle='rgba(255,255,255,.16)';ctx.strokeStyle='rgba(255,255,255,.16)';ctx.lineWidth=6;
  const W=STORY_CANVAS_W,H=STORY_CANVAS_H;
  if(kind==='dots'){for(let y=40;y<H;y+=90)for(let x=((y/90)%2?0:45)+40;x<W;x+=90){ctx.beginPath();ctx.arc(x,y,16,0,7);ctx.fill()}}
  else if(kind==='stripes'){ctx.lineWidth=36;for(let x=-H;x<W;x+=120){ctx.beginPath();ctx.moveTo(x,H);ctx.lineTo(x+H,0);ctx.stroke()}}
  else if(kind==='grid'){ctx.lineWidth=4;for(let x=0;x<W;x+=90){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke()}for(let y=0;y<H;y+=90){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(W,y);ctx.stroke()}}
  else if(kind==='stars'){ctx.font='44px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';for(let y=60;y<H;y+=170)for(let x=((y/170)%2?0:85)+60;x<W;x+=170)ctx.fillText('✦',x,y)}
  ctx.restore();
}
function renderStoryScene(ctx,st,opts){
  const W=STORY_CANVAS_W,H=STORY_CANVAS_H;
  ctx.clearRect(0,0,W,H);
  if(st.bg.type==='photo'&&st.photoCanvas){
    ctx.fillStyle='#000';ctx.fillRect(0,0,W,H);
    const p=st.photoCanvas,base=Math.max(W/p.width,H/p.height)*st.photo.scale,dw=p.width*base,dh=p.height*base;
    ctx.drawImage(p,W/2-dw/2+st.photo.ox*W,H/2-dh/2+st.photo.oy*H,dw,dh);
  }else{
    const c=st.bg.colors;
    if(c.length>1){const g=ctx.createLinearGradient(0,0,W*.55,H);c.forEach((col,i)=>g.addColorStop(i/(c.length-1),col));ctx.fillStyle=g}
    else ctx.fillStyle=c[0];
    ctx.fillRect(0,0,W,H);drawStoryPattern(ctx,st.bg.pattern);
  }
  if(st.vignette){const g=ctx.createRadialGradient(W/2,H/2,H*.3,W/2,H/2,H*.7);g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(0,0,0,.55)');ctx.fillStyle=g;ctx.fillRect(0,0,W,H)}
  ctx.lineCap='round';ctx.lineJoin='round';
  st.strokes.concat(st.current?[st.current]:[]).forEach(s=>{
    if(!s.pts.length)return;
    ctx.strokeStyle=s.color;ctx.fillStyle=s.color;ctx.lineWidth=s.width;
    if(s.pts.length===1){ctx.beginPath();ctx.arc(s.pts[0][0],s.pts[0][1],s.width/2,0,7);ctx.fill();return}
    ctx.beginPath();ctx.moveTo(s.pts[0][0],s.pts[0][1]);s.pts.slice(1).forEach(p=>ctx.lineTo(p[0],p[1]));ctx.stroke();
  });
  st.layers.forEach(layer=>{
    const m=measureStoryLayer(ctx,layer);layer.m=m;drawStoryLayer(ctx,layer,m);
    if(opts&&opts.guides&&layer===st.sel){
      ctx.save();ctx.translate(layer.x*W,layer.y*H);ctx.rotate(layer.rot||0);
      const pad=layer.size*.35;ctx.setLineDash([14,10]);ctx.lineWidth=4;ctx.strokeStyle='rgba(255,255,255,.9)';
      ctx.shadowColor='rgba(0,0,0,.6)';ctx.shadowBlur=6;ctx.strokeRect(-m.w/2-pad,-m.h/2-pad,m.w+pad*2,m.h+pad*2);ctx.restore();
    }
  });
}
function storyHitLayer(st,x,y){
  for(let i=st.layers.length-1;i>=0;i--){
    const l=st.layers[i];if(!l.m)continue;
    const dx=x-l.x*STORY_CANVAS_W,dy=y-l.y*STORY_CANVAS_H,c=Math.cos(-(l.rot||0)),s=Math.sin(-(l.rot||0));
    const lx=dx*c-dy*s,ly=dx*s+dy*c,pad=l.size*.35;
    if(Math.abs(lx)<=l.m.w/2+pad&&Math.abs(ly)<=l.m.h/2+pad)return l;
  }
  return null;
}
async function storyLoadPhoto(file){
  let bmp;
  try{bmp=await createImageBitmap(file,{imageOrientation:'from-image'})}catch(_){bmp=await createImageBitmap(file)}
  const k=Math.min(1,2160/Math.max(bmp.width,bmp.height)),c=document.createElement('canvas');
  c.width=Math.max(1,Math.round(bmp.width*k));c.height=Math.max(1,Math.round(bmp.height*k));
  c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);if(bmp.close)bmp.close();
  return c;
}
function storyApplyFilter(st){
  if(!st.photoBase)return;
  const c=document.createElement('canvas');c.width=st.photoBase.width;c.height=st.photoBase.height;
  const x=c.getContext('2d');x.drawImage(st.photoBase,0,0);
  if(st.filter!=='none'){const d=x.getImageData(0,0,c.width,c.height);storyFilterPixels(d.data,st.filter);x.putImageData(d,0,0)}
  st.photoCanvas=c;
}

export function openStoryComposer(){
  const old=document.getElementById('storycomposer');if(old)old.remove();
  const st={
    bg:{type:'gradient',colors:STORY_BG_PRESETS[0],pattern:'none'},photoBase:null,photoCanvas:null,photo:{scale:1,ox:0,oy:0},
    filter:'none',vignette:false,layers:[],sel:null,strokes:[],current:null,tool:'bg',pen:{color:'#ffffff',width:18},busy:false
  };
  const ov=h('div','sc-overlay');ov.id='storycomposer';ov.setAttribute('role','dialog');ov.setAttribute('aria-label','ストーリーを作成');
  const top=h('div','sc-top'),closeBtn=h('button','sc-icon','✕');closeBtn.type='button';closeBtn.setAttribute('aria-label','閉じる');
  const postBtn=h('button','sc-post','投稿');postBtn.type='button';
  top.append(closeBtn,h('b',null,'ストーリーを作成'),postBtn);
  const wrap=h('div','sc-stage-wrap'),canvas=h('canvas','sc-canvas');canvas.width=STORY_CANVAS_W;canvas.height=STORY_CANVAS_H;
  wrap.appendChild(canvas);
  const tabs=h('div','sc-tabs'),panel=h('div','sc-panel');
  const ctx=canvas.getContext('2d');
  let raf=0;
  const draw=()=>{cancelAnimationFrame(raf);raf=requestAnimationFrame(()=>renderStoryScene(ctx,st,{guides:true}))};
  const TOOLS=[['bg','背景'],['text','文字'],['sticker','スタンプ'],['draw','描く'],['filter','写真']];
  const tabBtns={};
  TOOLS.forEach(([k,label])=>{const b=h('button','sc-tab',label);b.type='button';b.onclick=()=>{st.tool=k;buildPanel()};tabBtns[k]=b;tabs.appendChild(b)});

  const chip=(label,active,fn,cls)=>{const b=h('button','sc-chip'+(cls?' '+cls:'')+(active?' on':''),label);b.type='button';b.onclick=fn;return b};
  const swatch=(color,active,fn)=>{const b=h('button','sc-sw'+(active?' on':''));b.type='button';b.style.background=color;b.setAttribute('aria-label',color);b.onclick=fn;return b};
  const slider=(label,min,max,step,val,fn)=>{
    const l=h('label','sc-range');l.appendChild(h('span',null,label));
    const i=h('input');i.type='range';i.min=min;i.max=max;i.step=step;i.value=val;i.oninput=()=>fn(Number(i.value));l.appendChild(i);return l;
  };
  const rowOf=(...k)=>{const d=h('div','sc-row');d.append(...k);return d};
  const addLayer=(layer)=>{st.layers.push(layer);st.sel=layer;draw();return layer};
  const newText=(text,extra)=>addLayer({kind:'text',text,x:.5,y:.45,size:90,rot:0,color:'#ffffff',font:'sans',bold:true,align:'center',style:'plain',...extra});

  function bgPanel(){
    const grid=h('div','sc-swatches');
    STORY_BG_PRESETS.forEach(c=>{
      const b=h('button','sc-sw'+(st.bg.type!=='photo'&&st.bg.colors===c?' on':''));b.type='button';
      b.style.background=c.length>1?'linear-gradient(135deg,'+c.join(',')+')':c[0];
      b.onclick=()=>{st.bg={type:'gradient',colors:c,pattern:st.bg.pattern||'none'};draw();buildPanel()};grid.appendChild(b);
    });
    const custom=h('input','sc-color');custom.type='color';custom.value='#4f46e5';custom.title='好きな色';
    custom.oninput=()=>{st.bg={type:'gradient',colors:[custom.value],pattern:st.bg.pattern||'none'};draw()};
    const second=h('input','sc-color');second.type='color';second.value='#ec4899';second.title='グラデーションの2色目';
    const mix=()=>{st.bg={type:'gradient',colors:[custom.value,second.value],pattern:st.bg.pattern||'none'};draw()};
    custom.onchange=mix;second.oninput=mix;
    const pat=h('div','sc-row sc-scroll');
    STORY_PATTERNS.forEach(([k,label])=>pat.appendChild(chip(label,(st.bg.pattern||'none')===k,()=>{if(st.bg.type==='photo')st.bg={type:'gradient',colors:STORY_BG_PRESETS[0],pattern:k};else st.bg.pattern=k;draw();buildPanel()})));
    const photoBtn=chip(st.photoBase?'📷 写真を変更':'📷 写真から選ぶ',st.bg.type==='photo',async()=>{
      try{
        const f=await pick();if(!f)return;
        if(!String(f.type||'').startsWith('image/')){toast('画像を選んでください');return}
        const c=await storyLoadPhoto(f);st.photoBase=c;st.photo={scale:1,ox:0,oy:0};st.bg={type:'photo',colors:['#000']};storyApplyFilter(st);st.tool='filter';buildPanel();draw();
      }catch(error){toast(error.message||'写真を読み込めませんでした')}
    },'wide');
    const hint=h('small',null,'色・グラデーション・柄を選べる。写真は背景にして、あとから文字やスタンプを重ねられる。');
    panel.append(grid,rowOf(h('span','sc-lbl','好きな色'),custom,second),h('div','sc-lbl','柄'),pat,photoBtn,hint);
  }
  function textPanel(){
    const l=st.sel&&st.sel.kind==='text'?st.sel:null;
    const add=chip('＋ 文字を追加',false,()=>{newText('テキスト');buildPanel();const t=panel.querySelector('textarea');if(t){t.focus();t.select()}},'wide');
    if(!l){panel.append(add,h('small',null,'画面の文字を触ると編集できる。ドラッグで移動、2本指で拡大・回転。'));return}
    const ta=h('textarea','sc-text');ta.value=l.text;ta.maxLength=120;ta.rows=2;ta.placeholder='文字を入力';
    ta.oninput=()=>{l.text=ta.value||' ';draw()};
    const colors=h('div','sc-swatches sc-scroll');STORY_TEXT_COLORS.forEach(c=>colors.appendChild(swatch(c,l.color===c,()=>{l.color=c;draw();buildPanel()})));
    const ci=h('input','sc-color');ci.type='color';ci.value=l.color;ci.oninput=()=>{l.color=ci.value;draw()};colors.appendChild(ci);
    const fonts=h('div','sc-row sc-scroll');STORY_FONTS.forEach(([k,label,stack])=>{const b=chip(label,l.font===k,()=>{l.font=k;draw();buildPanel()});b.style.fontFamily=stack;fonts.appendChild(b)});
    const styles=h('div','sc-row sc-scroll');STORY_TEXT_STYLES.forEach(([k,label])=>styles.appendChild(chip(label,l.style===k,()=>{l.style=k;draw();buildPanel()})));
    const aligns=rowOf(chip('左',l.align==='left',()=>{l.align='left';draw();buildPanel()}),chip('中央',l.align==='center',()=>{l.align='center';draw();buildPanel()}),chip('右',l.align==='right',()=>{l.align='right';draw();buildPanel()}),chip('太字',!!l.bold,()=>{l.bold=!l.bold;draw();buildPanel()}));
    const ops=rowOf(chip('複製',false,()=>{const c={...l,x:Math.min(.9,l.x+.05),y:Math.min(.9,l.y+.05),m:null};addLayer(c);buildPanel()}),chip('前へ',false,()=>{const i=st.layers.indexOf(l);if(i<st.layers.length-1){st.layers.splice(i,1);st.layers.splice(i+1,0,l);draw()}}),chip('後ろへ',false,()=>{const i=st.layers.indexOf(l);if(i>0){st.layers.splice(i,1);st.layers.splice(i-1,0,l);draw()}}),chip('🗑 削除','',()=>{st.layers=st.layers.filter(x=>x!==l);st.sel=null;draw();buildPanel()},'danger'));
    panel.append(rowOf(add),ta,colors,fonts,styles,aligns,slider('大きさ',30,260,2,l.size,v=>{l.size=v;draw()}),slider('かたむき',-180,180,1,Math.round((l.rot||0)*180/Math.PI),v=>{l.rot=v*Math.PI/180;draw()}),ops);
  }
  function stickerPanel(){
    const grid=h('div','sc-emojis');
    STORY_STICKERS.forEach(e=>{const b=h('button','sc-emoji',e);b.type='button';b.onclick=()=>{addLayer({kind:'emoji',text:e,x:.5,y:.45,size:200,rot:0,color:'#fff',font:'sans',bold:false,align:'center',style:'plain'})};grid.appendChild(b)});
    const info=h('div','sc-row sc-scroll');
    STORY_INFO_STICKERS.forEach(([k,label])=>info.appendChild(chip(label,false,()=>{
      const d=new Date();let text='';
      if(k==='time')text=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
      else if(k==='date')text=(d.getMonth()+1)+'月'+d.getDate()+'日';
      else if(k==='tag')text='#KURO';
      else text='@'+(ME&&ME.handle||'me');
      newText(text,{size:76,style:'bg',color:'#ffffff'});st.tool='text';buildPanel();
    })));
    const sel=st.sel&&st.sel.kind==='emoji'?st.sel:null;
    panel.append(grid,h('div','sc-lbl','情報スタンプ'),info);
    if(sel)panel.append(slider('大きさ',60,520,4,sel.size,v=>{sel.size=v;draw()}),slider('かたむき',-180,180,1,Math.round((sel.rot||0)*180/Math.PI),v=>{sel.rot=v*Math.PI/180;draw()}),rowOf(chip('🗑 削除','',()=>{st.layers=st.layers.filter(x=>x!==sel);st.sel=null;draw();buildPanel()},'danger')));
  }
  function drawPanel(){
    const colors=h('div','sc-swatches sc-scroll');
    ['#ffffff','#000000','#ef4444','#f97316','#facc15','#22c55e','#06b6d4','#3b82f6','#8b5cf6','#ec4899'].forEach(c=>colors.appendChild(swatch(c,st.pen.color===c,()=>{st.pen.color=c;buildPanel()})));
    const ci=h('input','sc-color');ci.type='color';ci.value=st.pen.color;ci.oninput=()=>{st.pen.color=ci.value};colors.appendChild(ci);
    panel.append(h('small',null,'画面を指でなぞると描ける。'),colors,slider('太さ',4,80,1,st.pen.width,v=>{st.pen.width=v}),rowOf(chip('↩ 1つ戻す',false,()=>{st.strokes.pop();draw()}),chip('全部消す','',()=>{st.strokes=[];draw()},'danger')));
  }
  function filterPanel(){
    if(!st.photoBase){
      const b=chip('📷 写真を選ぶ',false,()=>tabBtns.bg.click(),'wide');
      panel.append(h('small',null,'写真を背景にすると、フィルターや位置合わせが使える。'),b);return;
    }
    const fl=h('div','sc-row sc-scroll');
    STORY_FILTERS.forEach(([k,label])=>fl.appendChild(chip(label,st.filter===k,()=>{st.filter=k;storyApplyFilter(st);draw();buildPanel()})));
    panel.append(h('div','sc-lbl','フィルター'),fl,
      slider('ズーム',100,300,1,Math.round(st.photo.scale*100),v=>{st.photo.scale=v/100;draw()}),
      rowOf(chip('ふち暗く',st.vignette,()=>{st.vignette=!st.vignette;draw();buildPanel()}),chip('位置を戻す',false,()=>{st.photo={scale:1,ox:0,oy:0};draw();buildPanel()}),chip('写真を外す','',()=>{st.photoBase=st.photoCanvas=null;st.bg={type:'gradient',colors:STORY_BG_PRESETS[0],pattern:'none'};st.tool='bg';buildPanel();draw()},'danger')),
      h('small',null,'写真は画面をドラッグして位置を動かせる（文字のないところ）。'));
  }
  function buildPanel(){
    panel.innerHTML='';
    Object.keys(tabBtns).forEach(k=>tabBtns[k].classList.toggle('on',k===st.tool));
    canvas.style.touchAction='none';canvas.dataset.tool=st.tool;
    ({bg:bgPanel,text:textPanel,sticker:stickerPanel,draw:drawPanel,filter:filterPanel})[st.tool]();
  }

  /* ----- ポインター操作（移動・2本指で拡大回転・お絵かき・写真の移動） ----- */
  const ptrs=new Map();let drag=null,gesture=null;
  const toCanvas=e=>{const r=canvas.getBoundingClientRect();return [(e.clientX-r.left)/r.width*STORY_CANVAS_W,(e.clientY-r.top)/r.height*STORY_CANVAS_H]};
  canvas.addEventListener('pointerdown',e=>{
    e.preventDefault();try{canvas.setPointerCapture(e.pointerId)}catch(_){}
    const [x,y]=toCanvas(e);ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(ptrs.size===2&&st.sel){
      const [a,b]=[...ptrs.values()];
      gesture={size:st.sel.size,rot:st.sel.rot||0,d:Math.hypot(a.x-b.x,a.y-b.y)||1,ang:Math.atan2(b.y-a.y,b.x-a.x)};drag=null;st.current=null;return;
    }
    if(ptrs.size>1)return;
    if(st.tool==='draw'){st.current={color:st.pen.color,width:st.pen.width,pts:[[x,y]]};draw();return}
    const hit=storyHitLayer(st,x,y);
    if(hit){
      const was=st.sel===hit;st.sel=hit;
      drag={layer:hit,dx:x-hit.x*STORY_CANVAS_W,dy:y-hit.y*STORY_CANVAS_H,moved:false,was};
      if(st.tool!=='text'&&hit.kind==='text'){st.tool='text';buildPanel()}else if(hit.kind==='emoji'&&st.tool!=='sticker'){st.tool='sticker';buildPanel()}else if(!was)buildPanel();
    }else{
      if(st.sel){st.sel=null;buildPanel()}
      if(st.bg.type==='photo'&&st.photoCanvas)drag={photo:true,sx:x,sy:y,ox:st.photo.ox,oy:st.photo.oy};
    }
    draw();
  });
  canvas.addEventListener('pointermove',e=>{
    if(!ptrs.has(e.pointerId))return;
    ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(gesture&&ptrs.size>=2&&st.sel){
      const [a,b]=[...ptrs.values()],d=Math.hypot(a.x-b.x,a.y-b.y)||1,ang=Math.atan2(b.y-a.y,b.x-a.x);
      st.sel.size=Math.max(24,Math.min(560,gesture.size*d/gesture.d));st.sel.rot=gesture.rot+(ang-gesture.ang);draw();return;
    }
    const [x,y]=toCanvas(e);
    if(st.current){st.current.pts.push([x,y]);draw();return}
    if(!drag)return;
    if(drag.layer){drag.moved=true;drag.layer.x=Math.min(1.1,Math.max(-.1,(x-drag.dx)/STORY_CANVAS_W));drag.layer.y=Math.min(1.1,Math.max(-.1,(y-drag.dy)/STORY_CANVAS_H))}
    else if(drag.photo){st.photo.ox=drag.ox+(x-drag.sx)/STORY_CANVAS_W;st.photo.oy=drag.oy+(y-drag.sy)/STORY_CANVAS_H}
    draw();
  });
  const endPtr=e=>{
    ptrs.delete(e.pointerId);
    if(st.current&&ptrs.size===0){st.strokes.push(st.current);st.current=null;draw()}
    if(ptrs.size<2)gesture=null;
    if(ptrs.size===0){
      if(drag&&drag.layer&&!drag.moved&&drag.was&&drag.layer.kind==='text'){const t=panel.querySelector('textarea');if(t){t.focus();t.select()}}
      drag=null;
    }
  };
  canvas.addEventListener('pointerup',endPtr);canvas.addEventListener('pointercancel',endPtr);

  const hasContent=()=>st.layers.length>0||st.strokes.length>0||st.bg.type==='photo';
  const close=()=>{cancelAnimationFrame(raf);document.removeEventListener('keydown',onKey);ov.remove()};
  const onKey=e=>{if(e.key==='Escape'){if(hasContent()&&!confirm('編集中の内容は破棄されるよ。閉じる？'))return;close()}};
  document.addEventListener('keydown',onKey);
  closeBtn.onclick=()=>{if(hasContent()&&!confirm('編集中の内容は破棄されるよ。閉じる？'))return;close()};

  postBtn.onclick=async()=>{
    if(st.busy)return;
    if(!hasContent()&&st.bg.pattern==='none'&&st.bg.colors===STORY_BG_PRESETS[0]){toast('背景に写真を選ぶか、文字やスタンプを追加してね');return}
    st.busy=true;postBtn.disabled=true;postBtn.textContent='投稿中…';
    try{
      st.sel=null;const out=document.createElement('canvas');out.width=STORY_CANVAS_W;out.height=STORY_CANVAS_H;
      renderStoryScene(out.getContext('2d'),st,{guides:false});
      const blob=await new Promise(r=>out.toBlob(r,'image/jpeg',.9));
      if(!blob)throw new Error('画像を作成できませんでした');
      const file=new File([blob],'story-'+Date.now()+'.jpg',{type:'image/jpeg',lastModified:Date.now()});
      const img=await API.upload(file);
      await API.createStory({text:'',img});
      close();await loadStories();openStoryGroup(ME.id);toast('ストーリーを投稿しました');
    }catch(error){toast(error.message||'ストーリーを投稿できませんでした');st.busy=false;postBtn.disabled=false;postBtn.textContent='投稿'}
  };

  ov.append(top,wrap,tabs,panel);document.body.appendChild(ov);
  buildPanel();draw();
}

export function openStoryGroup(uid){
  const show=()=>{
    purgeExpiredStories();
    storyGroup=storyList.filter(s=>String(s.uid)===String(uid)&&storyExpiresAt(s)>Date.now()).sort((a,b)=>a.ts-b.ts);
    storyIndex=0;if(!storyGroup.length)return;
    setupStorySwipe();
    $('#storyviewer').hidden=false;renderStoryViewer();
  };
  if(!window.KuroSNSFeatures||typeof window.KuroSNSFeatures.loadStyle!=='function')return show();
  return window.KuroSNSFeatures.loadStyle('story-viewer').then(show).catch(error=>{
    console.error('KURO SNS story viewer stylesheet failed:',error);
    if(typeof toast==='function')toast('ストーリーを表示できませんでした。再度お試しください。');
  });
}

export function renderStoryViewer(){
  const s=storyGroup[storyIndex];if(!s){$('#storyviewer').hidden=true;return}
  if(storyExpiresAt(s)<=Date.now()){purgeExpiredStories();return}
  markStorySeen(s);
  scheduleStoryExpiry();
  $('#storyowner').textContent=s.name;$('#storyowner').title='@'+s.handle;
  let headAv=$('#storyheadav');
  if(!headAv){headAv=h('span','story-head-av');headAv.id='storyheadav';$('#storyowner').parentElement.insertBefore(headAv,$('#storyowner'))}
  headAv.replaceChildren(av(s.name,34,s.avatar));
  const age=ago(s.ts);$('#storytime').textContent=age==='たった今'?age:age+'前';
  const progress=$('#storyprogress');progress.innerHTML='';
  storyGroup.forEach((x,i)=>{const bar=h('i');if(i<storyIndex)bar.classList.add('done');if(i===storyIndex){bar.classList.add('current');bar.style.setProperty('--story-ms',storyDurationMs(x)+'ms')}progress.appendChild(bar)});
  const content=$('#storycontent');content.innerHTML='';
  const ownerHeader=$('#storyowner').parentElement;
  let reportButton=$('#storyreport');
  if(!reportButton){reportButton=h('button','iconbtn','⚑');reportButton.id='storyreport';reportButton.type='button';reportButton.title='ストーリーを通報';reportButton.setAttribute('aria-label','ストーリーを通報');reportButton.style.cssText='margin-left:10px;color:#fff;background:#0004;border-radius:8px;padding:5px 9px';ownerHeader.appendChild(reportButton)}
  reportButton.hidden=String(s.uid)===String(ME.id);
  reportButton.onclick=()=>window.KuroSNSReportContent('story',s.id,'ストーリー');
  if(s.img){const im=h('img','story-image');im.src=s.img;im.alt='ストーリー画像';content.appendChild(im)}
  if(s.text){
    const caption=h('div','story-caption',s.text);
    if(s.text.length>75){
      caption.classList.add('is-expandable');
      caption.setAttribute('role','button');caption.setAttribute('tabindex','0');
      caption.setAttribute('aria-label','ストーリーの文章を展開');
      caption.setAttribute('aria-expanded','false');
      const toggleCaption=event=>{
        event.preventDefault();event.stopPropagation();
        const expanded=caption.classList.toggle('expanded');
        caption.setAttribute('aria-expanded',String(expanded));
        caption.setAttribute('aria-label',expanded?'ストーリーの文章を閉じる':'ストーリーの文章を展開');
      };
      caption.addEventListener('click',toggleCaption);
      caption.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){toggleCaption(event)}});
    }
    content.appendChild(caption);
  }
  $('#storyprev').disabled=storyIndex===0;
  $('#storynext').textContent=storyIndex===storyGroup.length-1?'閉じる':'次へ';
  $('#storydelete').hidden=String(s.uid)!==String(ME.id);
  const interactions=$('#storyinteractions'),canInteract=String(s.uid)!==String(ME.id);
  interactions.hidden=!canInteract;
  $('#storyreplytext').value='';
  const reactions=$('#storyreactions');reactions.replaceChildren();
  if(canInteract){
    const choices=['❤️','😂','😮','🔥','👏'],stored=s.reactions||{};
    choices.forEach(emoji=>{
      const users=Array.isArray(stored[emoji])?stored[emoji].map(String):[],button=h('button','story-reaction',emoji+(users.length?' '+users.length:''));
      button.type='button';button.dataset.emoji=emoji;button.title=emoji+'でリアクション';
      button.setAttribute('aria-pressed',String(users.includes(String(ME.id))));
      reactions.appendChild(button);
    });
  }
}

export async function sendStoryReply(){
  const story=storyGroup[storyIndex],input=$('#storyreplytext'),text=input.value.trim();
  if(!story||String(story.uid)===String(ME.id)||!text)return;
  const send=$('#storyreplysend');if(send.disabled)return;send.disabled=true;
  try{
    const conversation=await API.createConv(story.handle);
    await API.sendMessage(conversation.id,{text,storyReply:{id:story.id,name:story.name,text:story.text||'',img:story.img||'',ts:story.ts}});
    input.value='';closeStoryViewer();go('chat');await selectConv(conversation);
    toast('ストーリーに返信しました');
  }catch(error){toast(error.message||'ストーリーに返信できませんでした')}
  finally{send.disabled=false}
}

export function closeStoryViewer(){$('#storyviewer').hidden=true}

/* ストーリーを上下にスワイプ: 上=次、下=前（ショート動画のように）。端では前後の人のストーリーへ移る。 */
/* ストーリーの表示時間: 文字が多いほど少し長く（5〜15秒） */
function storyDurationMs(story){const n=String(story&&story.text||'').length;return Math.min(15000,Math.max(5000,4000+n*70))}
/* ホーム: 下にスクロールするとストーリーの列を引っ込め、上にスクロールすると戻す */
let storiesAutoHideReady=false;
function setupStoriesAutoHide(){
  const scroller=$('#feed'),bar=$('#stories');
  if(storiesAutoHideReady||!scroller||!bar)return;
  storiesAutoHideReady=true;
  let last=scroller.scrollTop,lockUntil=0;
  scroller.addEventListener('scroll',()=>{
    const top=scroller.scrollTop,delta=top-last;last=top;
    if(Date.now()<lockUntil)return;
    let collapse=null;
    if(top<=12)collapse=false;else if(delta>8)collapse=true;else if(delta<-8)collapse=false;
    if(collapse!==null&&bar.classList.contains('stories-collapsed')!==collapse){
      bar.classList.toggle('stories-collapsed',collapse);
      lockUntil=Date.now()+350;
    }
  },{passive:true});
}
let storySwipeReady=false;
function storyOwnerOrder(){
  const now=Date.now(),live=storyList.filter(s=>storyExpiresAt(s)>now),mineId=String(ME&&ME.id||'');
  const latest=new Map();
  live.forEach(s=>{const k=String(s.uid);latest.set(k,Math.max(latest.get(k)||0,Number(s.ts)||0))});
  const others=[...latest.keys()].filter(k=>k!==mineId).sort((a,b)=>latest.get(b)-latest.get(a));
  return (latest.has(mineId)?[mineId]:[]).concat(others);
}
function moveStoryOwner(step){
  purgeExpiredStories();
  const order=storyOwnerOrder(),cur=String(storyGroup[0]&&storyGroup[0].uid),i=order.indexOf(cur)+step;
  if(i<0||i>=order.length)return false;
  const next=storyList.filter(s=>String(s.uid)===order[i]&&storyExpiresAt(s)>Date.now()).sort((a,b)=>a.ts-b.ts);
  if(!next.length)return false;
  storyGroup=next;storyIndex=step>0?0:next.length-1;renderStoryViewer();return true;
}
export function storySwipe(direction){
  if(!storyGroup.length)return;
  if(direction==='up'){
    if(storyIndex<storyGroup.length-1){storyIndex++;renderStoryViewer()}
    else if(!moveStoryOwner(1))closeStoryViewer();
  }else if(direction==='down'){
    if(storyIndex>0){storyIndex--;renderStoryViewer()}
    else moveStoryOwner(-1);
  }
}
function setupStorySwipe(){
  const stage=$('#storyviewer .story-stage');
  if(storySwipeReady||!stage)return;
  storySwipeReady=true;
  const setPaused=on=>stage.classList.toggle('story-paused',on);
  stage.addEventListener('pointerdown',event=>{if(!(event.target.closest&&event.target.closest('input,textarea,button.story-reaction,#storyreplysend,#storyclose,#storydelete,#storyreport')))setPaused(true)});
  ['pointerup','pointercancel','pointerleave'].forEach(type=>stage.addEventListener(type,()=>setPaused(false)));
  $('#storyprogress').addEventListener('animationend',event=>{if(event.target.classList&&event.target.classList.contains('current'))storySwipe('up')});
  stage.addEventListener('mousedown',event=>{if(event.target.closest&&event.target.closest('.story-reaction'))event.preventDefault()});
  let startX=0,startY=0,startAt=0,tracking=false;
  const ignore=target=>target&&target.closest&&target.closest('input,textarea,.story-reaction,#storyreplysend,#storyclose,#storydelete,#storyreport,.story-caption.expanded');
  stage.addEventListener('pointerdown',event=>{
    if(event.pointerType==='mouse'&&event.button!==0)return;
    tracking=!ignore(event.target);startX=event.clientX;startY=event.clientY;startAt=Date.now();
  });
  stage.addEventListener('pointercancel',()=>{tracking=false});
  stage.addEventListener('pointerup',event=>{
    if(!tracking)return;tracking=false;
    const dx=event.clientX-startX,dy=event.clientY-startY;
    if(Math.abs(dy)<60||Math.abs(dy)<Math.abs(dx)*1.5||Date.now()-startAt>900)return;
    event.preventDefault();
    stage.dataset.swiped='1';setTimeout(()=>{delete stage.dataset.swiped},0);
    storySwipe(dy<0?'up':'down');
  });
  /* スワイプのあとに前へ/次へのタップとして誤作動しないようにする */
  stage.addEventListener('click',event=>{if(stage.dataset.swiped){event.stopPropagation();event.preventDefault()}},true);
}

export function postMediaList(post){
  let media=Array.isArray(post&&post.media)?post.media:[];
  if(!media.length&&post&&post.video)media=[post.video];
  if(!media.length&&post&&post.img)media=[{url:post.img,type:'image'}];
  return media.map(item=>{
    const url=typeof item==='string'?item:String(item&&item.url||'');
    const type=item&&typeof item==='object'&&(item.type==='video'||item.resourceType==='video'||item.resource_type==='video')?'video':'image';
    return {url,type};
  }).filter(item=>/^https:\/\//i.test(item.url));
}

export function quotePreviewCard(post){
  const card=h('div','quoted-post'),head=h('div','quoted-post-head');
  const identity=h('button','quoted-post-name',(post.name||'ユーザー')+(post.handle?' @'+post.handle:''));
  identity.type='button';identity.onclick=e=>{e.stopPropagation();if(post.handle)openUser(post.handle)};
  head.append(identity,h('span','quoted-post-time',post.ts?ago(post.ts):''));
  const content=h('div','quoted-post-body');rich(content,post.text||'');
  card.append(head,content);
  const media=postMediaList(post)[0];
  if(media){const url=safeImg(media.url);if(url){if(media.type==='video'){const video=h('video','quoted-post-media');video.src=url;video.controls=true;video.playsInline=true;video.preload='none';card.appendChild(video)}else{const image=h('img','quoted-post-media');image.src=optimizedImageUrl(url);image.loading='lazy';image.decoding='async';image.alt='引用元の添付画像';card.appendChild(image)}}}
  card.onclick=e=>e.stopPropagation();
  return card;
}

export function syncPostLikeState(postId,liked,likes){
  const id=String(postId||''),state={liked:!!liked,likes:Math.max(0,Number(likes)||0)};
  if(!id)return;
  const postCache=window.KuroPostCache;
  const cachedPost=postCache&&typeof postCache.get==='function'?postCache.get(id):null;
  if(cachedPost)Object.assign(cachedPost,state);
  if(typeof feedViewCache!=='undefined'){
    feedViewCache.forEach(entry=>{
      (Array.isArray(entry&&entry.items)?entry.items:[]).forEach(item=>{
        if(String(item.id)===id)Object.assign(item,state);
      });
    });
  }
  feedVirtualizer.update(id,state);
  document.querySelectorAll('#posts .post[data-post-id]').forEach(article=>{
    if(String(article.dataset.postId)!==id)return;
    const button=article.querySelector('.act.like');
    if(!button)return;
    button.classList.toggle('on',state.liked);
    button.setAttribute('aria-pressed',String(state.liked));
    button.setAttribute('aria-label',state.liked?'いいねを解除':'いいね');
    button.title=state.liked?'いいねを解除':'いいね';
    const countNode=button.querySelector('.cnt');
    if(countNode)countNode.textContent=String(state.likes);
  });
}

export function syncPostRepostState(postId,reposted,reposts){
  const id=String(postId||''),state={reposted:!!reposted,reposts:Math.max(0,Number(reposts)||0)};
  if(!id)return;
  const postCache=window.KuroPostCache;
  const cachedPost=postCache&&typeof postCache.get==='function'?postCache.get(id):null;
  if(cachedPost)Object.assign(cachedPost,state);
  if(typeof feedViewCache!=='undefined'){
    feedViewCache.forEach(entry=>{
      (Array.isArray(entry&&entry.items)?entry.items:[]).forEach(item=>{
        if(String(item.id)===id)Object.assign(item,state);
      });
    });
  }
  feedVirtualizer.update(id,state);
  document.querySelectorAll('#posts .post[data-post-id]').forEach(article=>{
    if(String(article.dataset.postId)!==id)return;
    const button=article.querySelector('.act.rt');
    if(!button)return;
    button.classList.toggle('on',state.reposted);
    button.setAttribute('aria-pressed',String(state.reposted));
    button.setAttribute('aria-label',state.reposted?'リポストを解除':'リポスト');
    const countNode=button.querySelector('.cnt');
    if(countNode)countNode.textContent=String(state.reposts);
  });
}

export function syncSavedPostState(postId,saved,post){
  const id=String(postId||'');
  if(!id)return;
  const statePost={...(post||{}),id,saved:!!saved};
  feedViewCache.forEach((entry,key)=>{
    const parts=String(key).split('::'),isSavedTab=parts[0]==='saved';
    const query=parts[1]||'',tag=parts[2]||'',collectionId=parts[3]||'';
    let found=false;
    entry.items=(Array.isArray(entry.items)?entry.items:[]).filter(item=>{
      if(String(item.id)!==id)return true;
      found=true;
      if(isSavedTab&&!saved)return false;
      Object.assign(item,{saved:!!saved});
      return true;
    });
    if(isSavedTab&&saved&&!found&&!collectionId&&(!query||String(statePost.text||'').toLowerCase().includes(query.toLowerCase()))&&(!tag||postHashtagMatches(statePost.text,tag))){
      entry.items.unshift(statePost);
    }
  });
  feedVirtualizer.update(id,{saved:!!saved});
  if(!saved&&feed.tab==='saved'){
    feedVirtualizer.remove(id);
    const empty=$('#empty');
    if(empty&&!feedVirtualizer.count){empty.textContent=feedEmptyMessage('saved');empty.style.display='block'}
    return;
  }
  const article=document.querySelector('#posts .post[data-post-id="'+CSS.escape(id)+'"]');
  if(!article)return;
  const button=article.querySelector('.act.save');
  if(button){
    button.classList.toggle('on',!!saved);
    button.setAttribute('aria-pressed',String(!!saved));
    button.setAttribute('aria-label',saved?'保存を解除':'保存');
  }
}

export function postEl(p,full){
  cachePost(p);
  const a=h('article','post text'),b=h('div','post-content');a.dataset.postId=p.id||'';a.dataset.postUid=p.uid||'';b.style.cssText='flex:1;min-width:0';
  const top=h('div','post-header-row');top.style.cssText='display:flex;align-items:center;gap:6px;flex-wrap:wrap';
  const nm=h('span','name',p.name);nm.onclick=()=>openUser(p.handle);
  top.append(nm,h('span','meta','@'+p.handle+' · '+ago(p.ts)));
  if(p.editedAt)top.appendChild(h('span','kuro-edited-label','編集済み'));
  if(p.pinned)top.appendChild(h('span','kuro-pinned-label','プロフィール固定'));
  const tools=h('div','post-tools');
  if(p.mine){
    if(!REMOTE){
      const pin=h('button','post-tool',p.pinned?'固定解除':'固定');pin.type='button';pin.setAttribute('aria-pressed',String(!!p.pinned));
      pin.onclick=async()=>{pin.disabled=true;try{await API.setPinnedPost(p.pinned?null:p.id);toast(p.pinned?'固定を解除しました':'プロフィール上部に固定しました');if($('#view-profile').classList.contains('active'))await loadProfile();if($('#view-home').classList.contains('active'))await loadFeed()}catch(error){toast(error.message||'投稿を固定できませんでした')}finally{pin.disabled=false}};
      tools.appendChild(pin);
      const edit=h('button','post-tool','編集');edit.type='button';edit.onclick=()=>openPostEditor(p);tools.appendChild(edit);
    }
    const del=h('button','del','削除');del.type='button';del.onclick=async e=>{e.stopPropagation();if(!await ask('この投稿を削除しますか?',false))return;await API.deletePost(p.id);removeDeletedPostFromCaches(p.id);toast('削除しました');if(full)go(lastView,true)};
    tools.appendChild(del);
  }else{
    const menu=h('button','post-menu-btn','⋯');menu.type='button';menu.setAttribute('aria-label','投稿メニュー');menu.onclick=e=>{e.stopPropagation();openPostSafetyMenu(p)};tools.appendChild(menu);
  }
  top.appendChild(tools);
  const body=h('div','body');rich(body,p.text||'');
  b.append(top,body);
  if(p.quotedPost)b.appendChild(quotePreviewCard(p.quotedPost));
  else if(p.quoteUnavailable)b.appendChild(h('div','quoted-post quoted-post-unavailable','引用元の投稿は表示できません'));
  postMediaList(p).forEach(media=>{
    const sourceUrl=safeImg(media.url);if(!sourceUrl)return;
    if(media.type==='video'){
      const video=h('video','post-video');video.src=sourceUrl;video.controls=true;video.playsInline=true;video.preload='none';video.setAttribute('aria-label','投稿動画');b.appendChild(video);
    }else{
      const image=h('img','pimg');image.src=optimizedImageUrl(sourceUrl);image.loading='lazy';image.decoding='async';image.alt='添付画像';b.appendChild(image);
    }
  });
  const ac=h('div','actions');
  const btn=(icon,label,n,cls,fn)=>{const x=h('button','act'+(cls?' '+cls:''));x.setAttribute('aria-label',label);x.append(ic(icon));if(n!=null)x.appendChild(h('span','cnt',n));x.onclick=fn;return x};
  ac.appendChild(btn('reply','返信',p.replies||0,'',()=>{if(full){const panel=a.closest('.inline-thread'),input=panel&&panel.querySelector('textarea');if(input){input.dataset.parentPostId=String(p.id);input.placeholder='返信先: @'+(p.handle||'ユーザー');input.focus()}else{window.Kuro.setReplyParent(p.id);$('#rtext').focus()}}else openInlineThread(p.id,a)}));
  [['repost','リポスト','reposts','reposted','rt','repost'],['heart','いいね','likes','liked','like','like']].forEach(([icon,label,key,flag,cls,kind])=>{
    let n=Math.max(0,Number(p[key])||0),on=!!p[flag];
    const x=btn(icon,label,n,cls,async()=>{});
    x.classList.toggle('on',on);
    if(kind==='repost'){
      x.setAttribute('aria-pressed',String(on));
      x.setAttribute('aria-label',on?'リポストを解除':'リポスト');
      x.onclick=async()=>{
        if(x.disabled)return;
        const previousOn=on,previousCount=n,next=!on;
        const optimisticCount=Math.max(0,previousCount+(next?1:-1));
        const apply=(value,count)=>{
          on=!!value;n=Math.max(0,Number(count)||0);
          p.reposted=on;p.reposts=n;
          x.classList.toggle('on',on);
          x.setAttribute('aria-pressed',String(on));
          x.setAttribute('aria-label',on?'リポストを解除':'リポスト');
          x.title=on?'リポストを解除':'リポスト';
          const countNode=x.querySelector('.cnt');if(countNode)countNode.textContent=String(n);
          syncPostRepostState(p.id,on,n);
        };
        x.disabled=true;
        apply(next,optimisticCount);
        try{
          const result=await API.react(p.id,'repost',next);
          const responseCount=result&&(result.reposts??result.repost_count);
          const confirmedCount=responseCount===undefined?optimisticCount:Math.max(0,Number(responseCount)||0);
          const confirmedOn=result&&typeof result.reposted==='boolean'?result.reposted:next;
          apply(confirmedOn,confirmedCount);
        }catch(error){
          apply(previousOn,previousCount);
          toast(error.message||'リポストできませんでした');
        }finally{x.disabled=false}
      };
    }else{
      x.setAttribute('aria-pressed',String(on));
      x.setAttribute('aria-label',on?'いいねを解除':'いいね');
      x.title=on?'いいねを解除':'いいね';
      x.onclick=async()=>{
        if(x.disabled)return;
        const previousOn=on,previousCount=n,next=!on;
        const optimisticCount=Math.max(0,previousCount+(next?1:-1));
        const apply=(value,count)=>{
          on=!!value;n=Math.max(0,Number(count)||0);
          p.liked=on;p.likes=n;
          x.classList.toggle('on',on);
          x.setAttribute('aria-pressed',String(on));
          x.setAttribute('aria-label',on?'いいねを解除':'いいね');
          x.title=on?'いいねを解除':'いいね';
          const countNode=x.querySelector('.cnt');if(countNode)countNode.textContent=String(n);
          syncPostLikeState(p.id,on,n);
        };
        x.disabled=true;
        apply(next,optimisticCount);
        try{
          const result=await API.react(p.id,'like',next);
          const responseCount=result&&(result.likes??result.like_count);
          const confirmedCount=responseCount===undefined?optimisticCount:Math.max(0,Number(responseCount)||0);
          const confirmedOn=result&&typeof result.liked==='boolean'?result.liked:next;
          apply(confirmedOn,confirmedCount);
          
        }catch(error){
          apply(previousOn,previousCount);
          toast(error.message||'いいねできませんでした');
        }finally{x.disabled=false}
      };
    }
    ac.appendChild(x);
  });
  ac.appendChild(btn('share','引用',Number(p.quoteCount)||0,'quote-post-btn',e=>{e.stopPropagation();openQuoteComposer(p)}));
  {let on=!!p.saved;const x=btn('bookmark','保存',null,'save',async()=>{
    if(x.disabled)return;
    const previous=on,v=!on;x.disabled=true;on=v;p.saved=v;
    x.classList.toggle('on',on);x.setAttribute('aria-pressed',String(on));
    try{
      await API.react(p.id,'save',v);
      syncSavedPostState(p.id,v,p);
      toast(v?'保存しました':'保存を解除しました');
    }catch(error){
      on=previous;p.saved=previous;x.classList.toggle('on',on);x.setAttribute('aria-pressed',String(on));
      syncSavedPostState(p.id,previous,p);
      toast(error.message||'保存状態を更新できませんでした');
    }finally{x.disabled=false}
  });x.classList.toggle('on',on);x.setAttribute('aria-pressed',String(on));ac.appendChild(x)}
  if(feed.tab==='saved'&&p.saved&&!REMOTE){
    const organize=h('button','post-tool','保存先を整理');organize.type='button';organize.onclick=()=>openPostCollectionDialog(p);ac.appendChild(organize);
    if(p.collectionId){const dataLabel=h('span','kuro-collection-label',p.collectionName||'コレクション');dataLabel.title='保存先にコレクションを設定済み';ac.appendChild(dataLabel)}
  }
  b.appendChild(ac);const A=av(p.name,48,p.avatar);A.onclick=()=>openUser(p.handle);a.append(A,b);return a;
}

export function openUser(hd){viewHandle=hd===ME.handle?null:hd;go('profile')}

export function applyFeedDensity(){const posts=$('#posts'),button=$('#feed-density');posts.classList.toggle('compact-feed',compactFeed);button.textContent='表示: '+(compactFeed?'コンパクト':'標準');button.setAttribute('aria-pressed',String(compactFeed))}

export function getDiscoverDataShared(force=false){
  if(!force&&discoverDataCache&&Date.now()-discoverDataCacheAt<300000)return Promise.resolve(discoverDataCache);
  if(!discoverDataPromise)discoverDataPromise=Promise.resolve().then(getDiscoverData).then(data=>{discoverDataCache=data;discoverDataCacheAt=Date.now();return data}).finally(()=>{discoverDataPromise=null});
  return discoverDataPromise;
}

export async function loadTrends(){
  const requestId=++trendsRequestId;
  try{
    const l=await API.trends();if(requestId!==trendsRequestId)return;
    const box=$('#trends');box.innerHTML='';
    l.forEach((t,index)=>{
      const b=h('button','trend',t.tag),detail=h('span',null,(index<3?'🔥 人気 ・ ':'')+Number(t.count||0)+'件の投稿');
      b.append(detail);b.onclick=()=>searchHashtag(t.tag);box.appendChild(b);
    });
    if(!l.length)box.appendChild(h('div','hint','#ハッシュタグを付けて投稿すると、ここに表示されます'));
  }catch(error){if(requestId===trendsRequestId)console.warn('トレンドの読み込みに失敗しました',error)}
}

export async function loadUsers(){
  const requestId=++usersRequestId,queryValue=feed.q;
  const data=(!REMOTE||!discoverSnapshot)?await getDiscoverDataShared():discoverSnapshot;
  if(requestId!==usersRequestId||queryValue!==feed.q)return;
  discoverSnapshot=data;
  const query=queryValue.replace(/^[#@]/,'').toLowerCase(),box=$('#sugg');box.innerHTML='';
  const users=(data.users||[]).filter(u=>!query||u.name.toLowerCase().includes(query)||u.handle.toLowerCase().includes(query))
    .sort((a,b)=>(b.score||0)-(a.score||0)).slice(0,4);
  users.forEach(u=>{
    const row=h('div','who'),t=h('div','t',u.name);
    const reason=(u.commonFollowing||[]).length?'共通フォロー '+u.commonFollowing.length+'人':(u.interestMatches||[]).length?'興味が近い':'最近の投稿からおすすめ';
    t.appendChild(h('span',null,'@'+u.handle+' ・ '+reason));
    const follow=h('button','btn'+(u.isFollowing?' fol':''),u.isFollowing?'フォロー中':'フォロー');
    follow.onclick=async e=>{e.stopPropagation();follow.disabled=true;try{await followAndPush(u.handle,!u.isFollowing,u.id);await loadUsers();await loadDiscover({force:true});await badges()}catch(error){toast(error.message||'フォローを更新できませんでした')}finally{follow.disabled=false}};
    row.style.cursor='pointer';row.onclick=()=>openUser(u.handle);row.append(av(u.name,40,u.avatar),t,follow);box.appendChild(row);
  });
  if(!users.length)box.appendChild(h('div','hint',query?'該当するユーザーがいません':'おすすめできるユーザーがまだいません'));
}

export function readDiscoverPrefs(){
  try{return JSON.parse(localStorage.getItem(DISCOVER_PREFS_KEY+':'+(ME&&ME.id||'guest'))||'[]')}catch(_){return[]}
}

export function writeDiscoverPrefs(tags){
  try{localStorage.setItem(DISCOVER_PREFS_KEY+':'+(ME&&ME.id||'guest'),JSON.stringify(tags))}catch(_){}
}

export async function getDiscoverData(){
  if(typeof API.discoverUsers==='function')return API.discoverUsers();
  const candidates=await API.users('');
  const ownResult=await API.feed({author:ME.id,tab:'latest'});
  const ownPosts=ownResult.items||[];
  const tagsOf=text=>extractSearchHashtags(text);
  const ownTags=new Set([...ownPosts.flatMap(p=>tagsOf(p.text)),...readDiscoverPrefs()]);
  const options={};
  const rows=await Promise.all(candidates.slice(0,20).map(async user=>{
    let posts=[];
    try{const result=await API.feed({author:user.id,tab:'latest'});posts=result.items||[]}catch(_){}
    posts.forEach(post=>tagsOf(post.text).forEach(tag=>options[tag]=(options[tag]||0)+1));
    const tags=new Set(posts.flatMap(post=>tagsOf(post.text)));
    const interestMatches=[...tags].filter(tag=>ownTags.has(tag));
    const lastActiveAt=posts.reduce((max,p)=>Math.max(max,p.ts||0),0);
    const hours=lastActiveAt?Math.max(0,(Date.now()-lastActiveAt)/36e5):Infinity;
    const activityScore=hours<24?5:hours<168?3:hours<720?1:0;
    return{...user,posts:posts.length,interestMatches,contentMatches:[],commonFollowing:[],commonFollowers:[],isMutual:user.isMutual===true,lastActiveAt,activityScore,score:interestMatches.length*6+activityScore,reasons:[...(interestMatches.length?['興味タグ一致: '+interestMatches.map(t=>'#'+t).join('・')]:[]),...(hours<24?['24時間以内に活動']:hours<168?['最近活動']:[])]};
  }));
  return{users:rows,interestOptions:Object.entries(options).sort((a,b)=>b[1]-a[1]).map(([tag,count])=>({tag,count})),selectedInterests:readDiscoverPrefs()};
}

export async function saveDiscoverInterests(tags){
  const clean=[...new Set(tags)].slice(0,8);
  if(typeof API.setInterests==='function')await API.setInterests(clean);
  else writeDiscoverPrefs(clean);
}

export function discoverCard(user){
  const card=h('article','discover-card'),avatar=av(user.name,48,user.avatar),main=h('div','discover-card-main');
  const head=h('div','discover-card-head'),identity=h('div'),name=h('button','discover-card-name',user.name);
  name.type='button';name.onclick=()=>openUser(user.handle);
  identity.append(name,h('span','discover-card-handle','@'+user.handle));
  const badges=h('div','discover-card-badges');
  if(user.isMutual)badges.appendChild(h('span','discover-badge mutual','相互フォロー'));
  if(user.commonFollowing&&user.commonFollowing.length)badges.appendChild(h('span','discover-badge','共通フォロー '+user.commonFollowing.length+'人'));
  if(user.commonFollowers&&user.commonFollowers.length)badges.appendChild(h('span','discover-badge','共通フォロワー '+user.commonFollowers.length+'人'));
  if(user.interestMatches&&user.interestMatches.length)badges.appendChild(h('span','discover-badge','興味 '+user.interestMatches.length+'件一致'));
  head.append(identity);
  if(user.lastActiveAt)head.appendChild(h('small','discover-card-handle',ago(user.lastActiveAt)));
  main.append(head,badges);
  if(user.bio)main.appendChild(h('div','discover-card-bio',user.bio));
  const why=(user.reasons||[]).slice(0,4);
  if(why.length)main.appendChild(h('div','discover-card-reason',why.join(' ・ ')));
  const common=(user.commonFollowing||[]).slice(0,3);
  const commonFollowers=(user.commonFollowers||[]).slice(0,2);
  if(common.length||commonFollowers.length){
    const shared=h('div','discover-card-reason','共通のつながり: ');
    [...common,...commonFollowers].forEach((person,index)=>{
      if(index)shared.append(document.createTextNode('、'));
      const link=h('button','profile-common-link',person.name);
      link.type='button';link.onclick=()=>openUser(person.handle);shared.appendChild(link);
    });
    main.appendChild(shared);
  }
  const actions=h('div','discover-card-actions');
  const profile=h('button','btn ghost','プロフィール');profile.type='button';profile.onclick=()=>openUser(user.handle);
  const follow=h('button','btn'+(user.isFollowing?' ghost':''),user.isFollowing?'フォロー中':'フォロー');
  follow.type='button';follow.onclick=async()=>{
    follow.disabled=true;
    try{
      await followAndPush(user.handle,!user.isFollowing,user.id);
      toast(user.isFollowing?'フォローを解除しました':'フォローしました');
      await loadDiscover({force:true});
      await loadUsers();
      await badges();
    }catch(error){toast(error.message||'フォローを更新できませんでした')}
    finally{follow.disabled=false}
  };
  actions.append(profile,follow);
  main.appendChild(actions);
  card.append(avatar,main);
  return card;
}

export function renderDiscover(data){
  $$('#discover-tabs button').forEach(button=>button.classList.toggle('on',button.dataset.discoverMode===discoverMode));
  let users=(data.users||[]).slice();
  if(discoverMode==='recommended'){
    users=users.filter(user=>!user.isFollowing).sort((a,b)=>(b.score||0)-(a.score||0)||(b.lastActiveAt||0)-(a.lastActiveAt||0));
  }else if(discoverMode==='active'){
    users=users.filter(user=>user.lastActiveAt).sort((a,b)=>(b.lastActiveAt||0)-(a.lastActiveAt||0));
  }else{
    users=users.filter(user=>!user.isFollowing&&((user.commonFollowing||[]).length||(user.commonFollowers||[]).length)).sort((a,b)=>((b.commonFollowing||[]).length+(b.commonFollowers||[]).length)-((a.commonFollowing||[]).length+(a.commonFollowers||[]).length));
  }
  const box=$('#discover-users');
  if(!box)return false;
  box.replaceChildren();
  if(!users.length){
    const messages={
      recommended:'おすすめユーザーはいません。',
      active:'最近活動したユーザーはいません。',
      common:'共通フォローはありません。'
    };
    box.appendChild(h('div','discover-no-results',messages[discoverMode]));
    return;
  }
  users.forEach(user=>box.appendChild(discoverCard(user)));
  return true;
}

export async function loadDiscover(options={}){
  if(!ME)return;
  const preserveScroll=options.preserveScroll===true,scrollRoot=$('#view-discover .feedscroll'),oldScrollTop=scrollRoot?scrollRoot.scrollTop:0;
  const requestId=++discoverRenderRequestId,userId=String(ME.id),box=$('#discover-users');
  if(box&&!box.children.length)box.appendChild(h('div','discover-no-results','読み込み中…'));
  try{
    const data=await getDiscoverDataShared(options.force===true);
    if(requestId!==discoverRenderRequestId||!ME||String(ME.id)!==userId)return;
    discoverSnapshot=data;renderDiscover(data);
    if(preserveScroll&&scrollRoot)scrollRoot.scrollTop=oldScrollTop;
  }catch(error){
    if(requestId!==discoverRenderRequestId)return;
    console.error('ユーザーのおすすめ取得に失敗しました',error);
    const errorBox=$('#discover-users');
    if(errorBox)errorBox.replaceChildren(h('div','discover-no-results','おすすめユーザーを取得できませんでした。時間をおいて再度お試しください。'));
  }
}
