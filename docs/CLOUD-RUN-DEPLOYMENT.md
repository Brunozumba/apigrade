# ApiGrade — Cloud Run deployment

This is the target deployment for the ApiGrade backend in Firebase project `apigrade-001`.

## Target architecture

- Frontend: Firebase Hosting.
- Backend: Google Cloud Run service `apigrade-api`.
- Persistent data: the existing named Firestore database `ai-studio-7c211fe3-c0b4-4fb9-9d9b-6246b905fb80`.
- Region: `europe-west2` (London), aligned with the existing Firestore location.
- Cloud Scheduler: invokes `POST /api/internal/cron-tick` every minute for retry processing, API polling and TTL cleanup.

## Important runtime decisions

Cloud Run uses the attached runtime service identity through Application Default Credentials (ADC). Do not create or upload a service-account JSON key for the running service. The legacy `FIREBASE_SERVICE_ACCOUNT_BASE64` setting remains supported for local/other hosting environments, but is not required on Cloud Run.

The application keeps a process-local state cache and synchronizes changes to Firestore. Until the storage layer is redesigned for concurrent distributed instances, deploy with **maximum instances = 1** and **request concurrency = 1**. This is a safety constraint, not a final horizontal-scaling architecture.

Cloud Run instances can scale to zero and do not guarantee background execution while idle. The in-process 30-second poller is therefore disabled on Cloud Run; Cloud Scheduler must call the authenticated cron endpoint. Use a one-minute schedule. Polling intervals remain governed by each API's configured interval.

## Prerequisites in Google Cloud

1. Select project `apigrade-001` and confirm a billing account is linked. Cloud Run source builds and Artifact Registry may incur charges.
2. Enable Cloud Run, Cloud Build, Artifact Registry, Cloud Scheduler, Secret Manager and the required Firebase/Firestore APIs.
3. Create a dedicated runtime service account, for example `apigrade-runtime@apigrade-001.iam.gserviceaccount.com`.
4. Grant that service account the minimum Firestore access required by the application (start with `roles/datastore.user`). Add further Firebase Authentication permissions only if the application actually calls privileged Auth management APIs.
5. Grant the deployer the Cloud Run deployment, Cloud Build/source deployment, Service Usage and Service Account User permissions required by Google's current deployment workflow.

## Secrets

Create these Secret Manager secrets and grant the Cloud Run runtime service account `roles/secretmanager.secretAccessor` on each:

- `APIGRADE_ENCRYPTION_KEY` — stable key; never rotate casually because existing encrypted API credentials depend on it.
- `CRON_SECRET` — random value of at least 32 characters.
- `APIGRADE_ADMIN_BOOTSTRAP_SECRET` — random value of at least 32 characters.
- `APIGRADE_ADMIN_BOOTSTRAP_PASSWORD` — only if using environment-based initial Super Admin bootstrap.
- `APIGRADE_ADMIN_BOOTSTRAP_TOTP_SECRET` — only if using environment-based initial Super Admin bootstrap; 2FA is required.
- `APIGRADE_ADMIN_BOOTSTRAP_EMAIL` — only if using environment-based initial Super Admin bootstrap.

Never commit real values to GitHub, put them in the frontend, or paste them into public logs.

## Build and first deployment

From the repository root, after the project, billing, APIs, service account and secrets are ready:

```bash
gcloud config set project apigrade-001
gcloud run deploy apigrade-api \
  --source . \
  --region europe-west2 \
  --project apigrade-001 \
  --service-account apigrade-runtime@apigrade-001.iam.gserviceaccount.com \
  --allow-unauthenticated \
  --max 1 \
  --concurrency 1 \
  --memory 1Gi \
  --cpu 1 \
  --timeout 300 \
  --set-env-vars NODE_ENV=production,FIREBASE_PROJECT_ID=apigrade-001,FIREBASE_DATABASE_ID=ai-studio-7c211fe3-c0b4-4fb9-9d9b-6246b905fb80 \
  --set-secrets APIGRADE_ENCRYPTION_KEY=APIGRADE_ENCRYPTION_KEY:latest,CRON_SECRET=CRON_SECRET:latest,APIGRADE_ADMIN_BOOTSTRAP_SECRET=APIGRADE_ADMIN_BOOTSTRAP_SECRET:latest
```

If environment-based Super Admin bootstrap is needed, add the three optional bootstrap secrets to `--set-secrets`. Prefer completing the one-time bootstrap flow and then removing bootstrap-only secrets from the service.

After the first deployment, copy the Cloud Run HTTPS service URL and set both `APP_URL` and `PUBLIC_WEBHOOK_ORIGIN` to that exact URL. Set `ALLOWED_ORIGINS` to the exact Firebase Hosting origins. Re-deploy the revision after changing these values.

## Cloud Scheduler

Create an authenticated HTTP job:

- URL: `https://<CLOUD_RUN_SERVICE_URL>/api/internal/cron-tick`
- Method: `POST`
- Frequency: `* * * * *`
- Header: `X-Cron-Secret: <same value as Secret Manager CRON_SECRET>`
- Authentication: use an OIDC service account with Cloud Run Invoker access where possible; do not expose the cron secret in the URL.

The cron endpoint independently checks `X-Cron-Secret`. Verify successful responses and inspect Cloud Run logs after the job is enabled.

## Frontend

Build the frontend with `VITE_API_BASE_URL` set to the exact Cloud Run HTTPS service URL, then deploy the generated `dist/` directory to Firebase Hosting. The API URL is a build-time variable; changing it requires a new frontend build and Hosting deployment.

## Release validation — do not mark production before all pass

1. `GET /api/health` returns HTTP 200, `status: "ok"` and `persistence: "firestore"`.
2. Health response identifies the expected project and database in server diagnostics/logs.
3. Create a disposable test account, sign out, restart/redeploy the service, and confirm the account still exists.
4. Confirm customer login and the separate administrator login, TOTP and server-side role restrictions.
5. Create a webhook and confirm its real HTTP test returns 2xx (redirects are failures).
6. Send an inbound event and confirm the event is stored and outbound delivery logs are recorded.
7. Verify Cloud Scheduler processes retries, polling and TTL cleanup.
8. Verify CORS from the Firebase Hosting origin and reject an unapproved origin.
9. Verify the frontend loads from Firebase Hosting and all API calls target Cloud Run.
10. Check Cloud Run logs for startup errors, Firestore permission errors and repeated 5xx responses.

A successful image build or Cloud Run deployment alone is not proof of production readiness.
