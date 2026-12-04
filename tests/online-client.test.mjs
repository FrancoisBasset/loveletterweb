import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomClient, invitation } from '../dist/online.js';
import { createLocalDB } from '../scripts/local-db.mjs';
import { handleRooms } from '../server/rooms.js';

const storage = () => {
  const values = new Map();
  return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
};

test('the browser retries lost create and action responses, including after closing and reopening the tab',async t=>{
  const db=createLocalDB();
  t.after(()=>db.close());
  const calls=[],messages=[];
  let dropNext=true;
  const original={};
  for(const key of ['fetch','window','document','sessionStorage','localStorage'])original[key]=Object.getOwnPropertyDescriptor(globalThis,key);
  t.after(()=>{
    for(const [key,descriptor] of Object.entries(original)){
      if(descriptor)Object.defineProperty(globalThis,key,descriptor);
      else delete globalThis[key];
    }
  });
  globalThis.document={hidden:true};
  globalThis.window={location:{href:'https://example.test/?discard=1#foo'}};
  globalThis.localStorage=storage();
  globalThis.sessionStorage=storage();
  globalThis.fetch=async (path,init)=>{
    calls.push({path,body:init.body&&JSON.parse(init.body)});
    const response=await handleRooms(new Request(new URL(path,'https://example.test'),init),{DB:db});
    if(dropNext){dropNext=false;throw new Error('Lost reply');}
    return response;
  };
  const callbacks={onStatus(){},onUpdate(){},onLeft(){},onError(message){messages.push(message);}};
  const first=new RoomClient('',callbacks);
  await first.enter('Hôte',true);
  assert.ok(messages.length);assert.equal(first.room,null);
  await first.enter('Hôte',true);
  assert.equal(calls[0].body.claim,calls[1].body.claim);
  assert.equal(first.room.seats.length,1);
  const code=first.room.code;
  assert.equal(invitation(code),'https://example.test/?salon='+code);
  assert.ok(!invitation(code).includes(first.token));

  dropNext=true;
  const firstTap=first.act('addBot',{difficulty:'hard'});
  const secondTap=first.act('addBot',{difficulty:'hard'});
  await Promise.all([firstTap,secondTap]);
  assert.ok(first.pending);assert.ok(first.locked);
  const originalIntent={...first.pending};
  first.stop();

  const reloaded=new RoomClient(code,callbacks);
  assert.deepEqual(reloaded.pending,originalIntent);
  await reloaded.refresh();
  assert.equal(reloaded.pending,null);
  assert.deepEqual(calls.filter(c=>c.body?.type==='addBot').map(c=>c.body),[originalIntent,originalIntent]);
  assert.equal(reloaded.room.seats.length,2);
  assert.equal(reloaded.room.seats.filter(s=>s.bot).length,1);
  await reloaded.refresh();
  assert.match(calls.at(-1).path,/\?since=/);
  reloaded.stop();
});
