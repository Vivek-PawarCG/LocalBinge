import React, { useEffect, useState } from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Ionicons } from '@expo/vector-icons';
import { MobileMediaItem } from '../types';

interface PlayerModalProps {
  media: MobileMediaItem;
  onClose: (position: number, duration: number) => void;
}

export const PlayerModal: React.FC<PlayerModalProps> = ({ media, onClose }) => {
  const sourceUri = media.offline_uri || media.stream_url;
  const [pos, setPos] = useState(media.position || 0);
  const [dur, setDur] = useState(media.duration || 0);
  const [playerErr, setPlayerErr] = useState<string | null>(null);

  const player = useVideoPlayer(sourceUri, (p) => {
    p.loop = false;
    if (media.position > 5) {
      p.currentTime = media.position;
    }
    p.play();
  });

  useEffect(() => {
    const statusSub = player.addListener('statusChange', (ev) => {
      if (ev.status === 'error') {
        setPlayerErr(ev.error?.message || 'Playback failed (unsupported codec or unreachable stream).');
      }
    });
    const sub = setInterval(() => {
      try {
        if (Number.isFinite(player.currentTime)) setPos(player.currentTime);
        if (Number.isFinite(player.duration) && player.duration > 0) setDur(player.duration);
      } catch {
        // Ignore disposed player
      }
    }, 1000);
    return () => {
      statusSub.remove();
      clearInterval(sub);
    };
  }, [player]);

  const handleClose = () => {
    try {
      player.pause();
    } catch {
      // Ignore
    }
    onClose(pos, dur);
  };

  return (
    <Modal visible animationType="fade" supportedOrientations={['portrait', 'landscape']} onRequestClose={handleClose}>
      <View style={styles.container}>
        <View style={styles.topBar}>
          <TouchableOpacity onPress={handleClose} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={24} color="#fff" />
            <Text style={styles.title} numberOfLines={1}>
              {media.title}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={handleClose} style={styles.stopBtn}>
            <Text style={styles.stopText}>Stop</Text>
          </TouchableOpacity>
        </View>

        <VideoView
          style={styles.video}
          player={player}
          allowsPictureInPicture
          nativeControls
        />
        {playerErr ? (
          <View style={{ padding: 14, backgroundColor: '#7f1d1d' }}>
            <Text style={{ color: '#fff', fontSize: 13, textAlign: 'center' }}>{playerErr}</Text>
          </View>
        ) : null}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  topBar: {
    paddingTop: 42,
    paddingHorizontal: 16,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(0,0,0,0.85)',
  },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, marginRight: 12 },
  title: { color: '#fff', fontSize: 16, fontWeight: '700', flex: 1 },
  stopBtn: {
    backgroundColor: 'rgba(229,9,20,0.25)',
    borderColor: '#e50914',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  stopText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  video: { flex: 1, width: '100%' },
});
