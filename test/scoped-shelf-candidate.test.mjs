import test from 'node:test';
import assert from 'node:assert/strict';
import {channelShelfBatch as read} from '../candidate/scoped-read/channel-shelf.mjs';
const h = (op, first, rows) => ({catalogRead(actual,args) {
  assert.equal(actual,op);assert.deepEqual(args,{});return {first,rows,hasNext:false};
}});
const p={kind:'playlist',id:'PL1',title:'One',isEditable:true};
test('independent scoped shelf mapping adds liked only to first playlist batch, without forwarding response extras',async()=>{
  const op='yt.channel.playlists.batch.v1';
  const first=await read('userPlaylists',h(op,true,[{kind:'other'}, {...p,privateExtra:'omit'}]));
  assert.deepEqual(first.items,[{id:'LM',title:'Liked songs',isEditable:false},{id:'PL1',title:'One',isEditable:true}]);
  assert.equal((await read('userPlaylists',h(op,true,[{...p,id:'LM'}]))).items.length,1);
  assert.equal((await read('userPlaylists',h(op,false,[]))).items.length,0);
});
test('typed shelf operations never request alternate transport or accept an invalid projection',async()=>{
  assert.deepEqual((await read('savedAlbums',h('yt.channel.albums.batch.v1',true,[p,{kind:'album',id:'MPRE1',title:'A'}]))).items,[{id:'MPRE1',title:'A'}]);
  assert.deepEqual((await read('followedArtists',h('yt.channel.artists.batch.v1',true,[{kind:'artist',id:'UC1',name:'N'}]))).items,[{id:'UC1',name:'N'}]);
  await assert.rejects(read('userPlaylists',{}),{code:'UNSUPPORTED_OPERATION'});
  await assert.rejects(read('constructor',{}),{code:'INVALID_ARGUMENT'});
  await assert.rejects(read('userPlaylists',h('yt.channel.playlists.batch.v1',true,[{...p,id:'bad/url'}])),{code:'INVALID_ARGUMENT'});
});
