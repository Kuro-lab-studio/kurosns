import test from "node:test";
import assert from "node:assert/strict";
import worker from "./kuro-sns-worker.js";

const SUPABASE_URL="https://example.supabase.co";
const SUPABASE_ANON_KEY="test-publishable-key";
const USER_ID="11111111-1111-4111-8111-111111111111";
const TARGET_ID="22222222-2222-4222-8222-222222222222";
const authUser={id:USER_ID,email:"admin@example.invalid"};
const profileRow={id:USER_ID,username:"community_admin",display_name:"コミュニティ管理者",bio:"",avatar_url:"",website:"",social_links:{},kuro_id:""};

class FakeD1{
 constructor({firstValue,allRows}={}){this.calls=[];this.firstValue=firstValue;this.allRows=allRows;}
 prepare(sql){
  const owner=this;
  return{bind(...args){return{
   run:async()=>{owner.calls.push({sql,args});return{success:true};},
   all:async()=>({results:typeof owner.allRows==="function"?(owner.allRows(sql,args)||[]):(owner.allRows||[])}),
   first:async()=>typeof owner.firstValue==="function"?owner.firstValue(sql,args):(owner.firstValue??null)
  }}};
 }
}
function mockAuth(t){
 const original=globalThis.fetch;
 globalThis.fetch=async input=>{
  const url=new URL(typeof input==="string"?input:input.url);
  if(url.pathname==="/auth/v1/user")return Response.json(authUser);
  if(url.pathname==="/rest/v1/profiles")return Response.json([profileRow]);
  throw new Error("Unexpected mocked request: "+url.pathname);
 };
 t.after(()=>{globalThis.fetch=original});
}
const request=(path,method="GET",bodyValue)=>new Request("https://example.test/api"+path,{
 method,headers:{authorization:"Bearer verified-access-token","content-type":"application/json"},
 ...(bodyValue===undefined?{}:{body:JSON.stringify(bodyValue)})
});
const baseEnv=db=>({SUPABASE_URL,SUPABASE_ANON_KEY,DB_COMMUNITY:db});

test("community admin can create a custom role with validated permissions",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:sql=>{
  if(sql.includes("SELECT r.name FROM community_members"))return{name:"admin"};
  if(sql.includes("SELECT COUNT(*) AS count"))return{count:0};
  if(sql.includes("SELECT id FROM community_roles WHERE community_id=? AND lower(name)"))return null;
  if(sql.includes("COALESCE(MAX(position),0)+10"))return{position:90};
  return null;
 }});
 const response=await worker.fetch(request("/communities/community-1/roles","POST",{
  name:"イベント担当",color:"#14b8a6",
  permissions:{manageChannels:true,sendMessages:true,unknownPrivilege:true}
 }),baseEnv(db));
 assert.equal(response.status,201);
 const role=await response.json();
 assert.equal(role.name,"イベント担当");
 assert.equal(role.permissions.manageChannels,true);
 assert.equal(role.permissions.sendMessages,true);
 assert.equal("unknownPrivilege" in role.permissions,false);
 const insert=db.calls.find(call=>call.sql.includes("INSERT INTO community_roles"));
 assert.ok(insert);
 assert.equal(insert.args[2],"イベント担当");
 assert.deepEqual(JSON.parse(insert.args[4]),{manageChannels:true,sendMessages:true});
});

test("ordinary member cannot create or change community roles",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:sql=>sql.includes("SELECT r.name FROM community_members")?{name:"member"}:null});
 const response=await worker.fetch(request("/communities/community-1/roles","POST",{name:"管理役",color:"#64748b"}),baseEnv(db));
 assert.equal(response.status,403);
 assert.equal(db.calls.length,0);
});

test("community PATCH stores and clears the shared icon image in settings_json",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:sql=>{
  if(sql.includes("SELECT r.name,r.permissions_json FROM community_members"))return{name:"admin",permissions_json:'{"all":true}'};
  if(sql.includes("SELECT name,description,settings_json FROM communities"))return{name:"テスト",description:"説明",settings_json:'{"welcomeMessage":"hello"}'};
  return null;
 }});
 const imageUrl="https://res.cloudinary.com/example/image/upload/community.png";
 const response=await worker.fetch(request("/communities/community-1","PATCH",{iconImage:imageUrl}),baseEnv(db));
 assert.equal(response.status,200);
 assert.equal((await response.json()).iconImage,imageUrl);
 const update=db.calls.find(call=>call.sql.includes("UPDATE communities SET name=?,description=?,settings_json=?"));
 assert.ok(update);
 const stored=JSON.parse(update.args[2]);
 assert.equal(stored.iconImage,imageUrl);
 assert.equal(stored.welcomeMessage,"hello");
});

test("community role list returns stored ids, colors and permission data to members",async t=>{
 mockAuth(t);
 const db=new FakeD1({
  firstValue:sql=>sql.includes("SELECT 1 FROM community_members")?{ok:1}:null,
  allRows:sql=>sql.includes("FROM community_roles WHERE community_id=? ORDER BY position")?[{
   id:"role-custom",name:"イベント担当",color:"#14b8a6",
   permissions_json:'{"manageChannels":true,"sendMessages":true}',position:90,is_default:0
  }]:[]
 });
 const response=await worker.fetch(request("/communities/community-1/roles"),baseEnv(db));
 assert.equal(response.status,200);
 const roles=await response.json();
 assert.equal(roles[0].id,"role-custom");
 assert.equal(roles[0].permissions.manageChannels,true);
});


test("custom community role can manage channels when that permission is enabled",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:sql=>{
  if(sql.includes("SELECT r.name AS role,r.permissions_json FROM community_members"))return{role:"イベント担当",permissions_json:'{"manageChannels":true}'};
  return null;
 }});
 const response=await worker.fetch(request("/communities/community-1/channels","POST",{name:"運営連絡"}),baseEnv(db));
 assert.equal(response.status,201);
 const inserted=db.calls.find(call=>call.sql.includes("INSERT INTO community_channels"));
 assert.ok(inserted);
 assert.equal(inserted.args[2],"運営連絡");
});

test("custom community roles without manageChannels are denied channel creation",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:sql=>{
  if(sql.includes("SELECT r.name AS role,r.permissions_json FROM community_members"))return{role:"閲覧担当",permissions_json:'{"sendMessages":true}'};
  return null;
 }});
 const response=await worker.fetch(request("/communities/community-1/channels","POST",{name:"勝手に作られない"}),baseEnv(db));
 assert.equal(response.status,403);
 assert.equal(db.calls.length,0);
});

test("member role assignment accepts a community role id rather than only a built-in role name",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:(sql,args)=>{
  if(sql.includes("FROM community_members m LEFT JOIN community_roles r ON r.id=m.role_id WHERE m.community_id=? AND m.user_id=?"))
   return String(args[1])===USER_ID?{name:"admin",permissions_json:'{"manageMembers":true}'}:{name:"member"};
  if(sql.includes("SELECT id,name FROM community_roles WHERE community_id=? AND id=?"))return{id:"role-custom",name:"イベント担当"};
  return null;
 }});
 const response=await worker.fetch(request("/communities/community-1/members/"+TARGET_ID,"PUT",{role:"role-custom",roleId:"role-custom"}),baseEnv(db));
 assert.equal(response.status,200);
 const update=db.calls.find(call=>call.sql.includes("UPDATE community_members SET role_id=?"));
 assert.ok(update);
 assert.equal(update.args[0],"role-custom");
 assert.equal(update.args[2],TARGET_ID);
});

test("community owner can rename built-in role display names without changing permission keys",async t=>{
 mockAuth(t);
 const originalPermissions={all:true,manageChannels:true,manageMembers:true,manageInvites:true,moderateMessages:true,sendMessages:true,attachFiles:true};
 const permissionsJson=JSON.stringify(originalPermissions);
 const db=new FakeD1({firstValue:(sql,args)=>{
  if(sql.includes("SELECT r.name FROM community_members"))return{name:"owner"};
  if(sql.includes("SELECT id,name,display_name,color,permissions_json,position,is_default FROM community_roles"))return{
   id:"role-admin",name:"admin",display_name:null,color:"#EF4444",permissions_json:permissionsJson,position:80,is_default:0
  };
  if(sql.includes("lower(COALESCE(NULLIF(display_name,''),name))"))return null;
  return null;
 }});
 const response=await worker.fetch(request("/communities/community-1/roles/role-admin","PATCH",{displayName:"運営チーム"}),baseEnv(db));
 assert.equal(response.status,200);
 const role=await response.json();
 assert.equal(role.name,"admin","the internal permission key must stay admin");
 assert.equal(role.displayName,"運営チーム");
 assert.equal(role.isBuiltIn,true);
 const update=db.calls.find(call=>call.sql.includes("UPDATE community_roles SET name=?,display_name=?,color=?,permissions_json=?"));
 assert.ok(update);
 assert.equal(update.args[0],"admin");
 assert.equal(update.args[1],"運営チーム");
 assert.equal(update.args[2],"#EF4444");
 assert.equal(update.args[3],permissionsJson,"renaming must preserve all built-in permissions");
});

test("community owner can rename the owner role label without changing owner permissions",async t=>{
 mockAuth(t);
 const permissionsJson='{"all":true}';
 const db=new FakeD1({firstValue:(sql,args)=>{
  if(sql.includes("SELECT r.name FROM community_members"))return{name:"owner"};
  if(sql.includes("SELECT id,name,display_name,color,permissions_json,position,is_default FROM community_roles"))return{
   id:"role-owner",name:"owner",display_name:null,color:"#635BFF",permissions_json:permissionsJson,position:100,is_default:0
  };
  if(sql.includes("lower(COALESCE(NULLIF(display_name,''),name))"))return null;
  return null;
 }});
 const response=await worker.fetch(request("/communities/community-1/roles/role-owner","PATCH",{displayName:"コミュニティ主催者",color:"#000000",permissions:{sendMessages:false}}),baseEnv(db));
 assert.equal(response.status,200);
 const role=await response.json();
 assert.equal(role.name,"owner");
 assert.equal(role.displayName,"コミュニティ主催者");
 const update=db.calls.find(call=>call.sql.includes("UPDATE community_roles SET name=?,display_name=?,color=?,permissions_json=?"));
 assert.ok(update);
 assert.equal(update.args[0],"owner");
 assert.equal(update.args[1],"コミュニティ主催者");
 assert.equal(update.args[2],"#635BFF","owner color is protected");
 assert.equal(update.args[3],permissionsJson,"owner permissions are protected");
});

test("community role listing exposes renamed built-in display names",async t=>{
 mockAuth(t);
 const db=new FakeD1({
  firstValue:sql=>sql.includes("SELECT 1 FROM community_members")?{ok:1}:null,
  allRows:sql=>sql.includes("SELECT id,name,display_name,color,permissions_json,position,is_default")?[{
   id:"role-admin",name:"admin",display_name:"運営チーム",color:"#EF4444",
   permissions_json:'{"all":true}',position:80,is_default:0
  }]:[]
 });
 const response=await worker.fetch(request("/communities/community-1/roles"),baseEnv(db));
 assert.equal(response.status,200);
 const roles=await response.json();
 assert.equal(roles[0].name,"admin");
 assert.equal(roles[0].displayName,"運営チーム");
});


test("an explicit false permission overrides the role-wide all flag",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:sql=>sql.includes("SELECT r.name AS role,r.permissions_json FROM community_members")
  ?{role:"admin",permissions_json:'{"all":true,"manageChannels":false}'}
  :null});
 const response=await worker.fetch(request("/communities/community-1/channels","POST",{name:"拒否されるチャンネル"}),baseEnv(db));
 assert.equal(response.status,403);
 assert.equal(db.calls.some(call=>call.sql.includes("INSERT INTO community_channels")),false);
});

test("an admin whose manageInvites permission is disabled cannot rotate the invite code",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:sql=>sql.includes("SELECT r.name,r.permissions_json FROM community_members")
  ?{name:"admin",permissions_json:'{"all":true,"manageInvites":false}'}
  :null});
 const response=await worker.fetch(request("/communities/community-1/invite","POST"),baseEnv(db));
 assert.equal(response.status,403);
 assert.equal(db.calls.some(call=>call.sql.includes("UPDATE communities SET invite_code")),false);
});

test("moderator role names do not bypass a disabled manageMembers permission",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:sql=>{
  if(sql.includes("SELECT r.name,r.permissions_json FROM community_members"))return{name:"moderator",permissions_json:'{"all":true,"manageMembers":false}'};
  if(sql.includes("SELECT r.name FROM community_members"))return{name:"member"};
  return null;
 }});
 const kick=await worker.fetch(request("/communities/community-1/members/"+TARGET_ID,"DELETE"),baseEnv(db));
 assert.equal(kick.status,403);
 assert.equal(db.calls.some(call=>call.sql.includes("DELETE FROM community_members")),false);
 const bans=await worker.fetch(request("/communities/community-1/bans"),baseEnv(db));
 assert.equal(bans.status,403);
});

test("a custom role with manageMembers can remove a regular member but cannot remove another role",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:(sql,args)=>{
  if(sql.includes("SELECT r.name,r.permissions_json FROM community_members"))return{name:"メンバー係",permissions_json:'{"manageMembers":true}'};
  if(sql.includes("SELECT r.name FROM community_members"))return String(args[1])===TARGET_ID?{name:"member"}:{name:"moderator"};
  return null;
 }});
 const removeMember=await worker.fetch(request("/communities/community-1/members/"+TARGET_ID,"DELETE"),baseEnv(db));
 assert.equal(removeMember.status,200);
 assert.ok(db.calls.some(call=>call.sql.includes("DELETE FROM community_members")&&call.args[1]===TARGET_ID));
 const removeModerator=await worker.fetch(request("/communities/community-1/members/"+TARGET_ID,"DELETE"),baseEnv(new FakeD1({firstValue:(sql,args)=>{
  if(sql.includes("SELECT r.name,r.permissions_json FROM community_members"))return{name:"メンバー係",permissions_json:'{"manageMembers":true}'};
  if(sql.includes("SELECT r.name FROM community_members"))return{name:"moderator"};
  return null;
 }})));
 assert.equal(removeModerator.status,403);
});

test("custom role with manageInvites can rotate the invite code",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:sql=>sql.includes("SELECT r.name,r.permissions_json FROM community_members")
  ?{name:"招待係",permissions_json:'{"manageInvites":true}'}
  :null});
 const response=await worker.fetch(request("/communities/community-1/invite","POST"),baseEnv(db));
 assert.equal(response.status,200);
 assert.match((await response.json()).invite,/^KURO-/);
 assert.ok(db.calls.some(call=>call.sql.includes("UPDATE communities SET invite_code")));
});

test("a custom manageMembers role can review join requests",async t=>{
 mockAuth(t);
 const db=new FakeD1({
  firstValue:sql=>sql.includes("SELECT r.name AS role,r.permissions_json FROM community_members")
   ?{role:"参加受付",permissions_json:'{"manageMembers":true}'}
   :null,
  allRows:sql=>sql.includes("FROM community_join_requests WHERE community_id=? AND status='pending'")
   ?[{id:"request-1",user_id:USER_ID,created_at:123}]
   :[]
 });
 const response=await worker.fetch(request("/communities/community-1/join-requests"),baseEnv(db));
 assert.equal(response.status,200);
 const requests=await response.json();
 assert.equal(requests.length,1);
 assert.equal(requests[0].id,"request-1");
});

test("sendMessages is required for text posts and attachFiles is required for media and stickers",async t=>{
 mockAuth(t);
 const makeDb=permissions=>new FakeD1({
  firstValue:sql=>sql.includes("FROM community_channels cc")
   ?{community_id:"community-1",permissions_json:JSON.stringify(permissions),channel_name:"雑談",member_user_id:USER_ID}
   :null
 });
 const noSend=await worker.fetch(request("/channels/channel-1/messages","POST",{text:"送信禁止"}),{
  ...baseEnv(makeDb({attachFiles:true})),DB_SOCIAL:new FakeD1()
 });
 assert.equal(noSend.status,403);
 const noAttachDb=makeDb({sendMessages:true,attachFiles:false});
 const noAttach=await worker.fetch(request("/channels/channel-1/messages","POST",{
  text:"添付は禁止",media:[{url:"https://example.test/image.png",type:"image"}]
 }),{...baseEnv(noAttachDb),DB_SOCIAL:new FakeD1()});
 assert.equal(noAttach.status,403);
 assert.equal(noAttachDb.calls.some(call=>call.sql.includes("INSERT INTO community_messages")),false);
});

test("moderator role name does not bypass disabled moderateMessages when pinning",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:sql=>sql.includes("SELECT r.name AS role,r.permissions_json FROM community_channels c JOIN community_members")
  ?{role:"moderator",permissions_json:'{"all":true,"moderateMessages":false}'}
  :null});
 const response=await worker.fetch(request("/channels/channel-1/pins","POST",{messageId:"message-1"}),baseEnv(db));
 assert.equal(response.status,403);
 assert.equal(db.calls.some(call=>call.sql.includes("INSERT INTO community_pins")),false);
});

test("an account without super-admin registration cannot delete a channel outside its community",async t=>{
 const original=globalThis.fetch;
 globalThis.fetch=async input=>{
  const url=new URL(typeof input==="string"?input:input.url);
  if(url.pathname==="/auth/v1/user")return Response.json(authUser);
  if(url.pathname==="/rest/v1/profiles")return Response.json([{...profileRow,username:"ryooooooooyaaaaaaaa"}]);
  throw new Error("Unexpected request: "+url.pathname);
 };
 t.after(()=>{globalThis.fetch=original});
 const db=new FakeD1({firstValue:sql=>{
  if(sql.includes("LEFT JOIN community_members m ON m.community_id=c.community_id AND m.user_id=?")&&sql.includes("WHERE c.id=?"))return{community_id:"community-1",role:null,permissions_json:null,member_user_id:null};
  return null;
 }});
 const response=await worker.fetch(request("/channels/channel-1","DELETE"),baseEnv(db));
 assert.equal(response.status,403);
 assert.equal(db.calls.some(call=>call.sql.includes("DELETE FROM community_channels WHERE id=?")),false);
});
 const db=new FakeD1({firstValue:sql=>{
  if(sql.includes("LEFT JOIN community_members m ON m.community_id=c.community_id AND m.user_id=?")&&sql.includes("WHERE c.id=?"))return{community_id:"community-1",role:null,permissions_json:null,member_user_id:null};
  if(sql.includes("SELECT COUNT(*) AS n FROM community_channels"))return{n:2};
  return null;
 }});
 const response=await worker.fetch(request("/channels/channel-1","DELETE"),baseEnv(db));
 assert.equal(response.status,200);
 assert.ok(db.calls.some(call=>call.sql.includes("DELETE FROM community_channels WHERE id=?")));
});


test("admin with manageMembers disabled cannot assign roles",async t=>{
 mockAuth(t);
 const db=new FakeD1({firstValue:(sql,args)=>{
  if(sql.includes("SELECT r.name,r.permissions_json FROM community_members")&&sql.includes("user_id=?"))return String(args[1])===USER_ID?{name:"admin",permissions_json:'{"manageChannels":true,"manageInvites":true}'}:{name:"member",permissions_json:'{"sendMessages":true}'};
  return null;
 }});
 const response=await worker.fetch(request("/communities/community-1/members/"+TARGET_ID,"PUT",{role:"member",roleId:"member-role"}),baseEnv(db));
 assert.equal(response.status,403);
 assert.equal(db.calls.some(call=>call.sql.includes("UPDATE community_members SET role_id=?")),false);
});
