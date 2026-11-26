import type { Employee } from '../types';

// Extracted from Labor Summary without changing payroll or active-shift rules.
  // South African hours computation (including automatic deductions)
export const getDailyCombinedRecords = (emp: Employee, start: string, end: string) => {
    const rangeShifts = (emp.shifts || []).filter(s => s.date >= start && s.date <= end);
    const shiftDates = new Set(rangeShifts.map(s => s.date));
    const rangeHistory = (emp.history || []).filter(h => h.date >= start && h.date <= end && !shiftDates.has(h.date));

    const dailyMap: Record<string, any> = {};

    rangeHistory.forEach(h => {
      dailyMap[h.date] = {
        date: h.date,
        clockIn: '-',
        clockOut: '-',
        hours: h.hours,
        type: 'history'
      };
    });

    rangeShifts.forEach(s => {
      if (!dailyMap[s.date]) {
        dailyMap[s.date] = {
          date: s.date,
          clockIns: [] as string[],
          clockOuts: [] as string[],
          hours: 0,
          type: 'shift'
        };
      }
      dailyMap[s.date].clockIns.push(s.clockIn);
      dailyMap[s.date].clockOuts.push(s.clockOut);
      dailyMap[s.date].hours += s.hours;
    });

    if (emp.status === 'In' && emp.shiftStartTime) {
      const shiftStart = new Date(emp.shiftStartTime);
      if (!isNaN(shiftStart.getTime())) {
        const shiftStartStr = shiftStart.toISOString().split('T')[0];
        if (shiftStartStr >= start && shiftStartStr <= end) {
          const now = new Date();
          const liveHours = parseFloat(((now.getTime() - shiftStart.getTime()) / 3600000).toFixed(2));
          if (!dailyMap[shiftStartStr]) {
            dailyMap[shiftStartStr] = {
              date: shiftStartStr,
              clockIns: [] as string[],
              clockOuts: [] as string[],
              hours: 0,
              type: 'shift'
            };
          }
          dailyMap[shiftStartStr].clockIns.push(shiftStart.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
          dailyMap[shiftStartStr].clockOuts.push('Active Now');
          dailyMap[shiftStartStr].hours += liveHours;
        }
      }
    }

    const sortedDays = Object.keys(dailyMap).sort().map(date => {
      const dayData = dailyMap[date];
      let clockInDisplay = dayData.clockIn || '-';
      let clockOutDisplay = dayData.clockOut || '-';

      if (dayData.clockIns && dayData.clockIns.length > 0) {
        clockInDisplay = dayData.clockIns.join(' | ');
      }
      if (dayData.clockOuts && dayData.clockOuts.length > 0) {
        clockOutDisplay = dayData.clockOuts.join(' | ');
      }

      const clockedHours = dayData.hours;
      const paidHours = Math.max(0, clockedHours - 1.0); // automatically deduct coffee and lunch breaks (1 hour)

      return {
        date,
        clockIn: clockInDisplay,
        clockOut: clockOutDisplay,
        clockedHours,
        paidHours,
        type: dayData.type
      };
    });

    const totalRangeClocked = sortedDays.reduce((sum, d) => sum + d.clockedHours, 0);
    const totalRangePaid = sortedDays.reduce((sum, d) => sum + d.paidHours, 0);

    return { sortedDays, totalRangeClocked, totalRangePaid };
  };


export const formatPayrollTime = (hours: number): string => {
  const minutes = Math.max(0, Math.round((Number.isFinite(hours) ? hours : 0) * 60));
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
};

export function payrollReviewStatus(clockOut: string): string {
  if (clockOut.includes('Active Now')) return 'Provisional - active shift';
  if (clockOut.split(' | ').some(value => !value || value === '-')) return 'Review clock-out';
  return 'Recorded';
}

export function payrollCsv(emp: Employee, start: string, end: string): string {
  const { sortedDays } = getDailyCombinedRecords(emp, start, end);
  const rows = [['Date', 'Clock In', 'Clock Out', 'Gross hours (h m)', 'Applicable breaks (h m)', 'Net payable hours (h m)', 'Net payable decimal hours', 'Review status']];
  for (const day of sortedDays) rows.push([day.date, day.clockIn, day.clockOut, formatPayrollTime(day.clockedHours), formatPayrollTime(day.clockedHours - day.paidHours), formatPayrollTime(day.paidHours), day.paidHours.toFixed(2), payrollReviewStatus(day.clockOut)]);
  return rows.map(row => row.map(value => '"' + String(value).replace(/"/g, '""') + '"').join(',')).join('\r\n');
}
