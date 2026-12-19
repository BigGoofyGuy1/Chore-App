import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { cardShadow, colors, field, fonts, radii, text } from '../theme';
import { choreIcon } from '../utils/choreIcon';
import {
  ExtraChoreOption,
  ExtraChoreOptionsResult,
  getExtraChoreOptions,
  SubmitExtraChoreParams,
} from '../utils/callableFunctions';
import { errorMessage } from '../utils/errors';

const CUSTOM = '__custom__';
const MAX_TITLE = 60;

interface ExtraChoreSheetProps {
  visible: boolean;
  onClose: () => void;
  onSubmit: (params: SubmitExtraChoreParams, photos: Array<{ uri: string }>) => Promise<boolean>;
  submitting: boolean;
  /** For previews and tests: skip the server call. */
  initialOptions?: ExtraChoreOptionsResult;
}

/**
 * "I did a chore": the kid picks one of the family's saved chores or types
 * what they did, can add a photo, and sends it for a parent to approve.
 */
export const ExtraChoreSheet: React.FC<ExtraChoreSheetProps> = ({
  visible,
  onClose,
  onSubmit,
  submitting,
  initialOptions,
}) => {
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<ExtraChoreOptionsResult | null>(initialOptions || null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [customTitle, setCustomTitle] = useState('');
  const [photos, setPhotos] = useState<Array<{ uri: string }>>([]);

  useEffect(() => {
    if (!visible) return;
    setSelected(null);
    setCustomTitle('');
    setPhotos([]);
    setLoadError(null);
    if (initialOptions) {
      setData(initialOptions);
      return;
    }
    let cancelled = false;
    setData(null);
    getExtraChoreOptions()
      .then((result) => { if (!cancelled) setData(result); })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(errorMessage(error, 'Could not load chores.'));
      });
    return () => { cancelled = true; };
  }, [visible, initialOptions]);

  const left = data ? Math.max(0, data.dailyLimit - data.usedToday) : 0;
  const pickedOption: ExtraChoreOption | undefined = data?.options.find((option) => option.templateId === selected);
  const trimmedCustom = customTitle.trim();
  const canSend = !!data?.allowed && left > 0 && !submitting &&
    (selected === CUSTOM ? trimmedCustom.length > 0 : !!pickedOption);

  const pickPhoto = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Photos Needed', 'Allow photo access to add a picture.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (result.canceled || !result.assets?.length) return;
    setPhotos([{ uri: result.assets[0].uri }]);
  };

  const send = async () => {
    if (!canSend) return;
    const params: SubmitExtraChoreParams = selected === CUSTOM
      ? { title: trimmedCustom.slice(0, MAX_TITLE) }
      : { templateId: pickedOption!.templateId };
    const ok = await onSubmit(params, photos);
    if (ok) onClose();
  };

  const renderBody = () => {
    if (loadError) {
      return <Text style={styles.errorText}>{loadError}</Text>;
    }
    if (!data) {
      return <ActivityIndicator style={styles.loading} color={colors.primary} />;
    }
    if (!data.allowed) {
      return <Text style={styles.emptyText}>Extra chores are turned off for you right now. Ask a parent!</Text>;
    }
    if (left === 0) {
      return (
        <View style={styles.limitCard}>
          <Ionicons name="moon" size={22} color={colors.primaryDark} />
          <Text style={styles.limitText}>
            That&apos;s {data.dailyLimit} extra {data.dailyLimit === 1 ? 'chore' : 'chores'} today. Nice work! Try again tomorrow.
          </Text>
        </View>
      );
    }

    return (
      <>
        <Text style={styles.label}>WHAT DID YOU DO?</Text>
        <View style={styles.optionList}>
          {data.options.map((option) => {
            const active = selected === option.templateId;
            return (
              <TouchableOpacity
                key={option.templateId}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                style={[styles.option, active && styles.optionActive]}
                onPress={() => setSelected(option.templateId)}
              >
                <View style={[styles.optionIcon, active && styles.optionIconActive]}>
                  <Ionicons name={choreIcon(option.title)} size={20} color={active ? colors.white : colors.primaryDark} />
                </View>
                <Text style={styles.optionTitle} numberOfLines={1}>{option.title}</Text>
                <View style={styles.pointsChip}>
                  <Text style={styles.pointsChipText}>+{option.points}</Text>
                </View>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity
            accessibilityRole="radio"
            accessibilityState={{ selected: selected === CUSTOM }}
            style={[styles.option, selected === CUSTOM && styles.optionActive]}
            onPress={() => setSelected(CUSTOM)}
          >
            <View style={[styles.optionIcon, selected === CUSTOM && styles.optionIconActive]}>
              <Ionicons name="create" size={20} color={selected === CUSTOM ? colors.white : colors.primaryDark} />
            </View>
            <Text style={styles.optionTitle}>Something else</Text>
            <Text style={styles.optionHint}>Parent picks points</Text>
          </TouchableOpacity>
        </View>

        {selected === CUSTOM ? (
          <TextInput
            style={styles.input}
            value={customTitle}
            onChangeText={(value) => setCustomTitle(value.slice(0, MAX_TITLE))}
            placeholder="e.g. Folded the towels"
            placeholderTextColor={colors.inkFaint}
            autoFocus
            maxLength={MAX_TITLE}
            returnKeyType="done"
          />
        ) : null}

        <Text style={styles.label}>PHOTO (OPTIONAL)</Text>
        {photos.length ? (
          <View style={styles.photoRow}>
            <Image source={{ uri: photos[0].uri }} style={styles.photo} />
            <TouchableOpacity accessibilityRole="button" style={styles.linkButton} onPress={() => setPhotos([])}>
              <Text style={styles.linkText}>Remove</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity accessibilityRole="button" style={styles.photoButton} onPress={pickPhoto}>
            <Ionicons name="camera" size={20} color={colors.primaryDark} />
            <Text style={styles.photoButtonText}>Add a photo</Text>
          </TouchableOpacity>
        )}

        <Text style={styles.footnote}>
          A parent checks it first. Points show up once it&apos;s approved. {left} of {data.dailyLimit} left today.
        </Text>
      </>
    );
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={() => { if (!submitting) onClose(); }}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={[styles.sheet, { paddingBottom: 24 + insets.bottom }]}>
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>EXTRA CHORE</Text>
              <Text style={styles.title}>I did a chore!</Text>
            </View>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close" style={styles.closeButton} disabled={submitting} onPress={onClose}>
              <Ionicons name="close" size={22} color={colors.inkMuted} />
            </TouchableOpacity>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
            {renderBody()}
          </ScrollView>
          {data?.allowed && left > 0 ? (
            <TouchableOpacity
              accessibilityRole="button"
              style={[styles.sendButton, !canSend && styles.sendButtonDisabled]}
              disabled={!canSend}
              onPress={send}
            >
              {submitting ? <ActivityIndicator color={colors.white} /> : <Text style={styles.sendButtonText}>Send to a parent</Text>}
            </TouchableOpacity>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(27,27,58,0.45)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.ground,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 24,
    maxHeight: '90%',
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 8 },
  headerCopy: { flex: 1 },
  eyebrow: text.eyebrow,
  title: text.screenTitle,
  closeButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { paddingBottom: 12 },
  label: { ...text.eyebrow, marginTop: 16, marginBottom: 8 },
  optionList: { gap: 8 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: 'transparent',
    padding: 10,
    minHeight: 56,
    ...cardShadow,
  },
  optionActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  optionIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  optionIconActive: { backgroundColor: colors.primary },
  optionTitle: { flex: 1, fontFamily: fonts.bodyHeavy, fontSize: 16, color: colors.ink },
  optionHint: { ...text.meta, fontSize: 12 },
  pointsChip: { backgroundColor: colors.pointsSoft, borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 4 },
  pointsChipText: { fontFamily: fonts.displayBold, fontSize: 14, color: colors.pointsInk },
  input: { ...field, backgroundColor: colors.surface, marginTop: 10 },
  photoButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 52,
    borderRadius: radii.md,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: colors.primaryInk,
    backgroundColor: colors.surface,
  },
  photoButtonText: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.primaryDark },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  photo: { width: 88, height: 88, borderRadius: 14, backgroundColor: colors.primarySoft },
  linkButton: { minHeight: 40, justifyContent: 'center' },
  linkText: { fontFamily: fonts.bodyHeavy, color: colors.redo },
  footnote: { ...text.meta, marginTop: 14, lineHeight: 18 },
  sendButton: {
    backgroundColor: colors.primary,
    borderRadius: 16,
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  sendButtonDisabled: { backgroundColor: colors.inkFaint },
  sendButtonText: { fontFamily: fonts.displayBold, fontSize: 18, color: colors.white },
  loading: { marginVertical: 32 },
  errorText: { ...text.meta, color: colors.redo, marginVertical: 20 },
  emptyText: { ...text.meta, fontStyle: 'italic', marginVertical: 20 },
  limitCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.primarySoft,
    borderRadius: radii.md,
    padding: 14,
    marginVertical: 12,
  },
  limitText: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 15, color: colors.ink },
});
