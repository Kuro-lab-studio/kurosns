/* KURO SNS mobile settings module. Uses shared runtime state from core.js. */
function syncSettingsNav(){
  const nav=$('#settings-nav');if(!nav)return;
  let title=null,visible=0;
  const closeTitle=()=>{if(title)title.hidden=visible===0};
  [...nav.children].forEach(node=>{
    if(node.classList.contains('settings-nav-title')){closeTitle();title=node;visible=0;return}
    const entry=node._entry;node.hidden=!!(entry&&entry.hidden);if(!node.hidden)visible++;
  });
  closeTitle();
}
function setupSettingsLayout(){
  const view=$('.settings-view'),scroll=$('#settings-content');
  if(!view||!scroll)return;
  let card=$('#settings-account');
  if(!card){card=h('button','settings-account');card.type='button';card.id='settings-account';card.onclick=()=>{viewHandle=null;go('profile')};scroll.prepend(card)}
  card.replaceChildren();card.hidden=!ME;
  if(ME){const text=h('span','settings-account-text');text.append(h('b',null,ME.name||''),h('small',null,'@'+(ME.handle||'')+' ・ プロフィールを表示'));card.append(av(ME.name,52,ME.avatar),text,h('span','settings-chevron','›'))}
  let nav=$('#settings-nav');
  if(!nav){nav=h('nav','settings-nav');nav.id='settings-nav';nav.setAttribute('aria-label','設定項目');view.insertBefore(nav,scroll)}
  nav.replaceChildren();
  const entries=[...scroll.querySelectorAll('[data-settings-entry]')];
  const select=target=>{
    entries.forEach(entry=>entry.classList.toggle('settings-selected',entry===target));
    scroll.querySelectorAll('[data-settings-group]').forEach(group=>group.classList.toggle('settings-current',!!group.querySelector('.settings-selected')));
    [...nav.querySelectorAll('.settings-nav-item')].forEach(item=>item.setAttribute('aria-current',String(item._entry===target)));
  };
  let lastGroup=null;
  entries.forEach(entry=>{
    const group=entry.closest('[data-settings-group]');
    if(group!==lastGroup){lastGroup=group;nav.appendChild(h('div','settings-nav-title',(group&&group.querySelector('h2')||{}).textContent||''))}
    const icon=entry.querySelector('.settings-link-icon'),sub=entry.querySelector('small:not(.hint)');
    const item=h('button','settings-nav-item');item.type='button';item._entry=entry;
    const text=h('span','settings-nav-text');text.append(h('b',null,(entry.querySelector('b')||{}).textContent||''));
    if(sub)text.appendChild(h('small',null,sub.textContent));
    item.append(icon?icon.cloneNode(true):h('span','settings-link-icon'),text);
    const direct=entry.querySelector('a.settings-link,#settings-profile,#settings-logout');
    item.onclick=()=>{if(direct)direct.click();else select(entry)};
    nav.appendChild(item);
  });
  select(entries[0]);
  syncSettingsNav();
}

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
function setupKuroMotionSettings(){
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

export function loadSettingsPage(){
  const themeBox=$('#settings-theme'),densityBox=$('#settings-density'),blockedBox=$('#settings-blocked');
  if(!themeBox||!densityBox||!blockedBox)return;
  themeBox.replaceChildren();
  const themeRow=h('div','settings-row'),themeCopy=h('div','settings-copy');
  themeCopy.append(h('b',null,'テーマ'),h('small',null,'ライト・ダーク・端末設定に合わせる'));
  const themeActions=h('div','settings-actions');
  [['l','ライト'],['d','ダーク'],['s','システム']].forEach(([mode,label])=>{
    const button=h('button','settings-choice',label);button.type='button';button.setAttribute('aria-pressed',String(themeMode===mode));
    button.onclick=()=>{setTheme(mode);themeActions.querySelectorAll('button').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));};
    themeActions.appendChild(button);
  });
  themeRow.append(themeCopy,themeActions);themeBox.appendChild(themeRow);
  densityBox.replaceChildren();
  const densityRow=h('div','settings-row'),densityCopy=h('div','settings-copy');
  densityCopy.append(h('b',null,'投稿一覧の密度'),h('small',null,'ホームの投稿間隔を切り替えます'));
  const densityActions=h('div','settings-actions');
  [['standard','標準'],['compact','コンパクト']].forEach(([mode,label])=>{
    const button=h('button','settings-choice',label);button.type='button';button.setAttribute('aria-pressed',String((compactFeed?'compact':'standard')===mode));
    button.onclick=()=>{compactFeed=mode==='compact';try{localStorage.setItem(FEED_DENSITY_KEY,compactFeed?'compact':'standard')}catch(_){}applyFeedDensity();densityActions.querySelectorAll('button').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));};
    densityActions.appendChild(button);
  });
  densityRow.append(densityCopy,densityActions);densityBox.appendChild(densityRow);
  $('#settings-notifications').onclick=()=>openFeatureModal('preferences');
  const search=$('#settings-search');
  if(search){search.value='';search.oninput=()=>{const q=search.value.trim().toLowerCase();let shown=0;$$('[data-settings-group]').forEach(group=>{let count=0;group.querySelectorAll('[data-settings-entry]').forEach(entry=>{const visible=!q||entry.dataset.settingsEntry.toLowerCase().includes(q)||entry.textContent.toLowerCase().includes(q);entry.hidden=!visible;if(visible)count++});group.hidden=count===0;if(count)shown+=count});$('#settings-no-results').hidden=shown!==0;syncSettingsNav();};}
  $('#settings-profile').onclick=()=>{viewHandle=null;go('profile')};
  $('#settings-logout').onclick=()=>$('#logoutbtn').click();
  setupKuroMotionSettings();
  setupSettingsLayout();
  blockedBox.replaceChildren(h('small','hint','ブロック一覧を読み込んでいます…'));
  API.blockedUsers().then(users=>{
    if(!$('#view-settings').classList.contains('active'))return;
    blockedBox.replaceChildren();
    if(!users.length){blockedBox.appendChild(h('small','hint','ブロック中のユーザーはいません'));return}
    const list=h('div','safety-list');
    users.forEach(user=>{
      const item=h('div','safety-user');item.append(av(user.name,34,user.avatar),h('span',null,user.name+' @'+user.handle));
      item.appendChild(bx('解除','ghost',async()=>{
        try{await API.unblockUser(user.id);item.remove();toast('ブロックを解除しました');}
        catch(error){toast(error.message||'ブロックを解除できませんでした')}
      }));
      list.appendChild(item);
    });
    blockedBox.appendChild(list);
  }).catch(error=>{
    if($('#view-settings').classList.contains('active'))blockedBox.replaceChildren(h('small','hint','ブロック一覧を読み込めませんでした: '+(error.message||'不明なエラー')));
  });
}

export async function openFeatureModal(kind){
  const data=kind==='preferences'&&typeof API.notificationSettings==='function'?await API.notificationSettings():await API.prototypeData();
  if(kind==='drafts'){
    dlg('下書き管理',(box,close)=>{
      const editor=h('textarea','tool-textarea');editor.maxLength=200;editor.placeholder='投稿文を入力...';editor.value=ta.value||'';
      const saved=h('div','tool-entry-list');let editingId=null;
      const saveButton=bx('下書きを保存','',async()=>{
        const text=editor.value.trim();if(!text)return toast('下書きの内容を入力してください');
        if(editingId){const item=data.drafts.find(x=>String(x.id)===String(editingId));if(item){item.text=text;item.updatedAt=Date.now()}}
        else data.drafts.push({id:uid(),text,updatedAt:Date.now()});
        await API.savePrototypeData({drafts:data.drafts});editingId=null;editor.value='';saveButton.textContent='下書きを保存';draw();toast('下書きを保存しました');
      });
      const draw=()=>{
        saved.innerHTML='';
        data.drafts.slice().sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0)).forEach(item=>{
          const entry=h('div','tool-entry'),main=h('div','tool-entry-main');
          main.append(h('b',null,(item.text||'').slice(0,48)||'(空の下書き)'),h('small',null,new Date(item.updatedAt||0).toLocaleString('ja-JP')));
          const actions=h('div','tool-entry-actions');
          actions.append(bx('編集','ghost',()=>{editingId=item.id;editor.value=item.text||'';saveButton.textContent='変更を保存';editor.focus()}),bx('使う','ghost',()=>{ta.value=item.text||'';upd();close();go('home',true);ta.focus()}),bx('削除','ghost',async()=>{if(!await ask('この下書きを削除しますか？',false))return;data.drafts=data.drafts.filter(x=>String(x.id)!==String(item.id));if(String(editingId)===String(item.id)){editingId=null;editor.value='';saveButton.textContent='下書きを保存'}await API.savePrototypeData({drafts:data.drafts});draw();}));
          entry.append(main,actions);saved.appendChild(entry);
        });
        if(!saved.children.length)saved.appendChild(h('div','hint','保存した下書きはありません'));
      };
      box.append(fld('投稿内容',editor),row(bx('編集を解除','ghost',()=>{editingId=null;editor.value='';saveButton.textContent='下書きを保存'}),bx('キャンセル','ghost',close),saveButton),saved);draw();
    },true);
    return;
  }
  if(kind==='scheduled'){
    dlg('予約投稿（手動公開）',(box,close)=>{
      const editor=h('textarea','tool-textarea');editor.maxLength=200;editor.placeholder='予約する投稿内容';
      const date=h('input','tool-field');date.type='datetime-local';date.min=new Date(Date.now()+60000).toISOString().slice(0,16);
      const saved=h('div','tool-entry-list');let editingId=null;
      const saveButton=bx('予定を登録','',async()=>{
        const text=editor.value.trim(),at=new Date(date.value).getTime();
        if(!text||!Number.isFinite(at)||at<=Date.now())return toast('内容と未来の日時を入力してください');
        if(editingId){const item=data.scheduled.find(x=>String(x.id)===String(editingId));if(item){item.text=text;item.at=at;item.updatedAt=Date.now()}}
        else data.scheduled.push({id:uid(),text,at,createdAt:Date.now()});
        await API.savePrototypeData({scheduled:data.scheduled});editingId=null;editor.value='';date.value='';saveButton.textContent='予定を登録';draw();toast('投稿予定を保存しました（自動投稿はしません）');
      });
      const draw=()=>{
        saved.innerHTML='';
        data.scheduled.slice().sort((a,b)=>(a.at||0)-(b.at||0)).forEach(item=>{
          const entry=h('div','tool-entry'),main=h('div','tool-entry-main'),actions=h('div','tool-entry-actions');
          main.append(h('b',null,(item.text||'').slice(0,48)),h('small',null,new Date(item.at).toLocaleString('ja-JP')+' ・手動投稿待ち'));
          actions.append(bx('編集','ghost',()=>{editingId=item.id;editor.value=item.text||'';date.value=new Date(item.at-new Date(item.at).getTimezoneOffset()*60000).toISOString().slice(0,16);saveButton.textContent='予定を更新';editor.focus()}),bx('今すぐ投稿','ghost',async()=>{if(!await ask('この内容を今すぐ投稿しますか？',false))return;try{await API.createPost({text:item.text});data.scheduled=data.scheduled.filter(x=>String(x.id)!==String(item.id));await API.savePrototypeData({scheduled:data.scheduled});draw();await loadFeed();toast('投稿しました')}catch(error){toast(error.message||'投稿できませんでした。予約内容は保持されています')}}),bx('取り消し','ghost',async()=>{if(!await ask('この予約を取り消しますか？',false))return;data.scheduled=data.scheduled.filter(x=>String(x.id)!==String(item.id));if(String(editingId)===String(item.id)){editingId=null;editor.value='';date.value='';saveButton.textContent='予定を登録'}await API.savePrototypeData({scheduled:data.scheduled});draw();toast('予約を取り消しました')}));
          entry.append(main,actions);saved.appendChild(entry);
        });
        if(!saved.children.length)saved.appendChild(h('div','hint','予約はまだありません'));
      };
      box.append(fld('投稿内容',editor),fld('投稿予定日時',date),row(bx('編集を解除','ghost',()=>{editingId=null;editor.value='';date.value='';saveButton.textContent='予定を登録'}),bx('キャンセル','ghost',close),saveButton),saved);draw();
    },true);
    return;
  }
  if(kind==='polls'){
    dlg('アンケート・投票',(box,close)=>{
      const question=inp('',100,'質問を入力'),options=[inp('',50,'選択肢1'),inp('',50,'選択肢2')],list=h('div','tool-entry-list');
      const draw=()=>{
        list.innerHTML='';
        data.polls.slice().reverse().forEach(poll=>{
          poll.options=Array.isArray(poll.options)?poll.options:[];poll.votes=Array.isArray(poll.votes)?poll.votes:poll.options.map(()=>0);
          while(poll.votes.length<poll.options.length)poll.votes.push(0);
          const card=h('div','tool-entry-main');card.style.cssText='border:1px solid var(--line);border-radius:12px;padding:12px';card.appendChild(h('b',null,poll.question||'アンケート'));
          const total=poll.votes.reduce((sum,value)=>sum+(Number(value)||0),0);
          poll.options.forEach((option,index)=>{
            const votes=Number(poll.votes[index])||0,percent=total?Math.round(votes/total*100):0;
            const vote=bx('','',async()=>{if(poll.voted)return toast('この試作投票には回答済みです');poll.votes[index]=votes+1;poll.voted=true;poll.votedIndex=index;await API.savePrototypeData({polls:data.polls});draw();});
            vote.className='tool-poll-choice';vote.setAttribute('aria-pressed',String(poll.voted&&Number(poll.votedIndex)===index));vote.disabled=!!poll.voted;
            const meter=h('span','tool-poll-meter');meter.style.width=percent+'%';vote.append(meter,h('span','tool-poll-label',option),h('b',null,votes+'票 · '+percent+'%'));card.appendChild(vote);
          });
          card.appendChild(h('small',null,'合計 '+total+'票 · '+(poll.voted?'回答済み':'未回答')+' · ローカル集計'));list.appendChild(card);
        });
        if(!list.children.length)list.appendChild(h('div','hint','試作アンケートはありません'));
      };
      box.append(fld('質問',question),sec('選択肢'),...options.map((option,index)=>fld('選択肢 '+(index+1),option)),row(bx('キャンセル','ghost',close),bx('アンケートを作成','',async()=>{
        const q=question.value.trim(),opts=options.map(x=>x.value.trim()).filter(Boolean);if(!q||opts.length<2)return toast('質問と2つ以上の選択肢が必要です');
        data.polls.push({id:uid(),question:q,options:opts,votes:opts.map(()=>0),voted:false,votedIndex:null,createdAt:Date.now()});await API.savePrototypeData({polls:data.polls});question.value='';options.forEach(x=>x.value='');draw();toast('アンケートを作成しました');
      })),list);draw();
    },true);
    return;
  }
  if(kind==='lists'){
    dlg('カスタムリスト管理',(box,close)=>{
      const name=inp('',40,'リスト名'),handles=h('textarea','tool-textarea');handles.placeholder='ユーザーIDを1行に1つ入力（@は省略可）';
      const list=h('div','tool-entry-list');let editingId=null;
      const saveButton=bx('リストを作成','',async()=>{
        const title=name.value.trim();if(!title)return toast('リスト名を入力してください');
        const ids=[...new Set(handles.value.split(/[\n,]+/).map(x=>x.trim().replace(/^@/,'')).filter(Boolean))];
        if(editingId){const item=data.lists.find(x=>String(x.id)===String(editingId));if(item){item.name=title;item.handles=ids;item.updatedAt=Date.now()}}
        else data.lists.push({id:uid(),name:title,handles:ids,createdAt:Date.now()});
        await API.savePrototypeData({lists:data.lists});editingId=null;name.value='';handles.value='';saveButton.textContent='リストを作成';draw();toast('リストを保存しました');
      });
      const draw=()=>{
        list.innerHTML='';
        data.lists.slice().reverse().forEach(item=>{
          const entry=h('div','tool-entry'),main=h('div','tool-entry-main');main.append(h('b',null,item.name),h('small',null,(item.handles||[]).map(x=>'@'+x).join(' ・ ')||'メンバー未設定'));
          const actions=h('div','tool-entry-actions');
          actions.append(bx('編集','ghost',()=>{editingId=item.id;name.value=item.name||'';handles.value=(item.handles||[]).join('\n');saveButton.textContent='リストを更新';name.focus()}),bx('削除','ghost',async()=>{if(!await ask('「'+item.name+'」を削除しますか？',false))return;data.lists=data.lists.filter(x=>String(x.id)!==String(item.id));if(String(editingId)===String(item.id)){editingId=null;name.value='';handles.value='';saveButton.textContent='リストを作成'}await API.savePrototypeData({lists:data.lists});draw();toast('リストを削除しました')}));
          entry.append(main,actions);list.appendChild(entry);
        });
        if(!list.children.length)list.appendChild(h('div','hint','リストはまだありません。上から新しいリストを作成できます。'));
      };
      box.append(fld('リスト名',name),fld('メンバーID',handles),row(bx('編集を解除','ghost',()=>{editingId=null;name.value='';handles.value='';saveButton.textContent='リストを作成'}),bx('キャンセル','ghost',close),saveButton),list);draw();
    },true);
    return;
  }
  if(kind==='events'){
    dlg('イベント管理',(box,close)=>{
      const title=inp('',80,'イベント名'),date=h('input','tool-field');date.type='datetime-local';
      const place=inp('',100,'場所・オンラインURL'),description=h('textarea','tool-textarea');description.placeholder='イベントの説明や参加方法';
      const list=h('div','tool-entry-list');
      const draw=()=>{list.innerHTML='';data.events.slice().sort((a,b)=>a.at-b.at).forEach(event=>{const entry=h('div','tool-entry'),main=h('div','tool-entry-main');main.append(h('b',null,event.title),h('small',null,new Date(event.at).toLocaleString('ja-JP')+' ・ '+event.place));entry.append(main,bx('削除','ghost',async()=>{data.events=data.events.filter(x=>x.id!==event.id);await API.savePrototypeData({events:data.events});draw();}));list.appendChild(entry)});if(!list.children.length)list.appendChild(h('div','hint','イベントはまだありません'))};
      box.append(fld('イベント名',title),fld('開催日時',date),fld('場所',place),fld('説明',description),row(bx('キャンセル','ghost',close),bx('イベントを保存','',async()=>{const at=new Date(date.value).getTime();if(!title.value.trim()||!Number.isFinite(at)||!place.value.trim())return toast('イベント名・日時・場所を入力してください');data.events.push({id:uid(),title:title.value.trim(),at,place:place.value.trim(),description:description.value.trim()});await API.savePrototypeData({events:data.events});draw();toast('イベントを保存しました')})),list);draw();
    },true);
    return;
  }
  if(kind==='search'){
    dlg('投稿を詳しく検索',(box,close)=>{
      const query=inp('',100,'キーワード'),author=inp('',40,'投稿者名またはID'),tag=inp('',40,'ハッシュタグ'),after=h('input','tool-field'),before=h('input','tool-field'),sort=h('select','tool-field'),media=h('input');
      after.type=before.type='date';media.type='checkbox';
      [['latest','新しい順'],['popular','人気順']].forEach(([value,label])=>{const option=h('option',null,label);option.value=value;sort.appendChild(option)});
      const results=h('div','tool-entry-list'),mediaLabel=h('label','tool-choice');mediaLabel.append(media,document.createTextNode('画像付き投稿のみ'));
      const status=h('div','hint','キーワード・投稿者・タグ・期間・画像の有無で絞り込めます。');
      const reset=bx('条件をクリア','ghost',()=>{query.value='';author.value='';tag.value='';after.value='';before.value='';media.checked=false;sort.value='latest';results.innerHTML='';status.textContent='検索条件を入力してください'});
      const run=async()=>{
        if(after.value&&before.value&&after.value>before.value)return toast('開始日は終了日以前にしてください');
        const needle=normalizeSearchTag(tag.value);if(tag.value.trim()&&!needle)return toast('ハッシュタグの形式が正しくありません');
        const response=await API.feed({q:query.value.trim(),tag:needle,limit:50}),authorNeedle=author.value.trim().replace(/^@/,'').toLowerCase(),from=after.value?new Date(after.value+'T00:00:00').getTime():0,to=before.value?new Date(before.value+'T23:59:59').getTime():Infinity;
        const items=(response.items||[]).filter(post=>{const text=String(post.text||''),handle=String(post.handle||'').toLowerCase(),name=String(post.name||'').toLowerCase();return (!authorNeedle||handle.includes(authorNeedle)||name.includes(authorNeedle))&&(!needle||postHashtagMatches(text,needle))&&(post.ts||0)>=from&&(post.ts||0)<=to&&(!media.checked||!!post.img)});
        if(sort.value==='popular')items.sort((a,b)=>((b.likes||0)+(b.reposts||0)*2+(b.replies||0)*2)-((a.likes||0)+(a.reposts||0)*2+(a.replies||0)*2)||(b.ts||0)-(a.ts||0));else items.sort((a,b)=>(b.ts||0)-(a.ts||0));
        results.innerHTML='';status.textContent=items.length+'件が一致しました（検索結果は最大50件）';items.forEach(post=>results.appendChild(postEl(post,false)));if(!items.length)results.appendChild(h('div','hint','条件に一致する投稿はありません'));
      };
      box.append(fld('キーワード',query),fld('投稿者名・ID',author),fld('ハッシュタグ',tag),fld('投稿日（開始）',after),fld('投稿日（終了）',before),fld('並び順',sort),mediaLabel,row(bx('検索','',run),reset,bx('閉じる','ghost',close)),status,results);
    },true);
    return;
  }
  if(kind==='preferences'){
    dlg('通知・ミュート設定',(box,close)=>{
      const labels=[['follow','フォロー通知'],['mention','メンション通知'],['reply','返信通知'],['like','いいね通知'],['dm','DM通知'],['community','コミュニティ通知']],checks=[];
      box.appendChild(sec('受け取る通知'));
      labels.forEach(([key,label])=>{const line=h('label','tool-choice'),check=h('input');check.type='checkbox';check.checked=data.notificationPrefs[key]!==false;line.append(check,document.createTextNode(label));checks.push([key,check]);box.appendChild(line)});
      let mutedWords=[...new Set((data.mutedWords||[]).map(x=>String(x).trim().toLowerCase()).filter(Boolean))].slice(0,50);
      const wordInput=inp('',40,'ミュートするキーワード'),wordCount=h('small','hint',mutedWords.length+'/50件'),wordList=h('div','muted-word-list');
      const drawWords=()=>{
        wordList.innerHTML='';wordCount.textContent=mutedWords.length+'/50件';
        mutedWords.forEach(word=>{
          const chip=h('span','muted-word-chip',word),remove=h('button',null,'×');remove.type='button';remove.setAttribute('aria-label',word+'を削除');
          remove.onclick=()=>{mutedWords=mutedWords.filter(item=>item!==word);drawWords()};
          chip.appendChild(remove);wordList.appendChild(chip);
        });
        if(!mutedWords.length)wordList.appendChild(h('small','hint','ミュート中のキーワードはありません'));
      };
      const addWord=()=>{const word=wordInput.value.trim().toLowerCase();if(!word)return;if(mutedWords.includes(word)){toast('そのキーワードは登録済みです');return}if(mutedWords.length>=50){toast('登録できるキーワードは50件までです');return}mutedWords.push(word);wordInput.value='';drawWords()};
      const addButton=bx('追加','ghost',addWord);wordInput.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();addWord()}});
      box.append(sec('ミュートワード'),fld('キーワード',wordInput),row(addButton),wordCount,wordList,row(bx('キャンセル','ghost',close),bx('設定を保存','',async()=>{
        const notificationPrefs={...data.notificationPrefs};checks.forEach(([key,check])=>notificationPrefs[key]=check.checked);
        if(typeof API.saveNotificationSettings==='function')await API.saveNotificationSettings({notificationPrefs,mutedWords});else await API.savePrototypeData({notificationPrefs,mutedWords});close();await Promise.all([loadNotifs(),badges(true)]);toast('通知設定を保存しました');
      })));
      drawWords();
    },true);
  }
}
