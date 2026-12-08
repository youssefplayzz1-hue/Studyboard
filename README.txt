STUDYBOARD V7 — ACCOUNTS, FAMILY LINKING & CLOUD LEARNING HISTORY
==================================================================

WHAT IS NEW
-----------
- Student, parent/guardian, and teacher account roles.
- Email/password sign-up, sign-in, sign-out, and password-reset flow.
- Email verification support through Supabase Auth.
- Parent creates a one-time 16-character invite code, valid for 24 hours.
- Student must sign in and explicitly accept the code before a link is created.
- Parent can view basic activity events for linked students (read-only).
- Student and parent can disconnect a link.
- Basic learning events sync to the cloud after sign-in:
  * learning session started
  * AI help requested
  * work submitted
- Activity records do not include AI prompts, private chat text, answers, or PDF contents.
- Account deletion UI and a server-side Supabase Edge Function scaffold.
- Row Level Security (RLS) schema and policies.
- Draft privacy notice and expanded parent guide.
- Fixed the previous API handler's malformed source and made Professional the default mode.

IMPORTANT STATUS
----------------
This is a substantially more complete prototype and secure setup scaffold. It is NOT
a live hosted service yet. Accounts, cloud history, parent linking, and deletion will
not work until a responsible adult/project owner creates and configures a Supabase
project, runs the SQL, fills in the public project settings, and deploys the deletion
function. The AI tutor separately requires a permitted provider and server-side key. The AI endpoint also requires a signed-in account and checks a 30-request-per-hour per-user database limit.

Because StudyBoard is intended for school-age learners, a parent or guardian should
own/manage the infrastructure, review provider age and education-use terms, obtain
any required consent, and review the privacy notice and local legal requirements
before any student account is used. A self-selected "parent" role is not identity
verification. The student-approved invite link is what grants read-only activity
access; it does not prove legal guardianship.

SETUP — SUPABASE (ADULT / PROJECT OWNER)
---------------------------------------
1. Create a Supabase project using an adult-managed account.
2. Open the project's SQL Editor.
3. Paste and run the entire file: supabase-schema.sql
4. In Authentication settings:
   - Enable email/password sign-in.
   - Enable email confirmations.
   - Configure the deployed website URL and allowed redirect URLs.
   - Configure a suitable email provider for verification and password resets.
5. Open Project Settings > API and copy:
   - Project URL
   - Publishable key (or legacy anon public key)
6. Put those two PUBLIC values in supabase-config.js:
   STUDYBOARD_SUPABASE_URL
   STUDYBOARD_SUPABASE_ANON_KEY
   The publishable/anon key is meant for browser use. Never place a service-role key
   or database password in this file.
7. Deploy the website over HTTPS. Supabase Auth redirect URLs must match the live
   website URL.
8. Test with separate test accounts: one student and one parent. The parent should
   create a code; the student should accept it; only then should parent activity
   access work. Test with two unrelated student accounts to confirm isolation.

ACCOUNT DELETION FUNCTION
-------------------------
The Delete account button calls the Supabase Edge Function in:
supabase/functions/delete-account/index.ts

Deploy it from the Supabase CLI:
  supabase functions deploy delete-account

Configure these server-side function secrets in the project:
  SUPABASE_URL
  SUPABASE_ANON_KEY
  SUPABASE_SERVICE_ROLE_KEY
  STUDYBOARD_ALLOWED_ORIGIN

STUDYBOARD_ALLOWED_ORIGIN must be the exact HTTPS origin of the deployed site,
for example https://your-studyboard-domain.example (no trailing slash).
The service-role key must remain in Supabase function secrets. Never copy it into
HTML, auth.js, supabase-config.js, a public repository, or a chat.

AI BACKEND
----------
The existing api/chat.js is a Vercel-style serverless handler. Configure these as
server-side environment variables in the hosting provider:
  AI_API_KEY
  AI_BASE_URL
  AI_MODEL
  SUPABASE_URL
  SUPABASE_ANON_KEY
The AI endpoint verifies the signed-in user with Supabase and calls the database rate-limit function. The SQL schema stores request counts only, not prompts or answers. The configured limit is 30 requests per user per hour.
Never put the AI key in frontend code. Confirm that the AI provider permits the
project's use, is appropriate for school-age learners, and has acceptable privacy
and retention terms. AI is not live until this is configured.

FILES
-----
index.html                         Main StudyBoard learning interface
parents.html                       Parent guide
privacy.html                       Draft privacy notice (must be reviewed)
auth.js                            Supabase account and family-link interface
supabase-config.js                 Public Supabase URL + publishable/anon key placeholders
supabase-schema.sql                Tables, Row Level Security, and parent-link RPC functions
supabase/functions/delete-account/index.ts
                                  Server-side account deletion function
api/chat.js                        Secure AI serverless function starter

SECURITY / PRIVACY DESIGN
-------------------------
- Database Row Level Security is enabled on all app tables.
- Students can read their own learning events.
- A parent can read a student's profile and activity only after the student accepts
  that parent's invite code.
- Parent activity access is read-only.
- A student or parent can disconnect a link.
- Invite codes are stored as hashes, are one-time, and expire after 24 hours.
- The browser stores no service-role key or AI provider key.
- Only broad activity events are saved; no free-text chat or PDF contents are logged.
- AI requests require a signed-in user and are limited to 30 per hour per account by a database function.

REMAINING WORK BEFORE A REAL PUBLIC LAUNCH
------------------------------------------
- Independent security review and live RLS penetration testing.
- Final privacy policy, contact details, retention schedule, and regional child-consent
  review for every country where the site will be offered.
- Production account recovery and email deliverability testing.
- Parent/guardian identity and consent process appropriate to the target market.
- Rate limiting, abuse monitoring, backup and incident-response procedures.
- Secure PDF upload/extraction pipeline with file-size/type limits and malware checks.
- Accessibility testing, responsive device testing, and multilingual quality review.
- Production content moderation and safe AI-provider configuration.

Do not use real student data until all required configuration, testing, consent,
and policy work is complete.
