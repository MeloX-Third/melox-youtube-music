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
