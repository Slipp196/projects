export interface SoundCloudProfile {
  id: number;
  username: string;
  permalink: string;
  permalinkUrl: string;
  avatarUrl: string | null;
  trackCount: number;
  followersCount: number;
  description: string;
}

export interface SoundCloudTrack {
  id: number;
  title: string;
  artist: string;
  durationMs: number;
  artworkUrl: string | null;
  permalinkUrl: string;
  playbackCount: number;
  likesCount: number;
  createdAt: string;
  genre: string;
  waveformUrl: string | null;
  hlsAvailable: boolean;
}

export interface SoundCloudPlaylist {
  id: number;
  title: string;
  trackCount: number;
  artworkUrl: string | null;
  permalinkUrl: string;
  trackIds: number[];
}

export interface SoundCloudFeedResponse {
  profile: SoundCloudProfile;
  tracks: SoundCloudTrack[];
  playlists?: SoundCloudPlaylist[];
  nextOffset: number | null;
  totalCount: number;
}

export type RepeatMode = 'off' | 'all' | 'one';
export type SortMode = 'newest' | 'popular' | 'title';
