import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrowseEntry, GroupedShow, MediaItem } from "./types";
import { MediaCard } from "./components/MediaCard";
import { VideoPlayer } from "./components/VideoPlayer";
import { ShowDetails } from "./components/ShowDetails";
import { LiveTvGuide } from "./components/LiveTvGuide";
import { registerTizenKeys, TV_KEYS } from "./tizenKeys";
import { resolveMediaUrl } from "./resolveUrl";
import "./App.css";

type NavTab = "search" | "livetv" | "home" | "movies" | "shows" | "library" | "settings";

interface EpgProg {
  start: number;
  stop: number;
  title: string;
  desc: string;
}

interface LiveChannel {
  id: string;
  name: string;
  logo: string | null;
  group: string;
  url: string;
  nowPlaying?: EpgProg | null;
  upNext?: EpgProg | null;
  upcoming?: EpgProg[];
  headers?: Record<string, string>;
}

const NAV_ITEMS: { id: NavTab; label: string }[] = [
  { id: "search", label: "Search" },
  { id: "livetv", label: "LiveTV" },
  { id: "home", label: "Home" },
  { id: "movies", label: "Movies" },
  { id: "shows", label: "Shows" },
  { id: "library", label: "Library" },
  { id: "settings", label: "Settings" },
];

function LibraryRow({
  serverUrl,
  title,
  entries,
  selectedCol,
  showEpisodeBadge,
  onFocusEntry,
  onSelectEntry,
}: {
  serverUrl: string;
  title: string;
  entries: BrowseEntry[];
  selectedCol: number;
  showEpisodeBadge?: boolean;
  onFocusEntry: (entry: BrowseEntry) => void;
  onSelectEntry: (entry: BrowseEntry) => void;
}) {
  const rowRef = useRef<HTMLElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (selectedCol >= 0 && rowRef.current) {
      rowRef.current.scrollIntoView({ behavior: "auto", block: "nearest" });
    }
  }, [selectedCol]);

  if (entries.length === 0) return null;

  const slideBy = (offset: number) => {
    if (scrollerRef.current) scrollerRef.current.scrollLeft += offset;
  };

  return (
    <section ref={rowRef} className="media-row">
      <div className="row-header-bar">
        <h3>{title}</h3>
        <div className="row-slide-controls">
          <button type="button" className="row-slide-btn" onClick={() => slideBy(-650)}>&#9664;</button>
          <button type="button" className="row-slide-btn" onClick={() => slideBy(650)}>&#9654;</button>
        </div>
      </div>
      <div
        ref={scrollerRef}
        className="row-scroller"
        onWheel={(e) => {
          e.currentTarget.scrollLeft += e.deltaY * 1.5;
        }}
      >
        {entries.map((entry, idx) => (
          <MediaCard
            serverUrl={serverUrl}
            key={entry.id}
            entry={entry}
            selected={selectedCol === idx}
            showEpisodeBadge={showEpisodeBadge}
            onFocusEntry={onFocusEntry}
            onSelectEntry={onSelectEntry}
          />
        ))}
      </div>
    </section>
  );
}

export default function App() {
  const [serverUrl, setServerUrl] = useState<string>(
    () => localStorage.getItem("moontv_server") || "http://localhost:8090"
  );
  const [inputUrl, setInputUrl] = useState("http://localhost:8090");
  const [kodiUrl, setKodiUrl] = useState("http://localhost:8080");
  const [kodiUser, setKodiUser] = useState("kodi");
  const [kodiPass, setKodiPass] = useState("");
  const [m3uUrl, setM3uUrl] = useState("");
  const [epg1Url, setEpg1Url] = useState("");
  const [epg2Url, setEpg2Url] = useState("");
  const [epg3Url, setEpg3Url] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const [searchQuery, setSearchQuery] = useState("");
  const [clockText, setClockText] = useState("");
  const [items, setItems] = useState<MediaItem[]>(new Array());
  const [channels, setChannels] = useState<LiveChannel[]>(new Array());
  const [focusedEntry, setFocusedEntry] = useState<BrowseEntry | null>(null);
  const [selectedShow, setSelectedShow] = useState<GroupedShow | null>(null);
  const [playingItem, setPlayingItem] = useState<MediaItem | null>(null);
  const [error, setError] = useState("");

  const [focusArea, setFocusArea] = useState<"nav" | "grid">("grid");
  const [navFocusIdx, setNavFocusIdx] = useState<number>(2);
  const [rowIdx, setRowIdx] = useState<number>(0);
  const [colIdx, setColIdx] = useState<number>(0);

  useEffect(() => {
    window.history.pushState({ moontv: true }, "");
    const onPopState = () => {
      window.history.pushState({ moontv: true }, "");
      setPlayingItem((cur) => {
        if (cur) return null;
        setSelectedShow((sh) => {
          if (sh) return null;
          setActiveTab((tab) => (tab !== "home" ? "home" : tab));
          return null;
        });
        return null;
      });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, new Array());

  useEffect(() => {
    registerTizenKeys();
  },);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const dateStr = days[now.getDay()] + ", " + months[now.getMonth()] + " " + now.getDate();
      const timeStr = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
      setClockText(dateStr + " - " + timeStr);
    };
    updateClock();
    const timer = window.setInterval(updateClock, 10000);
    return () => window.clearInterval(timer);
  },);

  useEffect(() => {
    if (!serverUrl) return;
    fetch(serverUrl + "/api/library")
      .then((res) => res.json())
      .then((data) => {
        setItems(data.items || new Array());
        setError("");
        setFocusArea("grid");
        setRowIdx(0);
        setColIdx(0);
      })
      .catch(() => setError("Could not reach MoonTV server at " + serverUrl));

    fetch(serverUrl + "/api/settings")
      .then((r) => r.json())
      .then((d) => {
        if (d.kodiUrl) setKodiUrl(d.kodiUrl);
        if (d.kodiUser !== undefined) setKodiUser(d.kodiUser);
        if (d.kodiPass !== undefined) setKodiPass(d.kodiPass);
        if (d.m3uUrl !== undefined) setM3uUrl(d.m3uUrl);
        if (d.epg1Url !== undefined) setEpg1Url(d.epg1Url);
        if (d.epg2Url !== undefined) setEpg2Url(d.epg2Url);
        if (d.epg3Url !== undefined) setEpg3Url(d.epg3Url);
      })
      .catch(() => {});

    fetch(serverUrl + "/api/livetv")
      .then((r) => r.json())
      .then((d) => setChannels(d.channels || new Array()))
      .catch(() => {});
  }, [serverUrl]);

  const handleProgressSaved = useCallback((id: string, position: number, duration: number) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const ratio = duration > 0 ? position / duration : 0;
        const nextProgress =
          ratio >= 0.95
            ? null
            : ratio > 0.02
            ? { position, duration, updatedAt: Date.now() }
            : item.progress;
        return { ...item, progress: nextProgress };
      })
    );
  }, new Array());

  const { continueWatching, movies, groupedShows, liveEntries } = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const movieList: MediaItem[] = new Array();
    const showMap = new Map<string, GroupedShow>();
    const inProgress: MediaItem[] = new Array();

    for (const item of items) {
      const displayTitle = item.meta?.displayTitle || item.title;
      if (q && !displayTitle.toLowerCase().includes(q) && !item.fileName.toLowerCase().includes(q)) {
        continue;
      }
      if (item.progress && item.progress.duration > 0) {
        const ratio = item.progress.position / item.progress.duration;
        if (ratio > 0.02 && ratio < 0.95) inProgress.push(item);
      }
      if (item.type === "movie") {
        movieList.push(item);
      } else {
        const key = String(item.meta?.tmdbId || displayTitle.toLowerCase());
        if (!showMap.has(key)) {
          showMap.set(key, {
            id: "show-" + key,
            type: "show",
            title: displayTitle,
            meta: item.meta,
            seasons: {},
            totalEpisodes: 0,
          });
        }
        const show = showMap.get(key)!;
        const sNum = item.season ?? 1;
        if (!show.seasons[sNum]) show.seasons[sNum] = new Array();
        show.seasons[sNum].push(item);
        show.totalEpisodes += 1;
      }
    }

    inProgress.sort((a, b) => (b.progress?.updatedAt || 0) - (a.progress?.updatedAt || 0));
    for (const show of showMap.values()) {
      for (const sNum of Object.keys(show.seasons)) {
        show.seasons[Number(sNum)].sort((a, b) => (a.episode ?? 0) - (b.episode ?? 0));
      }
    }

    const liveList: MediaItem[] = channels
      .filter((ch) => !q || ch.name.toLowerCase().includes(q) || ch.group.toLowerCase().includes(q))
      .map((ch) => ({
        id: ch.id,
        fileName: ch.name,
        type: "movie",
        title: ch.name,
        hasSubtitle: false,
        streamUrl: ch.url,
        subtitleUrl: null,
        epg: { nowPlaying: ch.nowPlaying, upNext: ch.upNext, upcoming: ch.upcoming || new Array() },
        headers: ch.headers || {},
        meta: {
          displayTitle: ch.name,
          overview: ch.group,
          poster: ch.logo,
          backdrop: ch.logo,
        },
      }));

    return {
      continueWatching: inProgress,
      movies: movieList,
      groupedShows: Array.from(showMap.values()),
      liveEntries: liveList,
    };
  }, [items, channels, searchQuery]);

  const visibleRows = useMemo(() => {
    const rows: { key: string; title: string; entries: BrowseEntry[]; showEpisodeBadge?: boolean }[] = new Array();
    if (activeTab === "search" && liveEntries.length > 0) {
      rows.push({ key: "live", title: "LiveTV (" + liveEntries.length + ")", entries: liveEntries });
    }
    if ((activeTab === "home" || activeTab === "search") && continueWatching.length > 0) {
      rows.push({
        key: "cw",
        title: "Continue Watching (" + continueWatching.length + ")",
        entries: continueWatching,
        showEpisodeBadge: true,
      });
    }
    if ((activeTab === "home" || activeTab === "movies" || activeTab === "library" || activeTab === "search") && movies.length > 0) {
rows.push({ key: "movies", title: "Movies (" + movies.length + ")", entries: movies });
}
if ((activeTab === "home" || activeTab === "shows" || activeTab === "library" || activeTab === "search") && groupedShows.length > 0) {
rows.push({ key: "shows", title: "TV Shows (" + groupedShows.length + ")", entries: groupedShows });
}
return rows;
}, [activeTab, liveEntries, continueWatching, movies, groupedShows]);
useEffect(() => {
setRowIdx(0);
setColIdx(0);
if (activeTab !== "livetv" && activeTab !== "settings") {
setFocusArea("grid");
}
}, [activeTab]);
useEffect(() => {
if (activeTab === "livetv") return;
const currentRow = visibleRows[rowIdx];
const firstRow = visibleRows.slice(0, 1).pop();
    const entry = currentRow?.entries[colIdx] || (firstRow ? firstRow.entries.slice(0, 1).pop() : null) || null;
if (entry) setFocusedEntry(entry);
}, [activeTab, visibleRows, rowIdx, colIdx]);
const handleSelectEntry = useCallback((entry: BrowseEntry) => {
if (entry.type === "show") setSelectedShow(entry);
else setPlayingItem(entry);
}, new Array());
useEffect(() => {
if (playingItem || selectedShow || activeTab === "livetv" || activeTab === "settings") return;
const handleGridKeyDown = (e: KeyboardEvent) => {
const tag = (e.target as HTMLElement)?.tagName;
if (tag === "INPUT" || tag === "TEXTAREA") {
if (e.key === "ArrowDown" || e.keyCode === TV_KEYS.DOWN) {
(e.target as HTMLElement).blur();
setFocusArea("grid");
setRowIdx(0);
setColIdx(0);
}
return;
}
const isRight = e.keyCode === TV_KEYS.RIGHT || e.keyCode === 5 || e.keyCode === 22 || e.key === "ArrowRight";
const isLeft = e.keyCode === TV_KEYS.LEFT || e.keyCode === 4 || e.keyCode === 21 || e.key === "ArrowLeft";
const isDown = e.keyCode === TV_KEYS.DOWN || e.keyCode === 29461 || e.key === "ArrowDown";
const isUp = e.keyCode === TV_KEYS.UP || e.keyCode === 29460 || e.key === "ArrowUp";
const isEnter = e.keyCode === TV_KEYS.ENTER || e.key === "Enter";
if (e.keyCode === 71) { setActiveTab("search"); return; }
if (e.keyCode === 403) { setActiveTab("livetv"); return; }
if (focusArea === "nav") {
if (isRight) {
e.preventDefault();
setNavFocusIdx((prev) => (prev + 1) % NAV_ITEMS.length);
} else if (isLeft) {
e.preventDefault();
setNavFocusIdx((prev) => (prev - 1 + NAV_ITEMS.length) % NAV_ITEMS.length);
} else if (isDown && visibleRows.length > 0) {
e.preventDefault();
setFocusArea("grid");
} else if (isEnter) {
e.preventDefault();
const chosen = NAV_ITEMS[navFocusIdx];
if (chosen) setActiveTab(chosen.id);
}
return;
}
const currentRow = visibleRows[rowIdx];
if (!currentRow) return;
if (isRight) {
e.preventDefault();
setColIdx((prev) => Math.min(currentRow.entries.length - 1, prev + 1));
} else if (isLeft) {
e.preventDefault();
setColIdx((prev) => Math.max(0, prev - 1));
} else if (isDown) {
e.preventDefault();
if (rowIdx < visibleRows.length - 1) {
const nextRow = rowIdx + 1;
setRowIdx(nextRow);
setColIdx((prev) => Math.min(visibleRows[nextRow].entries.length - 1, prev));
}
} else if (isUp) {
e.preventDefault();
if (rowIdx > 0) {
const prevRow = rowIdx - 1;
setRowIdx(prevRow);
setColIdx((prev) => Math.min(visibleRows[prevRow].entries.length - 1, prev));
} else {
setFocusArea("nav");
const curNav = NAV_ITEMS.findIndex((n) => n.id === activeTab);
if (curNav !== -1) setNavFocusIdx(curNav);
}
} else if (isEnter) {
e.preventDefault();
const entry = currentRow.entries[colIdx];
if (entry) handleSelectEntry(entry);
}
};
window.addEventListener("keydown", handleGridKeyDown, { capture: true });
return () => window.removeEventListener("keydown", handleGridKeyDown, { capture: true });
}, [playingItem, selectedShow, activeTab, focusArea, navFocusIdx, visibleRows, rowIdx, colIdx, handleSelectEntry]);
const handleSaveServer = (e: React.FormEvent) => {
e.preventDefault();
  const cleanUrl = inputUrl.trim().replace(new RegExp("/+$"), "");
localStorage.setItem("moontv_server", cleanUrl);
setServerUrl(cleanUrl);
setActiveTab("home");
};
const handleSaveKodi = (e: React.FormEvent) => {
e.preventDefault();
setStatusMsg("Connecting & scanning Kodi...");
fetch(serverUrl + "/api/settings", {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({ kodiUrl, kodiUser, kodiPass }),
})
.then((r) => r.json())
.then(() => fetch(serverUrl + "/api/library"))
.then((r) => r.json())
.then((data) => {
setItems(data.items || new Array());
setStatusMsg("Kodi connected!");
})
.catch(() => setStatusMsg("Failed to connect to Kodi"));
};
const handleSaveEpg = (slot: 1 | 2 | 3, val: string) => (e: React.FormEvent) => {
e.preventDefault();
setStatusMsg("Loading Epg" + slot + "...");
const payload = slot === 1 ? { epg1Url: val } : slot === 2 ? { epg2Url: val } : { epg3Url: val };
fetch(serverUrl + "/api/settings", {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify(payload),
})
.then((r) => r.json())
.then((resData) => {
setStatusMsg("Epg" + slot + " connected (" + (resData.epgKeys || 0) + " channels indexed)!");
return fetch(serverUrl + "/api/livetv");
})
.then((r) => r.json())
.then((d) => setChannels(d.channels || new Array()))
.catch(() => setStatusMsg("Failed to load Epg" + slot));
};
const handleSaveLiveTv = (e: React.FormEvent) => {
e.preventDefault();
setStatusMsg("Loading LiveTV playlist...");
fetch(serverUrl + "/api/settings", {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({ m3uUrl }),
})
.then((r) => r.json())
.then(() => fetch(serverUrl + "/api/livetv"))
.then((r) => r.json())
.then((data) => {
setChannels(data.channels || new Array());
setStatusMsg("Loaded " + (data.channels || new Array()).length + " channels!");
setActiveTab("livetv");
})
.catch(() => setStatusMsg("Failed to load LiveTV link"));
};
const handleSwitchTab = (delta: 1 | -1) => {
const idx = NAV_ITEMS.findIndex((n) => n.id === activeTab);
const next = NAV_ITEMS[(idx + delta + NAV_ITEMS.length) % NAV_ITEMS.length];
setActiveTab(next.id);
};
if (playingItem) {
const liveIdx = liveEntries.findIndex((ch) => ch.id === playingItem.id);
const isLiveChannel = liveIdx !== -1;
const isDirectExternal =
playingItem.streamUrl.startsWith("http://") || playingItem.streamUrl.startsWith("https://");
const handleChannelChange = isLiveChannel
? (delta: 1 | -1) => {
const nextIdx = (liveIdx + delta + liveEntries.length) % liveEntries.length;
const nextCh = liveEntries[nextIdx];
setPlayingItem(nextCh);
setFocusedEntry(nextCh);
}
: undefined;
return (
<VideoPlayer
serverUrl={isDirectExternal ? "" : serverUrl}
backendUrl={serverUrl}
item={playingItem}
onProgressSaved={isDirectExternal ? () => {} : handleProgressSaved}
channelLabel={isLiveChannel ? "CH " + String(liveIdx + 1).padStart(2, "0") : undefined}
onChannelChange={handleChannelChange}
onClose={() => setPlayingItem(null)}
/>
);
}
if (selectedShow) {
return (
<ShowDetails
show={selectedShow}
onSelectEpisode={(ep) => setPlayingItem(ep)}
onBack={() => setSelectedShow(null)}
/>
);
}

if (!serverUrl || error || activeTab === "settings") {
return (
<div className="setup-screen" style={{ overflowY: "auto", padding: "24px 0" }}>
<h1>MoonTV</h1>
<h2 style={{ fontSize: "20px", color: "#94a3b8" }}>Settings</h2>
{error && <p className="error-text">{error}</p>}
{statusMsg && <p style={{ color: "#7c9cff" }}>{statusMsg}</p>}
<p>Enter your PC or NAS MoonTV backend address:</p>
<form onSubmit={handleSaveServer} className="setup-form">
<input type="text" value={inputUrl} onChange={(e) => setInputUrl(e.target.value)} placeholder="http://localhost:8090" />
<button type="submit">Connect</button>
</form>
{serverUrl && (
<>
<p style={{ marginTop: "14px" }}>Enter your kodi address:</p>
<form onSubmit={handleSaveKodi} className="setup-form" style={{ flexDirection: "column", alignItems: "center", gap: "8px" }}>
<input type="text" value={kodiUrl} onChange={(e) => setKodiUrl(e.target.value)} placeholder="http://localhost:8080" />
<input type="text" value={kodiUser} onChange={(e) => setKodiUser(e.target.value)} placeholder="Username" />
<input type="password" value={kodiPass} onChange={(e) => setKodiPass(e.target.value)} placeholder="Password" />
<button type="submit">Connect</button>
</form>
<p style={{ marginTop: "14px" }}>Epg1</p>
<form onSubmit={handleSaveEpg(1, epg1Url)} className="setup-form">
<input type="text" value={epg1Url} onChange={(e) => setEpg1Url(e.target.value)} placeholder="EPG 1 XML/XML.GZ URL" />
<button type="submit">Connect</button>
</form>
<p style={{ marginTop: "10px" }}>Epg2</p>
<form onSubmit={handleSaveEpg(2, epg2Url)} className="setup-form">
<input type="text" value={epg2Url} onChange={(e) => setEpg2Url(e.target.value)} placeholder="EPG 2 XML/XML.GZ URL" />
<button type="submit">Connect</button>
</form>
<p style={{ marginTop: "10px" }}>Epg3</p>
<form onSubmit={handleSaveEpg(3, epg3Url)} className="setup-form">
<input type="text" value={epg3Url} onChange={(e) => setEpg3Url(e.target.value)} placeholder="EPG 3 XML/XML.GZ URL" />
<button type="submit">Connect</button>
</form>
<p style={{ marginTop: "14px" }}>LiveTV - Enter Link:</p>
<form onSubmit={handleSaveLiveTv} className="setup-form">
<input type="text" value={m3uUrl} onChange={(e) => setM3uUrl(e.target.value)} placeholder="/var/www/html/MoonTV/livetv.m3u" />
<button type="submit">Connect</button>
</form>
<button type="button" onClick={() => setActiveTab("home")} style={{ marginTop: "14px", padding: "10px 24px", borderRadius: "10px", border: "none", background: "#334155", color: "#fff", fontSize: "18px" }}>
Back to Home
</button>
</>
)}
</div>
);
}
return (
<div className="moontv-shell">
{focusedEntry?.meta?.backdrop && activeTab !== "livetv" && (
<div
className="hero-backdrop"
style={{ backgroundImage: "url(" + resolveMediaUrl(serverUrl, focusedEntry.meta.backdrop) + ")" }}
/>
)}
<div className="moontv-vignette" />
<header className="top-bar">
<div className="brand-title-top">MoonTV</div>
<nav className="glass-pill-nav">
{NAV_ITEMS.map((nav, idx) => (
<button
key={nav.id}
type="button"
onClick={() => setActiveTab(nav.id)}
className={
"top-pill-btn " +
(activeTab === nav.id ? "active " : "") +
(focusArea === "nav" && navFocusIdx === idx ? "focused" : "")
}
>
{nav.label}
</button>
))}
</nav>
<div className="top-clock">{clockText}</div>
</header>
{activeTab === "search" && (
<div className="search-bar-wrap">
<input
type="text"
value={searchQuery}
onChange={(e) => setSearchQuery(e.target.value)}
placeholder="Search movies, shows, or channels..."
className="tv-search-input"
autoFocus
/>
</div>
)}
{activeTab === "livetv" ? (
<LiveTvGuide
channels={liveEntries}
focusedChannel={focusedEntry && focusedEntry.type === "movie" ? focusedEntry : liveEntries.slice(0, 1).pop() || null}
onFocusChannel={setFocusedEntry}
onSelectChannel={handleSelectEntry}
onSwitchTab={handleSwitchTab}
/>
) : (
<>
<section className="split-hero">
{focusedEntry ? (
<>
<div className="hero-left">
<h1 className="hero-title">{(focusedEntry.meta?.displayTitle || focusedEntry.title).toUpperCase()}</h1>
<div className="meta-line">
{focusedEntry.meta?.releaseDate?.slice(0, 4)}
{focusedEntry.type === "show"
? "  -  " + Object.keys(focusedEntry.seasons || {}).length + " Seasons"
: focusedEntry.type === "tv"
? "  -  S" + focusedEntry.season + "E" + focusedEntry.episode
: "  -  Movie"}
{focusedEntry.meta?.rating ? "  -  Rating " + focusedEntry.meta.rating.toFixed(1) : ""}
{focusedEntry.type !== "show" && focusedEntry.hasSubtitle ? "  -  CC" : ""}
</div>
</div>
<div className="hero-right">
<p className="overview">{focusedEntry.meta?.overview}</p>
</div>
</>
) : (
<div className="hero-left"><h1 className="hero-title">NO MEDIA FOUND</h1></div>
)}
</section>
<main className="moontv-rows">
{visibleRows.map((row, rIdx) => (
<LibraryRow
key={row.key}
serverUrl={serverUrl}
title={row.title}
entries={row.entries}
selectedCol={focusArea === "grid" && rowIdx === rIdx ? colIdx : -1}
showEpisodeBadge={row.showEpisodeBadge}
onFocusEntry={(ent) => { const c = row.entries.findIndex((x) => x.id === ent.id); if (c !== -1) { setFocusArea("grid"); setRowIdx(rIdx); setColIdx(c); } setFocusedEntry(ent); }}
onSelectEntry={handleSelectEntry}
/>
))}
</main>
</>
)}
</div>
);
}
