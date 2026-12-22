/* KURO SNS desktop notifications module. Uses shared runtime state from core.js. */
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

export async function refreshFollowingFeedAfterFollowChange(){
  for(const key of feedViewCache.keys())if(String(key).startsWith('following::'))feedViewCache.delete(key);
  feedFollowingIds=new Set();
  if(feed.tab==='following')await loadFeed(true,{forceFetch:true,preserveScroll:true,silent:true});
}

export async function followAndPush(handle,following,targetUserId){
   await API.follow(handle,following);
   await refreshFollowingFeedAfterFollowChange();
 }

export async function kuroPushAccessToken(){
  if(!supabaseAuth)throw new Error('Supabaseのログイン機能を利用できません。');
  let accessToken='';
  try{
    const result=await supabaseAuth.auth.getSession();
    if(!result.error)accessToken=String(result.data&&result.data.session&&result.data.session.access_token||'');
    else console.warn('KURO push session lookup failed:',result.error);
  }catch(error){console.warn('KURO push session lookup failed:',error)}
  if(!accessToken)accessToken=String(token||'').trim();
  if(!accessToken||accessToken.split('.').length!==3)throw new Error('KUROアカウントでログインしてください。ログイン状態を更新して再試行してください。');
  return accessToken;
}

export async function kuroPushSubscriptionRequest(method,accessToken,details={}){
  const endpoint=String(details.endpoint||details.subscription&&details.subscription.endpoint||'').trim();
  if(!endpoint)throw new Error('通知登録先が見つかりません。');
  const url=method==='DELETE'
    ? KURO_PUSH_SUBSCRIPTIONS_ENDPOINT+'?endpoint=eq.'+encodeURIComponent(endpoint)
    : KURO_PUSH_SUBSCRIPTIONS_ENDPOINT+'?on_conflict=endpoint';
  const headers={
    'Authorization':'Bearer '+accessToken,
    'Accept':'application/json',
    'apikey':String(KURO_CONFIG.supabaseAnonKey||'')
  };
  let body;
  if(method==='POST'){
    if(!details.userId||!details.subscription)throw new Error('通知登録情報が不足しています。');
    headers['Content-Type']='application/json';
    headers['Prefer']='resolution=merge-duplicates,return=minimal';
    body=JSON.stringify({
      user_id:String(details.userId),
      endpoint,
      subscription:details.subscription,
      updated_at:new Date().toISOString()
    });
  }else if(method!=='DELETE'){
    throw new Error('通知登録の操作が正しくありません。');
  }
  const response=await fetch(url,{method,credentials:'omit',cache:'no-store',headers,body});
  const raw=await response.text();
  let data={};try{data=raw?JSON.parse(raw):{}}catch(_){}
  if(!response.ok){
    const message=data.message||data.error_description||data.error&&data.error.message||'通知登録の保存に失敗しました（HTTP '+response.status+'）。';
    throw new Error(message);
  }
  return data;
}

export function sendKuroPushNotificationsFromResponse(response){
  try{
    const list=response&&(response.pushNotifications||response.pushEvents||response.push);
    if(!Array.isArray(list))return;
    list.forEach(event=>{if(event&&typeof event==='object')void sendKuroPushEvent(event).catch(error=>console.warn('KURO push skipped:',error))});
  }catch(error){console.warn('KURO push skipped:',error)}
}

/* sendFailureToastMessage is synchronous and lives in core.js for all features. */

export async function sendKuroPushEvent(event){
  if(!REMOTE)return null;
  const accessToken=await kuroPushAccessToken();
  const payload=event&&typeof event==='object'?{...event}:{};
  if(payload.type==='test')payload.publicKey=payload.publicKey||await kuroPushPublicKey();
  const response=await fetch(KURO_PUSH_FUNCTION_ENDPOINT,{
    method:'POST',credentials:'omit',cache:'no-store',
    headers:{
      'Authorization':'Bearer '+accessToken,
      'Content-Type':'application/json',
      'Accept':'application/json',
      'apikey':String(KURO_CONFIG.supabaseAnonKey||'')
    },
    body:JSON.stringify(payload)
  });
  const raw=await response.text();
  let data={};try{data=raw?JSON.parse(raw):{}}catch(_){}
  if(!response.ok)throw new Error(data.message||data.error&&data.error.message||'プッシュ通知を送信できませんでした（HTTP '+response.status+'）。');
  return data;
}

export function kuroPushDecodeKey(value){
  const base64=String(value||'').replace(/-/g,'+').replace(/_/g,'/');
  const binary=atob(base64+'='.repeat((4-base64.length%4)%4));
  return Uint8Array.from(binary,char=>char.charCodeAt(0));
}

async function waitForKuroPushServiceWorker(registration){
  if(registration&&registration.active&&registration.active.state==='activated')return registration;
  const worker=registration&&(registration.active||registration.installing||registration.waiting);
  if(!worker)throw new Error('プッシュ通知用のService Workerを起動できませんでした。ページを再読み込みしてください。');
  await new Promise((resolve,reject)=>{
    let settled=false;
    const finish=error=>{
      if(settled)return;
      settled=true;
      clearTimeout(timeout);
      worker.removeEventListener('statechange',check);
      if(error)reject(error);else resolve();
    };
    const check=()=>{
      if(registration.active&&registration.active.state==='activated')finish();
      else if(worker.state==='redundant')finish(new Error('プッシュ通知用のService Workerを起動できませんでした。ページを再読み込みしてください。'));
    };
    const timeout=setTimeout(()=>finish(new Error('プッシュ通知用のService Workerの起動がタイムアウトしました。再読み込みしてお試しください。')),15000);
    worker.addEventListener('statechange',check);
    check();
  });
  return registration;
}

export async function enableKuroPush(){
  const button=$('#kuro-push-enable'),settingsButton=$('#settings-push-enable'),status=$('#kuro-push-status');
  if(button)button.disabled=true;
  if(settingsButton)settingsButton.disabled=true;
  try{
    if(!REMOTE||!supabaseAuth)throw new Error('ログイン後に設定してください。');
    if(!('serviceWorker'in navigator)||!('PushManager'in window)||!('Notification'in window))throw new Error('このブラウザはプッシュ通知に対応していません。');
    let permission=Notification.permission;
    if(permission==='default')permission=await Notification.requestPermission();
    if(permission==='denied')throw new Error('通知がブロックされています。ブラウザのサイト設定から許可してください。');
    if(permission!=='granted')throw new Error('ブラウザの通知を許可してください。');
    const accessToken=await kuroPushAccessToken();
    const authResult=await supabaseAuth.auth.getUser(accessToken);
    const userId=authResult&&authResult.data&&authResult.data.user&&authResult.data.user.id;
    if(authResult.error||!userId)throw new Error('ログイン状態を確認できません。再ログインしてからお試しください。');
    const registration=await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});
    await waitForKuroPushServiceWorker(registration);
    const publicKey=await kuroPushPublicKey();
    let subscription=await registration.pushManager.getSubscription();
    if(subscription&&!kuroPushSubscriptionUsesPublicKey(subscription,publicKey)){
      await kuroPushSubscriptionRequest('DELETE',accessToken,{endpoint:subscription.endpoint});
      await subscription.unsubscribe();
      subscription=null;
    }
    if(!subscription){
      subscription=await registration.pushManager.subscribe({
        userVisibleOnly:true,
        applicationServerKey:kuroPushDecodeKey(publicKey)
      });
    }
    await kuroPushSubscriptionRequest('POST',accessToken,{
      userId,
      endpoint:subscription.endpoint,
      subscription:{...subscription.toJSON(),origin:window.location.origin}
    });
    if(status)status.textContent='この端末のプッシュ通知は有効です';
    toast('プッシュ通知を有効にしました');
  }catch(error){
    console.error('KURO push enable failed:',error);
    toast(error.message||'プッシュ通知を有効にできませんでした');
  }finally{
    if(button)button.disabled=false;
    if(settingsButton)settingsButton.disabled=false;
    await refreshKuroPushStatus();
  }
}

export async function disableKuroPush(){
  const button=$('#kuro-push-disable');
  if(button)button.disabled=true;
  try{
    const registration=await navigator.serviceWorker.getRegistration('/');
    const subscription=registration&&registration.pushManager?await registration.pushManager.getSubscription():null;
    if(subscription){
      const accessToken=await kuroPushAccessToken();
      await kuroPushSubscriptionRequest('DELETE',accessToken,{endpoint:subscription.endpoint});
      await subscription.unsubscribe();
    }
    toast('この端末のプッシュ通知を無効にしました');
  }catch(error){
    console.error('KURO push disable failed:',error);
    toast(error.message||'通知を無効にできませんでした');
  }finally{
    await refreshKuroPushStatus();
  }
}

export async function testKuroPush(){
  const button=$('#kuro-push-test');
  if(button)button.disabled=true;
  try{
    const result=await sendKuroPushEvent({type:'test'});
    const sent=Number(result&&result.sent)||0;
    const registered=Number(result&&result.registered)||0;
    const failureCodes=Array.isArray(result&&result.failures)
      ? [...new Set(result.failures.map(item=>Number(item&&item.statusCode)||0).filter(Boolean))]
      : [];
    console.info('KURO push test result',{sent,registered,failures:Number(result&&result.failures&&result.failures.length)||0,failureStatusCodes:failureCodes,skipped:result&&result.skipped||null});
    if(sent>0)toast('テスト通知を送信しました（'+sent+'/'+registered+'台）');
    else if(registered>0)toast('通知先は登録済みですが送信できませんでした'+(failureCodes.length?'（HTTP '+failureCodes.join(', ')+ '）':'。'));
    else toast('通知先が見つかりません。通知を利用する端末で再登録してください。');
  }catch(error){
    console.error('KURO push test failed:',error);
    toast(error.message||'テスト通知を送信できませんでした');
  }finally{
    await refreshKuroPushStatus();
  }
}

export function getNotificationKind(notification){
  const kind=String(notification.kind||notification.type||notification.event||'').toLowerCase();
  const text=String(notification.text||'').toLowerCase();
  if(kind==='moderation'||notification.moderation===true)return 'moderation';
  if(kind.includes('follow')||text.includes('フォロー'))return 'follow';
  if(kind.includes('mention')||text.includes('メンション'))return 'mention';
  if(kind.includes('reply')||text.includes('返信'))return 'reply';
  if(kind.includes('like')||text.includes('いいね'))return 'like';
  if(kind==='dm'||kind.includes('message')||text.includes('メッセージ'))return 'dm';
  if(kind.includes('community')||kind.includes('channel')||text.includes('コミュニティ'))return 'community';
  return 'other';
}

export async function markNotificationRead(notification,readButton=null){
  if(!notification||notification.read||notification.readPending)return false;
  const notificationId=String(notification.id||'');
  if(!notificationId)throw new Error('通知IDがありません。通知を再読み込みしてください。');
  notification.readPending=true;
  if(readButton){
    readButton.disabled=true;
    readButton.setAttribute('aria-busy','true');
    readButton.textContent='処理中…';
  }
  try{
    if(typeof API.readNotif!=='function')throw new Error('個別の既読APIが利用できません。ページを再読み込みしてください。');
    const groupedIds=[...new Set((Array.isArray(notification.notificationIds)&&notification.notificationIds.length?notification.notificationIds:[notificationId]).map(String).filter(Boolean))];
    if(groupedIds.length>1&&typeof API.readNotifs==='function'){
      for(let offset=0;offset<groupedIds.length;offset+=200)await API.readNotifs(groupedIds.slice(offset,offset+200));
    }else await API.readNotif(notificationId);
    const readAt=new Date().toISOString(),readIds=new Set(groupedIds);
    const applyReadState=items=>(Array.isArray(items)?items:[]).forEach(item=>{
      if(item&&readIds.has(String(item.id))){
        item.read=true;
        item.read_at=item.read_at||readAt;
        item.readPending=false;
      }
    });
    // Update the raw page cache as well as the aggregate row. Otherwise
    // loadNotifs can rebuild an unread aggregate from stale source objects.
    const notificationBox=$('#nlist');
    applyReadState(notificationBox&&notificationBox._items);
    applyReadState(badgeNotificationCache);
    if(typeof notificationItemsById!=='undefined'&&notificationItemsById instanceof Map){
      applyReadState(Array.from(notificationItemsById.values()));
    }
    notification.read=true;
    await Promise.all([loadNotifs({preserveScroll:true}),badges(true)]);
    return true;
  }catch(error){
    console.error('個別通知の既読更新に失敗しました',{notificationId,error});
    toast(error.message||'通知を既読にできませんでした');
    return false;
  }finally{
    notification.readPending=false;
    if(readButton&&readButton.isConnected){
      readButton.disabled=false;
      readButton.removeAttribute('aria-busy');
      if(!notification.read)readButton.textContent='既読';
    }
  }
}

export function chatNotificationDetails(item){
  const raw=item&&(item.notification_details??item.notificationDetails??item.details??item.payload);
  if(raw&&typeof raw==='object'&&!Array.isArray(raw))return raw;
  if(typeof raw==='string'){try{const parsed=JSON.parse(raw);return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:{}}catch(_){}}
  return {};
}

export function notificationHasScopeId(item,details,keys,id){
  const target=String(id||'');
  return !!target&&[item,details].some(source=>keys.some(key=>source&&source[key]!=null&&String(source[key])===target));
}

export function notificationBelongsToChat(item,scope){
  if(!item||!scope)return false;
  const details=chatNotificationDetails(item);
  if(scope.kind==='direct'){
    return notificationHasScopeId(item,details,['conversation_id','conversationId','conversationID','chat_id','chatId'],scope.id);
  }
  if(scope.kind==='group'){
    return notificationHasScopeId(item,details,['group_id','groupId','groupID','conversation_id','conversationId','conversationID'],scope.id);
  }
  if(scope.kind==='community'){
    const channelKeys=['channel_id','channelId','community_channel_id','communityChannelId'];
    if(notificationHasScopeId(item,details,channelKeys,scope.id))return true;
    const hasChannel=[item,details].some(source=>channelKeys.some(key=>source&&source[key]!=null&&String(source[key])!==''));
    if(hasChannel)return false;
    const messageId=String(item.message_id||item.messageId||details.message_id||details.messageId||'');
    const visibleMessage=!!messageId&&Array.isArray(communityMessagesCache)&&communityMessagesCache.some(message=>String(message&&message.id||'')===messageId);
    return visibleMessage&&notificationHasScopeId(item,details,['community_id','communityId'],scope.communityId);
  }
  return false;
}

export async function markChatNotificationsRead(scope,forceRefresh=false){
  const kind=String(scope&&scope.kind||''),id=String(scope&&scope.id||'');
  if(!id||!['direct','group','community'].includes(kind))return 0;
  const markRead=kind==='community'?API.markChannelNotificationsRead:API.markConversationNotificationsRead;
  if(typeof markRead!=='function')return 0;
  if(kind==='community'){
    if(!$('#view-community').classList.contains('active')||String(C.chid||'')!==id)return 0;
  }else if(!$('#view-chat').classList.contains('active')||!$('#view-chat').classList.contains('convopen')||!conv||String(conv.id)!==id)return 0;
  const key=kind+':'+id;
  if(chatNotificationReadJobs.has(key))return chatNotificationReadJobs.get(key);
  const job=(async()=>{
    try{
      // Read by the server-side conversation/channel scope, not only the first
      // page of the user's notification list.
      const result=await markRead(id);
      const updatedCount=Math.max(0,Number(result&&result.updated)||0);
      const readAt=new Date().toISOString();
      const apply=items=>(Array.isArray(items)?items:[]).forEach(item=>{
        if(item&&!item.read&&notificationBelongsToChat(item,{...scope,kind,id})){
          item.read=true;
          item.read_at=item.read_at||readAt;
          item.readPending=false;
        }
      });
      apply(badgeNotificationCache);
      const notificationBox=$('#nlist');
      apply(notificationBox&&notificationBox._items);
      if(typeof notificationItemsById!=='undefined'&&notificationItemsById instanceof Map){
        apply(Array.from(notificationItemsById.values()));
      }
      chatNotificationSnapshotAt=Date.now();
      updateLocalBadges();
      // Reconcile the badge with the server's authoritative unread count.
      await badges(true);
      return updatedCount;
    }catch(error){
      console.warn('チャット閲覧時の通知既読更新に失敗しました',{kind,id,error});
      return 0;
    }
  })().catch(error=>{console.warn('チャット通知の既読確認に失敗しました',{kind,id,error});return 0});
  chatNotificationReadJobs.set(key,job);
  try{return await job}finally{if(chatNotificationReadJobs.get(key)===job)chatNotificationReadJobs.delete(key)}
}
export function scheduleChatNotificationAutoRead(scope){
  const kind=String(scope&&scope.kind||''),id=String(scope&&scope.id||'');
  if(!id)return;
  const key=kind+':'+id,previous=chatNotificationReadTimers.get(key);
  if(previous)clearTimeout(previous);
  const timer=setTimeout(()=>{
    chatNotificationReadTimers.delete(key);
    chatNotificationSnapshotAt=0;
    badgeUpdatedAt=0;
    markChatNotificationsRead(scope,true).catch(error=>console.warn('新着チャット通知の既読更新に失敗しました',error));
  },250);
  chatNotificationReadTimers.set(key,timer);
}

export function scheduleChatReadStateRefresh(conversationId){
 const key=String(conversationId||'');if(!key||!REMOTE)return;
 if(chatReadRefreshTimer)clearTimeout(chatReadRefreshTimer);
 chatReadRefreshTimer=setTimeout(()=>{
  chatReadRefreshTimer=null;
  if(!conv||String(conv.id)!==key||!$('#view-chat').classList.contains('active')||!$('#view-chat').classList.contains('convopen'))return;
  const needsRefresh=chatMessagesCache.some(message=>{
   if(!message||!message.mine||message.delivery==='sending'||message.delivery==='failed')return false;
   return conv.group?!(Number(message.readTotal)>0&&Number(message.readCount)>=Number(message.readTotal)):!(message.readAt||message.read_at||message.status==='read');
  });
  if(needsRefresh)loadMsgs({silent:true,preserveScroll:true}).catch(error=>console.warn('既読状態の再取得に失敗しました',error));
 },700);
}

export function scheduleCommunityReadStateRefresh(channelId){
 const key=String(channelId||'');if(!key||!REMOTE)return;
 if(communityReadRefreshTimer)clearTimeout(communityReadRefreshTimer);
 communityReadRefreshTimer=setTimeout(()=>{
  communityReadRefreshTimer=null;
  if(!$('#view-community').classList.contains('active')||String(C.chid||'')!==key)return;
  const needsRefresh=communityMessagesCache.some(message=>message&&message.mine&&message.delivery!=='sending'&&message.delivery!=='failed'&&Number(message.readTotal)>0&&Number(message.readCount)<Number(message.readTotal));
  if(needsRefresh)loadChMsgs({silent:true,preserveScroll:true}).catch(error=>console.warn('コミュニティ既読状態の再取得に失敗しました',error));
 },700);
}

export function scheduleChatReadReceipt(conversationId,messageTimestamp){
 const key=String(conversationId||'');if(!key||!REMOTE||typeof API.markRead!=='function')return;
 const previous=chatReadReceiptTimers.get(key);
 if(previous)clearTimeout(previous.timer);
 const latestTime=Math.max(Number(previous&&previous.latestTime)||0,Number(messageTimestamp)||Date.parse(messageTimestamp||'')||0);
 const timer=setTimeout(async()=>{
  const entry=chatReadReceiptTimers.get(key);if(!entry||entry.timer!==timer)return;
  chatReadReceiptTimers.delete(key);
  if(!$('#view-chat').classList.contains('active')||!$('#view-chat').classList.contains('convopen')||!conv||String(conv.id)!==key)return;
  if(latestTime&&Number(conv.lastReadAt||0)>=latestTime)return;
  try{
   const result=await API.markRead(key),readAt=Number(result&&result.readAt)||Date.now();
   if(conv&&String(conv.id)===key){conv.lastReadAt=Math.max(Number(conv.lastReadAt)||0,readAt);updateConversationUnreadState(key,0);}
  }catch(error){console.warn('受信メッセージの既読更新に失敗しました',error)}
 },180);
 chatReadReceiptTimers.set(key,{timer,latestTime});
}

export function scheduleCommunityReadReceipt(channelId,messageTimestamp){
 const key=String(channelId||'');if(!key||!REMOTE||typeof API.markChannelRead!=='function')return;
 const previous=communityReadReceiptTimers.get(key);
 if(previous)clearTimeout(previous.timer);
 const latestTime=Math.max(Number(previous&&previous.latestTime)||0,Number(messageTimestamp)||Date.parse(messageTimestamp||'')||0);
 const timer=setTimeout(async()=>{
  const entry=communityReadReceiptTimers.get(key);if(!entry||entry.timer!==timer)return;
  communityReadReceiptTimers.delete(key);
  if(!$('#view-community').classList.contains('active')||String(C.chid||'')!==key)return;
  const channel=(C.chs||[]).find(item=>String(item.id)===key);
  if(latestTime&&Number(channel&&channel.lastReadAt||0)>=latestTime)return;
  try{
   const result=await API.markChannelRead(key),readAt=Number(result&&result.lastReadAt)||Date.now();
   if(channel){channel.lastReadAt=Math.max(Number(channel.lastReadAt)||0,readAt);channel.unread=0;}
   const muteButton=$('#comm-notif-mute');if(muteButton&&channel)updateCommunityNotificationButton(muteButton,channel);
  }catch(error){console.warn('コミュニティの既読更新に失敗しました',error)}
 },180);
 communityReadReceiptTimers.set(key,{timer,latestTime});
}

function aggregatePostLikeNotifications(items){
  const groups=new Map(),result=[];
  (Array.isArray(items)?items:[]).forEach(item=>{
    const isPostLike=getNotificationKind(item)==='like'&&item&&item.postId&&!item.commentId&&!item.storyId&&!item.conversationId&&!item.messageId;
    if(!isPostLike){result.push(item);return}
    const key=String(item.postId),existing=groups.get(key);
    if(!existing){const grouped={...item,notificationIds:[String(item.id)],actors:[{id:String(item.actorId||item.actorHandle||item.id),name:String(item.actorName||'ユーザー'),handle:String(item.actorHandle||''),avatar:String(item.actorAvatar||'')}],actorCount:1};groups.set(key,grouped);result.push(grouped);return}
    if(item.id&&!existing.notificationIds.includes(String(item.id)))existing.notificationIds.push(String(item.id));
    const actorKey=String(item.actorId||item.actorHandle||item.id||'');
    if(!existing.actors.some(actor=>actor.id===actorKey))existing.actors.push({id:actorKey,name:String(item.actorName||'ユーザー'),handle:String(item.actorHandle||''),avatar:String(item.actorAvatar||'')});
    const currentTime=Date.parse(existing.ts)||Number(existing.ts)||0,newTime=Date.parse(item.ts)||Number(item.ts)||0;
    if(newTime>currentTime){existing.ts=item.ts;existing.id=item.id;existing.actorId=item.actorId;existing.actorName=item.actorName;existing.actorHandle=item.actorHandle;existing.actorAvatar=item.actorAvatar;existing.actorBio=item.actorBio}
    existing.read=existing.read&&!!item.read;
    existing.actorCount=existing.actors.length;
    const names=existing.actors.slice(0,2).map(actor=>actor.name),extra=Math.max(0,existing.actorCount-names.length);
    existing.text=names.join('さん、')+'さん'+(extra?'、ほか'+extra+'人':'')+'があなたの投稿にいいねしました';
  });
  return result.sort((a,b)=>(Date.parse(b.ts)||Number(b.ts)||0)-(Date.parse(a.ts)||Number(a.ts)||0));
}

export async function loadNotifs(options={}){
  const preserveScroll=options.preserveScroll===true,olderPage=options.older===true,box=$('#nlist'),oldScrollTop=box.scrollTop;
  if(olderPage&&(!box._next||box._olderBusy))return;
  if(olderPage)box._olderBusy=true;
  const requestId=++notificationLoadRequestId;
  const cachedPage=!olderPage&&options.forceFetch!==true&&Array.isArray(box._items)&&Date.now()-Number(box._loadedAt||0)<15000;
  try{
    const [response,preferences]=await Promise.all([
      cachedPage?Promise.resolve({items:box._items,next:box._next}):(REMOTE&&typeof API.notifsPage==='function'?API.notifsPage(olderPage?box._next:null):API.notifs()),
      REMOTE?Promise.resolve({}):API.prototypeData()
    ]);
    if(requestId!==notificationLoadRequestId||!$('#view-notif').classList.contains('active'))return;
    const pageItems=Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[]);
    if(olderPage){
      const merged=new Map((Array.isArray(box._items)?box._items:[]).map(item=>[String(item.id),item]));
      pageItems.forEach(item=>{if(item&&item.id)merged.set(String(item.id),item)});
      box._items=[...merged.values()];
    }else{
      box._items=pageItems.slice();
      box._next=response&&response.next||null;
      box._loadedAt=Date.now();
    }
    if(olderPage)box._next=response&&response.next||null;
    const list=Array.isArray(box._items)?box._items:[];
    box.replaceChildren();
    const prefs=preferences.notificationPrefs||{},muted=(preferences.mutedWords||[]).map(word=>String(word).trim().toLowerCase()).filter(Boolean);
    const allowed=list.filter(notification=>{
      const kind=getNotificationKind(notification);
      if(kind==='moderation')return true;
      const prefKey=kind==='other'?null:kind;
      if(prefKey&&prefs[prefKey]===false)return false;
      return !muted.some(word=>String(notification.text||'').toLowerCase().includes(word));
    });
    const displayItems=aggregatePostLikeNotifications(allowed);
    const visible=notificationFilter==='unread'?displayItems.filter(n=>!n.read):notificationFilter==='all'?displayItems:displayItems.filter(n=>getNotificationKind(n)===notificationFilter);
    const filters=$('#notif-filters');filters.innerHTML='';
    NOTIFICATION_FILTERS.forEach(([value,label])=>{
      const count=value==='all'?displayItems.length:value==='unread'?displayItems.filter(n=>!n.read).length:displayItems.filter(n=>getNotificationKind(n)===value).length;
      const button=h('button','notif-filter',label+' '+count);button.type='button';button.setAttribute('role','tab');button.setAttribute('aria-selected',String(notificationFilter===value));button.tabIndex=notificationFilter===value?0:-1;
      button.onclick=()=>{notificationFilter=value;loadNotifs()};filters.appendChild(button);
    });
    $('#readall').disabled=!allowed.some(n=>!n.read);
    notificationItemsById=new Map();
    displayItems.forEach(item=>(Array.isArray(item.notificationIds)&&item.notificationIds.length?item.notificationIds:[item.id]).forEach(id=>{if(id!=null)notificationItemsById.set(String(id),item)}));
    visible.forEach(notification=>{
      const kind=getNotificationKind(notification),entry=h('div','notif'+(notification.read?'':' unread')+(kind==='follow'?' notif-follow':''));
      entry.dataset.notificationId=String(notification.id||'');
      const avatar=createNotificationAvatar(notification,kind);
      const main=h('div','notif-main');main.append(h('span',null,notification.text||'通知'),h('small',null,ago(notification.ts)));
      const label=NOTIFICATION_FILTERS.find(item=>item[0]===kind)?.[1]||'その他';main.appendChild(h('small','notif-kind-label',label+'通知'));
      main.dataset.notificationOpen=String(notification.id||'');
      const actions=h('div','notif-actions');
      if(!notification.read){
        const read=h('button','notif-read','既読');read.type='button';read.dataset.notificationRead=String(notification.id||'');read.disabled=!notification.id;actions.appendChild(read);
      }else actions.appendChild(h('span','caption','既読'));
      entry.append(avatar,main,actions);if(!notification.read)entry.appendChild(h('span','notif-unread-dot'));
      box.appendChild(entry);
    });
    if(!visible.length){
      const message=notificationFilter==='unread'?'未読の通知はありません':allowed.length?'この分類の通知はありません':'通知はありません。通知設定やミュートワードを確認できます。';
      box.appendChild(h('div','hint',message));
    }
    if(box._next){
      const older=h('button','community-history-more','過去の通知を読み込む');older.type='button';older.onclick=()=>loadNotifs({older:true,preserveScroll:true});box.appendChild(older);observeKuroPagination(older,box,'bottom',()=>older.click());
    }
    if(preserveScroll)box.scrollTop=oldScrollTop;
  }catch(error){
    if(requestId===notificationLoadRequestId){console.warn('通知の読み込みに失敗しました',error);if(!options.silent&&!olderPage)box.replaceChildren(h('div','hint','通知を読み込めませんでした。再度お試しください'))}
  }finally{if(olderPage)box._olderBusy=false}
}

export async function openNotificationConversation(notification){
  const conversationId=String(notification&&notification.conversationId||'');
  if(!conversationId)throw new Error('通知のトークIDがありません。');
  const response=await API.convs();
  const conversations=Array.isArray(response)?response:(Array.isArray(response&&response.items)?response.items:[]);
  const target=conversations.find(item=>String(item.id)===String(notification.conversationId));
  if(target)await selectConv(target);
  else throw new Error('通知のトークが見つかりませんでした。トーク一覧を更新してください。');
  return true;
}
