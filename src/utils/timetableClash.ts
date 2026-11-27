import type { DayCode, DivisionId, PeriodCode, TimetableSlotRecord } from '../types/focusguard';

export interface TimetableClashResult {
  hasClash: boolean;
  divisionClash: TimetableSlotRecord | null;
  teacherClash: TimetableSlotRecord | null;
}

export interface GlobalTimetableAnomaly {
  type: 'teacher' | 'division';
  day: DayCode;
  period: PeriodCode;
  message: string;
  slotIds: string[];
}

/**
 * Evaluates a candidate assignment (day, period, division, teacherId) against existing slots.
 * Pass `editingSlotId` when editing an existing slot so it does not clash with itself.
 */
export function checkSlotClashes(
  slots: TimetableSlotRecord[],
  candidate: {
    day: DayCode;
    period: PeriodCode;
    division: DivisionId;
    teacherId: string;
  },
  editingSlotId?: string | null
): TimetableClashResult {
  const targetSlotId = `${candidate.day}_${candidate.period}_${candidate.division}`;

  const divisionClash =
    slots.find(
      (slot) =>
        slot.day === candidate.day &&
        slot.period === candidate.period &&
        slot.division === candidate.division &&
        slot.id !== editingSlotId &&
        slot.id !== targetSlotId
    ) ?? null;

  const teacherClash =
    candidate.teacherId.trim().length > 0
      ? slots.find(
          (slot) =>
            slot.day === candidate.day &&
            slot.period === candidate.period &&
            slot.teacherId === candidate.teacherId &&
            slot.division !== candidate.division &&
            slot.id !== editingSlotId
        ) ?? null
      : null;

  return {
    hasClash: Boolean(divisionClash || teacherClash),
    divisionClash,
    teacherClash,
  };
}

/**
 * Audits all persisted timetable slots across all days, periods, and divisions A-F
 * to guarantee zero teacher double-bookings or duplicate division periods.
 */
export function auditMasterTimetable(slots: TimetableSlotRecord[]): GlobalTimetableAnomaly[] {
  const anomalies: GlobalTimetableAnomaly[] = [];
  const byTeacherSlot = new Map<string, TimetableSlotRecord[]>();
  const byDivisionSlot = new Map<string, TimetableSlotRecord[]>();

  for (const slot of slots) {
    const teacherKey = `${slot.day}_${slot.period}_${slot.teacherId}`;
    const teacherGroup = byTeacherSlot.get(teacherKey) ?? [];
    teacherGroup.push(slot);
    byTeacherSlot.set(teacherKey, teacherGroup);

    const divKey = `${slot.day}_${slot.period}_${slot.division}`;
    const divGroup = byDivisionSlot.get(divKey) ?? [];
    divGroup.push(slot);
    byDivisionSlot.set(divKey, divGroup);
  }

  for (const group of byTeacherSlot.values()) {
    if (group.length > 1) {
      const sample = group[0];
      const divs = group.map((s) => s.division).sort().join(', ');
      anomalies.push({
        type: 'teacher',
        day: sample.day,
        period: sample.period,
        message: `${sample.teacherName} (${sample.teacherId}) is double-booked in Divisions ${divs} on ${sample.day} ${sample.period}.`,
        slotIds: group.map((s) => s.id),
      });
    }
  }

  for (const group of byDivisionSlot.values()) {
    if (group.length > 1) {
      const sample = group[0];
      anomalies.push({
        type: 'division',
        day: sample.day,
        period: sample.period,
        message: `Division ${sample.division} has ${group.length} overlapping entries on ${sample.day} ${sample.period}.`,
        slotIds: group.map((s) => s.id),
      });
    }
  }

  return anomalies;
}
