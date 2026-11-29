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
  TIMETABLE_TIMES_UPDATED: { label: 'Class Times Updated', tone: 'info' },
  DIVISION_CLASS_MODE_CHANGED: { label: 'Class Mode Toggled', tone: 'info' },
  DIVISION_BREAK_CODE_UPDATED: { label: 'Division Break Code Updated', tone: 'neutral' },
  CONNECTED_APP_UPDATED: { label: 'Connected App Updated', tone: 'info' },
  ROLE_LINK_CREATED: { label: 'Client Account Linked', tone: 'success' },
  ROLE_LINK_UPDATED: { label: 'Client Access Toggled', tone: 'neutral' },
  ROLE_LINK_DELETED: { label: 'Client Link Removed', tone: 'danger' },
  ECOSYSTEM_SYNCED: { label: 'Apps & Schedules Synced', tone: 'info' },
};

const CATEGORY_LABELS: Record<AuditCategory, string> = {
  student: 'Students',
  teacher: 'Teachers',
  timetable: 'Timetable',
  division: 'Divisions',
  monitor: 'Monitor',
  apps: 'Connected Apps',
};

function getActionTextClass(_tone: 'danger' | 'warning' | 'info' | 'success' | 'neutral'): string {
  return 'text-black dark:text-white';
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
        l.action === 'TIMETABLE_SLOT_DELETED' ||
        l.action === 'ROLE_LINK_DELETED'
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
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-neutral-200 dark:divide-neutral-800">
        <div className="p-5">
          <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
            Recorded Audit Events
          </div>
          <div className="text-2xl font-bold text-black dark:text-white font-mono tabular-nums">
            {loading ? '—' : stats.total}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
            Deletions & Removals
          </div>
          <div className="text-2xl font-bold text-black dark:text-white font-mono tabular-nums">
            {loading ? '—' : stats.deletions}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
            Password Resets
          </div>
          <div className="text-2xl font-bold text-black dark:text-white font-mono tabular-nums">
            {loading ? '—' : stats.passwordResets}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
            Timetable Updates
          </div>
          <div className="text-2xl font-bold text-black dark:text-white font-mono tabular-nums">
            {loading ? '—' : stats.timetableChanges}
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search audit logs by target ID, admin email, action, or details"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, admin email, or event..."
              className="pl-9 pr-8 py-2 text-sm bg-neutral-50 dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-lg w-72 focus:bg-white dark:focus:bg-black focus:border-black dark:focus:border-white"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear log search"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-neutral-900 rounded-lg overflow-x-auto border border-neutral-200 dark:border-neutral-800">
            {(
              [
                ['ALL', 'All'],
                ['student', 'Students'],
                ['teacher', 'Teachers'],
                ['timetable', 'Timetable'],
                ['division', 'Divisions'],
                ['monitor', 'Monitor'],
                ['apps', 'Apps'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCategoryFilter(key)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  categoryFilter === key
                    ? 'bg-black dark:bg-white text-white dark:text-black'
                    : 'text-black dark:text-white hover:bg-neutral-200 dark:hover:bg-neutral-800'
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
            className="px-3 py-2 text-xs font-medium bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-lg text-black dark:text-white"
          >
            <option value="ALL">All Event Types</option>
            <option value="deletions">Deletions Only</option>
            <option value="resets">Password Resets Only</option>
            <option value="timetable">Timetable Updates</option>
            <option value="accounts">Account Changes</option>
            <option value="monitor">Break Codes & Class Mode</option>
          </select>
        </div>

        <div className="inline-flex items-center gap-2 text-xs text-black dark:text-white">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>Append-only audit trail</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{filteredLogs.length} shown</span>
        </div>
      </div>

      {/* Audit Log Table */}
      <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-10 bg-neutral-100 dark:bg-neutral-900 rounded animate-pulse" />
            ))}
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <h3 className="text-base font-semibold text-black dark:text-white mb-1">
              {logs.length === 0 ? 'No Audit Entries Recorded Yet' : 'No Matching Audit Logs'}
            </h3>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 max-w-md mx-auto">
              {logs.length === 0
                ? 'Administrative actions such as student deletions, password resets, and master timetable updates will appear here automatically.'
                : 'Adjust your search query, category tab, or event type filter to inspect other audit records.'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Module</th>
                  <th className="py-3 px-4">Target ID</th>
                  <th className="py-3 px-4">Summary</th>
                  <th className="py-3 px-4">Admin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
                {filteredLogs.map((log) => {
                  const meta = ACTION_META[log.action] ?? {
                    label: log.action,
                    tone: 'neutral' as const,
                  };
                  const createdDate = log.createdAt ? log.createdAt.toDate() : null;
                  return (
                    <tr
                      key={log.id}
                      className="hover:bg-neutral-50 dark:hover:bg-neutral-900 transition-colors"
                    >
                      <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                        {createdDate
                          ? `${createdDate.toLocaleDateString()} · ${createdDate.toLocaleTimeString([], {
                              hour: 'numeric',
                              minute: '2-digit',
                              second: '2-digit',
                              hour12: true,
                            })}`
                          : 'Pending sync'}
                      </td>
                      <td className="py-2.5 px-4 text-xs font-semibold whitespace-nowrap">
                        <span className={getActionTextClass(meta.tone)}>{meta.label}</span>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-black dark:text-white whitespace-nowrap">
                        {CATEGORY_LABELS[log.category] ?? log.category}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs font-semibold text-black dark:text-white whitespace-nowrap">
                        {log.targetId}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-black dark:text-white max-w-md">
                        {log.summary}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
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
