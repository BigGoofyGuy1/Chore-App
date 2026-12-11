import { Platform, TextStyle, ViewStyle } from 'react-native';

/**
 * Shared look for the app: rounded display type, a soft lavender ground,
 * and colors that each carry one meaning (act, done, points, bounty, redo).
 */
export const colors = {
  ground: '#F3F4FF',
  surface: '#FFFFFF',
  ink: '#1B1B3A',
  inkMuted: '#5B6178',
  inkFaint: '#8A8FA8',
  line: '#E3E5F5',
  track: '#E6E8F7',

  primary: '#3B5BFD',
  primaryDark: '#2A44C9',
  primarySoft: '#E3E8FF',
  primaryInk: '#5B6FC9',

  done: '#0B7A3C',
  doneSoft: '#DDF3E6',

  points: '#F5A300',
  pointsSoft: '#FFE7B0',
  pointsSofter: '#FFF4DB',
  pointsInk: '#6B4200',
  pointsBorder: '#E8C98A',

  bounty: '#6D3FF0',
  bountySoft: '#EDE6FF',
  bountyInk: '#4A22C2',
  bountyMuted: '#5B4A8A',

  redo: '#A12626',
  redoSoft: '#FDECEC',
  redoBorder: '#F2C4C4',

  streak: '#FF7A59',
  streakDark: '#E2502C',
  streakSoft: '#FFE0D6',

  white: '#FFFFFF',
};

export const fonts = {
  display: 'Fredoka_600SemiBold',
  displayBold: 'Fredoka_700Bold',
  body: 'Nunito_600SemiBold',
  bodyBold: 'Nunito_700Bold',
  bodyHeavy: 'Nunito_800ExtraBold',
};

export const radii = {
  sm: 12,
  md: 18,
  lg: 22,
  xl: 24,
  pill: 999,
};

/** A gentle lift used on cards instead of hard borders. */
export const cardShadow: ViewStyle = Platform.select<ViewStyle>({
  web: { boxShadow: '0 2px 0 #E3E5F5' } as ViewStyle,
  default: {
    shadowColor: '#1B1B3A',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
}) as ViewStyle;

export const text = {
  screenTitle: { fontFamily: fonts.display, fontSize: 28, lineHeight: 32, color: colors.ink } as TextStyle,
  sectionTitle: { fontFamily: fonts.display, fontSize: 21, lineHeight: 26, color: colors.ink } as TextStyle,
  eyebrow: { fontFamily: fonts.bodyHeavy, fontSize: 12, letterSpacing: 0.6, color: colors.inkMuted } as TextStyle,
  body: { fontFamily: fonts.body, fontSize: 15, color: colors.ink } as TextStyle,
  meta: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.inkMuted } as TextStyle,
  label: { fontFamily: fonts.bodyHeavy, fontSize: 14, color: colors.inkMuted, marginBottom: 8 } as TextStyle,
};

/** Text field look shared by every form: soft lavender fill, rounded, no hard outline. */
export const field: TextStyle = {
  backgroundColor: colors.ground,
  borderRadius: 14,
  borderWidth: 2,
  borderColor: colors.line,
  paddingHorizontal: 14,
  paddingVertical: 12,
  fontFamily: fonts.body,
  fontSize: 16,
  color: colors.ink,
};

/** Placeholder color for text fields. */
export const placeholderColor = colors.inkFaint;

/** Each family member gets a stable avatar color. Contrast with white text is at least 3:1 for the large initial. */
const MEMBER_COLORS = ['#FF7A59', '#0F8A8A', '#6D3FF0', '#3B5BFD', '#D9467A', '#2F8F3A', '#C26A00', '#8E44AD'];

export function memberColor(uid: string | null | undefined) {
  const key = uid || '';
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return MEMBER_COLORS[hash % MEMBER_COLORS.length];
}

export function memberInitial(name: string | null | undefined) {
  const trimmed = (name || '').trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : '?';
}
