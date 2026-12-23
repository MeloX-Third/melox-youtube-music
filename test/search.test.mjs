import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

const {meloxPlugin: plugin} = vm.runInNewContext(
  readFileSync(new URL('../src/index.js', import.meta.url), 'utf8') + '\n globalThis',
);
const row = videoId => ({musicResponsiveListItemRenderer: {playlistItemData: {videoId},
  flexColumns: [{musicResponsiveListItemFlexColumnRenderer: {text: {runs: [{text: `Song ${videoId}`}]}}}],
}});

test('search consumes the entire first shelf before fetching a continuation', async () => {
  const store = new Map();
  const host = {
    storage: {get: async key => store.get(key), set: async (key, value) => store.set(key, value)},
    http: {request: async request => {
      const url = new URL(request.url);
      assert.equal(url.origin, 'https://music.youtube.com');
      const payload = JSON.parse(request.body);
      assert.equal(payload.context.client.clientName, 'WEB_REMIX');
      assert.match(url.searchParams.get('fields'), /musicResponsiveListItemRenderer/);
      if (url.searchParams.get('continuation') === 'cursor') {
        return {status: 200, body: JSON.stringify({continuationContents: {musicShelfContinuation: {contents: [row('ccccccccccc')]}}})};
      }
      assert.equal(payload.query, 'song');
      const shelf = {contents: [row('aaaaaaaaaaa'), row('bbbbbbbbbbb')], continuations: [{nextContinuationData: {continuation: 'cursor'}}]};
      const content = {sectionListRenderer: {contents: [{musicShelfRenderer: shelf}]}};
      return {status: 200, body: JSON.stringify({contents: {tabbedSearchResultsRenderer: {tabs: [{tabRenderer: {content}}]}}})};
    }},
  };
  for (const [index, id] of ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'].entries()) {
    const page = await plugin.search('song', index + 1, 1, host);
    assert.equal(page.items[0].id, id);
    assert.equal(page.hasMore, index < 2);
  }
});

test('interleaved queries retain their continuation and source IDs', async () => {
  const store = new Map();
  const first = row('aaaaaaaaaaa');
  first.musicResponsiveListItemRenderer.flexColumns.push({musicResponsiveListItemFlexColumnRenderer: {text: {runs: [
    {text: 'Artist', navigationEndpoint: {browseEndpoint: {browseId: 'UCexample'}}},
    {text: 'Album', navigationEndpoint: {browseEndpoint: {browseId: 'MPREexample'}}},
  ]}}});
  const host = {
    storage: {get: async key => store.get(key), set: async (key, value) => store.set(key, value)},
    http: {request: async request => {
      const cursor = new URL(request.url).searchParams.get('continuation');
      const payload = JSON.parse(request.body);
      const shelf = cursor ? {contents: [row(cursor)]} : {
        contents: [first], continuations: [{nextContinuationData: {continuation: payload.query}}],
      };
      return {status: 200, body: JSON.stringify({continuationContents: {musicShelfContinuation: shelf}})};
    }},
  };
  const initial = await plugin.search('bbbbbbbbbbb', 1, 10, host);
  assert.equal(initial.items[0].artists[0].id, 'UCexample');
  assert.equal(initial.items[0].album.id, 'MPREexample');
  await plugin.search('ccccccccccc', 1, 10, host);
  assert.equal((await plugin.search('bbbbbbbbbbb', 2, 10, host)).items[0].id, 'bbbbbbbbbbb');
  assert.equal((await plugin.search('ccccccccccc', 2, 10, host)).items[0].id, 'ccccccccccc');
  await assert.rejects(plugin.search('unknown', 2, 10, host), {code: 'NOT_FOUND'});
});

test('catalog identities and duplicate members survive paging across a shelf', async () => {
  const cache = new Map();
  const host = {storage: {get: async k => cache.get(k), set: async (k,v) => cache.set(k,v)}, http: {request: async request => {
    const params = JSON.parse(request.body);
    if (request.url.endsWith('/search')) {
      const contents = ['VLPL123', 'UC123', 'MPRE123'].map(browseId => ({musicTwoRowItemRenderer: {
        title: {runs: [{text: 'Title'}]}, navigationEndpoint: {browseEndpoint: {browseId}},
      }}));
      return {status: 200, body: JSON.stringify({continuationContents:{musicShelfContinuation:{contents}}})};
    }
    assert.equal(params.browseId, 'VLPL123');
    const contents = [{musicPlaylistShelfRenderer: {contents: [row('aaaaaaaaaaa'), row('aaaaaaaaaaa'), row('bbbbbbbbbbb')]}}];
    return {status: 200, body: JSON.stringify({contents:{twoColumnBrowseResultsRenderer:{secondaryContents:{sectionListRenderer:{contents}}}}})};
  }}};
  for (const [method, id] of [['searchPlaylists','PL123'],['searchArtists','UC123'],['searchAlbums','MPRE123']]) {
    const result = await plugin[method]('test', 1, 20, host);
    assert.deepEqual(Array.from(result.items, item => item.id), [id]);
  }
  const first = await plugin.playlistDetail('PL123', 1, 2, host);
  assert.deepEqual(Array.from(first.tracks.items, track => track.id), ['aaaaaaaaaaa', 'aaaaaaaaaaa']);
  assert.equal(first.tracks.hasMore, true);
  assert.equal((await plugin.playlistDetail('PL123', 2, 2, host)).tracks.items[0].id, 'bbbbbbbbbbb');
});

test('home playlists come from a real browse shelf, not an invented search query',async()=>{
  const entry={musicTwoRowItemRenderer:{title:{runs:[{text:'Set'}]},navigationEndpoint:{browseEndpoint:{browseId:'VLabc'}}}};
  const sectionListRenderer={contents:[{musicCarouselShelfRenderer:{contents:[entry,entry]}}]};
  const result=await plugin.playlists(1,10,{http:{request:async r=>{
    assert.equal(JSON.parse(r.body).browseId,'FEmusic_home');assert.ok(r.url.endsWith('/browse'));
    return {status:200,body:JSON.stringify({contents:{singleColumnBrowseResultsRenderer:{tabs:[{tabRenderer:{content:{sectionListRenderer}}}]}}})};
  }}});
  assert.equal(result.items.length,1);assert.equal(result.items[0].id,'abc');
});

test('chart identity is the exact section title; preview and continuation use the same order',async()=>{
  const title='Top 100 · 全球';
  const section={musicCarouselShelfRenderer:{header:{musicCarouselShelfBasicHeaderRenderer:{title:{runs:[{text:title}]}}},
    contents:[row('aaaaaaaaaaa'),row('bbbbbbbbbbb'),row('ccccccccccc'),row('ddddddddddd')]}};
  const host={http:{async request(req){
    assert.equal(JSON.parse(req.body).browseId,'FEmusic_charts');
    const content={sectionListRenderer:{contents:[section]}};
    return {status:200,body:JSON.stringify({contents:{singleColumnBrowseResultsRenderer:{tabs:[{tabRenderer:{content}}]}}})};
  }}};
  const result=await plugin.homeFeed(0,0,1,host);
  assert.equal(result.rankings[0].id,title);assert.equal(result.rankings[0].previewTracks.length,3);
  assert.equal((await plugin.rankingTracks(title,2,3,host)).items[0].id,'ddddddddddd');
});

test('signed-in playlist uses only the host-bound channel and original call arguments', async () => {
  const calls = [];
  const payload = {summary:{id:'PLprivate',title:'Saved',isEditable:true},tracks:{items:[],page:2,pageSize:20,hasMore:false}};
  const host = {account:{id:'youtube-channel'}, nativeCatalog:{library(...args){calls.push(args);return payload;}},
    http:{request(){throw Error('private catalog must not call guest HTTP');}}};
  assert.equal(await plugin.playlistDetail('PLprivate',2,20,host),payload);
  assert.deepEqual(calls,[[]]);
});
