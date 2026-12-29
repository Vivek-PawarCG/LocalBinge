export interface RichCastMember {
  name: string;
  character?: string;
  photo?: string | null;
}

export interface RichEpisodeMeta {
  season: number;
  episode: number;
  name?: string;
  overview?: string;
  thumbnail?: string;
}

export interface RichTitleDetails {
  imdbId?: string;
  director?: string;
  rating?: string;
  certification?: string;
  genres?: string[];
  overview?: string;
  cast: RichCastMember[];
  episodes: RichEpisodeMeta[];
}

const detailsCache = new Map<string, RichTitleDetails | null>();

export async function fetchRichTitleDetails(
  kind: 'movie' | 'series',
  title: string,
  year?: number | null
): Promise<RichTitleDetails | null> {
  const clean = title.replace(/\s*\(\d{4}\)\s*$/, '').trim();
  if (!clean) return null;
  const cacheKey = `${kind}::${clean.toLowerCase()}::${year ?? ''}`;
  if (detailsCache.has(cacheKey)) {
    return detailsCache.get(cacheKey) ?? null;
  }

  try {
    const type = kind === 'movie' ? 'movie' : 'series';
    const searchUrl = `https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(clean)}.json`;
    const searchRes = await fetch(searchUrl, { signal: AbortSignal.timeout(5000) });
    if (!searchRes.ok) {
      detailsCache.set(cacheKey, null);
      return null;
    }
    const searchJson = (await searchRes.json()) as {
      metas?: Array<{ id?: string; name?: string; releaseInfo?: string }>;
    };
    const metas = searchJson.metas || [];
    if (metas.length === 0) {
      detailsCache.set(cacheKey, null);
      return null;
    }
    const match =
      (year
        ? metas.find((m) => String(m.releaseInfo || '').includes(String(year)))
        : undefined) || metas[0];
    const imdbId = match?.id;
    if (!imdbId) {
      detailsCache.set(cacheKey, null);
      return null;
    }

    const metaUrl = `https://v3-cinemeta.strem.io/meta/${type}/${encodeURIComponent(imdbId)}.json`;
    const metaRes = await fetch(metaUrl, { signal: AbortSignal.timeout(5000) });
    if (!metaRes.ok) {
      detailsCache.set(cacheKey, null);
      return null;
    }
    const metaJson = (await metaRes.json()) as {
      meta?: {
        description?: string;
        imdbRating?: string;
        certification?: string;
        ageRating?: string;
        rated?: string;
        genres?: string[];
        director?: string[];
        cast?: string[];
        credits_cast?: Array<{ name?: string; character?: string; profile_path?: string }>;
        videos?: Array<{
          season?: number;
          episode?: number;
          number?: number;
          name?: string;
          title?: string;
          overview?: string;
          thumbnail?: string;
        }>;
      };
    };
    const m = metaJson.meta;
    if (!m) {
      detailsCache.set(cacheKey, null);
      return null;
    }

    let cast: RichCastMember[] =
      Array.isArray(m.credits_cast) && m.credits_cast.length > 0
        ? m.credits_cast
            .filter((c) => c.name)
            .slice(0, 12)
            .map((c) => ({
              name: c.name!,
              character: c.character,
              photo: c.profile_path
                ? c.profile_path.startsWith('http')
                  ? c.profile_path
                  : `https://image.tmdb.org/t/p/w185${c.profile_path}`
                : null,
            }))
        : Array.isArray(m.cast)
        ? m.cast.slice(0, 12).map((name) => ({ name }))
        : [];

    if (kind === 'series' && imdbId && cast.every((c) => !c.photo)) {
      try {
        const tvMazeShowRes = await fetch(
          `https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`,
          { signal: AbortSignal.timeout(4000) }
        );
        if (tvMazeShowRes.ok) {
          const show = (await tvMazeShowRes.json()) as { id?: number };
          if (show.id) {
            const castRes = await fetch(`https://api.tvmaze.com/shows/${show.id}/cast`, {
              signal: AbortSignal.timeout(4000),
            });
            if (castRes.ok) {
              const tvCast = (await castRes.json()) as Array<{
                person?: { name?: string; image?: { medium?: string; original?: string } };
                character?: { name?: string };
              }>;
              if (Array.isArray(tvCast) && tvCast.length > 0) {
                cast = tvCast
                  .filter((c) => c.person?.name)
                  .slice(0, 12)
                  .map((c) => ({
                    name: c.person!.name!,
                    character: c.character?.name,
                    photo: c.person?.image?.medium || c.person?.image?.original || null,
                  }));
              }
            }
          }
        }
      } catch {
        // keep Cinemeta cast names
      }
    }

    // Hydrate missing actor headshots (especially for movies where Cinemeta only gives names)
    const missingPhotos = cast.filter((c) => !c.photo).slice(0, 8);
    if (missingPhotos.length > 0) {
      await Promise.all(
        missingPhotos.map(async (member) => {
          try {
            const res = await fetch(
              `https://api.tvmaze.com/search/people?q=${encodeURIComponent(member.name)}`,
              { signal: AbortSignal.timeout(4000) }
            );
            if (!res.ok) return;
            const results = (await res.json()) as Array<{
              person?: { name?: string; image?: { medium?: string; original?: string } };
            }>;
            if (!Array.isArray(results) || results.length === 0) return;
            const lowerName = member.name.toLowerCase().trim();
            const exact = results.find(
              (r) =>
                r.person?.name?.toLowerCase().trim() === lowerName &&
                (r.person?.image?.medium || r.person?.image?.original)
            );
            const fallback = results.find(
              (r) => r.person?.image?.medium || r.person?.image?.original
            );
            const chosen = exact || fallback;
            if (chosen?.person?.image) {
              member.photo = chosen.person.image.medium || chosen.person.image.original || null;
            }
          } catch {
            // ignore per-actor lookup failure
          }
        })
      );
    }

    const episodes: RichEpisodeMeta[] = Array.isArray(m.videos)
      ? m.videos
          .filter((v) => v.season != null && (v.episode != null || v.number != null))
          .map((v) => ({
            season: Number(v.season),
            episode: Number(v.episode ?? v.number),
            name: v.name || v.title,
            overview: v.overview,
            thumbnail: v.thumbnail,
          }))
      : [];

    const result: RichTitleDetails = {
      imdbId,
      director: Array.isArray(m.director) ? m.director.join(', ') : undefined,
      rating: m.imdbRating,
      certification: m.certification || m.ageRating || m.rated || undefined,
      genres: m.genres,
      overview: m.description,
      cast,
      episodes,
    };
    detailsCache.set(cacheKey, result);
    return result;
  } catch {
    detailsCache.set(cacheKey, null);
    return null;
  }
}
