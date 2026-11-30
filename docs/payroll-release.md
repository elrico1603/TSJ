# Payroll-only production candidate

Baseline: 00026e4c1ad5da04bb64b188aa4f78950415ea89. Ported from 358bea6.
Net payable is primary; gross, calculated breaks and labelled decimals are separate.
Details, Labor Summary, history, print template and CSV share the unchanged production calculation.
No auth, permissions, Clocking mutation, Firebase/server config, backend, rules, index or schema change.
No experimental biometric assets, enrollment or attendance activation is included.
No new dependencies or lockfile changes. Synthetic regression tests included.

Manual PDF/CSV visual/download checks remain pending. Backups remain incomplete and not restore-tested.
No deployment is authorized. Git branch creation needs normal Windows Git access.
