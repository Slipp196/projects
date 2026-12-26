import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TARGET_PROFILE_URL = 'https://soundcloud.com/916otryvok';
const ALLOWED_MEDIA_HOST = 'playback.media-streaming.soundcloud.cloud';
const ALLOWED_API_HOST = 'api-v2.soundcloud.com';
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

interface CachedProfile {
  id: number;
  username: string;
  permalink: string;
  permalinkUrl: string;
  avatarUrl: string | null;
  trackCount: number;
  followersCount: number;
  description: string;
}

interface CachedSession {
  clientId: string;
  userId: number;
  profile: CachedProfile;
  expiresAt: number;
}

interface RawTranscoding {
  url?: string;
  preset?: string;
  snipped?: boolean;
  quality?: string;
  format?: {
    protocol?: string;
    mime_type?: string;
  };
}

interface RawTrack {
  id: number;
  title?: string;
  duration?: number;
  artwork_url?: string | null;
  permalink_url?: string;
  playback_count?: number;
  likes_count?: number;
  created_at?: string;
  genre?: string;
  waveform_url?: string | null;
  user?: {
    username?: string;
    avatar_url?: string | null;
  };
  media?: {
    transcodings?: RawTranscoding[];
  };
}

interface RawPlaylist {
  id: number;
  title?: string;
  track_count?: number;
  artwork_url?: string | null;
  permalink_url?: string;
  tracks?: Array<{ id?: number } & RawTrack>;
}

interface NormalizedTrack {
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

interface NormalizedPlaylist {
  id: number;
  title: string;
  trackCount: number;
  artworkUrl: string | null;
  permalinkUrl: string;
  trackIds: number[];
}

interface CachedFeed {
  profile: CachedProfile;
  tracks: NormalizedTrack[];
  playlists: NormalizedPlaylist[];
  nextOffset: null;
  totalCount: number;
}

let cachedSession: CachedSession | null = null;
let cachedFeed: { data: CachedFeed; expiresAt: number } | null = null;
let inFlightFeedPromise: Promise<CachedFeed> | null = null;
let lastManualRefreshAt = 0;

const trackStreamCache = new Map<number, { transcodings: RawTranscoding[]; expiresAt: number }>();
const segmentTokenMap = new Map<string, { url: string; expiresAt: number }>();

const MAX_SEGMENT_TOKENS = 12000;
const SESSION_TTL_MS = 10 * 60 * 1000;
const FEED_TTL_MS = 5 * 60 * 1000;
const TRACK_CACHE_TTL_MS = 5 * 60 * 1000;
const SEGMENT_TTL_MS = 45 * 60 * 1000;
const MAX_CATALOG_PAGES = 20;
const MANUAL_REFRESH_COOLDOWN_MS = 10 * 1000;

function sanitizeHttpsUrl(raw: string | null | undefined, allowedSuffixes: string[]): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const hostOk = allowedSuffixes.some(
      (suffix) => parsed.hostname === suffix || parsed.hostname.endsWith(`.${suffix}`),
    );
    if (!hostOk) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function upgradeArtworkUrl(raw: string | null | undefined): string | null {
  const clean = sanitizeHttpsUrl(raw, ['sndcdn.com']);
  if (!clean) return null;
  return clean.replace('-large.', '-t500x500.');
}

function pruneSegmentTokens(now: number) {
  for (const [key, val] of segmentTokenMap) {
    if (val.expiresAt <= now) {
      segmentTokenMap.delete(key);
    }
  }
  while (segmentTokenMap.size >= MAX_SEGMENT_TOKENS) {
    const oldestKey = segmentTokenMap.keys().next().value;
    if (!oldestKey) break;
    segmentTokenMap.delete(oldestKey);
  }
}

function registerSegmentToken(rawUrl: string): string | null {
  const validated = sanitizeHttpsUrl(rawUrl, [ALLOWED_MEDIA_HOST]);
  if (!validated) return null;
  const parsed = new URL(validated);
  if (parsed.hostname !== ALLOWED_MEDIA_HOST) return null;

  const now = Date.now();
  const token = crypto.createHash('sha256').update(validated).digest('hex').slice(0, 32);

  if (segmentTokenMap.size >= MAX_SEGMENT_TOKENS && !segmentTokenMap.has(token)) {
    pruneSegmentTokens(now);
  }

  // Refresh insertion order for LRU-ish retention
  if (segmentTokenMap.has(token)) {
    segmentTokenMap.delete(token);
  }
  segmentTokenMap.set(token, {
    url: validated,
    expiresAt: now + SEGMENT_TTL_MS,
  });
  return token;
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  retries = 2,
): Promise<globalThis.Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await sleep(300 * (attempt + 1));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await sleep(300 * (attempt + 1));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Upstream request failed');
}

async function fetchSoundCloudSession(forceRefresh = false): Promise<CachedSession> {
  if (!forceRefresh && cachedSession && cachedSession.expiresAt > Date.now()) {
    return cachedSession;
  }

  const res = await fetchWithRetry(
    TARGET_PROFILE_URL,
    { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' } },
    12000,
    1,
  );
  if (!res.ok) {
    throw new Error(`SoundCloud profile request failed (${res.status})`);
  }

  const html = await res.text();
  const match = html.match(/window\.__sc_hydration\s*=\s*(\[.*?\]);/s);
  if (!match) {
    throw new Error('Could not parse SoundCloud profile metadata');
  }

  const hydration = JSON.parse(match[1]) as Array<{
    hydratable?: string;
    data?: Record<string, unknown>;
  }>;
  const apiClientEntry = hydration.find((item) => item.hydratable === 'apiClient');
  const userEntry = hydration.find((item) => item.hydratable === 'user');

  const clientId = typeof apiClientEntry?.data?.id === 'string' ? apiClientEntry.data.id : '';
  const userData = userEntry?.data;
  const userId = typeof userData?.id === 'number' ? userData.id : 0;

  if (!clientId || !userId) {
    throw new Error('SoundCloud session fields missing');
  }

  const rawAvatar = typeof userData?.avatar_url === 'string' ? userData.avatar_url : null;
  const isDefaultAvatar = rawAvatar ? rawAvatar.includes('default_avatar') : true;

  cachedSession = {
    clientId,
    userId,
    profile: {
      id: userId,
      username: typeof userData?.username === 'string' ? userData.username : '916отрывок',
      permalink: typeof userData?.permalink === 'string' ? userData.permalink : '916otryvok',
      permalinkUrl:
        sanitizeHttpsUrl(typeof userData?.permalink_url === 'string' ? userData.permalink_url : null, [
          'soundcloud.com',
        ]) || TARGET_PROFILE_URL,
      avatarUrl: isDefaultAvatar ? null : upgradeArtworkUrl(rawAvatar),
      trackCount: typeof userData?.track_count === 'number' ? userData.track_count : 0,
      followersCount: typeof userData?.followers_count === 'number' ? userData.followers_count : 0,
      description: typeof userData?.description === 'string' ? userData.description : '',
    },
    expiresAt: Date.now() + SESSION_TTL_MS,
  };

  return cachedSession;
}

function normalizeTrack(track: RawTrack, fallbackArtist: string): NormalizedTrack {
  const transcodings = Array.isArray(track.media?.transcodings) ? track.media.transcodings : [];
  const hasPlayableHls = transcodings.some(
    (t) => t.format?.protocol === 'hls' && typeof t.url === 'string',
  );

  if (typeof track.id === 'number' && transcodings.length > 0) {
    trackStreamCache.set(track.id, {
      transcodings,
      expiresAt: Date.now() + TRACK_CACHE_TTL_MS,
    });
  }

  return {
    id: track.id,
    title: typeof track.title === 'string' && track.title.trim() ? track.title.trim() : 'Без названия',
    artist:
      typeof track.user?.username === 'string' && track.user.username.trim()
        ? track.user.username.trim()
        : fallbackArtist,
    durationMs: typeof track.duration === 'number' ? track.duration : 0,
    artworkUrl: upgradeArtworkUrl(track.artwork_url || track.user?.avatar_url),
    permalinkUrl: sanitizeHttpsUrl(track.permalink_url, ['soundcloud.com']) || TARGET_PROFILE_URL,
    playbackCount: typeof track.playback_count === 'number' ? track.playback_count : 0,
    likesCount: typeof track.likes_count === 'number' ? track.likes_count : 0,
    createdAt: typeof track.created_at === 'string' ? track.created_at : '',
    genre: typeof track.genre === 'string' ? track.genre : '',
    waveformUrl: sanitizeHttpsUrl(track.waveform_url, ['sndcdn.com']),
    hlsAvailable: hasPlayableHls,
  };
}

function buildSafeNextTracksUrl(rawNextHref: string | null | undefined, userId: number, clientId: string): string | null {
  const clean = sanitizeHttpsUrl(rawNextHref, [ALLOWED_API_HOST]);
  if (!clean) return null;
  const parsed = new URL(clean);
  if (parsed.hostname !== ALLOWED_API_HOST) return null;
  if (parsed.pathname !== `/users/${userId}/tracks`) return null;
  parsed.searchParams.set('client_id', clientId);
  if (!parsed.searchParams.has('limit')) {
    parsed.searchParams.set('limit', '50');
  }
  return parsed.toString();
}

async function fetchFullCatalog(forceRefresh = false, retry = true): Promise<CachedFeed> {
  const now = Date.now();
  if (!forceRefresh && cachedFeed && cachedFeed.expiresAt > now) {
    return cachedFeed.data;
  }

  const session = await fetchSoundCloudSession(!retry || forceRefresh);

  // Use SoundCloud cursor pagination (next_href) so ALL tracks are exported accurately
  const tracksById = new Map<number, NormalizedTrack>();
  const orderedTracks: NormalizedTrack[] = [];

  const firstUrl = new URL(`https://${ALLOWED_API_HOST}/users/${session.userId}/tracks`);
  firstUrl.searchParams.set('client_id', session.clientId);
  firstUrl.searchParams.set('limit', '50');
  firstUrl.searchParams.set('linked_partitioning', '1');

  let currentUrl: string | null = firstUrl.toString();
  let pageCount = 0;

  while (currentUrl && pageCount < MAX_CATALOG_PAGES) {
    const res = await fetchWithRetry(
      currentUrl,
      { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } },
      12000,
      2,
    );

    if ((res.status === 401 || res.status === 403) && retry) {
      return fetchFullCatalog(true, false);
    }

    if (!res.ok) {
      if (orderedTracks.length > 0) break;
      throw new Error(`SoundCloud tracks request failed (${res.status})`);
    }

    const json = (await res.json()) as {
      collection?: RawTrack[];
      next_href?: string | null;
    };

    const rawCollection = Array.isArray(json.collection) ? json.collection : [];
    let addedOnPage = 0;
    for (const item of rawCollection) {
      if (!item || typeof item.id !== 'number') continue;
      if (tracksById.has(item.id)) continue;
      const normalized = normalizeTrack(item, session.profile.username);
      tracksById.set(normalized.id, normalized);
      orderedTracks.push(normalized);
      addedOnPage += 1;
    }

    pageCount += 1;
    if (rawCollection.length === 0 || addedOnPage === 0) break;
    currentUrl = buildSafeNextTracksUrl(json.next_href, session.userId, session.clientId);
  }

  // Fetch playlists/releases so tracks can be browsed by album or as full catalog
  const playlists: NormalizedPlaylist[] = [];
  try {
    const plUrl = new URL(`https://${ALLOWED_API_HOST}/users/${session.userId}/playlists`);
    plUrl.searchParams.set('client_id', session.clientId);
    plUrl.searchParams.set('limit', '50');
    plUrl.searchParams.set('linked_partitioning', '1');

    const plRes = await fetchWithRetry(
      plUrl.toString(),
      { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } },
      10000,
      1,
    );

    if (plRes.ok) {
      const plJson = (await plRes.json()) as { collection?: RawPlaylist[] };
      const rawPlaylists = Array.isArray(plJson.collection) ? plJson.collection : [];

      for (const pl of rawPlaylists) {
        if (!pl || typeof pl.id !== 'number') continue;
        const rawItems = Array.isArray(pl.tracks) ? pl.tracks : [];
        const trackIds: number[] = [];
        let firstArtwork: string | null = null;

        for (const t of rawItems) {
          if (!t || typeof t.id !== 'number') continue;
          // If a playlist contains a full track object not yet in catalog, include it
          if (!tracksById.has(t.id) && typeof t.title === 'string' && t.media?.transcodings) {
            const extra = normalizeTrack(t, session.profile.username);
            tracksById.set(extra.id, extra);
            orderedTracks.push(extra);
          }
          if (tracksById.has(t.id)) {
            trackIds.push(t.id);
            if (!firstArtwork) {
              firstArtwork = tracksById.get(t.id)?.artworkUrl || null;
            }
          }
        }

        if (trackIds.length > 0) {
          playlists.push({
            id: pl.id,
            title: typeof pl.title === 'string' && pl.title.trim() ? pl.title.trim() : 'Релиз',
            trackCount: trackIds.length,
            artworkUrl: upgradeArtworkUrl(pl.artwork_url) || firstArtwork,
            permalinkUrl: sanitizeHttpsUrl(pl.permalink_url, ['soundcloud.com']) || TARGET_PROFILE_URL,
            trackIds,
          });
        }
      }
    }
  } catch (err) {
    console.warn('SoundCloud playlists fetch skipped:', err);
  }

  const payload: CachedFeed = {
    profile: {
      ...session.profile,
      trackCount: Math.max(session.profile.trackCount, orderedTracks.length),
    },
    tracks: orderedTracks,
    playlists,
    nextOffset: null,
    totalCount: orderedTracks.length,
  };

  cachedFeed = { data: payload, expiresAt: Date.now() + FEED_TTL_MS };
  return payload;
}

async function getFullCatalogShared(forceRefresh = false): Promise<CachedFeed> {
  if (!forceRefresh && cachedFeed && cachedFeed.expiresAt > Date.now()) {
    return cachedFeed.data;
  }
  if (inFlightFeedPromise) {
    return inFlightFeedPromise;
  }
  inFlightFeedPromise = fetchFullCatalog(forceRefresh).finally(() => {
    inFlightFeedPromise = null;
  });
  return inFlightFeedPromise;
}

async function resolveTrackTranscodings(
  trackId: number,
  forceRefresh = false,
): Promise<{ transcodings: RawTranscoding[]; clientId: string }> {
  const session = await fetchSoundCloudSession(forceRefresh);
  if (!forceRefresh) {
    const cached = trackStreamCache.get(trackId);
    if (cached && cached.expiresAt > Date.now() && cached.transcodings.length > 0) {
      return { transcodings: cached.transcodings, clientId: session.clientId };
    }
  }

  const apiUrl = new URL(`https://${ALLOWED_API_HOST}/tracks/${trackId}`);
  apiUrl.searchParams.set('client_id', session.clientId);

  const res = await fetchWithRetry(
    apiUrl.toString(),
    { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } },
    10000,
    2,
  );

  if ((res.status === 401 || res.status === 403) && !forceRefresh) {
    return resolveTrackTranscodings(trackId, true);
  }
  if (!res.ok) {
    throw new Error(`Track metadata failed (${res.status})`);
  }

  const track = (await res.json()) as RawTrack;
  const transcodings = Array.isArray(track.media?.transcodings) ? track.media.transcodings : [];
  trackStreamCache.set(trackId, { transcodings, expiresAt: Date.now() + TRACK_CACHE_TTL_MS });
  return { transcodings, clientId: session.clientId };
}

function rankHlsTranscodings(transcodings: RawTranscoding[]): RawTranscoding[] {
  const hls = transcodings.filter(
    (t) => t.format?.protocol === 'hls' && typeof t.url === 'string',
  );
  const score = (t: RawTranscoding): number => {
    let s = 0;
    if (!t.snipped) s += 100;
    if (t.preset === 'aac_160k') s += 40;
    else if (t.preset === 'aac_96k') s += 30;
    else if ((t.format?.mime_type || '').includes('mpeg')) s += 20;
    else if (t.preset === 'abr_sq') s += 5;
    return s;
  };
  return [...hls].sort((a, b) => score(b) - score(a));
}

function rewriteManifestLines(m3u8Text: string): string {
  return m3u8Text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (full, uri: string) => {
          const token = registerSegmentToken(uri);
          return token ? `URI="/api/soundcloud/segment/${token}"` : full;
        });
      }

      if (trimmed.startsWith('https://')) {
        const token = registerSegmentToken(trimmed);
        return token ? `/api/soundcloud/segment/${token}` : line;
      }

      return line;
    })
    .join('\n');
}

async function resolveRewrittenManifest(trackId: number, forceRefresh = false): Promise<string> {
  const { transcodings, clientId } = await resolveTrackTranscodings(trackId, forceRefresh);
  const candidates = rankHlsTranscodings(transcodings);
  if (candidates.length === 0) {
    throw new Error('NO_STREAM');
  }

  let sawAuthError = false;
  let lastError: Error | null = null;

  for (const chosen of candidates) {
    const transcodeUrl = sanitizeHttpsUrl(chosen.url, [ALLOWED_API_HOST]);
    if (!transcodeUrl) continue;

    try {
      const resolveEndpoint = new URL(transcodeUrl);
      resolveEndpoint.searchParams.set('client_id', clientId);

      const streamMetaRes = await fetchWithRetry(
        resolveEndpoint.toString(),
        { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } },
        10000,
        1,
      );

      if (streamMetaRes.status === 401 || streamMetaRes.status === 403) {
        sawAuthError = true;
        continue;
      }
      if (!streamMetaRes.ok) {
        lastError = new Error(`Stream resolver status ${streamMetaRes.status}`);
        continue;
      }

      const streamMeta = (await streamMetaRes.json()) as { url?: string };
      const playlistUrl = sanitizeHttpsUrl(streamMeta.url, [ALLOWED_MEDIA_HOST]);
      if (!playlistUrl) {
        lastError = new Error('Unsupported stream host');
        continue;
      }

      const m3u8Res = await fetchWithRetry(
        playlistUrl,
        { headers: { 'User-Agent': USER_AGENT } },
        10000,
        1,
      );

      if (!m3u8Res.ok) {
        lastError = new Error(`Manifest status ${m3u8Res.status}`);
        continue;
      }

      const rawM3u8 = await m3u8Res.text();
      if (!rawM3u8.includes('#EXTM3U')) {
        lastError = new Error('Invalid HLS manifest');
        continue;
      }

      return rewriteManifestLines(rawM3u8);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Stream error');
    }
  }

  if (sawAuthError && !forceRefresh) {
    return resolveRewrittenManifest(trackId, true);
  }

  throw lastError || new Error('STREAM_UNAVAILABLE');
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/soundcloud/profile', async (req: Request, res: Response) => {
    const wantsRefresh = req.query.refresh === '1';
    const now = Date.now();
    const allowForce = wantsRefresh && now - lastManualRefreshAt > MANUAL_REFRESH_COOLDOWN_MS;
    if (allowForce) {
      lastManualRefreshAt = now;
    }

    try {
      const data = await getFullCatalogShared(allowForce);
      res.setHeader('Cache-Control', 'public, max-age=120');
      res.json(data);
    } catch (err) {
      console.error('SoundCloud profile fetch error:', err);
      res.status(502).json({ error: 'Не удалось загрузить треки с SoundCloud.' });
    }
  });

  app.get('/api/soundcloud/hls/:trackId', async (req: Request, res: Response) => {
    const rawId = req.params.trackId;
    if (!/^\d{1,18}$/.test(rawId)) {
      res.status(400).json({ error: 'Некорректный ID трека.' });
      return;
    }

    const trackId = Number(rawId);
    const forceFresh = req.query.fresh === '1';

    try {
      const rewritten = await resolveRewrittenManifest(trackId, forceFresh);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(rewritten);
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message === 'NO_STREAM') {
        res.status(404).json({ error: 'Аудиопоток для этого трека недоступен.' });
        return;
      }
      console.error('SoundCloud HLS proxy error:', trackId, err);
      res.status(502).json({ error: 'Ошибка загрузки аудиопотока.' });
    }
  });

  app.get('/api/soundcloud/segment/:token', async (req: Request, res: Response) => {
    const token = req.params.token;
    if (!/^[a-f0-9]{32}$/.test(token)) {
      res.status(400).send('Invalid segment token');
      return;
    }

    const entry = segmentTokenMap.get(token);
    if (!entry || entry.expiresAt < Date.now()) {
      segmentTokenMap.delete(token);
      res.status(404).send('Segment expired');
      return;
    }

    const safeUrl = sanitizeHttpsUrl(entry.url, [ALLOWED_MEDIA_HOST]);
    if (!safeUrl || new URL(safeUrl).hostname !== ALLOWED_MEDIA_HOST) {
      res.status(403).send('Forbidden segment host');
      return;
    }

    const headers: Record<string, string> = { 'User-Agent': USER_AGENT };
    const rangeHeader = req.headers.range;
    if (typeof rangeHeader === 'string' && /^bytes=\d*-\d*$/.test(rangeHeader)) {
      headers.Range = rangeHeader;
    }

    try {
      const upstream = await fetchWithRetry(safeUrl, { headers }, 15000, 2);

      if (!upstream.ok) {
        res.status(upstream.status).send('Upstream segment unavailable');
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const contentRange = upstream.headers.get('content-range');
      const acceptRanges = upstream.headers.get('accept-ranges');

      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      res.setHeader('Cache-Control', 'private, max-age=600');

      const arrayBuf = await upstream.arrayBuffer();
      res.send(Buffer.from(arrayBuf));
    } catch (err) {
      console.error('Segment proxy error:', err);
      res.status(502).send('Segment stream error');
    }
  });

  const isProduction = process.env.NODE_ENV === 'production' || __filename.endsWith('.js');
  const distPath = path.resolve(__dirname, '../dist');
  const localDistPath = path.resolve(__dirname);

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const staticRoot = fs.existsSync(path.join(localDistPath, 'index.html'))
      ? localDistPath
      : distPath;
    app.use(express.static(staticRoot));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(staticRoot, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`slipp server running on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
