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


/* Chat list improvements: per-account pins, unread boundary, and new-message jump. */
let chatPinnedOwnerKey='',chatPinnedConversationIds=[],chatPendingIncomingCount=0,chatConversationClickSuppressedUntil=0;
let chatConversationFilter='all',chatConversationListCache=[],chatConversationOffline=false;
const CHAT_CONVERSATION_FILTERS=[['all','すべて'],['unread','未読'],['direct','個人'],['group','グループ'],['pinned','固定']];
function chatConversationMatchesQuery(item,query){
  if(!query)return true;
  return String(item&&item.name||'').toLowerCase().includes(query)||
    String(item&&item.handle||'').toLowerCase().includes(query)||
    String(item&&item.last||'').toLowerCase().includes(query);
}
function chatConversationFilterMatches(item,filter=chatConversationFilter){
  if(filter==='unread')return Number(item&&item.unread)>0;
  if(filter==='direct')return !item?.group;
  if(filter==='group')return !!item?.group;
  if(filter==='pinned')return isChatConversationPinned(item&&item.id);
  return true;
}
function renderChatConversationFilters(list,query){
  const host=$('#chat-list-filters');if(!host)return;
  const matching=(Array.isArray(list)?list:[]).filter(item=>chatConversationMatchesQuery(item,query));
  host.replaceChildren();
  CHAT_CONVERSATION_FILTERS.forEach(([value,label])=>{
    const count=value==='all'?matching.length:matching.filter(item=>chatConversationFilterMatches(item,value)).length;
    const button=h('button','chat-list-filter',label+' '+count);button.type='button';
    button.setAttribute('role','tab');button.setAttribute('aria-selected',String(chatConversationFilter===value));
    button.tabIndex=chatConversationFilter===value?0:-1;
    button.onclick=()=>{
      chatConversationFilter=value;
      const box=$('#convs'),scrollTop=box?box.scrollTop:0;
      renderConversationList(chatConversationListCache,String($('#convq').value||'').trim().toLowerCase(),true,scrollTop);
    };
    host.appendChild(button);
  });
}
function renderConversationList(list,query,preserveScroll,oldScrollTop){
  const box=$('#convs'),source=Array.isArray(list)?list:[];
  chatConversationListCache=source.slice();
  const normalizedQuery=String(query||'').trim().toLowerCase();
  const visible=source.filter(item=>chatConversationMatchesQuery(item,normalizedQuery))
    .filter(item=>chatConversationFilterMatches(item));
  box.replaceChildren();
  sortChatConversations(visible).forEach(item=>box.appendChild(buildChatConversationRow(item)));
  renderChatConversationFilters(source,normalizedQuery);
  if(chatConversationOffline)box.appendChild(h('div','hint','オフライン表示：保存済みの会話一覧です'));
  if(!visible.length){
    const message=normalizedQuery?'検索結果がありません':
      chatConversationFilter==='unread'?'未読のトークはありません':
      chatConversationFilter==='direct'?'個人トークはありません':
      chatConversationFilter==='group'?'グループトークはありません':
      chatConversationFilter==='pinned'?'固定したトークはありません':
      source.length?'トークがありません':'トークはまだありません。右上の＋から始めましょう';
    box.appendChild(h('div','hint',message));
  }
  if(preserveScroll)box.scrollTop=oldScrollTop;
}


function chatPinOwnerKey(){return String(ME&&(ME.id||ME.userId||ME.user_id||ME.handle)||'anonymous')}
function getPinnedConversationIds(){const owner=chatPinOwnerKey();if(owner!==chatPinnedOwnerKey){chatPinnedOwnerKey=owner;try{const p=JSON.parse(localStorage.getItem('kuro-sns-chat-pins-v1:'+owner)||'[]');chatPinnedConversationIds=Array.isArray(p)?Array.from(new Set(p.map(String))).slice(0,10):[]}catch(_){chatPinnedConversationIds=[]}}return chatPinnedConversationIds}
function isChatConversationPinned(id){return getPinnedConversationIds().includes(String(id))}
function sortChatConversations(list){const pins=getPinnedConversationIds();return(Array.isArray(list)?list:[]).map((item,index)=>({item,index,pinned:pins.includes(String(item.id))})).sort((a,b)=>(Number(b.pinned)-Number(a.pinned))||((Number(b.item.ts)||Date.parse(b.item.ts)||0)-(Number(a.item.ts)||Date.parse(a.item.ts)||0))||a.index-b.index).map(x=>x.item)}
function formatChatConversationTime(value){if(value===undefined||value===null||value==='')return'';const n=Number(value),d=new Date(Number.isFinite(n)&&n>0?(n<1e12?n*1000:n):value);if(Number.isNaN(d.getTime()))return'';const now=new Date(),day=x=>new Date(x.getFullYear(),x.getMonth(),x.getDate()).getTime(),diff=Math.round((day(now)-day(d))/86400000);if(diff<=0)return d.toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'});if(diff===1)return'昨日';return(d.getFullYear()!==now.getFullYear()?d.getFullYear()+'/':'')+(d.getMonth()+1)+'/'+d.getDate()}
function ensureChatConversationStyles(){if(document.getElementById('kuro-chat-list-polish-styles'))return;const st=document.createElement('style');st.id='kuro-chat-list-polish-styles';st.textContent='.conv{min-height:76px}.conv.pinned{background:color-mix(in srgb,var(--accent-soft) 48%,transparent)}.conv .t{min-width:0}.conv .conv-preview{display:block;margin-top:3px;max-width:100%;font-size:12px!important;font-weight:400!important;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--muted)}.conv .conv-preview.is-unread{color:var(--ink);font-weight:700!important}.conv .r{min-width:42px;flex:0 0 auto}.conv .conv-time{white-space:nowrap}.conv .conv-pin{font-size:11px;color:var(--accent)}.chat-conversation-menu{position:fixed;z-index:10050;min-width:190px;padding:6px;background:var(--card);border:1px solid var(--line);border-radius:12px;box-shadow:0 12px 36px #0002}.chat-conversation-menu[hidden]{display:none}.chat-conversation-menu button{display:flex;width:100%;align-items:center;min-height:42px;padding:8px 12px;border:0;border-radius:8px;background:transparent;color:var(--ink);font:inherit;font-size:13px;text-align:left;cursor:pointer}.chatpane.chatpane-jump-host{position:relative}#chat-jump-latest{position:absolute;z-index:15;right:20px;bottom:88px;display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:0 15px;border:1px solid var(--line);border-radius:22px;background:var(--card);color:var(--ink);font:inherit;font-size:12px;font-weight:800;box-shadow:0 5px 20px #0002;cursor:pointer}#chat-jump-latest[hidden]{display:none}@media(max-width:760px){#chat-jump-latest{right:12px;bottom:82px;min-height:38px;padding:0 12px}}';document.head.appendChild(st)}
function closeChatConversationMenu(){const m=document.getElementById('kuro-chat-conversation-menu');if(!m)return;if(m._dismiss){document.removeEventListener('pointerdown',m._dismiss);document.removeEventListener('keydown',m._keyDismiss);m._dismiss=null;m._keyDismiss=null}m.hidden=true;m.replaceChildren()}
function openChatConversationMenu(c,row){ensureChatConversationStyles();let m=document.getElementById('kuro-chat-conversation-menu');if(!m){m=document.createElement('div');m.id='kuro-chat-conversation-menu';m.className='chat-conversation-menu';m.hidden=true;document.body.appendChild(m)}closeChatConversationMenu();const pinned=isChatConversationPinned(c.id),action=document.createElement('button');action.type='button';action.textContent=pinned?'📌 固定を解除':'📌 上部に固定';action.onclick=async()=>{const id=String(c.id),ids=getPinnedConversationIds().slice();if(pinned)chatPinnedConversationIds=ids.filter(x=>x!==id);else{if(ids.length>=10){toast('トークの固定は最大10件です');closeChatConversationMenu();return}chatPinnedConversationIds=[id,...ids.filter(x=>x!==id)]}try{localStorage.setItem('kuro-sns-chat-pins-v1:'+chatPinOwnerKey(),JSON.stringify(chatPinnedConversationIds))}catch(_){toast('この端末に固定設定を保存できませんでした');closeChatConversationMenu();return}closeChatConversationMenu();await loadConvs({preserveScroll:true});toast(pinned?'トークの固定を解除しました':'トークを上部に固定しました')};m.appendChild(action);const r=row.getBoundingClientRect();m.hidden=false;m.style.left=Math.max(8,Math.min(innerWidth-218,r.left))+'px';m.style.top=Math.max(8,Math.min(innerHeight-58,r.bottom-4))+'px';m._dismiss=e=>{if(!m.contains(e.target))closeChatConversationMenu()};m._keyDismiss=e=>{if(e.key==='Escape')closeChatConversationMenu()};document.addEventListener('pointerdown',m._dismiss);document.addEventListener('keydown',m._keyDismiss)}
function buildChatConversationRow(c){ensureChatConversationStyles();const pinned=isChatConversationPinned(c.id),unread=Math.max(0,Number(c.unread)||0),name=String(c.name||'ユーザー'),b=h('button','conv'+(conv&&String(conv.id)===String(c.id)?' sel':'')+(pinned?' pinned':''));b.dataset.conversationId=String(c.id);const t=h('div','t'),r=h('div','r'),title=h('b');title.textContent=name;if(c.group)title.appendChild(h('small','conv-muted',' · グループ'));if(c.muted)title.appendChild(h('small','conv-muted',' · ミュート中'));const preview=h('span','conv-preview',String(c.last||'メッセージはまだありません'));preview.classList.toggle('is-unread',unread>0);if(unread)preview.setAttribute('aria-label','未読 '+unread+' 件: '+String(c.last||''));t.append(title,preview);r.appendChild(h('span','conv-time',formatChatConversationTime(c.ts)));if(pinned)r.appendChild(h('span','conv-pin','📌'));if(unread)r.appendChild(h('span','badge',unread>99?'99+':unread));b.append(av(name,48,c.avatar),t,r);b.setAttribute('aria-label',name+(pinned?'、上部に固定':'')+(unread?'、未読 '+unread+' 件':'')+(c.group?'、グループチャット':''));b.title='長押しまたは右クリックで固定設定';b.onclick=()=>{if(Date.now()<chatConversationClickSuppressedUntil){chatConversationClickSuppressedUntil=0;return}selectConv(c)};b.addEventListener('contextmenu',e=>{e.preventDefault();openChatConversationMenu(c,b)});b.addEventListener('keydown',e=>{if((e.shiftKey&&e.key==='F10')||e.key==='ContextMenu'){e.preventDefault();openChatConversationMenu(c,b)}});let timer=0;b.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse')return;clearTimeout(timer);timer=setTimeout(()=>{chatConversationClickSuppressedUntil=Date.now()+1000;openChatConversationMenu(c,b)},520)},{passive:true});['pointerup','pointerleave','pointercancel'].forEach(type=>b.addEventListener(type,()=>clearTimeout(timer),{passive:true}));return b}
function findChatUnreadStartIndex(messages,lastReadAt,unreadCount){const incoming=[];(Array.isArray(messages)?messages:[]).forEach((m,i)=>{if(!m||m.mine)return;const raw=m.ts||m.created_at||m.createdAt||0,n=Number(raw),time=Number.isFinite(n)&&n>0?(n<1e12?n*1000:n):(Date.parse(raw)||0);incoming.push({index:i,time})});if(!incoming.length)return-1;const n=Number(lastReadAt),readTime=Number.isFinite(n)&&n>0?(n<1e12?n*1000:n):(Date.parse(lastReadAt)||0);if(readTime){const hit=incoming.find(x=>x.time>readTime);if(hit)return hit.index}const count=Math.min(incoming.length,Math.max(0,Number(unreadCount)||0));return count?incoming[incoming.length-count].index:-1}
function ensureChatJumpButton(){const body=$('#chatbody');if(!body||!body.parentElement)return null;const pane=body.parentElement;pane.classList.add('chatpane-jump-host');let b=document.getElementById('chat-jump-latest');if(!b){b=h('button','','↓ 新着メッセージ');b.id='chat-jump-latest';b.type='button';b.hidden=true;pane.appendChild(b);b.onclick=()=>{chatPendingIncomingCount=0;syncChatJumpButton();void loadMsgs({silent:true,jumpLatest:true})}}else if(b.parentElement!==pane)pane.appendChild(b);if(!body._kuroChatJumpScrollBound){body._kuroChatJumpScrollBound=true;body.addEventListener('scroll',()=>{if(body.scrollHeight-body.scrollTop-body.clientHeight<72){chatPendingIncomingCount=0;syncChatJumpButton()}},{passive:true})}return b}
function syncChatJumpButton(){const b=ensureChatJumpButton();if(!b)return;b.hidden=chatPendingIncomingCount<=0;b.textContent='↓ 新着メッセージ'+(chatPendingIncomingCount>0?' '+chatPendingIncomingCount+'件':'')}
function clearChatPendingNewMessages(){chatPendingIncomingCount=0;syncChatJumpButton()}
function addChatPendingNewMessages(count,atBottom){if(atBottom)chatPendingIncomingCount=0;else chatPendingIncomingCount=Math.min(999,chatPendingIncomingCount+Math.max(0,Number(count)||0));syncChatJumpButton()}
window.KuroSNSChatNewMessageArrived=(id,count,atBottom)=>{if(conv&&String(conv.id)===String(id))addChatPendingNewMessages(count,!!atBottom)};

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
  label.style.cssText='display:block;max-width:92%;padding:7px 13px;border-radius:16px;background:var(--accent-soft);color:var(--ink);border:1px solid var(--line);font-size:12px;line-height:1.5;text-align:center;overflow-wrap:anywhere;';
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
  conv=null;clearChatPendingNewMessages();$('#chatcallaudio').hidden=true;$('#chatcallchoices').hidden=true;$('#chatcallaudio').setAttribute('aria-expanded','false');clearChatReply();setChatSelectionControls(false);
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
    const preview=node.querySelector('.conv-preview')||node.querySelector('.t span');
    if(preview)preview.classList.toggle('is-unread',count>0);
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
  clearChatPendingNewMessages();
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


export async function openDirectChatForUser(userId){
  const targetId=String(userId||"").trim();
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetId)){
    throw new Error("チャット相手のIDが正しくありません");
  }
  if(!REMOTE)throw new Error("チャットサーバーに接続できません。再読み込みしてください。");
  if(ME&&String(ME.id)===targetId)throw new Error("自分自身とのチャットは開始できません");
  const conversation=await API.createConv(targetId);
  await loadConvs({preserveScroll:true});
  await selectConv(conversation);
  return conversation;
}

export async function loadConvs(options={}){
  const preserveScroll=options.preserveScroll===true,box=$('#convs'),oldScrollTop=box.scrollTop;
  const requestId=++conversationListRequestId,query=$('#convq').value.trim().toLowerCase();
  try{
    const list=await API.convs();
    if(requestId!==conversationListRequestId||query!==$('#convq').value.trim().toLowerCase())return;
    if(!query){badgeConversationCache=list.map(item=>({...item}));badgeDataReady=true;updateLocalBadges()}
    chatConversationOffline=false;
    renderConversationList(list,query,preserveScroll,oldScrollTop);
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

let kuroChatImageViewerState=null,kuroChatImageViewerUi=null;
function kuroChatImageItems(message){
  const source=Array.isArray(message&&message.media)?message.media:(message&&message.img?[message.img]:[]);
  return source.slice(0,6).map(value=>typeof value==='string'?{url:value,type:'image'}:(value||{}))
    .filter(item=>!['video','audio','file'].includes(String(item.type||'image').toLowerCase()))
    .map(item=>({url:safeImg(item.url||''),name:String(item.name||''),alt:String(item.name||'送信画像')}))
    .filter(item=>!!item.url);
}
function kuroChatImageViewerStyle(){
  if(document.getElementById('kuro-chat-image-viewer-style'))return;
  const style=document.createElement('style');style.id='kuro-chat-image-viewer-style';
  style.textContent=[
    '#kuro-chat-image-viewer{position:fixed;inset:0;z-index:100500;display:flex;align-items:center;justify-content:center;box-sizing:border-box;padding:calc(58px + env(safe-area-inset-top)) 58px calc(76px + env(safe-area-inset-bottom));background:rgba(0,0,0,.97);color:#fff;overscroll-behavior:contain;touch-action:pan-x pan-y}',
    '#kuro-chat-image-viewer[hidden]{display:none!important}',
    '#kuro-chat-image-viewer .kuro-civ-viewport{display:flex;align-items:center;justify-content:center;width:100%;height:100%;overflow:hidden;touch-action:none}',
    '#kuro-chat-image-viewer .kuro-civ-image{display:block;max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;transform-origin:center center;user-select:none;-webkit-user-drag:none;touch-action:none}',
    '#kuro-chat-image-viewer .kuro-civ-button{display:inline-flex;align-items:center;justify-content:center;min-width:42px;height:42px;padding:0 13px;border:1px solid rgba(255,255,255,.2);border-radius:24px;background:rgba(35,35,35,.78);color:#fff;font:600 14px/1 system-ui,sans-serif;cursor:pointer;backdrop-filter:blur(10px)}',
    '#kuro-chat-image-viewer .kuro-civ-button:disabled{opacity:.35;cursor:default}',
    '#kuro-chat-image-viewer .kuro-civ-top{position:absolute;top:calc(12px + env(safe-area-inset-top));right:calc(12px + env(safe-area-inset-right));left:calc(12px + env(safe-area-inset-left));display:flex;align-items:center;justify-content:flex-end;gap:8px}',
    '#kuro-chat-image-viewer .kuro-civ-counter{margin-right:auto;color:#fff;font:500 13px/1.4 system-ui,sans-serif;text-shadow:0 1px 4px #000}',
    '#kuro-chat-image-viewer .kuro-civ-nav{position:absolute;top:50%;transform:translateY(-50%);width:44px;height:52px;padding:0;font-size:27px}',
    '#kuro-chat-image-viewer .kuro-civ-prev{left:calc(10px + env(safe-area-inset-left))}',
    '#kuro-chat-image-viewer .kuro-civ-next{right:calc(10px + env(safe-area-inset-right))}',
    '#kuro-chat-image-viewer .kuro-civ-bottom{position:absolute;bottom:calc(12px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);display:flex;align-items:center;justify-content:center;gap:8px;max-width:calc(100vw - 24px)}',
    '#kuro-chat-image-viewer .kuro-civ-bottom .kuro-civ-button{white-space:nowrap}',
    '.chat-image-gallery{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;width:min(360px,78vw);max-width:100%;margin-top:7px;overflow:hidden;border-radius:12px}',
    '.chat-image-gallery[data-count="1"]{display:block;width:auto;max-width:100%;border-radius:0}',
    '.chat-image-trigger{display:block;position:relative;min-width:0;min-height:0;width:100%;height:100%;padding:0;border:0;border-radius:0;background:transparent;overflow:hidden;cursor:zoom-in;line-height:0}',
    '.chat-image-trigger:focus-visible{outline:3px solid var(--accent,#5b8cff);outline-offset:2px;z-index:1}',
    '.chat-image-trigger .pimg{display:block;width:100%;height:100%;max-width:none;max-height:none;min-width:0;object-fit:cover;object-position:center;margin:0;border:0;border-radius:0;background:#161616}',
    '.chat-image-gallery[data-count="1"] .chat-image-trigger{width:auto;height:auto;max-width:min(360px,78vw);max-height:380px;border-radius:12px}',
    '.chat-image-gallery[data-count="1"] .pimg{width:auto;height:auto;max-width:min(360px,78vw);max-height:380px;object-fit:contain;border-radius:12px}',
    '.chat-image-gallery[data-count="2"] .chat-image-trigger,.chat-image-gallery[data-count="4"] .chat-image-trigger,.chat-image-gallery[data-count="5"] .chat-image-trigger,.chat-image-gallery[data-count="6"] .chat-image-trigger{aspect-ratio:1}',
    '.chat-image-gallery[data-count="3"]{grid-auto-rows:104px}',
    '.chat-image-gallery[data-count="3"] .chat-image-trigger:first-child{grid-row:span 2}',
    '@media(max-width:600px){#kuro-chat-image-viewer{padding:calc(54px + env(safe-area-inset-top)) 8px calc(74px + env(safe-area-inset-bottom))}#kuro-chat-image-viewer .kuro-civ-nav{width:38px;height:44px;min-width:38px;background:rgba(25,25,25,.45)}#kuro-chat-image-viewer .kuro-civ-prev{left:4px}#kuro-chat-image-viewer .kuro-civ-next{right:4px}.chat-image-gallery{width:min(300px,76vw)}.chat-image-gallery[data-count="1"] .chat-image-trigger,.chat-image-gallery[data-count="1"] .pimg{max-width:min(300px,76vw);max-height:320px}}'
  ].join('');
  document.head.appendChild(style);
}
function kuroBuildImageViewerButton(label,className,title){
  const button=document.createElement('button');button.type='button';button.className='kuro-civ-button '+(className||'');button.textContent=label;
  if(title)button.title=title;
  return button;
}
function kuroUpdateChatImageViewer(){
  const ui=kuroChatImageViewerUi,state=kuroChatImageViewerState;if(!ui||!state)return;
  const item=state.items[state.index];if(!item)return;
  ui.image.alt=item.alt||'送信画像';ui.image.src=item.url;
  ui.counter.textContent=(state.index+1)+' / '+state.items.length;
  ui.prev.hidden=state.items.length<2;ui.next.hidden=state.items.length<2;
  ui.prev.disabled=state.index<=0;ui.next.disabled=state.index>=state.items.length-1;
  ui.zoomLabel.textContent=Math.round(state.scale*100)+'%';
  ui.image.style.transform='translate('+state.panX+'px,'+state.panY+'px) scale('+state.scale+')';
  const next=state.items[state.index+1];if(next){const preload=new Image();preload.src=next.url}
}
function kuroSetChatImageZoom(value){
  const state=kuroChatImageViewerState;if(!state)return;
  state.scale=Math.max(1,Math.min(4,Number(value)||1));
  if(state.scale===1){state.panX=0;state.panY=0}
  kuroUpdateChatImageViewer();
}
function kuroMoveChatImageViewer(delta){
  const state=kuroChatImageViewerState;if(!state)return;
  const next=state.index+delta;if(next<0||next>=state.items.length)return;
  state.index=next;state.scale=1;state.panX=0;state.panY=0;kuroUpdateChatImageViewer();
}
function kuroCloseChatImageViewer(){
  const ui=kuroChatImageViewerUi,state=kuroChatImageViewerState;if(!ui||!state)return;
  ui.overlay.hidden=true;document.body.style.overflow=state.previousOverflow||'';
  kuroChatImageViewerState=null;state.returnFocus&&state.returnFocus.isConnected&&state.returnFocus.focus();
}
async function kuroDownloadChatImage(item){
  if(!item||!item.url)return;
  const safeUrl=safeImg(item.url);if(!safeUrl){toast('この画像は保存できません');return}
  const fallback=()=>{const link=document.createElement('a');link.href=safeUrl;link.target='_blank';link.rel='noopener noreferrer';link.download=item.name||'kuro-sns-image';document.body.appendChild(link);link.click();link.remove();toast('画像を開きました。表示された画像を保存してください')};
  try{
    const response=await fetch(safeUrl,{mode:'cors',credentials:'omit',cache:'force-cache'});
    if(!response.ok)throw new Error('画像を取得できませんでした');
    const blob=await response.blob();if(!blob.size)throw new Error('画像データが空です');
    const objectUrl=URL.createObjectURL(blob),link=document.createElement('a');
    let filename=String(item.name||'kuro-sns-image').trim();
    try{if(!filename||filename==='kuro-sns-image'){const path=new URL(safeUrl,location.href).pathname;filename=decodeURIComponent(path.split('/').pop()||filename)}}catch(_){}
    filename=filename.replace(/[\\/:*?"<>|]+/g,'_').slice(0,100)||'kuro-sns-image';
    if(!/\.[a-z0-9]{2,5}$/i.test(filename)){const ext=(blob.type.split('/')[1]||'jpg').replace('jpeg','jpg').replace(/[^a-z0-9]/gi,'');filename+='.'+(ext||'jpg')}
    link.href=objectUrl;link.download=filename;link.style.display='none';document.body.appendChild(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(objectUrl),60000);toast('画像を保存しました');
  }catch(error){console.warn('KURO SNS image download failed:',error);fallback()}
}
function kuroEnsureChatImageViewer(){
  if(kuroChatImageViewerUi)return kuroChatImageViewerUi;
  kuroChatImageViewerStyle();
  const overlay=document.createElement('div');overlay.id='kuro-chat-image-viewer';overlay.hidden=true;overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','画像ビューア');
  const viewport=document.createElement('div');viewport.className='kuro-civ-viewport';
  const image=document.createElement('img');image.className='kuro-civ-image';image.draggable=false;viewport.appendChild(image);
  const top=document.createElement('div');top.className='kuro-civ-top';
  const counter=document.createElement('span');counter.className='kuro-civ-counter';
  const close=kuroBuildImageViewerButton('×','kuro-civ-close','閉じる');close.setAttribute('aria-label','画像を閉じる');
  const prev=kuroBuildImageViewerButton('‹','kuro-civ-nav kuro-civ-prev','前の画像');prev.setAttribute('aria-label','前の画像');
  const next=kuroBuildImageViewerButton('›','kuro-civ-nav kuro-civ-next','次の画像');next.setAttribute('aria-label','次の画像');
  const bottom=document.createElement('div');bottom.className='kuro-civ-bottom';
  const zoomOut=kuroBuildImageViewerButton('−','','縮小'),zoomLabel=kuroBuildImageViewerButton('100%','','拡大率'),zoomIn=kuroBuildImageViewerButton('+','','拡大'),download=kuroBuildImageViewerButton('↓ 保存','','画像を保存');
  zoomLabel.disabled=true;
  top.append(counter,close);bottom.append(zoomOut,zoomLabel,zoomIn,download);overlay.append(viewport,prev,next,top,bottom);document.body.appendChild(overlay);
  close.addEventListener('click',kuroCloseChatImageViewer);prev.addEventListener('click',()=>kuroMoveChatImageViewer(-1));next.addEventListener('click',()=>kuroMoveChatImageViewer(1));
  zoomOut.addEventListener('click',()=>kuroSetChatImageZoom((kuroChatImageViewerState?.scale||1)-.25));
  zoomIn.addEventListener('click',()=>kuroSetChatImageZoom((kuroChatImageViewerState?.scale||1)+.25));
  download.addEventListener('click',()=>{const state=kuroChatImageViewerState;if(state)void kuroDownloadChatImage(state.items[state.index])});
  overlay.addEventListener('click',event=>{if(event.target===overlay)kuroCloseChatImageViewer()});
  viewport.addEventListener('wheel',event=>{if(!kuroChatImageViewerState)return;event.preventDefault();kuroSetChatImageZoom(kuroChatImageViewerState.scale+(event.deltaY<0?.15:-.15))},{passive:false});
  image.addEventListener('dblclick',event=>{event.preventDefault();const state=kuroChatImageViewerState;if(state)kuroSetChatImageZoom(state.scale>1?1:2)});
  let gesture=null,lastTap=0,lastTapX=0,lastTapY=0;
  viewport.addEventListener('touchstart',event=>{
    if(!kuroChatImageViewerState)return;
    if(event.touches.length===2){const a=event.touches[0],b=event.touches[1];gesture={mode:'pinch',distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),scale:kuroChatImageViewerState.scale}}
    else if(event.touches.length===1){const point=event.touches[0];gesture={mode:kuroChatImageViewerState.scale>1?'pan':'swipe',x:point.clientX,y:point.clientY,panX:kuroChatImageViewerState.panX,panY:kuroChatImageViewerState.panY}}
  },{passive:true});
  viewport.addEventListener('touchmove',event=>{
    const state=kuroChatImageViewerState;if(!state||!gesture)return;
    if(event.touches.length===2&&gesture.mode==='pinch'){event.preventDefault();const a=event.touches[0],b=event.touches[1],distance=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);state.scale=Math.max(1,Math.min(4,gesture.scale*distance/Math.max(1,gesture.distance)));kuroUpdateChatImageViewer()}
    else if(event.touches.length===1&&gesture.mode==='pan'&&state.scale>1){event.preventDefault();const point=event.touches[0];state.panX=gesture.panX+(point.clientX-gesture.x);state.panY=gesture.panY+(point.clientY-gesture.y);kuroUpdateChatImageViewer()}
  },{passive:false});
  viewport.addEventListener('touchend',event=>{
    const state=kuroChatImageViewerState;if(!state||!gesture)return;
    const current=gesture;gesture=null;
    if(current.mode==='swipe'&&event.changedTouches&&event.changedTouches[0]){
      const point=event.changedTouches[0],dx=point.clientX-current.x,dy=point.clientY-current.y;
      if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.25){kuroMoveChatImageViewer(dx<0?1:-1);return}
      const now=Date.now();if(now-lastTap<320&&Math.abs(point.clientX-lastTapX)<28&&Math.abs(point.clientY-lastTapY)<28){kuroSetChatImageZoom(state.scale>1?1:2);lastTap=0}else{lastTap=now;lastTapX=point.clientX;lastTapY=point.clientY}
    }
  },{passive:true});
  document.addEventListener('keydown',event=>{
    if(!kuroChatImageViewerState)return;
    if(event.key==='Escape'){event.preventDefault();kuroCloseChatImageViewer()}
    else if(event.key==='ArrowLeft')kuroMoveChatImageViewer(-1);
    else if(event.key==='ArrowRight')kuroMoveChatImageViewer(1);
    else if(event.key==='+'||event.key==='=')kuroSetChatImageZoom(kuroChatImageViewerState.scale+.25);
    else if(event.key==='-')kuroSetChatImageZoom(kuroChatImageViewerState.scale-.25);
  });
  kuroChatImageViewerUi={overlay,viewport,image,counter,close,prev,next,zoomLabel};
  return kuroChatImageViewerUi;
}
function kuroOpenChatImageViewer(items,index=0){
  if(!Array.isArray(items)||!items.length)return;
  const ui=kuroEnsureChatImageViewer();
  kuroChatImageViewerState={items,index:Math.max(0,Math.min(items.length-1,Number(index)||0)),scale:1,panX:0,panY:0,previousOverflow:document.body.style.overflow,returnFocus:document.activeElement};
  document.body.style.overflow='hidden';ui.overlay.hidden=false;kuroUpdateChatImageViewer();ui.close.focus();
}

export function appendChatMedia(target,message){
  const source=Array.isArray(message&&message.media)?message.media:(message&&message.img?[message.img]:[]);
  const imageItems=kuroChatImageItems(message);
  if(imageItems.length){
    const gallery=document.createElement('div');gallery.className='chat-image-gallery';gallery.dataset.count=String(imageItems.length);
    imageItems.forEach((item,index)=>{
      const button=document.createElement('button');button.type='button';button.className='chat-image-trigger';button.title='タップして画像を全画面表示';button.setAttribute('aria-label','画像 '+(index+1)+' を全画面表示');
      const image=document.createElement('img');image.className='pimg';image.alt=item.alt;image.loading='lazy';image.decoding='async';
      let thumb=item.url;if(typeof optimizedImageUrl==='function'){try{thumb=optimizedImageUrl(item.url)||item.url}catch(_){}}
      image.src=thumb;button.appendChild(image);
      let pressTimer=0,longPressed=false,clearLongPressFlag=0;
      button.addEventListener('click',event=>{
        event.stopPropagation();
        if(longPressed){longPressed=false;event.preventDefault();return}
        kuroOpenChatImageViewer(imageItems,index);
      });
      button.addEventListener('contextmenu',event=>{
        event.preventDefault();event.stopPropagation();
        if(longPressed)return;
        event.kuroImageIndex=index;openChatMessageMenu(message,event);
      });
      button.addEventListener('pointerdown',event=>{
        if(event.pointerType==='mouse')return;
        clearTimeout(pressTimer);clearTimeout(clearLongPressFlag);longPressed=false;
        const x=event.clientX,y=event.clientY;
        pressTimer=setTimeout(()=>{
          longPressed=true;
          openChatMessageMenu(message,{currentTarget:button,clientX:x,clientY:y,kuroImageIndex:index});
          clearLongPressFlag=setTimeout(()=>{longPressed=false},1200);
        },520);
      },{passive:true});
      ['pointerup','pointerleave','pointercancel'].forEach(type=>button.addEventListener(type,()=>clearTimeout(pressTimer),{passive:true}));
      gallery.appendChild(button);
    });
    target.appendChild(gallery);
  }
  source.slice(0,6).forEach(value=>{
    const item=typeof value==='string'?{url:value,type:'image'}:(value||{});
    const sourceUrl=safeImg(item.url||'');if(!sourceUrl)return;
    const type=String(item.type||'image').toLowerCase();
    if(!['video','audio','file'].includes(type))return;
    if(type==='video'){
      const video=document.createElement('video');video.className='chat-attachment-video';video.src=sourceUrl;video.controls=true;video.playsInline=true;video.preload='none';video.setAttribute('aria-label',item.name||'送信動画');
      video.addEventListener('click',event=>event.stopPropagation());target.appendChild(video);
    }else if(type==='audio'){
      const audio=document.createElement('audio');audio.className='chat-attachment-audio';audio.src=sourceUrl;audio.controls=true;audio.preload='metadata';audio.setAttribute('aria-label',item.name||'送信音声');
      audio.addEventListener('click',event=>event.stopPropagation());target.appendChild(audio);
    }else{
      const link=document.createElement('a');link.className='chat-attachment-file';link.textContent=item.name||'ファイルを開く';link.href=sourceUrl;link.target='_blank';link.rel='noopener noreferrer';link.addEventListener('click',event=>event.stopPropagation());target.appendChild(link);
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
    await API.reactMessage(conversationId,message.id,emoji,!already);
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
  const selectedConversationId=conv&&String(conv.id||'');
  if(!selectedConversationId){toast('先に送信先のトークを選択してください');return}
  try{
    const response=await API.users('');
    const listed=Array.isArray(response)?response:(Array.isArray(response&&response.items)?response.items:[]);
    const ownId=String(ME&&ME.id||'');
    const ownProfile=ME&&(ownId||ME.handle)?{
      id:ownId,name:String(ME.name||'あなた'),handle:String(ME.handle||'').replace(/^@/,''),
      avatar:String(ME.avatar||''),bio:String(ME.bio||''),isSelf:true
    }:null;
    const users=[...(ownProfile?[ownProfile]:[]),...listed.filter(person=>person&&String(person.id||'')!==ownId)];
    dlg('プロフィールを送信',(box,close)=>{
      const search=inp('',40,'名前・ユーザーIDで検索'),list=h('div','group-settings-members'),hint=h('p','hint','自分のプロフィール、または検索したアカウントを選んで送信できます。');
      const draw=()=>{
        const query=search.value.trim().toLowerCase();list.replaceChildren();
        const matches=users.filter(person=>String(person.name||'').toLowerCase().includes(query)||String(person.handle||'').toLowerCase().includes(query));
        matches.slice(0,60).forEach(person=>{
          const item=h('button','group-settings-member');item.type='button';
          item.appendChild(av(person.name||'ユーザー',40,person.avatar||''));
          const identity=h('span','group-settings-identity');
          identity.append(h('b',null,person.name||'ユーザー'),h('small',null,(person.isSelf?'あなたのプロフィール · ':'@')+String(person.handle||'').replace(/^@/,'')));
          item.appendChild(identity);
          item.onclick=async()=>{
            if(!conv||String(conv.id)!==selectedConversationId){toast('送信先のトークが変わりました。もう一度選択してください');return}
            item.disabled=true;
            try{
              const result=await new Promise(resolve=>{
                if(!sendChat({profileShare:{
                  id:String(person.id||''),name:String(person.name||'ユーザー'),
                  handle:String(person.handle||'').replace(/^@/,''),avatar:String(person.avatar||''),bio:String(person.bio||'')
                }},{onDelivery:resolve,silent:true}))resolve({ok:false,error:new Error('トークを選択してください')});
              });
              if(!result.ok)throw result.error||new Error('プロフィールを送信できませんでした');
              close();toast('プロフィールを送信しました');
            }catch(error){toast(error.message||'プロフィールを送信できませんでした')}
            finally{item.disabled=false}
          };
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
  const imageItems=kuroChatImageItems(message);
  if(imageItems.length){
    const imageIndex=Math.max(0,Math.min(imageItems.length-1,Number(event&&event.kuroImageIndex)||0));
    menu.appendChild(h('div','menu-divider'));
    addAction('画像を全画面表示','⛶',()=>kuroOpenChatImageViewer(imageItems,imageIndex));
    addAction('画像を保存','↓',()=>kuroDownloadChatImage(imageItems[imageIndex]));
  }
  addAction('返信','↩',()=>setChatReply(message));
  addAction('転送','➜',()=>openForwardDialog(message,'chat'));
  if(!message.mine)addAction('メッセージを通報','⚑',()=>window.KuroSNSReportContent(conv.group?'group_message':'dm',message.id,'メッセージ'),'danger');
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
  const rect=event&&event.currentTarget&&event.currentTarget.getBoundingClientRect?event.currentTarget.getBoundingClientRect():null;
  const x=event&&Number.isFinite(event.clientX)&&event.clientX?event.clientX:(rect?rect.left:16);
  const y=event&&Number.isFinite(event.clientY)&&event.clientY?event.clientY:(rect?rect.bottom:80);
  menu.style.left=menu.style.top=menu.style.maxHeight=menu.style.overflowY='';
  menu.hidden=false;
  presentMessageMenu(menu);
  if(!menu.classList.contains('sheet')){
    const margin=8;
    menu.style.boxSizing='border-box';
    menu.style.maxHeight=(window.innerHeight-margin*2)+'px';
    menu.style.overflowY='auto';
    const menuWidth=menu.offsetWidth,menuHeight=menu.offsetHeight;
    menu.style.left=Math.max(margin,Math.min(x,window.innerWidth-menuWidth-margin))+'px';
    menu.style.top=Math.max(margin,Math.min(y,window.innerHeight-menuHeight-margin))+'px';
  }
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

let chatMessageDisplayCount=100,chatMessageDisplayStart=0,chatMessageDisplayQuery='';
window.addEventListener('kuro-sns-account-cache-clear',()=>{
  chatMessageDisplayStart=0;chatMessageDisplayQuery='';chatPendingIncomingCount=0;
  chatPinnedOwnerKey='';chatPinnedConversationIds=[];
});
function renderChatMessageWindow(body,messages,filtered,conversationId,query,unreadStartIndex){
  const draw=()=>{
    const maxStart=Math.max(0,filtered.length-chatMessageDisplayCount);
    chatMessageDisplayStart=Math.max(0,Math.min(maxStart,chatMessageDisplayStart));
    const start=chatMessageDisplayStart,end=Math.min(filtered.length,start+chatMessageDisplayCount);
    body.replaceChildren();
    if(start>0||chatMessageNext){
      const older=h('button','community-history-more',start>0?'さらに過去のメッセージを表示':'過去のメッセージを読み込む');
      older.type='button';
      older.onclick=()=>{
        if(start>0){chatMessageDisplayStart=Math.max(0,start-80);draw();body.scrollTop=0}
        else loadMsgs({older:true,preserveScroll:true});
      };
      body.appendChild(older);
      if(start===0&&chatMessageNext)observeKuroPagination(older,body,'top',()=>older.click());
    }
    let unreadMarkerAdded=false;
    for(let index=start;index<end;index++){
      const message=filtered[index],messageIndex=query?-1:index;
      if(!unreadMarkerAdded&&messageIndex===unreadStartIndex){body.appendChild(h('div','unread-divider','未読メッセージ'));unreadMarkerAdded=true}
      const extra=ephemeralChatReplies.get(String(message.id));
      if(extra&&!message.replyTo)message.replyTo=extra;
      body.appendChild(renderChatMessageNode(message,conversationId,query));
    }
    if(end<filtered.length){
      const newer=h('button','community-history-more','新しいメッセージを表示');
      newer.type='button';
      newer.onclick=()=>{chatMessageDisplayStart=Math.min(maxStart,start+80);draw();body.scrollTop=body.scrollHeight};
      body.appendChild(newer);
    }
  };
  draw();
}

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
  try{response=activeQuery&&REMOTE&&conv&&typeof API.searchConversationMessages==='function'?await API.searchConversationMessages(selectedConversationId,activeQuery,!!conv.group):await API.messages(selectedConversationId,olderPage?chatMessageNext:null)}
  catch(error){
    if(requestId===chatMessageLoadId){console.warn('メッセージの読み込みに失敗しました',error);if(!silent&&!olderPage){body.replaceChildren(h('div','hint','メッセージを読み込めませんでした。再度お試しください'));toast(error.message||'メッセージを読み込めませんでした')}}
    if(olderPage)chatOlderBusy=false;
    return;
  }
  if(requestId!==chatMessageLoadId||!conv||String(conv.id)!==String(selectedConversationId)||!$('#view-chat').classList.contains('active')){if(olderPage)chatOlderBusy=false;return}
  if(olderPage)chatOlderBusy=false;
  const pageItems=Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[]);
  const chatMessageKey=String(selectedConversationId),newConversation=chatMessageKey!==lastChatMessageKey;
  const previouslyKnownMessageIds=new Set(newConversation?[]:chatMessagesCache.map(message=>String(message.id)));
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
  const newlyReceivedCount=!olderPage&&silent&&!newConversation?messages.filter(message=>!message.mine&&!previouslyKnownMessageIds.has(String(message.id))).length:0;
  const chatSignature=JSON.stringify(messages.map(message=>[message.id,message.ts,message.text,message.edited,message.reactions,message.replyTo,message.groupInvite&&[message.groupInvite.id,message.groupInvite.status,message.groupInvite.groupId],message.groupInviteResponse&&[message.groupInviteResponse.id,message.groupInviteResponse.status,message.groupInviteResponse.action],message.read,message.readAt||message.read_at||null,Number(message.readCount)||0,Number(message.readTotal)||0,(Array.isArray(message.readBy)?message.readBy:[]).map(person=>[person.id,person.readAt,person.name,person.handle,person.avatar]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))),message.avatar||message.avatar_url||'']));
  if(silent&&!options.jumpLatest&&chatMessageKey===lastChatMessageKey&&chatSignature===lastChatMessageSignature){
    await markChatNotificationsRead({kind:conv&&conv.group?'group':'direct',id:String(selectedConversationId)});
    return;
  }
  if(newlyReceivedCount&&!wasAtBottom)addChatPendingNewMessages(newlyReceivedCount,false);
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
  messages.forEach(message=>{
    const extra=ephemeralChatReplies.get(String(message.id));
    if(extra&&!message.replyTo)message.replyTo=extra;
  });
  const query=$('#msgsearch').value.trim();
  const filtered=query?messages.filter(m=>(m.text||'').toLocaleLowerCase().includes(query.toLocaleLowerCase())||(m.name||'').toLocaleLowerCase().includes(query.toLocaleLowerCase())):messages;
  $('#msgsearchcount').textContent=query?filtered.length+'件 / '+messages.length+'件':'';
  if(newConversation||chatMessageDisplayQuery!==query){
    chatMessageDisplayCount=100;chatMessageDisplayQuery=query;
    chatMessageDisplayStart=Math.max(0,filtered.length-chatMessageDisplayCount);
  }else if(options.jumpLatest||wasAtBottom){
    chatMessageDisplayStart=Math.max(0,filtered.length-chatMessageDisplayCount);
  }else if(olderPage){
    chatMessageDisplayStart=Math.max(0,chatMessageDisplayStart-pageItems.length);
  }
  lastChatMessageKey=chatMessageKey;lastChatMessageSignature=chatSignature;
  const unreadStartIndex=query?-1:findChatUnreadStartIndex(messages,lastReadAt,unreadCountAtOpen);
  if(!filtered.length){
    body.replaceChildren(query?h('div','hint','一致するメッセージがありません'):chatEmptyState('まだメッセージがありません','下の入力欄から最初のメッセージを送って会話を始めましょう。'));
  }else{
    renderChatMessageWindow(body,messages,filtered,selectedConversationId,query,unreadStartIndex);
  }
  if(preserveScroll)body.scrollTop=Math.max(0,oldTop+(body.scrollHeight-oldHeight));
  else if(silent&&!wasAtBottom&&!options.jumpLatest)body.scrollTop=Math.min(oldTop,Math.max(0,body.scrollHeight-body.clientHeight));
  else if(!query||options.jumpLatest)bottom(body);else body.scrollTop=0;
  syncChatJumpButton();
  if(!olderPage&&!activeQuery&&typeof window.KuroSNSSyncChatChanges==='function'){
    Promise.resolve(window.KuroSNSSyncChatChanges(selectedConversationId)).catch(error=>console.warn('KURO chat mutation catch-up failed:',error));
  }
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
  else{
    const index=chatMessagesCache.findIndex(item=>String(item.id)===String(message.id));
    if(index>=chatMessageDisplayStart&&index<chatMessageDisplayStart+chatMessageDisplayCount)void loadMsgs({silent:true});
  }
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
