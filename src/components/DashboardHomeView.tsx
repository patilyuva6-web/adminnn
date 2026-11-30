import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  Lock,
  LockOpen,
  Pencil,
} from 'lucide-react';
import {
  DAYS,
  DIVISIONS,
  type AdminModule,
  type DayCode,
  type DivisionStateRecord,
  type PeriodConfig,
  type StudentRecord,
  type TeacherRecord,
  type TimetableSlotRecord,
} from '../types/focusguard';
import { time24ToDecimalHour } from '../utils/timeFormat';
import { auditMasterTimetable } from '../utils/timetableClash';
import { LoginLogoutCircle } from './LoginLogoutCircle';

interface DashboardHomeViewProps {
  divisions: DivisionStateRecord[];
  students: StudentRecord[];
  teachers: TeacherRecord[];
  timetableSlots: TimetableSlotRecord[];
  periods: PeriodConfig[];
  loading: boolean;
  onNavigate: (module: AdminModule) => void;
  onEditSlot?: (slot: TimetableSlotRecord) => void;
}

function getInitialScheduleWindow(
  periods: PeriodConfig[]
): { day: DayCode; upcomingMinPeriodIdx: number } {
  const now = new Date();
  const jsDay = now.getDay();
  const hourDecimal = now.getHours() + now.getMinutes() / 60;

  if (jsDay === 0) {
    return { day: 'MON', upcomingMinPeriodIdx: 0 };
  }

  const dayMap: DayCode[] = ['MON', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const currentDay = dayMap[jsDay] ?? 'MON';

  const nextPeriodIdx = periods.findIndex(
    (p) => hourDecimal < time24ToDecimalHour(p.endTime)
  );
  if (nextPeriodIdx === -1) {
    const currentIdx = DAYS.findIndex((d) => d.code === currentDay);
    const nextDay = DAYS[(currentIdx + 1) % DAYS.length].code;
    return { day: nextDay, upcomingMinPeriodIdx: 0 };
  }

  return { day: currentDay, upcomingMinPeriodIdx: nextPeriodIdx };
}

export function DashboardHomeView({
  divisions,
  students,
  teachers,
  timetableSlots,
  periods,
  loading,
  onNavigate,
  onEditSlot,
}: DashboardHomeViewProps) {
  const initialWindow = useMemo(() => getInitialScheduleWindow(periods), [periods]);
  const [selectedDay, setSelectedDay] = useState<DayCode>(initialWindow.day);
  const [showAllDayPeriods, setShowAllDayPeriods] = useState(false);

  const stats = useMemo(() => {
    const totalStudents = students.length;
    const activeStudents = students.filter((s) => s.isLoggedIn).length;
    const activePct = totalStudents > 0 ? Math.round((activeStudents / totalStudents) * 100) : 0;

    const assignedTeacherIds = new Set(timetableSlots.map((slot) => slot.teacherId));
    const activeClassModeCount = divisions.filter((d) => d.classModeEnabled).length;
    const activeBreakDivisionsCount = divisions.filter((d) => d.allStudentsBreakActive).length;
    const anomalies = auditMasterTimetable(timetableSlots);

    return {
      totalStudents,
      activeStudents,
      activePct,
      assignedTeachersCount: assignedTeacherIds.size,
      totalTeachers: teachers.length,
      totalSlots: timetableSlots.length,
      activeClassModeCount,
      activeBreakDivisionsCount,
      clashCount: anomalies.length,
    };
  }, [students, teachers, timetableSlots, divisions]);

  const divisionSummaries = useMemo(() => {
    return DIVISIONS.map((div) => {
      const divState = divisions.find((d) => d.division === div);
      const divStudents = students.filter((s) => s.division === div);
      const activeCount = divStudents.filter((s) => s.isLoggedIn).length;
      return {
        division: div,
        total: divStudents.length,
        active: activeCount,
        classModeEnabled: divState?.classModeEnabled ?? false,
        allStudentsBreakCode: divState?.allStudentsBreakCode ?? '0000',
        allStudentsBreakActive: divState?.allStudentsBreakActive ?? false,
      };
    });
  }, [divisions, students]);

  const upcomingSlots = useMemo(() => {
    const periodOrder = new Map(periods.map((p, idx) => [p.code, idx]));
    const minIdx =
      !showAllDayPeriods && selectedDay === initialWindow.day
        ? initialWindow.upcomingMinPeriodIdx
        : 0;

    return timetableSlots
      .filter((slot) => {
        if (slot.day !== selectedDay) return false;
        const pIdx = periodOrder.get(slot.period) ?? 0;
        return pIdx >= minIdx;
      })
      .sort((a, b) => {
        const pDiff = (periodOrder.get(a.period) ?? 0) - (periodOrder.get(b.period) ?? 0);
        if (pDiff !== 0) return pDiff;
        return a.division.localeCompare(b.division);
      });
  }, [timetableSlots, periods, selectedDay, showAllDayPeriods, initialWindow]);

  const teacherAllocation = useMemo(() => {
    const slotsByTeacher = new Map<string, TimetableSlotRecord[]>();
    for (const slot of timetableSlots) {
      const list = slotsByTeacher.get(slot.teacherId) ?? [];
      list.push(slot);
      slotsByTeacher.set(slot.teacherId, list);
    }

    return teachers
      .map((t) => {
        const assigned = slotsByTeacher.get(t.teacherId) ?? [];
        const uniqueDivisions = Array.from(new Set(assigned.map((s) => s.division))).sort();
        return {
          teacher: t,
          slotCount: assigned.length,
          divisions: uniqueDivisions,
        };
      })
      .sort((a, b) => b.slotCount - a.slotCount || a.teacher.name.localeCompare(b.teacher.name));
  }, [teachers, timetableSlots]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-neutral-200 dark:divide-neutral-800">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="p-5">
              <div className="h-3 w-28 bg-neutral-200 dark:bg-neutral-800 rounded animate-pulse mb-3" />
              <div className="h-7 w-20 bg-neutral-100 dark:bg-neutral-900 rounded animate-pulse" />
            </div>
          ))}
        </div>
        <div className="h-64 bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-neutral-200 dark:divide-neutral-800">
        <div className="p-5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
              Login / Logout Across A–F
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold text-black dark:text-white font-mono tabular-nums">
                {stats.activeStudents}
              </span>
              <span className="text-xs text-black dark:text-white font-mono tabular-nums">
                Login · {stats.totalStudents - stats.activeStudents} Logout
              </span>
            </div>
          </div>
          <LoginLogoutCircle
            loginCount={stats.activeStudents}
            logoutCount={stats.totalStudents - stats.activeStudents}
            size={72}
            strokeWidth={8}
            showSublabel={false}
          />
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
            Teachers Assigned
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-black dark:text-white font-mono tabular-nums">
              {stats.assignedTeachersCount}
            </span>
            <span className="text-xs text-neutral-600 dark:text-neutral-400 font-mono tabular-nums">
              / {stats.totalTeachers} faculty · {stats.totalSlots} slots
            </span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
            Class Mode Active
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-black dark:text-white font-mono tabular-nums">
              {stats.activeClassModeCount}
            </span>
            <span className="text-xs text-neutral-600 dark:text-neutral-400 font-mono tabular-nums">
              / 6 divisions · {stats.activeBreakDivisionsCount} on break
            </span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
            Timetable Clash Check
          </div>
          <div className="flex items-center gap-2 text-black dark:text-white">
            {stats.clashCount === 0 ? (
              <CheckCircle2 className="w-5 h-5 shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 shrink-0" />
            )}
            <span className="text-xl font-bold font-mono tabular-nums">
              {stats.clashCount === 0 ? '0 Clashes' : `${stats.clashCount} Clashes`}
            </span>
          </div>
        </div>
      </div>

      {/* Divisions A-F Quick Overview Strip */}
      <section className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-black dark:text-white">
              Division A–F Live Summary
            </h2>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5">
              Active student sessions, Class Mode status, and All-Students break codes
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('monitor')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-black dark:text-white hover:underline cursor-pointer whitespace-nowrap"
          >
            Open Division Monitor
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-neutral-200 dark:bg-neutral-800">
          {divisionSummaries.map((item) => (
            <div
              key={item.division}
              className="bg-white dark:bg-neutral-950 p-5 flex flex-col justify-between gap-4"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-black dark:text-white">
                  Division {item.division}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-black dark:text-white">
                  {item.classModeEnabled ? (
                    <Lock className="w-3.5 h-3.5" />
                  ) : (
                    <LockOpen className="w-3.5 h-3.5" />
                  )}
                  {item.classModeEnabled ? 'Locked' : 'Standby'}
                </span>
              </div>

              <div className="flex items-center gap-5">
                <LoginLogoutCircle
                  loginCount={item.active}
                  logoutCount={item.total - item.active}
                  size={88}
                  strokeWidth={9}
                  showSublabel={true}
                />
                <div className="min-w-0 flex-1 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-black dark:text-white font-medium">
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 bg-black dark:bg-white border border-black dark:border-white rounded-xs shrink-0"
                      />
                      Login
                    </span>
                    <span className="font-mono tabular-nums text-sm font-bold text-black dark:text-white">
                      {item.active}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-black dark:text-white font-medium">
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 bg-white dark:bg-black border border-black dark:border-white rounded-xs shrink-0"
                      />
                      Logout
                    </span>
                    <span className="font-mono tabular-nums text-sm font-bold text-black dark:text-white">
                      {item.total - item.active}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-2.5 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs">
                <span className="text-neutral-600 dark:text-neutral-400">All-Students Code</span>
                <span className="font-mono tabular-nums font-semibold text-black dark:text-white">
                  {item.allStudentsBreakCode}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Main Split: Upcoming Timetable Schedule + Faculty Assignment Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Upcoming Timetable Snapshot (2 cols) */}
        <section className="xl:col-span-2 bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-black dark:text-white">
                Upcoming Timetable Schedule Snapshot
              </h2>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5">
                {selectedDay === initialWindow.day && !showAllDayPeriods
                  ? `Upcoming periods for ${DAYS.find((d) => d.code === selectedDay)?.label}`
                  : `Full schedule for ${DAYS.find((d) => d.code === selectedDay)?.label}`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-neutral-900 rounded-lg border border-neutral-200 dark:border-neutral-800">
                {DAYS.map((d) => (
                  <button
                    key={d.code}
                    type="button"
                    onClick={() => setSelectedDay(d.code)}
                    className={`px-2 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      selectedDay === d.code
                        ? 'bg-black dark:bg-white text-white dark:text-black'
                        : 'text-black dark:text-white hover:bg-neutral-200 dark:hover:bg-neutral-800'
                    }`}
                  >
                    {d.code}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => onNavigate('timetable')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-black dark:text-white hover:underline cursor-pointer whitespace-nowrap ml-1"
              >
                Edit Timetable
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {selectedDay === initialWindow.day && initialWindow.upcomingMinPeriodIdx > 0 && (
            <div className="px-5 py-2.5 bg-neutral-50 dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs">
              <span className="text-black dark:text-white inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                {showAllDayPeriods
                  ? 'Showing all periods for today'
                  : `Showing upcoming periods from ${periods[initialWindow.upcomingMinPeriodIdx]?.code ?? 'P1'} onward`}
              </span>
              <button
                type="button"
                onClick={() => setShowAllDayPeriods((v) => !v)}
                className="font-medium text-black dark:text-white hover:underline cursor-pointer"
              >
                {showAllDayPeriods ? 'Show Upcoming Only' : 'Show Full Day'}
              </button>
            </div>
          )}

          {upcomingSlots.length === 0 ? (
            <div className="py-14 px-6 text-center">
              <CalendarClock className="w-8 h-8 text-neutral-400 dark:text-neutral-600 mx-auto mb-2.5" />
              <h3 className="text-sm font-semibold text-black dark:text-white mb-1">
                No Upcoming Timetable Slots on {DAYS.find((d) => d.code === selectedDay)?.label}
              </h3>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 mb-4">
                Assign faculty members to Divisions A–F in the Master Timetable Editor to populate
                this schedule.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('timetable')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 cursor-pointer"
              >
                Open Master Timetable
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium text-neutral-600 dark:text-neutral-400">
                    <th className="py-2.5 px-4">Period</th>
                    <th className="py-2.5 px-4">Division</th>
                    <th className="py-2.5 px-4">Subject</th>
                    <th className="py-2.5 px-4">Assigned Teacher</th>
                    <th className="py-2.5 px-4">Room</th>
                    {onEditSlot && <th className="py-2.5 px-4 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
                  {upcomingSlots.slice(0, 12).map((slot) => {
                    const periodMeta = periods.find((p) => p.code === slot.period);
                    const displayTime = slot.customTime || periodMeta?.time;
                    return (
                      <tr
                        key={slot.id}
                        className="hover:bg-neutral-50 dark:hover:bg-neutral-900 transition-colors"
                      >
                        <td className="py-2.5 px-4 font-mono text-xs text-black dark:text-white whitespace-nowrap">
                          <span className="font-semibold">{slot.period}</span>
                          {displayTime && (
                            <span className="text-neutral-500 dark:text-neutral-400 ml-1.5 tabular-nums">
                              {displayTime}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs font-semibold text-black dark:text-white whitespace-nowrap">
                          Division {slot.division}
                        </td>
                        <td className="py-2.5 px-4 text-sm font-medium text-black dark:text-white">
                          {slot.subject}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-black dark:text-white">
                          {slot.teacherName}{' '}
                          <span className="font-mono text-neutral-500 dark:text-neutral-400">
                            ({slot.teacherId})
                          </span>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-neutral-600 dark:text-neutral-400">
                          {slot.room || '—'}
                        </td>
                        {onEditSlot && (
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => onEditSlot(slot)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {upcomingSlots.length > 12 && (
                <div className="px-5 py-3 border-t border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400 flex items-center justify-between">
                  <span>Showing first 12 of {upcomingSlots.length} scheduled slots</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('timetable')}
                    className="font-medium text-black dark:text-white hover:underline cursor-pointer"
                  >
                    View All in Timetable
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Faculty Allocation Summary (1 col) */}
        <section className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-black dark:text-white">
                Faculty Assignment Load
              </h2>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5">
                {stats.assignedTeachersCount} assigned · {stats.totalTeachers} total
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('teachers')}
              className="inline-flex items-center gap-1 text-xs font-medium text-black dark:text-white hover:underline cursor-pointer whitespace-nowrap"
            >
              Manage
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {teacherAllocation.length === 0 ? (
            <div className="py-12 px-5 text-center">
              <p className="text-xs text-neutral-600 dark:text-neutral-400 mb-3">
                No teachers registered yet.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('teachers')}
                className="px-3.5 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 cursor-pointer"
              >
                Add Teachers
              </button>
            </div>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {teacherAllocation.slice(0, 8).map(({ teacher, slotCount, divisions: divs }) => (
                <div
                  key={teacher.teacherId}
                  className="px-5 py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-black dark:text-white truncate">
                      {teacher.name}
                    </div>
                    <div className="text-xs text-neutral-600 dark:text-neutral-400 truncate">
                      <span className="font-mono">{teacher.teacherId}</span> · {teacher.department}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-mono tabular-nums font-semibold text-black dark:text-white">
                      {slotCount} slots
                    </div>
                    <div className="text-[11px] font-mono text-neutral-600 dark:text-neutral-400">
                      {divs.length > 0 ? `Div ${divs.join(', ')}` : 'Unassigned'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
