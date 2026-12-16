import React, { useState } from 'react';
import {
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { MobileMediaItem } from '../types';

interface DetailModalProps {
  media: MobileMediaItem;
  suggestions: MobileMediaItem[];
  onClose: () => void;
  onPlay: (item: MobileMediaItem) => void;
  onToggleMyList: (item: MobileMediaItem) => void;
  onDownloaded: (id: number, localUri: string) => void;
  onDelete?: (item: MobileMediaItem) => void;
  onSelectSuggestion: (item: MobileMediaItem) => void;
}

export const DetailModal: React.FC<DetailModalProps> = ({
  media,
  suggestions,
  onClose,
  onPlay,
  onToggleMyList,
  onDownloaded,
  onDelete,
  onSelectSuggestion,
}) => {
  const [downloadPct, setDownloadPct] = useState<number | null>(null);
  const [downloadErr, setDownloadErr] = useState<string | null>(null);

  const bg = media.backdrop_url || media.poster_url;
  const isOffline = Boolean(media.offline_uri);

  const handleDownload = async () => {
    const isTg = media.stream_url?.startsWith('tg://');
    if (!media.stream_url || (!isTg && !/^https?:\/\//i.test(media.stream_url))) {
      setDownloadErr('Only Telegram, HTTP/LAN, TeraBox, or Drive links can be downloaded.');
      return;
    }
    setDownloadErr(null);
    setDownloadPct(0);
    try {
      const safeName = media.title.replace(/[^a-z0-9._-]+/gi, '_');
      const dest = `${FileSystem.documentDirectory}${safeName}_${media.id}.mp4`;
      if (isTg) {
        const { downloadMobileTelegramVideo } = await import('../telegram');
        const localUri = await downloadMobileTelegramVideo(media.stream_url, dest, (pct) =>
          setDownloadPct(pct)
        );
        setDownloadPct(100);
        onDownloaded(media.id, localUri);
        return;
      }
      const resumable = FileSystem.createDownloadResumable(
        media.stream_url,
        dest,
        {},
        (prog) => {
          if (prog.totalBytesExpectedToWrite > 0) {
            setDownloadPct(
              Math.round((prog.totalBytesWritten / prog.totalBytesExpectedToWrite) * 100)
            );
          }
        }
      );
      const res = await resumable.downloadAsync();
      if (res?.uri) {
        setDownloadPct(100);
        onDownloaded(media.id, res.uri);
      }
    } catch (err) {
      setDownloadPct(null);
      setDownloadErr(err instanceof Error ? err.message : 'Download failed');
    }
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={styles.hero}>
          {bg ? (
            <Image source={{ uri: bg }} style={styles.heroImg} resizeMode="cover" />
          ) : (
            <View style={[styles.heroImg, { backgroundColor: '#1a1a1a' }]} />
          )}
          <LinearGradient colors={['transparent', 'rgba(10,10,10,0.75)', '#0a0a0a']} style={styles.grad} />
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Ionicons name="close" size={22} color="#fff" />
          </TouchableOpacity>
        </View>

        <View style={styles.body}>
          <Text style={styles.title}>{media.title}</Text>
          <Text style={styles.meta}>
            {[media.year, media.genres, isOffline ? 'Downloaded Offline' : 'Stream']
              .filter(Boolean)
              .join('  •  ')}
          </Text>

          <TouchableOpacity
            style={styles.playBtn}
            onPress={() => {
              onClose();
              onPlay(media);
            }}
          >
            <Ionicons name="play" size={20} color="#000" />
            <Text style={styles.playText}>
              {media.position > 5 ? 'Resume' : 'Play'}
            </Text>
          </TouchableOpacity>

          <View style={styles.actionRow}>
            <TouchableOpacity style={styles.actionBtn} onPress={() => onToggleMyList(media)}>
              <Ionicons
                name={media.in_my_list ? 'checkmark' : 'add'}
                size={22}
                color={media.in_my_list ? '#46d369' : '#fff'}
              />
              <Text style={styles.actionLabel}>My List</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.actionBtn}
              disabled={isOffline || (downloadPct !== null && downloadPct < 100)}
              onPress={handleDownload}
            >
              <Ionicons
                name={isOffline || downloadPct === 100 ? 'checkmark-circle' : 'download-outline'}
                size={22}
                color={isOffline || downloadPct === 100 ? '#46d369' : '#fff'}
              />
              <Text style={styles.actionLabel}>
                {isOffline || downloadPct === 100
                  ? 'Saved'
                  : downloadPct !== null
                  ? `${downloadPct}%`
                  : 'Download'}
              </Text>
            </TouchableOpacity>

            {onDelete && (
              <TouchableOpacity style={styles.actionBtn} onPress={() => onDelete(media)}>
                <Ionicons name="trash-outline" size={22} color="#f87171" />
                <Text style={[styles.actionLabel, { color: '#f87171' }]}>Remove</Text>
              </TouchableOpacity>
            )}
          </View>

          {downloadErr && <Text style={styles.errText}>{downloadErr}</Text>}

          {media.overview ? <Text style={styles.overview}>{media.overview}</Text> : null}

          {suggestions.length > 0 && (
            <View style={{ marginTop: 24 }}>
              <Text style={styles.sectionTitle}>More Like This</Text>
              <View style={styles.grid}>
                {suggestions.map((s) => (
                  <TouchableOpacity
                    key={s.id}
                    style={styles.gridCard}
                    onPress={() => onSelectSuggestion(s)}
                  >
                    {s.poster_url || s.backdrop_url ? (
                      <Image
                        source={{ uri: s.poster_url || s.backdrop_url || '' }}
                        style={styles.gridImg}
                        resizeMode="cover"
                      />
                    ) : (
                      <View style={[styles.gridImg, styles.placeholder]}>
                        <Text style={styles.placeholderText} numberOfLines={2}>
                          {s.title}
                        </Text>
                      </View>
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}
        </View>
      </ScrollView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0a0a0a' },
  hero: { height: 280, position: 'relative' },
  heroImg: { width: '100%', height: '100%' },
  grad: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 140 },
  closeBtn: {
    position: 'absolute',
    top: 44,
    right: 16,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { paddingHorizontal: 18 },
  title: { color: '#fff', fontSize: 26, fontWeight: '800', marginBottom: 6 },
  meta: { color: '#b3b3b3', fontSize: 13, marginBottom: 16 },
  playBtn: {
    backgroundColor: '#fff',
    borderRadius: 6,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 14,
  },
  playText: { color: '#000', fontSize: 15, fontWeight: '800' },
  actionRow: { flexDirection: 'row', gap: 28, marginBottom: 16, paddingHorizontal: 8 },
  actionBtn: { alignItems: 'center', gap: 4 },
  actionLabel: { color: '#d4d4d4', fontSize: 11.5 },
  errText: { color: '#ff6b72', fontSize: 12, marginBottom: 10 },
  overview: { color: '#d4d4d4', fontSize: 14, lineHeight: 20 },
  sectionTitle: { color: '#fff', fontSize: 17, fontWeight: '700', marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gridCard: { width: '31%', aspectRatio: 2 / 3, borderRadius: 6, overflow: 'hidden' },
  gridImg: { width: '100%', height: '100%' },
  placeholder: { backgroundColor: '#1f1f1f', alignItems: 'center', justifyContent: 'center', padding: 6 },
  placeholderText: { color: '#ccc', fontSize: 11, textAlign: 'center', fontWeight: '700' },
});
