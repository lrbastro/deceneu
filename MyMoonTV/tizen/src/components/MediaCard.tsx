import { useEffect, useRef } from "react";
import { BrowseEntry } from "../types";
import { resolveMediaUrl } from "../resolveUrl";

interface Props {
  serverUrl: string;
  entry: BrowseEntry;
  selected?: boolean;
  showEpisodeBadge?: boolean;
  onFocusEntry: (entry: BrowseEntry) => void;
  onSelectEntry: (entry: BrowseEntry) => void;
}

let lastPtrX = -1;
let lastPtrY = -1;

export function MediaCard({
  serverUrl,
  entry,
  selected,
  showEpisodeBadge,
  onFocusEntry,
  onSelectEntry,
}: Props) {
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (selected) {
      onFocusEntry(entry);
      const card = cardRef.current;
      const scroller = card?.parentElement;
      if (card && scroller) {
        const targetLeft = card.offsetLeft - scroller.clientWidth / 2 + card.clientWidth / 2;
        scroller.scrollLeft = Math.max(0, targetLeft);
      }
    }
  }, [selected, entry, onFocusEntry]);

  const title = entry.meta?.displayTitle || entry.title;
  const seasonCount = entry.type === "show" ? Object.keys(entry.seasons || {}).length : 0;
  const posterSrc = resolveMediaUrl(serverUrl, entry.meta?.poster);

  const progressPercent =
    entry.type !== "show" && entry.progress && entry.progress.duration > 0
      ? Math.min(100, Math.round((entry.progress.position / entry.progress.duration) * 100))
      : 0;

  return (
    <div
      ref={cardRef}
      onMouseMove={(e) => {
        if (e.clientX === lastPtrX && e.clientY === lastPtrY) return;
        lastPtrX = e.clientX;
        lastPtrY = e.clientY;
        if (!selected) onFocusEntry(entry);
      }}
      onClick={() => onSelectEntry(entry)}
      className={"media-card " + (selected ? "focused" : "")}
    >
      <div className="poster-wrapper">
        {posterSrc ? (
          <img src={posterSrc} alt={title} className="poster-img" />
        ) : (
          <div className="poster-fallback">{title}</div>
        )}
        {progressPercent > 0 && (
          <div className="card-progress-track">
            <div className="card-progress-fill" style={{ width: progressPercent + "%" }} />
          </div>
        )}
      </div>
      <div className="card-label">
        {title}
        {entry.type === "show" ? " - " + seasonCount + "S (" + entry.totalEpisodes + " Ep)" : ""}
        {showEpisodeBadge && entry.type === "tv" ? " - S" + entry.season + "E" + entry.episode : ""}
      </div>
    </div>
  );
}

