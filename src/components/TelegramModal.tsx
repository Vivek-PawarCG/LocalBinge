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
      <div
        className={`modal-panel ${status.authorized ? '' : 'narrow'}`}
        style={status.authorized ? { maxWidth: 860, width: 'min(94vw, 860px)', padding: 24 } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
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

            <form
              onSubmit={handleAddChannel}
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1.8fr) minmax(150px, 1fr) auto',
                gap: 8,
                alignItems: 'center',
                marginBottom: 14,
              }}
            >
              <input
                className="form-input"
                required
                placeholder="https://t.me/channelname or @username or me"
                value={channelInput}
                onChange={(e) => setChannelInput(e.target.value)}
              />
              <select
                className="form-select"
                value={category}
                onChange={(e) => setCategory(e.target.value as FolderCategory)}
              >
                <option value="auto">Auto-Detect</option>
                <option value="movie">Movies Only</option>
                <option value="series">TV Series</option>
                <option value="anime">Anime</option>
              </select>
              <button
                type="submit"
                className="icon-btn primary"
                style={{ justifyContent: 'center', padding: '10px 16px', whiteSpace: 'nowrap' }}
                disabled={submitting || isScanning}
              >
                <Plus size={16} />
                <span>{submitting ? 'Scanning...' : 'Add & Scan'}</span>
              </button>
            </form>

            <div style={{ marginBottom: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <div className="form-label" style={{ marginBottom: 0 }}>
                  Connected Channels ({channels.length})
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ padding: '6px 12px', fontSize: 12 }}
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
                  <List size={14} />
                  <span>
                    {loadingDialogs
                      ? 'Loading...'
                      : joinedDialogs
                      ? 'Hide Joined Channels'
                      : 'Browse Joined Channels'}
                  </span>
                </button>
              </div>

              {channels.length === 0 ? (
                <p style={{ fontSize: 13, color: '#777' }}>No channels added yet.</p>
              ) : (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
                    gap: 10,
                  }}
                >
                  {channels.map((ch) => (
                    <div
                      key={ch.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '10px 12px',
                        borderRadius: 10,
                        background: 'rgba(255,255,255,0.05)',
                        border: '1px solid rgba(255,255,255,0.1)',
                      }}
                    >
                      <div
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: '50%',
                          background: 'rgba(42,171,238,0.2)',
                          color: '#2AABEE',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontWeight: 800,
                          fontSize: 13,
                          flexShrink: 0,
                        }}
                      >
                        {ch.title.slice(0, 2).toUpperCase()}
                      </div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {ch.title}
                        </div>
                        <div style={{ fontSize: 11, color: '#9e9e9e', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {ch.channel} • {ch.category.toUpperCase()}
                        </div>
                      </div>
                      <button
                        className="icon-btn"
                        style={{ padding: 6 }}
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

            {joinedDialogs && (
              <div
                style={{
                  background: '#181818',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: 10,
                  padding: 12,
                }}
              >
                <input
                  className="form-input"
                  style={{ marginBottom: 10, padding: '8px 12px', fontSize: 13 }}
                  placeholder="Filter joined channels..."
                  value={dialogFilter}
                  onChange={(e) => setDialogFilter(e.target.value)}
                />
                <div
                  style={{
                    maxHeight: 240,
                    overflowY: 'auto',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                    gap: 8,
                  }}
                >
                  {joinedDialogs
                    .filter(
                      (d) =>
                        !dialogFilter.trim() ||
                        d.title.toLowerCase().includes(dialogFilter.trim().toLowerCase())
                    )
                    .map((d) => {
                      const alreadyAdded = channels.some(
                        (c) => c.channel === d.id || (d.username && c.channel === d.username)
                      );
                      return (
                        <div
                          key={d.id}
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
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            padding: '9px 10px',
                            borderRadius: 8,
                            background: alreadyAdded ? 'rgba(70,211,105,0.08)' : 'rgba(255,255,255,0.04)',
                            border: `1px solid ${alreadyAdded ? 'rgba(70,211,105,0.35)' : 'rgba(255,255,255,0.08)'}`,
                            cursor: 'pointer',
                          }}
                        >
                          <div
                            style={{
                              width: 30,
                              height: 30,
                              borderRadius: '50%',
                              background: 'rgba(255,255,255,0.08)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 11,
                              fontWeight: 700,
                              flexShrink: 0,
                            }}
                          >
                            {d.title.slice(0, 2).toUpperCase()}
                          </div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {d.title}
                            </div>
                            <div style={{ fontSize: 10.5, color: '#9e9e9e', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {d.username ? `@${d.username}` : d.id === 'me' ? 'Saved Messages' : `Private (${d.id})`}
                            </div>
                          </div>
                          <span style={{ fontSize: 11, color: '#46d369', fontWeight: 700, flexShrink: 0 }}>
                            {alreadyAdded ? 'Rescan' : '+ Scan'}
                          </span>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
