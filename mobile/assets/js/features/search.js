const KURO_SEARCH_TYPES=[
  {id:'posts',label:'投稿'},
  {id:'users',label:'ユーザー'},
  {id:'communities',label:'コミュニティ'},
  {id:'hashtags',label:'ハッシュタグ'},
  {id:'messages',label:'メッセージ'},
  {id:'images',label:'画像'}
];
let kuroSearchInitialized=false,kuroSearchType='posts',kuroSearchRequestId=0,kuroSearchItems=[],kuroSearchQuery='';

function ensureKuroSearchStyles(){
  if(document.getElementById('kuro-search-styles'))return;
  const style=document.createElement('style');style.id='kuro-search-styles';
  style.textContent=`
    #view-search{min-width:0;min-height:0;overflow:hidden}
    .kuro-search-view{width:100%;max-width:980px;height:100%;min-height:0;margin:0 auto;display:flex;flex-direction:column;background:var(--card,#fff);border-left:1px solid var(--line);border-right:1px solid var(--line)}
    .kuro-search-head{padding:20px 24px 14px;border-bottom:1px solid var(--line);background:var(--card,#fff)}
    .kuro-search-head h1{margin:0 0 6px;font-size:22px;font-weight:900;color:var(--ink)}
    .kuro-search-head p{margin:0 0 14px;color:var(--muted);font-size:13px}
    .kuro-search-form{display:flex;gap:8px;min-width:0}
    .kuro-search-input{flex:1;min-width:0;height:46px;padding:0 14px;border:1px solid var(--line);border-radius:14px;background:var(--bg,#f7f7fb);color:var(--ink);font:inherit;font-size:16px;outline:none}
    .kuro-search-input:focus{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
    .kuro-search-submit{height:46px;padding:0 20px;border:0;border-radius:14px;background:var(--accent);color:#fff;font-weight:800;cursor:pointer}
    .kuro-search-tabs{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px;padding:12px 18px;border-bottom:1px solid var(--line);background:var(--card,#fff)}
    .kuro-search-tab{min-width:0;height:40px;padding:0 8px;border:1px solid transparent;border-radius:12px;background:transparent;color:var(--muted);font-size:13px;font-weight:700;white-space:nowrap;cursor:pointer}
    .kuro-search-tab[aria-selected="true"]{background:var(--accent-soft);border-color:color-mix(in srgb,var(--accent) 24%,transparent);color:var(--accent)}
    .kuro-search-summary{padding:11px 22px 0;color:var(--muted);font-size:12px}
    .kuro-search-results{flex:1;min-height:0;overflow-y:auto;padding:12px 18px 24px;overscroll-behavior:contain}
    .kuro-search-result{width:100%;display:flex;align-items:flex-start;gap:12px;text-align:left;padding:14px 12px;margin:0 0 9px;border:1px solid var(--line);border-radius:15px;background:var(--card,#fff);color:var(--ink);cursor:pointer}
    .kuro-search-result:hover{border-color:var(--accent);background:var(--bg,#f7f7fb)}
    .kuro-search-result-main{flex:1;min-width:0}
    .kuro-search-result-title{display:block;margin:0 0 4px;font-size:14px;font-weight:850;line-height:1.5;overflow-wrap:anywhere}
    .kuro-search-result-sub{display:block;color:var(--muted);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
    .kuro-search-result-text{display:block;margin-top:6px;font-size:13px;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere}
    .kuro-search-result-image{width:88px;height:88px;flex:0 0 88px;object-fit:cover;border-radius:11px;background:var(--bg,#f7f7fb)}
    .kuro-search-result-image.wide{width:112px;height:84px;flex-basis:112px}
    .kuro-search-empty{padding:32px 16px;text-align:center;color:var(--muted);font-size:13px;line-height:1.7}
    .kuro-search-result .avatar{flex:0 0 42px}
    @media(max-width:760px){
      #view-search .kuro-search-view{border:0}
      .kuro-search-head{padding:14px 14px 10px}
      .kuro-search-head h1{font-size:19px}
      .kuro-search-tabs{grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;padding:9px 9px}
      .kuro-search-tab{height:38px;font-size:12px}
      .kuro-search-results{padding:10px 10px 20px}
      .kuro-search-result{padding:11px 10px;gap:9px}
      .kuro-search-result-image{width:72px;height:72px;flex-basis:72px}
      .kuro-search-result-image.wide{width:88px;height:72px;flex-basis:88px}
      .kuro-search-submit{padding:0 15px}
      .kuro-search-summary{padding:9px 12px 0}
    }`;
  document.head.appendChild(style);
}
function kuroSearchNode(tag,className,text){
  const node=document.createElement(tag);
  if(className)node.className=className;
  if(text!=null)node.textContent=String(text);
  return node;
}
function kuroSearchSafeImage(value){
  const source=typeof safeImg==='function'?safeImg(value):String(value||'');
  return /^(https?:\/\/|data:image\/|\/)/.test(source)?source:'';
}
function renderKuroSearchTabs(){
  const tabs=$('#kuro-search-tabs');if(!tabs)return;
  tabs.replaceChildren();
  KURO_SEARCH_TYPES.forEach(type=>{
    const button=kuroSearchNode('button','kuro-search-tab',type.label);
    button.type='button';button.dataset.searchType=type.id;button.setAttribute('role','tab');
    button.setAttribute('aria-selected',String(kuroSearchType===type.id));
    button.tabIndex=kuroSearchType===type.id?0:-1;
    tabs.appendChild(button);
  });
}
function renderKuroSearchResult(item,index){
  const card=kuroSearchNode('button','kuro-search-result');
  card.type='button';card.dataset.searchIndex=String(index);
  const main=kuroSearchNode('span','kuro-search-result-main');
  let title='',sub='',body='';
  if(kuroSearchType==='users'){
    title=item.name||item.display_name||item.handle||'ユーザー';
    sub=item.handle?'@'+String(item.handle).replace(/^@/,''):'ユーザー';
    body=item.bio||'';
    if(typeof av==='function')card.appendChild(av(title,42,item.avatar||''));
  }else if(kuroSearchType==='communities'){
    title=item.name||'コミュニティ';sub=(Number(item.members)||0)+'人'+(item.isMember?' ・ 参加中':' ・ 公開');body=item.desc||'';
  }else if(kuroSearchType==='messages'){
    title=(item.kind==='community'?(item.conversationName||'コミュニティ')+' / '+(item.channelName||'チャンネル'):item.conversationName||'トーク');
    sub=(item.name||'ユーザー')+(item.handle?' ・ @'+item.handle:'')+' ・ '+(item.group?'グループ':item.kind==='community'?'コミュニティ':'DM');
    body=item.text||'';
    if(typeof av==='function')card.appendChild(av(item.name||'ユーザー',42,item.avatar||''));
  }else{
    title=item.name||item.authorName||item.handle||'投稿';
    sub=(item.handle?'@'+String(item.handle).replace(/^@/,'')+' ・ ':'')+(item.ts?ago(item.ts):'');
    body=item.text||'';
  }
  if(kuroSearchType==='images'){
    const url=kuroSearchSafeImage(item.imageUrl||item.img||(Array.isArray(item.media)?(item.media.find(media=>media&&media.url)?.url||item.media[0]?.url):''));
    if(url){const image=kuroSearchNode('img','kuro-search-result-image');image.src=url;image.alt='投稿画像';image.loading='lazy';card.appendChild(image)}
  }else if(kuroSearchType==='posts'&&item.imageUrl){
    const url=kuroSearchSafeImage(item.imageUrl);
    if(url){const image=kuroSearchNode('img','kuro-search-result-image');image.src=url;image.alt='投稿画像';image.loading='lazy';card.appendChild(image)}
  }
  main.append(kuroSearchNode('strong','kuro-search-result-title',title),kuroSearchNode('small','kuro-search-result-sub',sub));
  if(kuroSearchType==='users'&&item.isBot){const badge=kuroSearchNode('span','community-bot-badge','BOT');badge.style.cssText='display:inline-flex;width:max-content;margin-top:3px;padding:2px 6px;border-radius:5px;background:#5865f2;color:#fff;font-size:10px;font-weight:800';main.appendChild(badge)}
  if(body)main.appendChild(kuroSearchNode('span','kuro-search-result-text',body));
  card.appendChild(main);
  return card;
}
async function runKuroSearch(){
  const input=$('#kuro-search-input'),results=$('#kuro-search-results'),summary=$('#kuro-search-summary');
  if(!input||!results)return;
  const query=String(input.value||'').trim(),requestId=++kuroSearchRequestId;kuroSearchQuery=query;
  if(!query){
    kuroSearchItems=[];results.replaceChildren(kuroSearchNode('div','kuro-search-empty','キーワードを入力して検索してください。投稿・ユーザー・コミュニティ・メッセージなどをまとめて探せます。'));
    if(summary)summary.textContent='';
    return;
  }
  results.replaceChildren(kuroSearchNode('div','kuro-search-empty','検索しています…'));
  if(summary)summary.textContent='「'+query+'」を'+(KURO_SEARCH_TYPES.find(type=>type.id===kuroSearchType)?.label||'検索')+'から検索';
  try{
    const response=await API.search(query,kuroSearchType);
    if(requestId!==kuroSearchRequestId||!$('#view-search').classList.contains('active'))return;
    const items=Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[]);
    kuroSearchItems=items;results.replaceChildren();
    if(summary)summary.textContent='「'+query+'」の検索結果 '+items.length+'件';
    if(!items.length){results.appendChild(kuroSearchNode('div','kuro-search-empty','一致する結果がありません。別のキーワードを試してください。'));return}
    items.forEach((item,index)=>results.appendChild(renderKuroSearchResult(item,index)));
  }catch(error){
    if(requestId!==kuroSearchRequestId)return;
    console.error('KURO SNS統合検索に失敗しました',error);
    kuroSearchItems=[];results.replaceChildren(kuroSearchNode('div','kuro-search-empty','検索できませんでした。通信状態を確認して再度お試しください。'));
    if(summary)summary.textContent='';
  }
}
function initializeKuroSearch(){
  if(kuroSearchInitialized)return;
  ensureKuroSearchStyles();kuroSearchInitialized=true;
  const form=$('#kuro-search-form'),tabs=$('#kuro-search-tabs'),results=$('#kuro-search-results');
  if(form)form.addEventListener('submit',event=>{event.preventDefault();void runKuroSearch()});
  if(tabs)tabs.addEventListener('click',event=>{
    const button=event.target.closest('button[data-search-type]');if(!button)return;
    kuroSearchType=button.dataset.searchType||'posts';renderKuroSearchTabs();void runKuroSearch();
  });
  if(results)results.addEventListener('click',event=>{
    const card=event.target.closest('button[data-search-index]');if(!card)return;
    const index=Number(card.dataset.searchIndex),item=kuroSearchItems[index];if(item)void openKuroSearchResult(item);
  });
  renderKuroSearchTabs();
}
export function openKuroSearch(query='',type='posts'){
  window.KuroSNSSearchPending={query:String(query||''),type:KURO_SEARCH_TYPES.some(item=>item.id===type)?type:'posts'};
  go('search',true);
}
export async function loadSearch(){
  if(!ME)return;
  initializeKuroSearch();
  const pending=window.KuroSNSSearchPending;
  if(pending){
    $('#kuro-search-input').value=String(pending.query||'');
    kuroSearchType=KURO_SEARCH_TYPES.some(item=>item.id===pending.type)?pending.type:'posts';
    delete window.KuroSNSSearchPending;
    renderKuroSearchTabs();
  }
  if($('#kuro-search-input').value.trim())await runKuroSearch();
  else await runKuroSearch();
}
async function openKuroSearchResult(item){
  try{
    if(kuroSearchType==='posts'||kuroSearchType==='hashtags'||kuroSearchType==='images'){
      if(item.id)openThread(item.id);
      return;
    }
    if(kuroSearchType==='users'){
      const handle=item.handle||item.id;if(handle)openUser(handle);
      return;
    }
    if(kuroSearchType==='communities'){
      if(!item.isMember){toast('このコミュニティは検索できますが、閲覧には参加が必要です。招待リンクから参加してください。');return}
      go('community',true);await loadComms();$('#view-community').classList.remove('mobile-community-list-open');C.cid=String(item.id);C.chid='';await loadChs();
      return;
    }
    if(kuroSearchType==='messages'){
      if(item.kind==='community'){
        go('community',true);await loadComms();$('#view-community').classList.remove('mobile-community-list-open');$('#view-community').classList.add('mobile-channel-open');C.cid=String(item.communityId);C.chid=String(item.channelId);
        $('#cq').value=kuroSearchQuery;await loadChs();C.chid=String(item.channelId);await loadChMsgs();
        return;
      }
      go('chat',true);await loadConvs();
      const response=await API.convs(),conversations=Array.isArray(response)?response:(response&&Array.isArray(response.items)?response.items:[]);
      const conversation=conversations.find(value=>String(value.id)===String(item.conversationId));
      if(!conversation){toast('この会話は現在開けません。参加状態を確認してください。');return}
      await selectConv(conversation);
      $('#msgsearch').value=kuroSearchQuery;$('#chatsearchbar').hidden=false;$('#chatsearchtoggle').setAttribute('aria-expanded','true');
      await loadMsgs({forceFetch:true});
    }
  }catch(error){
    console.error('検索結果を開けませんでした',error);
    toast(error.message||'検索結果を開けませんでした');
  }
}
