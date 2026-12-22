import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const {meloxPlugin:p}=vm.runInNewContext(readFileSync(new URL('../src/index.js',import.meta.url),'utf8')+';globalThis');
const playlist={kind:'playlist',id:'PL1',title:'P',isEditable:true,unknown:'omit'};
const clean=x=>JSON.parse(JSON.stringify(x));
function host(id,batches){let i=0;return {nativeCatalog:{library(){assert.fail('no downgrade')}},catalogRead(op,args){
  assert.equal(op,id);assert.deepEqual(clean(args),{});assert.ok(i<batches.length);return {status:200,data:{first:i===0,hasNext:i+1<batches.length,rows:batches[i++]}};
}};}
test('source policy: insert LM once, filter types and extras, page/look ahead across opaque batches',async()=>{
 const op='yt.channel.playlists.batch.v1';
 const batches=[[playlist],[{kind:'other'}],[{...playlist,id:'PL2'}]];
 const a=await p.userPlaylists(1,2,host(op,batches)),b=await p.userPlaylists(2,2,host(op,batches));
 assert.deepEqual(clean(a.items),[{id:'LM',title:'Liked songs',isEditable:false},{id:'PL1',title:'P',isEditable:true}]); assert.equal(a.hasMore,true);
 assert.deepEqual(clean(b.items.map(x=>x.id)),['PL2']);assert.equal(b.total,3);
 assert.equal((await p.userPlaylists(1,2,host(op,[[{...playlist,id:'LM'}]]))).items.length,1);
});
test('source policy: albums and artists use scoped read only, preserve safe metadata, reject malformed responses',async()=>{
 const art='https://i.ytimg.com/cover';const album={kind:'album',id:'MPRE1',title:'A',artists:[{id:'UC1',name:'N'}],releaseDate:'2025',artworkUrl:art};
 const a=await p.savedAlbums(1,20,host('yt.channel.albums.batch.v1',[[album]]));
 assert.deepEqual(clean(a.items[0]),{id:'MPRE1',title:'A',artists:album.artists,releaseDate:'2025',artworkUrl:art});
 const f=await p.followedArtists(1,1,host('yt.channel.artists.batch.v1',[[{kind:'artist',id:'UC1',name:'N'}]]));assert.equal(f.items[0].name,'N');
 await assert.rejects(p.userPlaylists(1,20,host('yt.channel.playlists.batch.v1',[[{...playlist,id:'bad/url'}]])),{code:'INVALID_ARGUMENT'});
 await assert.rejects(p.userPlaylists(1,20,{catalogRead:async()=>{throw {code:'CANCELLED'}},nativeCatalog:{library(){assert.fail()}}}),{code:'CANCELLED'});
 assert.equal(await p.userPlaylists(1,20,{nativeCatalog:{library:()=>17}}),17);
 await assert.rejects(p.savedAlbums(1,20,{catalogRead:async()=>({first:false,hasNext:false,rows:[]})}),{code:'INVALID_ARGUMENT'});
});
