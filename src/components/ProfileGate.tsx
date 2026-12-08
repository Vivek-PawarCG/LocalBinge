import React, { useState } from 'react';
import { Lock, Plus, Trash2, X } from 'lucide-react';
import { Profile } from '../types';

interface ProfileGateProps {
  profiles: Profile[];
  onSelectProfile: (profile: Profile) => void;
  onCreateProfile: (
    name: string,
    avatarColor: string,
    isKids: boolean,
    pin: string | null
  ) => Promise<void>;
  onDeleteProfile: (profileId: number) => Promise<void>;
}

const AVATAR_COLORS = ['#e50914', '#0071eb', '#46d369', '#f59e0b', '#8b5cf6', '#ec4899'];

export const ProfileGate: React.FC<ProfileGateProps> = ({
  profiles,
  onSelectProfile,
  onCreateProfile,
  onDeleteProfile,
}) => {
  const [managing, setManaging] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState(AVATAR_COLORS[0]);
  const [isKids, setIsKids] = useState(false);
  const [pin, setPin] = useState('');

  const [pinPromptProfile, setPinPromptProfile] = useState<Profile | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState(false);

  const handleProfileClick = (p: Profile) => {
    if (managing) return;
    if (p.pin) {
      setPinPromptProfile(p);
      setPinInput('');
      setPinError(false);
    } else {
      onSelectProfile(p);
    }
  };

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinPromptProfile) return;
    if (pinInput === pinPromptProfile.pin) {
      const target = pinPromptProfile;
      setPinPromptProfile(null);
      onSelectProfile(target);
    } else {
      setPinError(true);
      setPinInput('');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onCreateProfile(
      name.trim(),
      color,
      isKids,
      pin.trim().length === 4 ? pin.trim() : null
    );
    setName('');
    setPin('');
    setIsKids(false);
    setShowCreate(false);
  };

  return (
    <div className="profile-gate">
      <div className="profile-gate-logo">
        <span style={{ color: '#ffffff' }}>Local</span>
        <span style={{ color: '#e50914' }}>Binge</span>
      </div>
      <h1 className="profile-gate-title">
        {managing ? 'Manage Profiles' : "Who's watching?"}
      </h1>

      <div className="profile-grid">
        {profiles.map((p) => (
          <div key={p.id} className="profile-tile" onClick={() => handleProfileClick(p)}>
            <div className="profile-avatar" style={{ background: p.avatar_color }}>
              <span>{p.name.slice(0, 1).toUpperCase()}</span>
              {p.pin && (
                <div className="profile-pin-badge">
                  <Lock size={12} />
                </div>
              )}
              {p.is_kids === 1 && <div className="profile-kids-badge">KIDS</div>}
              {managing && profiles.length > 1 && (
                <button
                  className="profile-delete-btn"
                  title="Delete Profile"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteProfile(p.id);
                  }}
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
            <div className="profile-name">{p.name}</div>
          </div>
        ))}

        {profiles.length < 6 && (
          <div className="profile-tile" onClick={() => setShowCreate(true)}>
            <div className="profile-avatar add">
              <Plus size={42} color="#808080" />
            </div>
            <div className="profile-name">Add Profile</div>
          </div>
        )}
      </div>

      <button className="profile-manage-btn" onClick={() => setManaging((m) => !m)}>
        {managing ? 'Done' : 'Manage Profiles'}
      </button>

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal-panel narrow" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close" onClick={() => setShowCreate(false)}>
              <X size={18} />
            </button>
            <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 16 }}>Add Profile</h2>
            <form onSubmit={handleCreate}>
              <div className="form-group">
                <label className="form-label">Profile Name</label>
                <input
                  className="form-input"
                  autoFocus
                  required
                  placeholder="e.g. Vivek"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Avatar Color</label>
                <div style={{ display: 'flex', gap: 10 }}>
                  {AVATAR_COLORS.map((c) => (
                    <button
                      type="button"
                      key={c}
                      onClick={() => setColor(c)}
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 6,
                        background: c,
                        border: color === c ? '3px solid white' : '2px solid transparent',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Optional 4-Digit PIN</label>
                <input
                  className="form-input"
                  type="password"
                  maxLength={4}
                  pattern="\d{4}"
                  placeholder="Leave blank for no PIN"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                />
              </div>
              <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  id="isKids"
                  type="checkbox"
                  checked={isKids}
                  onChange={(e) => setIsKids(e.target.checked)}
                />
                <label htmlFor="isKids" style={{ fontSize: 14, cursor: 'pointer' }}>
                  Kids Profile (Anime &amp; Family-friendly filter)
                </label>
              </div>
              <button
                type="submit"
                className="icon-btn primary"
                style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
              >
                Create Profile
              </button>
            </form>
          </div>
        </div>
      )}

      {pinPromptProfile && (
        <div className="modal-backdrop" onClick={() => setPinPromptProfile(null)}>
          <div className="modal-panel narrow" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close" onClick={() => setPinPromptProfile(null)}>
              <X size={18} />
            </button>
            <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>
              Enter PIN for {pinPromptProfile.name}
            </h2>
            {pinError && (
              <p style={{ color: '#ff6b72', fontSize: 13, marginBottom: 10 }}>
                Incorrect PIN. Try again.
              </p>
            )}
            <form onSubmit={handlePinSubmit}>
              <div className="form-group">
                <input
                  className="form-input"
                  type="password"
                  autoFocus
                  maxLength={4}
                  placeholder="4-digit PIN"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                />
              </div>
              <button
                type="submit"
                className="icon-btn primary"
                style={{ width: '100%', justifyContent: 'center', padding: '10px 16px' }}
              >
                Unlock
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
