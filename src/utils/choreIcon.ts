import type { ComponentProps } from 'react';
import type { Ionicons } from '@expo/vector-icons';

export type ChoreIconName = ComponentProps<typeof Ionicons>['name'];

const KEYWORD_ICONS: Array<[RegExp, ChoreIconName]> = [
  [/\b(dog|cat|pet|fish|feed|walk)\b/i, 'paw'],
  [/\bbed\b/i, 'bed'],
  [/\b(dish|dishes|dishwasher|table|kitchen|cook|lunch|dinner)\b/i, 'restaurant'],
  [/\b(trash|garbage|recycl)/i, 'trash'],
  [/\b(laundry|clothes|fold|socks)\b/i, 'shirt'],
  [/\b(homework|read|reading|study|practice)\b/i, 'book'],
  [/\b(yard|lawn|garden|plant|water|leaves|rake)\b/i, 'leaf'],
  [/\b(car|wash)\b/i, 'car'],
  [/\b(teeth|brush|shower|bath)\b/i, 'water'],
  [/\b(clean|tidy|vacuum|sweep|mop|room|toys|bathroom)\b/i, 'sparkles'],
];

/** Picks a friendly icon from the chore's title. Falls back to a checklist. */
export function choreIcon(title: string | null | undefined): ChoreIconName {
  const value = title || '';
  const match = KEYWORD_ICONS.find(([pattern]) => pattern.test(value));
  return match ? match[1] : 'checkbox';
}
