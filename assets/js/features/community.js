/* KURO SNS desktop community module. Uses shared runtime state from core.js. */
function syncCommunityChannelUnreadDisplay(channelId,unread,readAt){
 const id=String(channelId||'');if(!id)return;
 const count=Math.max(0,Number(unread)||0),channel=(C.chs||[]).find(item=>String(item.id)===id);
 if(channel){channel.unread=count;if(Number(readAt)>0)channel.lastReadAt=Math.max(Number(channel.lastReadAt)||0,Number(readAt))}
 const list=$('#chlist');if(!list)return;
 const button=Array.from(list.querySelectorAll('.ch[data-channel-id]')).find(item=>String(item.dataset.channelId)===id);
 if(!button)return;
 const visible=count>0&&String(C.chid)!==id;
 button.classList.toggle('unread',visible);
 const badge=button.querySelector('.badge');
 if(visible){const label=count>99?'99+':String(count);if(badge)badge.textContent=label;else button.appendChild(h('span','badge',label))}
 else if(badge)badge.remove();
}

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

export function resolveCommunityRole(member,communityId=C.cid){
  if(!member)return null;
  const roles=communityRoleCache.get(String(communityId||''))||[];
  const roleId=member.roleId||member.role_id||member.communityRoleId||member.community_role_id||'';
  return roles.find(role=>role&&roleId&&String(role.id)===String(roleId))
    ||roles.find(role=>role&&member.role&&String(role.name)===String(member.role))
    ||null;
}

export function communityRoleBadgeData(member,communityId=C.cid){
  if(!member)return null;
  const role=member.communityRole||resolveCommunityRole(member,communityId);
  const rawName=role&&role.name||member.roleName||member.role_name||member.role||'';
  if(!rawName||(rawName==='member'&&!(role&&role.displayName)))return null;
  const label=(role&&role.displayName)||RL[rawName]||String(rawName);
  const rawColor=role&&role.color||member.roleColor||member.role_color||COMMUNITY_ROLE_FALLBACK_COLORS[rawName]||'#64748b';
  const color=/^#[0-9a-f]{6}$/i.test(String(rawColor))?String(rawColor):'#64748b';
  return{id:role&&role.id||member.roleId||member.role_id||rawName,name:String(rawName),label,color};
}

export function hydrateCommunityMembers(members,communityId){
  return(Array.isArray(members)?members:[]).map(member=>({
    ...member,
    avatar:member.avatar||member.avatar_url||'',
    communityRole:resolveCommunityRole(member,communityId)
  }));
}

export function appendCommunityRoleBadge(container,member,className='community-role-badge'){
  const data=member&&member.label&&member.color?member:communityRoleBadgeData(member);
  if(!data)return null;
  const badge=h('span',className,data.label);
  badge.style.setProperty('--community-role-color',data.color);
  badge.title='コミュニティロール: '+data.label;
  container.appendChild(badge);
  return badge;
}

export function updateCommunityComposer(channel=cur()&&C.chs.find(x=>String(x.id)===String(C.chid))){
  if(activeCommunityComposerEdit&&(String(activeCommunityComposerEdit.communityId)!==String(C.cid)||String(activeCommunityComposerEdit.channelId)!==String(C.chid)))finishCommunityComposerEdit(false);
  const community=cur(),enabled=!!channel&&!!community&&hasCommunityPermission(community,'sendMessages'),canAttach=hasCommunityPermission(community,'attachFiles'),input=$('#cinput');
  input.disabled=!enabled||communitySendBusy;
  if(activeCommunityComposerEdit){input.placeholder='メッセージを編集中';$('#csend').disabled=!enabled||communitySendBusy||!input.value.trim();$('#cimg').disabled=true;$('#csticker').disabled=true;$('#cform').setAttribute('aria-label','メッセージ編集中');return}$('#cimg').disabled=!enabled||communitySendBusy||!canAttach;$('#csticker').disabled=!enabled||communitySendBusy||!canAttach;
  $('#csend').disabled=!enabled||communitySendBusy||!input.value.trim();
  input.placeholder=enabled?'#'+channel.name+' へメッセージを送る':(community?'メッセージ送信権限がありません':'チャンネルを選択してください');
  $('#cform').setAttribute('aria-label',enabled?'#'+channel.name+' のメッセージ入力':'チャンネル未選択');
}

export async function loadComms(){
  const requestId=++communityListRequestId,selectedId=C.cid;
  let response;
  try{response=await API.communities()}
  catch(error){
    if(requestId!==communityListRequestId)return;
    console.error('Community list load failed:',error);
    $('#cname').textContent='コミュニティを読み込めません';
    $('#chlist').replaceChildren();
    $('#chlist').appendChild(h('div','hint','サーバー認証または通信に失敗しました。ログイン状態を確認して再読み込みしてください。'));
    const retry=h('button','ch','コミュニティを再読み込み');retry.type='button';retry.onclick=()=>loadComms().catch(e=>toast(e.message||'再読み込みに失敗しました'));
    $('#chlist').appendChild(retry);
    toast(error.message||'コミュニティを読み込めませんでした');
    return;
  }
  if(requestId!==communityListRequestId)return;
  C.list=Array.isArray(response)?response:(Array.isArray(response&&response.items)?response.items:[]);
  C.available=Array.isArray(response&&response.available)?response.available:[];
  const selected=C.list.find(item=>String(item.id)===String(selectedId)),next=selected||C.list[0]||null;
  if(!next||String(next.id)!==String(selectedId))C.chid=null;
  C.cid=next?next.id:null;renderRail();await loadChs();
}

export function renderRail(){
  const r=$('#rail');r.innerHTML='';
  C.list.forEach((c,i)=>{
    const active=String(c.id)===String(C.cid),name=c.name||'名前のないコミュニティ';
    const b=h('button','srv c'+(i%5+1)+(active?' on':''),c.icon||[...name][0]);
    b.type='button';b.dataset.communityId=String(c.id);b.title=name;
    b.setAttribute('aria-label',name+(active?'（選択中）':''));b.setAttribute('aria-pressed',String(active));
    if(c.iconImage){b.textContent='';const img=h('img');img.src=c.iconImage;img.alt='';img.loading='lazy';img.decoding='async';img.style.cssText='width:100%;height:100%;object-fit:cover;border-radius:inherit';b.appendChild(img)}
    if(c.unread&&!active)b.appendChild(h('span','badge',c.unread>99?'99+':c.unread));
    b.onclick=()=>{
      if(String(C.cid)===String(c.id))return;
      communityListRequestId++;C.cid=c.id;C.chid=null;$('#cq').value='';$('#view-community').classList.remove('chopen');renderRail();
      loadChs().catch(error=>toast(error.message||'コミュニティを開けませんでした'));
    };
    r.appendChild(b);
  });
  r.appendChild(h('hr'));
  const add=h('button','srv new');add.type='button';add.appendChild(ic('plus'));add.setAttribute('aria-label','コミュニティを作る・参加する');add.title='作る・参加する';add.onclick=openJoinDlg;r.appendChild(add);
}

export async function loadChs(){
  const community=cur(),communityId=community&&community.id,requestId=++channelListRequestId,list=$('#chlist');
  $('#cname').textContent=community?community.name:'コミュニティがありません';
  const canOpenSettings=canAccessCommunitySettings(community);
  $('#cheadbtn').hidden=!canOpenSettings;$('#cheadbtn').disabled=!canOpenSettings;
  const adminTools=$('#comm-admin-features');if(adminTools)adminTools.hidden=!(canManageCommunity(community)||hasCommunityPermission(community,'manageMembers'));
  const channelMute=$('#comm-notif-mute'),pinsToolbarButton=$('#comm-pins');updateCommunityNotificationButton(channelMute,null);if(pinsToolbarButton)pinsToolbarButton.disabled=!community||!C.chid
  $('#cq').disabled=!community;$('#mtoggle').disabled=!community;list.innerHTML='';
  if(!community){
    C.chs=[];C.chid=null;C.mem=[];renderMembers();
    list.appendChild(h('div','hint','左の＋からコミュニティを作るか、招待コードで参加できます。'));
    $('#chtitle').textContent='';$('#chtopic').textContent='';$('#chtopic').style.display='none';
    $('#cmsgs').replaceChildren(h('div','community-empty','コミュニティを選択してください'));updateCommunityComposer(null);return;
  }
  list.appendChild(h('div','hint','チャンネルを読み込み中…'));
  let channels=[];
  try{channels=await API.channels(communityId)}catch(error){
    if(requestId!==channelListRequestId||String(C.cid)!==String(communityId))return;
    C.chs=[];C.chid=null;list.innerHTML='';list.appendChild(h('div','hint','チャンネルを読み込めませんでした。'));
    const retry=h('button','ch','再読み込み');retry.type='button';retry.onclick=()=>loadChs().catch(e=>toast(e.message||'再読み込みに失敗しました'));list.appendChild(retry);
    updateCommunityComposer(null);toast(error.message||'チャンネルを読み込めませんでした');return;
  }
  if(requestId!==channelListRequestId||String(C.cid)!==String(communityId))return;
  C.chs=Array.isArray(channels)?channels:[];
  if(!C.chs.some(x=>String(x.id)===String(C.chid)))C.chid=C.chs[0]?C.chs[0].id:null;
  const channelMuteButton=$('#comm-notif-mute'),pinsButton=$('#comm-pins'),selectedChannel=C.chs.find(item=>String(item.id)===String(C.chid));
  updateCommunityNotificationButton(channelMuteButton,selectedChannel);
  if(pinsButton)pinsButton.disabled=!selectedChannel;
  renderRail();list.innerHTML='';
  const categorySettings=readCommunitySettings(community);
  const categoryNames=[...new Set([...(categorySettings.categories||['一般']),...C.chs.map(channel=>channel.category).filter(Boolean)])];
  if(!categoryNames.length)categoryNames.push('一般');
  categoryNames.forEach(categoryName=>{
    const groupedChannels=C.chs.filter(channel=>(channel.category||categoryNames[0])===categoryName);
    if(!groupedChannels.length)return;
    const header=h('button','community-channel-category'),group=h('div','community-channel-group');
    header.type='button';header.setAttribute('aria-expanded','true');
    header.append(h('span',null,categoryName),h('span',null,String(groupedChannels.length)+' ▾'));
    header.onclick=()=>{
      const expanded=header.getAttribute('aria-expanded')!=='true';
      header.setAttribute('aria-expanded',String(expanded));group.hidden=!expanded;
      header.lastChild.textContent=String(groupedChannels.length)+(expanded?' ▾':' ▸');
    };
    list.append(header,group);
    groupedChannels.forEach(x=>{
    const active=String(x.id)===String(C.chid),un=x.unread&&!active,w=h('div','chrow'),button=h('button','ch'+(active?' sel':'')+(un?' unread':''));
    button.type='button';button.dataset.channelId=String(x.id);button.setAttribute('aria-pressed',String(active));button.setAttribute('aria-label','#'+x.name+(active?'（選択中）':''));
    const typeIcon=({chat:'💬',game:'🎮',development:'🛠️',question:'❔',design:'🎨',announcement:'📢'})[x.type]||'#';
    button.append(h('span','h',typeIcon),h('span','n',x.name));if(un)button.appendChild(h('span','badge',x.unread>99?'99+':x.unread));
    button.onclick=()=>{ /* [2026-12-15] 高速化: 同じコミュニティ内の切替はチャンネル一覧・メンバーを再取得しない */ $('#view-community').classList.add('chopen');if(String(C.chid)===String(x.id))return;C.chid=x.id;$('#cq').value='';document.querySelectorAll('#chlist .ch').forEach(b=>{const on=String(b.dataset.channelId)===String(x.id);b.classList.toggle('sel',on);if(on)syncCommunityChannelUnreadDisplay(x.id,x.unread);b.setAttribute('aria-pressed',String(on))});updateCommunityNotificationButton($('#comm-notif-mute'),x);const pb=$('#comm-pins');if(pb)pb.disabled=false;updateCommunityComposer(x);loadChMsgs().catch(error=>toast(error.message||'チャンネルを開けませんでした'))};w.appendChild(button);
    if(canManageChannels(community)){const gear=h('button','gear iconbtn');gear.type='button';gear.setAttribute('aria-label',x.name+'の設定');gear.appendChild(ic('settings'));gear.onclick=e=>{e.stopPropagation();openChSettings(x)};w.appendChild(gear)}
    group.appendChild(w);
    });
  });
  if(!C.chs.length)list.appendChild(h('div','hint','チャンネルがまだありません。管理者に追加を依頼してください。'));
  if(canManageChannels(community)){
    const add=h('button','ch','＋ チャンネルを追加');add.type='button';add.style.color='var(--muted)';
    add.onclick=async()=>{const name=await ask('チャンネル名',true,'',30);if(!name)return;try{await API.createChannel(communityId,name);recordCommunityAudit(community,'チャンネルを作成','#'+name,'channels');await loadChs();toast('チャンネルを追加しました')}catch(error){toast(error.message||'チャンネルを追加できませんでした')}};list.appendChild(add);
  }
  updateCommunityComposer(C.chs.find(x=>String(x.id)===String(C.chid))||null);
  /* [2026-12-15] 高速化: メンバーとメッセージを並列取得 */
  await Promise.all([loadMembers(),loadChMsgs()]);
}

export async function loadMembers(options={}){
  const community=cur(),communityId=community&&community.id,requestId=++memberListRequestId,key=String(communityId||''),pane=$('#members'),previousScroll=options.silent&&pane?pane.scrollTop:0;
  if(!community){C.mem=[];renderMembers();return}
  try{
    const [members,roles]=await Promise.all([
      API.members(communityId),
      API.communityRoles(communityId).catch(error=>{
        console.warn('コミュニティロール定義の取得に失敗しました',error);
        return communityRoleCache.get(key)||null;
      })
    ]);
    if(requestId!==memberListRequestId||String(C.cid)!==String(communityId))return;
    if(Array.isArray(roles))communityRoleCache.set(key,roles);
    C.mem=hydrateCommunityMembers(members,communityId);
    communityRoleSyncAt.set(key,Date.now());
    renderMembers();
    if(options.silent&&pane)pane.scrollTop=previousScroll;
    if(typeof communityMessagesCache!=='undefined'&&communityMessageDisplayKey===key+':'+String(C.chid||'')){
      communityMessagesCache=communityMessagesCache.map(normalizeCommunityMessage);
      communityLastMessageSignature='';
    }
  }catch(error){
    if(requestId===memberListRequestId&&String(C.cid)===String(communityId)){
      if(!options.silent){C.mem=[];renderMembers();$('#mlist').appendChild(h('div','hint','メンバーを読み込めませんでした'))}
      console.warn('コミュニティメンバーの取得に失敗しました',error);
    }
  }
}

export function renderMembers(){
  const box=$('#mlist');box.innerHTML='';if(!cur()){box.appendChild(h('div','hint','コミュニティを選択してください'));return}
  const q=(C.mq||'').toLowerCase(),members=C.mem.filter(m=>!q||String(m.name||'').toLowerCase().includes(q)||String(m.handle||'').toLowerCase().includes(q));
  [['オンライン',members.filter(m=>!m.isBot&&m.online)],['Bot',members.filter(m=>m.isBot)],['オフライン',members.filter(m=>!m.isBot&&!m.online)]].forEach(([title,items])=>{
    if(!items.length)return;box.appendChild(h('div','sect gap',title+' — '+items.length));
    items.forEach(m=>{const b=h('button','mem'+(m.online?'':' off')),avatar=av(m.name,32,m.avatar),roleBadge=m.isBot?null:communityRoleBadgeData(m);b.type='button';b.setAttribute('aria-label',m.name+(m.isBot?'、Bot':roleBadge?'、'+roleBadge.label:'')+(m.online?'、オンライン':'、オフライン'));if(m.online)avatar.classList.add('speak');b.append(avatar,h('span','n',m.name));if(m.isBot){const badge=h('span','community-bot-badge','BOT');badge.style.marginLeft='6px';b.appendChild(badge)}if(roleBadge)appendCommunityRoleBadge(b,roleBadge,'rtag community-role-tag');b.onclick=()=>openMember(m);box.appendChild(b)});
  });
  if(!members.length)box.appendChild(h('div','hint',q?'該当するメンバーがいません':'メンバーがいません'));
}


let activeCommunityComposerEdit=null;
function captureCommunityComposerButton(b){return b?{button:b,hidden:b.hidden,disabled:b.disabled,html:b.innerHTML,ariaLabel:b.getAttribute('aria-label'),title:b.getAttribute('title')}:null}
function restoreCommunityComposerButton(x){if(!x)return;const b=x.button;b.hidden=x.hidden;b.disabled=x.disabled;b.innerHTML=x.html;if(x.ariaLabel===null)b.removeAttribute('aria-label');else b.setAttribute('aria-label',x.ariaLabel);if(x.title===null)b.removeAttribute('title');else b.setAttribute('title',x.title)}
export function finishCommunityComposerEdit(restoreDraft=true){
 const s=activeCommunityComposerEdit;if(!s)return false;activeCommunityComposerEdit=null;s.form.classList.remove('kuro-composer-editing');s.cancelButton.remove();s.input.value=restoreDraft?s.draft:'';s.input.placeholder=s.placeholder;restoreCommunityComposerButton(s.sendButton);s.attachments.forEach(restoreCommunityComposerButton);if(typeof autoGrowMessageInput==='function')autoGrowMessageInput(s.input);updateCommunityComposer();return true;
}
export function openCommunityMessageEditor(message,ch){
 if(!message||!message.mine||!message.text||!ch)return false;if(typeof window.KuroSNSCancelChatComposerEdit==='function')window.KuroSNSCancelChatComposerEdit(true);finishCommunityComposerEdit(true);
 const form=$('#cform'),input=$('#cinput'),send=$('#csend');if(!form||!input||!send)return false;const helper=window.KuroSNSComposerEditHelpers;if(helper&&helper.ensureComposerEditStyles)helper.ensureComposerEditStyles();
 const attachments=['cimg','csticker'].map(id=>captureCommunityComposerButton($('#'+id))).filter(Boolean);const cancelButton=document.createElement('button');cancelButton.type='button';cancelButton.className='kuro-composer-edit-cancel';cancelButton.textContent='キャンセル';cancelButton.setAttribute('aria-label','メッセージ編集をキャンセル');cancelButton.addEventListener('click',()=>finishCommunityComposerEdit(true));
 activeCommunityComposerEdit={communityId:String(C.cid),channelId:String(ch.id),messageId:String(message.id),form,input,draft:input.value,placeholder:input.placeholder,sendButton:captureCommunityComposerButton(send),attachments,cancelButton};form.classList.add('kuro-composer-editing');attachments.forEach(x=>{x.button.hidden=true;x.button.disabled=true});
 input.value=String(message.text||'');input.placeholder='メッセージを編集中';send.textContent='保存';send.disabled=false;send.setAttribute('aria-label','変更を保存');send.title='変更を保存';send.parentNode.insertBefore(cancelButton,send);if(typeof autoGrowMessageInput==='function')autoGrowMessageInput(input);input.focus();try{input.setSelectionRange(input.value.length,input.value.length)}catch(_){}return true;
}
export async function submitCommunityComposerEdit(text){
 const s=activeCommunityComposerEdit;if(!s)return false;if(String(C.cid)!==s.communityId||String(C.chid)!==s.channelId){finishCommunityComposerEdit(false);toast('チャンネルが切り替わったため編集を終了しました');return true}
 const value=String(text==null?s.input.value:text).trim();if(!value){toast('本文を入力してください');s.input.focus();return true}s.sendButton.button.disabled=true;
 try{await API.editChMessage(s.channelId,s.messageId,value);finishCommunityComposerEdit(true);await loadChMsgs();toast('メッセージを編集しました')}
 catch(error){if(activeCommunityComposerEdit===s){s.sendButton.button.disabled=false;s.input.focus()}toast(error.message||'メッセージを編集できませんでした')}return true;
}
window.KuroSNSSubmitCommunityComposerEdit=submitCommunityComposerEdit;window.KuroSNSCancelCommunityComposerEdit=finishCommunityComposerEdit;

export function clearCommunityReply(){communityReplyTarget=null;$('#communityreplypreview').hidden=true;$('#communityreplytext').textContent=''}

export function setCommunityReply(message){if(!message)return;communityReplyTarget={id:String(message.id),name:message.name||'メンバー',text:message.text||(message.img?'画像':'メッセージ')};$('#communityreplytext').textContent=communityReplyTarget.name+'：'+communityReplyTarget.text;$('#communityreplypreview').hidden=false;$('#cinput').focus()}

export function closeCommunityMessageMenu(){const menu=$('#communitymessagemenu');if(menu){menu.hidden=true;menu.replaceChildren()}dismissMessageMenuBackdrop()}

export function openCommunityMessageMenu(message,event,ch){
  if(!message||!ch)return;const menu=$('#communitymessagemenu');menu.replaceChildren();
  const add=(label,icon,action,kind='')=>{const b=h('button',kind);b.type='button';b.append(h('span',null,icon),h('span',null,label));b.onclick=async()=>{closeCommunityMessageMenu();await action()};menu.appendChild(b)};
  const picker=h('div','emoji-options');
  CHAT_REACTION_EMOJIS.slice(0,8).forEach(emoji=>{const b=h('button');b.type='button';b.textContent=emoji;b.title=emoji+'でリアクション';b.onclick=async()=>{closeCommunityMessageMenu();try{if(typeof API.reactChMessage!=='function')throw new Error('この接続ではコミュニティのリアクションに未対応です');await API.reactChMessage(ch.id,message.id,emoji);await loadChMsgs()}catch(error){toast(error.message||'リアクションできませんでした')}};picker.appendChild(b)});
  menu.appendChild(picker);add('返信','↩',()=>setCommunityReply(message));
  if(!message.mine)add('メッセージを通報','⚑',()=>window.KuroSNSReportContent('community_message',message.id,'コミュニティメッセージ'),'danger');
  add('転送','➜',()=>openForwardDialog(message,'community'));
  if(canManageCommunity(cur()))add(message.pinned?'ピン留めを解除':'メッセージを固定','📌',async()=>{if(message.pinned)await API.unpinCommunityMessage(ch.id,message.id);else await API.pinCommunityMessage(ch.id,message.id);await loadChMsgs()});
  if(message.text)add('コピー','▢',async()=>{try{await navigator.clipboard.writeText(String(message.text));toast('メッセージをコピーしました')}catch(_){toast('コピーできませんでした')}});
  if(message.mine&&message.text)add('編集','✎',()=>openCommunityMessageEditor(message,ch));
  if(message.mine||canManageCommunity(cur()))add('削除','⌫',async()=>{if(!await ask('このメッセージを削除しますか？',false))return;try{await API.deleteChMessage(ch.id,message.id);await loadChMsgs()}catch(error){toast(error.message||'メッセージを削除できませんでした')}},'danger');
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

export function highlightCommunityMentions(container,text){
  const value=String(text||''),pattern=/@(?:everyone|[A-Za-z0-9_]{3,24})/g;
  let cursor=0,match;while((match=pattern.exec(value))){
    if(match.index>cursor)container.appendChild(document.createTextNode(value.slice(cursor,match.index)));
    const token=match[0],handle=token.slice(1),mention=h('span','community-mention',token);
    if(handle.toLowerCase()!=='everyone'){mention.title='@'+handle;mention.style.cursor='pointer';mention.addEventListener('click',event=>{event.stopPropagation();openUser(handle)})}
    container.appendChild(mention);cursor=pattern.lastIndex;
  }
  if(cursor<value.length)container.appendChild(document.createTextNode(value.slice(cursor)));
}

export async function jumpToCommunityMessage(messageId){
  const targetSelector='[data-community-message-id="'+CSS.escape(String(messageId))+'"]';
  let target=$('#cmsgs').querySelector(targetSelector);
  if(!target){
    let previousCursor='';
    let pagesLoaded=0;
    while(!target&&communityMessageNext&&pagesLoaded<30){
      const cursor=JSON.stringify(communityMessageNext);
      if(cursor===previousCursor)break;
      previousCursor=cursor;
      const beforeCount=communityMessagesCache.length;
      await loadChMsgs({older:true,preserveScroll:true});
      pagesLoaded++;
      target=$('#cmsgs').querySelector(targetSelector);
      if(target)break;
      if(communityMessagesCache.length===beforeCount&&JSON.stringify(communityMessageNext)===cursor)break;
    }
  }
  if(!target){toast('固定メッセージを履歴から読み込めませんでした');return}
  target.scrollIntoView({behavior:'smooth',block:'center'});target.classList.add('community-message-highlight');
  setTimeout(()=>target.classList.remove('community-message-highlight'),1400);
}

export function appendCommunityReactions(message,target,ch){
  const reactions=message.reactions||{},bar=h('div','msg-reactions');
  Object.entries(reactions).forEach(([emoji,raw])=>{
    const users=Array.isArray(raw)?raw.map(String):[];if(!users.length)return;
    const active=users.includes(String(ME&&ME.id)),names=users.map(id=>C.mem.find(member=>String(member.id)===id)).filter(Boolean).map(member=>member.name||('@'+member.handle));
    const item=h('div','community-reaction-item'),button=h('button','msg-reaction'+(active?' on':''),emoji+' '+users.length);
    button.type='button';button.setAttribute('aria-pressed',String(active));button.title=names.length?'リアクションした人: '+names.join('、'):'リアクションした人の情報は取得できません';
    button.onclick=async event=>{event.stopPropagation();try{await API.reactChMessage(ch.id,message.id,emoji);await loadChMsgs()}catch(error){toast(error.message||'リアクションできませんでした')}};
    item.appendChild(button);
    if(names.length){
      const people=h('button','community-reaction-people','👥');people.type='button';people.title='リアクションした人を表示';
      const panel=h('div','community-reaction-users');panel.hidden=true;panel.textContent=names.join('、');
      people.onclick=event=>{event.stopPropagation();panel.hidden=!panel.hidden};
      item.append(people,panel);
    }
    bar.appendChild(item);
  });
  if(bar.children.length)target.appendChild(bar);
}

export function appendCommunityMedia(target,message){
  const media=Array.isArray(message&&message.media)?message.media:(message&&message.img?[message.img]:[]);
  media.slice(0,6).forEach(raw=>{
    const item=typeof raw==='string'?{url:raw,type:'image'}:(raw||{}),sourceUrl=safeImg(item.url||'');
    if(!sourceUrl)return;
    if(String(item.type||'image').toLowerCase()==='video'){
      const video=h('video','community-media-video');video.src=sourceUrl;video.controls=true;video.playsInline=true;video.preload='none';video.setAttribute('aria-label',item.name||'送信動画');
      video.addEventListener('click',event=>event.stopPropagation());target.appendChild(video);
    }else{
      const image=h('img','pimg');image.src=optimizedImageUrl(sourceUrl);image.alt=item.name||'送信画像';image.loading='lazy';image.decoding='async';image.addEventListener('click',event=>event.stopPropagation());target.appendChild(image);
    }
  });
}
export function appendCommunityPoll(target,poll){
  if(!poll)return;
  const card=h('section','community-poll-card'),question=h('b',null,poll.question||'投票');
  card.appendChild(question);
  (poll.options||[]).forEach((option,index)=>{
    const count=Number((poll.counts||{})[String(index)]||0),selected=(poll.userVotes||[]).includes(index);
    const button=h('button','community-poll-option'+(selected?' selected':''));button.type='button';
    const label=h('span',null,String(option)),amount=h('small',null,String(count)+'票');button.append(label,amount);
    button.onclick=async event=>{
      event.stopPropagation();if(poll.endsAt&&Number(poll.endsAt)<=Date.now())return toast('この投票は終了しました');
      const chosen=new Set((poll.userVotes||[]).map(Number));
      if(poll.allowMultiple){if(chosen.has(index))chosen.delete(index);else chosen.add(index)}else{chosen.clear();chosen.add(index)}
      try{await API.voteCommunityPoll(poll.id,[...chosen]);await loadChMsgs()}catch(error){toast(error.message||'投票できませんでした')}
    };
    card.appendChild(button);
  });
  const footer=h('small','community-poll-foot',String(Number(poll.total)||0)+'票'+(poll.allowMultiple?' · 複数選択可':' · 1人1票'));
  card.appendChild(footer);target.appendChild(card);
}

export function appendCommunityEvent(target,eventData){
  if(!eventData)return;
  const card=h('section','community-event-card'),date=new Date(Number(eventData.startsAt));
  card.append(h('b',null,eventData.title||'イベント'),h('p',null,eventData.description||''));
  card.appendChild(h('small','community-event-date','開催：'+(Number.isNaN(date.getTime())?'日時未設定':date.toLocaleString('ja-JP'))+(eventData.location?' · '+eventData.location:'')));
  const counts=eventData.counts||{},summary=h('small','community-poll-foot','参加 '+Number(counts.going||0)+'人 · 興味あり '+Number(counts.interested||0)+'人');
  card.appendChild(summary);
  const actions=h('div','community-event-actions');
  [['going','参加する'],['interested','興味あり'],['declined','不参加']].forEach(([status,label])=>{
    const button=h('button','settings-choice'+(eventData.myStatus===status?' active':''),label);button.type='button';
    button.onclick=async e=>{e.stopPropagation();try{await API.rsvpCommunityEvent(eventData.id,status);await loadChMsgs()}catch(error){toast(error.message||'参加状況を更新できませんでした')}};
    actions.appendChild(button);
  });
  card.appendChild(actions);target.appendChild(card);
}

export function msgEl(m,ch){
  if(m&&m.systemEvent){
    const row=h('div','msg-system');row.dataset.communityMessageId=String(m.id||'');row.dataset.channelId=String(ch&&ch.id||'');
    row.style.cssText='display:flex;justify-content:center;align-items:center;width:100%;padding:7px 12px;box-sizing:border-box;';
    const label=h('span','',m.text||'コミュニティ情報が更新されました');
    label.style.cssText='display:block;max-width:92%;padding:7px 13px;border-radius:16px;background:var(--accent-soft);color:var(--ink);border:1px solid var(--line);font-size:12px;line-height:1.5;text-align:center;overflow-wrap:anywhere;';
    row.appendChild(label);return row;
  }
  const d=h('div','cm'),w=h('div');d.dataset.communityMessageId=String(m.id||'');d.dataset.channelId=String(ch.id||'');w.style.cssText='flex:1;min-width:0';
  const nm=h('div','nm'),n=h('b',null,m.name);n.style.cursor='pointer';n.onclick=()=>{if(m.handle)openUser(m.handle)};
  nm.appendChild(n);if(m.isBot){const botBadge=h('span','community-bot-badge','BOT');botBadge.style.cssText='display:inline-flex;align-items:center;margin-left:6px;padding:1px 6px;border-radius:6px;background:var(--accent-soft);color:var(--accent);font-size:9px;font-weight:800;letter-spacing:.04em;vertical-align:middle';nm.appendChild(botBadge)}if(m.communityRoleBadge)appendCommunityRoleBadge(nm,m.communityRoleBadge,'community-role-badge');
  nm.appendChild(h('span',null,formatMessageDateTime(m.ts)+(m.edited?' (編集済み)':'')));
  if(m.mine&&m.delivery==='sending')nm.appendChild(h('small','msg-stamp-status','送信中…'));
  else if(m.mine&&m.delivery==='failed'){const retry=h('button','msg-stamp-status','送信失敗 · 再送信');retry.type='button';retry.onclick=event=>{event.stopPropagation();retryCommunityMessage(String(m.clientId||m.id))};nm.appendChild(retry)}
  if(m.mine&&m.delivery!=='sending'&&m.delivery!=='failed'&&Number(m.readTotal)>0){
    let readers=Array.isArray(m.readBy)?m.readBy:[];
    const status=h('button','msg-stamp-status','既読 '+Number(m.readCount||0)+'/'+Number(m.readTotal||0));status.type='button';
    status.title='既読ユーザー一覧を開く';
    status.onclick=async event=>{
      event.stopPropagation();
      let summary,list;
      dlg('既読ユーザー',(box,close)=>{
        summary=h('p','hint','既読ユーザーを読み込み中…');
        list=h('div','group-settings-members');
        list.appendChild(h('div','hint','読み込み中…'));
        box.append(summary,list,row(bx('閉じる','ghost',close)));
      },true);
      try{
        if(REMOTE&&typeof API.communityReadUsers==='function'){
          const response=await API.communityReadUsers(ch.id,m.id);
          readers=Array.isArray(response?.items)?response.items:[];
          m.readBy=readers;m.readCount=readers.length;
          status.textContent='既読 '+readers.length+'/'+Number(m.readTotal||0);
        }
        summary.textContent=readers.length+' / '+Number(m.readTotal||0)+'人が既読';
        list.replaceChildren();
        readers.forEach(person=>{
          const item=h('div','group-settings-member'),identity=h('div','group-settings-identity');
          item.appendChild(av(person.name||'ユーザー',36,person.avatar||''));
          identity.append(h('b',null,person.name||'ユーザー'));
          if(person.handle)identity.appendChild(h('small',null,'@'+person.handle));
          item.appendChild(identity);list.appendChild(item);
        });
        if(!readers.length)list.appendChild(h('div','hint','まだ既読ユーザーはいません'));
      }catch(error){
        summary.textContent='既読ユーザーを取得できませんでした';
        list.replaceChildren(h('div','hint',error.message||'読み込みに失敗しました'));
      }
    };
    nm.appendChild(status);
  }
  const acts=h('span','macts'),ib=(icon,label,fn)=>{const b=h('button','iconbtn');b.type='button';b.title=label;b.setAttribute('aria-label',label);b.appendChild(ic(icon));b.onclick=fn;return b};
  if(m.mine&&m.text)acts.appendChild(ib('edit','編集',()=>openCommunityMessageEditor(m,ch)));
  if(m.canDelete)acts.appendChild(ib('trash','削除',async()=>{if(!await ask('このメッセージを削除しますか?',false))return;try{await API.deleteChMessage(ch.id,m.id)}catch(error){toast(error.message||'メッセージを削除できませんでした');return}if(!m.mine){const community=cur();if(community)recordCommunityAudit(community,'メッセージを削除','#'+ch.name+' / '+(m.name||'ユーザー'),'moderation')}loadChMsgs()}));
  if(acts.children.length)nm.appendChild(acts);
  if(m.replyTo){const quote=h('button','community-reply-quote');quote.type='button';quote.textContent=(m.replyTo.name||'返信先')+'：'+(m.replyTo.text||'メッセージ');quote.title='返信元メッセージへ移動';quote.onclick=event=>{event.stopPropagation();if(m.replyTo.id)jumpToCommunityMessage(m.replyTo.id).catch(error=>toast(error.message||'返信元へ移動できませんでした'))};w.appendChild(quote)}
  const tx=h('div','tx');highlightCommunityMentions(tx,m.text||'');w.append(nm,tx);
  if(m.pinned)w.appendChild(h('small','community-pinned-label','📌 ピン留め'));
  if(m.forwardedFrom)w.appendChild(h('small','message-forwarded','転送 · '+String(m.forwardedFrom.name||'メッセージ')));
  if(m.text)appendUrlPreview(w,m.text);
  appendKuroStickerContent(w,m.sticker);
  if(m.sticker&&m.sticker.id==="custom"&&!m.text&&!m.replyTo&&!m.forwardedFrom&&!m.pinned&&!m.poll&&!m.event&&!(Array.isArray(m.media)&&m.media.length)&&!m.img)d.classList.add("sticker-only");
  appendCommunityPoll(w,m.poll);appendCommunityEvent(w,m.event);appendCommunityMedia(w,m);
  appendCommunityReactions(m,w,ch);
  d.setAttribute('role','button');d.tabIndex=0;d.setAttribute('aria-label','メッセージの操作を開く');
  attachMessageLongPress(d,event=>openCommunityMessageMenu(m,event,ch),'.nm b');
  d.append(av(m.name,40,m.avatar||m.avatar_url),w);return d;
}

export function communityMessageMentionsMe(text){
  if(!ME||!ME.handle)return false;
  const value=String(text||'').toLowerCase();if(/(^|\s)@everyone(?=\s|$)/i.test(value))return true;
  const mention='@'+String(ME.handle).toLowerCase();
  let index=value.indexOf(mention);
  while(index>=0){
    const following=value[index+mention.length]||'';
    if(!/[A-Za-z0-9_.-]/.test(following))return true;
    index=value.indexOf(mention,index+mention.length);
  }
  return false;
}

export async function notifyCommunityMessageUpdates(messages,community,channel,mergeSeen=false){
  if(!community||!channel||!Array.isArray(messages))return;
  await loadCommunityNotificationSettings(community);
  const key=String(community.id)+':'+String(channel.id),seen=communityMessageSeenIds.get(key),current=new Set([...(mergeSeen&&seen?seen:[]),...messages.map(message=>String(message.id))]);
  if(!seen&&!mergeSeen){communityMessageSeenIds.set(key,current);return}
  const settings=readCommunitySettings(community),mode=settings.channelNotifications[String(channel.id)]||settings.notificationMode||'mentions';
  if(settings.desktopNotifications&&mode!=='none'&&typeof window.Notification==='function'&&window.Notification.permission==='granted'&&document.visibilityState==='hidden'){
    messages.forEach(message=>{
      const id=String(message.id);if(seen.has(id)||message.mine===true||message.systemEvent)return;
      const mentionsMe=communityMessageMentionsMe(message.text),isReply=!!(message.replyTo&&message.replyTo.id);
      if(!mentionsMe&&!isReply)return;
      const notification=new window.Notification('#'+channel.name+' · '+(message.name||'新しいメッセージ'),{body:String(message.text||'[画像]').slice(0,160),tag:'kuro-community-'+community.id+'-'+channel.id});
      notification.onclick=()=>{window.focus();C.cid=community.id;C.chid=channel.id;go('community');$('#view-community').classList.add('chopen');loadChs().catch(error=>console.warn(error))};
    });
  }
  communityMessageSeenIds.set(key,current);
}

export function communityMessageSignature(messages){
  return JSON.stringify(messages.map(message=>[message.id,message.ts,message.text,message.edited,message.reactions,message.replyTo,message.avatar||message.avatar_url||'',!!message.isBot,message.botId||'',message.communityRoleBadge&&message.communityRoleBadge.name||'',message.communityRoleBadge&&message.communityRoleBadge.color||'',Number(message.readCount)||0,Number(message.readTotal)||0,(Array.isArray(message.readBy)?message.readBy:[]).map(person=>String(person&&person.id||'')).sort().join(',')]));
}

export function renderCommunityMessageList(messages,ch,previousLastReadAt,previousUnreadCount){
  renderCommunityMessageWindow(messages,ch,previousLastReadAt,previousUnreadCount,$('#cmsgs'));
}

export async function loadChMsgs(options={}){
  const silent=options.silent===true,preserveScroll=options.preserveScroll===true,olderPage=options.older===true;
  if(olderPage&&(!communityMessageNext||communityOlderBusy))return;
  if(olderPage)communityOlderBusy=true;
  const requestId=++communityMessageRequestId,communityId=C.cid,channelId=C.chid,searchQuery=$('#cq').value.trim(),ch=C.chs.find(x=>String(x.id)===String(channelId)),previousLastReadAt=Number(ch&&ch.lastReadAt||0),previousUnreadCount=Number(ch&&ch.unread||0),box=$('#cmsgs');
  const oldHeight=box.scrollHeight,oldTop=box.scrollTop,wasAtBottom=oldHeight-oldTop-box.clientHeight<90;
  $('#chtitle').textContent=ch?ch.name:'';const topic=$('#chtopic');topic.textContent=ch&&ch.topic?ch.topic:'';topic.style.display=ch&&ch.topic?'':'none';updateCommunityComposer(ch||null);
  if(!communityId){if(olderPage)communityOlderBusy=false;box.replaceChildren(h('div','community-empty','コミュニティを選択してください'));return}
  if(!ch){if(olderPage)communityOlderBusy=false;box.replaceChildren(h('div','community-empty','チャンネルを選択してください'));return}
  if($('#cq').value.trim()){if(olderPage)communityOlderBusy=false;return runSearch()}
  const cacheKey=String(communityId)+':'+String(channelId),cachedPage=!olderPage?channelMessagesCache.get(cacheKey):null;
  let cachedSignature='';
  if(cachedPage&&!silent){
    /* [2026-12-15] 高速化: 前回表示を即出して、最新は裏で取得して差し替える */
    communityMessagesCache=cachedPage.messages;communityMessageNext=cachedPage.next;communityMessageDisplayKey=cacheKey;communityMessageDisplayStart=Math.max(0,communityMessagesCache.length-(Number(communityMessageDisplayCount)||100));
    cachedSignature=communityMessageSignature(cachedPage.messages);
    renderCommunityMessageList(cachedPage.messages,ch,previousLastReadAt,previousUnreadCount);bottom(box);
  }else if(!silent&&!olderPage)box.replaceChildren(h('div','hint','メッセージを読み込み中…'));
  try{
    const response=await API.chMessages(channelId,olderPage?communityMessageNext:null);
    const pageItems=(Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[])).map(normalizeCommunityMessage);
    if(requestId!==communityMessageRequestId||String(C.cid)!==String(communityId)||String(C.chid)!==String(channelId)||$('#cq').value.trim()!==searchQuery)return;
    const messageKey=String(communityId)+':'+String(channelId);
    const newChannel=communityMessageDisplayKey!==messageKey;
    if(newChannel){communityMessagesCache=[];communityMessageNext=null;communityMessageDisplayKey=messageKey;communityMessageDisplayStart=0}
    const merged=new Map(communityMessagesCache.map(message=>[String(message.id),message]));
    pageItems.forEach(message=>merged.set(String(message.id),message));
    communityMessagesCache=[...merged.values()].sort((a,b)=>(Number(a.ts)||0)-(Number(b.ts)||0)||String(a.id).localeCompare(String(b.id)));
    if(newChannel||(!olderPage&&!silent&&wasAtBottom))communityMessageDisplayStart=Math.max(0,communityMessagesCache.length-(Number(communityMessageDisplayCount)||100));
    else if(olderPage)communityMessageDisplayStart=Math.max(0,communityMessageDisplayStart-pageItems.length);
    if(olderPage||newChannel||!communityMessageNext)communityMessageNext=response&&response.next||null;
    channelMessagesCache.set(messageKey,{messages:communityMessagesCache,next:communityMessageNext}); /* [2026-12-15] 次回切替用に保存 */
    const messages=communityMessagesCache;
    if(!olderPage)notifyCommunityMessageUpdates(pageItems,cur(),ch).catch(error=>console.warn(error)); /* [2026-12-15] 高速化: 描画を待たせない */
    const channelLastReadAt=Number(ch&&ch.lastReadAt||0)||Date.parse(ch&&ch.lastReadAt||'')||0;
    // [2026-12-15] lastReadAt未取得(0)でも受信メッセージがあれば既読を付ける
    const hasUnreadCommunity=!olderPage&&(Number(ch&&ch.unread||0)>0||(
      pageItems.some(message=>{
        if(!message||message.mine)return false;
        const messageTime=Number(message.ts||message.created_at||0)||Date.parse(message.ts||message.created_at||'')||0;
        return messageTime>channelLastReadAt;
      })
    ));
    if(hasUnreadCommunity&&typeof API.markChannelRead==='function'){
      /* [2026-12-15] 高速化: 既読は画面に先に反映し、APIは裏で送る（描画を待たせない） */
      const readAt=Date.now(),meId=String(ME&&ME.id||'');
      pageItems.forEach(message=>{
        if(message.mine||!meId)return;
        message.readBy=Array.isArray(message.readBy)?message.readBy:[];
        if(!message.readBy.some(person=>String(person.id)===meId)){
          message.readBy.push({id:meId,name:ME.name||'あなた',handle:ME.handle||'',avatar:ME.avatar||'',readAt});
          message.readCount=Number(message.readCount||0)+1;
        }
      });
      if(ch){ch.unread=0;ch.lastReadAt=Math.max(Number(ch.lastReadAt)||0,readAt)}
      syncCommunityChannelUnreadDisplay(channelId,0,readAt);
      const muteButton=$('#comm-notif-mute');if(muteButton&&ch)updateCommunityNotificationButton(muteButton,ch);
      API.markChannelRead(channelId).then(result=>{
        const confirmedReadAt=Number(result&&result.lastReadAt)||readAt;
        syncCommunityChannelUnreadDisplay(channelId,0,confirmedReadAt);
      }).catch(error=>{
        syncCommunityChannelUnreadDisplay(channelId,previousUnreadCount,previousLastReadAt);
        console.warn('コミュニティの既読更新に失敗しました',error);
      });
    }
    if(!olderPage)markChatNotificationsRead({kind:'community',id:String(channelId),communityId:String(communityId)},!silent).catch(error=>console.warn(error)); /* [2026-12-15] 高速化: 描画を待たせない */
    const signature=communityMessageSignature(messages); /* [2026-12-15] 既読数の変化でも再描画する */
    if(silent&&!olderPage&&messageKey===communityLastMessageKey&&signature===communityLastMessageSignature)return;
    communityLastMessageKey=messageKey;communityLastMessageSignature=signature;
    if(cachedPage&&!silent&&signature===cachedSignature)return; /* [2026-12-15] キャッシュ表示と同一なら再描画しない */
    renderCommunityMessageList(messages,ch,previousLastReadAt,previousUnreadCount);
    if(preserveScroll)box.scrollTop=Math.max(0,oldTop+(box.scrollHeight-oldHeight));
    else if(silent&&!wasAtBottom)box.scrollTop=Math.min(oldTop,Math.max(0,box.scrollHeight-box.clientHeight));
    else bottom(box);
  }catch(error){
    if(requestId===communityMessageRequestId&&String(C.cid)===String(communityId)&&String(C.chid)===String(channelId)){
      if(!silent&&!olderPage){box.replaceChildren(h('div','community-empty','メッセージを読み込めませんでした。'));toast(error.message||'メッセージを読み込めませんでした')}
      else console.warn('コミュニティメッセージの同期に失敗しました',error);
    }
  }finally{if(olderPage)communityOlderBusy=false}
}

export function updateCommunityMessageCache(communityId,channelId,clientId,message){
  const key=String(communityId)+':'+String(channelId);
  if(String(C.cid)!==String(communityId)||communityMessageDisplayKey!==key)return;
  const index=communityMessagesCache.findIndex(item=>String(item.id)===String(clientId)||String(item.clientId||'')===String(clientId));
  if(index>=0)communityMessagesCache[index]={...communityMessagesCache[index],...message};
  else communityMessagesCache.push(message);
  communityMessagesCache.sort((a,b)=>(Number(a.ts)||0)-(Number(b.ts)||0)||String(a.id).localeCompare(String(b.id)));
  communityLastMessageSignature='';
}

export function renderCommunityMessageUpdate(communityId,channelId,oldId,message){
  if(!$('#view-community').classList.contains('active')||String(C.cid)!==String(communityId)||String(C.chid)!==String(channelId)||$('#cq').value.trim())return;
  const channel=C.chs.find(item=>String(item.id)===String(channelId));if(!channel)return;
  const box=$('#cmsgs'),old=box.querySelector('[data-community-message-id="'+CSS.escape(String(oldId))+'"]');
  if(old)old.replaceWith(msgEl(message,channel));
  else{
    const index=communityMessagesCache.findIndex(item=>String(item.id)===String(message.id));
    const start=Math.max(0,Number(communityMessageDisplayStart)||0),limit=Math.max(20,Number(communityMessageDisplayCount)||100);
    if(index>=start&&index<start+limit)renderCommunityMessageWindow(communityMessagesCache,channel,Number(channel.lastReadAt)||0,Number(channel.unread)||0,box);
  }
}

export async function sendPendingCommunityMessage(clientId){
  const pending=pendingCommunitySends.get(String(clientId));if(!pending)return false;
  pending.message.delivery='sending';renderCommunityMessageUpdate(pending.communityId,pending.channelId,clientId,pending.message);
  try{
    const response=await API.sendChMessage(pending.channelId,{...pending.payload,clientId:pending.clientId});
    const saved=response&&(response.message||response)||{};
    const message=normalizeCommunityMessage({...pending.message,...saved,id:String(saved.id||pending.clientId),clientId:pending.clientId,mine:true,delivery:'sent'});
    message.mine=true;message.delivery='sent';
    pendingCommunitySends.delete(String(clientId));
    
    updateCommunityMessageCache(pending.communityId,pending.channelId,clientId,message);
    renderCommunityMessageUpdate(pending.communityId,pending.channelId,clientId,message);
    return true;
  }catch(error){
    pending.message.delivery='failed';renderCommunityMessageUpdate(pending.communityId,pending.channelId,clientId,pending.message);
    console.warn('メッセージ送信に失敗しました',error);toast(sendFailureToastMessage(error));return false;
  }
}

export function retryCommunityMessage(clientId){return sendPendingCommunityMessage(clientId)}

export async function cSend(payload){
  if(!C.chid||communitySendBusy)return false;
  const community=cur();if(!community)return false;
  const communityId=String(community.id||'');if(!communityId)return false;
  if(!hasCommunityPermission(community,'sendMessages')){toast('このコミュニティでメッセージを送信する権限がありません');return false}
  const settings=readCommunitySettings(community),body=String(payload&&payload.text||'');
  if(communityReplyTarget)payload={...payload,replyTo:{...communityReplyTarget}};
  const blocked=settings.bannedWords.find(word=>word&&body.toLowerCase().includes(word.toLowerCase()));
  if(blocked){toast('禁止ワードが含まれているため送信できません');return false}
  if(settings.blockLinks&&/https?:\/\/\S+/i.test(body)){toast('URLを含む投稿はこのコミュニティでは送信できません');return false}
  const mentions=(body.match(/@[A-Za-z0-9_.\u3040-\u30ff\u4e00-\u9fff]+/g)||[]).length;
  if(mentions>Number(settings.mentionLimit==null?5:settings.mentionLimit)){toast('1投稿あたりのメンション上限を超えています');return false}
  const now=Date.now();
  const channelId=String(C.chid),clientId=createClientMessageId();
  communitySendBusy=true;updateCommunityComposer();$('#cq').value='';
  const message=normalizeCommunityMessage({...payload,id:clientId,clientId,uid:ME&&ME.id||'',senderId:ME&&ME.id||'',name:ME&&ME.name||'あなた',handle:ME&&ME.handle||'',avatar:ME&&ME.avatar||'',mine:true,ts:now,delivery:'sending'});
  message.mine=true;message.delivery='sending';
  pendingCommunitySends.set(clientId,{clientId,communityId,channelId,payload:{...payload,clientId},message});
  updateCommunityMessageCache(communityId,channelId,clientId,message);
  if($('#view-community').classList.contains('active')&&String(C.chid)===channelId&&!$('#cq').value.trim()){
    const box=$('#cmsgs'),oldHeight=box.scrollHeight,oldTop=box.scrollTop,wasAtBottom=oldHeight-oldTop-box.clientHeight<90,channel=C.chs.find(item=>String(item.id)===channelId);
    if(channel){if(!box.querySelector('[data-community-message-id]'))box.replaceChildren();box.appendChild(msgEl(message,channel));if(wasAtBottom)bottom(box);else box.scrollTop=oldTop+(box.scrollHeight-oldHeight)}
  }
  clearCommunityReply();
  communitySendBusy=false;updateCommunityComposer();
  sendPendingCommunityMessage(clientId).catch(error=>console.warn('Optimistic community send failed:',error));
  return true;
}

export async function openCommunityCreateTools(){
  const community=cur(),channel=C.chs.find(item=>String(item.id)===String(C.chid));
  if(!community||!channel)return toast('チャンネルを選択してください');
  dlg('チャンネルに作成',(box,close)=>{
    const question=inp('',100,'例：次のイベントはいつにする？'),options=h('textarea','tool-textarea');
    options.rows=4;options.placeholder='選択肢を1行ずつ入力（2〜8個）';
    const multi=h('input');multi.type='checkbox';multi.checked=false;
    const pollButton=bx('投票を作成','',async()=>{
      const values=options.value.split(/\r?\n/).map(value=>value.trim()).filter(Boolean);
      if(!question.value.trim()||values.length<2)return toast('質問と2つ以上の選択肢を入力してください');
      await runDialogAction(pollButton,'作成中…',async()=>{
        await API.createCommunityPoll(community.id,{channelId:channel.id,question:question.value.trim(),options:values,allowMultiple:multi.checked});
        close();await loadChMsgs();toast('投票を投稿しました');
      });
    });
    const eventTitle=inp('',100,'例：KURO SNS交流会'),eventDescription=h('textarea','tool-textarea');eventDescription.rows=2;eventDescription.placeholder='イベントの説明';
    const eventLocation=inp('',120,'場所（任意）'),eventDate=h('input','tool-field');eventDate.type='datetime-local';
    const eventButton=bx('イベントを告知','',async()=>{
      const startsAt=new Date(eventDate.value).getTime();
      if(!eventTitle.value.trim()||!Number.isFinite(startsAt)||startsAt<=Date.now())return toast('イベント名と未来の開催日時を入力してください');
      await runDialogAction(eventButton,'投稿中…',async()=>{
        await API.createCommunityEvent(community.id,{channelId:channel.id,title:eventTitle.value.trim(),description:eventDescription.value.trim(),location:eventLocation.value.trim(),startsAt});
        close();await loadChMsgs();toast('イベントを告知しました');
      });
    });
    box.append(sec('投票・アンケート'),fld('質問',question),fld('選択肢（改行で区切る）',options),fld('複数選択を許可',multi),row(pollButton));
    box.append(sec('イベント告知'),fld('イベント名',eventTitle),fld('説明',eventDescription),fld('開催場所',eventLocation),fld('開催日時',eventDate),row(eventButton),row(bx('閉じる','ghost',close)));
  },true);
}

export async function openCommunityAdminTools(){
  const community=cur(),canEditCommunity=canManageCommunity(community),canReviewRequests=hasCommunityPermission(community,'manageMembers');
  if(!community||(!canEditCommunity&&!canReviewRequests))return toast('メンバー管理権限がありません');
  const requests=canReviewRequests?await API.communityJoinRequests(community.id).catch(error=>{console.warn(error);return []}):[];
  dlg('コミュニティ管理',(box,close)=>{
    if(canEditCommunity){
      const approval=h('input');approval.type='checkbox';approval.checked=community.joinApproval===true;
      const welcome=h('textarea','tool-textarea');welcome.rows=3;welcome.maxLength=500;welcome.value=community.welcomeMessage||'';welcome.placeholder='新規参加者に表示するウェルカムメッセージ';
      const save=bx('設定を保存','',async()=>{
        await runDialogAction(save,'保存中…',async()=>{
          await API.updateCommunity(community.id,{joinApproval:approval.checked,welcomeMessage:welcome.value.trim()});
          community.joinApproval=approval.checked;community.welcomeMessage=welcome.value.trim();
          close();await loadComms();toast('コミュニティ設定を保存しました');
        });
      });
      box.append(sec('参加設定'),fld('参加時に管理者の承認を必要にする',approval),fld('ウェルカムメッセージ',welcome),row(save));
    }
    if(canReviewRequests){
      box.append(sec('参加申請',requests.length?requests.length+'件の承認待ち':'承認待ちの申請はありません'));
      const list=h('div','community-settings-list');
      requests.forEach(request=>{
        const rowEl=h('div','community-settings-listrow'),identity=h('div','community-settings-rowmain');
        identity.append(h('b',null,request.name||'ユーザー'),h('small',null,request.handle?'@'+request.handle:'参加申請'));
        const approve=bx('承認','',async()=>runDialogAction(approve,'処理中…',async()=>{await API.reviewCommunityJoinRequest(community.id,request.id,'approve');rowEl.remove();toast('参加申請を承認しました')}));
        const reject=bx('却下','danger',async()=>runDialogAction(reject,'処理中…',async()=>{await API.reviewCommunityJoinRequest(community.id,request.id,'reject');rowEl.remove();toast('参加申請を却下しました')}));
        rowEl.append(identity,approve,reject);list.appendChild(rowEl);
      });
      if(requests.length)box.appendChild(list);
    }
    box.appendChild(row(bx('閉じる','ghost',close)));
  },true);
}

export async function runDialogAction(button,pendingLabel,action){
  if(!button||button.disabled)return false;
  const label=button.textContent;button.disabled=true;button.textContent=pendingLabel;
  try{await action();return true}catch(error){toast(error.message||'操作に失敗しました');return false}
  finally{button.disabled=false;button.textContent=label}
}

export function openJoinDlg(){
  dlg('コミュニティ',(b,close)=>{
    const name=inp('',30,'例: ゲーム部'),description=inp('',200,'説明(任意)');
    const welcome=document.createElement('textarea');welcome.className='tool-textarea';welcome.rows=4;welcome.maxLength=500;welcome.placeholder='参加ありがとうございます！コミュニティの案内などを入力できます';
    const iconFile=document.createElement('input');iconFile.type='file';iconFile.accept='image/*';iconFile.hidden=true;
    const iconPreview=document.createElement('div');iconPreview.style.cssText='width:88px;height:88px;border-radius:22px;border:1px dashed var(--line);background:var(--bg);display:flex;align-items:center;justify-content:center;overflow:hidden;font-size:30px;color:var(--muted);font-weight:800;flex:none';iconPreview.textContent='＋';
    const iconButton=bx('アイコン画像を選択','ghost',()=>iconFile.click());
    const iconClear=bx('画像を外す','ghost',()=>{iconFile.value='';iconPreview.textContent='＋';iconPreview.querySelector('img')?.remove();iconPreview.style.background='var(--bg)'});
    let iconImage='';
    iconFile.onchange=()=>{const file=iconFile.files&&iconFile.files[0];if(!file)return;if(!file.type.startsWith('image/')){toast('画像ファイルを選択してください');iconFile.value='';return}if(file.size>10*1024*1024){toast('アイコン画像は10MB以下にしてください');iconFile.value='';return}const url=URL.createObjectURL(file);iconPreview.innerHTML='';const img=document.createElement('img');img.src=url;img.alt='コミュニティアイコンのプレビュー';img.style.cssText='width:100%;height:100%;object-fit:cover';iconPreview.append(img)};
    const approval=document.createElement('input');approval.type='checkbox';approval.style.cssText='width:18px;height:18px;accent-color:var(--accent)';
    const approvalLabel=document.createElement('label');approvalLabel.style.cssText='display:flex;align-items:center;gap:9px;font-size:13px;cursor:pointer';approvalLabel.append(approval,document.createTextNode('参加時に管理者の承認を必要にする'));
    const create=bx('作成','',async()=>{
      if(!name.value.trim())return toast('名前を入力してください');
      await runDialogAction(create,'作成中…',async()=>{
        if(iconFile.files&&iconFile.files[0])iconImage=await API.upload(iconFile.files[0]);
        const community=await API.createCommunity({name:name.value.trim(),desc:description.value.trim(),iconImage,joinApproval:approval.checked,welcomeMessage:welcome.value.trim()});
        close();C.cid=community&&community.id;C.chid=null;await loadComms();toast('コミュニティを作成しました')
      });
    });
    b.append(sec('新しく作る'),fld('アイコン',row(iconPreview,iconButton,iconClear)),iconFile,fld('名前',name),fld('説明',description));
    b.append(sec('参加設定'),row(approvalLabel),fld('ウェルカムメッセージ',welcome));
    b.append(row(create));
    const invite=inp('',40,'招待コードを貼り付け');
    const join=bx('参加','ghost',async()=>{
      if(!invite.value.trim())return toast('招待コードを入力してください');
      await runDialogAction(join,'参加中…',async()=>{
        const community=await API.joinCommunity(invite.value.trim());
        close();
        if(community&&community.pendingApproval){toast('参加申請を送信しました。管理者の承認をお待ちください');return}
        C.cid=community.id;C.chid=null;await loadComms();toast('コミュニティに参加しました')
      });
    });
    const official=(C.available||[]).find(item=>item&&item.official);
    if(official&&API.joinOfficialCommunity){
      const rejoin=bx('公式コミュニティに再参加','ghost',async()=>{
        await runDialogAction(rejoin,'参加中…',async()=>{const community=await API.joinOfficialCommunity();close();C.cid=community&&community.id||null;C.chid=null;await loadComms();toast('公式コミュニティに再参加しました')});
      });
      b.append(sec('KURO SNS 公式コミュニティ'),row(rejoin));
    }
    b.append(sec('招待コードで参加'),fld('招待コード',invite),row(join));
  },true);
}

export async function loadCommunityNotificationSettings(community,{force=false}={}){
  const id=String(community&&community.id||'');if(!id)return null;
  if(!force&&communityNotificationSettingsCache.has(id))return communityNotificationSettingsCache.get(id);
  if(!force&&communityNotificationSettingsLoads.has(id))return communityNotificationSettingsLoads.get(id);
  const task=(async()=>{
    try{
      const value=await API.communityNotificationSettings(id),source=value&&typeof value==='object'?value:{};
      const settings={notificationMode:source.notificationMode==='none'?'none':'mentions',channelNotifications:source.channelNotifications&&typeof source.channelNotifications==='object'?Object.fromEntries(Object.entries(source.channelNotifications).filter(([,mode])=>mode==='none'||mode==='mentions')):{},desktopNotifications:source.desktopNotifications===true};
      communityNotificationSettingsCache.set(id,settings);return settings;
    }catch(error){
      if(REMOTE)console.warn('コミュニティ通知設定をサーバーから取得できませんでした',error);
      return null;
    }finally{communityNotificationSettingsLoads.delete(id)}
  })();
  communityNotificationSettingsLoads.set(id,task);return task;
}

export function readCommunitySettings(community){
  const id=String(community&&community.id||'');
  const defaults={categories:['一般'],rolePermissions:{},customRoles:[],memberCustomRoles:{},bannedWords:[],slowModeSeconds:0,blockLinks:false,mentionLimit:5,welcome:'',rules:'',lastSentAt:0,notificationMode:'mentions',channelNotifications:{},desktopNotifications:false};
  if(!id)return defaults;
  let stored=null;
  try{stored=JSON.parse(localStorage.getItem(COMMUNITY_SETTINGS_KEY+':'+id)||'null')}catch(_){}
  if(!stored)stored=communitySettingsMemory[id]||{};
  const settings={...defaults,...stored};
  settings.categories=Array.isArray(settings.categories)&&settings.categories.length?settings.categories:['一般'];
  settings.bannedWords=Array.isArray(settings.bannedWords)?settings.bannedWords:[];
  settings.rolePermissions=settings.rolePermissions&&typeof settings.rolePermissions==='object'?settings.rolePermissions:{};
  settings.customRoles=Array.isArray(settings.customRoles)?settings.customRoles.filter(role=>role&&typeof role==='object'&&role.id&&String(role.name||'').trim()).slice(0,50):[];
  settings.memberCustomRoles=settings.memberCustomRoles&&typeof settings.memberCustomRoles==='object'?settings.memberCustomRoles:{};
  settings.notificationMode=settings.notificationMode==='none'?'none':'mentions';
  settings.channelNotifications=settings.channelNotifications&&typeof settings.channelNotifications==='object'?settings.channelNotifications:{};
  settings.channelNotifications=Object.fromEntries(Object.entries(settings.channelNotifications).map(([id,value])=>[id,value==='none'?'none':'mentions']));
  settings.desktopNotifications=settings.desktopNotifications===true;
  const serverModeration=community&&community.moderationSettings&&typeof community.moderationSettings==='object'?community.moderationSettings:null;
  if(serverModeration){
    settings.bannedWords=Array.isArray(serverModeration.bannedWords)?serverModeration.bannedWords:[];
    settings.slowModeSeconds=Number(serverModeration.slowModeSeconds)||0;
    settings.mentionLimit=Number.isInteger(Number(serverModeration.mentionLimit))?Number(serverModeration.mentionLimit):5;
    settings.blockLinks=serverModeration.blockLinks===true;
  }
  const syncedNotifications=communityNotificationSettingsCache.get(id);
  if(syncedNotifications){
    settings.notificationMode=syncedNotifications.notificationMode;
    settings.channelNotifications={...syncedNotifications.channelNotifications};
    settings.desktopNotifications=syncedNotifications.desktopNotifications===true;
  }
  return settings;
}

export function writeCommunitySettings(community,settings){
  const id=String(community&&community.id||'');if(!id)return;
  communitySettingsMemory[id]=settings;
  try{localStorage.setItem(COMMUNITY_SETTINGS_KEY+':'+id,JSON.stringify(settings))}catch(_){toast('ブラウザの保存容量を確認してください')}
}

export function recordCommunityAudit(){/* 監査ログ機能は廃止 */}

export function settingsHasCustomRoles(community){return readCommunitySettings(community).customRoles.length>0}

export function getCommunityCustomRoles(community,memberId){
  const settings=readCommunitySettings(community),ids=settings.memberCustomRoles[String(memberId==null?'':memberId)]||[];
  return settings.customRoles.filter(role=>ids.includes(String(role.id)));
}

export function hasCommunityPermission(community,permission){
  if(!community)return false;
  if(community.role==='owner'||community.superAdmin===true)return true;
  const hasServerPermissions=Object.prototype.hasOwnProperty.call(community,'permissions')&&community.permissions&&typeof community.permissions==='object'&&!Array.isArray(community.permissions);
  if(hasServerPermissions){
    const serverPermissions=community.permissions;
    if(Object.prototype.hasOwnProperty.call(serverPermissions,permission))return serverPermissions[permission]===true;
    return serverPermissions.all===true;
  }
  const settings=readCommunitySettings(community),base=community.role||'member';
  const defaults=COMMUNITY_ROLE_DEFAULTS[base]||COMMUNITY_ROLE_DEFAULTS.member,roleSettings=settings.rolePermissions[base]||{};
  if(Object.prototype.hasOwnProperty.call(roleSettings,permission))return roleSettings[permission]===true;
  return defaults[permission]===true;
}

export function canManageChannels(community){return !!community&&hasCommunityPermission(community,'manageChannels')}

export function openCommSettings(){
  const c=cur();if(!c||!canAccessCommunitySettings(c))return toast('コミュニティ設定を利用する権限がありません。');
  const isOwner=c.role==='owner',canManageRoles=isOwner||c.role==='admin'||(ME&&ME.superAdmin),adm=canManageCommunity(c),moderate=hasCommunityPermission(c,'moderateMessages');
  openWorkspacePage(c.name+' のコミュニティ設定',(page,close)=>{
    const layout=h('div','community-settings'),nav=h('nav','community-settings-nav'),main=h('div','community-settings-main');
    page.appendChild(layout);layout.append(nav,main);
    const sections=[
      ['overview','概要','コミュニティ情報'],
      ['channels','チャンネル','チャンネルとカテゴリ'],
      ['roles','役職・権限','役職ごとの操作権限'],
      ['members','メンバー','参加者と役職'],
      ['invites','招待','招待コードの管理'],
      ['moderation','モデレーション','禁止ワード・投稿制限'],
      ['notifications','通知','チャンネルごとの通知方法'],
      ['danger','危険な操作','退出・削除']
    ];
    const icons={overview:'◎',channels:'#',roles:'◇',members:'♙',invites:'↗',moderation:'⚑',notifications:'♧',danger:'!'};
    let activeSection='overview';
    const navButtons={};
    sections.forEach(([key,label,sub])=>{
      const button=h('button',null);button.type='button';button.append(h('span',null,icons[key]),h('span',null,label));button.title=sub;
      button.onclick=()=>renderSection(key);navButtons[key]=button;nav.appendChild(button);
    });
    function card(title,description){
      const box=h('section','community-settings-card');box.appendChild(h('h2',null,title));
      if(description)box.appendChild(h('p',null,description));
      return box;
    }
    function field(label,element){
      const wrapper=h('label','community-settings-field');wrapper.append(label,element);return wrapper;
    }
    function settingButton(label,cls,action){return bx(label,cls||'ghost',action)}
    function renderOverview(){
      if(!adm){main.appendChild(card('基本情報','コミュニティの基本情報と参加設定を変更できるのはオーナーまたは管理者です。'));return}
      const settings=readCommunitySettings(c);
      const box=card('基本情報','コミュニティ名・説明・アイコン画像を管理します。アイコンと基本情報は参加者全員に共有されます。');
      const name=inp(c.name,30,'コミュニティ名'),description=h('textarea');description.maxLength=200;description.value=c.desc||'';
      box.append(field('コミュニティ名',name),field('説明（200文字以内）',description));

      const iconArea=h('div','community-settings-icon-editor'),preview=h('img'),previewFallback=h('div','community-settings-icon-fallback',String(c.name||'C').slice(0,1).toUpperCase());
      iconArea.style.cssText='display:flex;align-items:center;gap:14px;flex-wrap:wrap';
      const previewFrame=h('div','community-settings-icon-frame');previewFrame.style.cssText='width:76px;height:76px;border-radius:18px;overflow:hidden;display:grid;place-items:center;background:var(--bg);border:1px solid var(--line);flex:none';
      preview.style.cssText='width:100%;height:100%;object-fit:cover';preview.alt='コミュニティアイコンのプレビュー';
      previewFallback.style.cssText='font-size:28px;font-weight:800;color:var(--muted)';
      const showIcon=url=>{previewFrame.replaceChildren();if(url){preview.src=url;previewFrame.appendChild(preview)}else previewFrame.appendChild(previewFallback)};
      showIcon(c.iconImage||'');
      const iconActions=h('div','community-settings-rowmain');
      const chooseIcon=settingButton('アイコン画像を変更','ghost',async()=>{
        const file=await pick();if(!file)return;
        const mime=String(file.type||'').toLowerCase();
        if(!['image/jpeg','image/png','image/webp'].includes(mime))return toast('アイコン画像はJPEG・PNG・WebPに対応しています');
        if(!file.size||file.size>5*1024*1024)return toast('アイコン画像は5MB以下にしてください');
        await runDialogAction(chooseIcon,'画像をアップロード中…',async()=>{
          const url=await API.upload(file);
          await API.updateCommunity(c.id,{iconImage:url});
          c.iconImage=url;showIcon(url);clearIcon.disabled=false;await loadComms();toast('コミュニティアイコンを更新しました');
        });
      });
      const clearIcon=settingButton('画像を削除','ghost',async()=>runDialogAction(clearIcon,'削除中…',async()=>{
        await API.updateCommunity(c.id,{iconImage:''});c.iconImage='';showIcon('');clearIcon.disabled=true;await loadComms();toast('コミュニティアイコンを削除しました');
      }));
      clearIcon.disabled=!c.iconImage;
      iconActions.append(h('strong',null,'コミュニティアイコン'),h('small',null,'JPEG・PNG・WebP / 5MB以下。変更はすべてのメンバーに反映されます。'),row(chooseIcon,clearIcon));
      iconArea.append(previewFrame,iconActions);box.append(field('アイコン画像',iconArea));
      const save=settingButton('基本情報を保存','',async()=>runDialogAction(save,'保存中…',async()=>{
        if(!name.value.trim())throw new Error('コミュニティ名を入力してください');
        await API.updateCommunity(c.id,{name:name.value.trim(),desc:description.value.trim()});
        c.name=name.value.trim();c.desc=description.value.trim();recordCommunityAudit(c,'基本情報を更新','コミュニティ名・説明');
        $('#workspace-title').textContent=c.name+' のコミュニティ設定';await loadComms();toast('基本情報を保存しました');
      }));
      box.appendChild(row(save));main.appendChild(box);
      const onboarding=card('参加案内・ルール','ウェルカムメッセージと参加申請の設定はサーバーに保存され、すべてのメンバーに反映されます。');
      const welcome=h('textarea');welcome.maxLength=500;welcome.value=c.welcomeMessage||settings.welcome||'';welcome.placeholder='例：参加ありがとうございます。まず自己紹介をお願いします。';
      const rules=h('textarea');rules.maxLength=2000;rules.value=settings.rules||'';rules.placeholder='コミュニティで守ってほしいルールを入力';
      const approval=h('input');approval.type='checkbox';approval.checked=c.joinApproval===true;
      const saveGuide=settingButton('案内と参加設定を保存','',async()=>runDialogAction(saveGuide,'保存中…',async()=>{
        settings.welcome=welcome.value.trim();settings.rules=rules.value.trim();writeCommunitySettings(c,settings);
        await API.updateCommunity(c.id,{welcomeMessage:welcome.value.trim(),joinApproval:approval.checked});
        c.welcomeMessage=welcome.value.trim();c.joinApproval=approval.checked;
        recordCommunityAudit(c,'参加案内・参加承認を更新','ウェルカムメッセージと参加承認');
        toast('参加案内と参加設定を保存しました');
      }));
      onboarding.append(field('ウェルカムメッセージ',welcome),field('コミュニティルール',rules),field('参加時に管理者の承認を必要にする',approval),row(saveGuide));main.appendChild(onboarding);
      const about=card('現在の状態','変更内容はサーバーに保存され、ほかのメンバーや端末にも反映されます。');
      about.append(h('div','community-settings-note',(Number(c.members||0))+'人が参加中 ・ あなたの役職：'+(RL[c.role]||c.role||RL.member)+'。'));
      main.appendChild(about);
    }
        async function renderChannels(){
      const settings=readCommunitySettings(c),categories=settings.categories.slice();
      const box=card('チャンネルとカテゴリ','カテゴリ分けとチャンネル情報を管理します。カテゴリは各チャンネルのローカルデータにも保存されます。');
      if(!canManageChannels(c)){
        box.append(h('div','community-settings-note','チャンネルを管理する権限がありません。'));main.appendChild(box);return;
      }
      const categoryRow=h('div','community-settings-listrow'),categoryInput=inp('',24,'新しいカテゴリ名');
      const addCategory=settingButton('カテゴリを追加','',()=>{
        const value=categoryInput.value.trim();
        if(!value)return toast('カテゴリ名を入力してください');
        if(categories.some(item=>item.toLowerCase()===value.toLowerCase()))return toast('同じカテゴリが既にあります');
        categories.push(value);settings.categories=categories;writeCommunitySettings(c,settings);
        recordCommunityAudit(c,'カテゴリを追加',value);renderSection('channels');toast('カテゴリを追加しました');
      });
      const catMain=h('div','community-settings-rowmain');catMain.append(h('strong',null,'カテゴリを作成'),h('small',null,'チャンネルを目的別に整理できます。'));
      categoryRow.append(catMain,categoryInput,addCategory);box.appendChild(categoryRow);
      let channels=[];
      try{channels=await API.channels(c.id)}catch(error){box.append(h('div','community-settings-note','チャンネル一覧を読み込めませんでした。'));main.appendChild(box);return}
      const list=h('div','community-settings-list');
      channels.forEach(channel=>{
        const rowEl=h('div','community-settings-listrow'),info=h('div','community-settings-rowmain');
        const name=inp(channel.name,30,'チャンネル名'),topic=inp(channel.topic||'',100,'トピック（任意）');
        info.append(h('strong',null,'# '+channel.name),field('チャンネル名',name),field('トピック',topic));
        const category=h('select','community-settings-select');
        categories.forEach(value=>{const option=h('option',null,value);option.value=value;category.appendChild(option)});
        category.value=categories.includes(channel.category)?channel.category:categories[0];
        const save=settingButton('保存','ghost',async()=>runDialogAction(save,'保存中…',async()=>{
          if(!name.value.trim())throw new Error('チャンネル名を入力してください');
          await API.updateChannel(channel.id,{name:name.value.trim(),topic:topic.value.trim(),category:category.value});
          recordCommunityAudit(c,'チャンネルを更新','#'+name.value.trim());await loadChs();renderSection('channels');toast('チャンネルを保存しました');
        }));
        const deleteButton=settingButton('削除','danger',async()=>runDialogAction(deleteButton,'削除中…',async()=>{
          if(!await ask('#'+channel.name+' を削除しますか？メッセージも削除されます。',false))return;
          await API.deleteChannel(channel.id);if(String(C.chid)===String(channel.id))C.chid=null;
          recordCommunityAudit(c,'チャンネルを削除','#'+channel.name);await loadChs();renderSection('channels');toast('チャンネルを削除しました');
        }));
        const editFields=h('div','community-settings-rowmain');
        editFields.append(field('カテゴリ',category),row(save,deleteButton));rowEl.append(info,editFields);list.appendChild(rowEl);
      });
      if(!channels.length)list.appendChild(h('div','community-settings-empty','チャンネルがありません。'));
      box.appendChild(list);
      const add=settingButton('＋ チャンネルを追加','',async()=>{
        const name=await ask('チャンネル名',true,'',30);if(!name)return;
        try{
          await API.createChannel(c.id,name);
          const updated=await API.channels(c.id),created=updated.slice().reverse().find(item=>item.name===name&&!item.category);
          if(created)await API.updateChannel(created.id,{category:categories[0]});
          recordCommunityAudit(c,'チャンネルを作成','#'+name);await loadChs();renderSection('channels');toast('チャンネルを追加しました');
        }catch(error){toast(error.message||'チャンネルを追加できませんでした')}
      });
      box.appendChild(row(add));main.appendChild(box);
      const categoryInfo=card('カテゴリ一覧','カテゴリの名称はチャンネル編集欄から選択できます。');
      categoryInfo.append(h('div','community-settings-note',categories.join(' ・ ')));main.appendChild(categoryInfo);
    }
    async function renderRoles(){
      const box=card('ロール管理','ロールを作成し、色と権限を設定できます。保存した設定はコミュニティ全体で共有されます。');
      if(!canManageRoles){box.append(h('div','community-settings-note','ロールの作成・編集・削除はオーナーまたは管理者のみ可能です。'));main.appendChild(box);return}
      const palette=['#64748b','#ef4444','#f97316','#eab308','#22c55e','#14b8a6','#3b82f6','#8b5cf6','#ec4899','#a855f7'];
      const roles=await API.communityRoles(c.id),list=h('div','community-settings-list'),editor=h('section','community-settings-role-editor'),createPanel=h('section','community-settings-role-editor');
      editor.hidden=true;createPanel.hidden=true;
      const roleTitle=h('h3',null,'ロールを編集');editor.appendChild(roleTitle);
      const getColor=role=>role.color||palette[0];
      const roleLabel=role=>role.displayName||(role.name==='owner'?'オーナー':role.name==='admin'?'管理者':role.name==='moderator'?'モデレーター':role.name==='member'?'メンバー':role.name);
      const addRoleRow=role=>{
        const item=h('div','community-settings-listrow'),swatch=h('span','community-settings-role-swatch'),identity=h('div','community-settings-rowmain');
        swatch.style.background=getColor(role);identity.append(h('strong',null,roleLabel(role)),h('small',null,(role.isBuiltIn?'標準ロール':'カスタムロール')+' ・ '+(role.permissions?(role.permissions.all===true?COMMUNITY_PERMISSION_ITEMS.length:Object.entries(role.permissions).filter(([key,value])=>key!=='all'&&value===true).length):0)+'個の権限'));
        item.append(swatch,identity);item.appendChild(settingButton('編集','ghost',()=>openEditor(role)));list.appendChild(item);
      };
      const closeEditor=()=>{editor.hidden=true;editor.replaceChildren(roleTitle)};
      const makePalette=(initial,onSelect)=>{
        const wrap=h('div','community-settings-palette'),selected=initial||palette[0];
        palette.forEach(color=>{
          const swatch=h('button','community-settings-palette-color');swatch.type='button';swatch.style.background=color;swatch.title=color;swatch.setAttribute('aria-label','カラー '+color);swatch.setAttribute('aria-pressed',String(color===selected));
          swatch.onclick=()=>{wrap.querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed','false'));swatch.setAttribute('aria-pressed','true');onSelect(color)};wrap.appendChild(swatch);
        });return wrap;
      };
      const permissionEditor=values=>{
        const grid=h('div','community-settings-role-permissions'),inputs={};
        COMMUNITY_PERMISSION_ITEMS.forEach(permission=>{
          const label=h('label','community-settings-permission'),checkbox=h('input');checkbox.type='checkbox';checkbox.checked=!!(values&&(values[permission.id]===true||(values.all===true&&values[permission.id]!==false)));
          inputs[permission.id]=checkbox;label.append(checkbox,h('span',null,permission.label));grid.appendChild(label);
        });return{grid,inputs};
      };
      const openEditor=role=>{
        closeEditor();createPanel.hidden=true;editor.hidden=false;
        // Keep built-in role keys immutable; the owner edits their visible display name.
        const ownerRole=role.name==='owner',name=inp(role.displayName||roleLabel(role),24,'ロール名');let color=getColor(role);
        const permissions=permissionEditor(role.permissions||{});
        const save=settingButton('変更を保存','',async()=>runDialogAction(save,'保存中…',async()=>{
          const nextName=name.value.trim();if(!nextName)throw new Error('ロール名を入力してください');
          const patch={displayName:nextName};
          if(!role.isBuiltIn)patch.name=nextName;
          if(!ownerRole){
            patch.color=color;
            patch.permissions=Object.fromEntries(COMMUNITY_PERMISSION_ITEMS.map(permission=>[permission.id,permissions.inputs[permission.id].checked]));
          }
          await API.updateCommunityRole(c.id,role.id,patch);toast('ロール名を保存しました');renderSection('roles');
        }));
        const actions=[save];
        if(!role.isBuiltIn){
          const remove=settingButton('削除','danger',async()=>runDialogAction(remove,'削除中…',async()=>{
            if(!await ask('「'+roleLabel(role)+'」を削除しますか？付与中のメンバーは標準ロールへ戻ります。',false))return;
            await API.deleteCommunityRole(c.id,role.id);toast('ロールを削除しました');renderSection('roles');
          }));actions.push(remove);
        }
        actions.push(settingButton('閉じる','ghost',closeEditor));roleTitle.textContent=roleLabel(role)+' を編集';
        editor.append(field('ロール名',name));
        if(ownerRole)editor.appendChild(h('div','community-settings-note','権限を守るため、オーナーの内部ロールと権限設定は変更できません。表示名のみ変更できます。'));
        else editor.append(field('ロールカラー',makePalette(color,next=>{color=next})),permissions.grid);
        editor.appendChild(row(...actions));
        editor.scrollIntoView({behavior:'smooth',block:'nearest'});
      };
      const customRoles=roles.filter(role=>!role.isBuiltIn);roles.forEach(addRoleRow);
      if(!customRoles.length)list.appendChild(h('div','community-settings-empty','カスタムロールはまだありません。'));
      const createName=inp('',24,'例：イベント担当');let createColor=palette[0];
      const create=settingButton('ロールを作成','',async()=>runDialogAction(create,'作成中…',async()=>{
        const name=createName.value.trim();if(!name)throw new Error('ロール名を入力してください');
        if(customRoles.length>=50)throw new Error('作成できるカスタムロールは50個までです');
        const permissions=Object.fromEntries(COMMUNITY_PERMISSION_ITEMS.map(permission=>[permission.id,false]));
        await API.createCommunityRole(c.id,{name,color:createColor,permissions});toast('ロールを作成しました');renderSection('roles');
      }));
      createPanel.append(h('h3',null,'ロールを作成'),field('ロール名',createName),field('ロールカラー',makePalette(createColor,next=>{createColor=next})),row(create,settingButton('キャンセル','ghost',()=>{createPanel.hidden=true})));
      const add=settingButton('＋ ロールを作成','',()=>{closeEditor();createPanel.hidden=!createPanel.hidden});
      box.append(list,row(add),editor,createPanel);
      box.append(h('div','community-settings-note','標準ロールの権限とカスタムロールはサーバーへ保存されます。メンバーには1つのロールを割り当てられます。'));
      main.appendChild(box);
    }
        async function renderMembers(){
      const box=card('メンバー管理','参加中のメンバーを検索し、ロールを割り当てられます。');
      if(!canManageRoles&&!hasCommunityPermission(c,'manageMembers')){box.append(h('div','community-settings-note','メンバー管理権限がありません。'));main.appendChild(box);return}
      let members=C.mem.slice();
      if(!members.length){try{members=await API.members(c.id);C.mem=Array.isArray(members)?members:[]}catch(error){box.append(h('div','community-settings-note','メンバー一覧を読み込めませんでした。'));main.appendChild(box);return}}
      const actorIsAdmin=c.role==='admin';
      const roles=await API.communityRoles(c.id),assignableRoles=roles.filter(role=>role.name!=='owner'&&(!actorIsAdmin||role.name!=='admin'));
      communityRoleCache.set(String(c.id),roles);
      const search=inp('',60,'名前またはユーザーIDで検索'),list=h('div','community-settings-list');
      const roleLabel=role=>role.displayName||(role.name==='admin'?'管理者':role.name==='moderator'?'モデレーター':role.name==='member'?'メンバー':role.name);
      function paint(query){
        list.replaceChildren();const q=query.toLowerCase();
        const rows=members.filter(member=>!q||String(member.name||'').toLowerCase().includes(q)||String(member.handle||'').toLowerCase().includes(q));
        rows.forEach(member=>{
          const item=h('div','community-settings-listrow'),identity=h('div','community-settings-member'),info=h('div','community-settings-rowmain');
          identity.append(av(member.name||'ユーザー',36,member.avatar));
          const currentRole=roles.find(role=>String(role.id)===String(member.roleId))||roles.find(role=>role.name===member.role);
          info.append(h('strong',null,member.name||'ユーザー'),h('small',null,member.isBot?'BOT ・ @'+(member.handle||''):'@'+(member.handle||'')+' ・ '+(currentRole?roleLabel(currentRole):member.role||'メンバー')));
          identity.appendChild(info);item.appendChild(identity);
          const targetIsAdmin=member.role==='admin'||!!(currentRole&&currentRole.name==='admin');
          const canAssignRole=!member.isBot&&canManageRoles&&hasCommunityPermission(c,'manageMembers')&&String(member.id)!==String(ME.id)&&member.role!=='owner'&&!(actorIsAdmin&&targetIsAdmin);
          if(canAssignRole){
            const select=h('select','community-settings-select');
            assignableRoles.forEach(role=>{const option=h('option',null,roleLabel(role));option.value=role.id;select.appendChild(option)});
            select.value=currentRole?currentRole.id:'';
            select.onchange=async()=>{
              const previous=currentRole&&currentRole.id;select.disabled=true;
              try{
                await API.setRole(c.id,member.id,select.value);
                recordCommunityAudit(c,'メンバーのロールを変更',(member.name||member.handle)+'：'+(currentRole?roleLabel(currentRole):'未設定')+' → '+(assignableRoles.find(role=>String(role.id)===String(select.value))?.name||'ロール'));
                const next=await API.members(c.id);C.mem=hydrateCommunityMembers(next,c.id);renderMembers();communityMessagesCache=communityMessagesCache.map(normalizeCommunityMessage);communityLastMessageSignature='';toast('メンバーのロールを変更しました');renderSection('members');
              }catch(error){select.value=previous||'';toast(error.message||'ロールを変更できませんでした')}
              finally{select.disabled=false}
            };
            item.appendChild(select);
          }
          const detail=settingButton('詳細','ghost',()=>openMember(member));item.appendChild(detail);
          if(!member.isBot&&c.role==='owner'&&String(c.id)!=='kuro-sns-official-v1'&&String(member.id)!==String(ME.id)&&member.role!=='owner'){
            const transfer=settingButton('オーナーを移行','ghost',async()=>runDialogAction(transfer,'移行中…',async()=>{
              if(!await ask((member.name||'このメンバー')+'さんにオーナーを移行しますか？移行後、あなたは管理者になります。',false))return;
              await API.transferCommunityOwner(c.id,member.id);
              recordCommunityAudit(c,'オーナーを移行',member.name||member.handle||String(member.id));
              close();await loadComms();toast('オーナーを移行しました。あなたは管理者になりました。');
            }));
            item.appendChild(transfer);
          }
          list.appendChild(item);
        });
        if(!rows.length)list.appendChild(h('div','community-settings-empty','該当するメンバーがいません。'));
      }
      search.addEventListener('input',()=>paint(search.value));paint('');
      box.append(field('メンバー検索',search),list);
      const refresh=settingButton('メンバーを再読み込み','ghost',async()=>{await loadMembers();renderSection('members')});
      box.appendChild(row(refresh));main.appendChild(box);
    }
        function renderInvites(){
      const box=card('招待コード','招待コードを共有すると、このコミュニティに参加できます。');
      if(c.invite){
        const code=inp(c.invite,60,'招待コード');code.readOnly=true;code.classList.add('community-settings-code');
        box.append(field('現在の招待コード',code));
        const copy=settingButton('コードをコピー','ghost',async()=>{
          try{await navigator.clipboard.writeText(c.invite);toast('招待コードをコピーしました')}
          catch(_){code.select();toast('コードを選択しました。コピーしてください')}
        });
        const actions=[copy];
        if(hasCommunityPermission(c,'manageInvites')){
          actions.push(settingButton('コードを再発行','danger',async()=>runDialogAction(actions[1],'再発行中…',async()=>{
            if(!await ask('招待コードを再発行しますか？古いコードは使えなくなります。',false))return;
            const result=await API.resetInvite(c.id);c.invite=result.invite;code.value=result.invite;
            recordCommunityAudit(c,'招待コードを再発行','古いコードを無効化');await loadComms();toast('招待コードを再発行しました');
          })));
        }
        box.appendChild(row(...actions));
        box.append(h('div','community-settings-note','招待コードによる参加方法はそのまま利用できます。'));
      }else box.append(h('div','community-settings-note','現在、招待コードはありません。'));
      main.appendChild(box);
      if(!hasCommunityPermission(c,'manageInvites'))return;
      const dmBox=card('メンバーをDMで招待','グループチャットと同じ招待カードをDMで送信します。相手が承認するまではメンバーに追加されません。');
      const editor=h('div','community-settings-list');
      const invite=settingButton('メンバーを招待','',async()=>{
        invite.disabled=true;
        try{
          const [users,members]=await Promise.all([API.followedUsers(),API.members(c.id)]);
          const existingIds=new Set((members||[]).map(member=>String(member.id)));
          const picker=buildGroupMemberPicker(users,new Set(),existingIds);
          const note=h('textarea','tool-field');note.maxLength=300;note.rows=3;note.placeholder='招待メッセージ（任意）';
          const form=h('div','group-settings-add');
          const submit=bx('選択した人に招待をDMで送る','',async()=>{
            const selectedUsers=picker.getSelected().filter(user=>user&&user.id);
            const userIds=[...new Set(selectedUsers.map(user=>String(user.id||'')).filter(Boolean))];
            const handles=[...new Set(selectedUsers.map(user=>String(user.handle||'').replace(/^@/,'').trim()).filter(Boolean))];
            if(!userIds.length&&!handles.length)return toast('招待するユーザーを選んでください');
            if(userIds.length>50)return toast('一度に招待できるのは50人までです。人数を分けて送信してください');
            if(!await ask('選択した'+userIds.length+'人に、コミュニティ招待をDMで送信しますか？',false))return;
            await runDialogAction(submit,'DMを送信中…',async()=>{
              const result=await API.inviteCommunityMembers(c.id,userIds,handles,note.value.trim());
              const sent=(result.invited||[]).length;
              const alreadyMember=(result.alreadyMember||[]).length;
              const alreadyInvited=(result.alreadyInvited||[]).length;
              const notFollowing=(result.notFollowing||[]).length;
              const failed=(result.failed||[]).length;
              const skipped=alreadyMember+alreadyInvited+notFollowing;
              recordCommunityAudit(c,'メンバーをDMで招待',sent+'人に送信');
              form.remove();invite.hidden=false;
              const failureReasons=[...new Set((result.failed||[]).map(item=>String(item&&item.reason||'')).filter(Boolean))];
              toast('選択 '+userIds.length+'人 / 送信 '+sent+'人'+(alreadyMember?' / 参加済み '+alreadyMember+'人':'')+(alreadyInvited?' / 招待済み '+alreadyInvited+'人':'')+(notFollowing?' / フォロー条件外 '+notFollowing+'人':'')+(failed?' / 失敗 '+failed+'人（'+(failureReasons.slice(0,2).join('、')||'送信失敗')+'）':''));
            });
          });
          submit.disabled=true;picker.onChange(chosen=>{submit.disabled=!chosen.length});
          const cancel=bx('キャンセル','ghost',()=>{form.remove();invite.hidden=false});
          form.append(h('p','hint','招待先はあなたがフォロー中のユーザーから選びます。招待カードのデザイン・承認処理はグループチャットと共通です。'),fld('招待する人を検索',picker.search),picker.count,picker.selectedPreview,picker.container,fld('招待メッセージ（任意）',note),row(submit,cancel));
          editor.replaceChildren(form);invite.hidden=true;
        }catch(error){toast(error.message||'招待するユーザーを読み込めませんでした')}
        finally{invite.disabled=false}
      });
      editor.appendChild(invite);dmBox.appendChild(editor);main.appendChild(dmBox);
    }
    async function renderModeration(){
      const canModerate=hasCommunityPermission(c,'moderateMessages'),canManageMembers=hasCommunityPermission(c,'manageMembers');
      if(canModerate){
        const settings=readCommunitySettings(c),box=card('投稿の安全設定','ここで保存したルールはサーバー側で検証され、すべてのメンバー・端末に適用されます。');
        const words=h('textarea');words.value=settings.bannedWords.join('\n');words.placeholder='禁止ワードを1行ずつ入力';
        const slow=h('select');[[0,'なし'],[5,'5秒'],[10,'10秒'],[30,'30秒'],[60,'1分']].forEach(([value,label])=>{const option=h('option',null,label);option.value=String(value);slow.appendChild(option)});slow.value=String(settings.slowModeSeconds||0);
        const mention=inp(String(settings.mentionLimit==null?5:settings.mentionLimit),2,'5');mention.type='number';mention.min='0';mention.max='20';
        const links=h('input');links.type='checkbox';links.checked=!!settings.blockLinks;
        const save=settingButton('モデレーション設定を保存','',async()=>runDialogAction(save,'保存中…',async()=>{
          const limit=Number(mention.value);if(!Number.isInteger(limit)||limit<0||limit>20)throw new Error('メンション上限は0〜20で入力してください');
          const moderationSettings={
            bannedWords:[...new Set(words.value.split(/\r?\n/).map(value=>value.trim()).filter(Boolean))].slice(0,100),
            slowModeSeconds:Number(slow.value)||0,
            mentionLimit:limit,
            blockLinks:links.checked
          };
          const result=await API.updateCommunity(c.id,{moderationSettings});
          c.moderationSettings=result.moderationSettings||moderationSettings;
          settings.bannedWords=c.moderationSettings.bannedWords;
          settings.slowModeSeconds=c.moderationSettings.slowModeSeconds;
          settings.mentionLimit=c.moderationSettings.mentionLimit;
          settings.blockLinks=c.moderationSettings.blockLinks;
          writeCommunitySettings(c,settings);
          recordCommunityAudit(c,'モデレーション設定を更新','禁止ワード・スローモード等');toast('全メンバーに適用する設定を保存しました');
        }));
        box.append(field('禁止ワード（1行に1つ）',words),field('スローモード',slow),field('1投稿あたりのメンション上限（0〜20）',mention));
        const linkLabel=h('label','community-settings-permission');linkLabel.append(links,h('span',null,'URLを含む投稿をブロックする'));box.append(linkLabel,row(save));
        main.appendChild(box);
      }else{
        main.appendChild(card('投稿の安全設定','このロールにはメッセージの管理権限がありません。'));
      }
      if(canManageMembers){
        const bans=card('BANリスト','BAN済みユーザーを確認し、必要に応じて解除します。');
        const banList=h('div','community-settings-list');banList.append(h('div','community-settings-empty','読み込み中…'));bans.appendChild(banList);
        API.bans(c.id).then(list=>{
          banList.replaceChildren();
          if(!list.length){banList.append(h('div','community-settings-empty','BANされているユーザーはいません。'));return}
          list.forEach(user=>{
            const item=h('div','community-settings-listrow'),info=h('div','community-settings-rowmain');
            info.append(h('strong',null,user.name),h('small',null,'@'+user.handle));
            const unban=settingButton('BAN解除','ghost',async()=>runDialogAction(unban,'解除中…',async()=>{
              await API.unban(c.id,user.id);recordCommunityAudit(c,'BANを解除',user.name+' @'+user.handle);item.remove();toast('BANを解除しました');
            }));
            item.append(info,unban);banList.appendChild(item);
          });
        }).catch(()=>banList.replaceChildren(h('div','community-settings-empty','BANリストを読み込めませんでした。')));
        main.appendChild(bans);
      }else if(!canModerate){
        main.appendChild(h('div','community-settings-note','このロールにはメッセージ管理・メンバー管理の権限がありません。'));
      }
    }
    async function renderNotifications(){
      const settings=readCommunitySettings(c),saved=await loadCommunityNotificationSettings(c,{force:true});
      const box=card('コミュニティ通知','このコミュニティの通知方法をアカウント単位で管理します。');
      if(!saved&&REMOTE){
        box.append(h('div','community-settings-note','通知設定をサーバーから読み込めませんでした。通信状態を確認して再度開いてください。'));
        main.appendChild(box);return;
      }
      if(saved)Object.assign(settings,saved);
      const mode=h('select','community-settings-select');
      [['mentions','返信・メンションのみ'],['none','通知しない']].forEach(([value,label])=>{const option=h('option',null,label);option.value=value;mode.appendChild(option)});
      mode.value=settings.notificationMode||'mentions';box.append(field('既定の通知方法',mode));
      let channels=[];try{channels=await API.channels(c.id)}catch(error){box.append(h('div','community-settings-note','チャンネル一覧を読み込めませんでした。'))}
      const overrides=h('div','community-settings-list'),selectors=[];
      channels.forEach(channel=>{
        const line=h('div','community-notification-row'),copy=h('span'),select=h('select');
        copy.append(h('strong',null,'# '+channel.name),h('small',null,'このチャンネルだけ通知方法を上書き'));
        [['','コミュニティの既定値'],['mentions','返信・メンションのみ'],['none','通知しない']].forEach(([value,label])=>{const option=h('option',null,label);option.value=value;select.appendChild(option)});
        select.value=settings.channelNotifications[String(channel.id)]||'';selectors.push([String(channel.id),select]);line.append(copy,select);overrides.appendChild(line);
      });
      if(!channels.length)overrides.appendChild(h('div','community-settings-empty','チャンネルがありません。'));
      const desktopLine=h('label','community-settings-permission'),desktop=h('input');desktop.type='checkbox';desktop.checked=!!settings.desktopNotifications;
      desktopLine.append(desktop,h('span',null,'このアカウントでデスクトップ通知を有効にする'));
      const permission=typeof window.Notification==='function'?window.Notification.permission:'unsupported';
      const permissionText=h('div','community-settings-note',permission==='granted'?'このブラウザで通知が許可されています。':permission==='denied'?'通知はブラウザ側で拒否されています。ブラウザ設定から変更してください。':permission==='unsupported'?'この環境はデスクトップ通知に対応していません。':'通知を有効にするには許可が必要です。');
      const request=settingButton('ブラウザ通知を許可','ghost',async()=>{
        if(typeof window.Notification!=='function'){toast('このブラウザは通知に対応していません');return}
        try{const result=window.Notification.permission==='granted'?'granted':await window.Notification.requestPermission();permissionText.textContent=result==='granted'?'このブラウザで通知が許可されています。':result==='denied'?'通知はブラウザ側で拒否されています。':'通知は許可されませんでした。';toast(result==='granted'?'通知を許可しました':'通知の許可が得られませんでした')}
        catch(error){toast('通知の許可を取得できませんでした')}
      });
      const save=settingButton('通知設定を保存','',async()=>runDialogAction(save,'保存中…',async()=>{
        const value={notificationMode:mode.value,channelNotifications:Object.fromEntries(selectors.filter(([,select])=>select.value).map(([id,select])=>[id,select.value])),desktopNotifications:desktop.checked};
        const updated=await API.saveCommunityNotificationSettings(c.id,value);
        const normalized={notificationMode:updated.notificationMode==='none'?'none':'mentions',channelNotifications:updated.channelNotifications||{},desktopNotifications:updated.desktopNotifications===true};
        communityNotificationSettingsCache.set(String(c.id),normalized);
        Object.assign(settings,normalized);
        toast('通知設定をアカウントに保存しました。他の端末にも反映されます。');
      }));
      box.append(h('h3',null,'チャンネル別の通知'),overrides,desktopLine,permissionText,row(request,save));
      box.append(h('div','community-settings-note','返信・メンションの設定はサーバー側の通知とWeb Pushにも適用されます。ブラウザ通知の許可状態は端末ごとに必要です。'));
      main.appendChild(box);
    }
    function renderDanger(){
      const box=card('コミュニティの退出','退出すると、このコミュニティのチャンネルが一覧から表示されなくなります。');
      if(c.role!=='owner'||Number(c.members||0)>1){
        const leave=settingButton('このコミュニティを抜ける','danger',async()=>runDialogAction(leave,'退出中…',async()=>{
          if(!await ask('「'+c.name+'」から抜けますか？',false))return;
          await API.leaveCommunity(c.id);close();C.cid=null;C.chid=null;await loadComms();toast('コミュニティを退出しました');
        }));
        box.appendChild(row(leave));
      }else box.append(h('div','community-settings-note','オーナーが1人だけのコミュニティは、先にオーナーの引き継ぎを行ってください。'));
      main.appendChild(box);
      if(c.role==='owner'){
        const del=card('コミュニティを削除','削除するとチャンネルとメッセージがすべて消え、元に戻せません。');
        del.classList.add('community-settings-danger');
        const remove=settingButton('コミュニティを削除','danger',async()=>runDialogAction(remove,'削除中…',async()=>{
          if(!await ask('「'+c.name+'」を削除しますか？チャンネルとメッセージはすべて消えます。',false))return;
          await API.deleteCommunity(c.id);close();C.cid=null;C.chid=null;await loadComms();toast('コミュニティを削除しました');
        }));
        del.appendChild(row(remove));main.appendChild(del);
      }
    }
    function renderSection(key){
      activeSection=key;main.replaceChildren();
      Object.entries(navButtons).forEach(([section,button])=>button.setAttribute('aria-current',String(section===key?'page':'false')));
      const renderer={overview:renderOverview,channels:renderChannels,roles:renderRoles,members:renderMembers,invites:renderInvites,moderation:renderModeration,notifications:renderNotifications,danger:renderDanger}[key]||renderOverview;
      Promise.resolve(renderer()).catch(error=>{console.error('コミュニティ設定の表示に失敗しました',error);main.replaceChildren(h('div','community-settings-note','設定を表示できませんでした。画面を開き直してください。'))});
    }
    renderSection(activeSection);
  });
  $('#workspace-description').textContent='カテゴリ別に整理されたコミュニティ管理画面です。';
}

export function openChSettings(x){
  dlg('#'+x.name+' の設定',(b,close)=>{
    const n=inp(x.name,30),t=inp(x.topic,100,'このチャンネルの話題(任意)');
    const save=bx('保存','',async()=>{
      if(!n.value.trim())return toast('名前を入力してください');
      await runDialogAction(save,'保存中…',async()=>{await API.updateChannel(x.id,{name:n.value.trim(),topic:t.value.trim()});const community=cur();if(community)recordCommunityAudit(community,'チャンネルを更新','#'+n.value.trim(),'channels');close();await loadChs();toast('チャンネル設定を保存しました')});
    });
    const del=bx('チャンネルを削除','danger',async()=>runDialogAction(del,'削除中…',async()=>{
      if(!await ask('#'+x.name+' を削除しますか? メッセージもすべて消えます。',false))return;
      await API.deleteChannel(x.id);const community=cur();if(community)recordCommunityAudit(community,'チャンネルを削除','#'+x.name,'channels');if(String(C.chid)===String(x.id))C.chid=null;close();await loadChs();toast('チャンネルを削除しました');
    }));
    b.append(fld('チャンネル名',n),fld('トピック',t),row(save));
    b.append(sec('危険な操作'),row(del));
  },true);
}

export function openMember(m){
  const c=cur();if(!c)return;
  const self=String(m.id)===String(ME.id),targetRoleName=String(m.role||m.communityRole&&m.communityRole.name||'member'),memberRoleBadge=communityRoleBadgeData(m),memberRoleLabel=memberRoleBadge?memberRoleBadge.label:(RL[m.role]||RL.member);
  dlg(m.name,(b,close)=>{
    const top=h('div','mprof'),tx=h('div'),memberName=h('b',null,m.name);
    if(m.isBot){const badge=h('span','community-bot-badge','BOT');badge.style.marginLeft='7px';memberName.appendChild(badge)}
    tx.append(memberName,h('small',null,m.isBot?'BOT アカウント ・ @'+(m.handle||''):'@'+(m.handle||'')+' ・ '+memberRoleLabel+(m.online?' ・ オンライン':'')));top.append(av(m.name,64,m.avatar),tx);b.appendChild(top);
    const actions=h('div','dcol');
    actions.appendChild(bx('プロフィールを見る','ghost',()=>{close();openUser(m.handle)}));
    if(!self&&!m.isBot){const message=bx('メッセージを送る','ghost',async()=>runDialogAction(message,'開始中…',async()=>{const conversation=await API.createConv(m.handle);close();go('chat');selectConv(conversation)}));actions.appendChild(message)}
    if(!m.isBot&&c.role==='owner'&&!self&&m.role!=='owner'){
      const adminRole=bx(m.role==='admin'?'管理者を解除':'管理者に設定','ghost',async()=>runDialogAction(adminRole,'更新中…',async()=>{await API.setRole(c.id,m.id,m.role==='admin'?'member':'admin');recordCommunityAudit(c,'メンバーの役職を変更',m.name+' → '+RL[m.role==='admin'?'member':'admin']);close();await loadComms();toast('メンバーの役職を更新しました')}));
      const moderatorRole=bx(m.role==='moderator'?'モデレーターを解除':'モデレーターに設定','ghost',async()=>runDialogAction(moderatorRole,'更新中…',async()=>{await API.setRole(c.id,m.id,m.role==='moderator'?'member':'moderator');recordCommunityAudit(c,'メンバーの役職を変更',m.name+' → '+RL[m.role==='moderator'?'member':'moderator']);close();await loadComms();toast('メンバーの役職を更新しました')}));
      actions.append(adminRole,moderatorRole);
      const transfer=bx('オーナーを譲る','ghost',async()=>runDialogAction(transfer,'変更中…',async()=>{if(!await ask(m.name+'さんにオーナーを譲りますか? あなたは管理者になります。',false))return;await API.transferCommunityOwner(c.id,m.id);recordCommunityAudit(c,'オーナーを移譲',m.name);close();await loadComms();toast('オーナーを譲りました')}));actions.appendChild(transfer);
    }
    if(!m.isBot&&!self&&hasCommunityPermission(c,'manageMembers')&&(c.role==='owner'||targetRoleName==='member')){
      const kick=bx('キック（退出させる）','danger',async()=>runDialogAction(kick,'退出中…',async()=>{if(!await ask(m.name+'さんをキックしますか？招待コードで再参加できます。',false))return;await API.kick(c.id,m.id,false);recordCommunityAudit(c,'メンバーをキック',m.name+' @'+m.handle);close();await loadComms();toast('メンバーを退出させました')}));
      const ban=bx('BAN（参加できなくする）','danger',async()=>runDialogAction(ban,'BAN中…',async()=>{if(!await ask(m.name+'さんをBANしますか？解除するまで再参加できません。',false))return;await API.kick(c.id,m.id,true);recordCommunityAudit(c,'メンバーをBAN',m.name+' @'+m.handle);close();await loadComms();toast('メンバーをBANしました')}));
      actions.append(kick,ban);
    }
    b.appendChild(actions);
  });
}
