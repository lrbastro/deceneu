export interface WatchProgress {
  position: number;
  duration: number;
  updatedAt: number;
}

export interface MediaItem {
  id: string;
  fileName: string;
  type: 'movie' | 'tv';
  title: string;
  year?: string;
  season?: number;
  episode?: number;
  hasSubtitle: boolean;
  streamUrl: string;
  subtitleUrl: string | null;
  progress?: WatchProgress | null;
  epg?: {
    nowPlaying?: { start: number; stop: number; title: string; desc: string } | null;
    upNext?: { start: number; stop: number; title: string; desc: string } | null;
    upcoming?: Array<{ start: number; stop: number; title: string; desc: string }>;
  };
  meta: {
    tmdbId?: number;
    displayTitle?: string;
    overview?: string;
    releaseDate?: string;
    rating?: number;
    poster?: string | null;
    backdrop?: string | null;
  };
}

export interface GroupedShow {
  id: string;
  type: 'show';
  title: string;
  meta: MediaItem['meta'];
  seasons: Record<number, MediaItem[]>;
  totalEpisodes: number;
}

export type BrowseEntry = MediaItem | GroupedShow;
