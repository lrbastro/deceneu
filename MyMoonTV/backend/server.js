import { spawn, execFileSync } from "child_process";
import zlib from "zlib";
import dns from "dns";
dns.setDefaultResultOrder("ipv4first");
import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import 'dotenv/config';

const app = express();
const PORT = process.env.PORT || 8090;
const MEDIA_DIRS = (process.env.MEDIA_DIRS || process.env.MEDIA_DIR || './media')
  .split(',')
  .map((d) => path.resolve(d.trim()))
  .filter(Boolean);

let KODI_URL = (process.env.KODI_URL || 'http://localhost:58080').replace(/\/+$/, '');
let KODI_USER = process.env.KODI_USER || 'kodi';
let KODI_PASS = process.env.KODI_PASS || '';
let M3U_URL = process.env.M3U_URL || '';
let EPG1_URL = process.env.EPG1_URL || '';
let EPG2_URL = process.env.EPG2_URL || '';
let EPG3_URL = process.env.EPG3_URL || '';

const CACHE_FILE = path.resolve('./library-cache.json');
const PROGRESS_FILE = path.resolve('./progress.json');

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.avi', '.mov', '.webm', '.ts']);
const SUB_EXTS = new Set(['.srt', '.vtt']);

app.use(cors());
app.use(express.json());
app.use(express.static(path.resolve("../tizen/dist")));

let library = new Map();
let watchProgress = {};

if (fs.existsSync(PROGRESS_FILE)) {
  try {
    watchProgress = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf-8'));
  } catch (e) {}
}

function saveProgressToDisk() {
  try {
    fs.writeFileSync(PROGRESS_FILE, JSON.stringify(watchProgress, null, 2));
  } catch (err) {
    console.warn('Failed to save progress:', err.message);
  }
}

function cleanTitle(raw) {
  return raw
    .replace(/[._]/g, ' ')
    .replace(/\((?:19|20)\d{2}\)/g, '')
    .replace(/\[.*?\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeKey(str) {
  return cleanTitle(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

// --- Kodi JSON-RPC Client ---
async function kodiRpc(method, params = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (KODI_USER || KODI_PASS) {
    const token = Buffer.from(`${KODI_USER}:${KODI_PASS}`).toString('base64');
    headers.Authorization = `Basic ${token}`;
  }

  const res = await fetch(`${KODI_URL}/jsonrpc`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });

  if (!res.ok) throw new Error(`Kodi HTTP ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || 'Kodi RPC error');
  return data.result;
}

async function fetchKodiCatalog() {
  const kodiMoviesByFile = new Map();
  const kodiMoviesByTitle = new Map();
  const kodiShowsById = new Map();
  const kodiShowsByTitle = new Map();
  const kodiEpisodesByFile = new Map();
  const kodiEpisodesByKey = new Map();

  try {
    console.log(`Querying Kodi JSON-RPC at ${KODI_URL}...`);
    const movieRes = await kodiRpc('VideoLibrary.GetMovies', {
      properties: ['title', 'year', 'plot', 'rating', 'art', 'file', 'resume'],
    });
    for (const m of movieRes?.movies || []) {
      const baseName = path.basename(m.file || '').toLowerCase();
      if (baseName) kodiMoviesByFile.set(baseName, m);
      kodiMoviesByTitle.set(normalizeKey(m.title), m);
    }

    const showRes = await kodiRpc('VideoLibrary.GetTVShows', {
      properties: ['title', 'year', 'plot', 'rating', 'art'],
    });
    for (const s of showRes?.tvshows || []) {
      kodiShowsById.set(s.tvshowid, s);
      kodiShowsByTitle.set(normalizeKey(s.title), s);
    }

    const epRes = await kodiRpc('VideoLibrary.GetEpisodes', {
      properties: ['title', 'season', 'episode', 'plot', 'rating', 'art', 'file', 'tvshowid', 'showtitle', 'resume'],
    });
    for (const ep of epRes?.episodes || []) {
      const baseName = path.basename(ep.file || '').toLowerCase();
      if (baseName) kodiEpisodesByFile.set(baseName, ep);
      const showKey = normalizeKey(ep.showtitle || kodiShowsById.get(ep.tvshowid)?.title);
      kodiEpisodesByKey.set(`${showKey}:s${ep.season}e${ep.episode}`, ep);
    }

    console.log(
      `Loaded from Kodi: ${movieRes?.movies?.length || 0} movies, ${showRes?.tvshows?.length || 0} shows, ${epRes?.episodes?.length || 0} episodes.`
    );
  } catch (err) {
    console.warn(`Could not reach Kodi at ${KODI_URL}:`, err.message);
  }

  return {
    kodiMoviesByFile,
    kodiMoviesByTitle,
    kodiShowsById,
    kodiShowsByTitle,
    kodiEpisodesByFile,
    kodiEpisodesByKey,
  };
}

function parseMediaPath(fullPath, defaultType = 'movie') {
  const filename = path.basename(fullPath);
  const nameWithoutExt = path.parse(filename).name;
  const parentDir = path.basename(path.dirname(fullPath));
  const grandParentDir = path.basename(path.dirname(path.dirname(fullPath)));

  const tvMatch = nameWithoutExt.match(/^(.*?)[.\s_-]+(?:S(\d{1,2})E(\d{1,2})|(\d{1,2})x(\d{1,2}))/i);
  if (tvMatch) {
    let showTitle = cleanTitle(tvMatch[1]);
    if (!showTitle) {
      showTitle = /^season\s*\d+/i.test(parentDir) ? cleanTitle(grandParentDir) : cleanTitle(parentDir);
    }
    return {
      type: 'tv',
      title: showTitle || 'Unknown Show',
      season: parseInt(tvMatch[2] || tvMatch[4], 10),
      episode: parseInt(tvMatch[3] || tvMatch[5], 10),
    };
  }

  if (defaultType === 'tv') {
    const seasonFolderMatch = parentDir.match(/^season\s*(\d{1,2})/i);
    const showTitle = seasonFolderMatch ? cleanTitle(grandParentDir) : cleanTitle(parentDir);
    const epMatch = nameWithoutExt.match(/(?:E|Ep|Episode)?\s*(\d{1,3})/i);
    return {
      type: 'tv',
      title: showTitle || cleanTitle(nameWithoutExt),
      season: seasonFolderMatch ? parseInt(seasonFolderMatch[1], 10) : 1,
      episode: epMatch ? parseInt(epMatch[1], 10) : 1,
    };
  }

  const movieMatch = nameWithoutExt.match(/^(.*?)[.\s_-]+\(?((?:19|20)\d{2})\)?/);
  if (movieMatch) {
    return {
      type: 'movie',
      title: cleanTitle(movieMatch[1]),
      year: movieMatch[2],
    };
  }

  return {
    type: 'movie',
    title: cleanTitle(nameWithoutExt),
  };
}

async function scanDirectory(dir, kodiCatalog, defaultType = 'movie') {
  if (!fs.existsSync(dir)) {
    console.warn(`Directory not found: ${dir}`);
    return;
  }

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await scanDirectory(fullPath, kodiCatalog, defaultType);
    } else if (VIDEO_EXTS.has(path.extname(entry.name).toLowerCase())) {
      const id = crypto.createHash('md5').update(fullPath).digest('hex').slice(0, 12);
      const parsed = parseMediaPath(fullPath, defaultType);
      const baseLower = entry.name.toLowerCase();

      const basePath = fullPath.slice(0, -path.extname(fullPath).length);
      let subtitlePath = null;
      for (const ext of SUB_EXTS) {
        if (fs.existsSync(basePath + ext)) {
          subtitlePath = basePath + ext;
          break;
        }
      }

      let meta = {};
      let kodiPosterRaw = null;
      let kodiBackdropRaw = null;

      if (parsed.type === 'movie') {
        const km =
          kodiCatalog.kodiMoviesByFile.get(baseLower) ||
          kodiCatalog.kodiMoviesByTitle.get(normalizeKey(parsed.title));

        if (km) {
          kodiPosterRaw = km.art?.poster || km.art?.thumb || null;
          kodiBackdropRaw = km.art?.fanart || null;
          meta = {
            displayTitle: km.title || parsed.title,
            overview: km.plot || '',
            releaseDate: km.year ? String(km.year) : parsed.year || '',
            rating: km.rating || 0,
            poster: kodiPosterRaw ? `/artwork/${id}/poster` : null,
            backdrop: kodiBackdropRaw ? `/artwork/${id}/backdrop` : null,
          };
          if (!watchProgress[id] && km.resume?.position > 10 && km.resume?.total > 0) {
            watchProgress[id] = { position: km.resume.position, duration: km.resume.total, updatedAt: Date.now() };
          }
        }
      } else {
        const kep =
          kodiCatalog.kodiEpisodesByFile.get(baseLower) ||
          kodiCatalog.kodiEpisodesByKey.get(`${normalizeKey(parsed.title)}:s${parsed.season}e${parsed.episode}`);

        const kshow =
          (kep && kodiCatalog.kodiShowsById.get(kep.tvshowid)) ||
          kodiCatalog.kodiShowsByTitle.get(normalizeKey(parsed.title));

        if (kshow || kep) {
          if (kshow?.title) parsed.title = kshow.title;
          if (kep?.season != null) parsed.season = kep.season;
          if (kep?.episode != null) parsed.episode = kep.episode;

          kodiPosterRaw = kshow?.art?.poster || kep?.art?.['tvshow.poster'] || kep?.art?.thumb || null;
          kodiBackdropRaw = kshow?.art?.fanart || kep?.art?.['tvshow.fanart'] || kep?.art?.fanart || null;

          meta = {
            displayTitle: kshow?.title || parsed.title,
            episodeTitle: kep?.title || '',
            overview: kshow?.plot || kep?.plot || '',
            releaseDate: kshow?.year ? String(kshow.year) : '',
            rating: kshow?.rating || kep?.rating || 0,
            poster: kodiPosterRaw ? `/artwork/${id}/poster` : null,
            backdrop: kodiBackdropRaw ? `/artwork/${id}/backdrop` : null,
          };
          if (!watchProgress[id] && kep?.resume?.position > 10 && kep?.resume?.total > 0) {
            watchProgress[id] = { position: kep.resume.position, duration: kep.resume.total, updatedAt: Date.now() };
          }
        }
      }

      library.set(id, {
        id,
        filePath: fullPath,
        subtitlePath,
        kodiPosterRaw,
        kodiBackdropRaw,
        fileName: entry.name,
        ...parsed,
        meta,
      });
    }
  }
}

async function refreshLibrary() {
  const kodiCatalog = await fetchKodiCatalog();
  library.clear();
  for (const dir of MEDIA_DIRS) {
    console.log(`Scanning: ${dir}`);
    const defaultType = /tv|show|series/i.test(path.basename(dir)) ? 'tv' : 'movie';
    await scanDirectory(dir, kodiCatalog, defaultType);
  }
  saveProgressToDisk();
  fs.writeFileSync(CACHE_FILE, JSON.stringify(Object.fromEntries(library), null, 2));
  console.log(`Indexed ${library.size} total video files.`);
}

// --- API Routes ---


// --- XMLTV EPG Fetcher & Parser ---
const EPG_URLS = [EPG1_URL, EPG2_URL, EPG3_URL].filter(Boolean);
let epgCache = { fetchedAt: 0, byChannel: new Map() };

function parseXmltvDate(str) {
  const m = (str || "").match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4})?/);
  if (!m) return 0;
  const tz = m[7] ? `${m[7].slice(0, 3)}:${m[7].slice(3)}` : "Z";
  return Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${tz}`);
}

function decodeXml(s) {
  return (s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function normChName(s) {
  return (s || "")
    .replace(/\([^)]*\)/g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\b(hd|sd|fhd|uhd|4k|ro)\b/gi, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

async function getEpgMap() {
  if (Date.now() - epgCache.fetchedAt < 2 * 3600 * 1000 && epgCache.byChannel.size > 0) {
    return epgCache.byChannel;
  }
  const map = new Map();
  const idToNames = new Map();
  const now = Date.now();
  const activeEpgUrls = [EPG1_URL, EPG2_URL, EPG3_URL].filter(Boolean);
  for (const url of activeEpgUrls) {
    try {
      console.log("Fetching EPG:", url);
      let buf;
      if (url.startsWith("http://") || url.startsWith("https://")) {
        const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
        if (!r.ok) { console.warn("EPG HTTP", r.status, url); continue; }
        buf = Buffer.from(await r.arrayBuffer());
      } else if (fs.existsSync(url)) {
        buf = fs.readFileSync(url);
      } else {
        continue;
      }
      const xml = (buf[0] === 0x1f && buf[1] === 0x8b) ? zlib.gunzipSync(buf).toString("utf8") : buf.toString("utf8");

      const chRegex = /<channel\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/gi;
      let cm;
      while ((cm = chRegex.exec(xml)) !== null) {
        const cid = cm[1].toLowerCase();
        const names = [cid, normChName(cid)];
        const dnRegex = /<display-name[^>]*>([\s\S]*?)<\/display-name>/gi;
        let dm;
        while ((dm = dnRegex.exec(cm[2])) !== null) {
          const dn = decodeXml(dm[1]);
          if (dn) names.push(dn.toLowerCase(), normChName(dn));
        }
        idToNames.set(cid, Array.from(new Set(names.filter(Boolean))));
      }

      const progRegex = /<programme\s+([^>]+)>([\s\S]*?)<\/programme>/gi;
      let match;
      while ((match = progRegex.exec(xml)) !== null) {
        const attrs = match[1];
        const body = match[2];
        const startM = attrs.match(/start="([^"]+)"/i);
        const stopM = attrs.match(/stop="([^"]+)"/i);
        const chM = attrs.match(/channel="([^"]+)"/i);
        if (!startM || !stopM || !chM) continue;
        const start = parseXmltvDate(startM[1]);
        const stop = parseXmltvDate(stopM[1]);
        if (stop < now - 3600000 || start > now + 12 * 3600000) continue;
        const titleM = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const descM = body.match(/<desc[^>]*>([\s\S]*?)<\/desc>/i);
        const prog = {
          start,
          stop,
          title: titleM ? decodeXml(titleM[1]) : "",
          desc: descM ? decodeXml(descM[1]) : "",
        };
        const chId = chM[1].toLowerCase();
        const keys = idToNames.get(chId) || [chId, normChName(chId)];
        for (const k of keys) {
          if (!map.has(k)) map.set(k, []);
          map.get(k).push(prog);
        }
      }
    } catch (e) {
      console.warn("EPG fetch failed for", url, e.message);
    }
  }
  for (const list of map.values()) list.sort((a, b) => a.start - b.start);
  console.log("EPG loaded keys:", map.size);
  if (map.size > 0) epgCache = { fetchedAt: Date.now(), byChannel: map };
  return epgCache.byChannel;
}

// On-the-fly FFmpeg remuxer for live .ts IPTV streams
// Proxy HLS (.m3u8 + .ts segments) to bypass CORS and inject Referer/User-Agent headers
app.get("/api/livetv/hls", async (req, res) => {
  const targetUrl = req.query.url;
  if (!targetUrl || typeof targetUrl !== "string") return res.status(400).send("Missing url");
  const ua = typeof req.query.ua === "string" && req.query.ua ? req.query.ua : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
  const ref = typeof req.query.ref === "string" ? req.query.ref : "";

  try {
    const headers = { "User-Agent": ua };
    if (ref) headers["Referer"] = ref;
    const upstream = await fetch(targetUrl, { headers });
    if (!upstream.ok) return res.status(upstream.status).send(`Upstream HTTP ${upstream.status}`);

    const ct = upstream.headers.get("content-type") || "";
    const isM3u8 = targetUrl.includes(".m3u8") || ct.includes("mpegurl") || ct.includes("x-mpegURL");

    if (isM3u8) {
      const text = await upstream.text();
      const baseUrl = upstream.url || targetUrl;
      const extra = `&ua=${encodeURIComponent(ua)}${ref ? `&ref=${encodeURIComponent(ref)}` : ""}`;
      const rewritten = text.split(/\r?\n/).map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith("#")) {
          return trimmed.replace(/URI="([^"]+)"/g, (_, uri) => {
            const abs = new URL(uri, baseUrl).href;
            return `URI="/api/livetv/hls?url=${encodeURIComponent(abs)}${extra}"`;
          });
        }
        const abs = new URL(trimmed, baseUrl).href;
        return `/api/livetv/hls?url=${encodeURIComponent(abs)}${extra}`;
      }).join("\n");

      res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
      res.setHeader("Cache-Control", "no-cache");
      return res.send(rewritten);
    }

    res.setHeader("Content-Type", ct || "video/mp2t");
    const buf = Buffer.from(await upstream.arrayBuffer());
    return res.send(buf);
  } catch (err) {
    res.status(502).send(err.message || "HLS proxy error");
  }
});

app.get("/api/livetv/remux", (req, res) => {
  const streamUrl = req.query.url;
  if (!streamUrl || typeof streamUrl !== "string") {
    return res.status(400).send("Missing url parameter");
  }

  const ua = typeof req.query.ua === "string" ? req.query.ua : "Mozilla/5.0";
  const ref = typeof req.query.ref === "string" ? req.query.ref : "";

  const ffArgs = [
    "-reconnect", "1",
    "-reconnect_streamed", "1",
    "-reconnect_delay_max", "5",
    "-user_agent", ua,
  ];
  if (ref) ffArgs.push("-referer", ref);
  ffArgs.push(
    "-i", streamUrl,
    "-c:v", "copy",
    "-c:a", "aac",
    "-b:a", "128k",
    "-f", "mp4",
    "-movflags", "frag_keyframe+empty_moov+default_base_moof",
    "pipe:1"
  );

  res.writeHead(200, {
    "Content-Type": "video/mp4",
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
  });

  const ff = spawn("ffmpeg", ffArgs, { stdio: ["ignore", "pipe", "ignore"] });
  ff.stdout.pipe(res);

  req.on("close", () => {
    if (!ff.killed) ff.kill("SIGKILL");
  });
});

app.get("/api/livetv", async (req, res) => {
  if (!M3U_URL) return res.json({ channels: [] });
  try {
    let text = "";
    if (M3U_URL.startsWith("http://") || M3U_URL.startsWith("https://")) {
      const r = await fetch(M3U_URL, { headers: { "User-Agent": "Mozilla/5.0" } });
      if (!r.ok) return res.status(r.status).json({ error: `HTTP ${r.status}`, channels: [] });
      text = await r.text();
    } else if (fs.existsSync(M3U_URL)) {
      text = fs.readFileSync(M3U_URL, "utf-8");
    } else {
      return res.status(404).json({ error: "M3U file not found", channels: [] });
    }
    const epgMap = await getEpgMap();
    const now = Date.now();
    const lines = text.split(/\r?\n/);
    const channels = [];
    let current = null;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith("#EXTINF:")) {
        const nameMatch = line.match(/,(.*)$/);
        const idMatch = line.match(/tvg-id="([^"]*)"/i);
        const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
        const groupMatch = line.match(/group-title="([^"]*)"/i);
        const chName = nameMatch ? nameMatch[1].trim() : `Channel ${channels.length + 1}`;
        const tvgId = idMatch ? idMatch[1].trim() : "";
        const baseTvgId = tvgId.split("@")[0].toLowerCase();
        const progs =
          epgMap.get(tvgId.toLowerCase()) ||
          epgMap.get(baseTvgId) ||
          epgMap.get(normChName(baseTvgId)) ||
          epgMap.get(normChName(chName)) ||
          [];
        const currentIdx = progs.findIndex((p) => p.start <= now && p.stop > now);
        const nowPlaying = currentIdx !== -1 ? progs[currentIdx] : progs.find((p) => p.start > now) || null;
        const upcoming = currentIdx !== -1 ? progs.slice(currentIdx + 1, currentIdx + 6) : progs.filter((p) => p.start > now).slice(0, 5);
        const upNext = upcoming[0] || null;
        current = {
          id: `live-${channels.length}`,
          tvgId,
          name: chName,
          logo: logoMatch ? logoMatch[1] : null,
          group: groupMatch ? groupMatch[1] : "Live TV",
          nowPlaying,
          upNext,
          upcoming,
          headers: {},
        };
      } else if (line.startsWith("#EXTVLCOPT:") && current) {
        const opt = line.slice(11);
        if (opt.startsWith("http-user-agent=")) current.headers["User-Agent"] = opt.slice(16);
        if (opt.startsWith("http-referrer=")) current.headers["Referer"] = opt.slice(14);
      } else if (!line.startsWith("#") && current) {
        current.url = line;
        channels.push(current);
        current = null;
      }
    }
    res.json({ channels });
  } catch (err) {
    console.error("LiveTV fetch error:", err);
    res.status(502).json({ error: err.message || "Failed to fetch M3U playlist", channels: [] });
  }
});

app.get("/api/library", (req, res) => {
  const items = Array.from(library.values()).map(
    ({ filePath, subtitlePath, kodiPosterRaw, kodiBackdropRaw, ...rest }) => ({
      ...rest,
      hasSubtitle: Boolean(subtitlePath),
      streamUrl: `/stream/${rest.id}`,
      subtitleUrl: subtitlePath ? `/subtitle/${rest.id}` : null,
      progress: watchProgress[rest.id] || null,
    })
  );
  res.json({ count: items.length, items });
});

app.get("/artwork/:id/:type", async (req, res) => {
  const item = library.get(req.params.id);
  if (!item) return res.status(404).send("Not found");
  const rawArt = req.params.type === "backdrop" ? item.kodiBackdropRaw : item.kodiPosterRaw;
  if (!rawArt) return res.status(404).send("No artwork");

  try {
    const kodiImgUrl = `${KODI_URL}/image/${encodeURIComponent(rawArt)}`;
    const headers = {};
    if (KODI_USER || KODI_PASS) {
      headers.Authorization = `Basic ${Buffer.from(`${KODI_USER}:${KODI_PASS}`).toString("base64")}`;
    }
    const imgRes = await fetch(kodiImgUrl, { headers });
    if (!imgRes.ok) return res.status(imgRes.status).send("Kodi image fetch failed");

    res.setHeader("Content-Type", imgRes.headers.get("content-type") || "image/jpeg");
    res.setHeader("Cache-Control", "public, max-age=86400");
    const arrayBuf = await imgRes.arrayBuffer();
    res.send(Buffer.from(arrayBuf));
  } catch (err) {
    res.status(502).send("Artwork proxy error");
  }
});

app.get("/api/progress", (req, res) => {
  res.json(watchProgress);
});

app.post("/api/progress", (req, res) => {
  const { id, position, duration } = req.body || {};
  if (!id || typeof position !== "number" || typeof duration !== "number" || duration <= 0) {
    return res.status(400).json({ error: "Invalid progress payload" });
  }

  const ratio = position / duration;
  if (ratio >= 0.95) {
    delete watchProgress[id];
  } else if (ratio > 0.02) {
    watchProgress[id] = { position, duration, updatedAt: Date.now() };
  }
  saveProgressToDisk();
  res.json({ status: "ok", progress: watchProgress[id] || null });
});


app.get("/api/settings", (req, res) => {
  res.json({
    kodiUrl: KODI_URL,
    kodiUser: KODI_USER,
    kodiPass: KODI_PASS,
    m3uUrl: M3U_URL,
    epg1Url: EPG1_URL,
    epg2Url: EPG2_URL,
    epg3Url: EPG3_URL,
  });
});

app.post("/api/settings", async (req, res) => {
  try {
    const { kodiUrl, kodiUser, kodiPass, m3uUrl, epg1Url, epg2Url, epg3Url } = req.body || {};
    const kodiChanged = typeof kodiUrl === "string" || typeof kodiUser === "string" || typeof kodiPass === "string";
    const epgChanged = typeof epg1Url === "string" || typeof epg2Url === "string" || typeof epg3Url === "string";

    if (typeof kodiUrl === "string") KODI_URL = kodiUrl.trim().replace(/\/+$/, "");
    if (typeof kodiUser === "string") KODI_USER = kodiUser.trim();
    if (typeof kodiPass === "string") KODI_PASS = kodiPass;
    if (typeof m3uUrl === "string") M3U_URL = m3uUrl.trim();
    if (typeof epg1Url === "string") EPG1_URL = epg1Url.trim();
    if (typeof epg2Url === "string") EPG2_URL = epg2Url.trim();
    if (typeof epg3Url === "string") EPG3_URL = epg3Url.trim();

    const envLines = [
      `PORT=${PORT}`,
      `MEDIA_DIRS=${MEDIA_DIRS.join(",")}`,
      `KODI_URL=${KODI_URL}`,
      `KODI_USER=${KODI_USER}`,
      `KODI_PASS=${KODI_PASS}`,
      `M3U_URL=${M3U_URL}`,
      `EPG1_URL=${EPG1_URL}`,
      `EPG2_URL=${EPG2_URL}`,
      `EPG3_URL=${EPG3_URL}`,
    ];
    fs.writeFileSync(path.resolve("./.env"), envLines.join("\n") + "\n");

    if (epgChanged) {
      epgCache = { fetchedAt: 0, byChannel: new Map() };
      await getEpgMap();
    }
    if (kodiChanged) await refreshLibrary();

    res.json({ status: "ok", count: library.size, epgKeys: epgCache.byChannel.size });
  } catch (err) {
    console.error("Settings save error:", err);
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/scan", async (req, res) => {
  await refreshLibrary();
  res.json({ status: "ok", count: library.size });
});

app.get("/subtitle/:id", (req, res) => {
  const item = library.get(req.params.id);
  if (!item || !item.subtitlePath || !fs.existsSync(item.subtitlePath)) {
    return res.status(404).send("Subtitle not found");
  }
  res.sendFile(item.subtitlePath);
});

// Serve virtual HLS playlist + AAC-remuxed MPEG-TS for local .ts files
app.get("/stream/:id.m3u8", (req, res) => {
  const item = library.get(req.params.id);
  if (!item || !fs.existsSync(item.filePath)) return res.status(404).send("Not found");
  let dur = 7200;
  try {
    const out = execFileSync("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      item.filePath,
    ], { encoding: "utf8", timeout: 4000 }).trim();
    const parsed = parseFloat(out);
    if (parsed > 0) dur = Math.ceil(parsed);
  } catch (e) {}
  const m3u8 = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    `#EXT-X-TARGETDURATION:${dur}`,
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    `#EXTINF:${dur}.0,`,
    `/stream/${item.id}/ts`,
    "#EXT-X-ENDLIST",
  ].join("\n");
  res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
  res.send(m3u8);
});

app.get("/stream/:id/ts", (req, res) => {
  const item = library.get(req.params.id);
  if (!item || !fs.existsSync(item.filePath)) return res.status(404).send("Not found");
  let vCodec = "";
  try {
    vCodec = execFileSync("ffprobe", [
      "-v", "error",
      "-select_streams", "v:0",
      "-show_entries", "stream=codec_name",
      "-of", "default=noprint_wrappers=1:nokey=1",
      item.filePath,
    ], { encoding: "utf8", timeout: 4000 }).trim();
  } catch (e) {}
  const ffArgs = [
    "-analyzeduration", "10M",
    "-probesize", "10M",
    "-fflags", "+genpts+discardcorrupt",
    "-err_detect", "ignore_err",
    "-i", item.filePath,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-c:v", vCodec === "h264" ? "copy" : "libx264",
  ];
  if (vCodec !== "h264") ffArgs.push("-preset", "ultrafast", "-tune", "zerolatency", "-threads", "4", "-crf", "24");
  ffArgs.push("-c:a", "aac", "-ac", "2", "-ar", "48000", "-b:a", "192k", "-f", "mpegts", "pipe:1");
  res.writeHead(200, { "Content-Type": "video/mp2t", "Cache-Control": "no-cache" });
  const ff = spawn("ffmpeg", ffArgs, { stdio: ["ignore", "pipe", "ignore"] });
  ff.stdout.pipe(res);
  req.on("close", () => { if (!ff.killed) ff.kill("SIGKILL"); });
});

app.get("/stream/:id", (req, res) => {
  const item = library.get(req.params.id);
  if (!item || !fs.existsSync(item.filePath)) {
    return res.status(404).send("Media not found");
  }

  const ext = path.extname(item.filePath).toLowerCase();
  if (ext === ".ts" && req.query.raw !== "1") {
    let vCodec = "";
    try {
      vCodec = execFileSync("ffprobe", [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=codec_name",
        "-of", "default=noprint_wrappers=1:nokey=1",
        item.filePath,
      ], { encoding: "utf8", timeout: 5000 }).trim();
    } catch (e) {}

    const startSec = parseFloat(req.query.start || "0") || 0;
    const ffArgs = ["-analyzeduration", "10M", "-probesize", "10M", "-fflags", "+genpts+discardcorrupt", "-err_detect", "ignore_err"];
    if (startSec > 0) ffArgs.push("-ss", String(startSec));
    ffArgs.push(
      "-i", item.filePath,
      "-map", "0:v:0",
      "-map", "0:a:0?",
      "-c:v", vCodec === "h264" ? "copy" : "libx264"
    );
    if (vCodec !== "h264") ffArgs.push("-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-tune", "zerolatency", "-threads", "4", "-crf", "24");
    ffArgs.push(
      "-c:a", "aac",
      "-b:a", "128k",
      "-f", "mp4",
      "-movflags", "frag_keyframe+empty_moov+default_base_moof",
      "pipe:1"
    );

    res.writeHead(200, {
      "Content-Type": "video/mp4",
      "Cache-Control": "no-cache",
    });

    const ff = spawn("ffmpeg", ffArgs, { stdio: ["ignore", "pipe", "pipe"] });
    ff.stderr.on("data", (d) => {
      const line = d.toString().trim();
      if (/error|invalid|failed/i.test(line)) console.warn("FFmpeg .ts:", line);
    });
    ff.stdout.pipe(res);
    req.on("close", () => { if (!ff.killed) ff.kill("SIGKILL"); });
    return;
  }

  const stat = fs.statSync(item.filePath);
  const fileSize = stat.size;
  const range = req.headers.range;
  const contentType = ext === ".mkv" ? "video/x-matroska" : "video/mp4";

  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunkSize = end - start + 1;

    const fileStream = fs.createReadStream(item.filePath, { start, end });
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunkSize,
      "Content-Type": contentType,
    });
    fileStream.pipe(res);
  } else {
    res.writeHead(200, {
      "Content-Length": fileSize,
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
    });
    fs.createReadStream(item.filePath).pipe(res);
  }
});

refreshLibrary().then(() => {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`MoonTV Backend running at http://0.0.0:${PORT}`);
  });
});

