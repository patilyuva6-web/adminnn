import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { deleteTimetableSlot, saveTimetableSlot } from '../services/firestoreAdmin';
import {
  DAYS,
  DIVISIONS,
  PERIODS,
  type DayCode,
  type DivisionId,
  type PeriodCode,
  type TeacherRecord,
  type TimetableSlotRecord,
} from '../types/focusguard';
import { auditMasterTimetable, checkSlotClashes } from '../utils/timetableClash';

interface TimetableViewProps {
  slots: TimetableSlotRecord[];
  teachers: TeacherRecord[];
  loading: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
  openAssignSignal: number;
}

export function TimetableView({
  slots,
  teachers,
  loading,
  onNotify,
  openAssignSignal,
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
  const [submitting, setSubmitting] = useState(false);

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
        const matchesDivision =
          slot.division.toLowerCase() === q || divLabel.includes(q) || divShort.includes(q);
        const matchesText =
          slot.teacherName.toLowerCase().includes(q) ||
          slot.teacherId.toLowerCase().includes(q) ||
          slot.subject.toLowerCase().includes(q) ||
          slot.room.toLowerCase().includes(q) ||
          slot.day.toLowerCase().includes(q) ||
          slot.period.toLowerCase().includes(q);
        return matchesText || matchesDivision;
      })
      .sort((a, b) => {
        const dayDiff = (dayOrder.get(a.day) ?? 0) - (dayOrder.get(b.day) ?? 0);
        if (dayDiff !== 0) return dayDiff;
        const periodDiff = a.period.localeCompare(b.period);
        if (periodDiff !== 0) return periodDiff;
        return a.division.localeCompare(b.division);
      });
  }, [slots, search]);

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

  const openCreateModal = (day: DayCode, period: PeriodCode, division: DivisionId) => {
    const existing = slotIndex.get(`${day}_${period}_${division}`);
    if (existing) {
      openEditModal(existing);
      return;
    }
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
    setModalOpen(true);
  };

  const openEditModal = (slot: TimetableSlotRecord) => {
    setEditingSlot(slot);
    setFormDay(slot.day);
    setFormPeriod(slot.period);
    setFormDivision(slot.division);
    setFormTeacherId(slot.teacherId);
    setFormSubject(slot.subject);
    setFormRoom(slot.room);
    setModalOpen(true);
  };

  const closeModal = () => {
    if (submitting) return;
    setModalOpen(false);
    setEditingSlot(null);
  };

  const handleSaveSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (liveClashStatus.hasClash) {
      onNotify('error', 'Resolve the highlighted teacher or division clash before saving.');
      return;
    }
    const teacher = teachers.find((t) => t.teacherId === formTeacherId);
    if (!teacher) {
      onNotify('error', 'Select a registered teacher before saving.');
      return;
    }

    setSubmitting(true);
    try {
      await saveTimetableSlot(
        {
          day: formDay,
          period: formPeriod,
          division: formDivision,
          teacherId: teacher.teacherId,
          teacherName: teacher.name,
          subject: formSubject,
          room: formRoom,
        },
        editingSlot?.id ?? null
      );
      onNotify(
        'success',
        `Scheduled ${teacher.name} for Division ${formDivision} (${formDay} ${formPeriod}).`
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

  return (
    <div className="space-y-5">
      {/* Clash Integrity Banner */}
      <div
        className={`border rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 ${
          globalAnomalies.length === 0
            ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
            : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900 text-red-900 dark:text-red-200'
        }`}
      >
        <div className="flex items-center gap-2.5 text-sm">
          {globalAnomalies.length === 0 ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-red-700 dark:text-red-400 shrink-0" />
          )}
          <span className="font-medium">
            {globalAnomalies.length === 0
              ? 'Master Timetable Integrity Verified: 0 Teacher or Division Clashes'
              : `${globalAnomalies.length} Timetable Clash(es) Detected`}
          </span>
          {globalAnomalies.length > 0 && (
            <span className="text-xs text-red-700 dark:text-red-300">— {globalAnomalies[0].message}</span>
          )}
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          {slots.length} scheduled slot(s) · {teachers.length} faculty available
        </span>
      </div>

      {/* Controls Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search timetable by teacher name, ID, subject, or division"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, Teacher ID, subject, or division..."
              className="pl-9 pr-8 py-2 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-lg w-72 focus:bg-white dark:focus:bg-slate-950 focus:border-blue-700 dark:focus:border-blue-500"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear timetable search"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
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
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {!search.trim() && viewMode === 'day_matrix' && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {DAYS.map((d) => (
                <button
                  key={d.code}
                  type="button"
                  onClick={() => setSelectedDay(d.code)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    selectedDay === d.code
                      ? 'bg-blue-700 dark:bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {d.code}
                </button>
              ))}
            </div>
          )}

          {!search.trim() && viewMode === 'division_week' && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {DIVISIONS.map((div) => (
                <button
                  key={div}
                  type="button"
                  onClick={() => setSelectedDivision(div)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    selectedDivision === div
                      ? 'bg-blue-700 dark:bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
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
              className="px-3 py-2 text-xs font-medium bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 min-w-56"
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

        <button
          type="button"
          disabled={teachers.length === 0}
          onClick={() => openCreateModal(selectedDay, 'P1', selectedDivision)}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 dark:bg-blue-600 rounded-lg hover:bg-blue-800 dark:hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Assign Timetable Slot
        </button>
      </div>

      {/* Empty Teacher Warning */}
      {!loading && teachers.length === 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-1">
            Add Teachers Before Building the Master Timetable
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Register at least one faculty member in the Teacher Login Manager so you can assign
            classes to Divisions A–F with automatic clash verification.
          </p>
        </div>
      )}

      {/* Search Results Table */}
      {!loading && teachers.length > 0 && search.trim().length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Showing <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{filteredSlots.length}</span>{' '}
              matching timetable assignment(s) across Divisions A–F
            </span>
            <button
              type="button"
              onClick={() => setSearch('')}
              className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
            >
              Clear Search
            </button>
          </div>
          {filteredSlots.length === 0 ? (
            <div className="py-14 px-6 text-center text-sm text-slate-500 dark:text-slate-400">
              No timetable assignments match &ldquo;{search.trim()}&rdquo;.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">Day / Period</th>
                    <th className="py-3 px-4">Division</th>
                    <th className="py-3 px-4">Teacher</th>
                    <th className="py-3 px-4">Subject</th>
                    <th className="py-3 px-4">Room</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {filteredSlots.map((slot) => {
                    const periodMeta = PERIODS.find((p) => p.code === slot.period);
                    return (
                      <tr key={slot.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors">
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          <span className="font-semibold">{slot.day}</span> · {slot.period}
                          {periodMeta && (
                            <span className="text-slate-400 dark:text-slate-500 ml-1.5 tabular-nums">
                              ({periodMeta.time})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs font-semibold text-blue-700 dark:text-blue-400">
                          Division {slot.division}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                            {slot.teacherName}
                          </div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{slot.teacherId}</div>
                        </td>
                        <td className="py-2.5 px-4 text-sm text-slate-800 dark:text-slate-200">{slot.subject}</td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-500 dark:text-slate-400">
                          {slot.room || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => openEditModal(slot)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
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
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[960px]">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <th className="py-3 px-4 w-36">Period · {selectedDay}</th>
                {DIVISIONS.map((div) => (
                  <th key={div} className="py-3 px-3 border-l border-slate-200 dark:border-slate-800">
                    Division {div}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {PERIODS.map((p) => (
                <tr key={p.code}>
                  <td className="py-3 px-4 align-top bg-slate-50/50 dark:bg-slate-800/40">
                    <div className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">{p.code}</div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {p.time}
                    </div>
                  </td>
                  {DIVISIONS.map((div) => {
                    const slot = slotIndex.get(`${selectedDay}_${p.code}_${div}`);
                    return (
                      <td
                        key={div}
                        className="p-2 border-l border-slate-200 dark:border-slate-800 align-top w-40"
                      >
                        {slot ? (
                          <button
                            type="button"
                            onClick={() => openEditModal(slot)}
                            className="w-full text-left p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 hover:border-blue-700 dark:hover:border-blue-500 hover:bg-blue-50/40 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                          >
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {slot.subject}
                            </div>
                            <div className="text-xs text-slate-600 dark:text-slate-300 truncate mt-0.5">
                              {slot.teacherName}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1 truncate">
                              {slot.teacherId}
                              {slot.room ? ` · ${slot.room}` : ''}
                            </div>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openCreateModal(selectedDay, p.code, div)}
                            className="w-full h-16 rounded-lg border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-400 dark:text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 hover:border-blue-300 dark:hover:border-blue-700 hover:bg-blue-50/20 dark:hover:bg-blue-950/20 transition-colors flex items-center justify-center cursor-pointer"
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
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[960px]">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <th className="py-3 px-4 w-36">Period · Div {selectedDivision}</th>
                {DAYS.map((d) => (
                  <th key={d.code} className="py-3 px-3 border-l border-slate-200 dark:border-slate-800">
                    {d.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {PERIODS.map((p) => (
                <tr key={p.code}>
                  <td className="py-3 px-4 align-top bg-slate-50/50 dark:bg-slate-800/40">
                    <div className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">{p.code}</div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {p.time}
                    </div>
                  </td>
                  {DAYS.map((d) => {
                    const slot = slotIndex.get(`${d.code}_${p.code}_${selectedDivision}`);
                    return (
                      <td
                        key={d.code}
                        className="p-2 border-l border-slate-200 dark:border-slate-800 align-top w-40"
                      >
                        {slot ? (
                          <button
                            type="button"
                            onClick={() => openEditModal(slot)}
                            className="w-full text-left p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 hover:border-blue-700 dark:hover:border-blue-500 hover:bg-blue-50/40 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                          >
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {slot.subject}
                            </div>
                            <div className="text-xs text-slate-600 dark:text-slate-300 truncate mt-0.5">
                              {slot.teacherName}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1 truncate">
                              {slot.teacherId}
                              {slot.room ? ` · ${slot.room}` : ''}
                            </div>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openCreateModal(d.code, p.code, selectedDivision)}
                            className="w-full h-16 rounded-lg border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-400 dark:text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 hover:border-blue-300 dark:hover:border-blue-700 hover:bg-blue-50/20 dark:hover:bg-blue-950/20 transition-colors flex items-center justify-center cursor-pointer"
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
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[960px]">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <th className="py-3 px-4 w-36">Period · Faculty</th>
                {DAYS.map((d) => (
                  <th key={d.code} className="py-3 px-3 border-l border-slate-200 dark:border-slate-800">
                    {d.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {PERIODS.map((p) => (
                <tr key={p.code}>
                  <td className="py-3 px-4 align-top bg-slate-50/50 dark:bg-slate-800/40">
                    <div className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">{p.code}</div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {p.time}
                    </div>
                  </td>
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
                        className="p-2 border-l border-slate-200 dark:border-slate-800 align-top w-40"
                      >
                        {primarySlot ? (
                          <button
                            type="button"
                            onClick={() => openEditModal(primarySlot)}
                            className="w-full text-left p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 hover:border-blue-700 dark:hover:border-blue-500 transition-colors cursor-pointer"
                          >
                            <div className="text-xs font-bold text-blue-700 dark:text-blue-400">
                              Division {primarySlot.division}
                            </div>
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                              {primarySlot.subject}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1 truncate">
                              {primarySlot.room || 'Room unassigned'}
                            </div>
                          </button>
                        ) : (
                          <div className="h-16 flex items-center justify-center text-xs text-slate-300 dark:text-slate-600">
                            Free
                          </div>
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

      {/* Assign / Edit Timetable Slot Modal with Real-Time Clash Checker */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 dark:bg-slate-950/75">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {editingSlot
                  ? `Edit Timetable Slot (${editingSlot.day} ${editingSlot.period} · Div ${editingSlot.division})`
                  : 'Assign Timetable Slot'}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSlot} className="p-6 space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Day</label>
                  <select
                    value={formDay}
                    onChange={(e) => setFormDay(e.target.value as DayCode)}
                    className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    {DAYS.map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Period</label>
                  <select
                    value={formPeriod}
                    onChange={(e) => setFormPeriod(e.target.value as PeriodCode)}
                    className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    {PERIODS.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.code} ({p.time})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Division (A–F)
                  </label>
                  <select
                    value={formDivision}
                    onChange={(e) => setFormDivision(e.target.value as DivisionId)}
                    className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    {DIVISIONS.map((div) => (
                      <option key={div} value={div}>
                        Division {div}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Assigned Teacher
                </label>
                <select
                  required
                  value={formTeacherId}
                  onChange={(e) => setFormTeacherId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg"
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Subject</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={formSubject}
                    onChange={(e) => setFormSubject(e.target.value)}
                    placeholder="e.g. Operating Systems"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-lg focus:border-blue-700 dark:focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Room / Lab (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={formRoom}
                    onChange={(e) => setFormRoom(e.target.value)}
                    placeholder="e.g. CS-304"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-lg focus:border-blue-700 dark:focus:border-blue-500"
                  />
                </div>
              </div>

              {/* Automatic Clash Verification Feedback */}
              {liveClashStatus.hasClash ? (
                <div className="p-3.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-red-800 dark:text-red-300">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    Automatic Clash Check Blocked Assignment
                  </div>
                  {liveClashStatus.divisionClash && (
                    <p className="text-xs text-red-700 dark:text-red-300">
                      <span className="font-semibold">Division Clash:</span> Division{' '}
                      {formDivision} already has {liveClashStatus.divisionClash.subject} with{' '}
                      {liveClashStatus.divisionClash.teacherName} (
                      {liveClashStatus.divisionClash.teacherId}) on {formDay} {formPeriod}.
                    </p>
                  )}
                  {liveClashStatus.teacherClash && (
                    <p className="text-xs text-red-700 dark:text-red-300">
                      <span className="font-semibold">Teacher Clash:</span>{' '}
                      {liveClashStatus.teacherClash.teacherName} (
                      {liveClashStatus.teacherClash.teacherId}) is already scheduled in Division{' '}
                      {liveClashStatus.teacherClash.division} (
                      {liveClashStatus.teacherClash.subject}) on {formDay} {formPeriod}.
                    </p>
                  )}
                </div>
              ) : (
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-lg flex items-center gap-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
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
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-lg hover:bg-red-100 dark:hover:bg-red-950 cursor-pointer"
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
                    className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || liveClashStatus.hasClash || !formTeacherId}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-700 dark:bg-blue-600 rounded-lg hover:bg-blue-800 dark:hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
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
