import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { CalendarEvent, Profile, Routine } from '../types';
import { RoutinePlanner } from '../components/RoutinePlanner';
import { SchedulePlanner } from '../components/SchedulePlanner';
import { colors, fonts, radii } from '../theme';

interface PlannerScreenProps {
  profile: Profile;
  familyMembers: Profile[];
  routines: Routine[];
  calendarEvents: CalendarEvent[];
}

type PlannerSection = 'schedule' | 'routines';

export const PlannerScreen: React.FC<PlannerScreenProps> = ({
  profile,
  familyMembers,
  routines,
  calendarEvents,
}) => {
  const [section, setSection] = useState<PlannerSection>('schedule');

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.sectionSwitch}>
        {([
          { value: 'schedule', label: 'Schedule', icon: 'calendar' },
          { value: 'routines', label: 'Routines', icon: 'sunny' },
        ] as const).map((option) => {
          const selected = section === option.value;
          return (
            <TouchableOpacity
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              style={[styles.sectionOption, selected && styles.sectionOptionSelected]}
              onPress={() => setSection(option.value)}
            >
              <Ionicons name={selected ? option.icon : `${option.icon}-outline`} size={18} color={selected ? colors.white : colors.inkMuted} />
              <Text style={[styles.sectionOptionText, selected && styles.sectionOptionTextSelected]}>{option.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {section === 'schedule' ? (
        <SchedulePlanner profile={profile} familyMembers={familyMembers} events={calendarEvents} />
      ) : (
        <RoutinePlanner profile={profile} familyMembers={familyMembers} routines={routines} />
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.ground },
  content: { width: '100%', maxWidth: 980, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 24, paddingBottom: 130 },
  sectionSwitch: { flexDirection: 'row', backgroundColor: colors.track, borderRadius: radii.md, padding: 4, marginBottom: 20 },
  sectionOption: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 14, minHeight: 44 },
  sectionOptionSelected: { backgroundColor: colors.primary },
  sectionOptionText: { color: colors.inkMuted, fontSize: 15, fontFamily: fonts.bodyHeavy },
  sectionOptionTextSelected: { color: colors.white },
});
