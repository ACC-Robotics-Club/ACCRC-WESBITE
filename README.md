# ACCRC website

The public site for the Adamjee Cantonment College Robotics Club. It is a static Next.js export backed by Firebase for live forms, portal controls, and manual event management.

## Local setup

1. Copy `.env.local.example` to `.env.local` and fill in the Firebase web-app values.
2. Install dependencies with `npm install`.
3. Start the site with `npm run dev`.

## Everyday content management

- **Membership:** `/membership/` and the homepage membership form are always available. They require a full name, section, email address, college ID, and reason for joining.
- **Leadership applications:** Sign in at `/admin/login/`, then open **Manage Portal**. The Executive Panel, Prefect Application, and Sub-Executive Application each have their own on/off toggle and configurable roles. When all three are off, leadership links and forms are hidden from visitors.
- **Achievements:** Sign in at `/admin/login/`, then open **Achievements Portal**. Add an award/result, recipient or team, recognition level, year, and competition context. Entries appear immediately in the matching year on the homepage.
- **Events:** In `/admin/events/`, create or edit events. Registration opening/closing times are optional, so an event can be published before registration details are ready. With no event records, visitors see the "No upcoming events right now" empty state.

## Facebook event import

The Events page always displays the official [ACCRC Facebook page](https://www.facebook.com/accroboticsclub) in a light embedded timeline. Automatic event cards are enabled by adding these **encrypted** Cloudflare Pages environment variables:

```text
FACEBOOK_PAGE_ID=...
FACEBOOK_PAGE_ACCESS_TOKEN=...
FACEBOOK_GRAPH_API_VERSION=v24.0
```

The access token is used only by `functions/api/facebook-events.ts`; it is never sent to a browser. The Facebook Graph API must authorize the token to read the official page's events. If it is not configured or Facebook is unavailable, the manual Firebase events and timeline continue to work.

## Member registration (club ID + Gmail confirmation)

The Join forms (home page and `/membership/`) post to `functions/api/register.ts`. That function issues the next club ID (`ACCRC-26-0001`, `ACCRC-26-0002`, …) inside a Firestore transaction, saves the registration under that ID, and emails the member a confirmation with their ID **from the club's Gmail account**. Registering again with the same email re-sends the existing ID instead of issuing a new one.

**It runs on Cloudflare Pages only.** On Vercel (accrcbd.vercel.app) `/api/register` does not exist, so the forms fall back to saving the registration straight to Firestore, without a club ID or email — exactly how sign-up worked before. Nothing breaks either way.

To turn it on, host the site on Cloudflare Pages and add these environment variables (Production and Preview; mark the last two **encrypted**):

```text
GMAIL_USER=yourclub@gmail.com
GMAIL_APP_PASSWORD=abcd efgh ijkl mnop
FIREBASE_SERVICE_ACCOUNT={"type":"service_account","project_id":"...", ...}
```

1. **Gmail App Password:** turn on 2-Step Verification for the Gmail account, then create an App Password at <https://myaccount.google.com/apppasswords>. Use that 16-character password, not your normal one. Gmail allows about 500 sent emails a day.
2. **Firebase service account:** Firebase console → Project settings → Service accounts → *Generate new private key*. Paste the whole JSON file as the value.
3. Optional: `GMAIL_FROM_NAME` sets the sender name (default "ACC Robotics Club").

Club IDs appear in **Admin → Applications → Membership** and in its CSV export.

## Firebase security rule update

Deploy the repository's Firestore and Storage rules with `firebase deploy --only firestore:rules,storage --project <firebase-project-id>`. Only Firebase accounts with the `admin: true` custom claim can manage content or read submitted personal data. Public visitors can read public club content and submit narrowly validated forms, while Executive, Prefect, and Sub-Executive submissions are rejected when their respective portal toggle is off.

Read [SECURITY.md](SECURITY.md) before production deployment. It covers administrator custom claims, App Check, credential rotation, rate limiting, and the Cloudflare/Vercel hosting differences.

## Deploy to Cloudflare Pages

The repository is configured as a static export (`output: "export"`). In Cloudflare Pages use:

| Setting | Value |
| --- | --- |
| Framework preset | Next.js (Static HTML Export) |
| Build command | `npm run build` |
| Build output directory | `out` |
| Node.js version | `20` or newer |

Add the Firebase `NEXT_PUBLIC_*` values to both Preview and Production environments. Add the optional Facebook variables above as encrypted variables. Cloudflare deploys the `functions/` directory alongside `out/`, keeping the Facebook token server-side.

After the first deploy, verify a membership submission, the three portal toggles, a manually added event, and the Facebook timeline in a preview deployment.

## SKRC Task Management System

An internal module inside this website for Facebook content schedules, working committees, automatic task assignment, EmailJS notifications and member submissions. It reuses the existing Firebase project, admin authentication, member records and EmailJS sender.

### Routes

- `/admin/tasks/` — admin dashboard: overview, upload schedule (AI extraction preview), campaigns, tasks/reviews, member directory logins, settings.
- `/admin/committees/` — reusable working committees with responsibilities (Graphic Designer, Caption Writer, Facebook Page Manager, Content Reviewer, plus custom roles).
- `/member/login/` — member sign-in using Firebase Authentication email + password (same Firebase project).
- `/member/tasks/` — member's own tasks, instructions, status, submissions and revision history.
- `/member/workspace/` — shared read-only SKRC Team Workspace with filters and submission previews.

### New Firestore collections

`taskAccounts`, `taskSettings`, `campaigns`, `facebookPosts`, `committees`, `committeeAssignments`, `tasks`, `taskSubmissions`, `taskActivities`, `notifications`. Existing collections are not renamed or overwritten.

### Deployment (Vercel)

The site now runs as a normal Next.js server on Vercel so the API routes exist:

- `/api/tasks/extract/` — admin-only AI schedule reader (PDF, DOCX, XLSX, CSV, TXT).
- `/api/tasks/cron/` — daily Vercel Cron (see `vercel.json`) that creates due tasks two days before publication, sends reminders, and prevents duplicates. Admin can also press "Run Scheduler Now".
- `/api/tasks/members/` — admin-only creation/linking of Firebase Auth logins for existing members.

Set these environment variables in Vercel (Production and Preview):

```text
OPENROUTER_API_KEY=...            # required for AI schedule extraction
OPENROUTER_API_KEY_2=...          # optional fallback key
OPENROUTER_MODEL=openai/gpt-4o-mini
FIREBASE_SERVICE_ACCOUNT={...}    # required for cron scheduling + member logins
CRON_SECRET=...                   # recommended; protects /api/tasks/cron/
EMAILJS_PRIVATE_KEY=...           # optional; lets the server send EmailJS during cron runs
NEXT_PUBLIC_SITE_URL=https://accrcbd.vercel.app
```

**Important:** the OpenRouter account must have credits. Free/zero-credit accounts get HTTP 402 from OpenRouter, and the upload screen will show "no remaining credits". Add credits at openrouter.ai/settings/credits or set `OPENROUTER_MODEL` to a free model.

For Cloudflare Pages static hosting, set `STATIC_EXPORT=1` in the build command. The task API routes only run on Vercel (or another Node host).

### Deploy rules first

Publish `firestore.rules` in the Firebase console (Firestore Database → Rules), or run:

```bash
firebase deploy --only firestore:rules --project <firebase-project-id>
```

The Firestore rules add `taskAccounts`-based member access, member-only task status/submission writes, and admin-only management.

**Members submit work by Google Drive link + caption text (no Firebase Storage needed).** The member task page has no file upload box. Members upload the file to their Google Drive, set access to “Anyone with the link can view”, and paste the link. This saves only to Firestore (`taskSubmissions`), so it works on the free Spark plan.

Firebase Cloud Storage is blocked on the Spark plan for new projects. `storage.rules` is only needed if you upgrade to Blaze and want direct file uploads again (`firebase deploy --only storage --project <firebase-project-id>`).

### Member logins

Existing members are read from `registrations` (`type == "membership"`, rejected ones excluded) — no profiles are duplicated. In **Admin → Task Management → Member Directory**, press **Create Logins for All** (or select members). The server creates a Firebase Auth account for each registered email, links `taskAccounts/{uid}`, and sends a Firebase password-set email. Members sign in at `/member/login/`.

**College ID sign-in (no password or email asked from members):** at `/member/login/`, students enter only their **College ID**, roll number or **Club ID**. `POST /api/tasks/login/` finds the member in `taskAccounts`, or in the membership records (`registrations`) by `collegeId` / `rollNumber` / `clubId`, creates the Firebase Auth account and `taskAccounts` link automatically on first sign-in, and returns a short-lived Firebase custom token. The browser exchanges it for a normal member session. The shared viewer account (`task@accrcbd.com`) and admins still use the separate "Sign in with email" option.

**Trusted devices protect ID-only sign-in:** each browser stores a random device token. The first time a member signs in on a new browser, `taskDevices/{hash}` is created with status `pending`, and sign-in waits for admin approval. The admin opens **Admin → Task Management → Member Directory → Device Approvals** and presses **Approve** only after checking the student is the real member. Approved browsers can sign in with the ID alone; blocked browsers cannot. Admin can **Revoke** a browser at any time. Device records are admin-only in Firestore rules; the login API writes them with the service account. Tasks assigned by member ID before the first sign-in can still be started and submitted because the rules also match `taskAccounts.memberId`. College ID sign-in needs `FIREBASE_SERVICE_ACCOUNT` in Vercel and the updated `firestore.rules` (new `taskDevices` collection).

### EmailJS notes

Task emails reuse the existing EmailJS service/template/public key in `src/lib/clubEmail.ts` and are sent from the admin/member browser, so assignment, reassignment, revision, approval and completion emails work without extra keys. The server cron can send emails only when `EMAILJS_PRIVATE_KEY` is set; otherwise those emails are recorded as `pending_dispatch` and the admin dashboard shows a **Send Queued Emails** button.

### Fixed-date posts (automatic every year)

**Admin → Task Management → Fixed Dates** stores recurring templates (month/day, category, responsibility, default member, instructions) in the new `fixedDatePosts` collection.

- **Load Demo Templates** adds the June–December 2025 poster schedule (World Environment Day, Eid Ul Adha, Goodluck HSC 25, Arduino posters, July Revolution, Victory Day, etc.) plus 2026 fixed occasions (Founder birthday Feb 23, Independence Day Mar 26, Pohela Boishakh Apr 14, May Day May 1, Armed Forces Day Nov 21, Martyred Intellectual Day Dec 14, Victory Day Dec 16, ACCRC Anniversary Oct 21). Historical assignee names are matched to the existing member directory; unmatched names stay in the template note and the post is created without a task until a member is assigned.
- **Generate Year Now** creates one campaign `Fixed-Date Posts {year}`, one post per active template, linked task(s), and sends assignment emails. Set year **2025** to reproduce the demo sheet as a working demo.
- **Automatic yearly scheduling:** the daily scheduler (`/api/tasks/cron/` plus the admin dashboard backup) creates each active template's post/task when the preparation date arrives (`publication date − preparationDays`). Deterministic IDs (`fixed_post_{templateId}_{year}` and `fixed_campaign_{year}`) prevent duplicates. Unassigned templates create the post only.

Deploy the updated Firestore rules again after this change (`fixedDatePosts` rule added).

### Shared read-only task viewer account

A shared Firebase Authentication account with the email `task@accrcbd.com` (created in the Firebase console) can sign in at `/member/login/` to view all tasks and the Team Workspace read-only. The email allowlist is in `src/lib/taskCore.ts`, `firestore.rules` and `storage.rules` (keep all three in sync if the email changes). It cannot start, submit, edit or review work — personal member logins (from Member Directory) are still used for submissions. The password is never stored in the code. Deploy both rules files after this change.
