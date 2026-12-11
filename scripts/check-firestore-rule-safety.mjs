#!/usr/bin/env node
/**
 * Guard against accidentally deploying a permissive Firestore ruleset.
 * This check reads repository files only. It NEVER reads or changes live rules.
 *
 * node scripts/check-firestore-rule-safety.mjs           # CI check
 * node scripts/check-firestore-rule-safety.mjs --release # strict preflight
 *
 * The strict preflight intentionally fails until a separately reviewed
 * production rules candidate is committed and all cutover prerequisites pass.
 */
import { existsSync, readFileSync } from 'node:fs';

const candidates=[
  'tests/managed-users/firestore.emulator.rules',
  'config/firestore.clock-registry.rules'
];
const managedCutover='config/firestore.default.managed-cutover.rules';
if (existsSync(managedCutover)) candidates.push(managedCutover);
const production='config/firestore.default.production.rules';
if (existsSync(production)) candidates.push(production);
const errors=[];
for (const file of candidates) {
  if (!existsSync(file)) { errors.push('Missing rules file: '+file); continue; }
  const raw=readFileSync(file,'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,'');
  if (/allow\s+(?:read\s*,\s*write|write\s*,\s*read|read|write|get|list|create|update|delete)\s*:\s*if\s+true\s*;/i.test(raw)) {
    errors.push(file+': unconditional client access is prohibited');
  }
  if (!/match\s*\/\{document=\*\*\}\s*\{\s*allow\s+read\s*,\s*write\s*:\s*if\s+false\s*;\s*\}/.test(raw)) {
    errors.push(file+': missing default-deny catch-all');
  }
}
if (existsSync(managedCutover)) {
  const normalize=file=>readFileSync(file,'utf8')
    .replace(/\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*/g,'')
    .replace(/\\s+/g,'');
  if (normalize(managedCutover)!==normalize('tests/managed-users/firestore.emulator.rules')) {
    errors.push('Managed cutover rules differ from emulator-tested rules; synchronize and test first.');
  }
}
if (process.argv.includes('--release')) {
  if (!existsSync(production)) errors.push('No production (default) rules candidate has been reviewed/committed.');
  errors.push('Release requires manual approval of identity coverage, emulator integration, rollback, and staged cutover; this script cannot grant that approval.');
}
for (const failure of errors) console.error('SECURITY GATE: '+failure);
if (errors.length) process.exitCode=1;
else console.log('PASS: repository Firestore rules candidates have no unconditional access and default-deny unmatched paths. This does NOT validate live rules or release readiness.');
