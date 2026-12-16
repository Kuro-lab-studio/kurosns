/* KURO SNS desktop home feature module. Uses shared runtime state from core.js. */
export function openComposerModal(){
  if(!ME||!composeModal||!composeModal.hidden||!$('#view-home').classList.contains('active'))return;
  composeReturnFocus=document.activeElement;
  composeModalBody.appendChild(composerElement);
  composeModal.hidden=false;
  requestAnimationFrame(()=>ta.focus());
}

export function closeComposerModal(){
  if(!composeModal||composeModal.hidden)return;
  composeModal.hidden=true;
  if(composerHomeNextSibling&&composerHomeNextSibling.parentNode===composerHomeParent)composerHomeParent.insertBefore(composerElement,composerHomeNextSibling);
  else composerHomeParent.appendChild(composerElement);
  if(composeReturnFocus&&composeReturnFocus.isConnected&&!composeReturnFocus.closest('[hidden]'))composeReturnFocus.focus();
  composeReturnFocus=null;
}

export function upd(){const n=ta.value.length;$('#cnt2').textContent=n+'/200';$('#cnt2').style.color=n>180?'var(--danger)':'';pb.disabled=!(ta.value.trim()||pimg||pvideoFile)||ta.disabled;ta.style.height='56px';ta.style.height=Math.min(ta.scrollHeight,200)+'px'}

export function clearVideoAttachment(update=true){if(pvideoPreviewUrl){try{URL.revokeObjectURL(pvideoPreviewUrl)}catch(_){}}pvideoPreviewUrl='';pvideoFile=null;if(update)renderComposerVideoPreview()}

export function renderComposerVideoPreview(){const p=$('#prev');p.replaceChildren();if(pimg){const i=h('img');i.src=pimg;i.alt='添付画像のプレビュー';const x=h('button','del','画像を外す');x.type='button';x.onclick=()=>setImg('');p.append(i,x)}else if(pvideoFile){if(!pvideoPreviewUrl)pvideoPreviewUrl=URL.createObjectURL(pvideoFile);const v=h('video');v.src=pvideoPreviewUrl;v.muted=true;v.playsInline=true;v.preload='metadata';v.setAttribute('aria-label','動画のプレビュー');const x=h('button','del','動画を外す');x.type='button';x.onclick=()=>{clearVideoAttachment();upd()};p.append(v,x)}upd()}

export function setImg(u){pimg=u;if(u)clearVideoAttachment(false);renderComposerVideoPreview()}

export function setVideoFile(file){pimg='';clearVideoAttachment(false);pvideoFile=file||null;renderComposerVideoPreview()}

export function hideHashtagSuggestions(){hashtagSuggest.hidden=true;hashtagSuggestItems=[];hashtagSuggestToken=null;hashtagSuggestActive=0}

export function hashtagTokenAtCaret(){
 const caret=ta.selectionStart||0,before=ta.value.slice(0,caret),match=before.match(/(?:^|[^\p{L}\p{N}_#@])([#＃])([\p{L}\p{N}_-]{0,30})$/u);
 if(!match)return null;
 const token=match[0],hashOffset=token.lastIndexOf(match[1]);
 const start=before.length-token.length+hashOffset;
 let end=caret;
 while(end<ta.value.length&&/[\p{L}\p{N}_-]/u.test(ta.value[end]))end++;
 return {start,end,query:match[2]||''};
}

export function renderHashtagSuggestions(items,query){
 const suggestions=items.length?items:(query?[{tag:query,count:null,custom:true}]:DEFAULT_HASHTAG_SUGGESTIONS.map(tag=>({tag,count:null,recommended:true})));
 hashtagSuggest.replaceChildren();hashtagSuggestItems=suggestions;hashtagSuggestActive=0;
 if(!suggestions.length){hideHashtagSuggestions();return}
 const hasRecommendations=suggestions.some(item=>item.recommended);
 const head=h('div','hashtag-suggest-head',query?'ハッシュタグ候補':(hasRecommendations?'おすすめのハッシュタグ':'人気のハッシュタグ'));
 hashtagSuggest.appendChild(head);
 suggestions.forEach((item,index)=>{
  const tag=String(item.tag||'').replace(/^#/,'');
  const button=h('button');
  button.type='button';button.setAttribute('role','option');button.setAttribute('aria-selected',String(index===0));
  button.appendChild(h('span',null,'#'+tag));
  button.appendChild(h('small',null,item.recommended?'おすすめ':(item.count===null||item.count===undefined?'新しいタグ':Number(item.count||0)+'件')));
  button.addEventListener('mousedown',event=>event.preventDefault());
  button.addEventListener('click',()=>insertHashtagSuggestion(tag));
  hashtagSuggest.appendChild(button);
 });
 hashtagSuggest.hidden=false;
}

export function insertHashtagSuggestion(value){
 const token=hashtagSuggestToken||hashtagTokenAtCaret();if(!token)return;
 const tag=String(value||'').replace(/^#/,'').trim();if(!tag)return;
 ta.setRangeText('#'+tag+' ',token.start,token.end,'end');
 hideHashtagSuggestions();ta.focus();ta.dispatchEvent(new Event('input',{bubbles:true}));
}

export function scheduleHashtagSuggestions(){
 clearTimeout(hashtagSuggestTimer);
 const token=hashtagTokenAtCaret();hashtagSuggestToken=token;
 if(!token){hideHashtagSuggestions();return}
 const requestId=++hashtagSuggestRequest;
 hashtagSuggestTimer=setTimeout(async()=>{
  let items=[];
  try{
   const response=await fetch(API_BASE+'/hashtags/suggest?q='+encodeURIComponent(token.query),{
    method:'GET',headers:{Accept:'application/json'},cache:'no-store',credentials:'omit'
   });
   if(!response.ok)throw new Error('ハッシュタグ候補を取得できません');
   const data=await response.json();items=Array.isArray(data)?data:[];
  }catch(error){console.warn('Hashtag suggestions unavailable; showing local recommendations',error)}
  const currentToken=hashtagTokenAtCaret();
  if(requestId!==hashtagSuggestRequest||!currentToken||currentToken.start!==token.start||currentToken.end!==token.end||currentToken.query!==token.query)return;
  renderHashtagSuggestions(items.slice(0,8),token.query);
 },120);
}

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
  if(tab==='saved')return '保存した投稿はまだありません。投稿の保存ボタンから追加できます。';
  return '投稿がありません。最初の一言を投稿してみましょう。';
}

export function feedCacheKey(tab=feed.tab,query=feed.q,tag=feed.tag,collectionId=tab==='saved'?savedCollectionFilter:''){
  return [tab||'recommended',query||'',tag||'',collectionId||''].join('::');
}

export function renderCachedFeed(cache,tab){
  const box=$('#posts'),more=$('#more'),empty=$('#empty');
  box.replaceChildren();
  if(tab==='following')feedFollowingIds=new Set((cache.followingIds||[]).map(String));
  sortFeedItems(cache.items||[],tab).forEach(post=>box.appendChild(postEl(post)));
  feed.cursor=cache.cursor||null;
  more.style.display=feed.cursor?'':'none';
  more.disabled=false;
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
  const modeLabel=$('#feed-mode-label');if(modeLabel)modeLabel.textContent=(modeLabels[tab]||'おすすめ')+'の投稿を表示中';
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
    feedViewCache.set(cacheKey,{items:[...merged.values()],cursor:r.next||null,...(tab==='following'?{followingIds}: {})});
    feed.cursor=r.next;
    more.style.display=r.next?'':'none';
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

export async function openSavedCollections(){
  if(REMOTE){toast('コレクション管理はローカル試作で利用できます');return}
  const data=await API.prototypeData();
  data.savedCollections=Array.isArray(data.savedCollections)?data.savedCollections:[];
  data.postCollectionMap=data.postCollectionMap||{};
  dlg('保存コレクションを管理',(box,close)=>{
    const name=inp('',24,'コレクション名'),list=h('div','saved-collection-list');
    const draw=()=>{
      list.replaceChildren();
      data.savedCollections.forEach(item=>{
        const line=h('div','saved-collection-row'),editor=inp(item.name,24,'コレクション名');
        const rename=bx('変更','ghost',async()=>{
          const value=editor.value.trim();
          if(!value)return toast('コレクション名を入力してください');
          if(data.savedCollections.some(other=>String(other.id)!==String(item.id)&&String(other.name).toLowerCase()===value.toLowerCase()))return toast('同じ名前のコレクションがあります');
          item.name=value.slice(0,24);
          await API.savePrototypeData({savedCollections:data.savedCollections});
          await refreshSavedCollectionControls();await loadFeed();draw();toast('名前を変更しました');
        });
        const remove=bx('削除','danger',async()=>{
          if(!await ask('「'+item.name+'」を削除しますか？投稿自体は削除されません。',false))return;
          data.savedCollections=data.savedCollections.filter(other=>String(other.id)!==String(item.id));
          Object.keys(data.postCollectionMap).forEach(postId=>{if(String(data.postCollectionMap[postId])===String(item.id))delete data.postCollectionMap[postId]});
          if(String(savedCollectionFilter)===String(item.id))savedCollectionFilter='';
          await API.savePrototypeData({savedCollections:data.savedCollections,postCollectionMap:data.postCollectionMap});
          await refreshSavedCollectionControls();await loadFeed();draw();toast('コレクションを削除しました');
        });
        line.append(editor,rename,remove);list.appendChild(line);
      });
      if(!list.children.length)list.appendChild(h('div','hint','コレクションはまだありません'));
    };
    const create=bx('作成','',async()=>{
      const value=name.value.trim();
      if(!value)return toast('コレクション名を入力してください');
      if(data.savedCollections.length>=20)return toast('コレクションは20個まで作成できます');
      if(data.savedCollections.some(item=>String(item.name).toLowerCase()===value.toLowerCase()))return toast('同じ名前のコレクションがあります');
      data.savedCollections.push({id:uid(),name:value.slice(0,24),createdAt:Date.now()});
      await API.savePrototypeData({savedCollections:data.savedCollections});name.value='';
      await refreshSavedCollectionControls();draw();toast('コレクションを作成しました');
    });
    box.append(fld('新しいコレクション',name),row(bx('閉じる','ghost',close),create),list);draw();
  },true);
}

export async function openPostCollectionDialog(post){
  if(REMOTE){toast('保存先の整理はローカル試作で利用できます');return}
  try{
    const data=await API.prototypeData(),collections=Array.isArray(data.savedCollections)?data.savedCollections:[];
    const current=post.collectionId||data.postCollectionMap?.[post.id]||'';
    dlg('保存先を選択',(box,close)=>{
      const select=h('select');
      const none=h('option');none.value='';none.textContent='未分類';select.appendChild(none);
      collections.forEach(item=>{const option=h('option');option.value=String(item.id);option.textContent=item.name;select.appendChild(option)});
      select.value=String(current);
      const save=bx('保存','',async()=>{
        try{
          await API.setPostCollection(post.id,select.value);close();await loadFeed();toast(select.value?'保存先を変更しました':'未分類に戻しました');
        }catch(error){toast(error.message||'保存先を変更できませんでした')}
      });
      box.append(fld('コレクション',select),row(bx('管理・新規作成','ghost',()=>{close();openSavedCollections()}),bx('キャンセル','ghost',close),save));
      if(!collections.length)box.appendChild(h('div','hint','コレクションがありません。「管理・新規作成」から作成できます。'));
    },true);
  }catch(error){toast(error.message||'保存先を読み込めませんでした')}
}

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
  if(!ME)return;
  const requestId=++storyLoadRequestId,userId=String(ME.id);
  try{
    const result=await API.stories();
    if(requestId!==storyLoadRequestId||!ME||String(ME.id)!==userId)return;
    const items=Array.isArray(result)?result:(Array.isArray(result?.items)?result.items:[]);
    storyList=items.filter(story=>story&&Number(story.expiresAt)>Date.now());
    loadStorySeenIds();
    renderStories();
  }catch(error){
    if(requestId===storyLoadRequestId&&ME&&String(ME.id)===userId){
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
  storyGroup=storyList.filter(s=>String(s.uid)===String(uid)).sort((a,b)=>a.ts-b.ts);
  storyIndex=0;if(!storyGroup.length)return;
  $('#storyviewer').hidden=false;renderStoryViewer();
}

export function renderStoryViewer(){
  const s=storyGroup[storyIndex];if(!s){$('#storyviewer').hidden=true;return}
  markStorySeen(s);
  $('#storyowner').textContent=s.name+'  @'+s.handle;
  const age=ago(s.ts);$('#storytime').textContent=age==='たった今'?age:age+'前';
  const progress=$('#storyprogress');progress.innerHTML='';
  storyGroup.forEach((x,i)=>{const bar=h('i');if(i<storyIndex)bar.classList.add('done');if(i===storyIndex)bar.classList.add('current');progress.appendChild(bar)});
  const content=$('#storycontent');content.innerHTML='';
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

export function openPostEditor(post){
  if(REMOTE){toast('投稿編集のAPI対応は後の工程で追加します');return}
  dlg('投稿を編集',(box,close)=>{
    const editor=h('textarea');editor.maxLength=200;editor.value=post.text||'';
    const history=h('div','kuro-history-list');
    const historyBtn=bx('編集履歴を見る','ghost',()=>{
      history.innerHTML='';
      const items=Array.isArray(post.history)?post.history.slice().reverse():[];
      if(!items.length)history.appendChild(h('div','hint','編集履歴はありません'));
      items.forEach(item=>{const card=h('div','kuro-history-item');card.append(h('small',null,new Date(item.editedAt||0).toLocaleString('ja-JP')),h('p',null,item.text||'(空の投稿)'),bx('この内容に戻して編集','ghost',()=>{editor.value=item.text||'';editor.focus()}));history.appendChild(card)});
    });
    box.append(fld('本文（200文字まで）',editor),row(historyBtn,bx('キャンセル','ghost',close),bx('保存','',async()=>{
      const value=editor.value.trim();if(!value)return toast('本文を入力してください');
      await API.editPost(post.id,value);close();toast('投稿を編集しました');refreshAll();
    })),history);
  },true,true);
}

export function openPostSafetyMenu(post){
  if(REMOTE){toast('報告・ブロックのAPI対応は後の工程で追加します');return}
  dlg('投稿のメニュー',(box,close)=>{
    box.appendChild(h('div','dtext','この投稿や投稿者に対する操作です。'));
    box.appendChild(row(bx('投稿を報告','ghost',()=>{
      close();
      dlg('投稿を報告',(reportBox,reportClose)=>{
        const select=h('select');['スパム','嫌がらせ・いじめ','不適切な内容','なりすまし','その他'].forEach(value=>{const option=h('option',null,value);option.value=value;select.appendChild(option)});
        reportBox.append(fld('報告理由',select),row(bx('キャンセル','ghost',reportClose),bx('報告する','danger',async()=>{await API.reportPost(post.id,select.value);reportClose();toast('報告を受け付けました')})));
      });
    }),bx('このユーザーをブロック','danger',async()=>{
      if(!await ask(post.name+'さんをブロックしますか？',false))return;
      await API.blockUser(post.uid);close();toast('ユーザーをブロックしました');refreshAll();
    })));
  });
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
  if(media){const url=safeImg(media.url);if(url){if(media.type==='video'){const video=h('video','quoted-post-media');video.src=url;video.controls=true;video.playsInline=true;video.preload='metadata';card.appendChild(video)}else{const image=h('img','quoted-post-media');image.src=url;image.loading='lazy';image.alt='引用元の添付画像';card.appendChild(image)}}}
  card.onclick=e=>e.stopPropagation();
  return card;
}

export function openQuoteComposer(post){
  if(!post||!post.id)return;
  dlg('引用して投稿',(box,close)=>{
    const editor=h('textarea','tool-textarea');editor.maxLength=200;editor.rows=4;editor.placeholder='コメントを追加（任意）';
    const count=h('small','hint','0/200');editor.addEventListener('input',()=>count.textContent=editor.value.length+'/200');
    const submit=bx('引用して投稿','',async()=>{
      const text=editor.value.trim();submit.disabled=true;
      try{
        await API.createPost({text,quotePostId:String(post.id)});
        close();toast('引用投稿しました');feed.q='';feed.tag='';$('#q').value='';
        if(!$('#view-home').classList.contains('active'))go('home',true);
        await loadFeed();
        loadTrends().catch(error=>console.warn('トレンド更新に失敗しました',error));
      }catch(error){toast(error.message||'引用投稿に失敗しました')}
      finally{submit.disabled=false}
    });
    box.append(fld('コメント（任意・200文字まで）',editor),count,quotePreviewCard(post),row(bx('キャンセル','ghost',close),submit));
    editor.focus();
  },true,true);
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
    const del=h('button','del','削除');del.type='button';del.onclick=async e=>{e.stopPropagation();if(!await ask('この投稿を削除しますか?',false))return;await API.deletePost(p.id);toast('削除しました');if(full)go(lastView,true);else{a.remove();loadFeed()}};
    tools.appendChild(del);
  }else{
    const menu=h('button','post-menu-btn','⋯');menu.type='button';menu.setAttribute('aria-label','投稿メニュー');menu.onclick=e=>{e.stopPropagation();openPostSafetyMenu(p)};tools.appendChild(menu);
  }
  top.appendChild(tools);
  const body=h('div','body');rich(body,p.text||'');
  b.append(top,body);
  if(p.quotedPost)b.appendChild(quotePreviewCard(p.quotedPost));
  else if(p.quoteUnavailable)b.appendChild(h('div','quoted-post quoted-post-unavailable','引用元の投稿は表示できません'));
  postMediaList(p).forEach(media=>{const url=safeImg(media.url);if(!url)return;if(media.type==='video'){const video=h('video','post-video');video.src=url;video.controls=true;video.playsInline=true;video.preload='metadata';video.setAttribute('aria-label','投稿動画');b.appendChild(video)}else{const image=h('img','pimg');image.src=url;image.loading='lazy';image.decoding='async';image.alt='添付画像';b.appendChild(image)}});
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
          if(confirmedOn&&REMOTE&&UUID_RE.test(String(p.uid||''))&&UUID_RE.test(String(p.id||''))){void sendKuroPushEvent({type:'like',targetUserId:String(p.uid),postId:String(p.id)}).catch(error=>console.warn('KURO like push skipped:',error))}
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

export function openThread(id){tid=id;replyParentId=null;$('#rtext').placeholder='返信を投稿';go('thread')}

export function openInlineThread(id,article){
  if(!article||!article.isConnected)return;
  const current=article.querySelector(':scope > .inline-thread');
  if(current){current.hidden=!current.hidden;if(!current.hidden)current.querySelector('textarea')?.focus();return}
  const panel=h('section','inline-thread');panel.setAttribute('aria-label','投稿への返信');
  const head=h('div','inline-thread-head'),heading=h('strong',null,'返信'),close=h('button','inline-thread-close','×');
  close.type='button';close.setAttribute('aria-label','返信欄を閉じる');close.onclick=()=>panel.remove();head.append(heading,close);
  const list=h('div','inline-thread-list');
  const form=h('form','inline-thread-composer'),input=h('textarea');input.maxLength=200;input.rows=1;input.placeholder='返信を投稿';input.setAttribute('aria-label','返信内容');
  const send=h('button',null,'返信');send.type='submit';send.disabled=true;
  input.addEventListener('input',()=>{send.disabled=!input.value.trim()});
  form.append(input,send);
  form.addEventListener('submit',async event=>{
    event.preventDefault();const text=input.value.trim();if(!text||send.disabled)return;
    const parent=input.dataset.parentPostId||String(id);send.disabled=true;
    try{
      const created=await API.createPost({text,parent});if(REMOTE&&created&&created.id&&UUID_RE.test(String(created.id))){void sendKuroPushEvent({replyId:String(created.id)}).catch(error=>console.warn('KURO reply push skipped:',error))}input.value='';delete input.dataset.parentPostId;input.placeholder='返信を投稿';
      await loadInlineThread(id,panel);
      const count=article.querySelector('.actions .act[aria-label="返信"] .cnt');
      if(count)count.textContent=String((Number(count.textContent)||0)+1);
    }catch(error){toast(error.message||'返信を投稿できませんでした')}
    finally{send.disabled=!input.value.trim()}
  });
  panel.append(head,list,form);article.appendChild(panel);
  loadInlineThread(id,panel).then(()=>{if(panel.isConnected)input.focus()});
}

export async function loadInlineThread(id,panel){
  const list=panel.querySelector('.inline-thread-list');if(!list)return;
  const request=(panel._requestId||0)+1;panel._requestId=request;list.replaceChildren(h('div','inline-thread-empty','返信を読み込み中…'));
  try{
    const result=await API.post(String(id));
    if(!panel.isConnected||panel._requestId!==request)return;
    list.replaceChildren();
    if(!Array.isArray(result.replies)||!result.replies.length){list.appendChild(h('div','inline-thread-empty','まだ返信はありません。最初の返信を投稿しましょう。'));return}
    await renderReplyBranches(result.replies,list,0,new Set([String(id)]),{count:0});
    if(!panel.isConnected||panel._requestId!==request)return;
    if(!list.children.length)list.appendChild(h('div','inline-thread-empty','表示できる返信はありません'));
  }catch(error){if(panel.isConnected&&panel._requestId===request){list.replaceChildren(h('div','inline-thread-empty','返信を読み込めませんでした。もう一度お試しください'));console.warn('インライン返信の読み込みに失敗しました',error)}}
}

export function openUser(hd){viewHandle=hd===ME.handle?null:hd;go('profile')}

export async function renderReplyBranches(replies,container,depth,ancestors,budget){
  if(depth>4||!Array.isArray(replies))return;
  for(const p of replies){
    if(!p||!p.id||ancestors.has(String(p.id))||budget.count>=80)continue;
    budget.count++;
    const branch=h('div','reply-branch comment-reply-branch');branch.dataset.depth=String(depth);
    const replyPost=postEl(p,true);replyPost.classList.add('reply-post');replyPost.children[1]?.classList.add('reply-post-content');branch.appendChild(replyPost);container.appendChild(branch);
    if(depth<4){
      try{
        const nested=await API.post(p.id);
        await renderReplyBranches(nested&&nested.replies||[],branch,depth+1,new Set([...ancestors,String(p.id)]),budget);
      }catch(error){console.warn('返信ツリーの読み込みに失敗しました',error)}
    }
  }
}

export async function loadThread(options={}){
  const preserveScroll=options.preserveScroll===true,scrollRoot=$('#view-thread .feedscroll'),oldScrollTop=scrollRoot?scrollRoot.scrollTop:0;
  const requestId=++threadLoadRequestId,postId=String(tid||'');
  try{
    const r=await API.post(postId);
    if(requestId!==threadLoadRequestId||String(tid||'')!==postId||!$('#view-thread').classList.contains('active'))return;
    $('#troot').replaceChildren(postEl(r.post,true));$('#tav').replaceChildren(av(ME.name,48,ME.avatar));
    const l=$('#rlist');l.innerHTML='';
    await renderReplyBranches(r.replies||[],l,0,new Set([postId]),{count:0});
    if(preserveScroll&&scrollRoot)scrollRoot.scrollTop=oldScrollTop;
  }catch(error){if(requestId===threadLoadRequestId){console.warn('スレッドの読み込みに失敗しました',error);if(!options.silent)$('#rlist').replaceChildren(h('div','hint','返信を読み込めませんでした。再度お試しください'))}}
}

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
  const chips=$('#discover-interests');chips.innerHTML='';
  const options=data.interestOptions||[],selected=new Set(data.selectedInterests||[]);
  options.forEach(item=>{
    const tag=item.tag,button=h('button','discover-interest-chip'+(selected.has(tag)?' on':''),'#'+tag);
    button.type='button';button.setAttribute('aria-pressed',String(selected.has(tag)));
    button.onclick=async()=>{
      const next=new Set(selected);
      if(next.has(tag))next.delete(tag);else if(next.size<8)next.add(tag);else return toast('興味タグは8個まで選べます');
      await saveDiscoverInterests([...next]);await loadDiscover({force:true});
    };
    chips.appendChild(button);
  });
  if(!options.length)chips.appendChild(h('span','discover-card-reason','投稿にハッシュタグが付くと、選べるテーマが増えます。'));
  $$('#discover-tabs button').forEach(button=>button.classList.toggle('on',button.dataset.discoverMode===discoverMode));
  let users=(data.users||[]).slice();
  if(discoverMode==='recommended'){
    users=users.filter(user=>!user.isFollowing).sort((a,b)=>(b.score||0)-(a.score||0)||(b.lastActiveAt||0)-(a.lastActiveAt||0));
  }else if(discoverMode==='active'){
    users=users.filter(user=>user.lastActiveAt).sort((a,b)=>(b.lastActiveAt||0)-(a.lastActiveAt||0));
  }else{
    users=users.filter(user=>!user.isFollowing&&((user.commonFollowing||[]).length||(user.commonFollowers||[]).length)).sort((a,b)=>((b.commonFollowing||[]).length+(b.commonFollowers||[]).length)-((a.commonFollowing||[]).length+(a.commonFollowers||[]).length));
  }
  const summary=$('#discover-summary');
  summary.textContent=discoverMode==='recommended'
    ?'興味タグ '+(selected.size)+'件・投稿内容・共通フォロー・活動状況をもとに順位付けしています。'
    :discoverMode==='active'?'最近投稿やストーリーを更新したユーザーです。':'あなたと共通のフォロー・フォロワーがいるユーザーです。';
  const box=$('#discover-users');box.innerHTML='';
  if(!users.length){
    const messages={
      recommended:'おすすめできるユーザーがまだいません。興味タグを選ぶか、投稿にハッシュタグを付けると候補が増えます。',
      active:'最近活動しているユーザーはまだいません。',
      common:'共通のフォローが見つかりません。何人かフォローすると候補が表示されます。'
    };
    box.appendChild(h('div','discover-no-results',messages[discoverMode]));
    return;
  }
  users.forEach(user=>box.appendChild(discoverCard(user)));
}

export async function loadDiscover(options={}){
  if(!ME)return;
  const preserveScroll=options.preserveScroll===true,scrollRoot=$('#view-discover .feedscroll'),oldScrollTop=scrollRoot?scrollRoot.scrollTop:0;
  const requestId=++discoverRenderRequestId,userId=String(ME.id),box=$('#discover-users');
  if(box&&!box.children.length)box.appendChild(h('div','discover-no-results','ユーザーを分析しています…'));
  try{
    const data=await getDiscoverDataShared(options.force===true);
    if(requestId!==discoverRenderRequestId||!ME||String(ME.id)!==userId)return;
    discoverSnapshot=data;renderDiscover(data);
    if(preserveScroll&&scrollRoot)scrollRoot.scrollTop=oldScrollTop;
  }catch(error){
    if(requestId!==discoverRenderRequestId)return;
    console.error('ユーザーのおすすめ取得に失敗しました',error);
    $('#discover-users').replaceChildren(h('div','discover-no-results','おすすめユーザーを取得できませんでした。時間をおいて再度お試しください。'));
  }
}
