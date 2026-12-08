import React, { useEffect, useState } from 'react';
import { List, LogOut, Plus, Send, Trash2, X } from 'lucide-react';
import { api } from '../api';
import { FolderCategory, TelegramChannel, TelegramDialogItem, TelegramStatus } from '../types';

interface TelegramModalProps {
  isScanning: boolean;
  onClose: () => void;
  onLibraryChanged: () => Promise<void>;
}

export const TelegramModal: React.FC<TelegramModalProps> = ({
  isScanning,
  onClose,
  onLibraryChanged,
}) => {
  const [status, setStatus] = useState<TelegramStatus>({
    hasCredentials: false,
    authorized: false,
  });
  const [channels, setChannels] = useState<TelegramChannel[]>([]);
  const [loading, setLoading] = useState(true);

  // Login state
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [phone, setPhone] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Channel add state
  const [channelInput, setChannelInput] = useState('');
  const [category, setCategory] = useState<FolderCategory>('auto');
  const [joinedDialogs, setJoinedDialogs] = useState<TelegramDialogItem[] | null>(null);
  const [loadingDialogs, setLoadingDialogs] = useState(false);
  const [dialogFilter, setDialogFilter] = useState('');

  const refresh = async () => {
    setLoading(true);
    try {
      const st = await api.tgStatus();
      setStatus(st);
      if (st.authorized) {
        setChannels(await api.tgGetChannels());
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setSubmitting(true);
    try {
      const res = await api.tgSendCode(Number(apiId.trim()), apiHash.trim(), phone.trim());
      if (res.ok) {
        setOtpSent(true);
      } else {
        setAuthError(res.error || 'Failed to send code');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setSubmitting(true);
    try {
      const res = await api.tgSignIn(code.trim(), password || undefined);
      if (res.ok) {
        setOtpSent(false);
        setCode('');
        setPassword('');
        setNeedsPassword(false);
        await refresh();
      } else if (res.needsPassword) {
        setNeedsPassword(true);
        setAuthError('Two-step verification enabled. Enter your Telegram 2FA password.');
      } else {
        setAuthError(res.error || 'Sign-in failed');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!channelInput.trim()) return;
    setSubmitting(true);
    setAuthError('');
    try {
      await api.tgAddChannel(channelInput.trim(), category);
      setChannelInput('');
      await refresh();
      await onLibraryChanged();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to scan channel');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel narrow" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <Send size={20} color="#2AABEE" />
          <h2 style={{ fontSize: 22, fontWeight: 700 }}>Telegram Channels</h2>
        </div>

        {loading ? (
          <p style={{ fontSize: 13, color: '#b3b3b3', padding: '16px 0' }}>
            Checking Telegram session...
          </p>
        ) : !status.authorized ? (
          <>
            <p style={{ fontSize: 13, color: '#b3b3b3', marginBottom: 16, lineHeight: 1.5 }}>
              Sign in once with your own Telegram account to scan and stream movies &amp; series
              from any public or joined channel. Get a free API ID &amp; Hash from{' '}
              <strong style={{ color: '#fff' }}>my.telegram.org</strong>.
            </p>

            {authError && (
              <p style={{ fontSize: 12.5, color: '#ff6b72', marginBottom: 12 }}>{authError}</p>
            )}

            {!otpSent ? (
              <form onSubmit={handleSendCode}>
                <div className="form-group">
                  <label className="form-label">API ID</label>
                  <input
                    className="form-input"
                    required
                    placeholder="e.g. 12345678"
                    value={apiId}
                    onChange={(e) => setApiId(e.target.value.replace(/\D/g, ''))}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">API Hash</label>
                  <input
                    className="form-input"
                    required
                    placeholder="32-character hex hash"
                    value={apiHash}
                    onChange={(e) => setApiHash(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Phone Number (with country code)</label>
                  <input
                    className="form-input"
                    required
                    placeholder="+919876543210"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
                <button
                  type="submit"
                  className="icon-btn primary"
                  style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
                  disabled={submitting}
                >
                  <Send size={15} />
                  <span>{submitting ? 'Sending OTP...' : 'Send Login Code'}</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleSignIn}>
                <div className="form-group">
                  <label className="form-label">Telegram OTP Code</label>
                  <input
                    className="form-input"
                    autoFocus
                    required
                    placeholder="12345"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </div>
                {needsPassword && (
                  <div className="form-group">
                    <label className="form-label">2FA Cloud Password</label>
                    <input
                      className="form-input"
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                )}
                <button
                  type="submit"
                  className="icon-btn primary"
                  style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
                  disabled={submitting}
                >
                  <span>{submitting ? 'Signing In...' : 'Verify & Sign In'}</span>
                </button>
              </form>
            )}
          </>
        ) : (
          <>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: '#222',
                padding: '10px 12px',
                borderRadius: 8,
                marginBottom: 16,
              }}
            >
              <span style={{ fontSize: 13 }}>
                Signed in as <strong>{status.user}</strong>
              </span>
              <button
                className="icon-btn"
                style={{ fontSize: 12, padding: '5px 10px' }}
                onClick={async () => {
                  await api.tgLogout();
                  await refresh();
                }}
              >
                <LogOut size={13} />
                <span>Sign Out</span>
              </button>
            </div>

            {authError && (
              <p style={{ fontSize: 12.5, color: '#ff6b72', marginBottom: 12 }}>{authError}</p>
            )}

            <form onSubmit={handleAddChannel}>
              <div className="form-group">
                <label className="form-label">Channel Link, @username, or &quot;me&quot; (Saved Messages)</label>
                <input
                  className="form-input"
                  required
                  placeholder="https://t.me/channelname or @channelname or me"
                  value={channelInput}
                  onChange={(e) => setChannelInput(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Content Type</label>
                <select
                  className="form-select"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as FolderCategory)}
                >
                  <option value="auto">Auto-Detect (Movies, Series &amp; Anime)</option>
                  <option value="movie">Movies Only</option>
                  <option value="series">TV Series</option>
                  <option value="anime">Anime</option>
                </select>
              </div>
              <button
                type="submit"
                className="icon-btn primary"
                style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
                disabled={submitting || isScanning}
              >
                <Plus size={16} />
                <span>{submitting ? 'Scanning Channel...' : 'Add & Scan Channel'}</span>
              </button>
            </form>

            <button
              type="button"
              className="icon-btn"
              style={{ width: '100%', justifyContent: 'center', marginTop: 8, padding: '9px 14px' }}
              disabled={loadingDialogs || submitting}
              onClick={async () => {
                if (joinedDialogs) {
                  setJoinedDialogs(null);
                  return;
                }
                setLoadingDialogs(true);
                try {
                  setJoinedDialogs(await api.tgListDialogs());
                } finally {
                  setLoadingDialogs(false);
                }
              }}
            >
              <List size={15} />
              <span>
                {loadingDialogs
                  ? 'Loading Joined Channels...'
                  : joinedDialogs
                  ? 'Hide Joined Channels'
                  : 'Browse My Joined Channels'}
              </span>
            </button>

            {joinedDialogs && (
              <div
                style={{
                  marginTop: 10,
                  background: '#1c1c1c',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: 8,
                  padding: 10,
                }}
              >
                <input
                  className="form-input"
                  style={{ marginBottom: 8, padding: '7px 10px', fontSize: 13 }}
                  placeholder="Filter joined channels..."
                  value={dialogFilter}
                  onChange={(e) => setDialogFilter(e.target.value)}
                />
                <div style={{ maxHeight: 190, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {joinedDialogs
                    .filter(
                      (d) =>
                        !dialogFilter.trim() ||
                        d.title.toLowerCase().includes(dialogFilter.trim().toLowerCase())
                    )
                    .map((d) => (
                      <div
                        key={d.id}
                        className="folder-item"
                        style={{ padding: '7px 10px', cursor: 'pointer' }}
                        onClick={async () => {
                          setSubmitting(true);
                          setAuthError('');
                          try {
                            await api.tgAddChannel(d.id, category);
                            setJoinedDialogs(null);
                            await refresh();
                            await onLibraryChanged();
                          } catch (err) {
                            setAuthError(
                              err instanceof Error ? err.message : 'Failed to scan channel'
                            );
                          } finally {
                            setSubmitting(false);
                          }
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>{d.title}</div>
                          <div style={{ fontSize: 11, color: '#9e9e9e' }}>
                            {d.username ? `@${d.username}` : d.id === 'me' ? 'Saved Messages' : `Private (${d.id})`}
                          </div>
                        </div>
                        <span style={{ fontSize: 11, color: '#46d369', fontWeight: 700 }}>
                          + Scan
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            )}

            <div style={{ marginTop: 20 }}>
              <div className="form-label">Connected Channels ({channels.length})</div>
              {channels.length === 0 ? (
                <p style={{ fontSize: 13, color: '#777', marginTop: 6 }}>
                  No channels added yet.
                </p>
              ) : (
                <div className="folder-list">
                  {channels.map((ch) => (
                    <div key={ch.id} className="folder-item">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{ch.title}</div>
                        <div style={{ fontSize: 11, color: '#b3b3b3' }}>
                          @{ch.channel} • {ch.category.toUpperCase()}
                        </div>
                      </div>
                      <button
                        className="icon-btn"
                        onClick={async () => {
                          await api.tgRemoveChannel(ch.id, ch.channel);
                          await refresh();
                          await onLibraryChanged();
                        }}
                        title="Remove channel"
                      >
                        <Trash2 size={14} color="#ff6b72" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
