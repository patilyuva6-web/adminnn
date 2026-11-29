export type Meridiem = 'AM' | 'PM';

export interface Time12Parts {
  hour12: number; // 1 - 12
  minute: number; // 0 - 59
  meridiem: Meridiem;
}

const TIME_24_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTime24(value: string): boolean {
  return TIME_24_RE.test(value.trim());
}

export function time24ToMinutes(value: string): number {
  const match = TIME_24_RE.exec(value.trim());
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function time24ToDecimalHour(value: string): number {
  return time24ToMinutes(value) / 60;
}

export function time24To12Parts(value: string): Time12Parts {
  const match = TIME_24_RE.exec(value.trim());
  if (!match) {
    return { hour12: 9, minute: 0, meridiem: 'AM' };
  }
  const hour24 = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem: Meridiem = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return { hour12, minute, meridiem };
}

export function time12PartsTo24(parts: Time12Parts): string {
  const safeHour12 = Math.min(12, Math.max(1, Math.floor(parts.hour12)));
  const safeMinute = Math.min(59, Math.max(0, Math.floor(parts.minute)));
  let hour24 = safeHour12 % 12;
  if (parts.meridiem === 'PM') {
    hour24 += 12;
  }
  return `${String(hour24).padStart(2, '0')}:${String(safeMinute).padStart(2, '0')}`;
}

export function formatTime12h(time24: string): string {
  const match = TIME_24_RE.exec(time24.trim());
  if (!match) return time24;
  const { hour12, minute, meridiem } = time24To12Parts(time24);
  return `${hour12}:${String(minute).padStart(2, '0')} ${meridiem}`;
}

export function formatTimeRange12h(startTime24: string, endTime24: string): string {
  return `${formatTime12h(startTime24)} – ${formatTime12h(endTime24)}`;
}
