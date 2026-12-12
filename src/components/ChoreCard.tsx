import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  SharedValue,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { Chore, ChoreStatus } from '../types';
import { colors, fonts, radii } from '../theme';
import { choreIcon } from '../utils/choreIcon';

const STATUS_CONFIG: Record<ChoreStatus, { background: string; text: string; label: string }> = {
  pending: { background: colors.track, text: colors.inkMuted, label: 'To do' },
  in_progress: { background: colors.primarySoft, text: colors.primaryDark, label: 'In progress' },
  submitted: { background: colors.pointsSofter, text: colors.pointsInk, label: 'Waiting for OK' },
  redo: { background: colors.redoSoft, text: colors.redo, label: 'Try again' },
  approved: { background: colors.doneSoft, text: colors.done, label: 'Done' },
  missed: { background: colors.track, text: colors.inkFaint, label: 'Missed' },
  declined: { background: colors.track, text: colors.inkFaint, label: 'Not this time' },
};

const formatDate = (date: Date) =>
  date.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

interface ChoreCardProps {
  chore: Chore;
  onPress: () => void;
  onCelebrationComplete?: () => void;
}

const PARTICLES = [
  { angle: -90, distance: 26, size: 6, color: '#22C55E' },
  { angle: -40, distance: 22, size: 5, color: '#34D399' },
  { angle: -10, distance: 24, size: 4, color: '#A7F3D0' },
  { angle: 20, distance: 22, size: 5, color: '#22C55E' },
  { angle: 60, distance: 26, size: 6, color: '#10B981' },
  { angle: 110, distance: 22, size: 4, color: '#34D399' },
  { angle: 150, distance: 24, size: 5, color: '#6EE7B7' },
  { angle: 190, distance: 22, size: 4, color: '#22C55E' },
];

type Particle = typeof PARTICLES[number];

type ConfettiParticleProps = {
  particle: Particle;
  progress: SharedValue<number>;
  index: number;
};

const ConfettiParticle: React.FC<ConfettiParticleProps> = ({ particle, progress, index }) => {
  const angle = (particle.angle * Math.PI) / 180;

  const animatedStyle = useAnimatedStyle(() => {
    const translateX = Math.cos(angle) * particle.distance * progress.value;
    const translateY = Math.sin(angle) * particle.distance * progress.value;
    const opacity = interpolate(progress.value, [0, 0.05, 0.7, 1], [0, 1, 0.6, 0]);
    const scale = interpolate(progress.value, [0, 1], [1, 0.7]);
    return {
      opacity,
      transform: [
        { translateX },
        { translateY },
        { rotate: `${particle.angle}deg` },
        { scale },
      ] as const,
    };
  });

  return (
    <Animated.View
      key={`${particle.angle}-${index}`}
      style={[
        styles.particle,
        { width: particle.size, height: particle.size, backgroundColor: particle.color },
        animatedStyle,
      ]}
    />
  );
};

const GreenBurst: React.FC<{ trigger: number }> = ({ trigger }) => {
  const progress = useSharedValue(0);

  useEffect(() => {
    if (!trigger) return;
    progress.value = 0;
    progress.value = withTiming(1, { duration: 450, easing: Easing.out(Easing.quad) });
  }, [trigger, progress]);

  const animatedStyle = useAnimatedStyle(() => {
    const scale = interpolate(progress.value, [0, 1], [0.2, 1.6]);
    const opacity = interpolate(progress.value, [0, 0.05, 0.6, 1], [0, 0.6, 0.5, 0]);
    return {
      transform: [{ scale }] as const,
      opacity,
    };
  });

  return <Animated.View pointerEvents="none" style={[styles.burst, animatedStyle]} />;
};

const ConfettiBurst: React.FC<{ trigger: number }> = ({ trigger }) => {
  const progress = useSharedValue(0);

  useEffect(() => {
    if (!trigger) return;
    progress.value = 0;
    progress.value = withTiming(1, { duration: 750, easing: Easing.out(Easing.cubic) });
  }, [trigger, progress]);

  return (
    <View pointerEvents="none" style={styles.confettiContainer}>
      {PARTICLES.map((particle, index) => (
        <ConfettiParticle
          key={`${particle.angle}-${index}`}
          particle={particle}
          progress={progress}
          index={index}
        />
      ))}
    </View>
  );
};

export const ChoreCard: React.FC<ChoreCardProps> = ({ chore, onPress, onCelebrationComplete }) => {
  const config = STATUS_CONFIG[chore.status];
  const prevStatus = useRef<ChoreStatus | null>(null);
  const [celebrateKey, setCelebrateKey] = useState(0);
  const shrinkProgress = useSharedValue(0);

  useEffect(() => {
    if (prevStatus.current && prevStatus.current !== 'approved' && chore.status === 'approved') {
      setCelebrateKey((k) => k + 1);
    }
    prevStatus.current = chore.status;
  }, [chore.status]);

  useEffect(() => {
    if (!celebrateKey) return;
    shrinkProgress.value = 0;
    shrinkProgress.value = withTiming(
      1,
      { duration: 520, easing: Easing.out(Easing.cubic) },
      (finished) => {
        if (finished && onCelebrationComplete) {
          runOnJS(onCelebrationComplete)();
        }
      }
    );
  }, [celebrateKey, onCelebrationComplete, shrinkProgress]);

  const animatedStyle = useAnimatedStyle(() => {
    const scale = interpolate(shrinkProgress.value, [0, 0.6, 1], [1, 0.94, 0.75]);
    const opacity = interpolate(shrinkProgress.value, [0, 0.7, 1], [1, 0.75, 0]);
    const translateY = interpolate(shrinkProgress.value, [0, 1], [0, -6]);
    return {
      transform: [{ scale }, { translateY }] as const,
      opacity,
    };
  });

  return (
    <Animated.View style={[styles.card, animatedStyle]}>
      <TouchableOpacity
        style={styles.cardPress}
        onPress={onPress}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel={`${chore.title}, ${chore.points} points, ${config.label}`}
      >
        <View style={styles.cardHeader}>
          {chore.status === 'approved' ? (
            <View style={[styles.iconTile, styles.iconTileDone]}>
              <Ionicons name="checkmark" size={22} color={colors.white} />
            </View>
          ) : (
            <View style={[styles.iconTile, chore.isBounty && styles.iconTileBounty]}>
              <Ionicons
                name={choreIcon(chore.title)}
                size={20}
                color={chore.isBounty ? colors.bounty : colors.primary}
              />
            </View>
          )}
          <View style={styles.cardCopy}>
            <Text style={[styles.cardTitle, chore.status === 'approved' && styles.cardTitleDone]}>{chore.title}</Text>
            <View style={styles.metaRow}>
              <Text style={styles.cardDue}>{chore.dueAt ? formatDate(chore.dueAt.toDate()) : 'Any time'}</Text>
              <View style={[styles.statusChip, { backgroundColor: config.background }]}>
                <Text style={[styles.statusLabel, { color: config.text }]}>{config.label}</Text>
              </View>
            </View>
          </View>
          <View style={styles.pointsBadge}>
            <Text style={styles.pointsText}>+{chore.points}</Text>
          </View>
        </View>
      </TouchableOpacity>
      {celebrateKey > 0 && <GreenBurst trigger={celebrateKey} />}
      {celebrateKey > 0 && <ConfettiBurst trigger={celebrateKey} />}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 8,
    position: 'relative',
    overflow: 'hidden'
  },
  cardPress: { flex: 1 },
  cardHeader: { flexDirection: 'row', alignItems: 'center' },
  iconTile: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  iconTileDone: { backgroundColor: colors.done, borderRadius: 20 },
  iconTileBounty: { backgroundColor: colors.bountySoft },
  cardCopy: { flex: 1 },
  cardTitle: { fontSize: 16, fontFamily: fonts.bodyHeavy, color: colors.ink },
  cardTitleDone: { color: colors.inkMuted, textDecorationLine: 'line-through' },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 3, gap: 6 },
  cardDue: { fontSize: 13, fontFamily: fonts.bodyBold, color: colors.inkMuted },
  statusChip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radii.pill },
  statusLabel: { fontSize: 12, fontFamily: fonts.bodyHeavy },
  pointsBadge: {
    backgroundColor: colors.pointsSoft,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginLeft: 10,
  },
  pointsText: { fontFamily: fonts.displayBold, fontSize: 15, color: colors.pointsInk },
  burst: {
    position: 'absolute',
    width: 120,
    height: 120,
    borderRadius: 999,
    backgroundColor: 'rgba(34, 197, 94, 0.25)',
    top: '50%',
    left: '50%',
    marginLeft: -60,
    marginTop: -60,
  },
  confettiContainer: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: 0,
    height: 0,
  },
  particle: {
    position: 'absolute',
    borderRadius: 999,
  },
});
