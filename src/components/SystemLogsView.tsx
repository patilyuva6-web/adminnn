import React, { useMemo, useState } from 'react';
import { Search, ShieldCheck, X } from 'lucide-react';
import type { AuditAction, AuditCategory, AuditLogRecord } from '../types/focusguard';

interface SystemLogsViewProps {
  logs: AuditLogRecord[];
  loading: boolean;
}

const ACTION_META: Record<
  AuditAction,
  { label: string; tone: 'danger' | 'warning' | 'info' | 'success' | 'neutral' }
> = {
  STUDENT_CREATED: { label: 'Student Created', tone: 'success' },
  STUDENT_UPDATED: { label: 'Student Updated', tone: 'neutral' },
  STUDENT_PASSWORD_RESET: { label: 'Student Password Reset', tone: 'warning' },
  STUDENT_DELETED: { label: 'Student Account Deleted', tone: 'danger' },
  STUDENT_MONITOR_UPDATED: { label: 'Student Monitor Updated', tone: 'neutral' },
  DIVISION_BREAK_CODES_ROTATED: { label: 'Division Break Codes Rotated', tone: 'info' },
  TEACHER_CREATED: { label: 'Teacher Created', tone: 'success' },
  TEACHER_UPDATED: { label: 'Teacher Updated', tone: 'neutral' },
  TEACHER_PASSWORD_RESET: { label: 'Teacher Password Reset', tone: 'warning' },
  TEACHER_DELETED: { label: 'Teacher Account Deleted', tone: 'danger' },
  TIMETABLE_SLOT_CREATED: { label: 'Timetable Slot Assigned', tone: 'info' },
  TIMETABLE_SLOT_UPDATED: { label: 'Timetable Slot Updated', tone: 'info' },
  TIMETABLE_SLOT_DELETED: { label: 'Timetable Slot Removed', tone: 'danger' },
  DIVISION_CLASS_MODE_CHANGED: { label: 'Class Mode Toggled', tone: 'info' },
  DIVISION_BREAK_CODE_UPDATED: { label: 'Division Break Code Updated', tone: 'neutral' },
};

const CATEGORY_LABELS: Record<AuditCategory, string> = {
  student: 'Students',
  teacher: 'Teachers',
  timetable: 'Timetable',
  division: 'Divisions',
  monitor: 'Monitor',
};

function getActionTextClass(tone: 'danger' | 'warning' | 'info' | 'success' | 'neutral'): string {
  switch (tone) {
    case 'danger':
      return 'text-red-700 dark:text-red-400';
    case 'warning':
      return 'text-amber-700 dark:text-amber-400';
    case 'info':
      return 'text-blue-700 dark:text-blue-400';
    case 'success':
      return 'text-emerald-700 dark:text-emerald-400';
    default:
      return 'text-slate-700 dark:text-slate-300';
  }
}

export function SystemLogsView({ logs, loading }: SystemLogsViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | AuditCategory>('ALL');
  const [actionGroupFilter, setActionGroupFilter] = useState<
    'ALL' | 'deletions' | 'resets' | 'timetable' | 'accounts' | 'monitor'
  >('ALL');

  const stats = useMemo(() => {
    const deletions = logs.filter(
      (l) =>
        l.action === 'STUDENT_DELETED' ||
        l.action === 'TEACHER_DELETED' ||
        l.action === 'TIMETABLE_SLOT_DELETED'
    ).length;
    const passwordResets = logs.filter(
      (l) => l.action === 'STUDENT_PASSWORD_RESET' || l.action === 'TEACHER_PASSWORD_RESET'
    ).length;
    const timetableChanges = logs.filter((l) => l.category === 'timetable').length;
    return {
      total: logs.length,
      deletions,
      passwordResets,
      timetableChanges,
    };
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((log) => {
      if (categoryFilter !== 'ALL' && log.category !== categoryFilter) return false;

      if (actionGroupFilter === 'deletions') {
        if (
          log.action !== 'STUDENT_DELETED' &&
          log.action !== 'TEACHER_DELETED' &&
          log.action !== 'TIMETABLE_SLOT_DELETED'
        ) {
          return false;
        }
      } else if (actionGroupFilter === 'resets') {
        if (
          log.action !== 'STUDENT_PASSWORD_RESET' &&
          log.action !== 'TEACHER_PASSWORD_RESET'
        ) {
          return false;
        }
      } else if (actionGroupFilter === 'timetable') {
        if (log.category !== 'timetable') return false;
      } else if (actionGroupFilter === 'accounts') {
        if (log.category !== 'student' && log.category !== 'teacher') return false;
      } else if (actionGroupFilter === 'monitor') {
        if (log.category !== 'monitor' && log.category !== 'division') return false;
      }

      if (q) {
        const metaLabel = ACTION_META[log.action]?.label.toLowerCase() ?? '';
        const catLabel = CATEGORY_LABELS[log.category]?.toLowerCase() ?? '';
        const matches =
          log.summary.toLowerCase().includes(q) ||
          log.targetId.toLowerCase().includes(q) ||
          log.actorEmail.toLowerCase().includes(q) ||
          log.action.toLowerCase().includes(q) ||
          metaLabel.includes(q) ||
          catLabel.includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [logs, search, categoryFilter, actionGroupFilter]);

  const hasActiveFilters =
    search.trim().length > 0 || categoryFilter !== 'ALL' || actionGroupFilter !== 'ALL';

  const clearAllFilters = () => {
    setSearch('');
    setCategoryFilter('ALL');
    setActionGroupFilter('ALL');
  };

  return (
    <div className="space-y-5">
      {/* Audit KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
            Recorded Audit Events
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
            {loading ? '—' : stats.total}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
            Deletions & Removals
          </div>
          <div className="text-2xl font-bold text-red-700 dark:text-red-400 font-mono tabular-nums">
            {loading ? '—' : stats.deletions}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
            Password Resets
          </div>
          <div className="text-2xl font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums">
            {loading ? '—' : stats.passwordResets}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
            Timetable Updates
          </div>
          <div className="text-2xl font-bold text-blue-700 dark:text-blue-400 font-mono tabular-nums">
            {loading ? '—' : stats.timetableChanges}
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search audit logs by target ID, admin email, action, or details"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, admin email, or event..."
              className="pl-9 pr-8 py-2 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-lg w-72 focus:bg-white dark:focus:bg-slate-950 focus:border-blue-700 dark:focus:border-blue-500"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear log search"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto">
            {(
              [
                ['ALL', 'All'],
                ['student', 'Students'],
                ['teacher', 'Teachers'],
                ['timetable', 'Timetable'],
                ['division', 'Divisions'],
                ['monitor', 'Monitor'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCategoryFilter(key)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  categoryFilter === key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by audit action group"
            value={actionGroupFilter}
            onChange={(e) =>
              setActionGroupFilter(
                e.target.value as
                  | 'ALL'
                  | 'deletions'
                  | 'resets'
                  | 'timetable'
                  | 'accounts'
                  | 'monitor'
              )
            }
            className="px-3 py-2 text-xs font-medium bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
          >
            <option value="ALL">All Event Types</option>
            <option value="deletions">Deletions Only</option>
            <option value="resets">Password Resets Only</option>
            <option value="timetable">Timetable Updates</option>
            <option value="accounts">Account Changes</option>
            <option value="monitor">Break Codes & Class Mode</option>
          </select>
        </div>

        <div className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <span>Append-only audit trail</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{filteredLogs.length} shown</span>
        </div>
      </div>

      {/* Audit Log Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-10 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
            ))}
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-1">
              {logs.length === 0 ? 'No Audit Entries Recorded Yet' : 'No Matching Audit Logs'}
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {logs.length === 0
                ? 'Administrative actions such as student deletions, password resets, and master timetable updates will appear here automatically.'
                : 'Adjust your search query, category tab, or event type filter to inspect other audit records.'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Module</th>
                  <th className="py-3 px-4">Target ID</th>
                  <th className="py-3 px-4">Summary</th>
                  <th className="py-3 px-4">Admin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filteredLogs.map((log) => {
                  const meta = ACTION_META[log.action] ?? {
                    label: log.action,
                    tone: 'neutral' as const,
                  };
                  const createdDate = log.createdAt ? log.createdAt.toDate() : null;
                  return (
                    <tr
                      key={log.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                    >
                      <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {createdDate
                          ? `${createdDate.toLocaleDateString()} · ${createdDate.toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}`
                          : 'Pending sync'}
                      </td>
                      <td className="py-2.5 px-4 text-xs font-semibold whitespace-nowrap">
                        <span className={getActionTextClass(meta.tone)}>{meta.label}</span>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {CATEGORY_LABELS[log.category] ?? log.category}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {log.targetId}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700 dark:text-slate-300 max-w-md">
                        {log.summary}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {log.actorEmail}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
