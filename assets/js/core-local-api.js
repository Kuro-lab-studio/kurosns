/* Loaded on demand for non-remote development runtimes. */
// Create the browser-only demo login only in unconfigured non-production builds.
if(LOCAL_DEMO_MODE_ALLOWED&&!$('#llocalform')){
  const panel=$('#auth-login-panel');
  if(panel){
    const form=h('div','auth-form');form.id='llocalform';
    const identifierLabel=h('label',null,'IDまたは名前');identifierLabel.htmlFor='local-lidentifier';
    const identifier=h('input');identifier.id='local-lidentifier';identifier.type='text';identifier.required=true;identifier.maxLength=40;identifier.autocomplete='username';identifier.placeholder='IDまたは表示名';identifierLabel.appendChild(identifier);
    const passwordLabel=h('label',null,'パスワード');passwordLabel.htmlFor='local-lpass';
    const password=h('input');password.id='local-lpass';password.type='password';password.required=true;password.minLength=6;password.autocomplete='current-password';password.placeholder='パスワード（6文字以上）';passwordLabel.appendChild(password);
    const note=h('p','auth-description','開発・テスト環境専用のローカルモードです。公式サイトのアカウントや他の端末とは共有されません。');
    const submit=h('button','auth-primary','はじめる');submit.type='button';submit.dataset.submit='';
    form.append(identifierLabel,passwordLabel,note,submit);
    const switcher=$('#auth-login-switch',panel);panel.insertBefore(form,switcher||null);
  }
}
const LocalAPI={
  me:async()=>{const d=db();if(!d||d.out)return null;ensureDemoData(d);put(d);return{...d.user,posts:d.posts.filter(p=>p.uid===d.user.id).length}},
  stories:async()=>{const d=db();if(!Array.isArray(d.stories))d.stories=[];const active=d.stories.filter(s=>s.expiresAt>Date.now());if(active.length!==d.stories.length){d.stories=active;put(d)}return active.map(s=>({...s,reactions:Object.fromEntries(Object.entries(s.reactions||{}).map(([emoji,ids])=>[emoji,Array.isArray(ids)?ids.slice():[]])),mine:String(s.uid)===String(d.user.id)}))},
  createStory:async b=>mut(d=>{d.stories=d.stories||[];const ts=Date.now(),s={id:uid(),uid:d.user.id,name:d.user.name,handle:d.user.handle,avatar:d.user.avatar||'',text:b.text||'',img:b.img||'',ts,expiresAt:ts+86400000,mine:true};d.stories.push(s);return s}),
  deleteStory:async id=>mut(d=>{d.stories=(d.stories||[]).filter(s=>s.id!==id)}),
  reactStory:async(id,emoji)=>mut(d=>{
    const story=(d.stories||[]).find(item=>String(item.id)===String(id));
    if(!story||String(story.uid)===String(d.user.id))throw friendly('このストーリーにはリアクションできません');
    story.reactions=story.reactions||{};
    const userId=String(d.user.id),current=(story.reactions[emoji]||[]).map(String),already=current.includes(userId);
    Object.keys(story.reactions).forEach(key=>{
      story.reactions[key]=(story.reactions[key]||[]).filter(value=>String(value)!==userId);
      if(!story.reactions[key].length)delete story.reactions[key];
    });
    if(!already)(story.reactions[emoji]=story.reactions[emoji]||[]).push(userId);
    return {...story,reactions:Object.fromEntries(Object.entries(story.reactions).map(([key,ids])=>[key,ids.slice()]))};
  }),

  login:async({identifier,password})=>{
    let d=db();
    const value=String(identifier||'').trim().replace(/^@/,'');
    if(!value)throw friendly('IDまたは名前を入力してください');
    if(!d)d={user:{id:uid(),name:value,handle:value.toLowerCase().replace(/[^a-z0-9_]/g,'_').slice(0,20)||'kuro_user',bio:'',link:''},posts:[],stories:[],comms:[{id:uid(),name:'はじめてのコミュニティ',channels:[{id:uid(),name:'雑談'}]}],chm:{},convs:[],msgs:{},notifs:[{id:uid(),text:'Kuro SNS へようこそ!',ts:Date.now(),read:false}]};
    else if(d.user&&!([d.user.id,d.user.handle,d.user.name].some(v=>String(v||'').toLowerCase()===value.toLowerCase())))throw friendly('IDまたは名前が一致しません');
    if(!password||password.length<6)throw friendly('パスワードは6文字以上で入力してください');
    const salt=d.localAuth&&d.localAuth.salt?d.localAuth.salt:(()=>{const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')})();
    const digest=await hashLocalPassword(password,salt);
    if(d.localAuth&&d.localAuth.hash&&d.localAuth.hash!==digest)throw friendly('パスワードが正しくありません');
    d.localAuth={salt,hash:digest};
    d.out=false;ensureDemoData(d);put(d);return d.user
  },
  logout:async()=>{const d=db();if(d){d.out=true;put(d)}},
  updateMe:async b=>mut(d=>{Object.assign(d.user,b);d.posts.forEach(p=>{if(p.uid===d.user.id)p.name=d.user.name});return d.user}),
  feed:async({q,cursor,author,tab,collectionId,tag,limit})=>{
    const d=db(),i=+cursor||0,pageSize=Math.min(50,Math.max(1,Number(limit)||20)),blocked=new Set((d.blockedUsers||[]).map(String)),query=(q||'').toLowerCase(),hashtag=tag?normalizeSearchTag(tag):'',collectionMap=d.prototypes?.postCollectionMap||{},collectionNames=new Map((d.prototypes?.savedCollections||[]).map(item=>[String(item.id),String(item.name||'')]));
    const mutedTerms=(d.prototypes?.mutedWords||[]).map(term=>String(term).trim().toLowerCase()).filter(Boolean);
    let a=d.posts.filter(p=>{
      const assigned=String(collectionMap[p.id]||'');
      const collectionMatch=!collectionId||(collectionId==='__uncategorized__'?!assigned:assigned===String(collectionId));
      return !p.parent&&!blocked.has(String(p.uid))&&!mutedTerms.some(term=>(p.text||'').toLowerCase().includes(term))&&(!author||String(p.uid)===String(author))&&(tab!=='saved'||p.saved)&&(tab!=='following'||(d.following||[]).map(String).includes(String(p.uid)))&&(!query||(p.text||'').toLowerCase().includes(query))&&(!tag||(hashtag&&postHashtagMatches(p.text,hashtag)))&&collectionMatch;
    });
    const followedIds=new Set((d.following||[]).map(String)),viewerTags=new Set(),quoteCounts=new Map(),now=Date.now();
    d.posts.filter(post=>String(post.uid)===String(d.user.id)).forEach(post=>{
      for(const match of String(post.text||'').matchAll(/[#＃]([\p{L}\p{N}_]{1,30})/gu))viewerTags.add(match[1].normalize('NFKC').toLocaleLowerCase());
    });
    d.posts.forEach(post=>{if(post.quotePostId){const id=String(post.quotePostId);quoteCounts.set(id,(quoteCounts.get(id)||0)+1)}});
    const timeOf=post=>Number(post.ts)||0;
    const engagementOf=post=>Math.max(0,Number(post.likes)||0)*2+Math.max(0,Number(post.reposts)||0)*3+Math.max(0,Number(post.replies)||0)*2+Math.max(Math.max(0,Number(post.quoteCount)||0),quoteCounts.get(String(post.id))||0)*2;
    const ageHoursOf=post=>Math.max(0,(now-timeOf(post))/3600000);
    const interestOf=post=>[...String(post.text||'').matchAll(/[#＃]([\p{L}\p{N}_]{1,30})/gu)].reduce((count,match)=>count+(viewerTags.has(match[1].normalize('NFKC').toLocaleLowerCase())?1:0),0);
    if(tab==='popular'){
      a.sort((x,y)=>engagementOf(y)-engagementOf(x)||timeOf(y)-timeOf(x));
    }else if(!tab||tab==='recommended'){
      const recommendationScore=post=>engagementOf(post)*0.7+12*Math.exp(-ageHoursOf(post)/72)+interestOf(post)*6+(followedIds.has(String(post.uid))?1:0);
      a.sort((x,y)=>recommendationScore(y)-recommendationScore(x)||timeOf(y)-timeOf(x));
    }else{
      a.sort((x,y)=>timeOf(y)-timeOf(x));
    }
    const items=a.slice(i,i+pageSize).map(p=>{
      const quoted=d.posts.find(item=>p.quotePostId&&String(item.id)===String(p.quotePostId));
      const quoteProfile=quoted?((quoted.uid===d.user.id)?d.user:(d.users||[]).find(user=>String(user.id)===String(quoted.uid))||{}):{};
      return {...p,avatar:String(p.uid)===String(d.user.id)?d.user.avatar:(d.users||[]).find(u=>String(u.id)===String(p.uid))?.avatar||'',mine:String(p.uid)===String(d.user.id),collectionId:String(collectionMap[p.id]||''),collectionName:collectionNames.get(String(collectionMap[p.id]||''))||'',quoteCount:d.posts.filter(item=>String(item.quotePostId||'')===String(p.id)).length,quotedPost:quoted?{id:quoted.id,uid:quoted.uid,name:quoted.name||quoteProfile.name||'ユーザー',handle:quoted.handle||quoteProfile.handle||'',avatar:quoted.avatar||quoteProfile.avatar||'',text:quoted.text||'',img:quoted.img||'',ts:quoted.ts}:null,quoteUnavailable:!!p.quotePostId&&!quoted};
    });
    return{items,next:a.length>i+pageSize?String(i+pageSize):null}
  },
  createPost:async b=>mut(d=>{
    const quotePostId=String(b.quotePostId||'').trim(),quoted=quotePostId?d.posts.find(item=>String(item.id)===quotePostId):null;
    if(quotePostId&&!quoted)throw friendly('引用元の投稿が見つかりません');
    const post={id:uid(),uid:d.user.id,name:d.user.name,handle:d.user.handle,text:b.text||'',img:b.img||'',ts:Date.now(),likes:0,reposts:0,liked:false,reposted:false,parent:b.parent||null,quotePostId:quotePostId||null,replies:0,quoteCount:0,quotedPost:quoted?{id:quoted.id,uid:quoted.uid,name:quoted.name,handle:quoted.handle,avatar:quoted.avatar||'',text:quoted.text||'',img:quoted.img||'',ts:quoted.ts}:null};
    d.posts.push(post);if(b.parent){const parent=d.posts.find(x=>x.id===b.parent);if(parent)parent.replies++}
    return post;
  }),
  editPost:async(id,text)=>mut(d=>{const p=d.posts.find(x=>String(x.id)===String(id));if(!p||String(p.uid)!==String(d.user.id))throw friendly('自分の投稿だけ編集できます');if(p.text!==text){p.history=Array.isArray(p.history)?p.history:[];p.history.push({text:p.text||'',editedAt:Date.now()});p.history=p.history.slice(-10);p.text=text;p.editedAt=Date.now()}return p}),
  deletePost:async id=>mut(d=>{const removed=new Set([String(id)]);let changed=true;while(changed){changed=false;d.posts.forEach(p=>{if(p.parent&&removed.has(String(p.parent))&&!removed.has(String(p.id))){removed.add(String(p.id));changed=true}})}d.posts=d.posts.filter(p=>!removed.has(String(p.id)))}),
  react:async(id,k,on)=>mut(d=>{const p=d.posts.find(x=>x.id===id);if(k==='save'){p.saved=on;return}const f=k==='like'?['likes','liked']:['reposts','reposted'];p[f[1]]=on;p[f[0]]=Math.max(0,p[f[0]]+(on?1:-1))}),
  setPinnedPost:async id=>mut(d=>{
    if(id!=null){
      const target=d.posts.find(post=>String(post.id)===String(id));
      if(!target||String(target.uid)!==String(d.user.id)||target.parent)throw friendly('自分の通常投稿だけ固定できます');
    }
    d.posts.forEach(post=>{if(String(post.uid)===String(d.user.id))post.pinned=id!=null&&String(post.id)===String(id)});
    return id==null?null:String(id);
  }),
  setPostCollection:async(id,collectionId)=>mut(d=>{
    const post=d.posts.find(item=>String(item.id)===String(id));
    if(!post||!post.saved)throw friendly('保存済みの投稿だけ整理できます');
    d.prototypes=d.prototypes||{};d.prototypes.postCollectionMap=d.prototypes.postCollectionMap||{};
    if(collectionId){
      const exists=(d.prototypes.savedCollections||[]).some(item=>String(item.id)===String(collectionId));
      if(!exists)throw friendly('コレクションが見つかりません');
      d.prototypes.postCollectionMap[String(id)]=String(collectionId);
    }else delete d.prototypes.postCollectionMap[String(id)];
  }),

  communities:async()=>{const d=db();return d.comms.filter(c=>(c.members||[]).some(m=>String(m.id)===String(d.user.id))).map(c=>localCommunitySummary(c,d))},
  createCommunity:async(options,desc)=>mut(d=>{const config=options&&typeof options==='object'?options:{name:options,desc};const c={id:uid(),name:config.name,desc:config.desc||'',iconImage:config.iconImage||'',joinApproval:config.joinApproval===true,welcomeMessage:config.welcomeMessage||'',invite:'KURO-'+uid().toUpperCase(),members:[{id:d.user.id,name:d.user.name,handle:d.user.handle,avatar:d.user.avatar||'',role:'owner',online:true}],bans:[],channels:[{id:uid(),name:'雑談',topic:''}]};d.comms.push(c);return localCommunitySummary(c,d)}),
  updateCommunity:async(id,b)=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(id));if(!c)throw friendly('コミュニティが見つかりません');const me=(c.members||[]).find(m=>String(m.id)===String(d.user.id));if(!me||!['owner','admin'].includes(me.role))throw friendly('編集権限がありません');Object.assign(c,b)}),
  deleteCommunity:async id=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(id));if(!c)throw friendly('コミュニティが見つかりません');const me=(c.members||[]).find(m=>String(m.id)===String(d.user.id));if(!me||me.role!=='owner')throw friendly('削除できるのはオーナーだけです');c.channels.forEach(ch=>delete d.chm[ch.id]);d.comms=d.comms.filter(x=>x!==c)}),
  joinCommunity:async code=>mut(d=>{const c=d.comms.find(x=>String(x.invite||'').toLowerCase()===String(code||'').trim().toLowerCase());if(!c)throw friendly('招待コードが見つかりません');if((c.bans||[]).map(String).includes(String(d.user.id)))throw friendly('このコミュニティには参加できません');if((c.members||[]).some(m=>String(m.id)===String(d.user.id)))throw friendly('既に参加しています');c.members.push({id:d.user.id,name:d.user.name,handle:d.user.handle,avatar:d.user.avatar||'',role:'member',online:true});return localCommunitySummary(c,d)}),
  leaveCommunity:async id=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(id));if(!c)throw friendly('コミュニティが見つかりません');const index=(c.members||[]).findIndex(m=>String(m.id)===String(d.user.id));if(index<0)throw friendly('参加していません');const wasOwner=c.members[index].role==='owner';c.members.splice(index,1);if(wasOwner&&c.members.length)c.members[0].role='owner';if(!c.members.length){c.channels.forEach(ch=>delete d.chm[ch.id]);d.comms=d.comms.filter(x=>x!==c)}}),
  resetInvite:async id=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(id)),me=c&&(c.members||[]).find(m=>String(m.id)===String(d.user.id));if(!me||!['owner','admin'].includes(me.role))throw friendly('招待コードを再発行する権限がありません');c.invite='KURO-'+uid().toUpperCase();return{invite:c.invite}}),
  setRole:async(cId,uId,role)=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(cId)),me=c&&(c.members||[]).find(m=>String(m.id)===String(d.user.id)),target=c&&(c.members||[]).find(m=>String(m.id)===String(uId));if(!me||me.role!=='owner'||!target||String(target.id)===String(me.id))throw friendly('役職を変更する権限がありません');if(['admin','moderator','member'].includes(role)){if(target.role==='owner')throw friendly('オーナーの役職はここから変更できません');target.role=role}else throw friendly('無効な役職です')}),
  transferCommunityOwner:async(cId,uId)=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(cId)),me=c&&(c.members||[]).find(m=>String(m.id)===String(d.user.id)),target=c&&(c.members||[]).find(m=>String(m.id)===String(uId));if(!c||!me||me.role!=='owner'||!target||String(target.id)===String(me.id))throw friendly('オーナーを移行する権限がありません');me.role='admin';target.role='owner';c.ownerId=String(uId);return{ok:true,ownerId:String(uId)}}),
  kick:async(cId,uId,ban)=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(cId)),me=c&&(c.members||[]).find(m=>String(m.id)===String(d.user.id)),index=c&&(c.members||[]).findIndex(m=>String(m.id)===String(uId)),target=c&&c.members[index],rank={owner:4,admin:3,moderator:2,member:1};if(!me||!target||String(target.id)===String(me.id)||rank[me.role]<=rank[target.role]||rank[me.role]<2)throw friendly('このメンバーを退出させる権限がありません');c.members.splice(index,1);if(ban){c.bans=c.bans||[];if(!c.bans.map(String).includes(String(uId)))c.bans.push(String(uId))}}),
  bans:async id=>{const d=db(),c=d.comms.find(x=>String(x.id)===String(id));if(!c)return[];const lookup=localCommunityUsers(d);return(c.bans||[]).map(uid=>lookup.get(String(uid))).filter(Boolean).map(u=>({id:u.id,name:u.name,handle:u.handle,avatar:u.avatar||''}))},
  unban:async(cId,uId)=>mut(d=>{const c=d.comms.find(x=>String(x.id)===String(cId)),me=c&&(c.members||[]).find(m=>String(m.id)===String(d.user.id));if(!me||!['owner','admin','moderator'].includes(me.role))throw friendly('BANを解除する権限がありません');c.bans=(c.bans||[]).filter(id=>String(id)!==String(uId))}),
  members:async id=>{const d=db(),c=d.comms.find(x=>String(x.id)===String(id));if(!c)return[];const lookup=localCommunityUsers(d);return(c.members||[]).map(m=>{const u=lookup.get(String(m.id))||m;return{id:m.id,name:u.name||m.name||'ユーザー',handle:u.handle||m.handle||'',avatar:u.avatar||m.avatar||'',role:m.role||'member',online:String(m.id)===String(d.user.id)}})},
  channels:async c=>db().comms.find(x=>x.id===c).channels.map(x=>({...x,topic:x.topic||'',unread:0})),
  createChannel:async(c,n)=>mut(d=>{d.comms.find(x=>x.id===c).channels.push({id:uid(),name:n,topic:''})}),
  updateChannel:async(id,b)=>mut(d=>{for(const c of d.comms){const x=c.channels.find(y=>y.id===id);if(x)Object.assign(x,b)}}),
  deleteChannel:async id=>mut(d=>{for(const c of d.comms){const i=c.channels.findIndex(y=>y.id===id);if(i>=0){if(c.channels.length<2)throw friendly('最後のチャンネルは削除できません');c.channels.splice(i,1);delete d.chm[id]}}}),
  chMessages:async i=>{
    const d=db(),community=(d.comms||[]).find(item=>(item.channels||[]).some(channel=>String(channel.id)===String(i))&&(item.members||[]).some(member=>String(member.id)===String(d.user.id)));
    const membership=community&&(community.members||[]).find(member=>String(member.id)===String(d.user.id));
    const permissionContext=community?{id:community.id,role:membership&&membership.role||'member'}:null;
    const canModerate=!!(permissionContext&&hasCommunityPermission(permissionContext,'moderateMessages'));
    return(d.chm[i]||[]).map(m=>{
      const mine=m.uid!=null?String(m.uid)===String(d.user.id):String(m.handle||'')===String(d.user.handle||'');
      return{...m,mine,canDelete:mine||canModerate};
    });
  },
  sendChMessage:async(i,b)=>mut(d=>{const message={id:uid(),uid:d.user.id,name:d.user.name,handle:d.user.handle,text:b.text,img:b.img,ts:Date.now()};if(b.replyTo)message.replyTo=b.replyTo;(d.chm[i]=d.chm[i]||[]).push(message);return message}),
  reactChMessage:async(ch,id,emoji)=>mut(d=>{const message=(d.chm[ch]||[]).find(item=>String(item.id)===String(id));if(!message)throw friendly('メッセージが見つかりません');message.reactions=message.reactions||{};const userId=String(d.user.id),current=(message.reactions[emoji]||[]).map(String),already=current.includes(userId);Object.keys(message.reactions).forEach(key=>{message.reactions[key]=(message.reactions[key]||[]).filter(value=>String(value)!==userId);if(!message.reactions[key].length)delete message.reactions[key]});if(!already)(message.reactions[emoji]=message.reactions[emoji]||[]).push(userId);return message;}),
  editChMessage:async(ch,id,t)=>mut(d=>{const m=d.chm[ch].find(x=>x.id===id);m.text=t;m.edited=true}),
  deleteChMessage:async(ch,id)=>mut(d=>{d.chm[ch]=d.chm[ch].filter(x=>x.id!==id)}),
  searchComm:async(cid,q)=>{const d=db(),c=d.comms.find(x=>x.id===cid),L=q.toLowerCase(),out=[];c.channels.forEach(ch=>(d.chm[ch.id]||[]).forEach(m=>{if((m.text||'').toLowerCase().includes(L))out.push({id:m.id,chid:ch.id,channel:ch.name,name:m.name,handle:m.handle,avatar:'',text:m.text,ts:m.ts})}));return out.sort((a,b)=>b.ts-a.ts).slice(0,50)},
  deleteAccount:async()=>{if(ls)localStorage.removeItem(KEY);else mem=null;invalidateDBCache()},
  convs:async()=>{const d=db();return d.convs.map(c=>{const messages=d.msgs[c.id]||[],m=messages[messages.length-1],unread=messages.filter(x=>!x.systemEvent&&!x.mine&&!x.read).length;return{...c,last:m?(m.text||'[画像]'):'',ts:m&&m.ts,unread,muted:!!d.mutedConversations[c.id]}}).sort((a,b)=>(b.ts||0)-(a.ts||0))},
  createConv:async hd=>mut(d=>{hd=hd.replace(/^@/,'');let c=d.convs.find(x=>x.handle===hd&&!x.group);if(!c){const u=(d.users||[]).find(x=>x.handle===hd)||{};c={id:uid(),name:u.name||hd,handle:hd,avatar:u.avatar||'',group:false,participants:[d.user.id,...(u.id?[u.id]:[])]};d.convs.push(c);d.msgs[c.id]=d.msgs[c.id]||[]}return c}),
  createGroupConv:async(name,handles,avatarUrl)=>mut(d=>{
   const selected=[...new Set((handles||[]).map(h=>String(h).replace(/^@/,'')).filter(Boolean))].map(handle=>(d.users||[]).find(u=>u.handle===handle)).filter(Boolean);
   if(!selected.length)throw friendly('グループに追加するメンバーを選んでください');
   const c={id:uid(),name:String(name||'').trim()||selected.map(u=>u.name).slice(0,2).join('・')+' グループ',handle:'',avatar:String(avatarUrl||''),group:true,createdBy:d.user.id,participants:[d.user.id,...selected.map(u=>u.id)]};
   d.convs.push(c);
   d.msgs[c.id]=[{id:uid(),mine:false,systemEvent:{type:'group_created'},text:(d.user.name||'ユーザー')+'さんがグループを作成しました',ts:Date.now()}];
   selected.forEach(user=>d.msgs[c.id].push({id:uid(),mine:false,systemEvent:{type:'member_joined'},text:(user.name||'ユーザー')+'さんがグループに参加しました',ts:Date.now()}));
   return c;
  }),
  updateGroupConv:async(id,patch)=>mut(d=>{
   const c=d.convs.find(x=>String(x.id)===String(id)&&x.group);
   if(!c||!(c.participants||[]).map(String).includes(String(d.user.id)))throw friendly('このグループに参加していません');
   const messages=d.msgs[id]=d.msgs[id]||[],oldName=c.name,oldAvatar=c.avatar||'';
   if(patch.name!==undefined)c.name=String(patch.name||'').trim().slice(0,40);
   if(patch.description!==undefined)c.description=String(patch.description||'').trim().slice(0,160);
   if(patch.avatarUrl!==undefined)c.avatar=String(patch.avatarUrl||'');
   if(oldName!==c.name)messages.push({id:uid(),mine:false,systemEvent:{type:'group_renamed'},text:(d.user.name||'ユーザー')+'さんがグループ名を「'+oldName+'」から「'+c.name+'」に変更しました',ts:Date.now()});
   if(oldAvatar!==c.avatar)messages.push({id:uid(),mine:false,systemEvent:{type:'group_avatar_changed'},text:(d.user.name||'ユーザー')+'さんがグループ画像を変更しました',ts:Date.now()});
   return c;
  }),
  addGroupMembers:async(id,handles)=>mut(d=>{
   const c=d.convs.find(x=>String(x.id)===String(id)&&x.group);
   if(!c||!(c.participants||[]).map(String).includes(String(d.user.id)))throw friendly('このグループに参加していません');
   const known=new Set((c.participants||[]).map(String)),added=[];
   (handles||[]).forEach(handle=>{const user=(d.users||[]).find(item=>item.handle===String(handle).replace(/^@/,''));if(user&&(d.following||[]).map(String).includes(String(user.id))&&!known.has(String(user.id))){known.add(String(user.id));added.push(user)}});
   if(!added.length)throw friendly('追加できるユーザーがいません');
   c.participants=[...known];
   const messages=d.msgs[id]=d.msgs[id]||[];
   added.forEach(user=>messages.push({id:uid(),mine:false,systemEvent:{type:'member_joined'},text:(user.name||'ユーザー')+'さんがグループに参加しました',ts:Date.now()}));
   return{ok:true,added:added.map(user=>user.id)};
  }),
  removeGroupMember:async(id,userId)=>mut(d=>{
   const c=d.convs.find(x=>String(x.id)===String(id)&&x.group);
   if(!c||!(c.participants||[]).map(String).includes(String(d.user.id)))throw friendly('このグループに参加していません');
   if(String(userId)===String(d.user.id))throw friendly('自分が退出する場合はグループから退出を選んでください');
   if(!(c.participants||[]).map(String).includes(String(userId)))throw friendly('このユーザーはグループに参加していません');
   const person=(d.users||[]).find(user=>String(user.id)===String(userId));
   c.participants=(c.participants||[]).filter(memberId=>String(memberId)!==String(userId));
   (d.msgs[id]=d.msgs[id]||[]).push({id:uid(),mine:false,systemEvent:{type:'member_removed'},text:(d.user.name||'ユーザー')+'さんが'+(person?.name||'ユーザー')+'さんをグループから削除しました',ts:Date.now()});
   return{ok:true};
  }),
  groupInfo:async id=>{const d=db(),c=d.convs.find(x=>String(x.id)===String(id)&&x.group);if(!c)throw friendly('グループが見つかりません');const people=[...(d.users||[]),d.user].filter(Boolean),lookup=new Map(people.map(user=>[String(user.id),user]));const members=(c.participants||[]).map(userId=>{const person=lookup.get(String(userId));return person?{id:person.id,name:person.name||'ユーザー',handle:person.handle||'',avatar:person.avatar||'',role:'member'}:{id:userId,name:'ユーザー',handle:'',avatar:'',role:'member'}});return{...c,role:'member',members,participants:members.map(member=>member.id)}},
  leaveGroupConv:async id=>mut(d=>{const index=d.convs.findIndex(x=>String(x.id)===String(id)&&x.group);if(index<0)throw friendly('グループが見つかりません');d.convs.splice(index,1);delete d.msgs[id]}),
  stickerPacks:async()=>({packs:[]}),
  messages:async i=>(db().msgs[i]||[]).map(m=>({...m})),
  sendMessage:async(i,b)=>mut(d=>{const c=d.convs.find(x=>String(x.id)===String(i));if(!c)throw friendly('トークが見つかりません');const message={id:uid(),mine:true,name:d.user.name,handle:d.user.handle,text:b.text||'',img:b.img||'',media:Array.isArray(b.media)?b.media:[],ts:Date.now(),delivery:'sent'};if(b.replyTo)message.replyTo={...b.replyTo};if(b.storyReply)message.storyReply={...b.storyReply};if(b.profileShare)message.profileShare={...b.profileShare};(d.msgs[i]=d.msgs[i]||[]).push(message);return message}),
  editMessage:async(i,id,text)=>mut(d=>{const m=(d.msgs[i]||[]).find(x=>String(x.id)===String(id));if(!m||!m.mine)throw friendly('自分のメッセージだけ編集できます');m.text=text;m.edited=true;m.editedAt=Date.now();return m}),
  deleteMessage:async(i,id)=>mut(d=>{const list=d.msgs[i]||[],m=list.find(x=>String(x.id)===String(id));if(!m||!m.mine)throw friendly('自分のメッセージだけ削除できます');d.msgs[i]=list.filter(x=>String(x.id)!==String(id))}),
  reactMessage:async(i,id,emoji)=>mut(d=>{
    const message=(d.msgs[i]||[]).find(item=>String(item.id)===String(id));
    if(!message)throw friendly('メッセージが見つかりません');
    message.reactions=message.reactions||{};
    const userId=String(d.user.id),current=(message.reactions[emoji]||[]).map(String),already=current.includes(userId);
    Object.keys(message.reactions).forEach(key=>{
      message.reactions[key]=(message.reactions[key]||[]).filter(value=>String(value)!==userId);
      if(!message.reactions[key].length)delete message.reactions[key];
    });
    if(!already)(message.reactions[emoji]=message.reactions[emoji]||[]).push(userId);
    return message;
  }),

  markRead:async i=>mut(d=>{(d.msgs[i]||[]).forEach(m=>{if(!m.mine&&!m.read){m.read=true;m.readAt=Date.now()}})}),
  setConvMuted:async(i,muted)=>mut(d=>{d.mutedConversations[i]=!!muted}),
  post:async id=>{const d=db(),f=p=>{if(!p)return null;const u=p.uid===d.user.id?d.user:(d.users||[]).find(x=>x.id===p.uid)||{};return{...p,avatar:u.avatar||'',mine:p.uid===d.user.id}};return{post:f(d.posts.find(x=>x.id===id)),replies:d.posts.filter(x=>x.parent===id).map(f)}},
  user:async hd=>{const d=db();if(hd===d.user.handle)return{...d.user,posts:d.posts.filter(p=>p.uid===d.user.id&&!p.parent).length,followers:(d.followedByUser[d.user.id]||[]).length,following:(d.following||[]).length,isMe:true,isMutual:false,commonFollowing:[]};const u=(d.users||[]).find(x=>x.handle===hd);if(!u)throw new Error('ユーザーが見つかりません');if((d.blockedUsers||[]).map(String).includes(String(u.id)))throw friendly('ブロック中のユーザーのプロフィールは表示できません');const common=(d.following||[]).filter(id=>(d.followingByUser[u.id]||[]).includes(id));return{...u,posts:d.posts.filter(p=>p.uid===u.id&&!p.parent).length,followers:(d.followedByUser[u.id]||[]).length,following:(d.followingByUser[u.id]||[]).length,isFollowing:(d.following||[]).includes(u.id),isMutual:(d.following||[]).includes(u.id)&&(d.followingByUser[u.id]||[]).includes(d.user.id),commonFollowing:common.map(id=>{const person=id===d.user.id?d.user:(d.users||[]).find(x=>x.id===id);return person?{id:person.id,name:person.name,handle:person.handle}:null}).filter(Boolean),isMe:false}},
  follow:async(hd,on)=>mut(d=>{const u=(d.users||[]).find(x=>x.handle===hd);if(!u)throw new Error('ユーザーが見つかりません');d.following=d.following||[];d.following=d.following.filter(id=>id!==u.id);if(on)d.following.push(u.id);d.followingByUser[d.user.id]=d.following.slice();d.followedByUser[u.id]=d.followedByUser[u.id]||[];d.followedByUser[u.id]=d.followedByUser[u.id].filter(id=>id!==d.user.id);if(on)d.followedByUser[u.id].push(d.user.id)}),
  users:async q=>{const d=db(),query=(q||'').toLowerCase(),blocked=new Set((d.blockedUsers||[]).map(String));return(d.users||[]).filter(u=>u.id!==d.user.id&&!blocked.has(String(u.id))&&(!query||u.handle.toLowerCase().includes(query)||u.name.toLowerCase().includes(query))).map(u=>({...u,isFollowing:(d.following||[]).includes(u.id)}))},
  search:async(query,type)=>{
    const d=db(),q=String(query||'').replace(/^#/,'').trim().toLocaleLowerCase(),blocked=new Set((d.blockedUsers||[]).map(String));
    const includes=value=>String(value||'').toLocaleLowerCase().includes(q);
    if(type==='users')return(d.users||[]).filter(user=>String(user.id)!==String(d.user.id)&&!blocked.has(String(user.id))&&(includes(user.name)||includes(user.handle))).slice(0,40);
    if(type==='communities')return(d.comms||[]).filter(community=>(community.members||[]).some(member=>String(member.id)===String(d.user.id))&&(includes(community.name)||includes(community.desc))).map(community=>({id:community.id,name:community.name,desc:community.desc||'',members:(community.members||[]).length}));
    if(type==='messages')return Object.entries(d.msgs||{}).flatMap(([conversationId,messages])=>(Array.isArray(messages)?messages:[]).filter(message=>includes(message.text)).map(message=>({...message,kind:'direct',conversationId,conversationName:(d.convs||[]).find(conversation=>String(conversation.id)===String(conversationId))?.name||'トーク'}))).slice(-40).reverse();
    const rows=(d.posts||[]).filter(post=>!post.parent&&!blocked.has(String(post.uid)));
    return rows.filter(post=>{const text=String(post.text||'');if(type==='hashtags')return extractSearchHashtags(text).includes(q);if(type==='images')return !!(post.img||(Array.isArray(post.media)&&post.media.some(media=>String(media&&media.type||'image')==='image')))&&(!q||includes(text));return includes(text)}).slice(0,40).map(post=>({...post,kind:type}));
  },
  followedUsers:async()=>{const d=db(),blocked=new Set((d.blockedUsers||[]).map(String)),following=new Set((d.following||[]).map(String));return(d.users||[]).filter(u=>String(u.id)!==String(d.user.id)&&!blocked.has(String(u.id))&&following.has(String(u.id))).map(u=>({...u,isFollowing:true}))},
  reportContent:async(type,targetId,reason,details='')=>mut(d=>{d.reports=d.reports||[];if(d.reports.some(item=>String(item.type||'post')===String(type)&&String(item.targetId||item.postId)===String(targetId)))throw friendly('この内容は既に報告されています');d.reports.push({id:uid(),type:String(type),targetId:String(targetId),reporterId:d.user.id,reason:String(reason||'その他'),details:String(details||'').slice(0,1000),ts:Date.now(),status:'received'});d.notifs.push({id:uid(),text:'通報を受け付けました。ご協力ありがとうございます。',ts:Date.now(),read:false});return true}),
   reportPost:async(id,reason)=>LocalAPI.reportContent('post',id,reason),
  blockUser:async userId=>mut(d=>{if(String(userId)===String(d.user.id))throw friendly('自分自身はブロックできません');d.blockedUsers=d.blockedUsers||[];if(!d.blockedUsers.map(String).includes(String(userId)))d.blockedUsers.push(String(userId));d.following=(d.following||[]).filter(id=>String(id)!==String(userId));d.followingByUser[d.user.id]=d.following.slice();d.followedByUser[d.user.id]=(d.followedByUser[d.user.id]||[]).filter(id=>String(id)!==String(userId));d.followingByUser[userId]=(d.followingByUser[userId]||[]).filter(id=>String(id)!==String(d.user.id))}),
  blockedUsers:async()=>{const d=db(),lookup=localCommunityUsers(d);return(d.blockedUsers||[]).map(id=>lookup.get(String(id))).filter(Boolean)},
  unblockUser:async userId=>mut(d=>{d.blockedUsers=(d.blockedUsers||[]).filter(id=>String(id)!==String(userId))}),
  reports:async()=>db().reports.slice().reverse(),
  relationships:async hd=>{const d=db(),u=hd===d.user.handle?d.user:(d.users||[]).find(x=>x.handle===hd);if(!u)throw new Error('ユーザーが見つかりません');const lookup=new Map([[d.user.id,d.user],...(d.users||[]).map(x=>[x.id,x])]);const toUsers=(ids,ownerId)=>ids.map(id=>lookup.get(id)).filter(Boolean).map(x=>{const ownerFollows=(d.followingByUser[ownerId]||[]).includes(x.id),personFollows=(d.followingByUser[x.id]||[]).includes(ownerId);return{id:x.id,name:x.name,handle:x.handle,avatar:x.avatar||'',isFollowing:ownerFollows,isMutual:ownerFollows&&personFollows,viewerFollows:(d.following||[]).some(id=>String(id)===String(x.id))}});return{followers:toUsers(d.followedByUser[u.id]||[],u.id),following:toUsers(u.id===d.user.id?d.following:(d.followingByUser[u.id]||[]),u.id)}},
  interests:async()=>db().interests.slice(),
  setInterests:async tags=>mut(d=>{d.interests=[...new Set((Array.isArray(tags)?tags:[]).map(x=>String(x).replace(/^#/,'').trim().toLowerCase()).filter(x=>/^[\p{L}\p{N}_-]{1,24}$/u.test(x)))].slice(0,8)}),
  discoverUsers:async()=>{
    const d=db();
    if(!d||!d.user)return{users:[],interestOptions:[],selectedInterests:[]};
    if(discoverCache&&discoverCache.version===dbVersion&&Date.now()-discoverCache.createdAt<15000)return discoverCache.value;
    const now=Date.now(),currentFollowing=d.following||[],currentFollowers=d.followedByUser[d.user.id]||[];
    const currentFollowingSet=new Set(currentFollowing),currentFollowersSet=new Set(currentFollowers);
    const extractTags=value=>new Set(extractSearchHashtags(value));
    const extractTerms=value=>new Set((String(value||'').toLowerCase().match(/[a-z0-9]{2,}|[\u3040-\u30ff\u4e00-\u9fff]{2,}/g)||[])
      .filter(term=>!['です','ます','する','いる','ある','こと','もの','今日','これ','それ','ため','から','まで','よう','新しい'].includes(term)));
    const ownTags=new Set(d.interests||[]),ownTerms=new Set(),optionsCount=Object.create(null);
    const indexed=new Map();
    for(const post of d.posts||[]){
      if(post.parent)continue;
      const userId=String(post.uid),tags=extractTags(post.text),terms=extractTerms(post.text);
      let entry=indexed.get(userId);
      if(!entry){entry={count:0,tags:new Set(),terms:new Set(),latestPost:null,latestStoryAt:0};indexed.set(userId,entry);}
      entry.count++;
      tags.forEach(tag=>{entry.tags.add(tag);optionsCount[tag]=(optionsCount[tag]||0)+1;});
      terms.forEach(term=>entry.terms.add(term));
      if(!entry.latestPost||(post.ts||0)>(entry.latestPost.ts||0))entry.latestPost=post;
      if(userId===String(d.user.id)){tags.forEach(tag=>ownTags.add(tag));terms.forEach(term=>ownTerms.add(term));}
    }
    for(const story of d.stories||[]){
      const userId=String(story.uid);
      let entry=indexed.get(userId);
      if(!entry){entry={count:0,tags:new Set(),terms:new Set(),latestPost:null,latestStoryAt:0};indexed.set(userId,entry);}
      entry.latestStoryAt=Math.max(entry.latestStoryAt,story.ts||0);
    }
    const interestOptions=Object.entries(optionsCount)
      .sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
      .map(([tag,count])=>({tag,count}));
    const lookup=new Map([[String(d.user.id),d.user],...(d.users||[]).map(user=>[String(user.id),user])]);
    const blockedUsers=new Set((d.blockedUsers||[]).map(String));
     const candidates=(d.users||[]).filter(user=>String(user.id)!==String(d.user.id)&&!blockedUsers.has(String(user.id))).map(user=>{
      const entry=indexed.get(String(user.id))||{count:0,tags:new Set(),terms:new Set(),latestPost:null,latestStoryAt:0};
      const interestMatches=[...entry.tags].filter(tag=>ownTags.has(tag));
      const contentMatches=[...entry.terms].filter(term=>ownTerms.has(term));
      const theirFollowing=d.followingByUser[user.id]||[],theirFollowers=d.followedByUser[user.id]||[];
      const theirFollowingSet=new Set(theirFollowing),theirFollowersSet=new Set(theirFollowers);
      const commonFollowing=currentFollowing.filter(id=>theirFollowingSet.has(id)).map(id=>lookup.get(String(id))).filter(Boolean).map(person=>({id:person.id,name:person.name,handle:person.handle}));
      const commonFollowers=currentFollowers.filter(id=>theirFollowersSet.has(id)).map(id=>lookup.get(String(id))).filter(Boolean).map(person=>({id:person.id,name:person.name,handle:person.handle}));
      const latestPostAt=entry.latestPost?.ts||0;
      const lastActiveAt=Math.max(latestPostAt,entry.latestStoryAt,Number(user.lastActiveAt)||0);
      const hoursAgo=lastActiveAt?Math.max(0,(now-lastActiveAt)/36e5):Infinity;
      const activityScore=hoursAgo<24?5:hoursAgo<168?3:hoursAgo<720?1:0;
      const isFollowing=currentFollowingSet.has(user.id);
      const isMutual=isFollowing&&theirFollowingSet.has(d.user.id);
      const score=interestMatches.length*6+contentMatches.length*1.5+commonFollowing.length*4+commonFollowers.length*2+activityScore+(isMutual?5:0);
      const reasons=[];
      if(interestMatches.length)reasons.push('興味タグ一致: '+interestMatches.map(tag=>'#'+tag).join('・'));
      if(contentMatches.length)reasons.push('投稿内容が近い');
      if(commonFollowing.length)reasons.push('共通フォロー '+commonFollowing.length+'人');
      if(commonFollowers.length)reasons.push('共通のフォロワー '+commonFollowers.length+'人');
      if(hoursAgo<24)reasons.push('24時間以内に活動');else if(hoursAgo<168)reasons.push('最近活動');
      return{...user,posts:entry.count,isFollowing,isMutual,commonFollowing,commonFollowers,interestMatches,contentMatches,lastActiveAt,activityScore,score,reasons,latestPost:entry.latestPost};
    });
    const value={users:candidates,interestOptions,selectedInterests:d.interests||[]};
    discoverCache={version:dbVersion,createdAt:now,value};
    return value;
  },
  simulateIncomingFollow:async()=>mut(d=>{const actor=(d.users||[]).find(u=>u.id!==d.user.id&&!(d.followedByUser[d.user.id]||[]).includes(u.id));if(!actor)return null;d.followedByUser[d.user.id]=d.followedByUser[d.user.id]||[];d.followedByUser[d.user.id].push(actor.id);d.followingByUser[actor.id]=d.followingByUser[actor.id]||[];if(!d.followingByUser[actor.id].includes(d.user.id))d.followingByUser[actor.id].push(d.user.id);const notification={id:uid(),kind:'follow',text:actor.name+'さんがあなたをフォローしました',ts:Date.now(),read:false,handle:actor.handle,actorId:actor.id};d.notifs.push(notification);return notification}),
  trends:async()=>{
    const d=db(),now=Date.now();
    if(trendsCache&&trendsCache.version===dbVersion&&now-trendsCache.createdAt<30000)return trendsCache.value;
    const counts=Object.create(null),since=now-6048e5;
    for(const post of d.posts||[]){
      if(post.parent||(post.ts||0)<=since)continue;
      const tags=new Set(extractSearchHashtags(post.text));
      tags.forEach(tag=>counts[tag]=(counts[tag]||0)+1);
    }
    const value=Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([tag,count])=>({tag:'#'+tag,count}));
    trendsCache={version:dbVersion,createdAt:now,value};
    return value;
  },
  notifs:async()=>db().notifs.slice().reverse(),
  readNotif:async id=>mut(d=>{const n=d.notifs.find(item=>String(item.id)===String(id));if(n)n.read=true}),
  readNotifs:async ids=>mut(d=>{const selected=Array.isArray(ids)?new Set(ids.map(String)):null;d.notifs.forEach(n=>{if(!selected||selected.has(String(n.id)))n.read=true})}),
  prototypeData:async()=>{const d=db();return JSON.parse(JSON.stringify(d.prototypes||{drafts:[],scheduled:[],polls:[],lists:[],events:[],mutedWords:[],notificationPrefs:{},savedCollections:[],postCollectionMap:{}}))},
  savePrototypeData:async patch=>mut(d=>{d.prototypes=d.prototypes||{};Object.entries(patch||{}).forEach(([key,value])=>{d.prototypes[key]=Array.isArray(value)?value.slice():value&&typeof value==='object'?{...value}:value});return d.prototypes}),
  notificationSettings:async()=>{
    const data=db(),stored=data&&data.prototypes||{},defaults={follow:true,mention:true,reply:true,like:true,quote:true,dm:true,community:true};
    return{notificationPrefs:{...defaults,...(stored.notificationPrefs||{})},mutedWords:Array.isArray(stored.mutedWords)?stored.mutedWords.slice():[]};
  },
  saveNotificationSettings:async value=>mut(d=>{
    d.prototypes=d.prototypes||{};
    d.prototypes.notificationPrefs={...(value&&value.notificationPrefs||{})};
    d.prototypes.mutedWords=Array.isArray(value&&value.mutedWords)?value.mutedWords.slice(0,50):[];
    return{notificationPrefs:d.prototypes.notificationPrefs,mutedWords:d.prototypes.mutedWords};
  }),
  communityNotificationSettings:async communityId=>{
    const data=db(),stored=data&&data.communityNotificationPrefs&&data.communityNotificationPrefs[String(communityId)]||{};
    return{notificationMode:stored.notificationMode==="none"?"none":"mentions",channelNotifications:stored.channelNotifications&&typeof stored.channelNotifications==="object"?{...stored.channelNotifications}:{},desktopNotifications:stored.desktopNotifications===true};
  },
  saveCommunityNotificationSettings:async(communityId,value)=>mut(d=>{
    d.communityNotificationPrefs=d.communityNotificationPrefs||{};
    const source=value&&typeof value==="object"?value:{},channels=source.channelNotifications&&typeof source.channelNotifications==="object"?source.channelNotifications:{};
    const channelNotifications=Object.fromEntries(Object.entries(channels).filter(([,mode])=>mode==="none"||mode==="mentions").slice(0,200));
    const saved={notificationMode:source.notificationMode==="none"?"none":"mentions",channelNotifications,desktopNotifications:source.desktopNotifications===true};
    d.communityNotificationPrefs[String(communityId)]=saved;
    return saved;
  }),
  upload:f=>new Promise((res,rej)=>{const i=new Image(),u=URL.createObjectURL(f);i.onload=()=>{const k=Math.min(1,900/Math.max(i.width,i.height)),c=document.createElement('canvas');c.width=i.width*k;c.height=i.height*k;c.getContext('2d').drawImage(i,0,0,c.width,c.height);URL.revokeObjectURL(u);res(c.toDataURL('image/jpeg',.8))};i.onerror=()=>rej(new Error('image'));i.src=u})
};
