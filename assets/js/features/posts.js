/* KURO SNS desktop posts module. Uses shared runtime state from core.js. */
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

export async function loadInlineThread(id,panel,options={}){
  const list=panel.querySelector('.inline-thread-list');if(!list)return;
  const olderPage=options.older===true;
  if(olderPage&&(!panel._next||panel._olderBusy))return;
  if(olderPage)panel._olderBusy=true;
  const request=(panel._requestId||0)+1;panel._requestId=request;
  if(!olderPage)list.replaceChildren(h('div','inline-thread-empty','返信を読み込み中…'));
  try{
    const result=await API.post(String(id),olderPage?panel._next:null);
    if(!panel.isConnected||panel._requestId!==request)return;
    const incoming=Array.isArray(result&&result.replies)?result.replies:[];
    if(olderPage){
      const merged=new Map((Array.isArray(panel._replies)?panel._replies:[]).map(item=>[String(item.id),item]));
      incoming.forEach(item=>{if(item&&item.id)merged.set(String(item.id),item)});
      panel._replies=[...merged.values()].sort((a,b)=>String(a.ts||'').localeCompare(String(b.ts||''))||String(a.id).localeCompare(String(b.id)));
    }else panel._replies=incoming;
    panel._next=result&&result.next||null;
    list.replaceChildren();
    await renderReplyBranches(panel._replies,list,0,new Set([String(id)]),{count:0});
    if(!panel.isConnected||panel._requestId!==request)return;
    if(panel._next){
      const more=h('button','community-history-more','過去の返信を読み込む');more.type='button';more.onclick=()=>loadInlineThread(id,panel,{older:true,preserveScroll:true});list.prepend(more);observeKuroPagination(more,list.closest('.feedscroll'),'top',()=>more.click());
    }
    if(!list.children.length)list.appendChild(h('div','inline-thread-empty','まだ返信はありません。最初の返信を投稿しましょう。'));
  }catch(error){
    if(panel.isConnected&&panel._requestId===request){if(!olderPage)list.replaceChildren(h('div','inline-thread-empty','返信を読み込めませんでした。もう一度お試しください'));console.warn('インライン返信の読み込みに失敗しました',error)}
  }finally{if(olderPage)panel._olderBusy=false}
}

export async function renderReplyBranches(replies,container,depth,ancestors,budget){
  if(depth>4||!Array.isArray(replies))return;
  for(const p of replies){
    if(!p||!p.id||ancestors.has(String(p.id))||budget.count>=80)continue;
    budget.count++;
    const branch=h('div','reply-branch comment-reply-branch');branch.dataset.depth=String(depth);
    const replyPost=postEl(p,true);replyPost.classList.add('reply-post');replyPost.children[1]?.classList.add('reply-post-content');branch.appendChild(replyPost);container.appendChild(branch);
    if(depth>=4)continue;
    const toggle=h('button','community-history-more','返信を見る');toggle.type='button';
    const nestedBox=h('div','nested-reply-list');nestedBox.hidden=true;
    let nestedReplies=[],nestedNext=null,nestedLoaded=false,nestedBusy=false;
    const loadNested=async olderPage=>{
      if(nestedBusy||(olderPage&&!nestedNext))return;
      nestedBusy=true;toggle.disabled=true;toggle.textContent='読み込み中…';
      try{
        const response=await API.post(String(p.id),olderPage?nestedNext:null);
        if(!branch.isConnected)return;
        const incoming=Array.isArray(response&&response.replies)?response.replies:[];
        if(olderPage){
          const merged=new Map(nestedReplies.map(item=>[String(item.id),item]));
          incoming.forEach(item=>{if(item&&item.id)merged.set(String(item.id),item)});
          nestedReplies=[...merged.values()].sort((a,b)=>String(a.ts||'').localeCompare(String(b.ts||''))||String(a.id).localeCompare(String(b.id)));
        }else nestedReplies=incoming;
        nestedNext=response&&response.next||null;nestedLoaded=true;
        nestedBox.replaceChildren();
        await renderReplyBranches(nestedReplies,nestedBox,depth+1,new Set([...ancestors,String(p.id)]),budget);
        if(nestedNext){
          const more=h('button','community-history-more','過去の返信を読み込む');more.type='button';more.onclick=()=>loadNested(true);nestedBox.prepend(more);observeKuroPagination(more,branch.closest('.feedscroll'),'top',()=>more.click());
        }
        if(!nestedBox.children.length)nestedBox.appendChild(h('div','inline-thread-empty','この返信への返信はありません。'));
        nestedBox.hidden=false;toggle.textContent='返信を隠す';
      }catch(error){console.warn('返信ツリーの読み込みに失敗しました',error);toggle.textContent='再読み込み'}
      finally{nestedBusy=false;toggle.disabled=false}
    };
    toggle.onclick=()=>{
      if(nestedLoaded){nestedBox.hidden=!nestedBox.hidden;toggle.textContent=nestedBox.hidden?'返信を見る':'返信を隠す';return}
      loadNested(false);
    };
    branch.append(toggle,nestedBox);
  }
}

export async function loadThread(options={}){
  const olderPage=options.older===true,preserveScroll=options.preserveScroll===true,scrollRoot=$('#view-thread .feedscroll'),oldScrollTop=scrollRoot?scrollRoot.scrollTop:0,l=$('#rlist');
  if(olderPage&&(!l._next||l._olderBusy))return;
  if(olderPage)l._olderBusy=true;
  const requestId=++threadLoadRequestId,postId=String(tid||'');
  try{
    const result=await API.post(postId,olderPage?l._next:null);
    if(requestId!==threadLoadRequestId||String(tid||'')!==postId||!$('#view-thread').classList.contains('active'))return;
    if(!olderPage){
      $('#troot').replaceChildren(postEl(result.post,true));$('#tav').replaceChildren(av(ME.name,48,ME.avatar));
      if(options.silent===true&&Array.isArray(l._replies)){
        const merged=new Map(l._replies.map(item=>[String(item.id),item]));
        (Array.isArray(result.replies)?result.replies:[]).forEach(item=>{if(item&&item.id)merged.set(String(item.id),item)});
        l._replies=[...merged.values()].sort((a,b)=>String(a.ts||'').localeCompare(String(b.ts||''))||String(a.id).localeCompare(String(b.id)));
        l._next=l._next||result.next||null;
      }else{
        l._replies=Array.isArray(result.replies)?result.replies:[];
        l._next=result&&result.next||null;
      }
    }else{
      const merged=new Map((Array.isArray(l._replies)?l._replies:[]).map(item=>[String(item.id),item]));
      (Array.isArray(result.replies)?result.replies:[]).forEach(item=>{if(item&&item.id)merged.set(String(item.id),item)});
      l._replies=[...merged.values()].sort((a,b)=>String(a.ts||'').localeCompare(String(b.ts||''))||String(a.id).localeCompare(String(b.id)));
      l._next=result&&result.next||null;
    }
    l.replaceChildren();
    await renderReplyBranches(l._replies,l,0,new Set([postId]),{count:0});
    if(l._next){
      const more=h('button','community-history-more','過去の返信を読み込む');more.type='button';more.onclick=()=>loadThread({older:true,preserveScroll:true});l.prepend(more);observeKuroPagination(more,scrollRoot,'top',()=>more.click());
    }
    if(!l.children.length)l.appendChild(h('div','hint','まだ返信はありません。'));
    if(preserveScroll&&scrollRoot)scrollRoot.scrollTop=oldScrollTop;
  }catch(error){
    if(requestId===threadLoadRequestId){console.warn('スレッドの読み込みに失敗しました',error);if(!options.silent&&!olderPage)l.replaceChildren(h('div','hint','返信を読み込めませんでした。再度お試しください'))}
  }finally{if(olderPage)l._olderBusy=false}
}
