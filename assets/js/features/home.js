/* KURO SNS desktop home module. Uses shared runtime state from core.js. */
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
  if(box&&empty&&!box.children.length){
    empty.textContent=feedEmptyMessage(feed.tab);
    empty.style.display='block';
  }
  return deletedIds;
}

export function renderCachedFeed(cache,tab){
  const box=$('#posts'),more=$('#more'),empty=$('#empty');
  box.replaceChildren();
  if(tab==='following')feedFollowingIds=new Set((cache.followingIds||[]).map(String));
  sortFeedItems(cache.items||[],tab).forEach(post=>box.appendChild(postEl(post)));
  feed.cursor=cache.cursor||null;
  more.style.display=feed.cursor?'':'none';
  more.disabled=false;
  if(cache.cursor)observeKuroPagination(more,$('#feed'),'bottom',()=>more.click());
  empty.style.display=box.children.length?'none':'block';
  if(!box.children.length)empty.textContent=feedEmptyMessage(tab);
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
    box.replaceChildren();
    const empty=$('#empty');empty.textContent=(modeLabels[tab]||'おすすめ')+'の投稿を読み込んでいます…';empty.style.display='block';
    more.style.display='none';
  }
  try{
    const r=await API.feed({q:query,tag,cursor,tab,collectionId});
    if(requestId!==feedRequestId||query!==feed.q||tag!==feed.tag||tab!==feed.tab||collectionId!==(feed.tab==='saved'?savedCollectionFilter:''))return;
    const followingIds=tab==='following'&&Array.isArray(r.followingIds)?r.followingIds.map(String):[];
    if(tab==='following')feedFollowingIds=new Set(followingIds);
    if(reset)box.innerHTML='';
    // APIの返却順に依存せず、表示中の投稿も新しい順に統一する。
    const items=sortFeedItems(r.items||[],tab);
    items.forEach(p=>box.appendChild(postEl(p)));
    const previous=reset?[]:(feedViewCache.get(cacheKey)?.items||[]);
    const merged=new Map(previous.map(post=>[String(post.id),post]));
    items.forEach(post=>merged.set(String(post.id),post));
    feedViewCache.set(cacheKey,{items:[...merged.values()].slice(0,200),cursor:r.next||null,...(tab==='following'?{followingIds}: {})});
    feed.cursor=r.next;
    more.style.display=r.next?'':'none';
    if(r.next)observeKuroPagination(more,scrollRoot,'bottom',()=>more.click());
    const empty=$('#empty'),hasPosts=box.children.length>0;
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

export function openStoryComposer(){
  dlg('ストーリーを作成',(b,close)=>{
    const t=h('textarea');t.maxLength=160;t.placeholder='いま伝えたいこと（160文字まで）';
    const preview=h('div','prev');let img='';
    const show=()=>{preview.innerHTML='';if(img){const i=h('img');i.src=img;i.alt='ストーリー画像';const rm=h('button','del','画像を外す');rm.type='button';rm.onclick=()=>{img='';show()};preview.append(i,rm)}};
    const uploadButton=bx('写真を追加','ghost',async()=>{
      if(uploadButton.disabled)return;
      uploadButton.disabled=true;
      try{const u=await pickUpload();if(u){img=u;show()}}
      catch(error){toast(error.message||'ストーリーの写真を追加できませんでした')}
      finally{uploadButton.disabled=false}
    });
    const createButton=bx('作成','',async()=>{
      if(createButton.disabled)return;
      createButton.disabled=true;
      try{
        const text=t.value.trim();
        if(!text&&!img){toast('文章か写真を追加してください');return}
        await API.createStory({text,img});
        close();await loadStories();openStoryGroup(ME.id);toast('ストーリーを投稿しました');
      }catch(error){toast(error.message||'ストーリーを投稿できませんでした')}
      finally{createButton.disabled=false}
    });
    b.append(sec('テキスト'),fld('文章（任意）',t),sec('写真'),row(uploadButton,createButton),preview);
    b.appendChild(h('small',null,'ストーリーは投稿から24時間で自動的に消えます。'));
  },true);
}

export function openStoryGroup(uid){
  purgeExpiredStories();
  storyGroup=storyList.filter(s=>String(s.uid)===String(uid)&&storyExpiresAt(s)>Date.now()).sort((a,b)=>a.ts-b.ts);
  storyIndex=0;if(!storyGroup.length)return;
  setupStorySwipe();
  $('#storyviewer').hidden=false;renderStoryViewer();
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
  const article=document.querySelector('#posts .post[data-post-id="'+CSS.escape(id)+'"]');
  if(!article)return;
  const button=article.querySelector('.act.save');
  if(button){
    button.classList.toggle('on',!!saved);
    button.setAttribute('aria-pressed',String(!!saved));
    button.setAttribute('aria-label',saved?'保存を解除':'保存');
  }
  if(!saved&&feed.tab==='saved'){
    article.remove();
    const empty=$('#empty'),box=$('#posts');
    if(empty&&!box.children.length){empty.textContent=feedEmptyMessage('saved');empty.style.display='block'}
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
