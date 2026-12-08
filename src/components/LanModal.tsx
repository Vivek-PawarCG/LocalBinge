import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Smartphone, Tv, X } from 'lucide-react';
import { api } from '../api';

interface LanModalProps {
  onClose: () => void;
}

export const LanModal: React.FC<LanModalProps> = ({ onClose }) => {
  const [urls, setUrls] = useState<string[]>([]);
  const [selectedUrl, setSelectedUrl] = useState<string>('');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api.getLanInfo().then((info) => {
      setUrls(info.urls);
      if (info.urls.length > 0) {
        setSelectedUrl(info.urls[0]);
      }
    });
  }, []);

  useEffect(() => {
    if (!selectedUrl) return;
    QRCode.toDataURL(selectedUrl, {
      width: 210,
      margin: 2,
      color: { dark: '#000000', light: '#ffffff' },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [selectedUrl]);

  const handleCopy = async () => {
    if (!selectedUrl) return;
    try {
      await navigator.clipboard.writeText(selectedUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel narrow" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <Tv size={22} color="#e50914" />
          <Smartphone size={20} color="#e50914" />
          <h2 style={{ fontSize: 21, fontWeight: 700 }}>Watch on Phone, Tablet or TV</h2>
        </div>

        <p style={{ fontSize: 13, color: '#b3b3b3', marginBottom: 18, lineHeight: 1.5 }}>
          Open this link in any browser on your home Wi-Fi to stream your library with synced
          profiles, My List, and Continue Watching timestamps.
        </p>

        {urls.length === 0 ? (
          <p style={{ fontSize: 13, color: '#ff6b72' }}>
            No active Wi-Fi or Ethernet IPv4 address detected.
          </p>
        ) : (
          <>
            {qrDataUrl && (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'center',
                  marginBottom: 16,
                }}
              >
                <img
                  src={qrDataUrl}
                  alt="Scan to open LocalBinge"
                  style={{ borderRadius: 10, border: '4px solid white' }}
                />
              </div>
            )}

            {urls.length > 1 && (
              <div className="form-group">
                <label className="form-label">Network Interface</label>
                <select
                  className="form-select"
                  value={selectedUrl}
                  onChange={(e) => setSelectedUrl(e.target.value)}
                >
                  {urls.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                className="form-input"
                readOnly
                value={selectedUrl}
                onClick={(e) => e.currentTarget.select()}
              />
              <button className="icon-btn primary" onClick={handleCopy} style={{ flexShrink: 0 }}>
                {copied ? <Check size={15} /> : <Copy size={15} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
