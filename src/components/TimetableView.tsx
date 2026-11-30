import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteTimetableSlot,
  savePeriodSchedules,
  saveTimetableSlot,
} from '../services/firestoreAdmin';
import {
  DAYS,
  DIVISIONS,
  PERIODS,
  type DayCode,
  type DivisionId,
  type PeriodCode,
  type PeriodConfig,
  type TeacherRecord,
  type TimetableSlotRecord,
} from '../types/focusguard';
import {
  formatTimeRange12h,
  time12PartsTo24,
  time24To12Parts,
  time24ToMinutes,
  type Meridiem,
} from '../utils/timeFormat';
import { auditMasterTimetable, checkSlotClashes } from '../utils/timetableClash';

interface TimetableViewProps {
  slots: TimetableSlotRecord[];
  teachers: TeacherRecord[];
  periods: PeriodConfig[];
  loading: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
  openAssignSignal: number;
  requestedEditSlot?: { slotId: string; nonce: number } | null;
}

const HOURS_12 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const MINUTES_60 = Array.from({ length: 60 }, (_, idx) => idx);

function Time12hPicker({
  value24,
  onChange,
  ariaLabelPrefix,
}: {
  value24: string;
  onChange: (next24: string) => void;
  ariaLabelPrefix: string;
}) {
  const parts = time24To12Parts(value24);

  return (
    <div className="inline-flex items-center gap-1">
      <select
        aria-label={`${ariaLabelPrefix} hour`}
        value={parts.hour12}
        onChange={(e) =>
          onChange(
            time12PartsTo24({
              ...parts,
              hour12: Number(e.target.value),
            })
          )
        }
        className="px-2 py-1.5 text-xs font-mono bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-md"
      >
        {HOURS_12.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400">:</span>
      <select
        aria-label={`${ariaLabelPrefix} minute`}
        value={parts.minute}
        onChange={(e) =>
          onChange(
            time12PartsTo24({
              ...parts,
              minute: Number(e.target.value),
            })
          )
        }
        className="px-2 py-1.5 text-xs font-mono bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-md"
      >
        {MINUTES_60.map((m) => (
          <option key={m} value={m}>
            {String(m).padStart(2, '0')}
          </option>
        ))}
      </select>
      <select
        aria-label={`${ariaLabelPrefix} AM or PM`}
        value={parts.meridiem}
        onChange={(e) =>
          onChange(
            time12PartsTo24({
              ...parts,
              meridiem: e.target.value as Meridiem,
            })
          )
        }
        className="px-2 py-1.5 text-xs font-mono font-semibold bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-md"
      >
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </div>
  );
}

interface PeriodDraft {
  code: PeriodCode;
  label: string;
  startTime: string;
  endTime: string;
}

export function TimetableView({
  slots,
  teachers,
  periods,
  loading,
  onNotify,
  openAssignSignal,
  requestedEditSlot,
}: TimetableViewProps) {
  const [viewMode, setViewMode] = useState<'day_matrix' | 'division_week' | 'teacher_week'>(
    'day_matrix'
  );
  const [search, setSearch] = useState('');
  const [selectedDay, setSelectedDay] = useState<DayCode>('MON');
  const [selectedDivision, setSelectedDivision] = useState<DivisionId>('A');
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingSlot, setEditingSlot] = useState<TimetableSlotRecord | null>(null);
  const [formDay, setFormDay] = useState<DayCode>('MON');
  const [formPeriod, setFormPeriod] = useState<PeriodCode>('P1');
  const [formDivision, setFormDivision] = useState<DivisionId>('A');
  const [formTeacherId, setFormTeacherId] = useState('');
  const [formSubject, setFormSubject] = useState('');
  const [formRoom, setFormRoom] = useState('');
  const [useCustomSlotTime, setUseCustomSlotTime] = useState(false);
  const [formCustomStart, setFormCustomStart] = useState('09:00');
  const [formCustomEnd, setFormCustomEnd] = useState('10:00');
  const [submitting, setSubmitting] = useState(false);

  const [timeModalOpen, setTimeModalOpen] = useState(false);
  const [focusedPeriodCode, setFocusedPeriodCode] = useState<PeriodCode | null>(null);
  const [periodDrafts, setPeriodDrafts] = useState<PeriodDraft[]>([]);
  const [savingTimes, setSavingTimes] = useState(false);

  const periodByCode = useMemo(
    () => new Map(periods.map((p) => [p.code, p])),
    [periods]
  );

  const sortedTeachers = useMemo(
    () => [...teachers].sort((a, b) => a.name.localeCompare(b.name)),
    [teachers]
  );

  React.useEffect(() => {
    if (!selectedTeacherId && sortedTeachers.length > 0) {
      setSelectedTeacherId(sortedTeachers[0].teacherId);
    }
  }, [sortedTeachers, selectedTeacherId]);

  React.useEffect(() => {
    if (openAssignSignal > 0) {
      openCreateModal(selectedDay, 'P1', selectedDivision);
    }
  }, [openAssignSignal]);

  const lastHandledEditNonce = React.useRef<number>(0);

  React.useEffect(() => {
    if (!requestedEditSlot || requestedEditSlot.nonce === lastHandledEditNonce.current) return;
    const match = slots.find((s) => s.id === requestedEditSlot.slotId);
    if (match) {
      lastHandledEditNonce.current = requestedEditSlot.nonce;
      setSelectedDay(match.day);
      setSelectedDivision(match.division);
      setSearch('');
      openEditModal(match);
    }
  }, [requestedEditSlot, slots]);

  const slotIndex = useMemo(() => {
    const map = new Map<string, TimetableSlotRecord>();
    for (const slot of slots) {
      map.set(`${slot.day}_${slot.period}_${slot.division}`, slot);
    }
    return map;
  }, [slots]);

  const globalAnomalies = useMemo(() => auditMasterTimetable(slots), [slots]);

  const filteredSlots = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    const dayOrder = new Map(DAYS.map((d, idx) => [d.code, idx]));
    return slots
      .filter((slot) => {
        const divLabel = `division ${slot.division}`.toLowerCase();
        const divShort = `div ${slot.division}`.toLowerCase();
        const periodMeta = periodByCode.get(slot.period);
        const displayTime = (slot.customTime || periodMeta?.time || '').toLowerCase();
        const matchesDivision =
          slot.division.toLowerCase() === q || divLabel.includes(q) || divShort.includes(q);
        const matchesText =
          slot.teacherName.toLowerCase().includes(q) ||
          slot.teacherId.toLowerCase().includes(q) ||
          slot.subject.toLowerCase().includes(q) ||
          slot.room.toLowerCase().includes(q) ||
          slot.day.toLowerCase().includes(q) ||
          slot.period.toLowerCase().includes(q) ||
          displayTime.includes(q);
        return matchesText || matchesDivision;
      })
      .sort((a, b) => {
        const dayDiff = (dayOrder.get(a.day) ?? 0) - (dayOrder.get(b.day) ?? 0);
        if (dayDiff !== 0) return dayDiff;
        const periodDiff = a.period.localeCompare(b.period);
        if (periodDiff !== 0) return periodDiff;
        return a.division.localeCompare(b.division);
      });
  }, [slots, search, periodByCode]);

  const liveClashStatus = useMemo(
    () =>
      checkSlotClashes(
        slots,
        {
          day: formDay,
          period: formPeriod,
          division: formDivision,
          teacherId: formTeacherId,
        },
        editingSlot?.id ?? null
      ),
    [slots, formDay, formPeriod, formDivision, formTeacherId, editingSlot]
  );

  const busyTeachersInSelectedCell = useMemo(() => {
    const map = new Map<string, TimetableSlotRecord>();
    for (const slot of slots) {
      if (
        slot.day === formDay &&
        slot.period === formPeriod &&
        slot.division !== formDivision &&
        slot.id !== editingSlot?.id
      ) {
        map.set(slot.teacherId, slot);
      }
    }
    return map;
  }, [slots, formDay, formPeriod, formDivision, editingSlot]);

  const openEditTimesModal = (focusCode: PeriodCode | null = null) => {
    setFocusedPeriodCode(focusCode);
    setPeriodDrafts(
      periods.map((p) => ({
        code: p.code,
        label: p.label,
        startTime: p.startTime,
        endTime: p.endTime,
      }))
    );
    setTimeModalOpen(true);
  };

  const closeEditTimesModal = () => {
    if (savingTimes) return;
    setTimeModalOpen(false);
    setFocusedPeriodCode(null);
  };

  const handleResetDefaultTimes = () => {
    setPeriodDrafts(
      PERIODS.map((p) => ({
        code: p.code,
        label: p.label,
        startTime: p.startTime,
        endTime: p.endTime,
      }))
    );
  };

  const periodDraftErrors = useMemo(() => {
    const map = new Map<PeriodCode, string>();
    for (const draft of periodDrafts) {
      if (time24ToMinutes(draft.startTime) >= time24ToMinutes(draft.endTime)) {
        map.set(draft.code, 'Start time must be earlier than end time.');
      }
    }
    return map;
  }, [periodDrafts]);

  const handleSaveClassTimes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (periodDraftErrors.size > 0) {
      onNotify('error', 'Fix invalid period time ranges before saving.');
      return;
    }
    setSavingTimes(true);
    try {
      await savePeriodSchedules(periodDrafts);
      onNotify('success', 'Class timings updated in AM/PM format across all timetables.');
      setTimeModalOpen(false);
      setFocusedPeriodCode(null);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to update class times.');
    } finally {
      setSavingTimes(false);
    }
  };

  const openCreateModal = (day: DayCode, period: PeriodCode, division: DivisionId) => {
    const existing = slotIndex.get(`${day}_${period}_${division}`);
    if (existing) {
      openEditModal(existing);
      return;
    }
    const periodMeta = periodByCode.get(period) ?? PERIODS[0];
    setEditingSlot(null);
    setFormDay(day);
    setFormPeriod(period);
    setFormDivision(division);
    const firstFreeTeacher =
      sortedTeachers.find(
        (t) =>
          !slots.some(
            (s) =>
              s.day === day &&
              s.period === period &&
              s.teacherId === t.teacherId &&
              s.division !== division
          )
      ) ?? sortedTeachers[0];
    setFormTeacherId(firstFreeTeacher?.teacherId ?? '');
    setFormSubject('');
    setFormRoom('');
    setUseCustomSlotTime(false);
    setFormCustomStart(periodMeta.startTime);
    setFormCustomEnd(periodMeta.endTime);
    setModalOpen(true);
  };

  const openTeacherCreateModal = (day: DayCode, period: PeriodCode, teacherId: string) => {
    const freeDivision =
      DIVISIONS.find((div) => !slotIndex.has(`${day}_${period}_${div}`)) ?? DIVISIONS[0];
    const existing = slotIndex.get(`${day}_${period}_${freeDivision}`);
    if (existing) {
      openEditModal(existing);
      return;
    }
    setEditingSlot(null);
    setFormDay(day);
    setFormPeriod(period);
    setFormDivision(freeDivision);
    setFormTeacherId(teacherId || sortedTeachers[0]?.teacherId || '');
    setFormSubject('');
    setFormRoom('');
    setModalOpen(true);
  };

  const openEditModal = (slot: TimetableSlotRecord) => {
    const periodMeta = periodByCode.get(slot.period) ?? PERIODS[0];
    const hasCustom = Boolean(slot.customStartTime && slot.customEndTime);
    setEditingSlot(slot);
    setFormDay(slot.day);
    setFormPeriod(slot.period);
    setFormDivision(slot.division);
    setFormTeacherId(slot.teacherId);
    setFormSubject(slot.subject);
    setFormRoom(slot.room);
    setUseCustomSlotTime(hasCustom);
    setFormCustomStart(slot.customStartTime ?? periodMeta.startTime);
    setFormCustomEnd(slot.customEndTime ?? periodMeta.endTime);
    setModalOpen(true);
  };

  const closeModal = () => {
    if (submitting) return;
    setModalOpen(false);
    setEditingSlot(null);
  };

  const customSlotTimeInvalid =
    useCustomSlotTime && time24ToMinutes(formCustomStart) >= time24ToMinutes(formCustomEnd);

  const handleSaveSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (liveClashStatus.hasClash) {
      onNotify('error', 'Resolve the highlighted teacher or division clash before saving.');
      return;
    }
    if (customSlotTimeInvalid) {
      onNotify('error', 'Custom class start time must be earlier than end time.');
      return;
    }
    const teacher = teachers.find((t) => t.teacherId === formTeacherId);
    if (!teacher) {
      onNotify('error', 'Select a registered teacher before saving.');
      return;
    }
    if (formSubject.trim().length < 2) {
      onNotify('error', 'Subject name must be at least 2 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const wasEditing = Boolean(editingSlot);
      await saveTimetableSlot(
        {
          day: formDay,
          period: formPeriod,
          division: formDivision,
          teacherId: teacher.teacherId,
          teacherName: teacher.name,
          subject: formSubject,
          room: formRoom,
          customStartTime: useCustomSlotTime ? formCustomStart : undefined,
          customEndTime: useCustomSlotTime ? formCustomEnd : undefined,
        },
        editingSlot?.id ?? null
      );
      onNotify(
        'success',
        `${wasEditing ? 'Updated' : 'Scheduled'} ${teacher.name} for Division ${formDivision} (${formDay} ${formPeriod}) and synced live schedules.`
      );
      setModalOpen(false);
      setEditingSlot(null);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to save slot.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteSlot = async () => {
    if (!editingSlot) return;
    setSubmitting(true);
    try {
      await deleteTimetableSlot(editingSlot.id);
      onNotify(
        'success',
        `Removed ${editingSlot.day} ${editingSlot.period} assignment for Division ${editingSlot.division}.`
      );
      setModalOpen(false);
      setEditingSlot(null);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to delete slot.');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedPeriodMeta = periodByCode.get(formPeriod) ?? PERIODS[0];

  const renderPeriodHeaderCell = (p: PeriodConfig) => (
    <td className="py-3 px-4 align-top bg-neutral-50/70 dark:bg-neutral-900/50">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-xs font-bold text-black dark:text-white">{p.code}</span>
        <button
          type="button"
          onClick={() => openEditTimesModal(p.code)}
          title={`Edit ${p.code} class time`}
          aria-label={`Edit ${p.code} class time`}
          className="p-1 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
        >
          <Pencil className="w-3 h-3" />
        </button>
      </div>
      <button
        type="button"
        onClick={() => openEditTimesModal(p.code)}
        className="text-left font-mono text-[11px] text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white tabular-nums mt-0.5 cursor-pointer"
      >
        {p.time}
      </button>
    </td>
  );

  return (
    <div className="space-y-5">
      {/* Clash Integrity Banner */}
      <div
        className={`border rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 ${
          globalAnomalies.length === 0
            ? 'bg-white dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-black dark:text-white'
            : 'bg-neutral-100 dark:bg-neutral-900 border-black dark:border-white text-black dark:text-white'
        }`}
      >
        <div className="flex items-center gap-2.5 text-sm">
          {globalAnomalies.length === 0 ? (
            <CheckCircle2 className="w-4 h-4 text-black dark:text-white shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-black dark:text-white shrink-0" />
          )}
          <span className="font-medium">
            {globalAnomalies.length === 0
              ? 'Master Timetable Integrity Verified: 0 Teacher or Division Clashes'
              : `${globalAnomalies.length} Timetable Clash(es) Detected`}
          </span>
          {globalAnomalies.length > 0 && (
            <span className="text-xs text-black dark:text-white">— {globalAnomalies[0].message}</span>
          )}
        </div>
        <span className="text-xs font-mono tabular-nums text-neutral-600 dark:text-neutral-400">
          {slots.length} scheduled slot(s) · {teachers.length} faculty available
        </span>
      </div>

      {/* Controls Bar */}
      <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-neutral-500 dark:text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search timetable by teacher name, ID, subject, or division"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, Teacher ID, subject, or division..."
              className="pl-9 pr-8 py-2 text-sm bg-neutral-50 dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-lg w-72 focus:bg-white dark:focus:bg-black focus:border-black dark:focus:border-white"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear timetable search"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg">
            {(
              [
                ['day_matrix', 'Day Matrix (A–F)'],
                ['division_week', 'Division Week'],
                ['teacher_week', 'Teacher Schedule'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === mode
                    ? 'bg-black dark:bg-white text-white dark:text-black'
                    : 'text-black dark:text-white hover:bg-neutral-200 dark:hover:bg-neutral-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {!search.trim() && viewMode === 'day_matrix' && (
            <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg">
              {DAYS.map((d) => (
                <button
                  key={d.code}
                  type="button"
                  onClick={() => setSelectedDay(d.code)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    selectedDay === d.code
                      ? 'bg-black dark:bg-white text-white dark:text-black'
                      : 'text-black dark:text-white hover:bg-neutral-200 dark:hover:bg-neutral-800'
                  }`}
                >
                  {d.code}
                </button>
              ))}
            </div>
          )}

          {!search.trim() && viewMode === 'division_week' && (
            <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg">
              {DIVISIONS.map((div) => (
                <button
                  key={div}
                  type="button"
                  onClick={() => setSelectedDivision(div)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    selectedDivision === div
                      ? 'bg-black dark:bg-white text-white dark:text-black'
                      : 'text-black dark:text-white hover:bg-neutral-200 dark:hover:bg-neutral-800'
                  }`}
                >
                  Div {div}
                </button>
              ))}
            </div>
          )}

          {!search.trim() && viewMode === 'teacher_week' && (
            <select
              aria-label="Select teacher schedule"
              value={selectedTeacherId}
              onChange={(e) => setSelectedTeacherId(e.target.value)}
              className="px-3 py-2 text-xs font-medium bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-lg text-black dark:text-white min-w-56"
            >
              {sortedTeachers.length === 0 ? (
                <option value="">No registered teachers</option>
              ) : (
                sortedTeachers.map((t) => (
                  <option key={t.teacherId} value={t.teacherId}>
                    {t.name} ({t.teacherId}) — {t.department}
                  </option>
                ))
              )}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openEditTimesModal(null)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Clock className="w-3.5 h-3.5" />
            Edit Class Times
          </button>

          <button
            type="button"
            disabled={teachers.length === 0}
            onClick={() => openCreateModal(selectedDay, 'P1', selectedDivision)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Assign Timetable Slot
          </button>
        </div>
      </div>

      {/* Empty Teacher Warning */}
      {!loading && teachers.length === 0 && (
        <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl p-10 text-center">
          <h3 className="text-base font-semibold text-black dark:text-white mb-1">
            Add Teachers Before Building the Master Timetable
          </h3>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Register at least one faculty member in the Teacher Login Manager so you can assign
            classes to Divisions A–F with automatic clash verification.
          </p>
        </div>
      )}

      {/* Search Results Table */}
      {!loading && teachers.length > 0 && search.trim().length > 0 && (
        <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-black dark:text-white">
              Showing{' '}
              <span className="font-mono font-semibold text-black dark:text-white">
                {filteredSlots.length}
              </span>{' '}
              matching timetable assignment(s) across Divisions A–F
            </span>
            <button
              type="button"
              onClick={() => setSearch('')}
              className="text-xs font-medium text-black dark:text-white hover:underline cursor-pointer"
            >
              Clear Search
            </button>
          </div>
          {filteredSlots.length === 0 ? (
            <div className="py-14 px-6 text-center text-sm text-neutral-600 dark:text-neutral-400">
              No timetable assignments match &ldquo;{search.trim()}&rdquo;.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium text-neutral-600 dark:text-neutral-400">
                    <th className="py-3 px-4">Day / Period</th>
                    <th className="py-3 px-4">Division</th>
                    <th className="py-3 px-4">Teacher</th>
                    <th className="py-3 px-4">Subject</th>
                    <th className="py-3 px-4">Room</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
                  {filteredSlots.map((slot) => {
                    const periodMeta = periodByCode.get(slot.period);
                    const displayTime = slot.customTime || periodMeta?.time;
                    return (
                      <tr
                        key={slot.id}
                        className="hover:bg-neutral-50 dark:hover:bg-neutral-900/70 transition-colors"
                      >
                        <td className="py-2.5 px-4 font-mono text-xs text-black dark:text-white whitespace-nowrap">
                          <span className="font-semibold">{slot.day}</span> · {slot.period}
                          {displayTime && (
                            <span className="text-neutral-500 dark:text-neutral-400 ml-1.5 tabular-nums">
                              ({displayTime})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs font-semibold text-black dark:text-white">
                          Division {slot.division}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="text-sm font-medium text-black dark:text-white">
                            {slot.teacherName}
                          </div>
                          <div className="text-xs font-mono text-neutral-500 dark:text-neutral-400">
                            {slot.teacherId}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-sm text-black dark:text-white">{slot.subject}</td>
                        <td className="py-2.5 px-4 font-mono text-xs text-neutral-600 dark:text-neutral-400">
                          {slot.room || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => openEditModal(slot)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Grid Views */}
      {!loading && teachers.length > 0 && !search.trim() && viewMode === 'day_matrix' && (
        <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[960px]">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs font-semibold text-black dark:text-white">
                <th className="py-3 px-4 w-44">Period · {selectedDay}</th>
                {DIVISIONS.map((div) => (
                  <th key={div} className="py-3 px-3 border-l border-neutral-200 dark:border-neutral-800">
                    Division {div}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {periods.map((p) => (
                <tr key={p.code}>
                  {renderPeriodHeaderCell(p)}
                  {DIVISIONS.map((div) => {
                    const slot = slotIndex.get(`${selectedDay}_${p.code}_${div}`);
                    return (
                      <td
                        key={div}
                        className="p-2 border-l border-neutral-200 dark:border-neutral-800 align-top w-40"
                      >
                        {slot ? (
                          <button
                            type="button"
                            onClick={() => openEditModal(slot)}
                            className="group w-full text-left p-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 hover:border-black dark:hover:border-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              <span className="text-xs font-semibold text-black dark:text-white truncate">
                                {slot.subject}
                              </span>
                              <Pencil className="w-3 h-3 text-neutral-400 group-hover:text-black dark:group-hover:text-white shrink-0 mt-0.5" />
                            </div>
                            <div className="text-xs text-neutral-600 dark:text-neutral-400 truncate mt-0.5">
                              {slot.teacherName}
                            </div>
                            <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 mt-1 truncate">
                              {slot.teacherId}
                              {slot.room ? ` · ${slot.room}` : ''}
                            </div>
                            {slot.customTime && (
                              <div className="inline-flex items-center gap-1 text-[10px] font-mono text-black dark:text-white mt-1 tabular-nums">
                                <Clock className="w-2.5 h-2.5 shrink-0" />
                                {slot.customTime}
                              </div>
                            )}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openCreateModal(selectedDay, p.code, div)}
                            className="w-full h-16 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 text-xs text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white hover:border-black dark:hover:border-white hover:bg-neutral-50 dark:hover:bg-neutral-900 transition-colors flex items-center justify-center cursor-pointer"
                          >
                            + Assign
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!loading && teachers.length > 0 && !search.trim() && viewMode === 'division_week' && (
        <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[960px]">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs font-semibold text-black dark:text-white">
                <th className="py-3 px-4 w-44">Period · Div {selectedDivision}</th>
                {DAYS.map((d) => (
                  <th key={d.code} className="py-3 px-3 border-l border-neutral-200 dark:border-neutral-800">
                    {d.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {periods.map((p) => (
                <tr key={p.code}>
                  {renderPeriodHeaderCell(p)}
                  {DAYS.map((d) => {
                    const slot = slotIndex.get(`${d.code}_${p.code}_${selectedDivision}`);
                    return (
                      <td
                        key={d.code}
                        className="p-2 border-l border-neutral-200 dark:border-neutral-800 align-top w-40"
                      >
                        {slot ? (
                          <button
                            type="button"
                            onClick={() => openEditModal(slot)}
                            className="group w-full text-left p-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 hover:border-black dark:hover:border-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              <span className="text-xs font-semibold text-black dark:text-white truncate">
                                {slot.subject}
                              </span>
                              <Pencil className="w-3 h-3 text-neutral-400 group-hover:text-black dark:group-hover:text-white shrink-0 mt-0.5" />
                            </div>
                            <div className="text-xs text-neutral-600 dark:text-neutral-400 truncate mt-0.5">
                              {slot.teacherName}
                            </div>
                            <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 mt-1 truncate">
                              {slot.teacherId}
                              {slot.room ? ` · ${slot.room}` : ''}
                            </div>
                            {slot.customTime && (
                              <div className="inline-flex items-center gap-1 text-[10px] font-mono text-black dark:text-white mt-1 tabular-nums">
                                <Clock className="w-2.5 h-2.5 shrink-0" />
                                {slot.customTime}
                              </div>
                            )}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openCreateModal(d.code, p.code, selectedDivision)}
                            className="w-full h-16 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 text-xs text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white hover:border-black dark:hover:border-white hover:bg-neutral-50 dark:hover:bg-neutral-900 transition-colors flex items-center justify-center cursor-pointer"
                          >
                            + Assign
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!loading && teachers.length > 0 && !search.trim() && viewMode === 'teacher_week' && (
        <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[960px]">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs font-semibold text-black dark:text-white">
                <th className="py-3 px-4 w-44">Period · Faculty</th>
                {DAYS.map((d) => (
                  <th key={d.code} className="py-3 px-3 border-l border-neutral-200 dark:border-neutral-800">
                    {d.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {periods.map((p) => (
                <tr key={p.code}>
                  {renderPeriodHeaderCell(p)}
                  {DAYS.map((d) => {
                    const teacherSlots = slots.filter(
                      (s) =>
                        s.day === d.code &&
                        s.period === p.code &&
                        s.teacherId === selectedTeacherId
                    );
                    const primarySlot = teacherSlots[0];
                    return (
                      <td
                        key={d.code}
                        className="p-2 border-l border-neutral-200 dark:border-neutral-800 align-top w-40"
                      >
                        {primarySlot ? (
                          <button
                            type="button"
                            onClick={() => openEditModal(primarySlot)}
                            className="group w-full text-left p-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 hover:border-black dark:hover:border-white transition-colors cursor-pointer"
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              <span className="text-xs font-bold text-black dark:text-white">
                                Division {primarySlot.division}
                              </span>
                              <Pencil className="w-3 h-3 text-neutral-400 group-hover:text-black dark:group-hover:text-white shrink-0 mt-0.5" />
                            </div>
                            <div className="text-xs font-semibold text-black dark:text-white truncate mt-0.5">
                              {primarySlot.subject}
                            </div>
                            <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 mt-1 truncate">
                              {primarySlot.room || 'Room unassigned'}
                            </div>
                            {primarySlot.customTime && (
                              <div className="inline-flex items-center gap-1 text-[10px] font-mono text-black dark:text-white mt-1 tabular-nums">
                                <Clock className="w-2.5 h-2.5 shrink-0" />
                                {primarySlot.customTime}
                              </div>
                            )}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              openTeacherCreateModal(d.code, p.code, selectedTeacherId)
                            }
                            className="w-full h-16 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 text-xs text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white hover:border-black dark:hover:border-white hover:bg-neutral-50 dark:hover:bg-neutral-900 transition-colors flex items-center justify-center cursor-pointer"
                          >
                            + Assign
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Edit Master Period Class Times Modal (AM / PM) */}
      {timeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 dark:bg-black/80">
          <div className="w-full max-w-2xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-black dark:text-white">
                  Edit Class Times (AM / PM)
                </h3>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5">
                  Configure start and end times for Periods P1–P6 across all divisions A–F
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditTimesModal}
                className="p-1.5 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveClassTimes} className="p-6 space-y-4">
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-lg max-h-[60vh] overflow-y-auto">
                {periodDrafts.map((draft, idx) => {
                  const err = periodDraftErrors.get(draft.code);
                  const isFocused = focusedPeriodCode === draft.code;
                  return (
                    <div
                      key={draft.code}
                      className={`p-3.5 space-y-2 ${
                        isFocused
                          ? 'bg-neutral-100 dark:bg-neutral-900'
                          : 'bg-white dark:bg-neutral-950'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-28">
                          <span className="font-mono text-xs font-bold text-black dark:text-white">
                            {draft.code}
                          </span>
                          <span className="text-xs text-neutral-600 dark:text-neutral-400">
                            {draft.label}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-3">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                              Start
                            </span>
                            <Time12hPicker
                              value24={draft.startTime}
                              ariaLabelPrefix={`${draft.code} start`}
                              onChange={(next24) =>
                                setPeriodDrafts((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, startTime: next24 } : item
                                  )
                                )
                              }
                            />
                          </div>

                          <span className="text-xs text-neutral-400">–</span>

                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                              End
                            </span>
                            <Time12hPicker
                              value24={draft.endTime}
                              ariaLabelPrefix={`${draft.code} end`}
                              onChange={(next24) =>
                                setPeriodDrafts((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, endTime: next24 } : item
                                  )
                                )
                              }
                            />
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-mono tabular-nums text-neutral-600 dark:text-neutral-400">
                          Display: {formatTimeRange12h(draft.startTime, draft.endTime)}
                        </span>
                        {err && (
                          <span className="font-medium text-black dark:text-white">{err}</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={savingTimes}
                  onClick={handleResetDefaultTimes}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Defaults
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={closeEditTimesModal}
                    className="px-4 py-2 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingTimes || periodDraftErrors.size > 0}
                    className="px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-50 cursor-pointer"
                  >
                    {savingTimes ? 'Saving...' : 'Save Class Times'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign / Edit Timetable Slot Modal with Real-Time Clash Checker */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 dark:bg-black/80">
          <div className="w-full max-w-lg bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
              <h3 className="text-base font-bold text-black dark:text-white">
                {editingSlot
                  ? `Edit Timetable Slot (${editingSlot.day} ${editingSlot.period} · Div ${editingSlot.division})`
                  : 'Assign Timetable Slot'}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="p-1.5 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSlot} className="p-6 space-y-4 max-h-[85vh] overflow-y-auto">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">Day</label>
                  <select
                    value={formDay}
                    onChange={(e) => setFormDay(e.target.value as DayCode)}
                    className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg"
                  >
                    {DAYS.map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">Period</label>
                  <select
                    value={formPeriod}
                    onChange={(e) => {
                      const nextPeriod = e.target.value as PeriodCode;
                      setFormPeriod(nextPeriod);
                      if (!useCustomSlotTime) {
                        const meta = periodByCode.get(nextPeriod) ?? PERIODS[0];
                        setFormCustomStart(meta.startTime);
                        setFormCustomEnd(meta.endTime);
                      }
                    }}
                    className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg"
                  >
                    {periods.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.code} ({p.time})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">
                    Division (A–F)
                  </label>
                  <select
                    value={formDivision}
                    onChange={(e) => setFormDivision(e.target.value as DivisionId)}
                    className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg"
                  >
                    {DIVISIONS.map((div) => (
                      <option key={div} value={div}>
                        Division {div}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Class Time Override (AM / PM) */}
              <div className="p-3 bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-black dark:text-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useCustomSlotTime}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setUseCustomSlotTime(checked);
                        if (checked && !editingSlot?.customStartTime) {
                          setFormCustomStart(selectedPeriodMeta.startTime);
                          setFormCustomEnd(selectedPeriodMeta.endTime);
                        }
                      }}
                      className="rounded border-neutral-400 dark:border-neutral-600 accent-black dark:accent-white"
                    />
                    Edit class time for this slot (AM / PM)
                  </label>

                  <span className="text-[11px] font-mono tabular-nums text-neutral-600 dark:text-neutral-400">
                    {useCustomSlotTime
                      ? formatTimeRange12h(formCustomStart, formCustomEnd)
                      : `Default: ${selectedPeriodMeta.time}`}
                  </span>
                </div>

                {useCustomSlotTime && (
                  <div className="pt-1 flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-neutral-600 dark:text-neutral-400">Start</span>
                      <Time12hPicker
                        value24={formCustomStart}
                        ariaLabelPrefix="Slot class start"
                        onChange={setFormCustomStart}
                      />
                    </div>
                    <span className="text-xs text-neutral-400">–</span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-neutral-600 dark:text-neutral-400">End</span>
                      <Time12hPicker
                        value24={formCustomEnd}
                        ariaLabelPrefix="Slot class end"
                        onChange={setFormCustomEnd}
                      />
                    </div>
                    {customSlotTimeInvalid && (
                      <p className="w-full text-[11px] font-medium text-black dark:text-white">
                        Start time must be earlier than end time.
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-black dark:text-white mb-1">
                  Assigned Teacher
                </label>
                <select
                  required
                  value={formTeacherId}
                  onChange={(e) => setFormTeacherId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg"
                >
                  <option value="" disabled>
                    Select faculty member...
                  </option>
                  {sortedTeachers.map((t) => {
                    const conflict = busyTeachersInSelectedCell.get(t.teacherId);
                    return (
                      <option key={t.teacherId} value={t.teacherId}>
                        {t.name} ({t.teacherId}) — {t.department}
                        {conflict ? ` [Busy: Div ${conflict.division}]` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">Subject</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={formSubject}
                    onChange={(e) => setFormSubject(e.target.value)}
                    placeholder="e.g. Operating Systems"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-lg focus:border-black dark:focus:border-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">
                    Room / Lab (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={formRoom}
                    onChange={(e) => setFormRoom(e.target.value)}
                    placeholder="e.g. CS-304"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-lg focus:border-black dark:focus:border-white"
                  />
                </div>
              </div>

              {/* Automatic Clash Verification Feedback */}
              {liveClashStatus.hasClash ? (
                <div className="p-3.5 bg-neutral-100 dark:bg-neutral-900 border border-black dark:border-white rounded-lg space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-black dark:text-white">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    Automatic Clash Check Blocked Assignment
                  </div>
                  {liveClashStatus.divisionClash && (
                    <p className="text-xs text-black dark:text-white">
                      <span className="font-semibold">Division Clash:</span> Division{' '}
                      {formDivision} already has {liveClashStatus.divisionClash.subject} with{' '}
                      {liveClashStatus.divisionClash.teacherName} (
                      {liveClashStatus.divisionClash.teacherId}) on {formDay} {formPeriod}.
                    </p>
                  )}
                  {liveClashStatus.teacherClash && (
                    <p className="text-xs text-black dark:text-white">
                      <span className="font-semibold">Teacher Clash:</span>{' '}
                      {liveClashStatus.teacherClash.teacherName} (
                      {liveClashStatus.teacherClash.teacherId}) is already scheduled in Division{' '}
                      {liveClashStatus.teacherClash.division} (
                      {liveClashStatus.teacherClash.subject}) on {formDay} {formPeriod}.
                    </p>
                  )}
                </div>
              ) : (
                <div className="p-3 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg flex items-center gap-2 text-xs font-medium text-black dark:text-white">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Clash Check Passed: Both Teacher and Division {formDivision} are free at{' '}
                  {formDay} {formPeriod}.
                </div>
              )}

              <div className="pt-2 flex items-center justify-between gap-3">
                {editingSlot ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleDeleteSlot}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove Slot
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="px-4 py-2 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      submitting || liveClashStatus.hasClash || customSlotTimeInvalid || !formTeacherId
                    }
                    className="px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-50 cursor-pointer"
                  >
                    {submitting ? 'Saving...' : 'Save Assignment'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
