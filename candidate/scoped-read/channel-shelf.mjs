// Review-only: not imported by the version-1 entry or packaged by build.mjs.
const operations = Object.freeze({
  userPlaylists: ['yt.channel.playlists.batch.v1','playlist'],
  savedAlbums: ['yt.channel.albums.batch.v1','album'],
  followedArtists: ['yt.channel.artists.batch.v1','artist'],
});
const invalid = () => { throw {code:'INVALID_ARGUMENT'}; };
const field = (v, n) => typeof v === 'string' && v.trim().length && v.length <= n && !/[\x00-\x1f\x7f]/.test(v) ? v : invalid();
const id = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(v) ? v : invalid();
// Host supplies only the invocation's bound batch. No cursor, channel ID, URL, or auth data accepted.
export async function channelShelfBatch(entry, host) {
  if (!Object.hasOwn(operations, entry)) invalid();
  if (typeof host?.catalogRead !== 'function') throw {code:'UNSUPPORTED_OPERATION'};
  const [op,kind]=operations[entry];
  const batch=await host.catalogRead(op,{});
  if (!batch || typeof batch.first!=='boolean' || typeof batch.hasNext!=='boolean' ||
      !Array.isArray(batch.rows) || batch.rows.length>500) invalid();
  const rows=[];
  for (const raw of batch.rows) {
    if (!raw || !['playlist','album','artist','other'].includes(raw.kind)) invalid();
    if (raw.kind!==kind) continue;
    const out={id:id(raw.id)};
    if(kind==='artist') out.name=field(raw.name,512);
    else out.title=field(raw.title,1024);
    if(kind==='playlist') { if(typeof raw.isEditable!=='boolean') invalid(); out.isEditable=raw.isEditable; }
    // Handoff artwork references/artist details only after a separately reviewed projection exists.
    rows.push(out);
  }
  if (kind==='playlist' && batch.first && !batch.rows.some(r=>r.id==='LM'))
    rows.unshift({id:'LM',title:'Liked songs',isEditable:false});
  return {items:rows,hasNext:batch.hasNext};
}
