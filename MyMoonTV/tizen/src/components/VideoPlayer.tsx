import Hls from "hls.js";
import { useCallback, useEffect, useRef, useState } from 'react';
import { MediaItem } from '../types';
import { TV_KEYS } from '../tizenKeys';

declare const webapis: any;

interface Props {
  serverUrl: string;
  backendUrl?: string;
  item: MediaItem;
  onProgressSaved: (id: string, position: number, duration: number) => void;
  onClose: () => void;
  onChannelChange?: (delta: 1 | -1) => void;
  channelLabel?: string;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatClock(ms?: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function safeSetTime(vid: HTMLVideoElement | null, sec: unknown) {
  if (!vid || vid.readyState < 1) return;
  const dur = vid.duration;
  if (typeof dur !== "number" || !isFinite(dur) || dur <= 0) return;
  const t = Number(sec);
  if (!isFinite(t) || t < 0) return;
  const clamped = Math.max(0, Math.min(dur - 0.5, t));
  if (isFinite(clamped)) {
    try { vid.currentTime = clamped; } catch (e) {}
  }
}

export function VideoPlayer({ serverUrl, backendUrl, item, onProgressSaved, onClose, onChannelChange, channelLabel }: Props) {
  const [isPaused, setIsPaused] = useState(false);
  const [statusText, setStatusText] = useState('Loading stream...');
  const [currentTime, setCurrentTime] = useState(item.progress?.position || 0);
  const [duration, setDuration] = useState(item.progress?.duration || 0);
  const [subEnabled, setSubEnabled] = useState(Boolean(item.subtitleUrl));
  const [osdVisible, setOsdVisible] = useState(true);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const latestPosRef = useRef({ pos: item.progress?.position || 0, dur: item.progress?.duration || 0 });

  const isTizen = typeof webapis !== 'undefined' && Boolean(webapis.avplay);
  const fullStreamUrl = `${serverUrl}${item.streamUrl}`;
  const fullSubUrl = item.subtitleUrl ? `${serverUrl}${item.subtitleUrl}` : null;

  const revealOsd = useCallback(() => {
    setOsdVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => setOsdVisible(false), 4500);
  }, []);

  const syncProgress = useCallback((pos: number, dur: number) => {
    if (dur <= 0 || pos <= 0) return;
    onProgressSaved(item.id, pos, dur);
    fetch(`${serverUrl}/api/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: item.id, position: pos, duration: dur }),
    }).catch(() => {});
  }, [item.id, serverUrl, onProgressSaved]);

  useEffect(() => {
    revealOsd();
    if (!isTizen) { setStatusText(''); return; }
    try {
      webapis.avplay.open(fullStreamUrl);
      webapis.avplay.setDisplayRect(0, 0, 1920, 1080);
      webapis.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_FULL_SCREEN');
      if (fullSubUrl) webapis.avplay.setExternalSubtitlePath(fullSubUrl);
      webapis.avplay.setListener({
        onbufferingstart: () => { setStatusText('Buffering...'); revealOsd(); },
        onbufferingcomplete: () => setStatusText(''),
        oncurrentplaytime: (ms: number) => { const sec = ms / 1000; setCurrentTime(sec); latestPosRef.current.pos = sec; },
        onstreamcompleted: () => { syncProgress(latestPosRef.current.dur, latestPosRef.current.dur); onClose(); },
        onerror: (err: any) => { setStatusText(`Playback error: ${err}`); revealOsd(); },
      });
      webapis.avplay.prepareAsync(() => {
        setStatusText('');
        const totalSec = (webapis.avplay.getDuration() || 0) / 1000;
        setDuration(totalSec);
        latestPosRef.current.dur = totalSec;
        if (item.progress && item.progress?.position > 5) webapis.avplay.seekTo(Math.floor(item.progress?.position * 1000));
        webapis.avplay.play();
      }, (err: any) => setStatusText(`Prepare failed: ${JSON.stringify(err)}`));
    } catch (e: any) { setStatusText(`AVPlay exception: ${e.message}`); }

    const saveInterval = window.setInterval(() => syncProgress(latestPosRef.current.pos, latestPosRef.current.dur), 10000);
    return () => {
      window.clearInterval(saveInterval);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      syncProgress(latestPosRef.current.pos, latestPosRef.current.dur);
      if (isTizen) { try { webapis.avplay.stop(); webapis.avplay.close(); } catch {} }
    };
  }, [fullStreamUrl, fullSubUrl, isTizen, item.progress, onClose, revealOsd, syncProgress]);

  useEffect(() => {
    if (isTizen) return;
    const interval = window.setInterval(() => syncProgress(latestPosRef.current.pos, latestPosRef.current.dur), 10000);
    return () => { window.clearInterval(interval); syncProgress(latestPosRef.current.pos, latestPosRef.current.dur); };
  }, [isTizen, syncProgress]);

  useEffect(() => {
    if (isTizen || !videoRef.current) return;
    const vid = videoRef.current;
    let hls: Hls | null = null;
    const canPlayNativeHls = Boolean(vid.canPlayType("application/vnd.apple.mpegurl") || vid.canPlayType("application/x-mpegURL"));
    if (fullStreamUrl.includes(".m3u8") && !canPlayNativeHls && Hls.isSupported()) {
      hls = new Hls();
      hls.loadSource(fullStreamUrl);
      hls.attachMedia(vid);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        vid.muted = false;
        vid.volume = 1;
        const p = vid.play();
        if (p && typeof p.catch === "function") p.catch(() => {});
      });
    } else {
      vid.src = fullStreamUrl;
      const playPromise = vid.play(); if (playPromise && typeof playPromise.catch === "function") playPromise.catch(() => {});
    }
    return () => { if (hls) hls.destroy(); };
  }, [fullStreamUrl, isTizen]);
  const togglePlayPause = useCallback(() => {
    revealOsd();
    if (isTizen) {
      if (isPaused) { webapis.avplay.play(); setIsPaused(false); } else { webapis.avplay.pause(); setIsPaused(true); }
    } else if (videoRef.current) {
      if (videoRef.current.paused) { videoRef.current.play(); setIsPaused(false); } else { videoRef.current.pause(); setIsPaused(true); }
    }
  }, [isPaused, isTizen, revealOsd]);

  const seekBy = useCallback((deltaSec: number) => {
    revealOsd();
    if (isTizen) {
      try { if (deltaSec > 0) webapis.avplay.jumpForward(deltaSec * 1000); else webapis.avplay.jumpBackward(Math.abs(deltaSec) * 1000); } catch {}
    } else if (videoRef.current) {
      videoRef.current.currentTime = Math.max(0, Math.min(videoRef.current.duration || 0, videoRef.current.currentTime + deltaSec));
    }
  }, [isTizen, revealOsd]);

  const toggleSubtitles = useCallback(() => {
    if (!fullSubUrl) return;
    revealOsd();
    const next = !subEnabled;
    setSubEnabled(next);
    if (isTizen) { try { webapis.avplay.setSilentSubtitle(!next); } catch {} }
    else if (videoRef.current && videoRef.current.textTracks[0]) { videoRef.current.textTracks[0].mode = next ? 'showing' : 'hidden'; }
  }, [fullSubUrl, isTizen, revealOsd, subEnabled]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      revealOsd();
      if (e.keyCode === TV_KEYS.BACK || e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); onClose(); return; }
      if (e.keyCode === TV_KEYS.PLAY_PAUSE || e.keyCode === TV_KEYS.ENTER || e.key === ' ') { e.preventDefault(); togglePlayPause(); }
      else if (e.keyCode === TV_KEYS.PLAY) { if (isPaused) togglePlayPause(); }
      else if (e.keyCode === TV_KEYS.PAUSE) { if (!isPaused) togglePlayPause(); }
      else if (e.keyCode === TV_KEYS.FAST_FORWARD || e.keyCode === TV_KEYS.RIGHT) seekBy(15);
      else if (e.keyCode === TV_KEYS.REWIND || e.keyCode === TV_KEYS.LEFT) seekBy(-15);
      else if (e.key.toLowerCase() === 'c' || e.keyCode === TV_KEYS.RED || e.keyCode === 403) toggleSubtitles();
      else if (e.keyCode === TV_KEYS.STOP) onClose();
      else if (onChannelChange && (e.keyCode === TV_KEYS.CH_UP || e.keyCode === TV_KEYS.UP || e.key === "PageUp")) {
        e.preventDefault();
        onChannelChange(-1);
      } else if (onChannelChange && (e.keyCode === TV_KEYS.CH_DOWN || e.keyCode === TV_KEYS.DOWN || e.key === "PageDown")) {
        e.preventDefault();
        onChannelChange(1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPaused, onClose, onChannelChange, revealOsd, seekBy, togglePlayPause, toggleSubtitles]);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const displayTitle = item.meta?.displayTitle || item.title;

  return (
    <div className="player-overlay" onMouseMove={revealOsd}>
      {!isTizen && (
        <video
          ref={videoRef}
          src={fullStreamUrl}
          autoPlay
          className="browser-video"
          onClick={togglePlayPause}
          onLoadedMetadata={(e) => {
            const vid = e.currentTarget;
            setDuration(vid.duration);
            latestPosRef.current.dur = vid.duration;
            safeSetTime(vid, item.progress?.position);
          }}
          onTimeUpdate={(e) => {
            const vid = e.currentTarget;
            setCurrentTime(vid.currentTime);
            latestPosRef.current.pos = vid.currentTime;
          }}
          onEnded={() => { syncProgress(latestPosRef.current.dur, latestPosRef.current.dur); onClose(); }}
        >
          {fullSubUrl && <track kind="subtitles" src={fullSubUrl} srcLang="en" label="Subtitles" default />}
        </video>
      )}
      <div className={`player-osd ${osdVisible || isPaused ? 'visible' : ''}`}>
        <div className="osd-top">
          <div>
            <h2>{channelLabel ? `${channelLabel} - ${displayTitle}` : displayTitle}</h2>
            {item.epg?.nowPlaying && (
              <div className="osd-sub" style={{ color: "#7c9cff", fontWeight: 600 }}>
                NOW ({formatClock(item.epg.nowPlaying.start)} - {formatClock(item.epg.nowPlaying.stop)}): {item.epg.nowPlaying.title}
              </div>
            )}
            {item.epg?.upNext && (
              <div className="osd-sub" style={{ fontSize: "16px", opacity: 0.85 }}>
                NEXT ({formatClock(item.epg.upNext.start)}): {item.epg.upNext.title}
              </div>
            )}
            {item.type === 'tv' && <div className="osd-sub">Season {item.season} - Episode {item.episode}</div>}
          </div>
          {statusText && <div className="status-badge">{statusText}</div>}
        </div>
        <div className="osd-bottom">
          <div
            className="osd-timeline"
            onClick={(e) => {
              if (duration <= 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              const target = ratio * duration;
              if (isTizen) webapis.avplay.seekTo(Math.floor(target * 1000));
              else if (videoRef.current) videoRef.current.currentTime = target;
              setCurrentTime(target);
            }}
          >
            <div className="osd-timeline-fill" style={{ width: `${progressPct}%` }} />
          </div>
          <div className="osd-controls-row">
            <div className="osd-buttons">
              <button onClick={onClose} className="osd-btn">Back</button>
              {onChannelChange && (
  <>
    <button onClick={() => onChannelChange(-1)} className="osd-btn">CH -</button>
    <button onClick={() => onChannelChange(1)} className="osd-btn">CH +</button>
  </>
)}
              <button onClick={() => seekBy(-15)} className="osd-btn">-15s</button>
              <button onClick={togglePlayPause} className="osd-btn primary">{isPaused ? 'Play' : 'Pause'}</button>
              <button onClick={() => seekBy(15)} className="osd-btn">+15s</button>
              {fullSubUrl && (
                <button onClick={toggleSubtitles} className={`osd-btn ${subEnabled ? 'active' : ''}`}>
                  CC {subEnabled ? 'ON' : 'OFF'}
                </button>
              )}
            </div>
            <div className="osd-time">{formatTime(currentTime)} / {formatTime(duration)}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

