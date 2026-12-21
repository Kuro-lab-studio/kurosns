import test from "node:test";
import assert from "node:assert/strict";
import {RealtimeHub} from "./kuro-sns-worker.js";

const COMMUNITY_ID="33333333-3333-4333-8333-333333333333";
const USER_ID="11111111-1111-4111-8111-111111111111";
const SESSION_ONE="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SESSION_TWO="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PEER_ID="22222222-2222-4222-8222-222222222222";

class FakeStorage {
  constructor(){this.values=new Map();this.alarmAt=null;}
  async get(key){return this.values.get(key);}
  async put(key,value){this.values.set(key,value);}
  async delete(key){return this.values.delete(key);}
  async list({prefix=""}={}){return new Map([...this.values.entries()].filter(([key])=>String(key).startsWith(prefix)));}
  async getAlarm(){return this.alarmAt;}
  async setAlarm(value){this.alarmAt=value;}
  async deleteAlarm(){this.alarmAt=null;}
}
class FakeD1 {
  prepare(sql){
    return {bind:()=>({
      all:async()=>({results:sql.includes("SELECT user_id FROM community_members")?[{user_id:USER_ID},{user_id:PEER_ID}]:[]})
    })};
  }
}
function makeHub(){
  const events=[],requests=[];
  const env={
    DB_COMMUNITY:new FakeD1(),
    REALTIME:{
      idFromName:name=>name,
      get:roomId=>({fetch:async(input,init={})=>{
        const url=new URL(typeof input==="string"?input:input.url);
        if(url.pathname==="/publish"){
          events.push({roomId,event:JSON.parse(init.body||"{}")});
          return new Response(JSON.stringify({ok:true,connected:false,delivered:0}),{status:200});
        }
        requests.push({roomId,path:url.pathname,body:init.body?JSON.parse(init.body):null});
        return new Response(JSON.stringify({ok:true}),{status:200});
      }})
    }
  };
  const storage=new FakeStorage();
  return {hub:new RealtimeHub({storage},env),storage,events,requests};
}
async function mutate(hub,operation,sessionId){
  return hub.fetch(new Request("https://realtime.internal/presence/"+operation+"?communityId="+COMMUNITY_ID,{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({userId:USER_ID,sessionId})
  }));
}
async function presence(hub){
  const response=await hub.fetch(new Request("https://realtime.internal/presence?communityId="+COMMUNITY_ID));
  assert.equal(response.status,200);
  return (await response.json()).userIds;
}

test("community presence stays online until the final tab or device disconnects",async()=>{
  const {hub,events}=makeHub();
  assert.equal((await mutate(hub,"join",SESSION_ONE)).status,200);
  assert.deepEqual(await presence(hub),[USER_ID]);
  assert.equal((await mutate(hub,"join",SESSION_TWO)).status,200);
  assert.equal((await mutate(hub,"leave",SESSION_ONE)).status,200);
  assert.deepEqual(await presence(hub),[USER_ID]);
  assert.equal((await mutate(hub,"leave",SESSION_TWO)).status,200);
  assert.deepEqual(await presence(hub),[]);
  const transitions=events.map(item=>item.event).filter(event=>event.type==="community_presence"&&event.userId===USER_ID);
  assert.deepEqual([...new Set(transitions.map(event=>event.online))],[true,false]);
  assert.ok(transitions.every(event=>event.communityId===COMMUNITY_ID));
});

test("expired sessions are removed and publish an offline transition",async()=>{
  const {hub,storage,events}=makeHub();
  await storage.put("meta:community-id",COMMUNITY_ID);
  await storage.put("presence:"+USER_ID+":"+SESSION_ONE,{lastSeen:Date.now()-95_000});
  assert.deepEqual(await presence(hub),[]);
  const offline=events.map(item=>item.event).find(event=>event.type==="community_presence"&&event.userId===USER_ID&&event.online===false);
  assert.ok(offline);
});

test("active membership changes add and remove the community for every live user tab",async()=>{
  const {hub,requests}=makeHub();
  const sessionOne={userId:USER_ID,roomKind:"user",sessionId:SESSION_ONE,communityIds:[],closed:false,presenceReady:Promise.resolve()};
  const sessionTwo={userId:USER_ID,roomKind:"user",sessionId:SESSION_TWO,communityIds:[],closed:false,presenceReady:Promise.resolve()};
  hub.sessions.set({readyState:1},sessionOne);
  hub.sessions.set({readyState:1},sessionTwo);
  const sync=active=>hub.fetch(new Request("https://realtime.internal/presence/community",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({userId:USER_ID,communityId:COMMUNITY_ID,active})
  }));
  let response=await sync(true);
  assert.equal(response.status,200);
  assert.deepEqual(sessionOne.communityIds,[COMMUNITY_ID]);
  assert.deepEqual(sessionTwo.communityIds,[COMMUNITY_ID]);
  assert.equal(requests.filter(item=>item.path==="/presence/join").length,2);
  response=await sync(false);
  assert.equal(response.status,200);
  assert.deepEqual(sessionOne.communityIds,[]);
  assert.deepEqual(sessionTwo.communityIds,[]);
  assert.equal(requests.filter(item=>item.path==="/presence/leave").length,2);
});
