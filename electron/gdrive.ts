const VIDEO_EXTS = ['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v', '.ts', '.flv'];

export interface DriveFolderFile {
  id: string;
  name: string;
  fileUrl: string;
}

export function extractGoogleDriveFolderId(rawUrl: string): string | null {
  const m = rawUrl.match(/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?)?folders\/([a-zA-Z0-9_-]+)/i);
  return m ? m[1] : null;
}

function isVideoFile(name: string): boolean {
  const lower = name.toLowerCase();
  return VIDEO_EXTS.some((ext) => lower.endsWith(ext));
}

function decodeHtml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

export async function listGoogleDriveFolderVideos(folderUrl: string): Promise<DriveFolderFile[]> {
  const folderId = extractGoogleDriveFolderId(folderUrl);
  if (!folderId) throw new Error('Invalid Google Drive folder URL.');

  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  };

  const results: DriveFolderFile[] = [];
  const seenIds = new Set<string>();

  // 1. Parse Google Drive's public embedded folder view
  try {
    const embedRes = await fetch(`https://drive.google.com/embeddedfolderview?id=${folderId}#list`, {
      headers,
      signal: AbortSignal.timeout(12000),
    });
    if (embedRes.ok) {
      const html = await embedRes.text();
      const entryRe =
        /id="entry-([a-zA-Z0-9_-]+)"[\s\S]*?<div class="flip-entry-title">([^<]+)<\/div>/gi;
      let match: RegExpExecArray | null;
      while ((match = entryRe.exec(html)) !== null) {
        const id = match[1];
        const name = decodeHtml(match[2]);
        if (id && name && isVideoFile(name) && !seenIds.has(id)) {
          seenIds.add(id);
          results.push({
            id,
            name,
            fileUrl: `https://drive.google.com/file/d/${id}/view`,
          });
        }
      }

      // Alternate anchor pattern in embeddedfolderview
      if (results.length === 0) {
        const linkRe =
          /href="https:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)\/[^"]*"[^>]*>[\s\S]*?class="flip-entry-title">([^<]+)<\/div>/gi;
        while ((match = linkRe.exec(html)) !== null) {
          const id = match[1];
          const name = decodeHtml(match[2]);
          if (id && name && isVideoFile(name) && !seenIds.has(id)) {
            seenIds.add(id);
            results.push({
              id,
              name,
              fileUrl: `https://drive.google.com/file/d/${id}/view`,
            });
          }
        }
      }
    }
  } catch {
    // Try fallback below
  }

  // 2. Fallback: parse /drive/folders/:id JSON-encoded tuples ["ID",["PARENT"],"NAME","video/..."]
  if (results.length === 0) {
    try {
      const pageRes = await fetch(`https://drive.google.com/drive/folders/${folderId}`, {
        headers,
        signal: AbortSignal.timeout(12000),
      });
      if (pageRes.ok) {
        const html = await pageRes.text();
        const tupleRe =
          /\["([a-zA-Z0-9_-]{20,})",\s*\["[a-zA-Z0-9_-]+"\],\s*"([^"]+\.(?:mp4|mkv|avi|mov|webm|m4v|ts|flv))"/gi;
        let match: RegExpExecArray | null;
        while ((match = tupleRe.exec(html)) !== null) {
          const id = match[1];
          const name = match[2].replace(/\\u0026/g, '&').replace(/\\"/g, '"').trim();
          if (id && name && !seenIds.has(id)) {
            seenIds.add(id);
            results.push({
              id,
              name,
              fileUrl: `https://drive.google.com/file/d/${id}/view`,
            });
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  if (results.length === 0) {
    throw new Error(
      'No video files found in this Google Drive folder. Make sure the folder is shared as "Anyone with the link".'
    );
  }

  return results;
}
