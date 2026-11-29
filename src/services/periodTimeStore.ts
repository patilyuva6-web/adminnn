import {
  PERIODS,
  type PeriodCode,
  type PeriodConfig,
} from '../types/focusguard';
import { formatTimeRange12h, isValidTime24 } from '../utils/timeFormat';

const PERIOD_STORAGE_KEY = 'focusguard_period_schedules_v1';
const SLOT_TIME_STORAGE_KEY = 'focusguard_slot_custom_times_v1';

export interface CustomSlotTimeEntry {
  startTime: string;
  endTime: string;
  time: string;
}

export function loadLocalPeriodScheduleOverrides(): Partial<Record<PeriodCode, PeriodConfig>> {
  try {
    const raw = localStorage.getItem(PERIOD_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PeriodConfig>[];
    if (!Array.isArray(parsed)) return {};
    const result: Partial<Record<PeriodCode, PeriodConfig>> = {};
    for (const item of parsed) {
      if (
        item &&
        item.code &&
        item.startTime &&
        item.endTime &&
        isValidTime24(item.startTime) &&
        isValidTime24(item.endTime)
      ) {
        const def = PERIODS.find((p) => p.code === item.code);
        result[item.code] = {
          code: item.code,
          label: item.label?.trim() || def?.label || item.code,
          startTime: item.startTime,
          endTime: item.endTime,
          time: formatTimeRange12h(item.startTime, item.endTime),
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function loadLocalPeriodSchedules(): PeriodConfig[] {
  const overrides = loadLocalPeriodScheduleOverrides();
  return PERIODS.map((def) => overrides[def.code] ?? def);
}

export function saveLocalPeriodSchedules(periods: PeriodConfig[]): void {
  try {
    localStorage.setItem(PERIOD_STORAGE_KEY, JSON.stringify(periods));
  } catch {
    // Ignore storage access restrictions
  }
}

export function loadLocalSlotCustomTimes(): Record<string, CustomSlotTimeEntry> {
  try {
    const raw = localStorage.getItem(SLOT_TIME_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CustomSlotTimeEntry>;
    if (!parsed || typeof parsed !== 'object') return {};
    const valid: Record<string, CustomSlotTimeEntry> = {};
    for (const [slotId, entry] of Object.entries(parsed)) {
      if (
        entry &&
        typeof entry.startTime === 'string' &&
        typeof entry.endTime === 'string' &&
        isValidTime24(entry.startTime) &&
        isValidTime24(entry.endTime)
      ) {
        valid[slotId] = {
          startTime: entry.startTime,
          endTime: entry.endTime,
          time: formatTimeRange12h(entry.startTime, entry.endTime),
        };
      }
    }
    return valid;
  } catch {
    return {};
  }
}

export function saveLocalSlotCustomTimes(map: Record<string, CustomSlotTimeEntry>): void {
  try {
    localStorage.setItem(SLOT_TIME_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage access restrictions
  }
}
