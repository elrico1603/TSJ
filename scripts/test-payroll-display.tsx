import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getDailyCombinedRecords, formatPayrollTime, payrollCsv } from '../src/utils/payroll';
import { EmployeeDetailsModal } from '../src/components/EmployeeDetailsModal';
import { ReportPrintTemplate } from '../src/components/ReportPrintTemplate';
import type { Employee, ShiftRecord } from '../src/types';

const date = '2026-10-29';
const shift = (hours: number, clockIn = '07:00', clockOut = '18:20'): ShiftRecord => ({ date, hours, clockIn, clockOut });
const employee = (shifts: ShiftRecord[], extra: Partial<Employee> = {}): Employee => ({
  id: 'synthetic-payroll-fixture', name: 'Test', surname: 'Artisan', role: 'Artisan', personalCode: 'TEST', status: 'Out', isArchived: false,
  todayHours: 0, yesterdayHours: 0, weeklyHours: 0, monthlyHours: 0, history: [], shifts, breaks: [], dateStarted: date, ...extra
});
const summary = (emp: Employee) => getDailyCombinedRecords(emp, date, date);
const noop = () => {};
const emp = employee([shift(11.33)]);
const original = JSON.stringify(emp);
assert.equal(formatPayrollTime(summary(emp).totalRangeClocked), '11h 20m');
assert.equal(formatPayrollTime(summary(emp).totalRangePaid), '10h 20m');
assert.equal(summary(emp).totalRangePaid.toFixed(2), '10.33');
for (const hours of [0, 0.25, 0.5, 1, 2, 4, 8, 9, 11.33, 16, 24]) {
  const day = summary(employee([shift(hours)])).sortedDays[0];
  assert.equal(day.paidHours, Math.max(0, hours - 1));
  assert.equal(formatPayrollTime(day.clockedHours - day.paidHours), formatPayrollTime(Math.min(hours, 1)));
}
// Manual flat and range overrides retain the same authoritative daily deduction.
for (const row of [shift(8, 'Manual', 'Manual'), shift(8, '08:00', '16:00'), shift(8, '22:00', '06:00')]) {
  assert.equal(summary(employee([row])).totalRangePaid, 7);
}
assert.equal(summary(employee([shift(4), shift(4)])).totalRangePaid, 7, 'Deduct once per day, not per shift');
assert.equal(summary(employee([shift(8)], { history: [{ date, hours: 20 }] })).totalRangePaid, 7, 'Shifts supersede legacy history');
assert.equal(summary(employee([], { history: [{ date, hours: 8 }] })).totalRangePaid, 7);
assert.equal(summary(employee([shift(0, '07:00', '')])).totalRangePaid, 0, 'Missing clock-out must not invent duration');
assert.match(payrollCsv(employee([shift(0, '07:00', '')]), date, date), /Review clock-out/);
const now = new Date();
const active = employee([], { status: 'In', shiftStartTime: new Date(now.getTime() - 2 * 3600000).toISOString() });
const today = now.toISOString().slice(0, 10);
assert.equal(getDailyCombinedRecords(active, today, today).totalRangePaid, 1);
assert.match(payrollCsv(active, today, today), /Provisional - active shift/);
assert.equal(getDailyCombinedRecords(emp, '2026-11-01', '2026-11-02').sortedDays.length, 0);
assert.equal(formatPayrollTime(1.999), '2h 00m', 'Minute rounding carries into hours');
assert.equal(formatPayrollTime(NaN), '0h 00m');
const details = renderToStaticMarkup(<EmployeeDetailsModal detailsEmp={emp} startDate={date} endDate={date} setDetailsEmp={noop} markAdvancePaid={noop} setShowEmpDetailsModal={noop} />);
const report = renderToStaticMarkup(<ReportPrintTemplate printingEmployee={emp} startDate={date} endDate={date} formatTime={formatPayrollTime} getDailyCombinedRecords={getDailyCombinedRecords} getDayAbbreviation={() => 'THU'} />);
const csv = payrollCsv(emp, date, date);
for (const rawOutput of [details, report, csv]) {
  const output = rawOutput.replace(/<!--.*?-->/g, "");
  for (const expected of ['11h 20m', '1h 00m', '10h 20m', '10.33']) assert.ok(output.includes(expected), expected);
  assert.match(output.toLowerCase(), /net payable/);
  assert.match(output.toLowerCase(), /decimal hours/);
}
for (const hours of [0.5, 4, 8]) {
  const short = employee([shift(hours)]);
  const html = renderToStaticMarkup(<ReportPrintTemplate printingEmployee={short} startDate={date} endDate={date} formatTime={formatPayrollTime} getDailyCombinedRecords={getDailyCombinedRecords} getDayAbbreviation={() => 'THU'} />);
  assert.ok(html.replace(/<!--.*?-->/g, '').includes('Breaks: ' + formatPayrollTime(Math.min(hours, 1))));
  assert.ok(!html.includes('-30min'));
}
assert.equal(JSON.stringify(emp), original, 'Display and exports cannot mutate employee records');
console.log('PASS payroll regression: durations, overrides, missing/active clock-outs, daily aggregation, history precedence, details, PDF print template and CSV');
