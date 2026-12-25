import test from "node:test";
import assert from "node:assert/strict";
import worker from "./kuro-sns-worker.js";

const SUPABASE_URL="https://example.supabase.co";
const SUPABASE_ANON_KEY="test-publishable-key";
const USER_ID="11111111-1111-4111-8111-111111111111";
const PEER_ID="22222222-2222-4222-8222-222222222222";
const authUser={id:USER_ID,email:"test@example.invalid",user_metadata:{name:"incorrect-auth-metadata"}};
const profileRow={id:USER_ID,username:"test_user",display_name:"テストユーザー",bio:"",avatar_url:"",website:"",social_links:{},kuro_id:""};
const peerProfile={id:PEER_ID,username:"peer_user",display_name:"正しい相手の名前",bio:"",avatar_url:"https://example.test/avatar.png",website:"",social_links:{},kuro_id:""};
const jsonResponse=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{"content-type":"application/json"}});

class FakeD1 {
 constructor({allRows,firstValue}={}){this.calls=[];this.allRows=allRows;this.firstValue=firstValue;this.directPairs=new Map();this.directConversations=new Set();}
 prepare(sql){
  const owner=this;
  return {bind(...args){return{
   run:async()=>{
    owner.calls.push({sql,args});
    if(sql.includes("INSERT OR IGNORE INTO direct_conversation_pairs(pair_key,conversation_id,created_at) VALUES(?,?,?)")&&!owner.directPairs.has(String(args[0])))owner.directPairs.set(String(args[0]),String(args[1]));
    if(sql.includes("INSERT OR IGNORE INTO direct_conversations(id,kind,title,created_by,created_at,updated_at,payload)"))owner.directConversations.add(String(args[0]));
    return{success:true};
   },
   all:async()=>({results:typeof owner.allRows==="function"?(owner.allRows(sql,args)||[]):(owner.allRows||[])}),
   first:async()=>{
    if(sql.includes("SELECT conversation_id FROM direct_conversation_pairs")){const value=owner.directPairs.get(String(args[0]));if(value)return{conversation_id:value};}
    if(sql.includes("SELECT id FROM direct_conversations WHERE id=?")){const value=String(args[0]);if(owner.directConversations.has(value))return{id:value};}
    return typeof owner.firstValue==="function"?owner.firstValue(sql,args):(owner.firstValue??null);
   }
  }}};
 }
}
function mockSupabaseProfiles(t){
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input.url);
  if(url.pathname==="/auth/v1/user")return jsonResponse(authUser);
  if(url.pathname==="/rest/v1/follows"){
   const rows=url.searchParams.get("follower_id")==="eq."+USER_ID?[{following_id:PEER_ID}]:[];
   const range=String(init.headers?.range||"");
   if(range){
    const dash=range.indexOf("-"),start=Number(range.slice(0,dash)),end=Number(range.slice(dash+1));
    if(dash<1||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start)throw new Error("Unexpected follows Range header: "+range);
    const page=rows.slice(start,end+1);
    const contentRange=page.length?start+"-"+(start+page.length-1)+"/"+rows.length:"*/"+rows.length;
    return new Response(JSON.stringify(page),{status:200,headers:{"content-type":"application/json","content-range":contentRange}});
   }
   return jsonResponse(rows);
  }
  if(url.pathname==="/rest/v1/profiles"){
   if(url.searchParams.has("username"))return jsonResponse([peerProfile]);
   const idFilter=url.searchParams.get("id")||"";
   if(idFilter.includes(USER_ID)&&idFilter.includes(PEER_ID))return jsonResponse([profileRow,peerProfile]);
   if(idFilter.includes(PEER_ID))return jsonResponse([peerProfile]);
   if(idFilter.includes(USER_ID))return jsonResponse([profileRow]);
   return jsonResponse([]);
  }
  throw new Error("Unexpected mocked Supabase request: "+url.pathname);
 };
 t.after(()=>{globalThis.fetch=originalFetch});
}
function socialDb(){
 return new FakeD1({firstValue:sql=>sql.includes("SELECT 1 FROM follows")?{ok:1}:null});
}

test("POST /communities/:id/member-invites sends the shared DM card without auto-joining the invitee",async t=>{
 mockSupabaseProfiles(t);
 const communityDb=new FakeD1({
  firstValue:(sql,args)=>{
   if(sql.includes("SELECT r.name,r.permissions_json FROM community_members"))return{name:"owner",permissions_json:'{"all":true}'};
   if(sql.includes("SELECT id,name FROM communities"))return{id:"community-1",name:"招待テスト"};
   if(sql.includes("INSERT INTO community_member_invites"))return{id:"community-invite-1"};
   if(sql.includes("SELECT 1 FROM community_members"))return null;
   return null;
  }
 });
 const dmDb=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/communities/community-1/member-invites",{
  method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({handles:["peer_user"],message:"一緒に参加しませんか？"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,DB_DM:dmDb,DB_SOCIAL:socialDb()});
 assert.equal(response.status,201);
 assert.deepEqual((await response.json()).invited,[PEER_ID]);
 assert.equal(communityDb.calls.some(call=>call.sql.includes("INSERT INTO community_members")&&call.args[1]===PEER_ID),false);
 const message=dmDb.calls.find(call=>call.sql.includes("INSERT INTO direct_messages"));
 assert.ok(message);
 assert.equal(message.args[3],"一緒に参加しませんか？");
 assert.equal(JSON.parse(message.args[6]).communityInvite.communityId,"community-1");
 assert.equal(JSON.parse(message.args[6]).communityInvite.status,"pending");
});

test("POST /community-invites/:id accepts and persists the community join event and DM response",async t=>{
 mockSupabaseProfiles(t);
 const communityDb=new FakeD1({
  firstValue:(sql,args)=>{
   if(sql.includes("SELECT i.id,i.community_id"))return{id:"community-invite-1",community_id:"community-1",inviter_id:PEER_ID,invitee_id:USER_ID,status:"pending",conversation_id:"dm-1",community_name:"招待テスト"};
   if(sql.includes("SELECT 1 FROM community_bans"))return null;
   if(sql.includes("SELECT 1 FROM community_members"))return null;
   if(sql.includes("SELECT id FROM community_roles"))return{id:"member-role"};
   if(sql.includes("UPDATE community_member_invites SET status='accepted'"))return{id:"community-invite-1"};
   if(sql.includes("SELECT id FROM community_channels"))return{id:"channel-1"};
   return null;
  },
  allRows:sql=>sql.includes("SELECT user_id FROM community_members")?[{user_id:USER_ID},{user_id:PEER_ID}]:[]
 });
 const dmDb=new FakeD1();
 const response=await worker.fetch(new Request("https://example.test/api/community-invites/community-invite-1",{
  method:"POST",headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
  body:JSON.stringify({action:"accept"})
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,DB_DM:dmDb,DB_SOCIAL:socialDb()});
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.accepted,true);
 assert.equal(result.communityId,"community-1");
 assert.ok(communityDb.calls.some(call=>call.sql.includes("INSERT INTO community_members")&&call.args[1]===USER_ID));
 const event=communityDb.calls.find(call=>call.sql.includes("INSERT INTO community_messages"));
 assert.ok(event);
 assert.equal(JSON.parse(event.args[6]).systemEvent.type,"member_joined");
 assert.match(event.args[3],/さんがコミュニティに参加しました$/);
 const responseMessage=dmDb.calls.find(call=>call.sql.includes("INSERT INTO direct_messages"));
 assert.ok(responseMessage);
 assert.equal(JSON.parse(responseMessage.args[6]).communityInviteResponse.status,"accepted");
});

test("GET /channels/:id/messages returns persisted community system-event metadata",async t=>{
 mockSupabaseProfiles(t);
 const event={type:"member_joined",actorId:USER_ID,actorName:"テストユーザー"};
 const communityDb=new FakeD1({
  firstValue:sql=>sql.includes("FROM community_channels cc")?{community_id:"community-1",permissions_json:"{}",member_user_id:USER_ID}:null,
  allRows:sql=>sql.includes("FROM community_messages m WHERE")?[{
   id:"system-1",channel_id:"channel-1",author_id:USER_ID,body:"テストユーザーさんがコミュニティに参加しました",
   media_json:"[]",reply_to:null,payload:JSON.stringify({systemEvent:event}),created_at:123
  }]:[]
 });
 const response=await worker.fetch(new Request("https://example.test/api/channels/channel-1/messages",{
  headers:{authorization:"Bearer verified-access-token"}
 }),{SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:communityDb,DB_LIKES:new FakeD1()});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.items[0].systemEvent.type,"member_joined");
 assert.equal(data.items[0].text,"テストユーザーさんがコミュニティに参加しました");
});
