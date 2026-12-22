/* KURO SNS mobile profile module. Uses shared runtime state from core.js. */
export async function showRelationships(handle,kind){
  if(typeof API.relationships!=='function')return toast('フォロー一覧はローカルモードで利用できます');
  try{
    const result=await API.relationships(handle);
    const followers=Array.isArray(result.followers)?result.followers:[];
    const following=Array.isArray(result.following)?result.following:[];
    const ownProfile=String(handle)===String(ME.handle);
    dlg(kind==='followers'?'フォロワー':'フォロー中',(box,close)=>{
      const desktopView=typeof window.matchMedia!=='function'||window.matchMedia('(min-width: 761px)').matches;
      if(!desktopView){
        const items=kind==='followers'?followers:following;
        const search=inp('',60,'名前・IDで検索'),list=h('div','tool-entry-list'),status=h('div','hint',(items||[]).length+'人');
        const render=()=>{
          list.innerHTML='';
          const query=search.value.trim().toLowerCase();
          (items||[]).filter(person=>!query||String(person.name||'').toLowerCase().includes(query)||String(person.handle||'').toLowerCase().includes(query)).forEach(person=>{
            const rowEl=h('div','tool-entry'),main=h('div','tool-entry-main'),actions=h('div','tool-entry-actions');
            main.append(h('b',null,person.name||'ユーザー'),h('small',null,'@'+(person.handle||'')));
            if(String(person.id)!==String(ME.id)){
              const follow=bx(person.viewerFollows?'フォロー中':'フォロー','ghost',async()=>{
                follow.disabled=true;
                try{await followAndPush(person.handle,!person.viewerFollows,person.id);person.viewerFollows=!person.viewerFollows;follow.textContent=person.viewerFollows?'フォロー中':'フォロー';await badges(true);toast('フォロー状態を更新しました')}
                catch(error){toast(error.message||'フォローを更新できませんでした')}
                finally{follow.disabled=false}
              });
              actions.append(follow,bx('プロフィール','ghost',()=>{close();openUser(person.handle)}));
            }
            rowEl.append(av(person.name||'ユーザー',38,person.avatar),main,actions);list.appendChild(rowEl);
          });
          status.textContent=list.children.length+'人を表示中';
          if(!list.children.length)list.appendChild(h('div','hint',items?.length?'一致するユーザーはいません':'まだユーザーはいません'));
        };
        search.addEventListener('input',render);box.append(fld('検索',search),status,list);render();
        return;
      }
      box.classList.add('relationship-workspace');
      $('#workspace-description').textContent='ユーザーを検索し、フォロー状態やプロフィールを確認できます。';
      let activeKind=kind==='followers'?'followers':'following';
      const tabs=h('div','relationship-tabs');
      const toolbar=h('div','relationship-toolbar');
      const searchLabel=h('label','relationship-search-wrap');
      const search= h('input','relationship-search');
      search.type='search';search.maxLength=80;search.placeholder='名前・ユーザーIDで検索';search.setAttribute('aria-label','名前・ユーザーIDで検索');
      searchLabel.append(ic('search'),search);
      const status=h('div','relationship-summary');
      const list=h('div','relationship-grid');
      const tabFollowers=h('button','relationship-tab');
      const tabFollowing=h('button','relationship-tab');
      tabFollowers.type=tabFollowing.type='button';
      tabFollowers.setAttribute('role','tab');tabFollowing.setAttribute('role','tab');
      tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','フォロー関係');
      tabs.append(tabFollowers,tabFollowing);
      toolbar.append(searchLabel,status);
      const getPeople=()=>activeKind==='followers'?followers:following;
      function render(){
        const source=getPeople(),query=search.value.trim().toLocaleLowerCase();
        const filtered=source.filter(person=>{
          const name=String(person.name||'').toLocaleLowerCase();
          const id=String(person.handle||'').toLocaleLowerCase();
          return !query||name.includes(query)||id.includes(query);
        });
        tabFollowers.textContent='フォロワー  '+followers.length;
        tabFollowing.textContent='フォロー中  '+following.length;
        tabFollowers.classList.toggle('on',activeKind==='followers');
        tabFollowing.classList.toggle('on',activeKind==='following');
        tabFollowers.setAttribute('aria-selected',String(activeKind==='followers'));
        tabFollowing.setAttribute('aria-selected',String(activeKind==='following'));
        status.textContent=query?filtered.length+'人 / '+source.length+'人':'全'+source.length+'人';
        list.replaceChildren();
        if(!filtered.length){
          const empty=h('div','relationship-empty',query?'一致するユーザーがいません':(activeKind==='followers'?'まだフォロワーはいません':'まだフォロー中のユーザーはいません'));
          list.appendChild(empty);
          return;
        }
        filtered.forEach(person=>{
          const card=h('article','relationship-card');
          const profile=h('button','relationship-profile');
          profile.type='button';
          profile.setAttribute('aria-label',(person.name||'ユーザー')+' のプロフィールを表示');
          const identity=h('span','relationship-identity');
          const name=h('b',null,person.name||'ユーザー');
          const userId=h('small',null,'@'+(person.handle||''));
          const badges=h('span','relationship-badges');
          if(person.isMutual)badges.appendChild(h('span','relationship-badge mutual','相互フォロー'));
          else if(person.viewerFollows)badges.appendChild(h('span','relationship-badge','フォロー中'));
          identity.append(name,userId,badges);
          profile.append(av(person.name||'ユーザー',54,person.avatar),identity);
          profile.onclick=()=>{close();openUser(person.handle)};
          const actions=h('div','relationship-actions');
          if(String(person.id)!==String(ME.id)){
            const follow=h('button','relationship-follow'+(person.viewerFollows?' following':''));
            follow.type='button';
            follow.textContent=person.viewerFollows?'フォロー中':'フォローする';
            follow.setAttribute('aria-pressed',String(!!person.viewerFollows));
            follow.onclick=async()=>{
              const next=!person.viewerFollows;
              if(!next&&typeof window.confirm==='function'&&!window.confirm(person.name+' さんのフォローを解除しますか？'))return;
              follow.disabled=true;
              try{
                await followAndPush(person.handle,next,person.id);
                person.viewerFollows=next;
                if(ownProfile&&activeKind==='following'&&!next){
                  const index=following.findIndex(item=>String(item.id)===String(person.id));
                  if(index>=0)following.splice(index,1);
                }
                render();
                await badges(true);
                toast(next?'フォローしました':'フォローを解除しました');
              }catch(error){
                toast(error.message||'フォロー状態を更新できませんでした');
              }finally{
                follow.disabled=false;
              }
            };
            actions.appendChild(follow);
          }
          card.append(profile,actions);
          list.appendChild(card);
        });
      }
      tabFollowers.onclick=()=>{activeKind='followers';render()};
      tabFollowing.onclick=()=>{activeKind='following';render()};
      search.addEventListener('input',render);
      box.append(tabs,toolbar,list);
      render();
      search.focus();
    },true);
  }catch(error){toast(error.message||'フォロー一覧を読み込めませんでした')}
}

export function safeProfileExternalUrl(value){
  const raw=String(value||'').trim();
  if(!raw)return '';
  try{
    const url=new URL(raw);
    if(url.protocol!=='https:'||url.username||url.password||url.href.length>500)return '';
    return url.href;
  }catch(_){return ''}
}

export function renderPublicProfileExternalAccounts(container,rows){
  const existing=container.querySelector('.profile-external-accounts');
  if(existing)existing.remove();
  const visible=(Array.isArray(rows)?rows:[]).filter(row=>row&&row.is_public===true);
  if(!visible.length)return;
  const section=h('section','profile-external-accounts');
  section.setAttribute('aria-label','公開外部アカウント');
  section.appendChild(h('h3','profile-external-title','外部アカウント'));
  const list=h('div','profile-external-links');
  visible.forEach(row=>{
    const service=String(row.service_name||'外部サービス').trim().slice(0,40);
    const accountName=String(row.account_name||'').trim().slice(0,80);
    if(!service||!accountName)return;
    const label=(PROFILE_EXTERNAL_CATEGORY_ICONS[row.category]||PROFILE_EXTERNAL_CATEGORY_ICONS.other)+' '+service+' · '+accountName;
    const href=safeProfileExternalUrl(row.profile_url);
    const chip=href?h('a','profile-external-chip'):h('span','profile-external-chip');
    chip.textContent=label;
    if(href){chip.href=href;chip.target='_blank';chip.rel='noopener noreferrer'}
    if(row.verified===true)chip.appendChild(h('small','profile-external-verified','✓ 本人確認済み'));
    list.appendChild(chip);
  });
  if(list.children.length){
    section.appendChild(list);
    const manager=container.querySelector('.profile-external-manager');
    container.insertBefore(section,manager||null);
  }
}

export function mountProfileExternalAccountManager(container,userId,requestId){
  if(!container||!userId||!supabaseAuth)return;
  container.replaceChildren();
  const panel=h('section','profile-external-manager');
  panel.appendChild(h('h3','profile-external-manager-heading','連携アカウント'));
  panel.appendChild(h('p','profile-external-manager-note','公開をONにしたアカウントだけがプロフィールに表示されます。OAuth本人確認はX・Discord・GitHub・Google・Appleに対応しています。DiscordでKURO SNSにログイン済みの場合は、その既存のDiscordログイン連携を再利用するため、通常はもう一度ログインする必要はありません。認証後は外部サービスが返したアカウント情報に置き換わり、名前やURLの手入力だけでは本人確認済みになりません。外部サービスのパスワードや認証コードはKURO SNSに入力しないでください。'));
  const form=h('form','profile-external-manager-form');
  const grid=h('div','profile-external-form-grid');
  const makeField=(label,type,placeholder,maxLength)=>{
    const wrap=h('label','profile-external-field',label);
    const input=document.createElement(type==='select'?'select':'input');
    if(type!=='select')input.type=type;
    if(placeholder)input.placeholder=placeholder;
    if(maxLength)input.maxLength=maxLength;
    wrap.appendChild(input);
    return {wrap,input};
  };
  const category=makeField('カテゴリー','select');
  [['game','ゲーム'],['social','SNS・ソーシャル'],['streaming','配信'],['other','その他']].forEach(([value,label])=>{
    const option=document.createElement('option');option.value=value;option.textContent=label;category.input.appendChild(option);
  });
  const service=makeField('サービス名','text','例：Steam、LINE、Discord',40);
  const accountName=makeField('アカウント名・ユーザーID','text','サービス上の表示名やID',80);
  const profileUrl=makeField('プロフィールURL（任意）','url','https://...',500);
  [category,service,accountName,profileUrl].forEach(field=>grid.appendChild(field.wrap));
  const publicLabel=h('label','profile-external-public-check');
  const publicInput=document.createElement('input');publicInput.type='checkbox';publicInput.checked=false;
  publicLabel.append(publicInput,document.createTextNode('公開プロフィールに表示する'));
  const actions=h('div','profile-external-form-actions');
  const submit=h('button','primary','アカウントを追加');submit.type='submit';
  const cancel=h('button',null,'編集をキャンセル');cancel.type='button';cancel.hidden=true;
  actions.append(submit,cancel);
  const status=h('p','profile-external-manager-status','');
  status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  form.append(grid,publicLabel,actions,status);
  const rowList=h('div','profile-external-row-list');
  panel.append(form,rowList);container.appendChild(panel);

  let rows=[];
  let verifiedByAccountId=new Map();
  let busy=false;
  let editingId=null;
  const setStatus=(message,type='')=>{
    status.textContent=message||'';
    status.className='profile-external-manager-status'+(type?' '+type:'');
  };
  const resetForm=()=>{
    editingId=null;form.reset();publicInput.checked=false;
    submit.textContent='アカウントを追加';cancel.hidden=true;
  };
  const oauthProviderForRow=row=>{
    const service=String(row&&row.service_name||'').trim().toLowerCase().replace(/[\s._-]+/g,'');
    const aliases={x:'x',twitter:'x',discord:'discord',github:'github',githubcom:'github',google:'google',apple:'apple',appleid:'apple'};
    return aliases[service]||'';
  };
  const refreshVerificationStatus=async()=>{
    const {data,error}=await supabaseAuth.functions.invoke('external-account-verification',{body:{action:'status'}});
    if(error)throw error;
    const verified=Array.isArray(data&&data.verifiedAccounts)?data.verifiedAccounts:[];
    verifiedByAccountId=new Map(verified.map(item=>[String(item.account_id),item]));
  };
  const renderRows=()=>{
    rowList.replaceChildren();
    if(!rows.length){
      rowList.appendChild(h('p','profile-external-manager-status','まだ連携アカウントはありません。上から追加できます。'));return;
    }
    rows.forEach(row=>{
      const item=h('article','profile-external-row'),main=h('div','profile-external-row-main');
      const verified=verifiedByAccountId.get(String(row.id));
      main.append(h('strong',null,String(row.service_name||'外部サービス')),
        h('small',null,(PROFILE_EXTERNAL_CATEGORY_LABELS[row.category]||'その他')+' · '+String(row.account_name||'')),
        h('small',null,row.is_public?'公開プロフィールに表示中':'非公開'));
      if(verified)main.appendChild(h('small','profile-external-verified','✓ 本人確認済み · '+String(verified.provider_username||'')));
      const rowActions=h('div','profile-external-row-actions');
      const actions=[['edit','編集',''],['toggle',row.is_public?'非公開にする':'公開にする','']];
      if(oauthProviderForRow(row))actions.push([verified?'unverify':'verify',verified?'確認を解除':'本人確認する','']);
      actions.push(['delete','削除','danger']);
      actions.forEach(([action,label,extra])=>{
        const button=h('button',extra,label);button.type='button';
        button.dataset.externalAction=action;button.dataset.externalId=String(row.id||'');rowActions.appendChild(button);
      });
      item.append(main,rowActions);rowList.appendChild(item);
    });
  };
  const ensureOwner=async()=>{
    const {data,error}=await supabaseAuth.auth.getUser();
    if(error)throw error;
    const user=data&&data.user;
    if(!user||String(user.id)!==String(userId))throw new Error('ログイン情報を確認できません。KUROLAB共通アカウントで再ログインしてください。');
    return user;
  };
  const migrateLegacySocialLinks=async user=>{
    const legacy=ME&&String(ME.id)===String(user.id)&&ME.socials&&typeof ME.socials==='object'?ME.socials:{};
    const names={x:'X',instagram:'Instagram',discord:'Discord',line:'LINE'};
    const pending=[],remaining={};
    Object.entries(names).forEach(([key,serviceName])=>{
      const raw=String(legacy[key]||'').trim();
      if(!raw)return;
      let safeUrl='';
      try{
        const parsed=new URL(raw);
        if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)throw new Error('invalid');
        parsed.protocol='https:';
        safeUrl=safeProfileExternalUrl(parsed.href);
      }catch(_){}
      if(!safeUrl){remaining[key]=raw;return}
      if(rows.some(row=>safeProfileExternalUrl(row.profile_url)===safeUrl))return;
      let account=serviceName;
      try{
        const parsed=new URL(safeUrl),last=parsed.pathname.split('/').filter(Boolean).pop();
        account=last?decodeURIComponent(last).replace(/^@/,'').slice(0,80):parsed.hostname.replace(/^www\./,'').slice(0,80);
      }catch(_){}
      pending.push({user_id:user.id,category:'social',service_name:serviceName,account_name:account||serviceName,profile_url:safeUrl,is_public:true,updated_at:new Date().toISOString()});
    });
    if(pending.length){
      const {data,error}=await supabaseAuth.from(PROFILE_EXTERNAL_ACCOUNT_TABLE).insert(pending)
        .select('id,category,service_name,account_name,profile_url,is_public,updated_at');
      if(error)throw error;
      rows=rows.concat(Array.isArray(data)?data:[]);
    }
    if(Object.keys(legacy).some(key=>Object.prototype.hasOwnProperty.call(names,key)&&legacy[key])||pending.length){
      const {error}=await supabaseAuth.from('profiles').update({social_links:remaining}).eq('id',user.id);
      if(error){
        console.warn('KURO SNS legacy social links were imported but the old profile fields could not be cleared:',error);
        if(ME&&String(ME.id)===String(user.id))ME={...ME,socials:legacy};
      }else if(ME&&String(ME.id)===String(user.id)){
        ME={...ME,socials:remaining};
      }
    }
    return Object.keys(remaining).length?'HTTPSへ移行できない旧リンクがあります。HTTPSのプロフィールURLで追加してください。':'';
  };
  const loadRows=async()=>{
    const user=await ensureOwner();
    const {data,error}=await supabaseAuth.from(PROFILE_EXTERNAL_ACCOUNT_TABLE)
      .select('id,category,service_name,account_name,profile_url,is_public,updated_at')
      .eq('user_id',user.id).order('updated_at',{ascending:false}).limit(PROFILE_EXTERNAL_ACCOUNT_LIMIT);
    if(error)throw error;
    if(requestId!==profileLoadId||!container.isConnected||!$('#view-profile-edit').classList.contains('active'))return '';
    rows=Array.isArray(data)?data:[];
    const migrationWarning=await migrateLegacySocialLinks(user);
    if(requestId!==profileLoadId||!container.isConnected||!$('#view-profile-edit').classList.contains('active'))return '';
    let verificationWarning='',callbackMessage='';
    const pendingId=new URLSearchParams(window.location.search).get('external-account-verify');
    if(pendingId){
      try{
        const pendingRow=rows.find(row=>String(row.id)===String(pendingId));
        if(!pendingRow)throw new Error('本人確認する外部アカウントが見つかりません。');
        const provider=oauthProviderForRow(pendingRow);
        if(!provider)throw new Error('このサービスのOAuth本人確認には未対応です。');
        const {data,error}=await supabaseAuth.functions.invoke('external-account-verification',{body:{action:'verify',accountId:pendingRow.id,provider}});
        if(error)throw error;
        if(!data||data.ok!==true)throw new Error(data&&data.error||'OAuth認証後の本人確認に失敗しました。');
        const {data:canonicalRows,error:canonicalRowsError}=await supabaseAuth.from(PROFILE_EXTERNAL_ACCOUNT_TABLE)
          .select('id,category,service_name,account_name,profile_url,is_public,updated_at')
          .eq('user_id',user.id).order('updated_at',{ascending:false}).limit(PROFILE_EXTERNAL_ACCOUNT_LIMIT);
        if(canonicalRowsError)throw canonicalRowsError;
        rows=Array.isArray(canonicalRows)?canonicalRows:[];
        callbackMessage='OAuth認証が完了し、外部サービスが返したアカウント情報で本人確認しました。';
      }catch(error){
        console.warn('KURO SNS OAuth callback verification failed:',error);
        verificationWarning=error&&error.message||'OAuth認証後の本人確認に失敗しました。';
      }finally{
        const cleanedUrl=new URL(window.location.href);
        cleanedUrl.searchParams.delete('external-account-verify');
        window.history.replaceState(window.history.state,'',cleanedUrl.pathname+cleanedUrl.search+cleanedUrl.hash);
      }
    }
    try{await refreshVerificationStatus()}catch(error){console.warn('KURO SNS external-account verification status unavailable:',error);verificationWarning=verificationWarning||'本人確認状態を取得できませんでした。再読み込みしてください。';}
    if(requestId!==profileLoadId||!container.isConnected||!$('#view-profile-edit').classList.contains('active'))return '';
    renderRows();
    return migrationWarning||verificationWarning||callbackMessage;
  };
  cancel.addEventListener('click',resetForm);
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy)return;
    const categoryValue=category.input.value,serviceValue=String(service.input.value||'').trim();
    const accountValue=String(accountName.input.value||'').trim(),rawUrl=String(profileUrl.input.value||'').trim();
    const safeUrl=safeProfileExternalUrl(rawUrl);
    if(!Object.prototype.hasOwnProperty.call(PROFILE_EXTERNAL_CATEGORY_LABELS,categoryValue)){setStatus('カテゴリーを選択してください。','error');return}
    if(!serviceValue||serviceValue.length>40||!accountValue||accountValue.length>80){setStatus('サービス名は40文字以内、アカウント名は80文字以内で入力してください。','error');return}
    if(rawUrl&&!safeUrl){setStatus('URLは認証情報を含まないHTTPSのURLを入力してください。','error');return}
    if(!editingId&&rows.length>=PROFILE_EXTERNAL_ACCOUNT_LIMIT){setStatus('登録できる外部アカウントは最大30件です。','error');return}
    busy=true;submit.disabled=true;cancel.disabled=true;setStatus('保存中…');
    try{
      const user=await ensureOwner();
      const values={category:categoryValue,service_name:serviceValue,account_name:accountValue,profile_url:safeUrl,is_public:publicInput.checked,updated_at:new Date().toISOString()};
      if(editingId){
        const {data,error}=await supabaseAuth.from(PROFILE_EXTERNAL_ACCOUNT_TABLE).update(values).eq('id',editingId).eq('user_id',user.id).select('id').maybeSingle();
        if(error)throw error;if(!data)throw new Error('更新できるアカウントが見つかりません。再読み込みしてください。');
      }else{
        const {data,error}=await supabaseAuth.from(PROFILE_EXTERNAL_ACCOUNT_TABLE).insert({...values,user_id:user.id}).select('id').single();
        if(error)throw error;if(!data)throw new Error('アカウントを保存できませんでした。');
      }
      resetForm();const migrationWarning=await loadRows();
      setStatus(migrationWarning||'外部アカウントを保存しました。',migrationWarning?'error':'success');
    }catch(error){
      console.error('KURO SNS external account save failed:',error);setStatus(error&&error.message||'保存できませんでした。','error');
    }finally{busy=false;submit.disabled=false;cancel.disabled=false;if(!editingId)submit.textContent='アカウントを追加'}
  });
  rowList.addEventListener('click',async event=>{
    const button=event.target.closest('[data-external-action]');
    if(!button||busy)return;
    const row=rows.find(item=>String(item.id)===String(button.dataset.externalId||''));
    if(!row)return;
    const action=button.dataset.externalAction;
    if(action==='verify'||action==='unverify'){
      busy=true;button.disabled=true;
      try{
        const user=await ensureOwner();
        if(action==='verify'){
          const provider=oauthProviderForRow(row);
          if(!provider)throw new Error('このサービスのOAuth本人確認には未対応です。');
          const {data:identityData,error:identityError}=await supabaseAuth.auth.getUserIdentities();
          if(identityError)throw identityError;
          const identities=Array.isArray(identityData&&identityData.identities)?identityData.identities:[];
          const alreadyLinked=identities.some(identity=>String(identity.provider||'').toLowerCase()===provider);
          if(alreadyLinked)setStatus(provider==='discord'?'既存のDiscordログイン連携を確認しています…':'連携済みOAuthアカウントを確認しています…');
          if(!alreadyLinked){
            const redirect=new URL(window.location.href);
            redirect.searchParams.set('external-account-verify',String(row.id));
            const {error:linkError}=await supabaseAuth.auth.linkIdentity({provider,options:{redirectTo:redirect.toString()}});
            if(linkError)throw new Error('OAuth連携を開始できませんでした。Supabase AuthでManual Linkingを有効にし、'+provider+'のOAuthプロバイダー設定を確認してください。詳細: '+(linkError.message||'認証エラー'));
            return;
          }
          const {data,error}=await supabaseAuth.functions.invoke('external-account-verification',{body:{action:'verify',accountId:row.id,provider}});
          if(error)throw error;
          if(!data||data.ok!==true)throw new Error(data&&data.error||'本人確認に失敗しました。');
          await loadRows();
          setStatus('本人確認が完了しました。','success');
        }else{
          const {data,error}=await supabaseAuth.functions.invoke('external-account-verification',{body:{action:'unverify',accountId:row.id}});
          if(error)throw error;
          if(!data||data.ok!==true)throw new Error(data&&data.error||'本人確認を解除できませんでした。');
          await loadRows();
          setStatus('本人確認を解除しました。','success');
        }
      }catch(error){
        console.error('KURO SNS external-account OAuth verification failed:',error);
        setStatus(error&&error.message||'本人確認に失敗しました。','error');
      }finally{busy=false;button.disabled=false}
      return;
    }
    if(action==='edit'){
      editingId=row.id;category.input.value=row.category||'other';
      service.input.value=row.service_name||'';accountName.input.value=row.account_name||'';
      profileUrl.input.value=row.profile_url||'';publicInput.checked=row.is_public===true;
      submit.textContent='変更を保存';cancel.hidden=false;service.input.focus();return;
    }
    if(action==='delete'&&!window.confirm('この外部アカウントを削除しますか？'))return;
    busy=true;button.disabled=true;
    try{
      const user=await ensureOwner();
      if(action==='toggle'){
        const {data,error}=await supabaseAuth.from(PROFILE_EXTERNAL_ACCOUNT_TABLE).update({is_public:!row.is_public,updated_at:new Date().toISOString()})
          .eq('id',row.id).eq('user_id',user.id).select('id').maybeSingle();
        if(error)throw error;if(!data)throw new Error('公開設定を変更できませんでした。再読み込みしてください。');
      }else if(action==='delete'){
        const {data,error}=await supabaseAuth.from(PROFILE_EXTERNAL_ACCOUNT_TABLE).delete().eq('id',row.id).eq('user_id',user.id).select('id').maybeSingle();
        if(error)throw error;if(!data)throw new Error('削除できるアカウントが見つかりません。再読み込みしてください。');
        if(String(editingId||'')===String(row.id))resetForm();
      }
      const migrationWarning=await loadRows();
      setStatus(migrationWarning|| (action==='delete'?'外部アカウントを削除しました。':row.is_public?'非公開に変更しました。':'公開プロフィールに表示する設定にしました。'),migrationWarning?'error':'success');
    }catch(error){
      console.error('KURO SNS external account action failed:',error);setStatus(error&&error.message||'操作に失敗しました。','error');
    }finally{busy=false;button.disabled=false}
  });
  busy=true;setStatus('読み込み中…');
  loadRows().then(warning=>setStatus(warning||'連携アカウントを管理できます。',warning?'error':'')).catch(error=>{
    console.warn('KURO SNS external account manager load failed:',error);setStatus(error&&error.message||'連携アカウントを読み込めませんでした。','error');
  }).finally(()=>{busy=false});
}

export async function loadPublicExternalAccounts(userId,requestId,container){
  if(!supabaseAuth||!userId||!container)return;
  try{
    const {data,error}=await supabaseAuth.from(PROFILE_EXTERNAL_ACCOUNT_TABLE)
      .select('id,category,service_name,account_name,profile_url,is_public')
      .eq('user_id',String(userId))
      .eq('is_public',true)
      .order('updated_at',{ascending:false})
      .limit(PROFILE_EXTERNAL_ACCOUNT_LIMIT);
    if(error)throw error;
    const accounts=Array.isArray(data)?data:[];
    let verifiedIds=new Set();
    if(accounts.length){
      const {data:verificationRows,error:verificationError}=await supabaseAuth.from('account_external_account_verifications')
        .select('account_id,provider,provider_username,verified_at')
        .in('account_id',accounts.map(row=>row.id));
      if(verificationError)console.warn('KURO SNS public external-account verification load failed:',verificationError);
      else verifiedIds=new Set((Array.isArray(verificationRows)?verificationRows:[]).map(row=>String(row.account_id)));
    }
    if(requestId!==profileLoadId||!$('#view-profile').classList.contains('active'))return;
    renderPublicProfileExternalAccounts(container,accounts.map(row=>({...row,verified:verifiedIds.has(String(row.id))})));
  }catch(error){
    console.warn('KURO SNS public external accounts could not be loaded:',error);
  }
}

export async function loadProfile(options={}){
  const preserveScroll=options.preserveScroll===true,scrollRoot=$('#view-profile .profwrap'),oldScrollTop=scrollRoot?scrollRoot.scrollTop:0;
  const requestId=++profileLoadId,requestedHandle=viewHandle;
  const currentUser=ME||await API.me();
  if(requestId!==profileLoadId||!$('#view-profile').classList.contains('active'))return;
  ME=currentUser;if(!ME)return;paintMe();
  const u=await API.user(requestedHandle||ME.handle);
  if(requestId!==profileLoadId||!$('#view-profile').classList.contains('active')||!u)return;
  const pv=av(u.name,120,u.avatar);pv.style.width='100%';pv.style.height='100%';pv.style.boxSizing='border-box';pv.style.margin='0';pv.style.flex='none';pv.style.fontWeight='900';pv.style.border='3px solid var(--accent)';$('#pavatar').replaceChildren(pv);
  const profileName=$('#pname');profileName.textContent=u.name;
  if(u.isBot){const botBadge=h('span','profile-bot-badge','BOT');botBadge.style.cssText='display:inline-flex;align-items:center;margin-left:8px;padding:3px 7px;border-radius:6px;background:#5865f2;color:#fff;font-size:10px;line-height:1.2;vertical-align:middle';profileName.appendChild(botBadge)}
  $('#pid').textContent='@'+u.handle;$('#pbio').textContent=u.bio||'';
  const profileBanner=$('#view-profile .banner');
  if(profileBanner){
    let cover=profileBanner.querySelector('.bot-profile-banner');
    if(u.banner){
      if(!cover){cover=document.createElement('img');cover.className='bot-profile-banner';cover.alt='';cover.loading='lazy';cover.decoding='async';cover.style.cssText='position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0';profileBanner.prepend(cover)}
      cover.src=u.banner;
    }else if(cover)cover.remove();
    profileBanner.querySelectorAll(':scope > i').forEach(shape=>{shape.hidden=!!u.banner});
  }
  const relation=$('#prelation');relation.innerHTML='';
  if(u.isMutual)relation.appendChild(h('span','discover-badge mutual','相互フォロー'));
  if(u.commonFollowing&&u.commonFollowing.length){
    relation.appendChild(h('span','', '共通フォロー:'));
    u.commonFollowing.slice(0,4).forEach(person=>{
      const link=h('button','profile-common-link',person.name);link.type='button';link.onclick=()=>openUser(person.handle);relation.appendChild(link);
    });
    if(u.commonFollowing.length>4)relation.appendChild(h('span','', 'ほか'+(u.commonFollowing.length-4)+'人'));
  }
  const pl=$('#plink');pl.innerHTML='';
  if(u.link){const a=h('a','lnk','Webサイト');a.href=u.link;a.target='_blank';a.rel='noopener noreferrer';pl.appendChild(a)}
  const socialLabels={x:'X',instagram:'Instagram',github:'GitHub',youtube:'YouTube',discord:'Discord',tiktok:'TikTok'};
  for(const [key,value] of Object.entries(u.socials||{})){
    if(!socialLabels[key]||!/^https:\/\//i.test(String(value||'')))continue;
    const a=h('a','lnk',socialLabels[key]);a.href=value;a.target='_blank';a.rel='noopener noreferrer';a.style.marginLeft='10px';pl.appendChild(a);
  }
  // Linked-account rows belong only to human Supabase accounts; Bot links are saved in the Bot profile itself.
  if(!u.isBot)loadPublicExternalAccounts(u.id,requestId,pl);
  const canEditHumanProfile=!!u.isMe&&!u.isBot;
  $('#editbtn').style.display=$('#logoutbtn').style.display=canEditHumanProfile?'':'none';
  const profileSettingsButton=$('#profile-settings-btn');if(profileSettingsButton)profileSettingsButton.hidden=!u.isMe||u.isBot;
  const fb=$('#followbtn'),canInteractWithProfile=!u.isMe&&!u.isBot;fb.style.display=$('#dmbtn').style.display=canInteractWithProfile?'':'none';fb.textContent=u.isFollowing?'フォロー中':'フォローする';fb.className='btn'+(u.isFollowing?' ghost':'');
  fb.setAttribute('aria-pressed',String(!!u.isFollowing));
  fb.onclick=async()=>{fb.disabled=true;try{await followAndPush(u.handle,!u.isFollowing,u.id);await loadProfile();await loadDiscover();await loadUsers();await badges()}catch(error){toast(error.message||'フォローを更新できませんでした')}finally{fb.disabled=false}};
  $('#dmbtn').onclick=async()=>{const c=await API.createConv(u.handle);go('chat');selectConv(c)};
  const r=u.isBot?{items:[]}:await API.feed({author:u.id});
  if(requestId!==profileLoadId||!$('#view-profile').classList.contains('active'))return;
  let relationshipCounts=null;
  if(!u.isBot&&typeof API.relationships==='function'){
    try{
      const relationData=await API.relationships(u.handle);
      relationshipCounts={
        followers:Array.isArray(relationData.followers)?relationData.followers.length:null,
        following:Array.isArray(relationData.following)?relationData.following.length:null
      };
    }catch(error){console.warn('プロフィールのフォロー数取得に失敗しました:',error)}
  }
  if(requestId!==profileLoadId||!$('#view-profile').classList.contains('active'))return;
  const st=$('#pstats');st.innerHTML='';
  [['投稿',u.posts,'posts'],['フォロワー',relationshipCounts?.followers??u.followers??0,'followers'],['フォロー中',relationshipCounts?.following??u.following??0,'following']].forEach(([l,n,key])=>{
    const clickable=!u.isBot&&key!=='posts'&&typeof API.relationships==='function';
    const item=h(clickable?'button':'span',clickable?'pstat-action':'');
    if(clickable){item.type='button';item.setAttribute('aria-label',l+'一覧を表示');item.onclick=()=>showRelationships(u.handle,key)}
    item.append(h('b',null,Number(n)||0),document.createTextNode(' '+l));
    st.appendChild(item);
  });
  const pb2=$('#pbody'),g=$('#grid'),listsBox=$('#profile-lists');pb2.innerHTML='';g.innerHTML='';listsBox.innerHTML='';
  r.items.sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||(b.ts||0)-(a.ts||0));
  r.items.forEach(p=>{pb2.appendChild(postEl(p));const media=postMediaList(p)[0];if(media){const url=safeImg(media.url);if(url){const tile=h('div','tile');if(media.type==='video'){const video=h('video');video.src=url;video.controls=true;video.playsInline=true;video.preload='metadata';tile.appendChild(video)}else{const image=h('img');image.src=url;tile.appendChild(image)}g.appendChild(tile)}}});
  if(!r.items.length)pb2.appendChild(h('div','hint','まだ投稿がありません'));
  if(u.isMe&&!REMOTE){
    const localData=await API.prototypeData(),head=h('div','profile-list-head'),manage=bx('リストを管理','ghost',()=>openFeatureModal('lists'));
    head.append(h('span',null,'自分で作成したカスタムリスト'),manage);listsBox.appendChild(head);
    (localData.lists||[]).forEach(item=>{
      const card=h('div','profile-list-card');card.appendChild(h('b',null,item.name));
      card.appendChild(h('small',null,(item.handles||[]).map(handle=>'@'+handle).join(' ・ ')||'メンバー未設定'));
      card.onclick=()=>openFeatureModal('lists');card.style.cursor='pointer';listsBox.appendChild(card);
    });
    if(!localData.lists.length)listsBox.appendChild(h('div','hint','カスタムリストはまだありません。「リストを管理」から作成できます。'));
  }else listsBox.appendChild(h('div','hint','他のユーザーのリスト表示は、今後の公開範囲設定とAPI対応後に利用できます。'));
  pb2.style.display=ptab===0?'':'none';g.style.display=ptab===1?'':'none';listsBox.style.display=ptab===2?'':'none';
  if(preserveScroll&&scrollRoot)scrollRoot.scrollTop=oldScrollTop;
}

export function profileEditValues(){
  // Keep legacy profile.social_links intact for backwards compatibility; linked accounts are managed in account_external_accounts.
  return {name:$('#ename').value.trim(),bio:$('#ebio').value.trim(),link:$('#elink').value.trim(),socials:ME&&ME.socials&&typeof ME.socials==='object'?ME.socials:{},avatar:eav};
}

export function profileEditHasChanges(){return profileEditSnapshot!==null&&JSON.stringify(profileEditValues())!==profileEditSnapshot}

export function paintProfileEditor(){
  const values=profileEditValues(),displayName=values.name||'名前',bio=values.bio;
  $('#eavatarpreview').replaceChildren(av(displayName,104,eav));
  $('#eprofilepreview-avatar').replaceChildren(av(displayName,44,eav));
  $('#eprofilepreview-name').textContent=displayName;
  $('#eprofilepreview-handle').textContent='@'+(ME&&ME.handle||'');
  $('#eprofilepreview-bio').textContent=bio||'自己紹介はまだありません。';
  const previewLink=$('#eprofilepreview-link'),link=values.link;
  previewLink.hidden=!link;previewLink.textContent=link;previewLink.href=link||'#';
  $('#ebio-count').textContent=bio.length+' / 160';
  $('#esave-top').disabled=!profileEditHasChanges();
  $('#esave-bottom').disabled=!profileEditHasChanges();
}

export function validateProfileEditUrls(values){
  if(!values.link)return true;
  try{const url=new URL(values.link);if(!['http:','https:'].includes(url.protocol)||!url.hostname)throw new Error('invalid');}
  catch(_){toast('ウェブサイトのURLを https:// から入力してください');$('#elink').focus();return false}
  return true;
}

export async function saveProfileEdit(){
  const values=profileEditValues();
  if(!values.name)return toast('名前を入力してください');
  if(!validateProfileEditUrls(values))return;
  if(!profileEditHasChanges())return;
  const buttons=[$('#esave-top'),$('#esave-bottom')];buttons.forEach(button=>{button.disabled=true;button.textContent='保存中…'});
  try{
    ME=await API.updateMe(values);
    saveMobileProfileSnapshot();
    profileEditSnapshot=null;
    toast('プロフィールを保存しました');
    go('profile',true);
  }catch(error){
    toast(error.message||'プロフィールを保存できませんでした');
    buttons.forEach((button,index)=>{button.textContent=index?'変更を保存':'保存'});
    paintProfileEditor();
  }
}
