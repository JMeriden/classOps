# ClassOps — Claude Code Context

## What this is
A multi-user web app for managing a Math IGCSE tutoring operation across multiple schools.
Replaces a Google Sheets system. Three user roles: Admin, Teacher, Assistant.
Full spec: `classops-spec-v2.md` in this folder. Read it for anything not covered here.

---

## Stack
- **Framework:** Next.js (App Router)
- **Database:** PostgreSQL — Railway managed Postgres plugin
- **ORM:** Prisma (with migrations)
- **Auth:** Auth.js v5 (NextAuth) + Prisma adapter — email + password
- **UI:** Tailwind CSS + shadcn/ui
- **Charts:** Recharts
- **PDF:** react-pdf
- **Containerisation:** Docker (Dockerfile for prod, docker-compose for local dev with local Postgres)
- **Deployment:** Railway (Docker deploy + Postgres plugin + cron jobs)
- **PDF parsing:** pdf-parse (text extraction) + Claude API claude-sonnet-4-6 (name extraction from any layout)
- **Batch import:** Prisma `createMany()` for bulk student inserts

---

## User Roles
| Role | Can do |
|---|---|
| **Admin** | Everything. Pay management, user management, all data. |
| **Teacher** | Create/edit lesson plans, topics, assessments. Read-only on all grade/attendance data. Trigger quiz announcements. |
| **Assistant** | Only their assigned classes. Log attendance, parent updates, Classroom uploads, HW submissions, assessment grades, office hours. |

Assistants only see their assigned classes. When a class has 2 assistants, students are split
between them (`student_assistant_assignments` table) — each assistant only sees their sub-group
in HW, grade entry, and office hours. Both see all students for attendance.

---

## Key Business Logic (non-obvious — read carefully)

### Lesson number cascade
Sessions have a `lesson_number` (sequence position) and a `day_off` boolean.
The *displayed* lesson number is computed dynamically: count of non-day-off sessions up to
and including the current one. When `day_off = true`, all subsequent displayed numbers shift
down by 1. No DB writes for the cascade — compute on the fly in queries/components.

### Pay formula
```
total = (classes_covered × 1000)
      - (non_waived_late_incidents × 100)
      + (office_hour_sessions × 100)
      + manual_adjustment
```
All pay multipliers are 1× for now. No exceptions yet.

### Late incident deadlines
| Task | Deadline | Incident type |
|---|---|---|
| Log attendance | 9pm on session day | `attendance` |
| Send parent update | 9pm on session day | `parent_update` |
| Upload to Google Classroom | 9pm on session day | `classroom_upload` |
| Correct HW / enter submission data | 9pm Saturday of that week | `hw_correction` |
| Enter assessment grades | 9pm Saturday of that week | `grade_entry` |

A background cron job fires at 9pm daily and 9pm every Saturday to create `late_incident`
records for missed deadlines. 100 EGP deduction per incident.

### Homework deadline
Auto-set to the date of the next session for that class. Shifts automatically if the next
session is a day-off. Admin or assistant can manually override. Sessions can be marked
"no homework given" — no deadline fires, no missing-submission alerts.

### Grade colour coding
Green/red is **relative to class average for that assessment** — not fixed thresholds.
Compute class average across all submitted grades for the assessment, then:
- Green: student percentage > class average
- Red: student percentage < class average
HW status colours are separate: green = on-time, amber = late, red = missing.

### Past papers (Cambridge)
Assessments with `is_diagnostic = true` are excluded from cumulative student averages
and cross-school topic insights. They appear in grade views but are labelled "Diagnostic".

### WhatsApp messages
Two pre-filled templates — no API sending in v1, just copy-to-clipboard.
1. **Class update** — generated after attendance is submitted for a session.
   Auto-populates: date, class, school, topic, absent students, HW non-submitters,
   new HW description + deadline, upcoming quiz alerts (if assessment within 2 sessions).
2. **Quiz announcement** — triggered by Teacher/Admin when creating an assessment.
   Auto-populates: date, time, topics. Can be sent to multiple classes at once.
Both display in a styled preview panel with a "Copy message" button that flips to
"Copied!" for 2 seconds. After copying: "Mark as sent →" logs the timestamp.

---

## Database Tables (summary)
Full schema with all fields is in `classops-spec-v2.md` Section 4.

| Table | Purpose |
|---|---|
| `schools` | School names |
| `classes` | Class per school + year group + schedule (day/time) |
| `students` | Students per class, with unique code (e.g. C9) |
| `assistants` | Assistant profiles, linked to auth.users |
| `class_assignments` | Assistant ↔ class with date ranges + substitute flag |
| `student_assistant_assignments` | Student ↔ assistant sub-group within a class |
| `topics` | IGCSE syllabus topics, per year group |
| `sessions` | Lesson plan entries (date, topic, lesson_number, day_off) |
| `homework_assignments` | One per session per class, with deadline + no_homework flag |
| `homework_submissions` | Per student per HW: submission date, status, weak points |
| `attendance` | Per student per session: present/absent + logged_at |
| `parent_update_logs` | Per session: sent_at + auto_sent flag |
| `classroom_upload_logs` | Per session: uploaded_at |
| `assessments` | Quiz/midterm/past_paper/exam with max_mark + is_diagnostic |
| `assessment_grades` | Per student per assessment: raw_mark + percentage |
| `office_hour_sessions` | 1-on-1 help sessions: student, assistant, topic, date |
| `late_incidents` | Auto-generated missed deadlines, waiveable by admin |
| `pay_periods` | Monthly pay periods |
| `pay_calculations` | Per assistant per period: base, deductions, bonus, total |
| `activity_log` | Append-only log of every action with actor + timestamp |

---

## Build Order (recommended)
1. Prisma schema (all models) + initial migration + seed script + entrypoint.sh
2. Auth (login, role detection, route protection)
3. Batch import: student PDF upload → Claude API parse → preview table → createMany() insert
   Separate flow: assistant email invite → Auth.js sends setup email → assistant sets password
4. Admin: class + student + assistant management (CRUD)
5. Teacher: lesson plan + day-off cascade + topic management
6. Assistant: attendance logging flow (most critical daily task)
7. Assistant: parent update message generation + copy + mark sent
8. Assistant: Google Classroom upload logging
9. Assistant: homework submission entry
10. Assistant: assessment grade entry
11. Admin: late incident detection (cron) + dashboard alerts
12. Admin: pay calculation + pay period management
13. Admin: office hours logging
14. Insights dashboard (cross-school topic performance, weak points, attendance trends)
15. Monthly report PDF export
16. WhatsApp message templates (class update + quiz announcement)

Build and test each step before moving to the next. Do not scaffold everything at once.

---

## Conventions
- All timestamps stored in UTC, displayed in Cairo local time (Africa/Cairo, UTC+3)
- Student codes are class-scoped (C9 in Y9-Citadel is different from C9 in Y9-Noon)
- `logged_at` fields are always set server-side (`now()`), never trusted from client
- No database-level RLS (that was Supabase). Access control is enforced in server actions and API routes
- Always check session role + class assignment before any data query — assistants must never see other classes or other assistants' data
- Use server components / server actions for all auth-gated data operations — never expose DB queries to the client
- shadcn/ui components throughout — keep UI consistent, don't mix component libraries

---

## Env vars needed
```
# Database
DATABASE_URL=postgresql://user:password@host:5432/classops

# Auth.js
AUTH_SECRET=           # random secret, generate with: openssl rand -base64 32
AUTH_URL=              # full URL of the deployed app e.g. https://classops.up.railway.app

# Cron security
CRON_SECRET=           # shared secret to protect /api/cron/* endpoints
```

## Docker setup
- `Dockerfile` — multi-stage build: deps → build → runner (node:20-alpine)
- `docker-compose.yml` — local dev: app + postgres:16 services
- `prisma/schema.prisma` — single source of truth for DB schema
- `entrypoint.sh` — runs before the Next.js server on every container start:
  ```sh
  #!/bin/sh
  npx prisma migrate deploy   # applies any pending migrations
  exec node .next/standalone/server.js
  ```

## Migrations workflow
- **Locally:** `npx prisma migrate dev --name <description>` → generates migration file in `prisma/migrations/`
- **On Railway:** every deploy rebuilds the image and runs `prisma migrate deploy` via entrypoint — fully automatic
- **Rule:** never edit migration files after they've been committed. Always create a new migration.
- **Seeding:** `prisma/seed.ts` for initial data (topic list, default admin account)

## Railway setup
1. New project → Add service → GitHub repo (or Docker image)
2. Add Postgres plugin → copy DATABASE_URL into app service env vars
3. Set AUTH_SECRET, AUTH_URL, CRON_SECRET env vars
4. Add two cron jobs in Railway:
   - `0 21 * * *` → POST `https://your-app.up.railway.app/api/cron/check-late-incidents` (daily 9pm)
   - `0 21 * * 6` → POST same URL with `{ "weekly": true }` (Saturday 9pm)
   Cron requests must include header `Authorization: Bearer $CRON_SECRET`

---

## Current status
[x] Step 1 — Prisma schema (all models + lesson-plan template), entrypoint.sh, Dockerfile,
    docker-compose.yml, .env, seed (admin + 10 schools + 18 topics), initial migration applied.
    App builds clean. Local Postgres 17 running on localhost:5432.
[x] Step 2 — Auth.js v5 (Credentials + JWT, 7-day) with edge-safe split config (auth.config.ts
    + auth.ts), Prisma adapter, login logs an activity entry. proxy.ts (Next 16 rename of
    middleware) + auth-guards.ts enforce roles: admin=all, teacher=admin area minus
    pay/users/activity, assistant=/my only (admin may view /my). Verified via runtime smoke test.
    Login page + sign-out wired. Dev test accounts: scripts/dev-users.ts.
[x] Step 3 — Batch import + onboarding.
    • Student PDF import: /api/import/parse-pdf (admin-only; pdf-parse v2 -> claude-sonnet-4-6
      name extraction, PDF discarded) + editable preview table + importStudents() (createMany,
      skipDuplicates, name/code dedupe, syncs studentCount). Route guards verified; live
      PDF→names parse NOT yet tested (needs ANTHROPIC_API_KEY + a real class-list PDF).
    • Assistant onboarding: invite (single + bulk) -> VerificationToken -> /set-password
      self-setup. No SMTP in v1 — admin copies the generated link (email send slots in later).
      Verified end-to-end: login blocked pre-setup, succeeds post-setup, token is single-use.
[~] Step 4a — Admin CRUD: schools (create), classes (create/edit/activate with school +
    year group + schedule{day,time} + planStartDate + notes), manual student add/deactivate
    (active-only roster, studentCount synced). Read paths + role guards verified over HTTP
    (admin sees create forms; teacher read-only; assistant blocked). DAYS/YEAR_GROUPS live in
    lib/constants.ts (a "use server" file may only export async fns). Write server actions are
    build-verified but not yet exercised in a live browser request.
[x] Step 4b — assistant↔class assignment (max 2 active/class) + auto-divide students
    (lib/divide.ts: alphabetical halves, first assistant gets the extra; unit-tested).
    Late-imported students auto-assign to the smaller sub-group (hooked into add/import).
    /classes/[id]/assistants UI: assign, end, auto-divide, sub-group view. Verified
    end-to-end in browser (3/2 split; new student → smaller group). Added placeholder
    pages for lesson-plan/insights/activity/settings so the admin sidebar has no dead links.
    Also dropped next/font/google (Geist) -> system fonts so builds need no network.
[~] Step 5a — Teacher topics + lesson-plan authoring. Topic CRUD per year group
    (actions/topics.ts) and the shared per-year-group plan (LessonPlan + ordered
    LessonPlanItem) via actions/lesson-plan.ts (add/remove/reorder; reorder renumbers
    1..n in a transaction with an offset pass to dodge @@unique([planId,sequence])).
    /lesson-plan UI with Y9/Y10/S1 tabs. Verified in-browser (add lessons + reorder).
    Codes: number now uses crypto.getRandomValues (was Math.random); report-order
    anonymity deferred to the reporting step.
[x] Step 5b — generateSessions(classId): materializes per-class ClassSessions from the
    year-group plan + schedule weekday + planStartDate (lib/sessions.ts dates; one per plan
    item, weekly). Regenerate blocked once attendance exists. Day-off mark/clear (admin-only)
    + dynamic lesson numbering (lib/lesson-number.ts) — both unit-tested. /classes/[id]/sessions
    UI. Verified in-browser: 4 weekly Sundays generated; day-off on #2 -> numbers [1,—,2,3].
[x] Step 5c — /progress: cross-class lesson-plan progress (admin+teacher, sidebar link).
    Per class: lessons delivered (non-day-off sessions dated <= today) of total, grouped by
    year group; "Behind by N" relative to the furthest-along class in the cohort, else
    "On track". Verified in-browser (Citadel 6/6 On track; Noon 5/5 Behind by 1 via a day-off).
    Step 5 (Teacher area) complete.
[x] Step 6 — Assistant attendance logging (first assistant-facing flow). /my (assigned
    classes) -> /my/classes/[id] (sessions) -> /my/classes/[id]/attendance/[sessionId]:
    full-class roster, default-present checkboxes, submit (upsert), "Logged at <Cairo>" +
    on-time/late banner. lib/datetime.ts (date-fns-tz): sessionDeadline = 9pm Africa/Cairo on
    the session day; isLate; formatCairo. Assistants only (admin view read-only). NOTE:
    late_incident *records* are deferred to Step 11 (cron) — Step 6 only records + displays
    lateness. Attendance is only loggable once the class has STARTED: sessionStart =
    schedule.time on the session day (Cairo); future sessions show "Upcoming" (no link) and
    the page/action refuse early submits. Verified in-browser: future -> Upcoming/gated,
    today (after start) -> On time, past -> Late; statuses persisted.
[x] Step 7 — Assistant parent-update message. lib/whatsapp/class-update.ts builds Message A
    (date/class/school/topic + absentees BY CODE for privacy; HW/quiz sections omitted until
    Steps 9/10 add that data). /my/classes/[id]/parent-update/[sessionId]: styled preview,
    Copy-to-clipboard (Copied! 2s), Mark-as-sent -> ParentUpdateLog.sentAt with on-time/late vs
    9pm. Gated like attendance (after start, not day-off). Linked from the attendance page.
    Verified in-browser end-to-end (absent C11 in message, copy flip, sent=Late after 9pm).
[x] Step 7b — Class-update message now lists absentees BY NAME (codes are for grade reports
    only; see student-code-privacy). Attendance page gained a "Lesson details" form
    (actions/lesson-details.ts): topic covered (sets session.topicId), homework (description +
    due date, default deadline = next session date; or "no homework" -> HomeworkAssignment),
    and a quiz/announcement note (session.messageNotes). These feed the message and are omitted
    when blank. Verified: message showed name + topic + HW + Due + quiz note.
[x] Step 8 — Google Classroom upload logging. actions/classroom-upload.ts
    markClassroomUploaded -> ClassroomUploadLog.uploadedAt (+ optional notes), gated like the
    other session tasks (after start, not day-off, assistant). "Google Classroom" section on the
    attendance page shows mark button + on-time/late vs 9pm. Build-verified; flow is identical to
    the browser-verified parent-update mark-sent.
[x] Step 9 — Homework submission entry. lib/datetime.saturdayDeadline (9pm Cairo on the
    Sun–Sat week's Saturday) + lib/homework.hwStatus (on_time/late/missing/pending(null)) —
    both unit-tested. actions/homework.submitHomeworkSubmissions: per the assistant's SUB-GROUP
    (getVisibleStudentIds), upsert HomeworkSubmission (submission date + weak points), auto
    status, pending rows skipped. /my/classes/[id]/homework list + /[homeworkId] entry page
    with status badges + on-time/late vs the Saturday deadline. Verified in-browser
    (on_time/late/missing + "Correction logged … On time"). HW assignments come from session
    lesson details (Step 7b). EDIT-AFTER-DEADLINE: loggedAt is set once (create) and never
    bumped on update; correction lateness = the assistant's FIRST entry. So editing after
    Saturday to record a student's own late submission keeps the assistant on-time (verified:
    edited a missing->late student post-Saturday, banner stayed "On time", student became Late).
[x] Step 9b — Completeness gate (accountability). HW entry now requires an EXPLICIT per-student
    choice: "Submitted" (date defaults to due date) or "Not submitted" — no ambiguous blanks.
    A correction is "done" only when ALL sub-group students have a row; until then the page shows
    "Incomplete — N of total reviewed" (never on-time/done). On-time is judged by completion time
    (max first-entry loggedAt, edit-stable). List page shows reviewed/total or "Complete".
    Verified: 1-of-3 entry still Incomplete; 3-of-3 -> "All 3 reviewed … On time".
[x] Step 10 — Assessments + grade entry. actions/assessments.ts create/delete (admin/teacher;
    type/label/date/time/maxMark/topicNotes/isDiagnostic; past_paper auto-diagnostic) +
    /classes/[id]/assessments admin page. actions/assessment-grades.submitGrades: per sub-group,
    rawMark -> percentage, blank=unreviewed, loggedAt create-only. Assistant
    /my/classes/[id]/assessments list + /[assessmentId] entry: client GradeEntryForm with LIVE
    %/colour (green>classAvg, red<, vs server-snapshot avg across ALL students) + live reviewed
    counter; completeness gate + on-time/late vs Saturday deadline. Verified in-browser
    (90/50/70% -> green/red/neutral vs 70% avg; 0/3 Incomplete -> 3/3 On time).
[x] Step 11 — Late-incident detection (cron) + admin dashboard. lib/late-incidents.detectLateIncidents
    (idempotent): daily run -> one incident per active assistant per missed session task
    (attendance/parent_update/classroom_upload, dedupe by assistant+session+type); weekly (Sat)
    run -> hw_correction (per HW due this Sun–Sat week with incomplete sub-group, sessionId set)
    and grade_entry (per assessment this week, sessionId null). /api/cron/check-late-incidents
    (Bearer CRON_SECRET; body {weekly?, date?} — date overrides "now" for testing). lib/roster.ts
    subGroupStudentIds/activeAt. actions/incidents waive/unwaive (admin). Dashboard: stat cards
    (active classes/assistants, sessions this month delivered/planned, open incidents), incidents
    list with waive (reason) + EGP totals, recent activity feed. Verified in-browser + cron curls:
    401 unauth, daily=3, idempotent re-run=0, weekly=2; waive dropped 5/500 -> 4/400 EGP.
[~] Step 12 — Pay periods + calculation. lib/pay.computePayComponents (classesCovered = distinct
    classes with an assignment overlapping the month; base = classes*1000; lateDeductions = sum of
    non-waived incident deductionAmount with deadline in month; officeHoursBonus = office-hour count
    *100). actions/pay: createPayPeriod (generates a PayCalculation per active assistant),
    recalcPayPeriod (refresh after waiving; keeps manual adjustment), setAdjustment, approveCalc,
    sendCalc. /pay (list + open period) and /pay/[periodId] (calc table: base/-deductions/+bonus/
    adjustment/total, approve->send per assistant). Build-verified; browser verification pending in
    the rigorous test pass.
[~] Step 13 — Office hours logging. actions/office-hours.logOfficeHour (assistant, sub-group
    student + date + optional topic/notes/duration -> OfficeHourSession) + deleteOfficeHour.
    /my/classes/[id]/office-hours form + list. +100 EGP bonus already read by lib/pay.
    Build-verified; browser verification in the rigorous test pass.
[~] Step 14 — Insights (admin+teacher). /insights: topic performance bar chart (Recharts,
    client topic-chart.tsx; avg % per topic excl. diagnostics, green>overall avg/red<, ref line),
    attendance rate per class + students with >3 absences flagged, common weak-point keywords
    (tokenised from homework_submissions.weakPoints), assistant activity (incidents, office hours).
    Filters (year group/school/date) deferred. Build-verified; chart runtime check in test pass.
[x] Step 15 — Monthly PDF report. @react-pdf/renderer (serverExternalPackages). lib/reports/
    class-report-data.ts gathers per class+month (sessions w/ display lesson# + attendance rate,
    assessments w/ class avg, student summary BY CODE ordered by code (privacy), homework submission
    rates) + loads public/logos/teacher1.png as a data URI. lib/reports/class-report-doc.tsx
    (Document/Page/Table; logo watermark top-right opacity .5). GET /api/reports/class/[classId]
    ?month=&year= (auth admin/teacher; renderToBuffer -> application/pdf). Download form on the admin
    class overview. Verified: 403 unauth, 200 valid %PDF; extracted text correct (avg 70%, by-code
    rows, 50% attendance/submission). Logo is per-teacher -> becomes the Operation's logo in multi-tenancy.
[x] Step 16 — WhatsApp quiz-announcement (Message B). lib/whatsapp/quiz-announcement.ts:
    buildQuizAnnouncement + friendlyTime (16:00 -> 4:00 PM) + topicsFromNotes (split topicNotes on
    , ; newline into bullets, else topic.title). Per-assessment QuizAnnouncement client (toggle
    preview + copy-to-clipboard) on the /classes/[id]/assessments admin page. Verified builder
    output. NOTE: "Team MO" signature hardcoded -> becomes per-Operation branding in multi-tenancy.
[~] Pre-deploy rework — (1) "Absent" option on assessment grades (committed), (2) multi-slot
    weekly date generator (committed), (3) config centralization: src/lib/config.ts OPERATION_DEFAULTS
    + getConfig() now holds EVERY per-operation tunable (brandName, brandSignature, logoPath,
    currency, timeZone, daily/weekly deadline hour+weekday, perClassSalary, officeHourBonus,
    lateDeduction, payMultiplier). lib/datetime (deadlines/tz), lib/pay (salary/bonus), lib/late-incidents
    (deduction), lib/whatsapp/* (signature), lib/reports (logo path) all read from it. Multi-tenancy
    just makes getConfig() resolve per Operation; the new-teacher form sets these (defaults pre-filled).
[x] Per-day task ownership rework (4 chunks, all committed + browser-verified). DAILY tasks are
    owned per schedule day: lib/responsibility.assignResponsibilities (unit-tested) — 2 assistants
    over multiple weekdays => each weekday owned by one (Tue->A, Thu->B); single weekday => alternate
    by week; day-offs => null. ClassSession gains responsibleAssistantId (stamped at generateSessions,
    re-stamped by reassignResponsibilities on assign/end) + coveredById. lib/schedule (reads new
    {days[]} + legacy {day}); class create/edit now multi-day checkboxes. (1) late-incidents attribute
    a missed daily task to the session OWNER (coveredById ?? responsibleAssistantId), not every
    assistant. (2) assistant /my class view filters sessions into "mine" (owner or unowned) + a
    collapsed "cover a colleague" <details>. (3) COVERAGE: lib/coverage.detectCoverageCandidates flags
    sessions whose daily tasks were logged by a non-owner; admin confirms on the dashboard
    (actions/coverage.confirmCoverage -> coveredById); pay moves +/-coverageAdjustment (config, default
    50) between coverer and owner (lib/pay + PayCalculation.coverageAdjustment column, Coverage column
    on the pay table). Verified end-to-end in-browser: dashboard "Assistant Bee covered Test Assistant"
    -> confirm -> Bee +50/Total 1050, owner -50/Total 950. Seeder: scripts/dev-cov.ts.
[~] FINAL — Multi-tenancy (logical: Operation table + operationId scoping; per-teacher
    personalization). Decisions: only TIMEZONE stays a shared app default, every other tunable is
    per-operation; super-admin uses an operation SWITCHER (cookie-scoped active operation). Chunked:
    • Chunk 1 (committed 536e8b8) — Operation table + operationId on users(nullable=super-admin)/
      schools/classes/assistants/topics/lesson_plans/pay_periods + activity_log(nullable). Composite
      uniques (operationId+yearGroup, operationId+month+year). Migration backfills existing data to a
      seeded default op (Math by Mo, id …0001). lib/operation.currentOperationId(). Create sites stamp
      operationId. Dev scripts excluded from typecheck.
    • Chunk 2 (committed 17cb7d4) — config resolver. lib/config split: APP_LOCALE.timeZone (shared) vs
      OperationConfig + operationConfig(row). lib/operation.resolveConfig()/resolveConfigFor(id).
      datetime deadline helpers take cfg (tz stays sync); pay/late-incidents/whatsapp/reports read
      per-op config (defaults back-stop). Single-tenant behavior unchanged.
    • Chunk 3 (committed b2cf2a1) — auth+scoping. operationId in JWT/session/SessionUser;
      currentOperationId() resolves from session (teacher/assistant) or super-admin active-operation
      cookie (ACTIVE_OPERATION_COOKIE). requireClassAccess enforces class.operationId==current. Scoped
      all admin/teacher list reads (classes/dashboard/users/pay/progress/insights + coverage detection),
      class-detail pages (op-scoped findFirst), reports route. logActivity stamps operationId. Teacher-
      write actions guarded (assessments/sessions/topics/lesson-plan items via assertClassInOperation
      + op checks); assignAssistant requires same-op class+assistant.
    • Chunk 4 (committed b2cf2a1, with chunk 3) — actions/operations.ts (setActiveOperation cookie +
      createOperation = new Operation w/ ALL config + teacher invite link + optional schools).
      /operations super-admin page (list + switch + onboarding form). Nav "Operations" (admin-only) +
      active-op shown in sidebar. routes ADMIN_ONLY_PREFIXES += /operations. Build clean.
    • BROWSER-VERIFIED end-to-end: super-admin sees "Viewing: Math by Mo" + Operations page;
      onboarded a 2nd teacher (Physics by Sara, schools Alpha/Beta) -> Operation+teacher created;
      switched to it -> sidebar "Viewing: Physics by Sara", /classes school dropdown shows ONLY
      Alpha/Beta + 0 classes, /users 0 assistants (Math by Mo data hidden); switched back ->
      Math by Mo's 10 schools + 2 assistants return. Isolation confirmed across schools/classes/users.
      (Dev DB now has a 2nd test operation "Physics by Sara"; harmless — prod seeds only Math by Mo.)
    • TEST PASS DONE: unit suites (responsibility/divide/homework/sessions) all pass; DB checks
      confirmed per-op config persistence + Decimal mapping + cross-entity isolation + default-op
      independence; and the MONEY PATH verified live in-browser — a class+assistant seeded into
      Physics by Sara (perClassSalary 1200) produced a pay base of 1,200 (not the default 1,000),
      proving computePayComponents -> resolveConfigFor(operationId) resolves per-operation config.
    • REMAINING: Railway deploy (user-side: account, Postgres plugin, env vars, cron, one-time seed).
      Full step-by-step in DEPLOY.md (audited Docker/entrypoint/migration/cron; note: prod image has
      no tsx, so seed runs from the dev machine against the Railway DB URL).
[x] DEPLOYED & LIVE — https://classops-production.up.railway.app/ (Railway Docker + Postgres + cron).
    Deploy remote is a SEPARATE GitHub repo: `deploy` -> https://github.com/ClassOpss/classOps.git
    (a friend owns the Railway project + repo). Local `main` is merged into it and `git push deploy main`
    triggers the Railway build. entrypoint runs migrations via `node node_modules/prisma/build/index.js
    migrate deploy` (NOT `npx prisma` — prod image path). DO NOT reset the live admin password — it works.

    Everything below was built AFTER the deploy, on top of the "FINAL" multi-tenancy work. All committed +
    pushed to `deploy main` and browser-tested on the live site unless noted.

    ── Email (real sending, replaces "copy the link") ──
    • Brevo transactional email via REST API (lib/email.ts). Hybrid per-operation sender. Invite links,
      password-setup, and forgot-password now actually email. GOTCHA: Brevo "Authorized IPs" restriction
      must be FULLY OFF ("Deactivate for API keys") — Railway IPs rotate, so a whitelist 401s
      ("unrecognised IP address"). Invite flow surfaces emailError (InviteLink.emailError) to diagnose this.
      Env: BREVO_API_KEY, BREVO_SENDER_EMAIL, BREVO_SENDER_NAME (see Railway service vars).

    ── Auth additions ──
    • Password reset (self-serve): /forgot-password -> emailed token -> /reset-password. Generic login
      error kept ON PURPOSE (never reveal whether email or password was wrong). Login error now renders at
      the TOP of the form, prominent + aria-live, so it shows on mobile (was invisible on phones before).
    • Delete-teacher (super-admin) + per-operation teacher management.

    ── Multi-tenancy polish ──
    • Editable per-operation config in Settings (actions/operation-config.ts): pay/bonus/deduction/
      deadlines/brand/currency all editable in-app (was code-only).
    • Per-assistant salary override: Assistant.perClassSalary (falls back to operation perClassSalary).
    • Class.lmsType enum (google_classroom | ie_learn) — "Classroom upload" task label follows the LMS.
    • archiveAllClasses (actions/classes.ts) — one-click new-school-year reset.

    ── Assistant-facing ──
    • Assistants can edit student phone/email + parentPrefix/parentName/parentNotes; send WhatsApp invites
      (wa.me deep links — NEVER auto-add to groups, that's a ban risk; wa.me/?text= opens the share-picker).
    • Permission pass: assistants can createAssessment + import students for their own classes
      (via requireClassAccess), not just admin.
    • Office-hour APPROVAL: OfficeHourSession.approved — pay counts only approved office hours (admin approves).

    ── Reports pyramid (all @react-pdf/renderer, Helvetica core font ONLY — cannot render emoji/astral glyphs) ──
    • Student report PDF + month-over-month TREND deltas ("+8 pts vs last month" green / "-5 pts" red).
    • Class report PDF (pre-existing, by student code for privacy).
    • Operation report PDF (owner executive summary) — download from the dashboard.
    • Payslip PDF per assistant per pay period.
    • Parent report is a DETAILED per-student PDF: which day/class absent, HW missed, each assessment grade
      with above/at/below class-average flag, plus an assistant free-text note to the parent.

    ── WhatsApp / messaging ──
    • Student + parent CODE messages (studentCodeMessage / parentCodeMessage in lib/invites.ts): opens
      wa.me to the student's and parent's numbers, one tap to send. Assistant + admin task.
    • EMOJI — REAL ROOT CAUSE (re-diagnosed; supersedes the old "build corrupts literals" theory):
      the build does NOT corrupt emoji. Verified byte-for-byte on the LIVE Railway deploy — source,
      server SSR, server runtime, AND the minified client chunk all emit correct UTF-8 (the minifier
      keeps String.fromCodePoint as a renamed runtime call e.g. `i(9989)`; nothing is folded to a bad
      literal; zero U+FFFD in the chunk). fromCodePoint made NO difference vs raw literals — both were
      byte-correct. The actual culprit is WHATSAPP DESKTOP/WEB: it mangles emoji passed through a
      wa.me `?text=` click-to-send link into box/replacement chars AND SENDS the mangled text. Phones
      read the same link perfectly. So it's WhatsApp's desktop bug, unfixable from our link encoding.
      FIX = src/components/whatsapp-send.tsx <WhatsAppSend phone message>: on a KNOWN desktop AND when
      the message actually contains emoji (/\p{Extended_Pictographic}/u), it copies the message (paste
      preserves emoji) + opens the bare chat instead of the auto-filled link; every other case (phones,
      non-emoji messages) keeps the original one-tap wa.me link. Used by the Code/Report/invite send
      buttons on parent-reports (admin+assistant share the component) + invites page. The fromCodePoint
      constants in lib/invites.ts are now harmless legacy — they were never the fix; a plain emoji literal
      would build+serve identically. class-update / quiz-announcement messages have no emoji (unaffected).

    ── Dashboard intelligence ──
    • lib/at-risk.ts detectAtRiskStudents (attendance <75% with >=3 sessions, OR >=2 missing HW, OR avg <50%)
      -> "Needs attention" panel on the admin dashboard.

    ── Deadline reminder emails (2h before) ──
    • lib/reminders.ts sendDeadlineReminders(now,{force,dryRun}) + POST /api/cron/reminders (Bearer
      CRON_SECRET). Emails each active assistant ONE summary of the daily (attendance/parent-update/
      classroom-upload) and weekly (HW-correction/grade-entry) tasks they still owe, ~2h before the
      deadline. Channel = Brevo email (per-operation sender via resolveOperationSender; WhatsApp stays
      deep-link/human-tap only, no auto-send). Cron is scheduled HOURLY — the job self-gates on Cairo
      time (activeWindows: an op is emailed only in the hour == dailyDeadlineHour-2, and on
      weeklyDeadlineWeekday at weeklyDeadlineHour-2), so NO DST adjustment needed (unlike the fixed-hour
      late-incident cron). REMINDER_LEAD_HOURS=2 constant. Reuses late-incidents' gather semantics
      (owner = coveredById ?? responsibleAssistantId; sub-group completeness; vacation skip) but ADDS a
      not-started skip (now < sessionStart -> can't log attendance yet, no nudge). dryRun reports "would
      send" recipients without emailing (test flag on the route too). Verified against dev DB: window
      opens ONLY 19:00–19:59 Cairo for the 9pm op; a seeded unlogged owed session produced candidates:1/
      sent:1 (dry-run) then cleaned up. DEPLOY.md §6 documents the hourly cron. NOT yet browser-tested on
      the live site; needs the Railway hourly cron job added.

    ── Testing-round fixes (commit e26eb42) ──
    • egyptPhone() (lib/code.ts): restore the leading 0 spreadsheets drop from Egyptian mobiles
      (1XXXXXXXXX -> 01XXXXXXXXX) on student import + contact edit.
    • Tasks tab: "sessions from last 3 weeks" subtitle hidden when nothing's due (clean "All caught up").
    • Removed the assistant Activity tab + dead /my/activity route (assistants don't need it).

    ── Per-class mid-term schedule editing (admin+teacher, on /classes/[id]/sessions) ──
    The shared year-group plan generates per-class ClassSessions; after go-live you can now diverge ONE
    class or absorb a syllabus change WITHOUT wiping logged data (unlike "Regenerate", which deletes every
    session and is blocked once attendance exists — sessions cascade-delete attendance/homework/parent-
    update/classroom-upload). Core concept "delivered line": a session is LOCKED once it's on/before today
    OR carries any logged record (lib/session-timeline.isLocked; cairoToday added to lib/datetime). Edits
    only ever rewrite the undelivered future, so nothing logged is at risk. ClassSession gained a `notes`
    column (migration 20260816120000_session_adhoc_note) for the ad-hoc lesson description; ad-hoc rows are
    planItemId=null (can never appear in another class). lib/session-timeline.layoutFutureDates (unit-tested,
    scripts/test-timeline.ts) lays future dates over the class weekdays, keeping day-off dates PINNED and
    flowing other sessions around them. Three actions in actions/sessions.ts (all keep locked sessions, then
    renumber + reassignResponsibilities):
      • addClassLesson — insert a class-specific lesson (topic from the year-group list + optional note) at a
        chosen upcoming position or the end; pushes every following upcoming session back one slot ("class is
        behind / topic needs more time").
      • updateFutureFromPlan — re-sync the undelivered future from the (edited) year-group plan for a mid-year
        syllabus change; PRESERVES delivered sessions, day-offs, AND class-specific lessons, rebuilding only
        the upcoming plan sessions from the plan tail beyond deliveredPlanCount.
      • removeClassLesson — delete an undelivered ad-hoc lesson, pulling the future forward.
    UI: session-edit.tsx (AddClassLesson + UpdateFutureFromPlan cards) on the sessions page; rows show
    Delivered/Upcoming + a "Class-specific" badge + Remove; setup-only Regenerate now hidden once anything is
    logged. Browser-verified end-to-end (insert pushes back; isolation vs a sibling Y9 class; syllabus append
    flows in as a new future lesson with delivered+ad-hoc preserved; remove pulls forward). Seed helper:
    scripts/dev-timeline-setup.ts. Committed + pushed to `deploy main` (Railway build; the notes migration
    auto-applies via entrypoint on container start).

    ── Task on/off toggles (so nobody is fined for work that isn't theirs) ──
    • Class.disabledTasks (whole class, e.g. no parents group -> parent_update) + ClassAssignment.exemptTasks
      (one assistant in one class), both IncidentType[] (migration 20260925120000_task_toggles).
      lib/task-toggles.taskRequired() is the single check (also folds in the no-LMS rule) — used by
      late-incidents, reminders, the /my/tasks list, and the attendance page ("optional" labels).
      Admin UI: "Tasks" checkbox grid on /classes/[id]/assistants (actions/task-toggles.saveTaskToggles);
      optional "waive existing fines" for newly-off tasks (grade_entry incidents have no class link, so
      those must be waived by hand). Browser-verified locally: 2 fines waived, re-run cron created 0.

    ── Day owners + history-safe roster switches (commit d2080f1) ──
    • ClassAssignment.ownedWeekdays (admin "Who logs which day" picker on /classes/[id]/assistants,
      actions/assignments.saveDayOwners). Changing days CLOSES the row today + opens a new row, so
      past sessions keep the old split. reassignResponsibilities owns each session per the roster on
      ITS date (endDate is exclusive: the switch day belongs to the new roster). Coverage detection
      skips lessons logged by an on-roster assistant when the stamped owner wasn't on the roster yet.
      Verified with scripts/dev-switch.ts + dev-switch-check.ts (0 false covers).

    ── Assistant student-progress dashboard ──
    • /my/classes/[id]/progress (lib/student-progress.classProgress): the assistant's SUB-GROUP
      (getVisibleStudentIds) vs the whole class — attendance / HW-on-time / grade-average stat cards
      (green/red relative to class), recent assessments (group avg vs class avg), and per-student cards
      (attendance x/y, HW on-time·late·missing, non-diagnostic avg, last grade vs class avg, latest weak
      points). Flags reuse lib/at-risk.riskReasons (same thresholds as the admin "Needs attention").
      /my class cards show an "N need attention" badge. Data verified vs dev DB; not yet browser-tested.

    ── Excused attendance (e.g. Y10 Citadel students with a Thursday subject clash) ──
    • AttendanceStatus += `excused` (migration 20260925202833_attendance_excused); reason stored in
      Attendance.notes. Attendance page rows (attendance-row.tsx) have an "Excused" toggle revealing a
      reason (default "Schedule clash with another subject"); excused overrides present/absent.
    • lib/attendance.COUNTED_ATTENDANCE (present|absent) filters every attendance RATE (at-risk, progress,
      insights, class/operation/student reports, parent-reports pages) — excused leaves both numerator
      and denominator. Parent-update message lists only status=absent, so excused never appear.
    • Parent report PDF: "Excused sessions" section with an auto note (student-report-data.excusedNote:
      "Excused from 4 Thursday sessions: <reason>."). Make-up quizzes: mark Absent, enter the mark later.

    ── Monthly parent-report task (IncidentType monthly_report) ──
    • Due the 30th (28th in Feb) at the daily deadline hour (lib/datetime.monthlyReportDeadline). Each
      assistant sends every SUB-GROUP student with a parent phone their PDF (lib/monthly-reports).
      "Report → parent" (components/send-report-pdf: phone = share sheet w/ PDF; laptop = download PDF +
      open parent chat pre-filled) logs ParentReportLog (student+year+month unique, sentAt first-send
      only; migration 20260926195740_monthly_parent_reports) via actions/parent-reports. Parent-reports
      page shows "Report sent <date>" + "N of M sent" (?month=&year= preselects). Tasks page lists it a
      week before + overdue; 7pm reminder email on the due day; daily cron fines once per assistant per
      month (no class link on the incident, like grade_entry). Toggleable per class/assistant.

    ── Quiz tasks for EVERY assessment (not just the biweekly cadence) ──
    • QuizPrep.adHoc (migration 20261005120000_quiz_prep_ad_hoc, backfills upcoming assessments).
      createAssessment -> lib/quiz-assessment.attachQuizTasks: joins an open cycle already on that
      date, else claims its cadence slot, else makes an ad-hoc cycle (scheduledDate = original date).
      deleteAssessment removes its ad-hoc cycle. lib/quiz.quizCyclesBetween merges cadence + ad-hoc
      cycles and is the single enumerator for the Quiz tasks pages, /my/tasks, late-incidents and
      reminders. Announcement message names the type + time ("Midterm Announcement … at 4:00 PM").
      No fine for an ad-hoc cycle on a deadline day it was created on (or after). Quiz tabs now
      always shown. Tests: scripts/test-quiz-cycles.ts; seeder: scripts/dev-adhoc-quiz.ts.

    ── Student trends (staff-only for now; parent PDF later once labels look right on real data) ──
    • lib/trend.ts (unit-tested, scripts/test-trend.ts; REDONE from research — refs at the bottom of the
      file). GRADES: per assessment, LEAVE-ONE-OUT z vs the other students (difficulty + spread; small
      classes), SD floor 5pts, cap ±3. Recent = MEDIAN z of latest 3; baseline = mean z of earlier (window 8,
      min 5 total). Reliable-change test: RC = change / (σ·√((π/2)/3 + 1/k_base)), σ = class pooled
      within-student SD of z; improving/slipping only if |RC| ≥ 1.645 AND |change| ≥ 0.5 SD, else steady
      above/at/below (recent median z beyond ±0.5). NOT an OLS slope (needs 8-9+ points). HW: submission
      rate (late counts as submitted) last 4 vs up to 8 earlier (min 8 total), two-proportion z ≥ 1.645 —
      one miss after a clean run stays steady; 2 of last 4 = slipping. All cut points are constants at the
      top of trend.ts (tune locally). "Grades slipping"/"HW slipping" are at-risk reasons (lib/at-risk) —
      early warning on both the admin "Needs attention" panel and the assistant progress view.
      UI: progress cards = gap sparkline + trend badges (components/trend.tsx); student profile (whole-year
      view only) = Trend section with Recharts student-vs-class line chart (components/grade-trend-chart.tsx,
      animation OFF — it never drew in a hidden tab). Seeder: scripts/dev-trend.ts [clean].

    ── Class trends table (teacher's-eye "who needs remedial / improving / plateauing") ──
    • Sits ALONGSIDE the per-student trend badges above (user decision). lib/class-trend-classify.ts
      (pure, scripts/test-class-trends.ts) sorts each student into action groups, in order: Needs remedial
      (ABSOLUTE: <50% on the last 2 — a weak class mustn't hide a struggling student) > Declining (standing
      fell AND still falling; with 3 results the last step must be down) > Sudden drop (only the latest fell
      ≥1.2 SD vs usual) > Watch (was top fifth, now outside top ~40%) > Plateau (says where: top/middle/
      bottom) > Recovered (checked BEFORE Improving — a bounce back reads as a rise) > Improving (≥0.7 SD;
      class's largest = "Biggest improver") > Consistently top > Not enough results. DESCRIPTIVE patterns
      from 2-3 results (like reading the mark sheet), not predictions — the dashboard "slipping" alert keeps
      the strict reliable-change test. Movement uses the same leave-one-out z as lib/trend.
    • Mocks/diagnostics ARE included here (user decision), labelled "· mock". All assessments are columns,
      with a month filter (?month=&year=).
    • Assessment.gradeBoundaries (Json, RAW-mark minimum per grade A*..G, per assessment — Cambridge papers
      shift; migration 20261016105940_assessment_grade_boundaries). lib/grade-boundaries (parse/letterFor/
      validate; blank grades skipped, must strictly fall, ≤ max). actions/assessments.setGradeBoundaries +
      components/grade-boundaries-form.tsx on the admin assessments table and the assistant grade-entry page.
      Cells show the letter (+ %) when boundaries are set, else %. Below the lowest boundary = "U".
    • Pages: /classes/[id]/trends (admin+teacher, whole class), /my/classes/[id]/trends (assistant SUB-GROUP,
      but ranks/standing vs the WHOLE class; names link to the profile), /trends cross-class overview (sidebar;
      lists remedial/declining/sudden-drop/watch students per class). lib/class-trends.loadClassTrends /
      loadOperationTrends; components/class-trends-table.tsx. On phones the trend shows under the name.
      Browser-verified with scripts/dev-trend.ts (seeds a mock + boundaries; `clean` removes it).

    ── Progress trend on the parent report PDF ──
    • "Progress this term" section (above "Grades this month"): one parent-worded sentence + a line chart of
      the student % vs class average (react-pdf Svg; axis/legend labels as Text — Svg text needs fonts).
      Covers every class assessment up to the END of the report window (class = this school year), so it
      shows the trend before the month. lib/parent-trend.parentTrendSentence (pure, tested in
      scripts/test-class-trends.ts) translates the class-trend group. RULES (user decisions): NO class rank;
      never "sudden drop" (reads as "lower than earlier in the term"); support groups point to OFFICE HOURS;
      ASCII only (Helvetica core font). Not enough results => section omitted.
    • Per-student per-month ON/OFF switch (user decision): ParentReportNote.hideTrend (migration
      20261016111749_parent_report_trend_toggle; hwFeedback became nullable so the row can exist for the
      switch alone — null = no HW edit, use the draft; "Reset to HW notes" now nulls the field instead of
      deleting the row). actions/parent-reports getReportTrend/setReportTrendHidden; TrendToggle (sentence
      preview + checkbox) in the shared "Notes & HW feedback" panel (admin + assistant).
      lib/reports/parent-trend-data.parentTrendFor. Verified: rendered PDFs (improving + remedial), toggle off
      -> section omitted, on -> back.

    ── Cancel / push quizzes (admin+teacher, /classes/[id]/quizzes) ──
    • QuizPrep.cancelled (migration 20261018120000_quiz_prep_cancelled): cancelQuiz keeps the slot as a
      cancelled row (restoreQuiz undoes), deletes its auto-made assessment, refused once grades exist.
      quizCyclesBetween drops cancelled cycles (tasks/fines/reminders); the admin page passes
      includeCancelled. Hand-added assessment cycles go away by deleting the assessment.
    • "Push later quizzes too" on the date form -> shiftCadenceFrom: the new date becomes the cadence
      anchor (Class.quizStartDate/quizDay); earlier cadence cycles are materialised + flipped to adHoc rows
      (history keeps its keys), this+later rows are re-keyed (parked first to dodge the unique index)
      carrying their own moves/cancels/assessment dates. Auto quiz labels now count earlier quizzes.
    • lib/quiz-incidents.clearStaleQuizIncidents: on cancel / move / push / ad-hoc assessment delete,
      DELETES quiz fines whose deadline no longer matches the cycle (all for cancelled) and recomputes the
      affected unsent payslips (sent ones stay frozen). Browser + DB verified.

    ── Per-assessment paper ownership (who corrected what; fines follow it) ──
    • With 2 assistants a quiz may be split by sub-group, taken whole by one, or split by who was
      there. AssessmentCorrector (migration 20261023113748_assessment_correctors) = per-assessment
      per-student override. lib/paper-owners.resolvePaperOwners (unit-tested, scripts/test-paper-owners.ts):
      graded -> AssessmentGrade.loggedById (the corrector; now create-only, never moved by edits) >
      claim (if that assistant is still on the class) > sub-group default (SHARED when no sub-groups).
      Grade-entry page, assistant assessments list, /my/tasks, late-incident grade_entry fines and
      reminders all use papersOf() instead of the sub-group. Assistants can only CLAIM papers for
      themselves ("Correcting papers that aren't yours?" on the grade-entry page, confirm dialog);
      moving papers to someone else / back is admin-only at /classes/[id]/assessments/[aid]/correctors
      (teacher read-only). Moving papers does not touch fines already issued. Browser-verified with
      scripts/dev-papers.ts [clean]: claim whole class -> only the claimer fined; admin move works.

    ── Admin deductions with a reason (dashboard "Deductions" panel) ──
    • PayDeduction (migration 20261128142309_pay_deductions): assistant + amount + reason + date
      (billed in that date's month) + createdBy; "Remove" soft-deletes (removedAt/By) so the history
      keeps every entry, "Restore" undoes. PayCalculation.otherDeductions = the month's live sum
      (lib/pay.computePayComponents.otherDeductions, subtracted in payTotal). actions/deductions
      add/remove/restore refresh the unsent payslip (refreshUnsentPay); refused once that month's
      payslip is SENT. Panel: add form + month nav + assistant filter + per-assistant totals. Shown as
      an "Other" column on /pay/[id], a section on the assistant pay page, one line per deduction (reason
      as note) on the payslip PDF. Separate from the pay tab's single manual adjustment. Browser-verified.

    ── DEFERRED to v2 (next year — user decision) ──
    Student/parent self-serve portals, in-app HW upload, dropping Google Classroom, fee/payment tracking,
    admin activity tab, automatic daily-update sending to the class WhatsApp group. Design keeps these
    possible but v1 ships without them.

### Notes / deviations from original assumptions
- **Node 24 LTS** (winget); **Prisma pinned to v6** (v7 dropped `url` in schema + needs driver
  adapters — chose stable v6 to match spec/adapter docs). Next 16.2.9 / React 19 / Tailwind v4.
- **Lesson plan = shared template per year group → generated per-class sessions.** New models
  `LessonPlan` + `LessonPlanItem` hold the year-group topic sequence; `ClassSession` rows are
  materialized per class from the schedule + `Class.planStartDate`. The `Session` domain model is
  named `ClassSession` (table `sessions`) to avoid clashing with Auth.js's `Session` model.
- **Student auto-divide** (2 assistants): alphabetical halves, first assistant gets the extra,
  late-imported students go to the smaller group.
- **Teacher extras** beyond spec: cross-class lesson-plan progress view + behind/ahead flag.
- Local dev uses installed Postgres (not Docker); Docker is for the Railway deploy only.
