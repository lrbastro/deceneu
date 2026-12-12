import { useEffect, useState } from 'react';
import {
  useFocusable,
  FocusContext,
} from '@noriginmedia/norigin-spatial-navigation';
import { GroupedShow, MediaItem } from '../types';
import { TV_KEYS } from '../tizenKeys';

interface Props {
  show: GroupedShow;
  onSelectEpisode: (episode: MediaItem) => void;
  onBack: () => void;
}

function SeasonTab({
  seasonNum,
  isSelected,
  onSelect,
}: {
  seasonNum: number;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const { ref, focused } = useFocusable({
    onEnterPress: onSelect,
    onFocus: onSelect,
  });

  return (
    <button
      ref={ref}
      onClick={onSelect}
      className={`season-tab ${isSelected ? 'active' : ''} ${focused ? 'focused' : ''}`}
    >
      Season {seasonNum}
    </button>
  );
}

function EpisodeRowItem({
  episode,
  onPlay,
}: {
  episode: MediaItem;
  onPlay: () => void;
}) {
  const { ref, focused } = useFocusable({
    onEnterPress: onPlay,
    onFocus: () => {
      ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    },
  });

  return (
    <div
      ref={ref}
      onClick={onPlay}
      className={`episode-item ${focused ? 'focused' : ''}`}
    >
      <div className="ep-number">E{String(episode.episode ?? 1).padStart(2, '0')}</div>
      <div className="ep-info">
        <div className="ep-filename">{episode.fileName}</div>
        <div className="ep-sub-meta">
          Season {episode.season} • Episode {episode.episode}
          {episode.hasSubtitle ? ' • CC' : ''}
        </div>
      </div>
      <div className="ep-play-icon">▶</div>
    </div>
  );
}

export function ShowDetails({ show, onSelectEpisode, onBack }: Props) {
  const seasonNumbers = Object.keys(show.seasons)
    .map(Number)
    .sort((a, b) => a - b);

  const [selectedSeason, setSelectedSeason] = useState<number>(seasonNumbers[0] || 1);
  const { ref, focusKey, focusSelf } = useFocusable({ trackChildren: true });

  useEffect(() => {
    setTimeout(() => focusSelf(), 50);
  }, [focusSelf]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.keyCode === TV_KEYS.BACK || e.key === 'Escape' || e.key === 'Backspace') {
        e.preventDefault();
        onBack();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onBack]);

  const episodes = show.seasons[selectedSeason] || [];

  return (
    <FocusContext.Provider value={focusKey}>
      <div ref={ref} className="show-details-screen">
        {show.meta?.backdrop && (
          <div
            className="hero-backdrop"
            style={{ backgroundImage: `url(${show.meta.backdrop})` }}
          />
        )}
        <div className="hero-gradient" />

        <div className="show-header">
          {show.meta?.poster && (
            <img src={show.meta.poster} alt={show.title} className="details-poster" />
          )}
          <div className="show-header-text">
            <button onClick={onBack} className="back-hint">
              ← Back (ESC / Return)
            </button>
            <h1>{show.meta?.displayTitle || show.title}</h1>
            <div className="meta-line">
              {show.meta?.releaseDate?.slice(0, 4)}
              {show.meta?.rating ? ` • ★ ${show.meta.rating.toFixed(1)}` : ''}
              {` • ${seasonNumbers.length} Season${seasonNumbers.length > 1 ? 's' : ''}`}
            </div>
            <p className="overview">{show.meta?.overview}</p>
          </div>
        </div>

        <div className="season-tabs-bar">
          {seasonNumbers.map((sNum) => (
            <SeasonTab
              key={sNum}
              seasonNum={sNum}
              isSelected={sNum === selectedSeason}
              onSelect={() => setSelectedSeason(sNum)}
            />
          ))}
        </div>

        <div className="episodes-list">
          {episodes.map((ep) => (
            <EpisodeRowItem
              key={ep.id}
              episode={ep}
              onPlay={() => onSelectEpisode(ep)}
            />
          ))}
        </div>
      </div>
    </FocusContext.Provider>
  );
}

