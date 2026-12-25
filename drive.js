/* Film Room: films straight from a Google Drive link that is shared as "anyone with the link". Read only.
   The key (config.js) only opens the Drive API and only from this site; what a person can see is still decided by the link's own sharing. */
"use strict";
const Drive = {
  key: window.FILM_KEY || "", api: "https://www.googleapis.com/drive/v3/files",
  idIn: s => (/\/(?:folders|d)\/([\w-]{15,})/.exec(s) || /[?&]id=([\w-]{15,})/.exec(s) || /^\s*([\w-]{15,})\s*$/.exec(s) || [])[1],
  url(id) { return `${this.api}/${encodeURIComponent(id)}?alt=media&key=${this.key}`; },
  async get(url, headers) {
    let r; try { r = await fetch(url, { headers }); } catch { throw new Error("Google Drive isn't letting this video through right now. Save it to this device, then tap Open a video"); }
    if (r.ok) return r;
    const e = new Error(r.status === 404 ? "Google Drive can't find that, or the link isn't shared" : r.status === 403 || r.status === 429 ? "Google Drive is refusing right now" : `Google Drive answered ${r.status}`);
    e.final = r.status === 404 || r.status === 400; throw e;
  },
  async json(path, q) { return (await this.get(`${this.api}${path}?${new URLSearchParams({ ...q, key: this.key })}`)).json(); },
  piece(id) { return async (a, b) => (await this.get(this.url(id), { Range: `bytes=${a}-${b - 1}` })).arrayBuffer(); },

  /* A folder or a single film -> { set, films, one }. A folder with our films.json in it brings its own play lists. */
  async open(id) {
    const m = await this.json(`/${encodeURIComponent(id)}`, { fields: "id,name,mimeType,size" });
    const film = f => ({ id: f.id, title: String(f.name).replace(/\.[^.]+$/, ""), sub: "", plays: [], video: { drive: f.id, size: +f.size }, poster: /^https:\/\/lh3\.googleusercontent\.com\//.test(f.thumbnailLink) ? f.thumbnailLink.replace(/=s\d+$/, "=s960") : "" });
    if (!m.mimeType.endsWith(".folder")) { if (!m.mimeType.startsWith("video/")) throw new Error("That Drive link isn't a video"); return { set: "Google Drive", films: [film(m)], one: true }; }
    const { files } = await this.json("", { q: `'${m.id}' in parents and trashed = false`, orderBy: "folder,name_natural", pageSize: 200, fields: "files(id,name,mimeType,size,thumbnailLink)" });
    const list = files.find(f => f.name === "films.json");
    if (list) return (await this.get(this.url(list.id))).json();
    const films = files.filter(f => f.mimeType.startsWith("video/")).map(film), folders = files.filter(f => f.mimeType.endsWith(".folder")).map(f => ({ id: f.id, title: f.name, folder: true }));
    if (!films.length && !folders.length) throw new Error("There are no videos in that folder");
    return { set: m.name, films: [...folders, ...films] };
  }
};
