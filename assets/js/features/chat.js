/* KURO SNS desktop chat module. Uses shared runtime state from core.js. */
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

export function clearChatReply(){
  chatReplyTarget=null;
  $('#chatreplypreview').hidden=true;
  $('#chatreplytext').textContent='';
}

export function setChatReply(message){
  if(!message)return;
  chatReplyTarget={id:String(message.id),name:message.name||conv?.name||'相手',text:message.text|| (message.img?'画像':'メッセージ')};
  $('#chatreplytext').textContent=chatReplyTarget.name+'：'+chatReplyTarget.text;
  $('#chatreplypreview').hidden=false;
  $('#msg').focus();
}

export function chatEmptyState(title,message){
  const empty=h('div','chat-empty');
  empty.append(h('strong',null,title),h('span',null,message));
  return empty;
}

export function appendChatSystemEventRow(target,message){
  const row=h('div','msg-system');row.dataset.messageId=String(message.id||'');
  row.style.cssText='display:flex;justify-content:center;align-items:center;width:100%;padding:7px 12px;box-sizing:border-box;';
  const label=h('span','',message.text||'グループ情報が更新されました');
  label.style.cssText='display:block;max-width:92%;padding:7px 13px;border-radius:16px;background:#f0f1f5;color:#697080;font-size:12px;line-height:1.5;text-align:center;overflow-wrap:anywhere;';
  row.appendChild(label);target.appendChild(row);return row;
}

export function setChatSelectionControls(active){
  $('#chatform').hidden=!active;
  $('#chatsearchtoggle').hidden=!active;
  $('#chatmutebtn').hidden=!active;
  if(!active){$('#chatgroupinfo').hidden=true;$('#chatsearchbar').hidden=true;$('#chatsearchtoggle').setAttribute('aria-expanded','false')}
}

export function clearSelectedConversation(){
  finishChatComposerEdit(false);if(typeof window.KuroSNSCancelCommunityComposerEdit==='function')window.KuroSNSCancelCommunityComposerEdit(false);
  conv=null;$('#chatcallaudio').hidden=true;$('#chatcallchoices').hidden=true;$('#chatcallaudio').setAttribute('aria-expanded','false');clearChatReply();setChatSelectionControls(false);
  $('#chname').textContent='トークを選んでください';$('#chav').replaceChildren();$('#chstatus').textContent='';
  $('#chatbody').replaceChildren(chatEmptyState('トークを選んでください','左側の一覧から会話を選ぶと、ここにメッセージが表示されます。'));
}

export function buildGroupMemberPicker(users,selectedIds=new Set(),excludedIds=new Set()){
  const search=h('input','tool-field');search.type='search';search.placeholder='名前・ユーザーIDで検索';search.setAttribute('aria-label','フォロー中のユーザーを検索');
  const count=h('div','group-picker-count','0人選択中'),selectedPreview=h('div','group-picker-selected'),container=h('div','group-picker'),items=[];
  // グループに追加・招待できる候補は、自分がフォローしているユーザーだけに限定する。
  (users||[]).filter(user=>user&&user.isFollowing===true&&!excludedIds.has(String(user.id))).forEach(user=>{
    const label=h('label','group-picker-option'),check=h('input');check.type='checkbox';check.value=user.handle||'';check.checked=selectedIds.has(String(user.id));
    const identity=h('span','group-picker-person');
    identity.append(h('b',null,user.name||'ユーザー'),h('small',null,'@'+(user.handle||'')));
    label.dataset.search=((user.name||'')+' '+(user.handle||'')).toLocaleLowerCase();
    label.append(check,av(user.name||'ユーザー',38,user.avatar||''),identity);
    container.appendChild(label);items.push({label,check,user});
  });
  if(!items.length)container.appendChild(h('div','hint','選択できるフォロー中のユーザーがいません'));
  let selectionChanged=()=>{};
  const refresh=()=>{
    const query=search.value.trim().toLocaleLowerCase(),chosen=items.filter(item=>item.check.checked);
    items.forEach(({label})=>{label.hidden=!!query&&!label.dataset.search.includes(query)});
    count.textContent=chosen.length+'人選択中 / '+items.length+'人';
    selectedPreview.replaceChildren();
    if(chosen.length){
      const names=chosen.slice(0,6).map(item=>item.user.name||'ユーザー');
      selectedPreview.textContent='選択中：'+names.join('、')+(chosen.length>6?' ほか'+(chosen.length-6)+'人':'');
    }else selectedPreview.textContent='ユーザーを選択すると、ここに選択内容が表示されます。';
    selectionChanged(chosen);
  };
  search.addEventListener('input',refresh);container.addEventListener('change',refresh);refresh();
  return {
    search,count,selectedPreview,container,
    getHandles:()=>items.filter(item=>item.check.checked).map(item=>item.check.value).filter(Boolean),
    getSelected:()=>items.filter(item=>item.check.checked).map(item=>item.user),
    onChange:callback=>{selectionChanged=typeof callback==='function'?callback:()=>{};refresh()}
  };
}

export function syncChatHeader(){
  $('#chatcallaudio').hidden=!conv;
  $('#chatsettings').hidden=!conv;
  if(!conv)closeChatSettingsMenu();
  if(!conv){$('#chatcallchoices').hidden=true;$('#chatcallaudio').setAttribute('aria-expanded','false');return}
  const muted=!!conv.muted;
  $('#chatmutebtn').innerHTML=muted?'<svg class="i" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/><path d="m3 3 18 18"/></svg>':'<svg class="i" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg>';
  $('#chatmutebtn').title=muted?'このトークの通知ミュートを解除':'このトークの通知をミュート';
  $('#chatmutebtn').setAttribute('aria-label',muted?'このトークの通知ミュートを解除':'このトークの通知をミュート');
  $('#chatmutebtn').setAttribute('aria-pressed',String(muted));
  const groupStatus=conv&&conv.group?'グループチャット'+(Array.isArray(conv.participants)&&conv.participants.length?' · '+conv.participants.length+'人':'')+(conv.description?' · '+conv.description.slice(0,60):''):'';
  $('#chstatus').textContent=(muted?'このトークの通知表示をミュートしています':groupStatus);
}

export function closeChatSettingsMenu(){
  const menu=$('#chatsettingsmenu');if(!menu)return;
  menu.hidden=true;menu.replaceChildren();
  $('#chatsettings').setAttribute('aria-expanded','false');
}

export function openChatSettingsMenu(){
  if(!conv)return;
  const menu=$('#chatsettingsmenu'),button=$('#chatsettings'),current=conv;
  menu.replaceChildren();
  const action=(label,icon,handler,kind='')=>{
    const item=h('button',kind);item.type='button';item.setAttribute('role','menuitem');
    item.append(h('span','chat-settings-menu-icon',icon),h('span',null,label));
    item.onclick=async()=>{closeChatSettingsMenu();await handler()};
    menu.appendChild(item);
  };
  action('トーク内検索','⌕',()=>$('#chatsearchtoggle').click());
  action(current.muted?'通知をオンにする':'通知をオフにする','♧',async()=>{
    if(!conv||String(conv.id)!==String(current.id))return;
    const next=!current.muted;
    try{
      if(typeof API.setConvMuted!=='function')throw new Error('通知設定はこの接続では利用できません');
      await API.setConvMuted(current.id,next,!!current.group);
      if(!conv||String(conv.id)!==String(current.id))return;
      conv.muted=next;syncChatHeader();await loadConvs();await badges();
      toast(next?'このトークをミュートしました':'このトークのミュートを解除しました');
    }catch(error){toast(error.message||'通知設定を変更できませんでした')}
  });
  if(current.group){
    action('グループチャット設定','⚙',()=>$('#chatgroupinfo').click());
  }else{
    menu.appendChild(h('div','menu-divider'));
    action('このユーザーをブロック','⊘',async()=>{
      try{
        if(!current.handle)throw new Error('相手のアカウント情報を取得できません');
        const person=await API.user(current.handle);
        if(!person||!person.id)throw new Error('相手のアカウント情報を取得できません');
        if(!await ask((person.name||current.name||'このユーザー')+'さんをブロックしますか？',false))return;
        await API.blockUser(person.id);
        toast('ユーザーをブロックしました');
        $('#view-chat').classList.remove('convopen');conv=null;
        await loadConvs();syncChatHeader();
      }catch(error){toast(error.message||'ブロックできませんでした')}
    },'danger');
  }
  const rect=button.getBoundingClientRect(),width=Math.min(260,window.innerWidth-24);
  menu.hidden=false;menu.style.width=width+'px';
  menu.style.left=Math.max(12,Math.min(window.innerWidth-width-12,rect.right-width))+'px';
  menu.style.top=Math.min(window.innerHeight-12,rect.bottom+8)+'px';
  requestAnimationFrame(()=>{const r=menu.getBoundingClientRect();if(r.bottom>window.innerHeight-12)menu.style.top=Math.max(12,rect.top-r.height-8)+'px'});
  button.setAttribute('aria-expanded','true');
}

export function updateConversationUnreadState(conversationId,unread=0){
  const key=String(conversationId),count=Math.max(0,Number(unread)||0);
  const cached=badgeConversationCache.find(item=>String(item.id)===key);
  if(cached)cached.unread=count;
  const node=Array.from($('#convs').querySelectorAll('[data-conversation-id]')).find(item=>item.dataset.conversationId===key);
  if(node){
    const preview=node.querySelector('.t span');
    if(preview)preview.textContent=(count?'● ':'')+String(preview.textContent||'').replace(/^●\s*/,'');
    const stamp=node.querySelector('.r'),badge=stamp&&stamp.querySelector('.badge');
    if(badge)badge.remove();
    if(count&&stamp)stamp.appendChild(h('span','badge',count>99?'99+':count));
  }
  if(conv&&String(conv.id)===key)conv.unread=count;
  if(badgeDataReady)updateLocalBadges();
}

export async function selectConv(c){
  if(activeChatComposerEdit&&String(activeChatComposerEdit.conversationId)!==String(c&&c.id))finishChatComposerEdit(false);
  if(typeof window.KuroSNSCancelCommunityComposerEdit==='function')window.KuroSNSCancelCommunityComposerEdit(false);
  conv=c;
  closeChatSettingsMenu();
  $('#chatsettings').hidden=false;
  clearChatReply();
  $('#msgsearch').value='';
  $('#chatsearchbar').hidden=true;
  $('#chatsearchtoggle').setAttribute('aria-expanded','false');
  $('#chname').textContent=c.name;
  $('#chav').replaceChildren(av(c.name,44,c.avatar));
  $('#chatgroupinfo').hidden=!c.group;
  setChatSelectionControls(true);
  $('#view-chat').classList.add('convopen');
  syncChatHeader();
  if(c.group&&REMOTE&&typeof API.groupInfo==='function'){
    try{
      const info=await API.groupInfo(c.id);
      if(conv&&String(conv.id)===String(c.id)){
        conv={...conv,name:info.name||conv.name,avatar:info.avatar||'',description:info.description||'',muted:!!info.muted,members:Array.isArray(info.members)?info.members:conv.members||[],participants:info.participants||conv.participants||[]};
        c=conv;$('#chname').textContent=c.name;$('#chav').replaceChildren(av(c.name,44,c.avatar));syncChatHeader();
      }
    }catch(error){console.warn('グループ情報の読み込みに失敗しました',error)}
  }
  await loadMsgs();
}

export async function loadConvs(options={}){
  const preserveScroll=options.preserveScroll===true,box=$('#convs'),oldScrollTop=box.scrollTop;
  const requestId=++conversationListRequestId,query=$('#convq').value.trim().toLowerCase();
  try{
    const list=await API.convs();
    if(requestId!==conversationListRequestId||query!==$('#convq').value.trim().toLowerCase())return;
    if(!query){badgeConversationCache=list.map(item=>({...item}));badgeDataReady=true;updateLocalBadges()}
    box.innerHTML='';
    list.filter(c=>!query||c.name.toLowerCase().includes(query)||(c.handle||'').toLowerCase().includes(query)||(c.last||'').toLowerCase().includes(query)).forEach(c=>{
    const b=h('button','conv'+(conv&&conv.id===c.id?' sel':''));b.dataset.conversationId=String(c.id);
    const t=h('div','t'),r=h('div','r',c.ts?listTime(c.ts):'');
    const title=h('b');title.textContent=c.name;
    if(c.group)title.appendChild(h('small','conv-muted',' · グループ'));
    if(c.muted)title.appendChild(h('small','conv-muted',' · ミュート中'));
    const preview=h('span');preview.append(document.createTextNode((c.unread?'● ':'')+(c.last||'メッセージはまだありません')));if(c.unread)preview.setAttribute('aria-label','未読 '+c.unread+' 件: '+(c.last||''));
    t.append(title,preview);
    if(c.unread)r.appendChild(h('span','badge',c.unread>99?'99+':c.unread));
    b.append(av(c.name,48,c.avatar),t,r);
    b.setAttribute('aria-label',c.name+(c.unread?'、未読 '+c.unread+' 件':'')+(c.group?'、グループチャット':''));b.onclick=()=>selectConv(c);
    box.appendChild(b);
  });
    if(!box.children.length)box.appendChild(h('div','hint',list.length?'検索結果がありません':'トークはまだありません。右上の＋から始めましょう'));
    if(preserveScroll)box.scrollTop=oldScrollTop;
  }catch(error){if(requestId===conversationListRequestId){console.warn('会話一覧の読み込みに失敗しました',error);$('#convs').replaceChildren(h('div','hint','会話一覧を読み込めませんでした。再度お試しください'))}}
}

export function closeKuroMentionPicker(){
  kuroMentionRequest++;
  document.getElementById('kuro-mention-picker')?.remove();
  kuroMentionPickerState=null;
}

export function normalizeKuroMentionPeople(people){
  return (Array.isArray(people)?people:[]).map(person=>{
    const handle=String(person&& (person.handle||person.username||person.user_name)||'').replace(/^@/,'');
    return{id:String(person&& (person.id||person.user_id)||''),name:String(person&&(person.name||person.display_name||person.username)||'ユーザー'),handle,avatar:String(person&&(person.avatar||person.avatar_url)||'')};
  }).filter(person=>/^[A-Za-z0-9_]{3,24}$/.test(person.handle)&&person.handle.toLowerCase()!==String(ME&&ME.handle||'').toLowerCase()&&person.id!==String(ME&&ME.id||''));
}

export async function loadKuroMentionPeople(input){
  if(input.id==='cinput')return{people:normalizeKuroMentionPeople(C&&C.mem),everyone:true};
  if(!conv)return{people:[],everyone:false};
  if(conv.group){
    let members=Array.isArray(conv.members)?conv.members:[];
    if(!members.length&&REMOTE&&typeof API.groupInfo==='function'){
      try{
        const targetId=String(conv.id),info=await API.groupInfo(targetId);
        if(conv&&String(conv.id)===targetId){
          conv.members=Array.isArray(info.members)?info.members:[];
          conv.participants=Array.isArray(info.participants)?info.participants:conv.participants||[];
          members=conv.members;
        }
      }catch(error){console.warn('メンション候補のグループメンバー取得に失敗しました',error)}
    }
    if(!members.length&&Array.isArray(conv.participants)&&conv.participants.some(person=>person&&typeof person==='object'))members=conv.participants;
    return{people:normalizeKuroMentionPeople(members),everyone:true};
  }
  return{people:normalizeKuroMentionPeople([conv]),everyone:false};
}

export function positionKuroMentionPicker(){
  const state=kuroMentionPickerState,picker=document.getElementById('kuro-mention-picker');
  if(!state||!picker||!state.input.isConnected)return;
  const rect=state.input.getBoundingClientRect(),height=picker.offsetHeight||180,width=picker.offsetWidth||320;
  const left=Math.max(10,Math.min(rect.left,window.innerWidth-width-10));
  const below=window.innerHeight-rect.bottom;
  const top=below>=height+12?rect.bottom+6:Math.max(8,rect.top-height-6);
  picker.style.left=left+'px';picker.style.top=top+'px';
}

export function chooseKuroMention(option){
  const state=kuroMentionPickerState;if(!state||!option)return;
  const input=state.input,insert='@'+String(option.handle||'')+' ';
  const before=input.value.slice(0,state.start),after=input.value.slice(state.end);
  input.value=before+insert+after;
  const caret=(before+insert).length;
  input.setSelectionRange(caret,caret);
  closeKuroMentionPicker();
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.focus();
}

export function renderKuroMentionPicker(state,options){
  document.getElementById('kuro-mention-picker')?.remove();
  const picker=h('div','kuro-mention-picker');picker.id='kuro-mention-picker';
  picker.setAttribute('role','listbox');picker.setAttribute('aria-label','メンション候補');
  picker.addEventListener('pointerdown',event=>event.preventDefault());
  options.forEach((option,index)=>{
    const button=h('button','kuro-mention-option'+(index===0?' active':''));button.type='button';button.setAttribute('role','option');button.setAttribute('aria-selected',String(index===0));
    if(option.everyone)button.appendChild(h('span','kuro-mention-all','@'));
    else button.appendChild(av(option.name,32,option.avatar||''));
    const label=h('span','kuro-mention-person');label.append(h('b',null,option.everyone?'全員にメンション':option.name),h('small',null,'@'+option.handle));
    button.appendChild(label);button.onclick=()=>chooseKuroMention(option);picker.appendChild(button);
  });
  document.body.appendChild(picker);
  state.options=options;state.activeIndex=0;kuroMentionPickerState=state;
  positionKuroMentionPicker();
}

export async function updateKuroMentionPicker(input){
  const request=++kuroMentionRequest;
  const cursor=Number.isInteger(input.selectionStart)?input.selectionStart:input.value.length;
  const before=input.value.slice(0,cursor),match=before.match(/(^|[\s([{「『])@([A-Za-z0-9_]{0,24})$/);
  document.getElementById('kuro-mention-picker')?.remove();
  kuroMentionPickerState=null;
  if(!match)return;
  const start=cursor-match[0].length+match[1].length,query=String(match[2]||'').toLowerCase(),context=input.id;
  const scopeId=context==='cinput'?String(C&&C.cid||''):String(conv&&conv.id||'');
  let source;
  try{source=await loadKuroMentionPeople(input)}catch(error){console.warn('メンション候補を読み込めませんでした',error);source={people:[],everyone:false}}
  if(request!==kuroMentionRequest||!input.isConnected||context==='msg'&&(!conv||String(conv.id)!==scopeId)||context==='cinput'&&String(C&&C.cid||'')!==scopeId)return;
  const options=[];
  if(source.everyone&&(!query||'everyone'.startsWith(query)||'全員'.includes(query)))options.push({id:'',name:'全員',handle:'everyone',avatar:'',everyone:true});
  (source.people||[]).filter(person=>person.handle.toLowerCase().startsWith(query)||person.name.toLowerCase().includes(query)).slice(0,8).forEach(person=>options.push(person));
  if(!options.length)return;
  renderKuroMentionPicker({input,start,end:cursor,query,context,scopeId,options,activeIndex:0},options);
}

export function handleKuroMentionKeydown(event){
  const state=kuroMentionPickerState;if(!state||state.input!==event.currentTarget||event.isComposing)return;
  if(event.key==='Escape'){event.preventDefault();closeKuroMentionPicker();return}
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){
    event.preventDefault();state.activeIndex=(state.activeIndex+(event.key==='ArrowDown'?1:-1)+state.options.length)%state.options.length;
    const picker=document.getElementById('kuro-mention-picker');
    if(picker)Array.from(picker.children).forEach((node,index)=>{node.classList.toggle('active',index===state.activeIndex);node.setAttribute('aria-selected',String(index===state.activeIndex))});
    return;
  }
  if(event.key==='Enter'||event.key==='Tab'){
    const option=state.options[state.activeIndex];if(option){event.preventDefault();chooseKuroMention(option)}
  }
}

export function appendChatText(target,text,query){
  const value=String(text||'');
  const lower=value.toLocaleLowerCase(),needle=String(query||'').toLocaleLowerCase();
  const appendPlain=(part)=>{
    if(!part)return;
    if(!needle){target.appendChild(document.createTextNode(part));return}
    let from=0,index;
    while((index=part.toLocaleLowerCase().indexOf(needle,from))!==-1){
      if(index>from)target.appendChild(document.createTextNode(part.slice(from,index)));
      target.appendChild(h('mark','msg-hit',part.slice(index,index+needle.length)));
      from=index+needle.length;
    }
    if(from<part.length)target.appendChild(document.createTextNode(part.slice(from)));
  };
  const pattern=/(https?:\/\/[^\s<>"']+|@(?:everyone|[A-Za-z0-9_]{3,24}))/g;let cursor=0,match;
  while((match=pattern.exec(value))){
    appendPlain(value.slice(cursor,match.index));
    const token=match[0];
    if(token.startsWith('http')){
      const anchor=h('a','message-inline-link',token);anchor.href=token;anchor.target='_blank';anchor.rel='noopener noreferrer';
      anchor.addEventListener('click',event=>event.stopPropagation());target.appendChild(anchor);
    }else{
      const mention=h('span','chat-mention',token),handle=token.slice(1);
      mention.title='@'+handle;mention.style.cursor='pointer';
      mention.addEventListener('click',event=>{event.stopPropagation();if(handle.toLowerCase()!=='everyone')openUser(handle)});
      target.appendChild(mention);
    }
    cursor=pattern.lastIndex;
  }
  appendPlain(value.slice(cursor));
}

export function appendUrlPreview(target,text){
  const match=String(text||'').match(/https?:\/\/[^\s<>"']+/i);if(!match)return;
  const raw=match[0].replace(/[),.!?。、「」]+$/,'');let url;
  try{url=new URL(raw);if(!['http:','https:'].includes(url.protocol))return}catch(_){return}
  const card=h('a','message-link-preview');card.href=url.href;card.target='_blank';card.rel='noopener noreferrer';
  card.append(h('b',null,url.hostname),h('small',null,url.href.length>110?url.href.slice(0,107)+'…':url.href));
  card.addEventListener('click',event=>event.stopPropagation());target.appendChild(card);
}

export function appendChatMedia(target,message){
  const source=Array.isArray(message&&message.media)?message.media:(message&&message.img?[message.img]:[]);
  source.slice(0,6).forEach(value=>{
    const item=typeof value==='string'?{url:value,type:'image'}:(value||{});
    const sourceUrl=safeImg(item.url||'');if(!sourceUrl)return;
    const type=String(item.type||'image').toLowerCase();
    if(type==='video'){
      const video=h('video','chat-attachment-video');video.src=sourceUrl;video.controls=true;video.playsInline=true;video.preload='none';video.setAttribute('aria-label',item.name||'送信動画');
      video.addEventListener('click',event=>event.stopPropagation());target.appendChild(video);
    }else if(type==='audio'){
      const audio=h('audio','chat-attachment-audio');audio.src=sourceUrl;audio.controls=true;audio.preload='metadata';audio.setAttribute('aria-label',item.name||'送信音声');
      audio.addEventListener('click',event=>event.stopPropagation());target.appendChild(audio);
    }else if(type==='file'){
      const link=h('a','chat-attachment-file',item.name||'ファイルを開く');link.href=sourceUrl;link.target='_blank';link.rel='noopener noreferrer';link.addEventListener('click',event=>event.stopPropagation());target.appendChild(link);
    }else{
      const image=h('img','pimg');image.src=optimizedImageUrl(sourceUrl);image.alt=item.name||'送信画像';image.loading='lazy';image.decoding='async';image.addEventListener('click',event=>event.stopPropagation());target.appendChild(image);
    }
  });
}
export async function toggleChatMessageReaction(message,conversationId,emoji){
  if(!message||!message.id||!conversationId)return;
  const userId=String(ME&&ME.id||'');
  if(!userId)return toast('ログイン情報を確認できません');
  const previous=JSON.parse(JSON.stringify(message.reactions||{}));
  const next={};
  Object.entries(previous).forEach(([key,rawUsers])=>{
    const users=(Array.isArray(rawUsers)?rawUsers:[]).map(String).filter(id=>id!==userId);
    if(users.length)next[key]=users;
  });
  const current=(Array.isArray(previous[emoji])?previous[emoji]:[]).map(String);
  const already=current.includes(userId);
  if(!already){next[emoji]=Array.from(new Set([...(next[emoji]||[]),userId]));}
  message.reactions=next;
  updateChatMessageCache(conversationId,String(message.id),message);
  renderChatMessageUpdate(conversationId,message.id,message);
  try{
    await API.reactMessage(conversationId,message.id,emoji);
    return true;
  }catch(error){
    message.reactions=previous;
    updateChatMessageCache(conversationId,String(message.id),message);
    renderChatMessageUpdate(conversationId,message.id,message);
    toast(error.message||'リアクションできませんでした');
    return false;
  }
}

export function appendChatReactions(message,target,conversationId){
  const reactions=message.reactions||{},bar=h('div','msg-reactions');
  Object.entries(reactions).forEach(([emoji,rawUsers])=>{
    const users=Array.isArray(rawUsers)?rawUsers.map(String):[];
    if(!users.length)return;
    const active=users.includes(String(ME.id));
    const button=h('button','msg-reaction'+(active?' on':''),emoji+' '+users.length);
    button.type='button';button.title=emoji+'でリアクション';button.setAttribute('aria-pressed',String(active));
    button.onclick=async()=>{
      if(button.disabled)return;
      button.disabled=true;
      try{await toggleChatMessageReaction(message,conversationId,emoji)}
      finally{button.disabled=false}
    };
    bar.appendChild(button);
  });
  if(bar.children.length)target.appendChild(bar);
}

export function closeChatMessageMenu(){
  const menu=$('#chatmessagemenu');if(!menu)return;
  menu.hidden=true;menu.replaceChildren();activeChatMenuMessage=null;dismissMessageMenuBackdrop();
}

export async function openProfileShareDialog(){
  try{
    const users=await API.users('');
    dlg('プロフィールを送信',(box,close)=>{
      const search=inp('',40,'名前・ユーザーIDで検索'),list=h('div','group-settings-members'),hint=h('p','hint','送信したいアカウントを選択してください。');
      const draw=()=>{
        const query=search.value.trim().toLowerCase();list.replaceChildren();
        const matches=(users||[]).filter(person=>String(person.name||'').toLowerCase().includes(query)||String(person.handle||'').toLowerCase().includes(query));
        matches.slice(0,60).forEach(person=>{
          const item=h('button','group-settings-member');item.type='button';item.appendChild(av(person.name||'ユーザー',40,person.avatar||''));
          const identity=h('span','group-settings-identity');identity.append(h('b',null,person.name||'ユーザー'),h('small',null,'@'+String(person.handle||'').replace(/^@/,'')));item.appendChild(identity);
          item.onclick=async()=>{item.disabled=true;try{
            const result=await new Promise(resolve=>{
              if(!sendChat({profileShare:{id:String(person.id||''),name:String(person.name||'ユーザー'),handle:String(person.handle||''),avatar:String(person.avatar||''),bio:String(person.bio||'')}},{onDelivery:resolve,silent:true}))resolve({ok:false,error:new Error('トークを選択してください')});
            });
            if(!result.ok)throw result.error||new Error('プロフィールを送信できませんでした');
            close();toast('プロフィールを送信しました');
          }catch(error){toast(error.message||'プロフィールを送信できませんでした')}finally{item.disabled=false}};
          list.appendChild(item);
        });
        if(!list.children.length)list.appendChild(h('p','hint','該当するアカウントがありません'));
      };
      search.addEventListener('input',draw);draw();
      box.append(fld('アカウント検索',search),hint,list,row(bx('キャンセル','ghost',close)));
    },true);
  }catch(error){toast(error.message||'アカウント一覧を読み込めませんでした')}
}

export function openChatMessageMenu(message,event){
  if(!message||!conv)return;
  const menu=$('#chatmessagemenu');
  activeChatMenuMessage=message;menu.replaceChildren();
  const addAction=(label,icon,action,kind='')=>{
    const button=h('button',kind);button.type='button';button.setAttribute('role','menuitem');
    button.append(h('span',null,icon),h('span',null,label));
    button.onclick=async()=>{closeChatMessageMenu();await action()};menu.appendChild(button);return button;
  };
  const picker=h('div','emoji-options');
  CHAT_REACTION_EMOJIS.slice(0,8).forEach(emoji=>{
    const button=h('button');button.type='button';button.textContent=emoji;button.title=emoji+'でリアクション';
    button.setAttribute('aria-label',emoji+'でリアクション');
    button.onclick=async()=>{
      closeChatMessageMenu();
      button.disabled=true;
      await toggleChatMessageReaction(message,conv.id,emoji);
      button.disabled=false;
    };
    picker.appendChild(button);
  });
  menu.appendChild(picker);
  addAction('返信','↩',()=>setChatReply(message));
  addAction('転送','➜',()=>openForwardDialog(message,'chat'));
  addAction('プロフィールを送信','👤',()=>openProfileShareDialog());
  if(conv.group&&REMOTE){
    menu.appendChild(h('div','menu-divider'));
    addAction(message.pinned?'ピン留めを解除':'ピン留め','📌',async()=>{
      try{
        if(message.pinned)await API.unpinGroupMessage(conv.id,message.id);
        else await API.pinGroupMessage(conv.id,message.id);
        await loadMsgs();toast(message.pinned?'ピン留めを解除しました':'メッセージを固定しました');
      }catch(error){toast(error.message||'ピン留めを変更できませんでした')}
    });
  }
  if(message.text){
    addAction('コピー','▢',async()=>{
      try{await navigator.clipboard.writeText(String(message.text));toast('メッセージをコピーしました')}
      catch(error){toast('この環境ではコピーできませんでした')}
    });
  }
  if(message.mine){
    menu.appendChild(h('div','menu-divider'));
    addAction('編集','✎',()=>openChatMessageEditor(message));
    addAction('削除','⌫',async()=>{
      if(!await ask('このメッセージを削除しますか？',false))return;
      try{await API.deleteMessage(conv.id,message.id);const deletedNode=$('#chatbody').querySelector('[data-message-id="'+CSS.escape(String(message.id))+'"]');if(deletedNode)deletedNode.remove();chatMessagesCache=chatMessagesCache.filter(item=>String(item.id)!==String(message.id));toast('メッセージを削除しました')}
      catch(error){toast(error.message||'メッセージを削除できませんでした')}
    },'danger');
  }
  menu.hidden=false;
  const rect=event&&event.currentTarget&&event.currentTarget.getBoundingClientRect?event.currentTarget.getBoundingClientRect():null;
  const x=event&&Number.isFinite(event.clientX)&&event.clientX?event.clientX:(rect?rect.left:16);
  const y=event&&Number.isFinite(event.clientY)&&event.clientY?event.clientY:(rect?rect.bottom:80);
  menu.style.left=Math.max(8,Math.min(x,window.innerWidth-220))+'px';
  menu.style.top=Math.max(8,Math.min(y,window.innerHeight-260))+'px';
  presentMessageMenu(menu);
}


let activeChatComposerEdit=null;
function ensureComposerEditStyles(){
 if(document.getElementById('kuro-composer-edit-styles'))return;
 const style=document.createElement('style');style.id='kuro-composer-edit-styles';
 style.textContent='.kuro-composer-edit-cancel{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;min-height:38px;padding:0 12px;border:1px solid var(--line);border-radius:18px;background:var(--card);color:var(--muted);font:inherit;font-size:12px;font-weight:800;white-space:nowrap;cursor:pointer}.kuro-composer-edit-cancel:hover{background:var(--bg);color:var(--ink)}#chatform.kuro-composer-editing>.send,#cform.kuro-composer-editing .send{width:auto!important;min-width:58px;padding:0 14px!important}';
 document.head.appendChild(style);
}
function captureComposerButton(button){return button?{button,hidden:button.hidden,disabled:button.disabled,html:button.innerHTML,ariaLabel:button.getAttribute('aria-label'),title:button.getAttribute('title')}:null}
function restoreComposerButton(x){if(!x)return;const b=x.button;b.hidden=x.hidden;b.disabled=x.disabled;b.innerHTML=x.html;if(x.ariaLabel===null)b.removeAttribute('aria-label');else b.setAttribute('aria-label',x.ariaLabel);if(x.title===null)b.removeAttribute('title');else b.setAttribute('title',x.title)}
window.KuroSNSComposerEditHelpers={ensureComposerEditStyles,captureComposerButton,restoreComposerButton};
function finishChatComposerEdit(restoreDraft=true){
 const s=activeChatComposerEdit;if(!s)return false;activeChatComposerEdit=null;s.form.classList.remove('kuro-composer-editing');s.cancelButton.remove();s.input.value=restoreDraft?s.draft:'';s.input.placeholder=s.placeholder;restoreComposerButton(s.sendButton);s.attachments.forEach(restoreComposerButton);if(typeof autoGrowMessageInput==='function')autoGrowMessageInput(s.input);closeKuroMentionPicker();return true;
}
function beginChatComposerEdit(message){
 const id=conv&&conv.id;if(!id||!message||!message.mine||!message.text)return false;
 if(typeof window.KuroSNSCancelCommunityComposerEdit==='function')window.KuroSNSCancelCommunityComposerEdit(false);
 finishChatComposerEdit(true);
 const form=$('#chatform'),input=$('#msg'),send=form&&form.querySelector('.send');if(!form||!input||!send)return false;ensureComposerEditStyles();
 const attachments=['chimg','chsticker','chprofileshare'].map(id=>captureComposerButton($('#'+id))).filter(Boolean);
 const cancelButton=document.createElement('button');cancelButton.type='button';cancelButton.className='kuro-composer-edit-cancel';cancelButton.textContent='キャンセル';cancelButton.setAttribute('aria-label','メッセージ編集をキャンセル');cancelButton.addEventListener('click',()=>finishChatComposerEdit(true));
 const s={conversationId:String(id),messageId:String(message.id),form,input,draft:input.value,placeholder:input.placeholder,sendButton:captureComposerButton(send),attachments,cancelButton};activeChatComposerEdit=s;form.classList.add('kuro-composer-editing');
 attachments.forEach(x=>{x.button.hidden=true;x.button.disabled=true});input.value=String(message.text||'');input.placeholder='メッセージを編集中';send.textContent='保存';send.disabled=false;send.setAttribute('aria-label','変更を保存');send.title='変更を保存';form.insertBefore(cancelButton,send);closeKuroMentionPicker();if(typeof autoGrowMessageInput==='function')autoGrowMessageInput(input);input.focus();try{input.setSelectionRange(input.value.length,input.value.length)}catch(_){}return true;
}
async function submitChatComposerEdit(text){
 const s=activeChatComposerEdit;if(!s)return false;if(!conv||String(conv.id)!==s.conversationId){finishChatComposerEdit(false);toast('トークが切り替わったため編集を終了しました');return true}
 const value=String(text==null?s.input.value:text).trim();if(!value){toast('本文を入力してください');s.input.focus();return true}s.sendButton.button.disabled=true;
 try{await API.editMessage(s.conversationId,s.messageId,value);finishChatComposerEdit(true);await Promise.all([loadMsgs(),loadConvs()]);toast('メッセージを編集しました')}
 catch(error){if(activeChatComposerEdit===s){s.sendButton.button.disabled=false;s.input.focus()}toast(error.message||'メッセージを編集できませんでした')}return true;
}
window.KuroSNSSubmitChatComposerEdit=submitChatComposerEdit;window.KuroSNSCancelChatComposerEdit=finishChatComposerEdit;
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&activeChatComposerEdit){event.preventDefault();finishChatComposerEdit(true)}});

export function openChatMessageEditor(message){beginChatComposerEdit(message)}

export async function loadMsgs(options={}){
  const silent=options.silent===true,preserveScroll=options.preserveScroll===true,olderPage=options.older===true;
  if(olderPage&&(!chatMessageNext||chatOlderBusy))return;
  if(olderPage)chatOlderBusy=true;
  const requestId=++chatMessageLoadId,selectedConversationId=conv&&conv.id,lastReadAt=Number(conv&&conv.lastReadAt||0),unreadCountAtOpen=Number(conv&&conv.unread||0);
  const body=$('#chatbody'),oldHeight=body.scrollHeight,oldTop=body.scrollTop,wasAtBottom=oldHeight-oldTop-body.clientHeight<90;
  if(!silent)body.innerHTML='';
  if(!selectedConversationId){if(olderPage)chatOlderBusy=false;setChatSelectionControls(false);body.appendChild(chatEmptyState('トークを選んでください','左側の一覧から会話を選ぶと、ここにメッセージが表示されます。'));return;}
  setChatSelectionControls(true);
  if(!silent)body.appendChild(h('div','hint','メッセージを読み込み中…'));
  let response;
  const activeQuery=$('#msgsearch').value.trim();
  try{response=activeQuery&&REMOTE&&conv&&conv.group&&typeof API.searchGroupMessages==='function'?await API.searchGroupMessages(selectedConversationId,activeQuery):await API.messages(selectedConversationId,olderPage?chatMessageNext:null)}
  catch(error){
    if(requestId===chatMessageLoadId){console.warn('メッセージの読み込みに失敗しました',error);if(!silent&&!olderPage){body.replaceChildren(h('div','hint','メッセージを読み込めませんでした。再度お試しください'));toast(error.message||'メッセージを読み込めませんでした')}}
    if(olderPage)chatOlderBusy=false;
    return;
  }
  if(requestId!==chatMessageLoadId||!conv||String(conv.id)!==String(selectedConversationId)||!$('#view-chat').classList.contains('active')){if(olderPage)chatOlderBusy=false;return}
  if(olderPage)chatOlderBusy=false;
  const pageItems=Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[]);
  const chatMessageKey=String(selectedConversationId),newConversation=chatMessageKey!==lastChatMessageKey;
  if(newConversation){chatMessagesCache=[];chatMessageNext=null}
  const currentUserIds=new Set([ME&&ME.id,ME&&ME.userId,ME&&ME.user_id,ME&&ME.authUserId,ME&&ME.auth_user_id]
    .filter(value=>value!==undefined&&value!==null&&String(value).trim()!=='')
    .map(value=>String(value)));
  const mergedMessages=new Map(chatMessagesCache.map(message=>[String(message.id),message]));
  pageItems.forEach(message=>{
    const senderId=String(message.senderId||message.sender_id||message.senderUserId||message.sender_user_id||message.uid||message.authorId||message.author_id||'');
    const normalized={...message,mine:message.mine===true||(!!senderId&&currentUserIds.has(senderId))};
    mergedMessages.set(String(normalized.id),normalized);
  });
  chatMessagesCache=[...mergedMessages.values()].sort((a,b)=>(Number(a.ts)||0)-(Number(b.ts)||0)||String(a.id).localeCompare(String(b.id)));
  if(activeQuery)chatMessageNext=null;
  else if(olderPage||newConversation||!chatMessageNext)chatMessageNext=response&&response.next||null;
  const messages=chatMessagesCache;
  const chatSignature=JSON.stringify(messages.map(message=>[message.id,message.ts,message.text,message.edited,message.reactions,message.replyTo,message.groupInvite&&[message.groupInvite.id,message.groupInvite.status,message.groupInvite.groupId],message.groupInviteResponse&&[message.groupInviteResponse.id,message.groupInviteResponse.status,message.groupInviteResponse.action],message.read,message.readAt||message.read_at||null,Number(message.readCount)||0,Number(message.readTotal)||0,(Array.isArray(message.readBy)?message.readBy:[]).map(person=>[person.id,person.readAt,person.name,person.handle,person.avatar]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))),message.avatar||message.avatar_url||'']));
  if(silent&&chatMessageKey===lastChatMessageKey&&chatSignature===lastChatMessageSignature){
    await markChatNotificationsRead({kind:conv&&conv.group?'group':'direct',id:String(selectedConversationId)});
    return;
  }
  // [2026-12-15] lastReadAt未取得(0)でも受信メッセージがあれば既読を付ける
  const hasUnreadIncoming=!olderPage&&(unreadCountAtOpen>0||(
    pageItems.some(message=>{
      if(!message||message.mine)return false;
      const messageTime=Number(message.ts||message.created_at||0)||Date.parse(message.ts||message.created_at||'')||0;
      return messageTime>lastReadAt;
    })
  ));
  if(hasUnreadIncoming&&typeof API.markRead==='function'){
    try{
      const result=await API.markRead(selectedConversationId),readAt=Number(result&&result.readAt)||Date.now();
      if(conv&&String(conv.id)===String(selectedConversationId)){conv.lastReadAt=Math.max(Number(conv.lastReadAt)||0,readAt);updateConversationUnreadState(selectedConversationId,0)}
    }catch(error){console.warn('受信メッセージの既読更新に失敗しました',error)}
  }
  await markChatNotificationsRead({kind:conv&&conv.group?'group':'direct',id:String(selectedConversationId)},!silent);
  if(chatMessageKey!==lastChatMessageKey)chatMessageDisplayCount=100;
  body.innerHTML='';
  lastChatMessageKey=chatMessageKey;lastChatMessageSignature=chatSignature;
  messages.forEach(message=>{
    const extra=ephemeralChatReplies.get(String(message.id));
    if(extra&&!message.replyTo)message.replyTo=extra;
  });
  const query=$('#msgsearch').value.trim();
  const filtered=query?messages.filter(m=>(m.text||'').toLocaleLowerCase().includes(query.toLocaleLowerCase())||(m.name||'').toLocaleLowerCase().includes(query.toLocaleLowerCase())):messages;
  $('#msgsearchcount').textContent=query?filtered.length+'件 / '+messages.length+'件':'';
  if(query&&!filtered.length)body.appendChild(h('div','hint','一致するメッセージがありません'));
  else if(!filtered.length)body.appendChild(chatEmptyState('まだメッセージがありません','下の入力欄から最初のメッセージを送って会話を始めましょう。'));
  const visibleMessages=filtered;
  if(chatMessageNext){const older=h('button','community-history-more','過去のメッセージを読み込む');older.type='button';older.onclick=()=>loadMsgs({older:true,preserveScroll:true});body.appendChild(older);observeKuroPagination(older,body,'top',()=>older.click())}
  let unreadMarkerAdded=false;
  visibleMessages.forEach(m=>{
    const extra=ephemeralChatReplies.get(String(m.id));
    if(extra&&!m.replyTo)m.replyTo=extra;
    body.appendChild(renderChatMessageNode(m,selectedConversationId,query));
  });
  if(preserveScroll)body.scrollTop=Math.max(0,oldTop+(body.scrollHeight-oldHeight));
  else if(silent&&!wasAtBottom)body.scrollTop=Math.min(oldTop,Math.max(0,body.scrollHeight-body.clientHeight));
  else if(!query)bottom(body);else body.scrollTop=0;
}

export function createClientMessageId(){
  if(window.crypto&&typeof window.crypto.randomUUID==='function')return window.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,char=>{const value=Math.random()*16|0;return(char==='x'?value:(value&3|8)).toString(16)});
}

export function updateChatMessageCache(conversationId,clientId,message){
  if(String(lastChatMessageKey)!==String(conversationId))return;
  const index=chatMessagesCache.findIndex(item=>String(item.id)===String(clientId)||String(item.clientId||'')===String(clientId));
  if(index>=0)chatMessagesCache[index]={...chatMessagesCache[index],...message};
  else chatMessagesCache.push(message);
  chatMessagesCache.sort((a,b)=>(Number(a.ts)||0)-(Number(b.ts)||0)||String(a.id).localeCompare(String(b.id)));
  lastChatMessageSignature='';
}

export function renderChatMessageUpdate(conversationId,oldId,message){
  if(!conv||String(conv.id)!==String(conversationId)||!$('#view-chat').classList.contains('active')||!$('#view-chat').classList.contains('convopen'))return;
  const body=$('#chatbody'),old=body.querySelector('[data-message-id="'+CSS.escape(String(oldId))+'"]');
  if(old)old.replaceWith(renderChatMessageNode(message,conversationId,$('#msgsearch').value.trim()));
  else body.appendChild(renderChatMessageNode(message,conversationId,$('#msgsearch').value.trim()));
}

export async function sendPendingChatMessage(clientId){
  const pending=pendingChatSends.get(String(clientId));
  if(!pending)return false;
  pending.message.delivery='sending';
  renderChatMessageUpdate(pending.conversationId,clientId,pending.message);
  try{
    const response=await API.sendMessage(pending.conversationId,{...pending.payload,clientId:pending.clientId});
    const saved=response&&(response.message||response)||{};
    const message={...pending.message,...saved,id:String(saved.id||pending.clientId),clientId:pending.clientId,mine:true,uid:ME&&ME.id||pending.message.uid,name:ME&&ME.name||pending.message.name,delivery:'sent'};
    if(!message.media&&pending.payload.media)message.media=pending.payload.media;
    if(!message.img&&pending.payload.img)message.img=pending.payload.img;
    if(pending.target&&message.id)ephemeralChatReplies.set(String(message.id),pending.target);
    pendingChatSends.delete(String(clientId));
    updateChatMessageCache(pending.conversationId,clientId,message);
    renderChatMessageUpdate(pending.conversationId,clientId,message);
    updateConversationPreview(pending.conversationId,message,false);
    if(typeof pending.onDelivery==='function')pending.onDelivery({ok:true,message});
    // Chat push is emitted server-side after the authoritative DB_DM/DB_GROUP
    // write and notification insert. Do not re-query the legacy KURO_SNS_DB mirror here.
    return true;
  }catch(error){
    pending.message.delivery='failed';
    renderChatMessageUpdate(pending.conversationId,clientId,pending.message);
    if(typeof pending.onDelivery==='function')pending.onDelivery({ok:false,error});
    if(!pending.silent){console.warn('メッセージ送信に失敗しました',error);toast(sendFailureToastMessage(error))}
    return false;
  }
}

export function retryChatMessage(clientId){return sendPendingChatMessage(clientId)}

export function sendChat(payload,options={}){
  if(!conv)return false;
  const target=chatReplyTarget?{...chatReplyTarget}:null,conversationId=String(conv.id),clientId=createClientMessageId();
  const requestPayload={...payload,clientId};
  if(target)requestPayload.replyTo=target;
  const message={
    ...requestPayload,id:clientId,clientId,uid:ME&&ME.id||'',name:ME&&ME.name||'あなた',
    handle:ME&&ME.handle||'',avatar:ME&&ME.avatar||'',mine:true,ts:Date.now(),delivery:'sending'
  };
  pendingChatSends.set(clientId,{clientId,conversationId,payload:requestPayload,message,target,group:!!conv.group,onDelivery:typeof options.onDelivery==='function'?options.onDelivery:null,silent:options.silent===true});
  if(String(lastChatMessageKey)===conversationId)updateChatMessageCache(conversationId,clientId,message);
  if($('#view-chat').classList.contains('active')&&$('#view-chat').classList.contains('convopen')&&conv&&String(conv.id)===conversationId){
    const body=$('#chatbody'),oldHeight=body.scrollHeight,oldTop=body.scrollTop,wasAtBottom=oldHeight-oldTop-body.clientHeight<90;
    if(!body.querySelector('[data-message-id]'))body.replaceChildren();
    body.appendChild(renderChatMessageNode(message,conversationId,$('#msgsearch').value.trim()));
    if(wasAtBottom)bottom(body);else body.scrollTop=oldTop+(body.scrollHeight-oldHeight);
  }
  updateConversationPreview(conversationId,message,false);
  clearChatReply();
  sendPendingChatMessage(clientId).catch(error=>console.warn('Optimistic chat send failed:',error));
  return true;
}
