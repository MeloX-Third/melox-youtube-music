/* SPDX-License-Identifier: GPL-3.0-only */
(() => {
  const endpoint = 'https://music.youtube.com/youtubei/v1/search';
  const clientVersion = '1.20260114.03.00';
  const songFilter = 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D';
  const list = value => Array.isArray(value) ? value : [];
  const label = value => typeof value === 'string' ? value.trim() : '';
  const videoId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value);

  function song(row) {
    const item = row?.musicResponsiveListItemRenderer;
    const id = item?.playlistItemData?.videoId ?? item?.navigationEndpoint?.watchEndpoint?.videoId;
    if (!videoId(id)) return null;
    const columns = list(item.flexColumns).map(column => list(column.musicResponsiveListItemFlexColumnRenderer?.text?.runs));
    const title = columns[0]?.map(run => label(run.text)).join('').trim();
    if (!title) return null;
    const metadata = columns.slice(1).flat();
    const artists = metadata.filter(run => run.navigationEndpoint?.browseEndpoint?.browseId?.startsWith('UC'))
      .slice(0, 32).map(run => ({ name: label(run.text).slice(0, 512) })).filter(entry => entry.name);
    const album = metadata.find(run => run.navigationEndpoint?.browseEndpoint?.browseId?.startsWith('MPRE'));
    const duration = [...list(item.fixedColumns).flatMap(column => list(column.musicResponsiveListItemFixedColumnRenderer?.text?.runs)), ...metadata]
      .map(run => label(run.text)).find(text => /^(?:\d+:)?\d{1,2}:\d{2}$/.test(text));
    const durationMs = duration?.split(':').reduce((total, part) => total * 60 + Number(part), 0) * 1000;
    const artworkUrl = list(item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails).map(image => image?.url).reverse()
      .find(url => typeof url === 'string' && url.length <= 4096 && /^https:\/\/(?:lh3\.googleusercontent\.com|i\.ytimg\.com)\/[^\s\\#]+$/.test(url));
    return {
      id, title: title.slice(0, 1024), artists: artists.length ? artists : [{ name: '未知歌手' }],
      ...(album && label(album.text) ? { album: { name: label(album.text).slice(0, 1024) } } : {}),
      ...(durationMs > 0 && durationMs <= 86400000 ? { durationMs } : {}),
      ...(artworkUrl ? { artworkUrl } : {}),
    };
  }

  async function fetchSongs(host, query, cursor) {
    const params = cursor ? `?continuation=${encodeURIComponent(cursor)}&ctoken=${encodeURIComponent(cursor)}` : '';
    const response = await host.http.request({
      url: endpoint + params, method: 'POST',
      headers: { Accept: 'application/json', Origin: 'https://music.youtube.com', 'X-YouTube-Client-Name': '67', 'X-YouTube-Client-Version': clientVersion },
      body: JSON.stringify({ context: { client: { clientName: 'WEB_REMIX', clientVersion, hl: 'en', gl: 'US' } },
        ...(cursor ? {} : { query, params: songFilter }) }),
    });
    if (response.status === 429) throw { code: 'RATE_LIMITED' };
    if (response.status < 200 || response.status >= 300) throw { code: 'NETWORK_REQUEST_FAILED' };
    const body = JSON.parse(response.body);
    const continuation = body.continuationContents?.musicShelfContinuation;
    const sections = list(body.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents);
    const shelves = continuation ? [continuation] : sections.map(section => section.musicShelfRenderer ?? section.itemSectionRenderer).filter(Boolean);
    const rows = shelves.flatMap(shelf => list(shelf.contents));
    const items = [...new Map(rows.map(song).filter(Boolean).map(item => [item.id, item])).values()];
    const next = shelves.flatMap(shelf => list(shelf.continuations)).map(entry => entry.nextContinuationData?.continuation)
      .find(value => typeof value === 'string' && value.length <= 2048) ?? '';
    return { items, next };
  }

  globalThis.meloxPlugin = {
    async search(query, page, pageSize, host) {
      const cleanQuery = query.trim();
      const empty = { items: [], page, pageSize, hasMore: false };
      if (!cleanQuery) return empty;
      const key = JSON.stringify([cleanQuery, pageSize]);
      const saved = page === 1 ? null : JSON.parse(await host.storage.get('search-cursors') ?? 'null');
      const pages = saved?.key === key ? saved.pages : {};
      const entry = page === 1 ? { cursor: '', offset: 0 } : pages[page];
      if (!entry) return empty;
      const { items, next } = await fetchSongs(host, cleanQuery, entry.cursor);
      const offset = entry.offset + pageSize;
      const following = offset < items.length ? { cursor: entry.cursor, offset } : next && next !== entry.cursor ? { cursor: next, offset: 0 } : null;
      if (following) pages[page + 1] = following;
      else delete pages[page + 1];
      for (const position of Object.keys(pages)) if (Math.abs(Number(position) - page) > 4) delete pages[position];
      await host.storage.set('search-cursors', JSON.stringify({ key, pages }));
      return { ...empty, items: items.slice(entry.offset, offset), hasMore: Boolean(following) };
    },
  };
})();
