#!/usr/bin/env node
/**
 * Static Firestore access discovery for planning the (default) database cutover.
 *
 * Run: node scripts/audit-firestore-access.mjs [--json]
 * Reads source files only. No SDK initialization, credentials, network, or data access.
 * This is conservative evidence, NOT a complete authorization proof: computed
 * collection paths, aliases, service abstractions and dynamic methods need review.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, extname } from 'node:path';

const roots = ['src', 'server'];
const rootFiles = ['server.ts'];
const extensions = new Set(['.ts', '.tsx', '.js', '.mjs']);
const firestoreSignals = /(?:\b(?:db|database|firestore|firestoreDb|getServerFirestore|getFirestore)\b|from\s*['"][^'"]*firebase|\.collection\s*\(|\.doc\s*\()/i;
const methodPattern = /\.\s*(collection|doc|onSnapshot|get|set|add|update|delete|batch|runTransaction|writeBatch|where|orderBy|limit|onSnapshot)\s*\(/g;
const collectionPattern = /\.\s*(collection|doc)\s*\(\s*(?:'([^']*)'|"([^"]*)"|`([^`]*)`|([a-zA-Z_$][\w.$]*))\s*\)/g;
function listSources(directory) {
  const files = [];
  for (const entry of readdirSync(directory, {withFileTypes:true})) {
    const path = join(directory,entry.name);
    if (entry.isDirectory()) files.push(...listSources(path));
    else if (entry.isFile() && extensions.has(extname(path))) files.push(path);
  }
  return files;
}
export function scanSource(filename, source, client) {
  const lines = source.split(/\r?\n/);
  const evidence = [];
  for (let i=0;i<lines.length;i++) {
    const line = lines[i];
    if (!firestoreSignals.test(line) && !/(?:\.\s*(?:get|set|update|delete|onSnapshot|batch|runTransaction)\s*\()/.test(line)) continue;
    // Look back through the preceding chained statements, not only the current line.
    const start=Math.max(0,i-12);
    const context=lines.slice(start,i+1).join('\n');
    const methods=[...line.matchAll(methodPattern)].map(x=>x[1]);
    const expressions=[...context.matchAll(collectionPattern)].map(x=>({
      kind:x[1],
      segment:x[2]??x[3]??x[4]??x[5],
      dynamic: x[5] !== undefined || (x[4] !== undefined && x[4].includes('${'))
    }));
    if (!methods.length && !line.includes('getFirestore(') && !line.includes('firebase.firestore(')) continue;
    const paths=expressions.slice(-10).map(x=> x.dynamic ? '{dynamic:'+x.segment+'}' : x.segment);
    evidence.push({file:filename,line:i+1,context:client?'browser':'server',methods,
      possiblePath:paths.join('/'),statement:line.trim().slice(0,240)});
  }
  return evidence;
}
const all=[];
for(const file of rootFiles) {
  const source=readFileSync(file,'utf8');
  all.push(...scanSource(file,source,false));
}
for(const root of roots) {
  for(const path of listSources(root)) {
    const source=readFileSync(path,'utf8');
    if (!firestoreSignals.test(source)) continue;
    const name=relative('.',path).replaceAll('\\','/');
    all.push(...scanSource(name,source,root==='src'));
  }
}
const byFile=Object.groupBy ? Object.groupBy(all,x=>x.file) : all.reduce((m,x)=>(m[x.file]??=[]).push(x),{});
if(process.argv.includes('--json')) {
  process.stdout.write(JSON.stringify({warning:'Static discovery only; dynamic paths and authorization require manual review.',files:Object.keys(byFile).length,operations:all.length,evidence:all},null,2)+'\n');
} else {
  console.log('# Firestore source access inventory (static, non-authoritative)\n');
  console.log('Source files: '+Object.keys(byFile).length+'; operations/evidence: '+all.length);
  console.log('Dynamic paths, imported wrappers, and inferred chains require human review.\n');
  for(const [file,records] of Object.entries(byFile).sort(([a],[b])=>a.localeCompare(b))) {
    console.log('## '+file+' ('+records[0].context+')');
    for(const item of records) {
      const path=item.possiblePath||'(dynamic/unknown)';
      console.log('- L'+item.line+' '+(item.methods.join(', ')||'SDK')+' '+path);
    }
  }
}
