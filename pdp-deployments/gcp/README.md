# Deploy the PDP on GCP Cloud Run

The PDP image, `permitio/pdp-v2`, runs on Cloud Run without changes. [`cloud-run.yaml`](cloud-run.yaml)
is a service file for `gcloud run services replace`. It sets what the PDP needs on Cloud Run:

| Setting                                                  | Value                        | Why                                                                                         |
| -------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------- |
| `containerPort`                                          | `7000`                       | The PDP API listens on port `7000`                                                          |
| `PDP_API_KEY`                                            | Secret `permit-pdp-api-key`  | The PDP fetches its policy with the environment API key, read from Secret Manager           |
| `run.googleapis.com/cpu-throttling`                      | `'false'`                    | The PDP keeps a background connection to Permit; with throttled CPU, Cloud Run stops it with signal 6 (SIGABRT) |
| `autoscaling.knative.dev/minScale`                       | `'1'`                        | One PDP always runs, so checks never wait for a cold start                                  |
| `autoscaling.knative.dev/maxScale`                       | `'10'`                       | Caps the number of PDP instances                                                            |
| `startupProbe`                                           | `/ready`, up to 240 s        | Gives the PDP time for its first policy sync                                                |
| `livenessProbe`                                          | `/health` every 30 s         | Restarts a PDP that stops answering                                                         |

## Deploy with gcloud

1. Enable the APIs:

   ```bash
   gcloud services enable run.googleapis.com secretmanager.googleapis.com
   ```

2. Store your environment API key in Secret Manager:

   ```bash
   printf '%s' '<YOUR_PERMIT_API_KEY>' | gcloud secrets create permit-pdp-api-key \
     --data-file=- --replication-policy=automatic
   ```

3. Let the service account Cloud Run runs the PDP as read the secret. This uses the default Compute
   Engine service account:

   ```bash
   SERVICE_ACCOUNT=$(gcloud iam service-accounts list --format='value(email)' --filter='email~compute@')
   gcloud secrets add-iam-policy-binding permit-pdp-api-key \
     --member="serviceAccount:${SERVICE_ACCOUNT}" --role=roles/secretmanager.secretAccessor
   ```

4. In `cloud-run.yaml`, replace `<SERVICE_ACCOUNT_EMAIL>` with `$SERVICE_ACCOUNT`. The file deploys
   to `us-central1`; for another region, change the `cloud.googleapis.com/location` label and the
   `--region` flags below.
5. Deploy:

   ```bash
   gcloud run services replace cloud-run.yaml --region=us-central1
   ```

6. Check it. Without the next step, the request needs an identity token:

   ```bash
   SERVICE_URL=$(gcloud run services describe permit-pdp --region=us-central1 --format='value(status.url)')
   curl -H "Authorization: Bearer $(gcloud auth print-identity-token)" "$SERVICE_URL/health"
   ```

   A healthy PDP answers HTTP `200` with `"status": "ok"`. Set `$SERVICE_URL` (no port) as the PDP
   URL in your SDK.

7. Optional, for tests only: let callers without Google credentials reach the PDP. Anyone with the
   URL can then send it permission checks:

   ```bash
   gcloud run services add-iam-policy-binding permit-pdp --region=us-central1 \
     --member=allUsers --role=roles/run.invoker
   ```

## Deploy in the Cloud Run console

1. In the Cloud Run dashboard, click **Create Service**.

   ![Create Service](images/1.png)

2. In **Container image URL**, enter `permitio/pdp-v2:0.9.16`. Name the service and pick a region.

   ![Configure the service](images/2.png)

3. Under **Auto Scaling**, set **Minimum number of instances** to `1`.

   ![Auto Scaling](images/3.png)

4. Set the container port to `7000`.

   ![Container port](images/4.png)

5. Add the environment variable `PDP_API_KEY`. Reference the `permit-pdp-api-key` secret instead of
   typing the key: a typed value shows to anyone who can view the service.

   ![Environment variables](images/5.png)

6. Under CPU allocation, choose **CPU is always allocated**. Then click **Create**. When the
   deployment succeeds, the service URL shows at the top of the page.

   ![Deployed service](images/6.png)

## Troubleshooting

| Symptom                                       | Cause                                 | Fix                                                      |
| --------------------------------------------- | ------------------------------------- | -------------------------------------------------------- |
| Container stopped with signal 6 (SIGABRT)     | CPU allocated only during requests    | `run.googleapis.com/cpu-throttling: 'false'`, or CPU always allocated in the console |
| Checks fail or time out after an idle period  | Cold starts with zero instances       | `autoscaling.knative.dev/minScale: '1'`                  |
| The revision never becomes ready              | The key is wrong or the secret is unreadable | Read the revision's log; check the secret binding from step 3 |

See [Cloud Run CPU allocation](https://cloud.google.com/run/docs/configuring/cpu-allocation).
