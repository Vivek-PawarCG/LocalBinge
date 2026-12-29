import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  AppState,
  FlatList,
  Image,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { deleteMobileMediaIds, getSetting, setSetting, updateMobileCategory } from '../storage';
import { MobileMediaItem } from '../types';

interface PrivateVaultModalProps {
  visible: boolean;
  profileId: string;
  profileName: string;
  items: MobileMediaItem[];
  onClose: () => void;
  onPlayMedia: (item: MobileMediaItem) => void;
  onLibraryChanged: () => Promise<void>;
}

export const PrivateVaultModal: React.FC<PrivateVaultModalProps> = ({
  visible,
  profileId,
  profileName,
  items,
  onClose,
  onPlayMedia,
  onLibraryChanged,
}) => {
  const [savedPin, setSavedPin] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [newPin, setNewPin] = useState('');
  const [showPinSetup, setShowPinSetup] = useState(false);
  const [query, setQuery] = useState('');

  const loadPin = useCallback(async () => {
    const p = (await getSetting(`private_pin_p${profileId}`)) || '';
    setSavedPin(p);
  }, [profileId]);

  useEffect(() => {
    if (!visible) {
      setUnlocked(false);
      setPinInput('');
      setPinError('');
      setShowPinSetup(false);
    } else {
      void loadPin();
    }
  }, [visible, loadPin]);

  useEffect(() => {
    setUnlocked(false);
    setPinInput('');
    setPinError('');
  }, [profileId]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        setUnlocked(false);
        setPinInput('');
      }
    });
    return () => sub.remove();
  }, []);

  const handleSavePin = async (pinToSave: string) => {
    const clean = pinToSave.trim();
    if (!/^\d{4,6}$/.test(clean)) {
      Alert.alert('Invalid PIN', 'Enter a 4 to 6 digit PIN.');
      return;
    }
    await setSetting(`private_pin_p${profileId}`, clean);
    setSavedPin(clean);
    setNewPin('');
    setShowPinSetup(false);
    setUnlocked(true);
  };

  const handleUnlock = () => {
    if (pinInput === savedPin) {
      setPinError('');
      setPinInput('');
      setUnlocked(true);
    } else {
      setPinError('Incorrect PIN.');
      setPinInput('');
    }
  };

  const filtered = items.filter(
    (it) => !query.trim() || it.title.toLowerCase().includes(query.trim().toLowerCase())
  );

  const needsSetup = !savedPin;
  const needsUnlock = Boolean(savedPin) && !unlocked;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.iconBtn} onPress={onClose}>
            <Ionicons name="close" size={22} color="#fff" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Private Vault</Text>
            <Text style={styles.sub}>
              {needsUnlock || needsSetup ? `Locked • ${profileName}` : `${filtered.length} private items`}
            </Text>
          </View>
          {unlocked && (
            <TouchableOpacity style={styles.iconBtn} onPress={() => setShowPinSetup((v) => !v)}>
              <Ionicons name="key-outline" size={20} color="#46d369" />
            </TouchableOpacity>
          )}
        </View>

        {needsSetup ? (
          <View style={styles.gate}>
            <Ionicons name="shield-checkmark" size={46} color="#e50914" />
            <Text style={styles.gateTitle}>Create Private Vault PIN</Text>
            <Text style={styles.gateSub}>
              Set a 4–6 digit PIN for {profileName}. Items moved to Private are hidden from Home, Continue Watching, and Search.
            </Text>
            <TextInput
              style={styles.pinInput}
              keyboardType="number-pad"
              maxLength={6}
              secureTextEntry
              placeholder="4–6 digit PIN"
              placeholderTextColor="#6b7280"
              value={newPin}
              onChangeText={(t) => setNewPin(t.replace(/\D/g, ''))}
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={() => void handleSavePin(newPin)}>
              <Text style={styles.primaryBtnText}>Create PIN &amp; Open</Text>
            </TouchableOpacity>
          </View>
        ) : needsUnlock ? (
          <View style={styles.gate}>
            <Ionicons name="lock-closed" size={46} color="#e50914" />
            <Text style={styles.gateTitle}>Private Vault Locked</Text>
            <Text style={styles.gateSub}>Enter your PIN for {profileName} to view private media.</Text>
            {pinError ? <Text style={{ color: '#ef4444', fontSize: 13 }}>{pinError}</Text> : null}
            <TextInput
              style={styles.pinInput}
              keyboardType="number-pad"
              maxLength={6}
              secureTextEntry
              placeholder="PIN"
              placeholderTextColor="#6b7280"
              value={pinInput}
              onChangeText={(t) => setPinInput(t.replace(/\D/g, ''))}
              onSubmitEditing={handleUnlock}
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={handleUnlock}>
              <Text style={styles.primaryBtnText}>Unlock Private Vault</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={{ flex: 1 }}>
            {showPinSetup && (
              <View style={styles.pinChangeBox}>
                <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>Change Private PIN</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    style={[styles.searchInput, { flex: 1, backgroundColor: '#1f1f1f', borderRadius: 8, paddingHorizontal: 10 }]}
                    keyboardType="number-pad"
                    maxLength={6}
                    secureTextEntry
                    placeholder="New 4–6 digit PIN"
                    placeholderTextColor="#6b7280"
                    value={newPin}
                    onChangeText={(t) => setNewPin(t.replace(/\D/g, ''))}
                  />
                  <TouchableOpacity style={styles.smallBtn} onPress={() => void handleSavePin(newPin)}>
                    <Text style={styles.primaryBtnText}>Save</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            <View style={styles.searchBar}>
              <Ionicons name="search" size={16} color="#9ca3af" />
              <TextInput
                style={styles.searchInput}
                placeholder="Search Private Vault..."
                placeholderTextColor="#6b7280"
                value={query}
                onChangeText={setQuery}
              />
            </View>

            <FlatList
              data={filtered}
              keyExtractor={(it) => String(it.id)}
              contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: 40 }}
              ListEmptyComponent={
                <Text style={{ color: '#6b7280', textAlign: 'center', marginTop: 40 }}>
                  No private items yet. Move any movie or series to Private from its detail page.
                </Text>
              }
              renderItem={({ item }) => (
                <View style={styles.card}>
                  <TouchableOpacity
                    style={{ flexDirection: 'row', flex: 1, gap: 12, alignItems: 'center' }}
                    onPress={() => onPlayMedia(item)}
                  >
                    {item.poster_url || item.backdrop_url ? (
                      <Image
                        source={{ uri: (item.poster_url || item.backdrop_url)! }}
                        style={styles.thumb}
                      />
                    ) : (
                      <View style={[styles.thumb, { alignItems: 'center', justifyContent: 'center' }]}>
                        <Ionicons name="lock-closed" size={20} color="#e50914" />
                      </View>
                    )}
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cardTitle} numberOfLines={2}>
                        {item.title}
                      </Text>
                      <Text style={{ color: '#9ca3af', fontSize: 12 }}>
                        {item.media_type === 'episode' ? 'Series Episode' : 'Private Video'}
                      </Text>
                    </View>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.iconBtn}
                    onPress={() => {
                      Alert.alert('Private Item', item.title, [
                        {
                          text: 'Move to Movies',
                          onPress: async () => {
                            await updateMobileCategory([item.id], 'movie');
                            await onLibraryChanged();
                          },
                        },
                        {
                          text: 'Move to Series',
                          onPress: async () => {
                            await updateMobileCategory([item.id], 'series');
                            await onLibraryChanged();
                          },
                        },
                        {
                          text: 'Delete',
                          style: 'destructive',
                          onPress: async () => {
                            await deleteMobileMediaIds([item.id]);
                            await onLibraryChanged();
                          },
                        },
                        { text: 'Cancel', style: 'cancel' },
                      ]);
                    }}
                  >
                    <Ionicons name="ellipsis-vertical" size={18} color="#d4d4d8" />
                  </TouchableOpacity>
                </View>
              )}
            />
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0a0a0a' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: '#fff', fontSize: 18, fontWeight: '800' },
  sub: { color: '#9ca3af', fontSize: 12 },
  gate: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12 },
  gateTitle: { color: '#fff', fontSize: 22, fontWeight: '800' },
  gateSub: { color: '#9ca3af', fontSize: 13, textAlign: 'center' },
  pinInput: {
    width: 180,
    backgroundColor: '#161616',
    color: '#fff',
    borderRadius: 10,
    padding: 12,
    fontSize: 20,
    textAlign: 'center',
    letterSpacing: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  primaryBtn: {
    backgroundColor: '#e50914',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 10,
  },
  smallBtn: {
    backgroundColor: '#e50914',
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 8,
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 13.5 },
  pinChangeBox: {
    margin: 14,
    padding: 12,
    borderRadius: 10,
    backgroundColor: '#141414',
    gap: 8,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    margin: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#161616',
  },
  searchInput: { flex: 1, color: '#fff', fontSize: 14, paddingVertical: 2 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  thumb: { width: 104, height: 62, borderRadius: 6, backgroundColor: '#1f1f1f' },
  cardTitle: { color: '#fff', fontSize: 14, fontWeight: '700' },
});
