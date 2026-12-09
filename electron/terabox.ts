const TERABOX_HOSTS = ['terabox.com', '1024tera.com', 'teraboxapp.com', 'teraboxlink.com', 'mirrobox.com'];

export function isTeraBoxUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return TERABOX_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

export async function resolveTeraBoxShare(
  shareUrl: string
): Promise<{ title: string; streamUrl: string } | null> {
  if (!isTeraBoxUrl(shareUrl)) return null;
  const parsed = new URL(shareUrl);
  const shortUrl = parsed.searchParams.get('surl') || parsed.pathname.split('/s/')[1]?.split('/')[0];
  if (!shortUrl) return null;

  const listUrl = `https://${parsed.hostname}/api/shorturlinfo?app_id=250528&shorturl=${encodeURIComponent(
    shortUrl
  )}&root=1`;
  const res = await fetch(listUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) return null;

  const data = (await res.json()) as {
    errno?: number;
    list?: Array<{ server_filename?: string; dlink?: string; isdir?: number }>;
  };

  if (data.errno && data.errno !== 0) {
    throw new Error('TeraBox share link requires login or verification.');
  }

  const file = (data.list || []).find((f) => f.isdir !== 1 && f.dlink);
  if (!file?.dlink) return null;

  return {
    title: file.server_filename || 'TeraBox Video',
    streamUrl: file.dlink,
  };
}
