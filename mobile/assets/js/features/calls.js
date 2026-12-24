/* KURO SNS mobile calls module. Uses shared runtime state from core.js. */
let kuroScreenShareClient=null,kuroScreenShareTrack=null,kuroScreenShareUid='',kuroScreenShareCallId='',kuroScreenShareStarting=false;
const kuroCallScreenShares=new Map(),kuroCallScreenShareUids=new Set();
export function playKuroCallTone(frequency,duration=.22,volume=.032,shape='sine'){
 const context=unlockKuroCallAudio();if(!context||context.state!=='running')return;
 try{
  const now=context.currentTime,osc=context.createOscillator(),harmonic=context.createOscillator(),filter=context.createBiquadFilter(),gain=context.createGain();
  osc.type=shape;osc.frequency.setValueAtTime(frequency*1.035,now);osc.frequency.exponentialRampToValueAtTime(frequency,now+Math.min(.16,duration*.65));
  harmonic.type='sine';harmonic.frequency.setValueAtTime(frequency*2.01,now);
  filter.type='lowpass';filter.frequency.setValueAtTime(3600,now);filter.frequency.exponentialRampToValueAtTime(1500,now+duration);
  gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(Math.max(.0002,volume),now+.018);gain.gain.exponentialRampToValueAtTime(.0001,now+duration);
  osc.connect(filter);harmonic.connect(filter);filter.connect(gain);gain.connect(context.destination);
  for(const node of [osc,harmonic]){kuroCallToneNodes.add(node);node.onended=()=>{kuroCallToneNodes.delete(node);try{node.disconnect()}catch(_){}};node.start(now);node.stop(now+duration+.025)}
 }catch(error){console.warn('KURO call tone failed:',error)}
}

export function clearKuroCallToneTimeouts(){kuroCallToneTimeouts.forEach(id=>clearTimeout(id));kuroCallToneTimeouts=[]}

export function stopKuroCallTone(){if(kuroCallToneTimer){clearInterval(kuroCallToneTimer);kuroCallToneTimer=null}clearKuroCallToneTimeouts();for(const node of kuroCallToneNodes){try{node.stop()}catch(_){}}kuroCallToneNodes.clear()}

export function scheduleKuroCallNotes(notes){notes.forEach(([frequency,delay,duration,volume,shape])=>kuroCallToneTimeouts.push(setTimeout(()=>playKuroCallTone(frequency,duration,volume,shape),delay)))}

export function playKuroCallTonePattern(kind){
 if(kind==='incoming')scheduleKuroCallNotes([[660,0,.18,.025,'triangle'],[990,115,.22,.026,'sine'],[1320,255,.32,.024,'triangle']]);
 else scheduleKuroCallNotes([[440,0,.26,.021,'sine'],[660,190,.26,.022,'triangle'],[880,380,.38,.021,'sine']]);
}

export function startKuroCallTone(kind){stopKuroCallTone();const context=unlockKuroCallAudio();const run=()=>{if(kuroCall)playKuroCallTonePattern(kind)};if(context?.state==='running')run();else if(context)context.resume().then(run).catch(()=>{});kuroCallToneTimer=setInterval(run,kind==='incoming'?3000:4600)}

export function playKuroCallCue(kind){
 stopKuroCallTone();const context=unlockKuroCallAudio();
 const patterns={
  connected:[[784,0,.12,.032,'triangle'],[1175,105,.15,.03,'sine'],[1568,230,.2,.026,'triangle']],
  ended:[[1046,0,.12,.026,'sine'],[784,125,.16,.024,'triangle'],[523,285,.22,.022,'sine']],
  joined:[[880,0,.1,.02,'triangle'],[1320,100,.14,.022,'sine']],
  left:[[740,0,.11,.019,'sine'],[494,120,.16,.018,'triangle']],
  micOn:[[1046,0,.08,.018,'triangle'],[1397,75,.1,.02,'sine']],
  micOff:[[880,0,.08,.018,'sine'],[659,75,.1,.018,'triangle']]
 };
 const run=()=>scheduleKuroCallNotes(patterns[kind]||[]);
 if(context?.state==='running')run();else if(context)context.resume().then(run).catch(()=>{});
}

export function formatKuroCallTime(milliseconds){const seconds=Math.max(0,Math.floor(milliseconds/1000));return String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0')}

export function updateKuroCallClock(){const clock=$('#kuroCallClock'),miniClock=$('#kuroCallMiniClock');let label='';if(kuroCallClockMode==='waiting')label=(kuroCallUiState==='incoming'?'着信中 ':'応答待ち ')+formatKuroCallTime(Date.now()-(kuroCallWaitStartedAt||Date.now()));else if(kuroCallClockMode==='connecting')label='接続中…';else if(kuroCallClockMode==='connected')label='通話時間 '+formatKuroCallTime(Date.now()-(kuroCallStartedAt||Date.now()));if(clock)clock.textContent=label;if(miniClock)miniClock.textContent=label}

export function startKuroCallClock(mode){if(kuroCallClockTimer){clearInterval(kuroCallClockTimer);kuroCallClockTimer=null}kuroCallClockMode=mode;if(mode==='waiting')kuroCallWaitStartedAt=Date.now();if(mode==='connected')kuroCallStartedAt=Date.now();updateKuroCallClock();if(mode==='waiting'||mode==='connected')kuroCallClockTimer=setInterval(updateKuroCallClock,1000)}

export function markKuroCallConnected(){clearKuroCallRingTimeout();stopKuroCallTone();kuroCallUiState='connected';startKuroCallClock('connected');if($('#kuroCallOverlay'))$('#kuroCallOverlay').dataset.state='connected';playKuroCallCue('connected');updateKuroCallVisualMode();updateKuroCallStatus('通話に接続しました');syncKuroCallSettingsPanel()}

export function loadKuroAgoraSdk(){
 if(window.AgoraRTC)return Promise.resolve(window.AgoraRTC);
 if(kuroAgoraSdkPromise)return kuroAgoraSdkPromise;
 kuroAgoraSdkPromise=new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  script.src='https://download.agora.io/sdk/release/AgoraRTC_N-4.24.0.js';
  script.async=true;script.onload=()=>window.AgoraRTC?resolve(window.AgoraRTC):reject(new Error('Agora SDKを読み込めませんでした'));
  script.onerror=()=>reject(new Error('Agora SDKの読み込みに失敗しました'));
  document.head.appendChild(script);
 });
 return kuroAgoraSdkPromise.catch(error=>{kuroAgoraSdkPromise=null;throw error});
}

export function kuroCallPayload(signalType){
 return {signalType,conversationType:kuroCall.conversationType,conversationId:kuroCall.conversationId,callId:kuroCall.callId,mode:kuroCall.mode};
}

export function clearKuroCallPushNotification(callId){
 if(!callId||!('serviceWorker'in navigator))return;
 navigator.serviceWorker.getRegistration('/').then(registration=>
  registration&&registration.getNotifications?registration.getNotifications({tag:'kuro-call-'+String(callId)}):[]
 ).then(notifications=>(notifications||[]).forEach(notification=>notification.close()))
  .catch(error=>console.warn('Call notification cleanup failed:',error));
}

export function restoreKuroCallFromPush(){
 const params=new URLSearchParams(window.location.search);
 const callId=String(params.get('call')||''),conversationType=String(params.get('conversationType')||''),conversationId=String(params.get('conversationId')||'');
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
 if(!ME||kuroCall||!uuid.test(callId)||!uuid.test(conversationId)||!['dm','group'].includes(conversationType))return;
 const fromName=String(params.get('fromName')||'KURO SNSユーザー').slice(0,60);
 kuroCall={callId,conversationType,conversationId,conversationName:fromName,fromName,fromAvatar:String(params.get('fromAvatar')||''),fromAgoraUid:String(params.get('fromAgoraUid')||''),mode:params.get('mode')==='video'?'video':'audio',initiator:false,remoteProfiles:{}};
 rememberKuroCallParticipant({fromUserId:'',fromName,fromAvatar:kuroCall.fromAvatar,fromAgoraUid:kuroCall.fromAgoraUid,signalType:'invite'});renderKuroCallUi('incoming');
 clearKuroCallPushNotification(callId);
 ['call','conversationType','conversationId','fromName','fromAvatar','fromAgoraUid','mode'].forEach(key=>params.delete(key));
 const query=params.toString();
 history.replaceState(history.state,'',window.location.pathname+(query?'?'+query:'')+window.location.hash);
}

export function syncKuroCallMiniBar(){
 const overlay=$('#kuroCallOverlay'),mini=$('#kuroCallMiniBar');
 if(!overlay||!mini)return;
 const active=!!kuroCall,incoming=kuroCallUiState==='incoming';
 const title=active?(incoming?'着信：'+(kuroCall.fromName||'KURO SNSユーザー'):'通話：'+(kuroCall.conversationName||'トーク')):'KURO SNS 通話';
 const status=$('#kuroCallStatus')?.textContent||'通話中';
 $('#kuroCallMiniTitle').textContent=title;
 $('#kuroCallMiniStatus').textContent=status;
 $('#kuroCallMiniClock').textContent=$('#kuroCallClock')?.textContent||'';
 const mic=$('#kuroCallMiniMic');
 mic.disabled=!kuroLocalAudio||incoming;
 const mainMic=$('#kuroCallMic');if(mainMic)mainMic.disabled=!kuroLocalAudio||incoming;
 mic.textContent=!kuroLocalAudio?'マイク準備中':kuroMicEnabled?'マイクをOFF':'マイクをON';
 const camera=$('#kuroCallMiniCamera');
 camera.hidden=!active||incoming;
 camera.disabled=!kuroAgoraClient||kuroCallUiState!=='connected'||incoming;
 camera.textContent=kuroLocalVideo&&kuroCameraEnabled?'カメラをOFF':'カメラをON';
 const mainCamera=$('#kuroCallCamera');
 if(mainCamera){mainCamera.hidden=incoming;mainCamera.disabled=!kuroAgoraClient||kuroCallUiState!=='connected'||incoming;mainCamera.textContent=kuroLocalVideo&&kuroCameraEnabled?'カメラをOFF':'カメラをON';}
 syncKuroCallScreenShareUi();
 $('#kuroCallMiniRestore').disabled=!active;
 $('#kuroCallMinimize').hidden=incoming||!active;
 mini.hidden=!active||!kuroCallMinimized;
 overlay.hidden=!active||kuroCallMinimized;
 overlay.setAttribute('aria-modal',String(active&&!kuroCallMinimized));
}

export function setKuroCallMinimized(minimized){
 if(!kuroCall)return;
 if(minimized&&kuroCallUiState==='incoming')return;
 kuroCallMinimized=!!minimized;
 syncKuroCallMiniBar();
}

export function updateKuroCallStatus(message){
 const status=$('#kuroCallStatus');
 if(status)status.textContent=message;
 syncKuroCallMiniBar();
}

export function renderKuroCallUi(state){
 const overlay=$('#kuroCallOverlay');if(!overlay)return;
 // The caller must never receive the callee-only answer/reject interface.
 const incoming=state==='incoming'&&kuroCall?.initiator!==true;
 const viewState=state==='incoming'&&kuroCall?.initiator===true?'outgoing':state;
 kuroCallUiState=viewState;kuroCallMinimized=false;
 const incomingPanel=$('#kuroCallIncoming'),acceptButton=$('#kuroCallAccept'),rejectButton=$('#kuroCallReject');
 if(incoming){scheduleKuroCallRingTimeout();if(acceptButton)acceptButton.disabled=false;if(rejectButton)rejectButton.disabled=false}
 else{clearKuroCallRingTimeout();if(acceptButton)acceptButton.disabled=true;if(rejectButton)rejectButton.disabled=true}
 if(incomingPanel){incomingPanel.hidden=!incoming;incomingPanel.inert=!incoming;incomingPanel.setAttribute('aria-hidden',String(!incoming))}
 overlay.dataset.mode=kuroCall.mode==='video'?'video':'audio';overlay.dataset.state=viewState;overlay.dataset.callRole=kuroCall?.initiator===true?'caller':'callee';
 overlay.dataset.panel='none';overlay.dataset.layout='grid';
 kuroCallMeetingChatLoadedFor='';kuroCallMeetingChatItems=[];kuroCallMeetingChatRequest++;
 syncKuroCallMeetingPanels('none');syncKuroCallSettingsPanel();
 $('#kuroCallMic').setAttribute('aria-pressed','false');$('#kuroCallCamera').setAttribute('aria-pressed','false');
 overlay.hidden=false;
 if(incoming||viewState==='outgoing'){startKuroCallClock('waiting');startKuroCallTone(incoming?'incoming':'outgoing')}
 else{stopKuroCallTone();startKuroCallClock('connecting')}
 $('#kuroCallTitle').textContent=incoming?'着信：'+(kuroCall.fromName||kuroCall.conversationName||'KURO SNSユーザー'):'通話：'+(kuroCall.conversationName||'トーク');
 $('#kuroCallStatus').textContent=incoming?(kuroCall.mode==='video'?'ビデオ通話の着信があります':'音声通話の着信があります'):viewState==='outgoing'?'相手の応答を待っています…':viewState==='connecting'?'通話に接続しています…':'通話中';
 $('#kuroCallControls').hidden=incoming;
 $('#kuroCallMic').hidden=incoming;$('#kuroCallCamera').hidden=incoming;
 $('#kuroCallVideos').replaceChildren();$('#kuroCallScreenShares')?.replaceChildren();kuroCallScreenShares.clear();kuroCallScreenShareUids.clear();syncKuroCallHeaderAvatar();syncKuroCallScreenShareUi();
 if(incoming){
  const peer=kuroCall.peer||{name:kuroCall.fromName||'KURO SNSユーザー',avatar:kuroCall.fromAvatar||''};
  addKuroCallTile(kuroCall.fromAgoraUid||'incoming',peer.name,null,peer.avatar);
 }else if(kuroCall.remoteProfiles){
  for(const [uid,profile] of Object.entries(kuroCall.remoteProfiles))addKuroCallTile(uid,profile.name,null,profile.avatar);
 }
 updateKuroCallVisualMode();syncKuroCallParticipantList();syncKuroCallMiniBar();
}

export function getKuroCallRemoteProfile(uid){
 const profile=kuroCall?.remoteProfiles?.[String(uid)];
 if(profile)return profile;
 if(kuroCall?.peer&&kuroCall.conversationType==='dm')return kuroCall.peer;
 return {name:'参加者 '+uid,avatar:''};
}

export function syncKuroCallParticipantList(){
 const root=$('#kuroCallParticipantList');if(!root)return;
 const participants=[],seen=new Set();
 const add=(key,name,avatar,self=false,video=false)=>{
  const identity=String(key||name||'');if(!identity||seen.has(identity))return;
  seen.add(identity);participants.push({key:identity,name:String(name||'参加者'),avatar:String(avatar||''),self,video});
 };
 const localTile=$('#kuroCallVideos')?.querySelector('[data-self="true"]');
 if(localTile||kuroAgoraClient)add('self','あなた',ME?.avatar||'',true,localTile?.dataset.video==='true');
 const profiles=Object.entries(kuroCall?.remoteProfiles||{});
 for(const [uid,profile] of profiles)add(uid,profile?.name||('参加者 '+uid),profile?.avatar||'',false,$('#kuroCallVideos')?.querySelector('[data-uid="'+CSS.escape(String(uid))+'"]')?.dataset.video==='true');
 for(const tile of $$('#kuroCallVideos .kuro-call-tile')){
  if(tile.dataset.self==='true')continue;
  const uid=String(tile.dataset.uid||''),profile=kuroCall?.remoteProfiles?.[uid]||{},caption=$('.kuro-call-tile-caption',tile);
  add(uid,profile.name||caption?.textContent||('参加者 '+uid),profile.avatar||'',false,tile.dataset.video==='true');
 }
 if(!participants.length&&kuroCall?.peer)add(kuroCall.peer.id||'peer',kuroCall.peer.name||'通話相手',kuroCall.peer.avatar||'');

 const count=$('#kuroCallParticipantCount');if(count)count.textContent=String(participants.length);
 root.replaceChildren();
 if(!participants.length){
  root.appendChild(h('div','kuro-call-participant-empty',kuroCallUiState==='outgoing'?'相手の参加を待っています…':'参加者情報を取得しています…'));return;
 }
 for(const participant of participants){
  const row=h('div','kuro-call-participant'),avatar=h('span','kuro-call-participant-avatar'),copy=h('span','kuro-call-participant-copy');
  avatar.appendChild(av(participant.name,36,participant.avatar));
  copy.append(h('b','',participant.name),h('small','',participant.self?'あなた':participant.video?'ビデオ参加':'参加中'));
  const state=h('span','kuro-call-participant-state',participant.video?'▣':'●');
  state.setAttribute('aria-label',participant.video?'ビデオあり':'参加中');
  row.append(avatar,copy,state);root.appendChild(row);
 }
}

export function addKuroCallTile(uid,label,videoTrack=null,avatarUrl=''){
 const key=String(uid),displayName=label||('参加者 '+uid),box=h('div','kuro-call-tile');
 box.dataset.uid=key;box.dataset.self=(key==='local'||displayName==='あなた')?'true':'false';box.dataset.video='false';
 const media=h('div','kuro-call-tile-media'),avatar=av(displayName,104,avatarUrl||(displayName==='あなた'?ME?.avatar:getKuroCallRemoteProfile(key).avatar));
 avatar.classList.add('kuro-call-avatar');
 const video=h('div','kuro-call-tile-video');media.append(avatar,video);
 const caption=h('span','kuro-call-tile-caption',displayName);
 box.append(media,caption);$('#kuroCallVideos').appendChild(box);syncKuroCallParticipantList();
 if(videoTrack)setKuroCallTileVideo(box,videoTrack);
 return box;
}

export function setKuroCallTileVideo(tile,videoTrack){
 if(!tile)return;
 const stage=$('.kuro-call-tile-video',tile);if(!stage)return;
 stage.replaceChildren();
 if(videoTrack){try{videoTrack.play(stage);tile.dataset.video='true'}catch(error){console.warn('KURO call video playback failed',error);tile.dataset.video='false'}}
 else tile.dataset.video='false';
 updateKuroCallVisualMode();
}

export function updateKuroCallVisualMode(){
 const overlay=$('#kuroCallOverlay');if(!overlay)return;
 const tiles=Array.from(document.querySelectorAll('#kuroCallVideos .kuro-call-tile'));
 const hasVideo=tiles.some(tile=>tile.dataset.video==='true');
 const videoMode=kuroCall?.mode==='video'||hasVideo;
 overlay.dataset.mode=videoMode?'video':'audio';
 const badge=$('#kuroCallModeLabel');if(badge)badge.textContent=videoMode?'ビデオ通話':'音声通話';
 const featured=tiles.find(tile=>tile.dataset.self!=='true'&&tile.dataset.video==='true')||tiles.find(tile=>tile.dataset.self!=='true')||tiles.find(tile=>tile.dataset.self==='true')||null;
 let secondaryIndex=0;
 for(const tile of tiles){
  const isFeatured=tile===featured;
  tile.classList.toggle('kuro-call-featured',isFeatured);
  const left=14+(isFeatured||tile.dataset.self==='true'?0:secondaryIndex++*122);
  tile.style.setProperty('--meeting-secondary-left',left+'px');
 }
 syncKuroCallParticipantList();
}

export function syncKuroCallHeaderAvatar(){
 const root=$('#kuroCallHeaderAvatar');if(!root)return;
 const peer=kuroCall?.peer||Object.values(kuroCall?.remoteProfiles||{})[0]||null;
 const name=peer?.name||kuroCall?.conversationName||kuroCall?.fromName||'KURO SNS';
 const avatar=peer?.avatar||kuroCall?.fromAvatar||'';
 root.replaceChildren(av(name,52,avatar));
}

export function rememberKuroCallParticipant(packet){
 if(!kuroCall||!packet)return;
 const profile={id:String(packet.fromUserId||''),name:String(packet.fromName||'通話参加者'),handle:String(packet.fromHandle||''),avatar:String(packet.fromAvatar||'')};
 const uid=String(packet.fromAgoraUid||'');
 if(!kuroCall.remoteProfiles)kuroCall.remoteProfiles={};
 if(uid)kuroCall.remoteProfiles[uid]=profile;
 if(!kuroCall.initiator&&packet.signalType==='invite')kuroCall.peer=profile;
 if(!kuroCall.peer&&kuroCall.conversationType==='dm')kuroCall.peer=profile;
 if(uid&&kuroAgoraClient&&kuroCallUiState!=='incoming'&&!$('#kuroCallVideos').querySelector('[data-uid="'+CSS.escape(uid)+'"]'))addKuroCallTile(uid,profile.name,null,profile.avatar);
 syncKuroCallHeaderAvatar();syncKuroCallParticipantList();
}

let kuroCallJoinStage='接続準備';
let kuroAgoraJoinTask=null;
let kuroCallRingTimeout=null,kuroCallEnding=false,kuroCallInviteTask=null;

function clearKuroCallRingTimeout(){if(kuroCallRingTimeout){clearTimeout(kuroCallRingTimeout);kuroCallRingTimeout=null}}
function scheduleKuroCallRingTimeout(){
 clearKuroCallRingTimeout();const callId=String(kuroCall?.callId||'');if(!callId||!['incoming','outgoing'].includes(kuroCallUiState))return;
 kuroCallRingTimeout=setTimeout(async()=>{
  kuroCallRingTimeout=null;if(!kuroCall||String(kuroCall.callId)!==callId)return;
  if(kuroCall.initiator&&kuroCallUiState==='outgoing'){
   try{const result=await R('POST','/calls/signal',{signalType:'timeout',conversationType:kuroCall.conversationType,conversationId:kuroCall.conversationId,callId:kuroCall.callId,mode:kuroCall.mode});if(result?.ignored&&result.status==='connected'&&kuroCall&&String(kuroCall.callId)===callId){markKuroCallConnected();return}}
   catch(error){console.warn('Call timeout signal failed',error)}
   if(kuroCall&&String(kuroCall.callId)===callId){await finishKuroCall(false);toast('応答がありませんでした')}
  }else if(kuroCallUiState==='incoming')await finishKuroCall(false);
 },60000);
}
function assertKuroCallSession(callId,client=null,tracks=[]){
 if(kuroCall&&String(kuroCall.callId)===String(callId))return;
 for(const track of tracks){try{track?.stop();track?.close()}catch(_){}if(kuroLocalAudio===track)kuroLocalAudio=null;if(kuroLocalVideo===track)kuroLocalVideo=null}
 if(client){if(kuroAgoraClient===client)kuroAgoraClient=null;Promise.resolve(client.leave()).catch(()=>{})}
 throw new Error('通話はすでに終了しています');
}

export async function requestKuroCallToken(call=kuroCall,streamType='camera'){
 if(!call)throw new Error('通話情報がありません');return R('POST','/calls/token',{conversationType:call.conversationType,conversationId:call.conversationId,callId:call.callId,streamType:streamType==='screen'?'screen':'camera'});
}
export function joinKuroAgoraCall(waitingForPeer=false){if(kuroAgoraJoinTask)return kuroAgoraJoinTask;const task=runKuroAgoraJoin(waitingForPeer);kuroAgoraJoinTask=task;return task}
async function runKuroAgoraJoin(waitingForPeer=false){
 if(!kuroCall)throw new Error('通話情報がありません');
 const callSnapshot={...kuroCall},callId=String(kuroCall.callId);
 // Start the native audio session/foreground service before requesting the microphone.
 kuroCallJoinStage='バックグラウンド音声の準備';
 await startKuroCallBackgroundService();
 assertKuroCallSession(callId);
 kuroCallJoinStage='Agora SDKの読み込み';
 const AgoraRTC=await loadKuroAgoraSdk();
 assertKuroCallSession(callId);
 kuroCallJoinStage='通話認証情報の取得';
 const credentials=await requestKuroCallToken(callSnapshot);
 assertKuroCallSession(callId);
 if(!credentials||!credentials.appId||!credentials.channel||!Number.isFinite(Number(credentials.uid))||(credentials.tokenRequired!==false&&!credentials.token))throw new Error('通話トークンを取得できませんでした');
 const client=AgoraRTC.createClient({mode:'rtc',codec:'vp8'});kuroAgoraClient=client;
 client.on('connection-state-change',(current,previous,reason)=>{
  if(!kuroCall||String(kuroCall.callId)!==callId)return;
  console.info('[KURO call] Agora connection state',{current,previous,reason:reason||''});
  if(current==='CONNECTING')updateKuroCallStatus('Agoraサーバーへ接続しています…');
  else if(current==='RECONNECTING')updateKuroCallStatus('通信が不安定です。自動で再接続しています…');
  else if(current==='CONNECTED')updateKuroCallStatus(kuroCallUiState==='connected'?'通話中':'接続できました。相手の応答を待っています…');
  else if(current==='DISCONNECTED')updateKuroCallStatus('通信が切れました。接続の復旧を試しています…');
 });
 client.on('network-quality',stats=>{
  if(!kuroCall||String(kuroCall.callId)!==callId||kuroCallUiState!=='connected')return;
  const levels=[Number(stats?.uplinkNetworkQuality)||0,Number(stats?.downlinkNetworkQuality)||0].filter(value=>value>0);if(!levels.length)return;
  const quality=Math.max(...levels);updateKuroCallStatus(quality>=4?'通信が不安定です。音声・映像を調整しています…':quality===3?'通話中・通信状態：標準':'通話中・通信状態：良好');
 });
 client.on('exception',event=>console.warn('[KURO call] Agora exception',event));
 client.on('user-published',async(user,mediaType)=>{
  if(!kuroCall||String(kuroCall.callId)!==callId)return;
  const uid=String(user.uid);if(uid===kuroScreenShareUid)return;
  try{
   await client.subscribe(user,mediaType);
   if(mediaType==='audio')user.audioTrack?.play();
   if(mediaType==='video'){
    if(kuroCallScreenShareUids.has(uid)){
     if(!kuroCallScreenShares.has(uid))addKuroCallScreenShare(uid,getKuroCallRemoteProfile(uid));
     setKuroCallScreenShareTrack(uid,user.videoTrack);
    }else{
     const profile=getKuroCallRemoteProfile(uid);
     let tile=$('#kuroCallVideos').querySelector('[data-uid="'+uid+'"]');
     if(!tile)tile=addKuroCallTile(uid,profile.name||('参加者 '+uid),null,profile.avatar||'');
     setKuroCallTileVideo(tile,user.videoTrack);
    }
   }
  }catch(error){console.warn('Agora remote track subscribe failed',error)}
 });
 client.on('user-unpublished',(user,mediaType)=>{
  if(mediaType==='video'){
   const uid=String(user.uid);
   if(kuroCallScreenShareUids.has(uid)){const entry=kuroCallScreenShares.get(uid);if(entry){entry.video.replaceChildren();entry.track=null}}
   else{const tile=$('#kuroCallVideos').querySelector('[data-uid="'+uid+'"]');if(tile)setKuroCallTileVideo(tile,null)}
  }
 });
 client.on('user-joined',user=>{
  if(!kuroCall||String(kuroCall.callId)!==callId)return;
  playKuroCallCue('joined');
  const uid=String(user.uid),profile=getKuroCallRemoteProfile(uid);
  if(!kuroCallScreenShareUids.has(uid)&&!$('#kuroCallVideos').querySelector('[data-uid="'+uid+'"]'))addKuroCallTile(uid,profile.name||('参加者 '+uid),null,profile.avatar||'');
 });
 client.on('user-left',user=>{
  if(!kuroCall||String(kuroCall.callId)!==callId)return;
  playKuroCallCue('left');const uid=String(user.uid);const leavingProfile=kuroCall.remoteProfiles?.[uid];if(leavingProfile&&kuroCall.peer===leavingProfile)kuroCall.peer=null;if(kuroCall.remoteProfiles)delete kuroCall.remoteProfiles[uid];if(kuroCallScreenShareUids.has(uid))removeKuroCallScreenShare(uid);else $('#kuroCallVideos').querySelector('[data-uid="'+uid+'"]')?.remove();syncKuroCallParticipantList();updateKuroCallVisualMode();
 });
 client.on('token-privilege-will-expire',async()=>{
  try{if(!kuroCall||String(kuroCall.callId)!==callId)return;const fresh=await requestKuroCallToken(callSnapshot);assertKuroCallSession(callId,client);await client.renewToken(fresh.token)}catch(error){console.warn('Agora token renewal failed',error);updateKuroCallStatus('接続の更新に失敗しました。通話を終了して再接続してください。')}
 });
 kuroCallJoinStage='マイクの取得（ブラウザの許可）';
 const audio=await AgoraRTC.createMicrophoneAudioTrack();kuroLocalAudio=audio;
 const tracks=[audio];assertKuroCallSession(callId,client,tracks);
 if(kuroCall.mode==='video'){
  kuroCallJoinStage='カメラの取得（ブラウザの許可）';
  const video=await AgoraRTC.createCameraVideoTrack();kuroLocalVideo=video;tracks.push(video);assertKuroCallSession(callId,client,tracks);
 }
 // Agora App-ID-only test mode explicitly returns tokenRequired:false; pass null as required by the Agora SDK.
 kuroCallJoinStage='Agoraチャンネルへの参加';
 await client.join(credentials.appId,credentials.channel,credentials.tokenRequired===false?null:credentials.token,credentials.uid);
 assertKuroCallSession(callId,client,tracks);
 kuroCallJoinStage='マイク・カメラの送信開始';
 await client.publish(tracks);
 assertKuroCallSession(callId,client,tracks);
 $('#kuroCallVideos').replaceChildren();
 addKuroCallTile(credentials.uid,'あなた',kuroLocalVideo,ME?.avatar||'');
 kuroCallJoinStage='接続完了';
 if(waitingForPeer){
  // The caller joins and publishes immediately, but remains in the waiting state until the callee accepts.
  updateKuroCallStatus('通話画面に接続しました。相手の応答を待っています…');
 }else{
  markKuroCallConnected();
 }
 setKuroCallControlLabel('kuroCallMic','マイク OFF');setKuroCallControlLabel('kuroCallCamera',kuroLocalVideo?'カメラ OFF':'カメラ ON');
 $('#kuroCallCamera').hidden=false;$('#kuroCallCamera').disabled=kuroCallUiState!=='connected';setKuroCallControlLabel('kuroCallCamera',kuroLocalVideo?'カメラ OFF':'カメラ ON');$('#kuroCallCamera').setAttribute('aria-pressed','false');syncKuroCallMiniBar();
}


function syncKuroCallScreenShareUi(){
 const root=$('#kuroCallScreenShares'),overlay=$('#kuroCallOverlay'),button=$('#kuroCallShareScreen');
 if(root)root.hidden=kuroCallScreenShares.size===0;
 if(overlay)overlay.dataset.screenSharing=String(kuroCallScreenShares.size>0);
 if(button){
  const incoming=kuroCallUiState==='incoming';
  button.hidden=incoming;
  button.disabled=!kuroAgoraClient||kuroCallUiState!=='connected'||incoming||kuroScreenShareStarting;
  setKuroCallControlLabel('kuroCallShareScreen',kuroScreenShareClient?'共有を停止':kuroScreenShareStarting?'共有を準備中…':'画面共有');
  button.setAttribute('aria-pressed',String(!!kuroScreenShareClient));
  button.setAttribute('aria-label',kuroScreenShareClient?'画面共有を停止する':'画面共有を開始する');
 }
}
function addKuroCallScreenShare(uid,profile={},local=false){
 const key=String(uid||'');if(!key)return null;
 if(kuroCallScreenShares.has(key))return kuroCallScreenShares.get(key);
 const root=$('#kuroCallScreenShares');if(!root)return null;
 const name=String(profile.name||'通話参加者');
 $('#kuroCallVideos')?.querySelector('[data-uid="'+CSS.escape(key)+'"]')?.remove();
 const panel=h('section','kuro-call-screen-share'),media=h('div','kuro-call-screen-media'),video=h('div','kuro-call-screen-video'),caption=h('div','kuro-call-screen-caption',name+' が画面を共有中');
 panel.dataset.uid=key;media.append(video);panel.append(media,caption);
 if(local){
  const stop=h('button','kuro-call-screen-stop','共有を停止');
  stop.type='button';stop.addEventListener('click',()=>stopKuroCallScreenShare(true));
  panel.append(stop);
 }
 root.append(panel);
 const entry={uid:key,profile:{name,avatar:String(profile.avatar||'')},local,track:null,panel,video};
 kuroCallScreenShares.set(key,entry);kuroCallScreenShareUids.add(key);
 syncKuroCallScreenShareUi();updateKuroCallVisualMode();
 return entry;
}
function setKuroCallScreenShareTrack(uid,track){
 const entry=kuroCallScreenShares.get(String(uid));if(!entry||!track)return;
 entry.track=track;entry.video.replaceChildren();
 try{track.play(entry.video)}catch(error){console.warn('KURO screen share playback failed',error)}
}
function removeKuroCallScreenShare(uid){
 const key=String(uid||''),entry=kuroCallScreenShares.get(key);
 if(entry){entry.panel.remove();kuroCallScreenShares.delete(key)}
 kuroCallScreenShareUids.delete(key);
 syncKuroCallScreenShareUi();updateKuroCallVisualMode();
}
async function startKuroCallScreenShare(){
 if(!kuroCall||!kuroAgoraClient||kuroCallUiState!=='connected')throw new Error('通話に接続してから画面共有を開始できます');
 if(kuroScreenShareClient||kuroScreenShareStarting)return;
 const callSnapshot={...kuroCall},callId=String(kuroCall.callId);
 kuroScreenShareStarting=true;syncKuroCallScreenShareUi();
 let client=null,track=null,credentials=null,signaled=false;
 try{
  const AgoraRTC=window.AgoraRTC||await loadKuroAgoraSdk();
  if(!kuroCall||String(kuroCall.callId)!==callId)throw new Error('通話はすでに終了しています');
  if(typeof AgoraRTC.createScreenVideoTrack!=='function')throw new Error('このブラウザは画面共有に対応していません');
  track=await AgoraRTC.createScreenVideoTrack({encoderConfig:'1080p_1',optimizationMode:'detail'},'disable');
  if(!kuroCall||String(kuroCall.callId)!==callId){track.stop();track.close();throw new Error('通話はすでに終了しています')}
  credentials=await requestKuroCallToken(callSnapshot,'screen');
  if(!credentials?.appId||!credentials?.channel||!Number.isFinite(Number(credentials.uid))||(credentials.tokenRequired!==false&&!credentials.token))throw new Error('画面共有用の接続情報を取得できませんでした');
  client=AgoraRTC.createClient({mode:'rtc',codec:'vp8'});
  await client.join(credentials.appId,credentials.channel,credentials.tokenRequired===false?null:credentials.token,credentials.uid);
  if(!kuroCall||String(kuroCall.callId)!==callId)throw new Error('通話はすでに終了しています');
  client.on('token-privilege-will-expire',async()=>{
   try{
    if(!kuroCall||String(kuroCall.callId)!==callId||kuroScreenShareClient!==client)return;
    const fresh=await requestKuroCallToken(callSnapshot,'screen');
    if(!kuroCall||String(kuroCall.callId)!==callId||kuroScreenShareClient!==client)return;
    if(!fresh?.token&&fresh?.tokenRequired!==false)throw new Error('画面共有トークンを更新できませんでした');
    await client.renewToken(fresh.tokenRequired===false?null:fresh.token);
   }catch(error){console.warn('Agora screen token renewal failed',error);if(kuroScreenShareClient===client)await stopKuroCallScreenShare(true);updateKuroCallStatus('画面共有の接続を更新できませんでした。共有を再開してください')}
  });
  const uid=String(credentials.uid);
  kuroScreenShareClient=client;kuroScreenShareTrack=track;kuroScreenShareUid=uid;kuroScreenShareCallId=callId;
  addKuroCallScreenShare(uid,{name:ME?.name||'あなた',avatar:ME?.avatar||''},true);
  await R('POST','/calls/signal',{signalType:'screen_start',conversationType:callSnapshot.conversationType,conversationId:callSnapshot.conversationId,callId,mode:callSnapshot.mode,screenAgoraUid:Number(credentials.uid)});
  signaled=true;
  if(!kuroCall||String(kuroCall.callId)!==callId)throw new Error('通話はすでに終了しています');
  await client.publish(track);
  setKuroCallScreenShareTrack(uid,track);
  const onEnded=()=>{if(kuroScreenShareTrack===track)stopKuroCallScreenShare(true).catch(error=>console.warn('Screen share stop failed',error))};
  track.on?.('track-ended',onEnded);
  track.getMediaStreamTrack?.()?.addEventListener('ended',onEnded,{once:true});
  syncKuroCallScreenShareUi();updateKuroCallStatus('画面を共有しています');
 }catch(error){
  if(signaled&&credentials&&kuroCall&&String(kuroCall.callId)===callId)R('POST','/calls/signal',{signalType:'screen_stop',conversationType:callSnapshot.conversationType,conversationId:callSnapshot.conversationId,callId,mode:callSnapshot.mode,screenAgoraUid:Number(credentials.uid)}).catch(()=>{});
  if(kuroScreenShareClient===client){kuroScreenShareClient=null;kuroScreenShareTrack=null;kuroScreenShareUid='';kuroScreenShareCallId=''}
  if(credentials)removeKuroCallScreenShare(String(credentials.uid));
  try{if(client)await client.leave()}catch(_){}
  try{track?.stop();track?.close()}catch(_){}
  throw error;
 }finally{
  kuroScreenShareStarting=false;syncKuroCallScreenShareUi();
 }
}
export async function stopKuroCallScreenShare(notify=true){
 const callSnapshot=kuroCall?{...kuroCall}:null,uid=kuroScreenShareUid;
 const client=kuroScreenShareClient,track=kuroScreenShareTrack,callId=kuroScreenShareCallId;
 if(!client&&!track&&!uid)return;
 kuroScreenShareClient=null;kuroScreenShareTrack=null;kuroScreenShareUid='';kuroScreenShareCallId='';
 if(notify&&callSnapshot&&uid&&String(callSnapshot.callId)===String(callId)){
  R('POST','/calls/signal',{signalType:'screen_stop',conversationType:callSnapshot.conversationType,conversationId:callSnapshot.conversationId,callId,mode:callSnapshot.mode,screenAgoraUid:Number(uid)}).catch(error=>console.warn('Screen share stop signal failed',error));
 }
 if(uid)removeKuroCallScreenShare(uid);
 try{if(client)await client.leave()}catch(error){console.warn('Agora screen client leave failed',error)}
 try{track?.stop();track?.close()}catch(error){console.warn('Agora screen track cleanup failed',error)}
 syncKuroCallScreenShareUi();
 if(kuroCall&&kuroCallUiState==='connected')updateKuroCallStatus('画面共有を終了しました');
}
export async function toggleKuroCallScreenShare(){
 if(kuroScreenShareStarting)return;
 if(kuroScreenShareClient||kuroScreenShareTrack)return stopKuroCallScreenShare(true);
 try{await startKuroCallScreenShare()}
 catch(error){
  console.warn('KURO call screen share failed',error);
  const denied=/NotAllowed|Permission|denied|AbortError/i.test(String(error?.name||'')+' '+String(error?.message||''));
  toast(denied?'画面共有がキャンセルされたか、ブラウザで許可されませんでした':'画面共有を開始できませんでした：'+(error.message||'エラー'));
 }
}

export async function finishKuroCall(notify=true,signalType='end'){
 if(kuroCallEnding)return;kuroCallEnding=true;
 await stopKuroCallScreenShare(false);
 const old=kuroCall,inviteTask=old?.initiator?kuroCallInviteTask:null;clearKuroCallRingTimeout();stopKuroCallTone();if(old)playKuroCallCue('ended');
 if(kuroCallClockTimer){clearInterval(kuroCallClockTimer);kuroCallClockTimer=null}kuroCallClockMode='';kuroCallWaitStartedAt=0;kuroCallStartedAt=0;updateKuroCallClock();
 const signalPayload=old?{signalType,conversationType:old.conversationType,conversationId:old.conversationId,callId:old.callId,mode:old.mode}:null;
 const sendEnd=()=>{if(notify&&signalPayload)R('POST','/calls/signal',signalPayload).catch(error=>console.warn('Call end signal failed',error))};
 if(notify&&signalPayload){if(inviteTask)inviteTask.then(sendEnd,sendEnd);else sendEnd()}kuroCallInviteTask=null;
 const client=kuroAgoraClient;kuroAgoraClient=null;const tracks=[kuroLocalAudio,kuroLocalVideo];
 kuroLocalAudio=null;kuroLocalVideo=null;kuroAgoraJoinTask=null;kuroCall=null;kuroMicEnabled=true;kuroCameraEnabled=true;kuroCallMinimized=false;kuroCallUiState='';
 if($('#kuroCallOverlay')){$('#kuroCallOverlay').hidden=true;$('#kuroCallOverlay').dataset.panel='none';}if($('#kuroCallMiniBar'))$('#kuroCallMiniBar').hidden=true;if($('#kuroCallVideos'))$('#kuroCallVideos').replaceChildren();$('#kuroCallScreenShares')?.replaceChildren();kuroCallScreenShares.clear();kuroCallScreenShareUids.clear();syncKuroCallMiniBar();
 try{if(client)await client.leave()}catch(error){console.warn('Agora leave failed',error)}for(const track of tracks){try{track?.stop();track?.close()}catch(_){}}
 try{await stopKuroCallBackgroundService()}catch(error){console.warn('Call background service stop failed',error)}
 kuroCallEnding=false;
}

export async function startKuroCall(mode){
 if(!conv||!ME)return toast('先にトークを選択してください');if(!REMOTE)return toast('通話にはオンライン接続が必要です');if(kuroCall||kuroCallEnding)return toast('すでに通話画面を開いています');
 kuroCall={callId:crypto.randomUUID(),conversationType:conv.group?'group':'dm',conversationId:String(conv.id),conversationName:conv.name||'トーク',mode:mode==='video'?'video':'audio',initiator:true,peer:!conv.group?{name:conv.name||'相手',handle:conv.handle||'',avatar:conv.avatar||''}:null,remoteProfiles:{}};
 const callId=String(kuroCall.callId);renderKuroCallUi('outgoing');
 try{
  const inviteTask=R('POST','/calls/signal',{...kuroCallPayload('invite')}).then(result=>{if(kuroCall&&String(kuroCall.callId)===callId&&kuroCallUiState==='outgoing')scheduleKuroCallRingTimeout();return result});kuroCallInviteTask=inviteTask;
  // Join immediately while the invitation is being delivered; keep one shared join promise.
  const joinTask=joinKuroAgoraCall(true);const outcomes=await Promise.allSettled([inviteTask,joinTask]);
  if(outcomes[0].status==='rejected')throw outcomes[0].reason;if(outcomes[1].status==='rejected')throw outcomes[1].reason;
  const signalResult=outcomes[0].value;
  if(kuroCall&&String(kuroCall.callId)===callId&&kuroCall.initiator&&kuroCallUiState==='outgoing'){
   const push=signalResult?.push;
   if(push&&!push.ok)updateKuroCallStatus('接続済み・呼び出し中（通知配信エラー）');else if(push&&push.registered===0)updateKuroCallStatus('接続済み・相手の通知登録がありません');else if(push&&push.sent===0)updateKuroCallStatus('接続済み・通知を送信できませんでした');else updateKuroCallStatus('接続済み。相手の応答を待っています…');
  }
 }catch(error){
  const stillActive=!!kuroCall&&String(kuroCall.callId)===callId;console.error('[KURO call] caller setup failed',{stage:kuroCallJoinStage,name:error?.name||'',code:error?.code||'',message:error?.message||String(error)});
  if(stillActive)await finishKuroCall(!!kuroCallInviteTask,'end');if(stillActive)toast('通話を開始できませんでした（'+kuroCallJoinStage+'）：'+(error.message||'接続エラー'));
 }
}

export async function answerKuroCall(){
 const callId=String(kuroCall?.callId||'');if(!callId||kuroCallUiState!=='incoming')return;clearKuroCallRingTimeout();unlockKuroCallAudio();stopKuroCallTone();renderKuroCallUi('connecting');
 try{
  await joinKuroAgoraCall();if(!kuroCall||String(kuroCall.callId)!==callId)return;
  const accepted=await R('POST','/calls/signal',{...kuroCallPayload('accept')});if(!kuroCall||String(kuroCall.callId)!==callId)return;
  if(accepted?.ignored){await finishKuroCall(false);toast('この通話はすでに終了しています')}
 }catch(error){if(kuroCall&&String(kuroCall.callId)===callId){try{await R('POST','/calls/signal',{...kuroCallPayload('reject')})}catch(signalError){console.warn('Call connection failure signal failed',signalError)}await finishKuroCall(false);toast('通話に参加できませんでした（'+kuroCallJoinStage+'）：'+(error.message||'接続エラー'))}}
}

export async function rejectKuroCall(){
 if(!kuroCall||kuroCallUiState!=='incoming')return;clearKuroCallRingTimeout();$('#kuroCallAccept').disabled=true;$('#kuroCallReject').disabled=true;
 try{await R('POST','/calls/signal',{...kuroCallPayload('reject')})}catch(error){console.warn('Call reject signal failed',error)}await finishKuroCall(false);
}

export function handleKuroCallSignal(event){
 if(!event||event.fromUserId===String(ME?.id))return;
 clearKuroCallPushNotification(event.callId);
 if(event.signalType==='invite'){
  if(kuroCall){
   if(String(kuroCall.callId)!==String(event.callId))R('POST','/calls/signal',{signalType:'busy',conversationType:event.conversationType,conversationId:event.conversationId,callId:event.callId,mode:event.mode}).catch(()=>{});
   return;
  }
  kuroCall={callId:String(event.callId),conversationType:event.conversationType,conversationId:String(event.conversationId),conversationName:event.fromName||'トーク',fromName:event.fromName||'KURO SNSユーザー',fromAvatar:String(event.fromAvatar||''),fromAgoraUid:String(event.fromAgoraUid||''),mode:event.mode==='video'?'video':'audio',initiator:false,remoteProfiles:{}};
  rememberKuroCallParticipant(event);renderKuroCallUi('incoming');
 }else if(kuroCall&&String(kuroCall.callId)===String(event.callId)){
  rememberKuroCallParticipant(event);
  if(event.signalType==='screen_start'){
   const screenUid=String(event.screenAgoraUid||''),numericUid=Number(screenUid);
   if(screenUid&&Number.isInteger(numericUid)&&numericUid>0){kuroCallScreenShareUids.add(screenUid);addKuroCallScreenShare(screenUid,{name:event.fromName||'通話参加者',avatar:event.fromAvatar||''},false);const remote=kuroAgoraClient?.remoteUsers?.find(item=>String(item.uid)===screenUid);if(remote?.videoTrack)setKuroCallScreenShareTrack(screenUid,remote.videoTrack);updateKuroCallStatus((event.fromName||'参加者')+' が画面を共有しています')}
  }
  else if(event.signalType==='screen_stop'){
   const screenUid=String(event.screenAgoraUid||'');if(screenUid){kuroCallScreenShareUids.add(screenUid);removeKuroCallScreenShare(screenUid)}updateKuroCallStatus('画面共有が終了しました');
  }
  else if(event.signalType==='accept'&&kuroCall.initiator){
   stopKuroCallTone();startKuroCallClock('connecting');updateKuroCallStatus('相手が応答しました。接続中…');
   if(kuroAgoraJoinTask){
    kuroAgoraJoinTask.then(()=>{if(kuroCall&&String(kuroCall.callId)===String(event.callId))markKuroCallConnected()}).catch(async error=>{console.error('[KURO call] initiator join failed',{stage:kuroCallJoinStage,name:error?.name||'',code:error?.code||'',message:error?.message||String(error)});await finishKuroCall(false);toast('通話に接続できませんでした（'+kuroCallJoinStage+'）：'+(error.message||'接続エラー'))});
   }else if(!kuroAgoraClient){
    joinKuroAgoraCall().catch(async error=>{console.error('[KURO call] initiator join failed',{stage:kuroCallJoinStage,name:error?.name||'',code:error?.code||'',message:error?.message||String(error)});await finishKuroCall(false);toast('通話に接続できませんでした（'+kuroCallJoinStage+'）：'+(error.message||'接続エラー'))});
   }else markKuroCallConnected();
  }
  else if(event.signalType==='reject'||event.signalType==='busy'){
   if(kuroCall.conversationType==='group')updateKuroCallStatus('グループ通話への応答を待っています…');
   else{updateKuroCallStatus(event.signalType==='reject'?'相手が通話を拒否しました':'相手は別の通話中です');stopKuroCallTone();setTimeout(()=>{if(kuroCall&&String(kuroCall.callId)===String(event.callId))finishKuroCall(false)},900)}
  }
  else if(event.signalType==='end'||event.signalType==='timeout')finishKuroCall(false);
 }
}

export function setKuroCallControlLabel(id,label){
 const button=$('#'+id),target=button?.querySelector('.kuro-call-control-label');
 if(target)target.textContent=label;else if(button)button.textContent=label;
}

export async function toggleKuroCallMic(){
 if(!kuroLocalAudio)return;
 try{
  kuroMicEnabled=!kuroMicEnabled;await kuroLocalAudio.setEnabled(kuroMicEnabled);
  setKuroCallControlLabel('kuroCallMic',kuroMicEnabled?'マイク OFF':'マイク ON');
  $('#kuroCallMic').setAttribute('aria-pressed',String(!kuroMicEnabled));$('#kuroCallMic').setAttribute('aria-label',kuroMicEnabled?'マイクをオフにする':'マイクをオンにする');
  syncKuroCallMiniBar();playKuroCallCue(kuroMicEnabled?'micOn':'micOff');syncKuroCallSettingsPanel();
 }catch(error){toast('マイクを切り替えられませんでした：'+(error.message||'エラー'))}
}

export async function toggleKuroCallCamera(){
 if(!kuroCall||!kuroAgoraClient)return toast('相手が応答して接続した後にカメラを操作できます');
 try{
  if(!kuroLocalVideo){
   const AgoraRTC=await loadKuroAgoraSdk(),video=await AgoraRTC.createCameraVideoTrack();
   try{await kuroAgoraClient.publish(video)}catch(error){video.stop();video.close();throw error}
   kuroLocalVideo=video;kuroCameraEnabled=true;
   let tile=$('#kuroCallVideos').querySelector('[data-self="true"]');
   if(!tile)tile=addKuroCallTile('local',ME?.name||'あなた',null,ME?.avatar||'');
   setKuroCallTileVideo(tile,video);
  }else{
   const next=!kuroCameraEnabled;await kuroLocalVideo.setEnabled(next);kuroCameraEnabled=next;
   const tile=$('#kuroCallVideos').querySelector('[data-self="true"]');
   if(tile)setKuroCallTileVideo(tile,next?kuroLocalVideo:null);
  }
  const label=kuroCameraEnabled?'カメラをOFF':'カメラをON';
  setKuroCallControlLabel('kuroCallCamera',kuroCameraEnabled?'カメラ OFF':'カメラ ON');$('#kuroCallCamera').setAttribute('aria-pressed',String(!kuroCameraEnabled));
  $('#kuroCallCamera').setAttribute('aria-label',kuroCameraEnabled?'カメラをオフにする':'カメラをオンにする');
  syncKuroCallMiniBar();updateKuroCallVisualMode();syncKuroCallSettingsPanel();
 }catch(error){
  console.warn('KURO call camera toggle failed',error);
  const detail=/NotAllowed|Permission|denied|permission/i.test(String(error?.name||'')+' '+String(error?.message||''))?'カメラの使用をブラウザで許可してください':(error.message||'エラー');
  toast('カメラを切り替えられませんでした：'+detail);
 }
}



/* Meeting application UI — independent from the media and signaling lifecycle. */
let kuroCallMeetingChatLoadedFor='',kuroCallMeetingChatBusy=false,kuroCallMeetingChatRequest=0,kuroCallMeetingChatItems=[];
function syncKuroCallMeetingPanels(panel){
 const overlay=$('#kuroCallOverlay');if(!overlay)return;
 const active=['participants','chat','settings'].includes(panel)?panel:'none';
 overlay.dataset.panel=active;
 const definitions=[
  ['participants','kuroCallParticipantsToggle','kuroCallTabParticipants','参加者','kuroCallParticipantsContent'],
  ['chat','kuroCallChatToggle','kuroCallTabChat','チャット','kuroCallChatPanel'],
  ['settings','kuroCallSettingsToggle','kuroCallTabSettings','設定','kuroCallSettingsPanel']
 ];
 for(const [name,toolbarId,tabId,label,contentId] of definitions){
  const activeItem=active===name;
  const toolbar=$('#'+toolbarId),tab=$('#'+tabId),content=$('#'+contentId);
  if(toolbar){toolbar.setAttribute('aria-pressed',String(activeItem));toolbar.setAttribute('aria-label',activeItem?label+'パネルを閉じる':label+'パネルを表示する')}
  if(tab)tab.setAttribute('aria-selected',String(activeItem));
  if(content)content.hidden=!activeItem;
 }
 const title=$('#kuroCallPanelTitle');if(title)title.textContent=active==='chat'?'会議チャット':active==='settings'?'会議の設定':'参加者';
 if(active==='chat')loadKuroCallMeetingChat(false);
 if(active==='settings')syncKuroCallSettingsPanel();
}
function syncKuroCallSettingsPanel(){
 const mic=$('#kuroCallSettingsMic'),camera=$('#kuroCallSettingsCamera'),connection=$('#kuroCallSettingsConnection'),mode=$('#kuroCallSettingsMode');
 if(mic)mic.textContent=!kuroLocalAudio?'未準備':kuroMicEnabled?'ON':'OFF';
 if(camera)camera.textContent=kuroLocalVideo&&kuroCameraEnabled?'ON':'OFF';
 if(connection)connection.textContent=kuroCallUiState==='connected'?'接続済み':kuroCallUiState==='outgoing'?'応答待ち':kuroCallUiState==='incoming'?'着信中':kuroCall?'接続中':'未接続';
 if(mode)mode.textContent=kuroCall?.mode==='video'?'ビデオ通話':'音声通話';
}
function formatKuroMeetingChatTime(value){
 if(value===undefined||value===null||value==='')return'';
 const n=Number(value),date=new Date(Number.isFinite(n)&&n>0?(n<1e12?n*1000:n):value);
 return Number.isNaN(date.getTime())?'':date.toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'});
}
function renderKuroCallMeetingChat(){
 const root=$('#kuroCallChatMessages');if(!root)return;
 root.replaceChildren();
 const items=kuroCallMeetingChatItems.slice(-60);
 if(!items.length){const empty=document.createElement('div');empty.className='kuro-meeting-chat-empty';empty.textContent='このトークにはまだメッセージがありません。';root.appendChild(empty);return}
 for(const message of items){
  const row=document.createElement('article'),meta=document.createElement('div'),bubble=document.createElement('div');
  const senderId=String(message.senderId||message.sender_id||message.senderUserId||message.sender_user_id||message.uid||'');
  const mine=message.mine===true||(!!senderId&&[ME?.id,ME?.userId,ME?.user_id].filter(Boolean).some(id=>String(id)===senderId));
  row.className='kuro-meeting-chat-item'+(mine?' is-mine':'');
  meta.className='kuro-meeting-chat-meta';
  const name=document.createElement('span');name.textContent=mine?'あなた':String(message.name||message.senderName||message.sender_name||message.authorName||'ユーザー');
  const time=document.createElement('time');time.textContent=formatKuroMeetingChatTime(message.ts||message.created_at||message.createdAt);
  meta.append(name,time);
  bubble.className='kuro-meeting-chat-bubble';
  bubble.textContent=String(message.text||message.body||((message.media||message.media_json)?'添付ファイル':''));
  row.append(meta,bubble);root.appendChild(row);
 }
 root.scrollTop=root.scrollHeight;
}
async function loadKuroCallMeetingChat(force=false){
 const callId=String(kuroCall?.callId||''),conversationId=String(kuroCall?.conversationId||'');
 if(!callId||!conversationId||typeof API?.messages!=='function')return;
 if(kuroCallMeetingChatBusy)return;
 if(!force&&kuroCallMeetingChatLoadedFor===callId)return;
 const request=++kuroCallMeetingChatRequest;kuroCallMeetingChatBusy=true;
 const root=$('#kuroCallChatMessages');if(root&&!kuroCallMeetingChatItems.length){root.replaceChildren();const hint=document.createElement('div');hint.className='kuro-meeting-chat-empty';hint.textContent='メッセージを読み込んでいます…';root.appendChild(hint)}
 try{
  const response=await API.messages(conversationId,null);
  if(request!==kuroCallMeetingChatRequest||!kuroCall||String(kuroCall.callId)!==callId)return;
  const items=Array.isArray(response)?response:(Array.isArray(response?.items)?response.items:[]);
  kuroCallMeetingChatItems=items.slice(-60);
  kuroCallMeetingChatLoadedFor=callId;renderKuroCallMeetingChat();
 }catch(error){
  console.warn('KURO meeting chat load failed:',error);
  if(root){root.replaceChildren();const hint=document.createElement('div');hint.className='kuro-meeting-chat-empty';hint.textContent='メッセージを読み込めませんでした。更新をお試しください。';root.appendChild(hint)}
 }finally{kuroCallMeetingChatBusy=false}
}
async function sendKuroCallMeetingChat(event){
 event?.preventDefault?.();
 const input=$('#kuroCallChatInput'),button=$('#kuroCallChatSend');
 const text=String(input?.value||'').trim(),callId=String(kuroCall?.callId||''),conversationId=String(kuroCall?.conversationId||'');
 if(!text||!callId||!conversationId||kuroCallMeetingChatBusy)return;
 if(typeof API?.sendMessage!=='function'){toast('会議チャットを利用できません');return}
 kuroCallMeetingChatBusy=true;if(button)button.disabled=true;
 const clientId=crypto.randomUUID(),optimistic={id:clientId,clientId,text,ts:Date.now(),mine:true,name:ME?.name||'あなた',pending:true};
 kuroCallMeetingChatItems.push(optimistic);renderKuroCallMeetingChat();
 if(input)input.value='';
 try{
  const response=await API.sendMessage(conversationId,{text,clientId});
  if(!kuroCall||String(kuroCall.callId)!==callId)return;
  const saved=response?.message||response||{};
  kuroCallMeetingChatItems=kuroCallMeetingChatItems.map(item=>String(item.id)===clientId?{...item,...saved,id:String(saved.id||clientId),text:String(saved.text??text),mine:true,name:String(saved.name||ME?.name||'あなた'),pending:false}:item);
  kuroCallMeetingChatLoadedFor=callId;renderKuroCallMeetingChat();
 }catch(error){
  kuroCallMeetingChatItems=kuroCallMeetingChatItems.filter(item=>String(item.id)!==clientId);
  renderKuroCallMeetingChat();if(input)input.value=text;
  toast(error?.message||'メッセージを送信できませんでした');
 }finally{kuroCallMeetingChatBusy=false;if(button)button.disabled=false;if(input)input.focus()}
}
function bindKuroCallMeetingUi(){
 const overlay=$('#kuroCallOverlay');if(!overlay||overlay.dataset.meetingUiBound==='true')return;
 overlay.dataset.meetingUiBound='true';
 $('#kuroCallParticipantsToggle')?.addEventListener('click',()=>syncKuroCallMeetingPanels(overlay.dataset.panel==='participants'?'none':'participants'));
 $('#kuroCallChatToggle')?.addEventListener('click',()=>syncKuroCallMeetingPanels(overlay.dataset.panel==='chat'?'none':'chat'));
 $('#kuroCallSettingsToggle')?.addEventListener('click',()=>syncKuroCallMeetingPanels(overlay.dataset.panel==='settings'?'none':'settings'));
 $('#kuroCallTabParticipants')?.addEventListener('click',()=>syncKuroCallMeetingPanels('participants'));
 $('#kuroCallTabChat')?.addEventListener('click',()=>syncKuroCallMeetingPanels('chat'));
 $('#kuroCallTabSettings')?.addEventListener('click',()=>syncKuroCallMeetingPanels('settings'));
 $('#kuroCallPanelClose')?.addEventListener('click',()=>syncKuroCallMeetingPanels('none'));
 $('#kuroCallChatRefresh')?.addEventListener('click',()=>loadKuroCallMeetingChat(true));
 $('#kuroCallChatForm')?.addEventListener('submit',sendKuroCallMeetingChat);
 $('#kuroCallLayoutToggle')?.addEventListener('click',()=>{
  const next=overlay.dataset.layout==='speaker'?'grid':'speaker';overlay.dataset.layout=next;
  const button=$('#kuroCallLayoutToggle');if(button){button.title=next==='speaker'?'ギャラリー表示に切り替える':'発言者を大きく表示';button.setAttribute('aria-label',button.title)}
 });
}
bindKuroCallMeetingUi();

export function syncKuroCallKeyboardOffset(){
 const viewport=window.visualViewport;
 const offset=viewport?Math.max(0,Math.round(window.innerHeight-viewport.height-viewport.offsetTop)):0;
 document.documentElement.style.setProperty('--kuro-call-keyboard-offset',offset+'px');
}
