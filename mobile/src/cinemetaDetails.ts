export interface MobileCastMember {
  name: string;
  character?: string;
  photo?: string | null;
}

export interface MobileEpisodeMeta {
  season: number;
  episode: number;
  name?: string;
  overview?: string;
  thumbnail?: string;
}

export interface MobileRichDetails {
  imdbId?: string;
  director?: string;
  rating?: string;
  certification?: string;
  genres?: string[];
  overview?: string;
  cast: MobileCastMember[];
  episodes: MobileEpisodeMeta[];
}

const cache = new Map<string, MobileRichDetails | null>();

export async function fetchRichMobileDetails(
  kind: 'movie' | 'series',
  title: string,
  year?: number | null
): Promise<MobileRichDetails | null> {
  const clean = title.replace(/\s*\(\d{4}\)\s*$/, '').trim();
  if (!clean) return null;
  const key = `${kind}::${clean.toLowerCase()}::${year ?? ''}`;
  if (cache.has(key)) return cache.get(key) ?? null;

  try {
    const searchUrl = `https://v3-cinemeta.strem.io/catalog/${kind}/top/search=${encodeURIComponent(clean)}.json`;
    const searchRes = await fetch(searchUrl);
    if (!searchRes.ok) {
      cache.set(key, null);
      return null;
    }
    const searchJson = (await searchRes.json()) as {
      metas?: Array<{ id?: string; name?: string; releaseInfo?: string }>;
    };
    const metas = searchJson.metas || [];
    if (metas.length === 0) {
      cache.set(key, null);
      return null;
    }
    const match =
      (year ? metas.find((m) => String(m.releaseInfo || '').includes(String(year))) : undefined) ||
      metas[0];
    const imdbId = match?.id;
    if (!imdbId) {
      cache.set(key, null);
      return null;
    }

    const metaRes = await fetch(
      `https://v3-cinemeta.strem.io/meta/${kind}/${encodeURIComponent(imdbId)}.json`
    );
    if (!metaRes.ok) {
      cache.set(key, null);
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
      cache.set(key, null);
      return null;
    }

    let cast: MobileCastMember[] =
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
        const tvRes = await fetch(
          `https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`
        );
        if (tvRes.ok) {
          const show = (await tvRes.json()) as { id?: number };
          if (show.id) {
            const castRes = await fetch(`https://api.tvmaze.com/shows/${show.id}/cast`);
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
        // ignore
      }
    }

    const missing = cast.filter((c) => !c.photo).slice(0, 8);
    if (missing.length > 0) {
      await Promise.all(
        missing.map(async (member) => {
          try {
            const res = await fetch(
              `https://api.tvmaze.com/search/people?q=${encodeURIComponent(member.name)}`
            );
            if (!res.ok) return;
            const results = (await res.json()) as Array<{
              person?: { name?: string; image?: { medium?: string; original?: string } };
            }>;
            if (!Array.isArray(results) || results.length === 0) return;
            const lower = member.name.toLowerCase().trim();
            const exact = results.find(
              (r) =>
                r.person?.name?.toLowerCase().trim() === lower &&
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
            // ignore
          }
        })
      );
    }

    const episodes: MobileEpisodeMeta[] = Array.isArray(m.videos)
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

    const result: MobileRichDetails = {
      imdbId,
      director: Array.isArray(m.director) ? m.director.join(', ') : undefined,
      rating: m.imdbRating,
      certification: m.certification || m.ageRating || m.rated || undefined,
      genres: m.genres,
      overview: m.description,
      cast,
      episodes,
    };
    cache.set(key, result);
    return result;
  } catch {
    cache.set(key, null);
    return null;
  }
}
