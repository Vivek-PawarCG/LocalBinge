import React, { useEffect, useState } from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as ScreenOrientation from 'expo-screen-orientation';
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
      ScreenOrientation.unlockAsync().catch(() => {});
    };
  }, [player]);

  const handleClose = () => {
    let finalPos = pos;
    let finalDur = dur;
    try {
      if (Number.isFinite(player.currentTime)) finalPos = player.currentTime;
      if (Number.isFinite(player.duration) && player.duration > 0) finalDur = player.duration;
      player.pause();
    } catch {
      // Ignore
    }
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
      .then(() => ScreenOrientation.unlockAsync())
      .catch(() => {});
    onClose(finalPos, finalDur);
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
          onFullscreenEnter={() => {
            ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
          }}
          onFullscreenExit={() => {
            ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
              .then(() => ScreenOrientation.unlockAsync())
              .catch(() => {});
          }}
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 44,
    paddingHorizontal: 14,
    paddingBottom: 10,
    backgroundColor: 'rgba(0,0,0,0.8)',
  },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  title: { color: '#fff', fontSize: 16, fontWeight: '600', flex: 1 },
  stopBtn: { backgroundColor: '#e50914', paddingHorizontal: 14, paddingVertical: 6, borderRadius: 6 },
  stopText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  video: { flex: 1, width: '100%' },
});
