import { useEffect, useMemo, useRef, useState } from 'react';
import { useFocusable, FocusContext } from '@noriginmedia/norigin-spatial-navigation';
import Hls from 'hls.js';
import { MediaItem } from '../types';
import { TV_KEYS } from '../tizenKeys';

interface Props {
  channels: MediaItem[];
  focusedChannel: MediaItem | null;
  onFocusChannel: (ch: MediaItem) => void;
  onSelectChannel: (ch: MediaItem) => void;
  onSwitchTab?: (delta: 1 | -1) => void;
}

const CATEGORIES = ['Toate', 'Nationale', 'Filme', 'Sport', 'Muzica', 'Regionale'];

function detectCategory(groupRaw?: string): string {
  if (!groupRaw) return 'Nationale';
  const g = groupRaw.trim().toLowerCase();
  if (g === 'filme' || g === 'film' || g === 'movies') return 'Filme';
  if (g === 'sport' || g === 'sports') return 'Sport';
  if (g === 'muzica' || g === 'muzica' || g === 'music') return 'Muzica';
  if (g === 'regionale' || g === 'regional' || g === 'locale') return 'Regionale';
  return 'Nationale';
}

function fmtClock(ms?: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function LiveTvGuide({ channels, focusedChannel, onFocusChannel, onSelectChannel, onSwitchTab }: Props) {
  const { ref, focusKey } = useFocusable({ focusKey: 'LIVETV_LIST', trackChildren: true });
  const [activeCategory, setActiveCategory] = useState<string>('Toate');
  const [playingChannel, setPlayingChannel] = useState<MediaItem | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>('Select a channel to play');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastKeyTimeRef = useRef<number>(0);

  const filteredChannels = useMemo(() => {
    if (activeCategory === 'Toate') return channels;
    return channels.filter((ch) => detectCategory(ch.meta?.overview) === activeCategory);
  }, [channels, activeCategory]);

  const activeIdx = Math.max(
    0,
    focusedChannel ? filteredChannels.findIndex((c) => c.id === focusedChannel.id) : 0
  );
  const active = filteredChannels[activeIdx] || filteredChannels[0] || null;
  const displayCh = playingChannel || active;

  const startStream = (ch: MediaItem) => {
    onFocusChannel(ch);
    setPlayingChannel(ch);
    setStatusMsg('');
    const vid = videoRef.current;
    if (!vid) return;

    vid.pause();
    const canPlayNativeHls = Boolean(
      vid.canPlayType('application/vnd.apple.mpegurl') || vid.canPlayType('application/x-mpegURL')
    );

    if ((vid as any)._hls) {
      (vid as any)._hls.destroy();
      (vid as any)._hls = null;
    }

    if (ch.streamUrl.includes('.m3u8') && !canPlayNativeHls && Hls.isSupported()) {
      const hls = new Hls();
      (vid as any)._hls = hls;
      hls.loadSource(ch.streamUrl);
      hls.attachMedia(vid);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        vid.muted = false;
        vid.volume = 1;
        const p = vid.play();
        if (p && typeof p.catch === 'function') p.catch(() => setStatusMsg('Press Play on video'));
      });
    } else {
      vid.src = ch.streamUrl;
      vid.load();
      vid.muted = false;
      vid.volume = 1;
      const p = vid.play();
      if (p && typeof p.catch === 'function') p.catch(() => setStatusMsg('Press Play on video'));
    }
  };

  useEffect(() => {
    return () => {
      const vid = videoRef.current;
      if (vid && (vid as any)._hls) {
        (vid as any)._hls.destroy();
      }
    };
  }, []);

  useEffect(() => {
    const container = listRef.current;
    const el = rowRefs.current[activeIdx];
    if (!container || !el) return;
    const elTop = el.offsetTop - container.offsetTop;
    const elBottom = elTop + el.offsetHeight;
    if (elBottom > container.scrollTop + container.clientHeight - 8) {
      container.scrollTop = elBottom - container.clientHeight + 8;
    } else if (elTop < container.scrollTop + 8) {
      container.scrollTop = Math.max(0, elTop - 8);
    }
  }, [activeIdx]);

  useEffect(() => {
    if (filteredChannels.length === 0) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const isDown = e.keyCode === TV_KEYS.DOWN || e.keyCode === 29461 || e.key === 'ArrowDown';
      const isUp = e.keyCode === TV_KEYS.UP || e.keyCode === 29460 || e.key === 'ArrowUp';

      if (isDown || isUp) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const now = Date.now();
        if (now - lastKeyTimeRef.current < 110) return;
        lastKeyTimeRef.current = now;
        const nextIdx = isDown
          ? Math.min(filteredChannels.length - 1, activeIdx + 1)
          : Math.max(0, activeIdx - 1);
        onFocusChannel(filteredChannels[nextIdx]);
      } else if (e.keyCode === TV_KEYS.CH_DOWN || e.key === 'PageDown') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const next = filteredChannels[Math.min(filteredChannels.length - 1, activeIdx + 1)];
        if (next) startStream(next);
      } else if (e.keyCode === TV_KEYS.CH_UP || e.key === 'PageUp') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const prev = filteredChannels[Math.max(0, activeIdx - 1)];
        if (prev) startStream(prev);
      } else if (onSwitchTab && (e.keyCode === TV_KEYS.LEFT || e.key === 'ArrowLeft')) {
        e.preventDefault();
        onSwitchTab(-1);
      } else if (onSwitchTab && (e.keyCode === TV_KEYS.RIGHT || e.key === 'ArrowRight')) {
        e.preventDefault();
        onSwitchTab(1);
      } else if (e.keyCode === TV_KEYS.ENTER || e.key === 'Enter') {
        if (document.activeElement?.closest('.glass-pill-nav')) return;
        if (active) {
          e.preventDefault();
          startStream(active);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [filteredChannels, activeIdx, active, onFocusChannel, onSwitchTab]);

  const nowProg = displayCh?.epg?.nowPlaying;
  const upcoming = displayCh?.epg?.upcoming || [];

  return (
    <FocusContext.Provider value={focusKey}>
      <div className="doar-livetv-app">
        {/* LEFT 25%: Category Bar + Channel List */}
        <div
          ref={(node) => {
            listRef.current = node;
            if (ref) (ref as any).current = node;
          }}
          className="doar-guide-panel"
          onWheel={(e) => {
            e.currentTarget.scrollTop += e.deltaY * 1.5;
          }}
        >
          <div className="doar-cat-bar">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`doar-cat-btn ${activeCategory === cat ? 'active' : ''}`}
                onClick={() => setActiveCategory(cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          {filteredChannels.length === 0 ? (
            <div style={{ color: '#9aabc1', padding: '20px', textAlign: 'center' }}>
              No channels in {activeCategory}.
            </div>
          ) : (
            filteredChannels.map((ch, idx) => (
              <button
                key={ch.id}
                type="button"
                ref={(el) => {
                  rowRefs.current[idx] = el;
                }}
                className={`doar-channel-btn ${idx === activeIdx ? 'focused' : ''}`}
                onClick={() => startStream(ch)}
              >
                {String(idx + 1).padStart(2, '0')}. {ch.title}
              </button>
            ))
          )}
        </div>

        {/* RIGHT 73%: 16:9 Live Video Player + EPG Info */}
        <div className="doar-player-panel">
          <div className="doar-video-wrap">
            <video ref={videoRef} controls preload="none" />
            {statusMsg && <div className="doar-video-msg">{statusMsg}</div>}
          </div>

          <div className="doar-epg-header">
            <div className="doar-now-title">{displayCh ? displayCh.title : "No Channel Selected"}</div>
            {displayCh && (
              <button
                type="button"
                className="doar-full-btn"
                onClick={() => {
                  videoRef.current?.pause();
                  onSelectChannel(displayCh);
                }}
              >
                Full Screen
              </button>
            )}
          </div>

          <div className="doar-now-desc">
            {nowProg ? (
              <>
                <strong>Live Now ({fmtClock(nowProg.start)} - {fmtClock(nowProg.stop)}):</strong> {nowProg.title}
                {nowProg.desc && (
                  <>
                    <br />
                    <br />
                    {nowProg.desc}
                  </>
                )}
                {upcoming.length > 0 && (
                  <div style={{ marginTop: "12px", borderTop: "1px solid #26354a", paddingTop: "8px" }}>
                    <strong>Up Next:</strong>{" "}
                    {upcoming
                      .slice(0, 4)
                      .map((u) => `${fmtClock(u.start)} ${u.title}`)
                      .join("  -  ")}
                  </div>
                )}
              </>
            ) : (
              "Select a channel from the left panel to begin streaming."
            )}
          </div>
        </div>
      </div>
    </FocusContext.Provider>
  );
}

