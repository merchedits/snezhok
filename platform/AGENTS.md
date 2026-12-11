# Snezhok platform engineering contract

This file applies to every file below `platform/`.

Before changing product code, read `docs/DEVELOPMENT_WORKFLOW.md` and
`docs/ENGINEERING_GUIDELINES.md` completely. Follow the workflow's proportional
evidence pass before choosing an implementation: inspect the existing path and
history, consult current authoritative guidance, and evaluate mature reuse or
open-source options when relevant. Do not implement the first plausible fix.

Classify delivery before testing. A request to publish for the owner to try is a
tester candidate by default and receives focused validation plus mandatory
artifact safety checks, not the stable-release suite. Production server/data
changes and explicit stable releases retain their full gates. Report what is
unverified and never turn missing physical-device evidence into a claim that a
candidate is complete.

After each completed owner-requested change round whose automated checks pass,
automatically commit explicit `platform/` paths, push to
`origin/codex/production-rewrite`, trigger immediate live deployment via
`sudo systemctl start snezhok-autodeploy.service` (which also runs every 2
minutes on `snezhok-autodeploy.timer` through `deploy-production.sh`), and
publish updated Windows desktop and Android installers via
`scripts/deploy/publish-downloads.sh` (plus a signed legacy Android APK when
signing credentials are available). Do not pause to ask permission or wait for
manual pre-deploy testing. Stop only for a real external blocker such as a
failed check, unavailable credentials, or broken infrastructure; complete every
unblocked step and report the exact live status and any missing evidence.

The engineering guideline's MUST and MUST NOT rules are release requirements,
not suggestions. Product, design, reliability, performance, deployment, and
operations documents remain authoritative for their respective domains. When
two rules appear to conflict, preserve user data and security first, then
correctness and recoverability, then performance, and ask the owner before
changing product behavior.

Never modify the dirty legacy repository tree while working on the platform.
Stage explicit `platform/` paths only.
