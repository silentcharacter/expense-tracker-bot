# Deployment

Guide for deploying the bot (Cloud Function) and Mini App (GCS static hosting).

---

## Architecture

```
Telegram ──webhook──► Cloud Function (bot + /api/*)
                              ▲
Mini App (GCS) ──REST──────────┘
```

- **Cloud Function** — handles Telegram webhooks and serves the `/api/*` REST API.
- **GCS bucket** — hosts the Mini App static files (HTML, JS, CSS). The frontend calls the Cloud Function API via `VITE_API_URL`. CORS is already configured on the API side.

---

## Prerequisites

- `gcloud` CLI installed and authenticated (`gcloud auth login`)
- Application Default Credentials configured for local dev: `gcloud auth application-default login`
- Node.js ≥ 18 and npm (also needed for the Firestore emulator: `npm install -g firebase-tools`)
- Python 3.12 with dependencies installed (`pip install -r requirements.txt`)
- `.env.yaml` filled in (see `.env.yaml.example`)

---

## 0. Firestore Setup (one-time, if migrating from Sheets)

### 0.1 Enable the API and grant IAM permissions

```bash
# Enable Firestore
gcloud services enable firestore.googleapis.com --project=expense-bot-489609

# Grant the Cloud Function's service account Firestore access
gcloud projects add-iam-policy-binding expense-bot-489609 \
  --member="serviceAccount:expense-bot-sa@expense-bot-489609.iam.gserviceaccount.com" \
  --role="roles/datastore.user"
```

Create the Firestore database if it doesn't exist yet (choose Native mode):

```bash
gcloud firestore databases create \
  --project=expense-bot-489609 \
  --location=asia-southeast1 \
  --type=firestore-native
```

### 0.2 Deploy composite indexes

```bash
# Only the two-field composite is needed — single-field indexes are created automatically
gcloud firestore indexes composite create \
  --project=expense-bot-489609 \
  --collection-group=transactions \
  --field-config=field-path=timestamp,order=ascending \
  --field-config=field-path=recurring_template_id,order=ascending
```

Alternatively, deploy all indexes from `firestore.indexes.json` using the Firebase CLI:

```bash
firebase deploy --only firestore:indexes --project=expense-bot-489609
```

### 0.3 Migrate data from Sheets to Firestore

```bash
# Dry run first — logs what would be written without touching Firestore
python scripts/migrate_sheets_to_firestore.py --dry-run

# Real migration (idempotent — safe to re-run)
python scripts/migrate_sheets_to_firestore.py
```

### 0.4 Add STORAGE_BACKEND to .env.yaml

```yaml
STORAGE_BACKEND: firestore
```

---

## 1. Deploy Cloud Function (bot + API)

```bash
gcloud functions deploy expense-bot \
  --gen2 \
  --runtime=python312 \
  --region=asia-southeast1 \
  --source=. \
  --entry-point=webhook \
  --trigger-http \
  --allow-unauthenticated \
  --env-vars-file=.env.yaml \
  --memory=256MB \
  --timeout=60s \
  --service-account=expense-bot-sa@expense-bot-489609.iam.gserviceaccount.com
```

Prefer `./deploy.sh`, which deploys the function **and** registers the webhook
with `secret_token` without leaking the bot token (see below).

### 1.1 Webhook secret (`TELEGRAM_WEBHOOK_SECRET`)

`main.py` checks the `X-Telegram-Bot-Api-Secret-Token` header on Telegram webhook
requests (constant-time compare) against `TELEGRAM_WEBHOOK_SECRET` and returns 403
on a missing/wrong header. `/api/*` (Telegram initData auth) and `/cron/*`
(`X-Cron-Secret`) are not affected.

If the variable is **unset or empty**, requests are allowed and a warning is
logged — this keeps deploys safe before the secret exists, but the webhook is
then unauthenticated. Rollout:

1. Generate a secret (allowed chars: `A-Z a-z 0-9 _ -`, 1–256):
   `python3 -c "import secrets; print(secrets.token_urlsafe(32))"`
2. Add it to `.env.yaml`: `TELEGRAM_WEBHOOK_SECRET: "<generated>"`
3. Run `./deploy.sh` — it deploys the function with the new env and immediately
   re-runs `setWebhook` with `secret_token`. Updates arriving in the few seconds
   between the two steps get 403 and are retried by Telegram.
4. Verify: `getWebhookInfo` shows no `last_error_message`, the bot answers, and a
   POST to the function URL without the header returns 403.

### 1.2 Setting the webhook manually (without leaking the token)

The Telegram API requires the token in the URL path, so keep it out of argv,
shell history and logs: feed curl a config on stdin, never use `set -x`, and
don't print the request URL.

```bash
TOKEN="$(sed -n -E 's/^TELEGRAM_BOT_TOKEN:[[:space:]]*"?([^"]*)"?.*/\1/p' .env.yaml)"
SECRET="$(sed -n -E 's/^TELEGRAM_WEBHOOK_SECRET:[[:space:]]*"?([^"]*)"?.*/\1/p' .env.yaml)"
curl -sS --config - <<EOF
url = "https://api.telegram.org/bot${TOKEN}/setWebhook"
data-urlencode = "url=https://expense-bot-bsjaw727mq-as.a.run.app"
data-urlencode = "secret_token=${SECRET}"
EOF
unset TOKEN SECRET
```

`gcloud functions deploy` prints the deployed function including its environment
variables (bot token included) — pass `--format=none` or don't save its output.

### 1.3 Firestore security rules

`firestore.rules` denies all client access. The backend uses the server-side
Firestore client with the service account (rules don't apply to it) and the Mini
App only talks to `/api/*`, so nothing needs client access. Deploy rules with:

```bash
firebase deploy --only firestore:rules --project=expense-bot-489609
```

---

## 2. Deploy Mini App to GCS

### 2.1 One-time setup

Create `mini-app/.env.production` with the Cloud Function URL:

```
VITE_API_URL=https://expense-bot-bsjaw727mq-as.a.run.app
```

Vite loads this file automatically when building in production mode.

### 2.2 Deploy

Run the deploy script from the project root:

```bash
./deploy_mini_app.sh
```

By default the bucket is named `expense-bot-mini-app`. Pass a custom name if needed:

```bash
./deploy_mini_app.sh my-bucket-name
```

The script performs the following steps:
1. `npm ci` — install dependencies
2. `npm run build` — build the React app (uses `.env.production`)
3. Create the GCS bucket if it doesn't exist (region `asia-southeast1`)
4. Configure the bucket for static website hosting (`index.html` as both main and error page)
5. Grant public read access (`allUsers:objectViewer`)
6. Upload `dist/*` with appropriate cache headers

### 2.3 Configure BotFather

Set the Mini App URL in Telegram:

1. Open [@BotFather](https://t.me/BotFather)
2. `/mybots` → select your bot → **Bot Menu Button**
3. Set URL to: `https://storage.googleapis.com/expense-bot-mini-app/index.html`

---

## 3. Verify

```bash
# API health check
curl -s https://asia-southeast1-expense-bot-489609.cloudfunctions.net/expense-bot/api/settings \
  -H "Authorization: tma test" | head -c 200

# Mini App is accessible
curl -sI https://storage.googleapis.com/expense-bot-mini-app/index.html | head -5
```

Open the Mini App via the bot's menu button in Telegram to confirm everything works end-to-end.

---

## Updating

Merging to `main` deploys both parts automatically (section 6). Manual commands:

| What changed | Command |
|---|---|
| Bot code or API | Re-deploy Cloud Function (step 1) |
| Mini App frontend | `./deploy_mini_app.sh` (step 2) |
| `.env.yaml` (env vars, secrets) | `./deploy.sh` — CI never changes env vars |
| Both | Run both commands — they are independent |
| Cron schedule or secret | Update job via `gcloud scheduler jobs update http` |

---

## 4. Cloud Scheduler (Recurring Expenses)

### 4.1 One-time setup

Add `CRON_SECRET` to `.env.yaml` (any strong secret string), then redeploy the function:

```bash
./deploy.sh
```

Enable the API if not yet done:

```bash
gcloud services enable cloudscheduler.googleapis.com --project=expense-bot-489609
```

### 4.2 Create the job

Replace `<CRON_SECRET>` with the value from `.env.yaml`. Use **single quotes** around the `--headers` value — double quotes cause zsh to interpret `!` and `&` as special characters.

```bash
gcloud scheduler jobs create http expense-bot-recurring \
  --project=expense-bot-489609 \
  --location=asia-southeast1 \
  --schedule='0 9 * * *' \
  --uri='https://asia-southeast1-expense-bot-489609.cloudfunctions.net/expense-bot/cron/recurring' \
  --http-method=POST \
  --headers='X-Cron-Secret=<CRON_SECRET>' \
  --time-zone='Asia/Singapore' \
  --attempt-deadline=5m
```

`0 9 * * *` — daily at 09:00 in the specified timezone.

The scheduler time zone only decides *when* the job fires. Which templates are due is decided
per user from their own calendar day (bot setting `timezone`, default `TIMEZONE`), so a user
whose local day differs from the server's gets the templates for *their* day; the per-month
idempotency check prevents duplicates.

### 4.3 Update the secret (if mismatched)

If the job was created with the wrong secret, update it (always use single quotes):

```bash
gcloud scheduler jobs update http expense-bot-recurring \
  --project=expense-bot-489609 \
  --location=asia-southeast1 \
  --update-headers='X-Cron-Secret=<CRON_SECRET>'
```

Check the current job config to verify:

```bash
gcloud scheduler jobs describe expense-bot-recurring \
  --project=expense-bot-489609 \
  --location=asia-southeast1
```

The `status.code` field must be absent (success) or `0` after the next run. Code `7` means PERMISSION_DENIED — secret mismatch.

### 4.4 Verify

```bash
# Force a run
gcloud scheduler jobs run expense-bot-recurring \
  --project=expense-bot-489609 \
  --location=asia-southeast1

# Check logs (Cloud Functions 2nd gen uses structured logging — no textPayload filter needed)
gcloud logging read \
  'resource.type="cloud_run_revision" AND resource.labels.service_name="expense-bot"' \
  --project=expense-bot-489609 \
  --limit=30 \
  --format='value(timestamp, jsonPayload.message)'

# Or quick smoke-test via curl
curl -s -X POST \
  'https://asia-southeast1-expense-bot-489609.cloudfunctions.net/expense-bot/cron/recurring' \
  -H 'X-Cron-Secret: <CRON_SECRET>' | python3 -m json.tool
```

Expected response: `{"errors": 0, "inserted": N, "skipped": N, "users": N}`

Expected log line: `Recurring cron complete: {'users': N, 'inserted': N, 'skipped': N, 'errors': 0}`

### 4.5 Manage

```bash
gcloud scheduler jobs pause expense-bot-recurring --project=expense-bot-489609 --location=asia-southeast1
gcloud scheduler jobs resume expense-bot-recurring --project=expense-bot-489609 --location=asia-southeast1
gcloud scheduler jobs delete expense-bot-recurring --project=expense-bot-489609 --location=asia-southeast1
```

---

## 5. Cloud Scheduler (Weekly Summary)

Sends a weekly spending summary to all opted-in users every Monday at 10:00 Asia/Singapore time.

### 5.1 Create the job

Use **single quotes** around `--headers` (see note in section 4.2).

```bash
gcloud scheduler jobs create http expense-bot-weekly-summary \
  --project=expense-bot-489609 \
  --location=asia-southeast1 \
  --schedule='0 10 * * 1' \
  --uri='https://asia-southeast1-expense-bot-489609.cloudfunctions.net/expense-bot/cron/weekly_summary' \
  --http-method=POST \
  --headers='X-Cron-Secret=<CRON_SECRET>' \
  --time-zone='Asia/Singapore' \
  --attempt-deadline=5m
```

`CRON_SECRET` must be set in `.env.yaml` and match the `X-Cron-Secret` header value (same secret used by the recurring job).

### 5.2 Verify

```bash
# Force a run
gcloud scheduler jobs run expense-bot-weekly-summary \
  --project=expense-bot-489609 \
  --location=asia-southeast1

# Check logs
gcloud logging read \
  'resource.type="cloud_run_revision" AND resource.labels.service_name="expense-bot"' \
  --project=expense-bot-489609 \
  --limit=30 \
  --format='value(timestamp, jsonPayload.message)'
```

Expected log line: `Weekly summary cron complete: {'sent': N, 'skipped': N, 'errors': 0}`

Users with `weekly_summary: false` in their settings (configurable via `/api/settings`) are skipped. Users with no transactions in the previous week are also skipped.

### 5.3 Manage

```bash
gcloud scheduler jobs pause expense-bot-weekly-summary --project=expense-bot-489609 --location=asia-southeast1
gcloud scheduler jobs resume expense-bot-weekly-summary --project=expense-bot-489609 --location=asia-southeast1
gcloud scheduler jobs delete expense-bot-weekly-summary --project=expense-bot-489609 --location=asia-southeast1
```

---

## Manual data access (Firestore mode)

- **Firebase Console** — browse/edit user documents at `console.firebase.google.com` → Firestore → `users/{telegram_id}/transactions`
- **Dump to CSV locally** — `python scripts/dump_user.py <telegram_id> --out-dir ./dump`
- **Export via bot** — `/export` command or `GET /api/export` still works as before

---

## Troubleshooting

### Google TLS / ECDSA certificate email (Q2 2026)

Google is rotating some endpoints (including `googleapis.com`) to ECDSA certs via GTS WE1.
**No action needed** for this project: the Mini App uses the browser trust store, Cloud
Functions use the default container CA bundle, and there is no certificate pinning in the
code. The email applies only if you maintain a **custom trust store** or **pin** certs.

### `cloudfunctions.net` returns 503 but `run.app` works

Gen2 functions have two URLs. If `asia-southeast1-….cloudfunctions.net/expense-bot`
returns 503 while `expense-bot-….a.run.app` returns 200/204, point `VITE_API_URL` and
the Telegram webhook at the **run.app** URL (see `gcloud functions describe …
--format='value(serviceConfig.uri)'`).

### CORS errors in browser console

The API already returns `Access-Control-Allow-Origin: *`. If you see CORS errors:
- Verify the `VITE_API_URL` in `.env.production` points to the correct Cloud Function URL
- Rebuild and re-deploy the Mini App

### Mini App shows blank page

- Check browser console (Telegram Desktop → right-click → Inspect)
- Verify `index.html` is accessible: `curl https://storage.googleapis.com/<bucket>/index.html`
- Ensure the GCS bucket has public access: `gsutil iam get gs://<bucket>`

### API returns 401 Unauthorized

- The Mini App must be opened from Telegram (it needs `initData` for authentication)
- Verify `TELEGRAM_BOT_TOKEN` in `.env.yaml` matches the bot that owns the Mini App

---

## 6. Automatic deploy (GitHub Actions)

`.github/workflows/deploy.yml` runs on every push to `main` (docs-only changes are
skipped) and from the **Run workflow** button: tests → Cloud Function → Mini App.

- Google Cloud auth is keyless (Workload Identity Federation): GitHub stores no key.
- CI runs `./deploy.sh --code-only`, so the function keeps its current env vars and the
  Telegram webhook is untouched. After editing `.env.yaml`, run `./deploy.sh` yourself.
- Firestore rules, indexes and Cloud Scheduler jobs are not deployed by CI.

### 6.1 One-time setup

Run as a project owner:

```bash
PROJECT=expense-bot-489609
REPO_ID=1175974529
PROJECT_NUMBER="$(gcloud projects describe $PROJECT --format='value(projectNumber)')"
DEPLOYER="github-deployer@${PROJECT}.iam.gserviceaccount.com"
POOL="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github"

gcloud services enable iamcredentials.googleapis.com sts.googleapis.com \
  cloudresourcemanager.googleapis.com --project=$PROJECT

gcloud iam service-accounts create github-deployer --project=$PROJECT

# Deploy the function, and let it run as the bot's service account
gcloud projects add-iam-policy-binding $PROJECT --condition=None \
  --member="serviceAccount:${DEPLOYER}" --role=roles/cloudfunctions.developer
gcloud iam service-accounts add-iam-policy-binding \
  "expense-bot-sa@${PROJECT}.iam.gserviceaccount.com" --project=$PROJECT \
  --member="serviceAccount:${DEPLOYER}" --role=roles/iam.serviceAccountUser

# Upload the Mini App (this bucket only)
gcloud storage buckets add-iam-policy-binding gs://expense-bot-mini-app \
  --member="serviceAccount:${DEPLOYER}" --role=roles/storage.admin

# Trust GitHub Actions, only for the main branch of this repository
gcloud iam workload-identity-pools create github --project=$PROJECT --location=global
gcloud iam workload-identity-pools providers create-oidc github-actions \
  --project=$PROJECT --location=global --workload-identity-pool=github \
  --issuer-uri=https://token.actions.githubusercontent.com \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id" \
  --attribute-condition="assertion.repository_id == '${REPO_ID}' && assertion.ref == 'refs/heads/main'"
gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER" --project=$PROJECT \
  --member="principalSet://iam.googleapis.com/${POOL}/attribute.repository_id/${REPO_ID}" \
  --role=roles/iam.workloadIdentityUser

# Values for GitHub
echo "GCP_WORKLOAD_IDENTITY_PROVIDER = ${POOL}/providers/github-actions"
echo "GCP_DEPLOY_SERVICE_ACCOUNT = ${DEPLOYER}"
```

Add the two printed values in GitHub: **Settings → Secrets and variables → Actions →
Variables** (they are identifiers, not secrets).

If the backend job fails with `iam.serviceaccounts.actAs` denied on another account
(usually the build account `PROJECT_NUMBER-compute@developer.gserviceaccount.com`), grant
the deployer `roles/iam.serviceAccountUser` on that account too.
