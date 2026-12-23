/* SPDX-License-Identifier: GPL-3.0-only */
(() => {
  const endpoint = 'https://music.youtube.com/youtubei/v1/search';
  const clientVersion = '1.20260114.03.00';
  const songFilter = 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D';
  const list = value => Array.isArray(value) ? value : [];
  const label = value => typeof value === 'string' ? value.trim() : '';
  const videoId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value);

  function song(row) {
    const card = row?.musicTwoRowItemRenderer;
    const item = row?.musicResponsiveListItemRenderer ?? (card && {
      ...card, thumbnail:card.thumbnailRenderer,
      flexColumns:[card.title,card.subtitle].map(text=>({musicResponsiveListItemFlexColumnRenderer:{text}})),
    });
    const id = item?.playlistItemData?.videoId ?? item?.navigationEndpoint?.watchEndpoint?.videoId ??
      item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;
    if (!videoId(id)) return null;
    const columns = list(item.flexColumns).map(column => list(column.musicResponsiveListItemFlexColumnRenderer?.text?.runs));
    const title = columns[0]?.map(run => typeof run.text === 'string' ? run.text : '').join('').trim();
    if (!title) return null;
    const metadata = columns.slice(1).flat();
    const artists = metadata.filter(run => run.navigationEndpoint?.browseEndpoint?.browseId?.startsWith('UC'))
      .slice(0, 32).map(run => ({ name: label(run.text).slice(0, 512), id: run.navigationEndpoint.browseEndpoint.browseId })).filter(entry => entry.name);
    const album = metadata.find(run => run.navigationEndpoint?.browseEndpoint?.browseId?.startsWith('MPRE'));
    const duration = [...list(item.fixedColumns).flatMap(column => list(column.musicResponsiveListItemFixedColumnRenderer?.text?.runs)), ...metadata]
      .map(run => label(run.text)).find(text => /^(?:\d+:)?\d{1,2}:\d{2}$/.test(text));
    const durationMs = duration?.split(':').reduce((total, part) => total * 60 + Number(part), 0) * 1000;
    const artworkUrl = list(item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails).map(image => image?.url).reverse()
      .find(url => typeof url === 'string' && url.length <= 4096 && /^https:\/\/(?:lh3\.googleusercontent\.com|i\.ytimg\.com)\/[^\s\\#]+$/.test(url));
    return {
      id, title: title.slice(0, 1024), artists: artists.length ? artists : [{ name: '未知歌手' }],
      ...(album && label(album.text) ? { album: { name: label(album.text).slice(0, 1024), id: album.navigationEndpoint.browseEndpoint.browseId } } : {}),
      ...(durationMs > 0 && durationMs <= 86400000 ? { durationMs } : {}),
      ...(artworkUrl ? { artworkUrl } : {}),
    };
  }

  const filters = {
    album: 'EgWKAQIYAWoKEAkQChAFEAMQBA%3D%3D',
    artist: 'EgWKAQIgAWoKEAkQChAFEAMQBA%3D%3D',
    playlist: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  };
  const patterns = { album: /^MPRE[A-Za-z0-9_-]{1,120}$/, artist: /^UC[A-Za-z0-9_-]{1,120}$/, playlist: /^VL[A-Za-z0-9_-]{1,120}$/ };
  const textOf = value => label(value?.simpleText) || list(value?.runs).map(run => label(run?.text)).join('').trim();
  function catalogItem(row, kind) {
    const item = row?.musicResponsiveListItemRenderer ?? row?.musicTwoRowItemRenderer;
    if (!item) return null;
    const titleField = item.title ?? item.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text;
    const browseId = (item.navigationEndpoint ?? titleField?.runs?.[0]?.navigationEndpoint)?.browseEndpoint?.browseId;
    const title = textOf(titleField).slice(0, 512);
    if (!title || typeof browseId !== 'string' || !patterns[kind].test(browseId)) return null;
    const id = kind === 'playlist' ? browseId.slice(2) : browseId;
    const art = (item.thumbnail ?? item.thumbnailRenderer)?.musicThumbnailRenderer?.thumbnail?.thumbnails;
    const artworkUrl = list(art).map(image => image?.url).reverse().find(url => typeof url === 'string' && url.length <= 4096 && /^https:\/\/(?:lh3\.googleusercontent\.com|i\.ytimg\.com)\/[^\s\\#]+$/.test(url));
    return { id, ...(kind === 'artist' ? {name: title} : kind === 'album' ? {title, artists: []} : {title, isEditable: false}),
      ...(artworkUrl ? {artworkUrl} : {}) };
  }
  async function browse(host, browseId, token) {
    const suffix = token ? `?continuation=${encodeURIComponent(token)}&ctoken=${encodeURIComponent(token)}` : '';
    const response = await host.http.request({url: 'https://music.youtube.com/youtubei/v1/browse' + suffix,
      method: 'POST', headers: {Accept: 'application/json', Origin: 'https://music.youtube.com',
        'X-YouTube-Client-Name': '67', 'X-YouTube-Client-Version': clientVersion},
      body: JSON.stringify({context: {client: {clientName: 'WEB_REMIX', clientVersion, hl: 'en', gl: 'US'}},
        ...(token ? {} : {browseId}), ...(browseId==='FEmusic_charts'?{params:'ggMGCgQIgAQ%3D'}:{})})});
    if (response.status === 429) throw {code: 'RATE_LIMITED'};
    if (response.status === 401 || response.status === 403) throw {code: 'LOGIN_REQUIRED'};
    if (response.status === 404) throw {code: 'NOT_FOUND'};
    if (response.status !== 200) throw {code: 'NETWORK_REQUEST_FAILED'};
    return JSON.parse(response.body);
  }
  function sectionsOf(body) {
    const two = body.contents?.twoColumnBrowseResultsRenderer;
    const single = body.contents?.singleColumnBrowseResultsRenderer;
    return [...list(two?.secondaryContents?.sectionListRenderer?.contents),
      ...list((single ?? two)?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents)];
  }
  function shelfOf(body) {
    const next = body.continuationContents;
    if (next) return next.musicPlaylistShelfContinuation ?? next.musicShelfContinuation;
    return sectionsOf(body).map(section => section.musicPlaylistShelfRenderer ?? section.musicShelfRenderer).find(Boolean);
  }
  function sectionRows(section) {
    const shelf=section.musicCarouselShelfRenderer??section.musicShelfRenderer??section.gridRenderer;
    return list(shelf?.contents??shelf?.items);
  }
  function homeCollection(row) {
    const playlist=catalogItem(row,'playlist'); if(playlist) return playlist;
    const album=catalogItem(row,'album'); if(!album) return null;
    const card=row.musicTwoRowItemRenderer??row.musicResponsiveListItemRenderer;
    const endpoint=card?.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint;
    const id=endpoint?.watchPlaylistEndpoint?.playlistId??endpoint?.watchEndpoint?.playlistId;
    if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,120}$/.test(id)) return null;
    return {id,title:album.title,...(album.artworkUrl?{artworkUrl:album.artworkUrl}:{}),isEditable:false};
  }
  async function discovery(host, browseId, p=0, n=0) {
    const playlists=new Map(),songs=new Map(),seen=new Set();let cursor;
    for(let i=0;i<9;i++) {
      const body=await browse(host,browseId,cursor);
      const next=body.continuationContents?.sectionListContinuation;
      const sections=next?list(next.contents):sectionsOf(body);
      for(const row of sections.flatMap(sectionRows)) {
        const collection=homeCollection(row),track=song(row);
        if(collection&&!playlists.has(collection.id)) playlists.set(collection.id,collection);
        if(track&&!songs.has(track.id)) songs.set(track.id,track);
      }
      if(playlists.size>=p&&songs.size>=n) break;
      const block=next??body.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer;
      cursor=block?.continuations?.[0]?.nextContinuationData?.continuation;
      if(!cursor||typeof cursor!=='string'||cursor.length>2048||seen.has(cursor)) break;
      seen.add(cursor);
    }
    return {playlists:[...playlists.values()],songs:[...songs.values()]};
  }
  async function charts(host) {
    const body=await browse(host,'FEmusic_charts');
    const result=new Map();
    for(const section of sectionsOf(body)) {
      const shelf=section.musicCarouselShelfRenderer??section.gridRenderer;
      const header=shelf?.header?.musicCarouselShelfBasicHeaderRenderer??shelf?.header?.gridHeaderRenderer;
      const title=label(header?.title?.runs?.[0]?.text)||textOf(header?.title);
      const songs=sectionRows(section).map(song).filter(Boolean);
      if(!title||title.length>512||!songs.length||result.has(title)) continue;
      const artworkUrl=songs[0].artworkUrl;
      result.set(title,{songs,summary:{id:title,title,previewTracks:songs.slice(0,3),...(artworkUrl?{artworkUrl}:{})}});
    }
    return result;
  }
  function discoveryPage(items,page,pageSize) {
    return {items:items.slice((page-1)*pageSize,page*pageSize),page,pageSize,total:items.length,hasMore:page*pageSize<items.length};
  }
  async function detail(kind, id, page, pageSize, host) {
    const browseId = kind === 'playlist' ? `VL${id}` : id;
    if (typeof id !== 'string' || !patterns[kind].test(browseId)) throw {code: 'INVALID_ARGUMENT'};
    const key = JSON.stringify([kind, id, pageSize]);
    const stateKey = `browse-${kind}-v1`;
    let states = [];
    try { states = JSON.parse(await host.storage.get(stateKey) ?? '[]'); } catch (_) {}
    if (!Array.isArray(states)) states = [];
    const saved = states.find(entry => entry?.key === key);
    const pages = page === 1 ? {} : saved?.pages;
    const start = page === 1 ? {offset: 0, cursor: ''} : pages?.[page];
    if (!start) throw {code: 'NOT_FOUND'};
    const body = await browse(host, browseId, start.cursor);
    const header = body.header?.musicImmersiveHeaderRenderer ?? body.header?.musicDetailHeaderRenderer ??
      body.header?.musicVisualHeaderRenderer ?? sectionsOf(body).find(row => row.musicResponsiveHeaderRenderer)?.musicResponsiveHeaderRenderer;
    const title = textOf(header?.title).slice(0, 512) || (page > 1 && saved?.title) || id;
    const shelf = kind==='artist' && !start.cursor ? {contents:sectionsOf(body).flatMap(sectionRows)} : shelfOf(body);
    if (!shelf || !Array.isArray(shelf.contents)) throw {code: 'NOT_FOUND'};
    const rows = shelf.contents;
    const items = rows.map(song).filter(Boolean);
    const token = shelf.continuations?.[0]?.nextContinuationData?.continuation ??
      rows.find(row => row?.continuationItemRenderer)?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    const end = start.offset + pageSize;
    const next = end < items.length ? {cursor: start.cursor, offset: end} :
      typeof token === 'string' && token && token.length <= 2048 && token !== start.cursor ? {cursor: token, offset: 0} : null;
    if (next) pages[page + 1] = next;
    else delete pages[page + 1];
    for (const k of Object.keys(pages)) if (+k < page - 1 || +k > page + 1) delete pages[k];
    const state = [{key, pages, title}, ...states.filter(entry => entry?.key !== key).slice(0, 2)];
    while (state.length > 1 && JSON.stringify(state).length > 6000) state.pop();
    if (JSON.stringify(state).length > 6000) delete pages[page - 1];
    await host.storage.set(stateKey, JSON.stringify(state));
    const summary = kind === 'artist' ? {id, name: title} : kind === 'album' ? {id, title, artists: []} : {id, title, isEditable: false};
    return {summary, tracks: {items: items.slice(start.offset, end), page, pageSize, hasMore: !!next}};
  }

  async function fetchSongs(host, query, cursor, kind) {
    const params = cursor ? `?continuation=${encodeURIComponent(cursor)}&ctoken=${encodeURIComponent(cursor)}` : '';
    // Ask for only fields consumed by the song decoder. Full WEB_REMIX pages exceed the broker limit.
    const songFields = 'contents/musicResponsiveListItemRenderer(playlistItemData/videoId,navigationEndpoint/watchEndpoint/videoId,flexColumns/musicResponsiveListItemFlexColumnRenderer/text/runs(text,navigationEndpoint/browseEndpoint/browseId),fixedColumns/musicResponsiveListItemFixedColumnRenderer/text/runs/text,thumbnail/musicThumbnailRenderer/thumbnail/thumbnails/url),continuations/nextContinuationData/continuation';
    const fields = cursor ? 'continuationContents/musicShelfContinuation(' + songFields + ')'
      : 'contents/tabbedSearchResultsRenderer/tabs/tabRenderer/content/sectionListRenderer/contents/musicShelfRenderer(' + songFields + ')';
    const projection = kind === 'song' ? (cursor ? '&' : '?') + 'prettyPrint=false&fields=' + encodeURIComponent(fields) : '';
    const response = await host.http.request({
      url: endpoint + params + projection, method: 'POST',
      headers: { Accept: 'application/json', Origin: 'https://music.youtube.com', 'X-YouTube-Client-Name': '67', 'X-YouTube-Client-Version': clientVersion },
      body: JSON.stringify({ context: { client: { clientName: 'WEB_REMIX', clientVersion, hl: 'en', gl: 'US' } },
        ...(cursor ? {} : { query, params: filters[kind] ?? songFilter }) }),
    });
    if (response.status === 429) throw { code: 'RATE_LIMITED' };
    if (response.status < 200 || response.status >= 300) throw { code: 'NETWORK_REQUEST_FAILED' };
    const body = JSON.parse(response.body);
    const continuation = body.continuationContents?.musicShelfContinuation;
    const sections = list(body.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents);
    const shelves = continuation ? [continuation] : sections.map(section => section.musicShelfRenderer ?? section.itemSectionRenderer).filter(Boolean);
    const rows = shelves.flatMap(shelf => list(shelf.contents));
    const items = [...new Map(rows.map(row => kind === 'song' ? song(row) : catalogItem(row, kind)).filter(Boolean).map(item => [item.id, item])).values()];
    const next = shelves.flatMap(shelf => list(shelf.continuations)).map(entry => entry.nextContinuationData?.continuation)
      .find(value => typeof value === 'string' && value.length <= 2048) ?? '';
    return { items, next };
  }

  async function fetchLyrics(track, host) {
    const title = typeof track.title === 'string' ? track.title.trim() : '';
    const artist = track.artists?.[0]?.name;
    if (!title || typeof artist !== 'string' || !artist.trim()) return { lines: [] };
    const duration = Number.isFinite(track.durationMs) && track.durationMs > 0 ? track.durationMs / 1000 : null;
    const query = `track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist.trim())}`;
    for (const suffix of duration === null ? [''] : [`&duration=${Math.round(duration)}`, '']) {
      const response = await host.http.request({ url: `https://lrclib.net/api/get?${query}${suffix}`,
        headers: { Accept: 'application/json', 'User-Agent': 'MeloX (https://github.com/MeloX-Third/MeloX-Android)' } });
      if (response.status === 404) continue;
      if (response.status === 429) throw { code: 'RATE_LIMITED' };
      if (response.status !== 200) throw { code: 'NETWORK_REQUEST_FAILED' };
      const lyric = JSON.parse(response.body);
      if (duration !== null && (!Number.isFinite(lyric?.duration) || Math.abs(lyric.duration - duration) > 3)) continue;
      if (lyric?.instrumental === true) return { lines: [] };
      const lines = [];
      if (typeof lyric?.syncedLyrics === 'string') {
        for (const row of lyric.syncedLyrics.split(/\r?\n/)) {
          const match = /^\[(\d{1,4}):(\d{2})(?:[.:](\d{1,3}))?\](.*)$/.exec(row);
          if (!match) continue;
          const timeMs = (+match[1] * 60 + +match[2]) * 1000 + Number((match[3] ?? '').padEnd(3, '0'));
          if (timeMs <= 86400000) lines.push({ timeMs, text: match[4].trim().slice(0, 4096) });
        }
      }
      if (lines.some(line => line.text)) return { lines: lines.sort((a, b) => a.timeMs - b.timeMs).slice(0, 2000) };
      if (typeof lyric?.plainLyrics === 'string' && lyric.plainLyrics.trim()) {
        return { isUnsynchronized: true, lines: lyric.plainLyrics.split(/\r?\n/).map(row => row.trim())
          .filter(Boolean).slice(0, 2000).map(text => ({ timeMs: 0, text: text.slice(0, 4096) })) };
      }
    }
    return { lines: [] };
  }

  async function searchKind(kind, query, page, pageSize, host) {
      const cleanQuery = query.trim();
      const empty = { items: [], page, pageSize, hasMore: false };
      if (!cleanQuery) return empty;
      const key = JSON.stringify([kind, cleanQuery, pageSize]);
      let saved = [];
      try { saved = JSON.parse(await host.storage.get(`search-${kind}-cursors-v3`) ?? '[]'); } catch (_) {}
      if (!Array.isArray(saved)) saved = [];
      const pages = page === 1 ? {} : (saved.find(state => state?.key === key)?.pages ?? {});
      const entry = page === 1 ? { cursor: '', offset: 0 } : pages[page];
      if (!entry) throw { code: 'NOT_FOUND' };
      const { items, next } = await fetchSongs(host, cleanQuery, entry.cursor, kind);
      const offset = entry.offset + pageSize;
      const following = offset < items.length ? { cursor: entry.cursor, offset } : next && next !== entry.cursor ? { cursor: next, offset: 0 } : null;
      if (following) pages[page + 1] = following;
      else delete pages[page + 1];
      for (const position of Object.keys(pages)) if (Math.abs(Number(position) - page) > 4) delete pages[position];
      const states = [{ key, pages }, ...saved.filter(state => state?.key !== key).slice(0, 2)];
      while (states.length > 1 && JSON.stringify(states).length > 5000) states.pop();
      for (const position of Object.keys(pages)) {
        if (JSON.stringify(states).length <= 5000) break;
        if (Number(position) !== page + 1) delete pages[position];
      }
      const stored = JSON.stringify(states);
      if (stored.length > 5000) throw { code: 'UNSUPPORTED_OPERATION' };
      await host.storage.set(`search-${kind}-cursors-v3`, stored);
      return { ...empty, items: items.slice(entry.offset, offset), hasMore: Boolean(following) };
  }

  const scopedShelfPage=(()=>{
const operations = Object.freeze({
  userPlaylists: ['yt.channel.playlists.batch.v1','playlist'],
  savedAlbums: ['yt.channel.albums.batch.v1','album'],
  followedArtists: ['yt.channel.artists.batch.v1','artist'],
});
const invalid = () => { throw {code:'INVALID_ARGUMENT'}; };
const field = (v, n) => typeof v === 'string' && v.trim().length && v.length <= n && !/[\x00-\x1f\x7f]/.test(v) ? v : invalid();
const id = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(v) ? v : invalid();
// Host supplies only the invocation's bound batch. No cursor, channel ID, URL, or auth data accepted.
async function channelShelfBatch(entry, host, first) {
  if (!Object.hasOwn(operations, entry)) invalid();
  if (typeof host?.catalogRead !== 'function') throw {code:'UNSUPPORTED_OPERATION'};
  const [op,kind]=operations[entry];
  const result=await host.catalogRead(op,{});
  if(result?.status!==200) invalid();
  const batch=result.data;
  if (!batch || typeof batch.first!=='boolean' || typeof batch.hasNext!=='boolean' ||
      !Array.isArray(batch.rows) || batch.rows.length>500) invalid();
  if (first!==batch.first) invalid();
  const rows=[];
  for (const raw of batch.rows) {
    if (!raw || !['playlist','album','artist','other'].includes(raw.kind)) invalid();
    if (raw.kind!==kind) continue;
    const out={id:id(raw.id)};
    if(kind==='artist') out.name=field(raw.name,512);
    else out.title=field(raw.title,1024);
    if(kind==='playlist') { if(typeof raw.isEditable!=='boolean') invalid(); out.isEditable=raw.isEditable; }
    if(raw.artworkUrl!=null && typeof raw.artworkUrl==='string' && raw.artworkUrl.length<=4096 &&
       /^https:\/\/(?:lh3\.googleusercontent\.com|i\.ytimg\.com)\/[^\s\\#]+$/.test(raw.artworkUrl)) out.artworkUrl=raw.artworkUrl;
    if(kind==='album'){
      if(raw.artists!=null && (!Array.isArray(raw.artists)||raw.artists.length>32)) invalid();
      out.artists=(raw.artists||[]).map(a=>({name:field(a?.name,512),...(a?.id==null?{}:{id:id(a.id)})}));
      if(raw.releaseDate!=null) out.releaseDate=field(raw.releaseDate,32);
    }
    if(kind==='playlist'){
      if(raw.creatorName!=null) out.creatorName=field(raw.creatorName,512);
      if(raw.description!=null) out.description=field(raw.description,4096);
      if(raw.trackCount!=null){if(!Number.isSafeInteger(raw.trackCount)||raw.trackCount<0) invalid();out.trackCount=raw.trackCount;}
    }
    rows.push(out);
  }
  if (kind==='playlist' && batch.first && !batch.rows.some(r=>r.id==='LM'))
    rows.unshift({id:'LM',title:'Liked songs',isEditable:false});
  return {items:rows,hasNext:batch.hasNext};
}

  async function pageFor(entry,page,pageSize,host) {
    if(typeof host?.catalogRead!=='function') return currentChannelLibrary(host);
    if(!Number.isInteger(page)||page<1||page>100||!Number.isInteger(pageSize)||pageSize<1||pageSize>100) invalid();
    const start=(page-1)*pageSize,end=start+pageSize,items=[];
    let n=0;
    for(let batchIndex=0;batchIndex<16;batchIndex++) {
      const batch=await channelShelfBatch(entry,host,batchIndex===0);
      for(const row of batch.items){if(n>=start&&n<end)items.push(row);n++;}
      if(!batch.hasNext||n>end) return {items,page,pageSize,hasMore:n>end,...(batch.hasNext?{}:{total:n})};
    }
    throw {code:'UNSUPPORTED_OPERATION'};
  }
    return pageFor;
  })();
  async function currentChannelLibrary(host) {
    if(!host.nativeCatalog?.library) throw {code:'UNSUPPORTED_OPERATION'};
    return host.nativeCatalog.library();
  }

  globalThis.meloxPlugin = {
    async uiPage(request) {
      if (request.entry!=='login') throw {code:'INVALID_ARGUMENT'};
      return {template:'connection',title:'YouTube Music 登录与频道',controls:[
        {type:'nativeSignIn',id:'login',label:'打开官方网页登录',value:'youtubeWeb'},
        {type:'nativeSignIn',id:'channels',label:'选择当前账号的频道',value:'youtubeChannel'},
      ]};
    },
    async uiAction() {throw {code:'UNSUPPORTED_OPERATION'};},
    accountSummary: currentChannelLibrary,
    userPlaylists: (page,size,host)=>scopedShelfPage('userPlaylists',page,size,host),
    savedAlbums: (page,size,host)=>scopedShelfPage('savedAlbums',page,size,host),
    followedArtists: (page,size,host)=>scopedShelfPage('followedArtists',page,size,host),
    async libraryMutation(input) {
      const {action,playlist,song,member,successor,name,value}=input;
      const invalid=()=>{throw {code:'INVALID_ARGUMENT'};};
      const text=v=>typeof v==='string' && v.trim().length && v.length<=1024 && !/[\x00-\x1f]/.test(v)?v:invalid();
      const flag=()=>typeof value==='boolean'?value:invalid();
      const video=()=>typeof song==='string'&&/^[a-zA-Z0-9_-]{11}$/.test(song)?song:invalid();
      const result=fields=>({operation:action,payload:JSON.stringify(fields)});
      if(action==='favorite') return result({song:video(),value:flag()});
      if(action==='create') return result({name:text(name)});
      if(typeof playlist!=='string'||!/^[a-zA-Z0-9_-]{1,256}$/.test(playlist)||['LM','VLLM'].includes(playlist)) invalid();
      switch(action) {
        case 'append': return result({playlist,song:video()});
        case 'remove': return result({playlist,song:video(),member:text(member)});
        case 'move': {
          if(successor===member) invalid();
          return result({playlist,member:text(member),...(successor===undefined?{}:{successor:text(successor)})});
        }
        case 'rename': return result({playlist,name:text(name)});
        case 'delete': return result({playlist});
        case 'subscribe': return result({playlist,value:flag()});
        default: invalid();
      }
    },
    async mediaOrder(requested,options) {
      if(!Array.isArray(options)||!options.length||options.length>128) throw {code:'INVALID_ARGUMENT'};
      const target = requested==='standard'?128000:requested==='high'?256000:Infinity;
      const compare = (a,b) => Number(a.bitrate<=0)-Number(b.bitrate<=0) || (Number.isFinite(target)?
        Math.abs(a.bitrate-target)-Math.abs(b.bitrate-target):b.bitrate-a.bitrate);
      return {keys:options.slice().sort(compare).map(o=>o.key)};
    },
    lyrics: fetchLyrics,
    search: (...args) => searchKind('song', ...args),
    searchAlbums: (...args) => searchKind('album', ...args),
    searchArtists: (...args) => searchKind('artist', ...args),
    searchPlaylists: (...args) => searchKind('playlist', ...args),
    async playlists(page, size, host) {
      return discoveryPage((await discovery(host,'FEmusic_home',page*size,0)).playlists,page,size);
    },
    async rankings(page,size,host) {
      return discoveryPage(Array.from((await charts(host)).values(),v=>v.summary),page,size);
    },
    async rankingTracks(id,page,size,host) {
      const section=(await charts(host)).get(id);
      if(!section) throw {code:'NOT_FOUND'};
      return discoveryPage(section.songs,page,size);
    },
    async homeFeed(p,n,r,host) {
      const home=p||n?await discovery(host,'FEmusic_home',p,n):{playlists:[],songs:[]};
      const rankings=r?Array.from((await charts(host)).values(),v=>v.summary).slice(0,r):[];
      return {recommendedPlaylists:home.playlists.slice(0,p),newSongs:home.songs.slice(0,n),rankings};
    },
    albumDetail: (...args) => detail('album', ...args),
    artistDetail: (...args) => detail('artist', ...args),
    playlistDetail: (id,page,size,host) => host.account?.id==='youtube-channel'
      ? currentChannelLibrary(host) : detail('playlist',id,page,size,host),
  };
})();
