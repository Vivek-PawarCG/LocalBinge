import React, { useState } from 'react';
import { Lock, Pencil, Plus, Trash2, X } from 'lucide-react';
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
  onUpdateProfile: (
    profileId: number,
    updates: { name?: string; avatar_color?: string; is_kids?: boolean; pin?: string | null }
  ) => Promise<void>;
  onDeleteProfile: (profileId: number) => Promise<void>;
}

const AVATAR_COLORS = ['#e50914', '#0071eb', '#46d369', '#f59e0b', '#8b5cf6', '#ec4899'];

export const ProfileGate: React.FC<ProfileGateProps> = ({
  profiles,
  onSelectProfile,
  onCreateProfile,
  onUpdateProfile,
  onDeleteProfile,
}) => {
  const [managing, setManaging] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState(AVATAR_COLORS[0]);
  const [isKids, setIsKids] = useState(false);
  const [pin, setPin] = useState('');

  const [editingProfile, setEditingProfile] = useState<Profile | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState(AVATAR_COLORS[0]);
  const [editIsKids, setEditIsKids] = useState(false);
  const [editCurrentPin, setEditCurrentPin] = useState('');
  const [editNewPin, setEditNewPin] = useState('');
  const [editRemovePin, setEditRemovePin] = useState(false);
  const [editError, setEditError] = useState('');

  const [pinPromptProfile, setPinPromptProfile] = useState<Profile | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState(false);

  const openEditProfile = (p: Profile) => {
    setEditingProfile(p);
    setEditName(p.name);
    setEditColor(p.avatar_color);
    setEditIsKids(p.is_kids === 1);
    setEditCurrentPin('');
    setEditNewPin('');
    setEditRemovePin(false);
    setEditError('');
  };

  const handleProfileClick = (p: Profile) => {
    if (managing) {
      openEditProfile(p);
      return;
    }
    if (p.pin) {
      setPinPromptProfile(p);
      setPinInput('');
      setPinError(false);
    } else {
      onSelectProfile(p);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProfile || !editName.trim()) return;
    setEditError('');
    if (editingProfile.pin && editCurrentPin !== editingProfile.pin) {
      setEditError('Enter the current 4-digit PIN to edit this profile.');
      return;
    }
    let nextPin: string | null | undefined = undefined;
    if (editRemovePin) {
      nextPin = null;
    } else if (editNewPin.trim().length > 0) {
      if (editNewPin.trim().length !== 4) {
        setEditError('PIN must be exactly 4 digits.');
        return;
      }
      nextPin = editNewPin.trim();
    }
    await onUpdateProfile(editingProfile.id, {
      name: editName.trim(),
      avatar_color: editColor,
      is_kids: editIsKids,
      ...(nextPin !== undefined ? { pin: nextPin } : {}),
    });
    setEditingProfile(null);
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
      {!managing && (
        <p style={{ margin: '-12px 0 24px', color: '#a1a1aa', fontSize: 13.5, textAlign: 'center', maxWidth: 420 }}>
          Your local library, Telegram channels, and My Cloud — all in one place.
        </p>
      )}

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
              {managing && (
                <button
                  className="profile-delete-btn"
                  style={{ right: profiles.length > 1 ? 42 : 8, background: 'rgba(0,0,0,0.75)' }}
                  title="Edit Profile & PIN"
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditProfile(p);
                  }}
                >
                  <Pencil size={14} />
                </button>
              )}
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

      {editingProfile && (
        <div className="modal-backdrop" onClick={() => setEditingProfile(null)}>
          <div className="modal-panel narrow" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close" onClick={() => setEditingProfile(null)}>
              <X size={18} />
            </button>
            <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 16 }}>
              Edit Profile — {editingProfile.name}
            </h2>
            {editError && (
              <p style={{ color: '#ff6b72', fontSize: 13, marginBottom: 12 }}>{editError}</p>
            )}
            <form onSubmit={handleSaveEdit}>
              <div className="form-group">
                <label className="form-label">Profile Name</label>
                <input
                  className="form-input"
                  autoFocus
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Avatar Color</label>
                <div style={{ display: 'flex', gap: 10 }}>
                  {AVATAR_COLORS.map((c) => (
                    <button
                      type="button"
                      key={c}
                      onClick={() => setEditColor(c)}
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 6,
                        background: c,
                        border: editColor === c ? '3px solid white' : '2px solid transparent',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                </div>
              </div>
              {editingProfile.pin && (
                <div className="form-group">
                  <label className="form-label">Current 4-Digit PIN (required)</label>
                  <input
                    className="form-input"
                    type="password"
                    maxLength={4}
                    required
                    placeholder="Enter current PIN"
                    value={editCurrentPin}
                    onChange={(e) => setEditCurrentPin(e.target.value.replace(/\D/g, ''))}
                  />
                </div>
              )}
              <div className="form-group">
                <label className="form-label">
                  {editingProfile.pin ? 'New 4-Digit PIN (optional)' : 'Add 4-Digit PIN (optional)'}
                </label>
                <input
                  className="form-input"
                  type="password"
                  maxLength={4}
                  disabled={editRemovePin}
                  placeholder={editingProfile.pin ? 'Leave blank to keep current PIN' : 'Enter 4-digit PIN'}
                  value={editNewPin}
                  onChange={(e) => setEditNewPin(e.target.value.replace(/\D/g, ''))}
                />
              </div>
              {editingProfile.pin && (
                <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <input
                    id="editRemovePin"
                    type="checkbox"
                    checked={editRemovePin}
                    onChange={(e) => {
                      setEditRemovePin(e.target.checked);
                      if (e.target.checked) setEditNewPin('');
                    }}
                  />
                  <label htmlFor="editRemovePin" style={{ fontSize: 13, cursor: 'pointer', color: '#fca5a5' }}>
                    Remove PIN protection from this profile
                  </label>
                </div>
              )}
              <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  id="editIsKids"
                  type="checkbox"
                  checked={editIsKids}
                  onChange={(e) => setEditIsKids(e.target.checked)}
                />
                <label htmlFor="editIsKids" style={{ fontSize: 14, cursor: 'pointer' }}>
                  Kids Profile (Anime &amp; Family-friendly filter)
                </label>
              </div>
              <button
                type="submit"
                className="icon-btn primary"
                style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
              >
                Save Changes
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
