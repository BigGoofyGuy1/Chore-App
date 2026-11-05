import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { CalendarEvent, Profile, Routine } from '../types';
import { RoutinePlanner } from '../components/RoutinePlanner';
import { SchedulePlanner } from '../components/SchedulePlanner';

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
        <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: section === 'schedule' }} style={[styles.sectionOption, section === 'schedule' && styles.sectionOptionSelected]} onPress={() => setSection('schedule')}>
          <Text style={[styles.sectionOptionText, section === 'schedule' && styles.sectionOptionTextSelected]}>Schedule</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: section === 'routines' }} style={[styles.sectionOption, section === 'routines' && styles.sectionOptionSelected]} onPress={() => setSection('routines')}>
          <Text style={[styles.sectionOptionText, section === 'routines' && styles.sectionOptionTextSelected]}>Routines</Text>
        </TouchableOpacity>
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
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { width: '100%', maxWidth: 980, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 24, paddingBottom: 130 },
  sectionSwitch: { flexDirection: 'row', alignSelf: 'flex-start', backgroundColor: '#E2E8F0', borderRadius: 12, padding: 3, marginBottom: 20 },
  sectionOption: { borderRadius: 9, paddingVertical: 9, paddingHorizontal: 18 },
  sectionOptionSelected: { backgroundColor: '#0F172A' },
  sectionOptionText: { color: '#64748B', fontSize: 14, fontWeight: '800' },
  sectionOptionTextSelected: { color: '#FFFFFF' },
});
