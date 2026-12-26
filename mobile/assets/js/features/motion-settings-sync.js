/* Shared motion preference synchronization and settings controls. */
const KURO_MOTION_STORAGE_KEY='kuro-sns-motion-settings-v1';
const KURO_MOTION_ACCOUNT_STORAGE_KEY='kuro-sns-motion-account-v1';
const KURO_MOTION_DEFAULTS=Object.freeze({allOff:false,transitionsOff:false,hoverOff:false,loadingOff:false,decorationsOff:false,autoplayOff:false});
function cleanKuroMotionSettings(value){
  const source=value&&typeof value==='object'&&!Array.isArray(value)?value:{};
  return Object.fromEntries(Object.keys(KURO_MOTION_DEFAULTS).map(key=>[key,source[key]===true]));
}
function readKuroMotionSettings(){
  try{return cleanKuroMotionSettings(JSON.parse(localStorage.getItem(KURO_MOTION_STORAGE_KEY)||'{}'))}
  catch(_){return{...KURO_MOTION_DEFAULTS}}
}
function hasLocalKuroMotionSettings(account=''){
  try{
    if(localStorage.getItem(KURO_MOTION_STORAGE_KEY)===null)return false;
    const owner=localStorage.getItem(KURO_MOTION_ACCOUNT_STORAGE_KEY)||'';
    return !owner||!account||owner===String(account);
  }catch(_){return false}
}
let kuroMotionSettings=readKuroMotionSettings();
let kuroMotionRevision=0;
let kuroMotionAccount='';
let kuroMotionRemotePromise=null;
let kuroMotionRemoteSettings=null;
let kuroMotionSaveQueue=Promise.resolve();
let kuroMotionObserver=window.__kuroMotionAutoplayObserver||null;
function processKuroMotionVideos(node,restore=false){
  if(!node||node.nodeType!==1)return;
  const selector=restore?'video[data-kuro-autoplay-disabled="true"]':'video[autoplay]';
  const videos=[];
  if(node.matches&&node.matches(selector))videos.push(node);
  if(node.querySelectorAll)videos.push(...node.querySelectorAll(selector));
  videos.forEach(video=>{
    if(restore){
      video.removeAttribute('data-kuro-autoplay-disabled');
      video.setAttribute('autoplay','');
      if(video.muted||video.hasAttribute('muted'))video.play().catch(()=>{});
    }else if(video.hasAttribute('autoplay')){
      video.dataset.kuroAutoplayDisabled='true';
      video.removeAttribute('autoplay');
      try{video.pause()}catch(_){}
    }
  });
}
function applyKuroMotionSettings(value){
  const settings=cleanKuroMotionSettings(value),root=document.documentElement;
  root.classList.toggle('kuro-motion-all-off',settings.allOff);
  root.classList.toggle('kuro-motion-transitions-off',settings.transitionsOff);
  root.classList.toggle('kuro-motion-hover-off',settings.hoverOff);
  root.classList.toggle('kuro-motion-loading-off',settings.loadingOff);
  root.classList.toggle('kuro-motion-decorations-off',settings.decorationsOff);
  const stopAutoplay=settings.autoplayOff;
  if(stopAutoplay){
    processKuroMotionVideos(document.documentElement);
    if(!kuroMotionObserver&&typeof MutationObserver==='function'){
      kuroMotionObserver=new MutationObserver(records=>{
        records.forEach(record=>record.addedNodes.forEach(node=>{
          if(node&&node.nodeType===1&&(node.matches?.('video[autoplay]')||node.querySelector?.('video[autoplay]')))processKuroMotionVideos(node);
        }));
      });
      kuroMotionObserver.observe(document.documentElement,{childList:true,subtree:true});
      window.__kuroMotionAutoplayObserver=kuroMotionObserver;
    }
  }else{
    if(kuroMotionObserver){kuroMotionObserver.disconnect();kuroMotionObserver=null;window.__kuroMotionAutoplayObserver=null}
    document.querySelectorAll('video[data-kuro-autoplay-disabled="true"]').forEach(video=>processKuroMotionVideos(video,true));
  }
}
function saveLocalKuroMotionSettings(){
  try{
    localStorage.setItem(KURO_MOTION_STORAGE_KEY,JSON.stringify(kuroMotionSettings));
    const account=String(ME&&(ME.id||ME.userId||ME.user_id||ME.handle)||'');
    if(account)localStorage.setItem(KURO_MOTION_ACCOUNT_STORAGE_KEY,account);
  }catch(_){if(typeof toast==='function')toast('この端末に設定を保存できませんでした')}
}
function saveKuroMotionSettingsToAccount(baseSettings){
  const payload={
    notificationPrefs:baseSettings&&baseSettings.notificationPrefs||{},
    mutedWords:Array.isArray(baseSettings&&baseSettings.mutedWords)?baseSettings.mutedWords:[],
    motionSettings:kuroMotionSettings
  };
  return API.saveNotificationSettings(payload).then(saved=>{
    kuroMotionRemoteSettings=saved;
    return saved;
  });
}
function ensureKuroMotionRemoteSettings(){
  const account=String(ME&&(ME.id||ME.userId||ME.user_id||ME.handle)||'');
  if(!account||!API||typeof API.notificationSettings!=='function')return Promise.resolve(null);
  if(kuroMotionAccount===account&&kuroMotionRemotePromise)return kuroMotionRemotePromise;
  kuroMotionAccount=account;
  const hadLocal=hasLocalKuroMotionSettings(account);
  let savedOwner='';
  try{savedOwner=localStorage.getItem(KURO_MOTION_ACCOUNT_STORAGE_KEY)||''}catch(_){}
  if(savedOwner&&savedOwner!==account){
    kuroMotionSettings={...KURO_MOTION_DEFAULTS};
    applyKuroMotionSettings(kuroMotionSettings);
  }
  const startRevision=kuroMotionRevision;
  kuroMotionRemotePromise=API.notificationSettings().then(async remote=>{
    if(!ME||String(ME.id||ME.userId||ME.user_id||ME.handle||'')!==account)return null;
    kuroMotionRemoteSettings=remote||{};
    if(kuroMotionRevision!==startRevision){
      saveLocalKuroMotionSettings();
      return saveKuroMotionSettingsToAccount(kuroMotionRemoteSettings);
    }
    if(remote&&remote.motionSettingsConfigured===true){
      kuroMotionSettings=cleanKuroMotionSettings(remote.motionSettings);
      saveLocalKuroMotionSettings();
      applyKuroMotionSettings(kuroMotionSettings);
      if(typeof renderKuroMotionControls==='function')renderKuroMotionControls();
    }else if(hadLocal){
      saveLocalKuroMotionSettings();
      return saveKuroMotionSettingsToAccount(kuroMotionRemoteSettings);
    }else{
      kuroMotionSettings={...KURO_MOTION_DEFAULTS};
      saveLocalKuroMotionSettings();
      applyKuroMotionSettings(kuroMotionSettings);
      if(typeof renderKuroMotionControls==='function')renderKuroMotionControls();
    }
    return kuroMotionRemoteSettings;
  }).catch(error=>{
    console.warn('KURO SNS motion settings sync failed:',error);
    kuroMotionRemoteSettings=null;
    kuroMotionRemotePromise=null;
    return null;
  });
  return kuroMotionRemotePromise;
}
export function syncKuroMotionSettingsForAccount(){
  return ensureKuroMotionRemoteSettings();
}
function queueKuroMotionAccountSave(){
  if(!ME||!API||typeof API.saveNotificationSettings!=='function')return;
  kuroMotionSaveQueue=kuroMotionSaveQueue.then(async()=>{
    let remote=await ensureKuroMotionRemoteSettings();
    if(!remote)throw new Error('アカウント設定を読み込めませんでした');
    const same=remote.motionSettingsConfigured===true&&JSON.stringify(cleanKuroMotionSettings(remote.motionSettings))===JSON.stringify(kuroMotionSettings);
    if(!same)remote=await saveKuroMotionSettingsToAccount(remote);
  }).catch(error=>{
    console.warn('KURO SNS motion settings save failed:',error);
    if(typeof toast==='function')toast('端末には保存しましたが、アカウントへの同期に失敗しました');
  });
}
let renderKuroMotionControls=()=>{};
export function setupKuroMotionSettings(){
  const densityBox=$('#settings-density');
  const densityEntry=densityBox&&densityBox.closest('.settings-entry');
  const group=densityEntry&&densityEntry.closest('.settings-group');
  if(!densityEntry||!group)return;
  let entry=$('#settings-motion-entry');
  if(!entry){
    entry=h('div','settings-entry');entry.id='settings-motion-entry';
    entry.dataset.settingsEntry='アニメーション 動作 視覚効果 画面遷移 ホバー ボタン ローディング 背景 装飾 動画 自動再生';
    const row=h('div','settings-setting-row'),icon=h('span','settings-link-icon','✦');
    const body=h('div','settings-setting-body');
    body.append(h('b',null,'アニメーション・動作'),h('small',null,'画面効果や動画の自動再生を調整します'));
    const options=h('div','kuro-motion-options');options.id='kuro-motion-options';
    body.appendChild(options);row.append(icon,body);entry.appendChild(row);
    densityEntry.after(entry);
  }
  const options=$('#kuro-motion-options',entry);
  const definitions=[
    ['allOff','すべてのアニメーションをOFF'],
    ['transitionsOff','画面遷移・フェード効果をOFF'],
    ['hoverOff','ホバー・ボタン演出をOFF'],
    ['loadingOff','ローディングアニメーションをOFF'],
    ['decorationsOff','背景・装飾アニメーションをOFF'],
    ['autoplayOff','動画の自動再生をOFF']
  ];
  renderKuroMotionControls=()=>{
    options.replaceChildren();
    definitions.forEach(([key,label])=>{
      const option=h('label','kuro-motion-option'),text=h('span','kuro-motion-option-label',label);
      const input=h('input');input.type='checkbox';input.checked=!!kuroMotionSettings[key];
      input.setAttribute('aria-label',label);
      const switchUi=h('span','kuro-motion-switch');switchUi.setAttribute('aria-hidden','true');
      input.addEventListener('change',()=>{
        kuroMotionSettings=cleanKuroMotionSettings({...kuroMotionSettings,[key]:input.checked});
        kuroMotionRevision++;
        saveLocalKuroMotionSettings();
        applyKuroMotionSettings(kuroMotionSettings);
        renderKuroMotionControls();
        queueKuroMotionAccountSave();
      });
      option.append(text,input,switchUi);options.appendChild(option);
    });
  };
  renderKuroMotionControls();
  applyKuroMotionSettings(kuroMotionSettings);
  void ensureKuroMotionRemoteSettings();
}
applyKuroMotionSettings(kuroMotionSettings);
