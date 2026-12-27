# Deploying NETZERO on Railway

NETZERO runs as one Railway service built from the root `Dockerfile`, with one volume for its database.

## Cost

Railway's [Free plan](https://docs.railway.com/pricing/free-plan) (checked December 2026) costs $0, needs no card, and includes $5 of usage a month, one project, one 0.5 GB volume, and up to 1 vCPU and 0.5 GB of memory per service. New accounts start with a 30-day trial that also has $5 of usage. When the trial ends, services stop until you choose the Free plan and redeploy. When the monthly usage runs out, services stop until the next cycle and volume data is kept.

Free services sleep when idle, so the first visit after a pause takes longer.

## Using the dashboard

1. Sign in at <https://railway.com> with GitHub.
2. Choose **New Project**, then **Deploy from GitHub repo**, and select `netzero`, or paste the public repository link. Pushes redeploy automatically only if Railway's GitHub App has access to the repository. Name the project `NETZERO`.
3. Open the service's **Variables** and add:

   | Name | Value |
   |---|---|
   | `PUBLIC_DEMO` | `true` |
   | `LLM_PROVIDER` | `groq` |
   | `GROQ_MODEL` | `openai/gpt-oss-120b` |
   | `DATABASE_URL` | `sqlite:////data/netzero.db` |
   | `CORS_ORIGINS` | `https://${{RAILWAY_PUBLIC_DOMAIN}}` |
   | `GROQ_API_KEY` | your key, typed only here |

4. On the project canvas, add a **Volume**, attach it to the service, and set the mount path to `/data`.
5. In **Settings**, set the health check path to `/api/health` and keep one replica. Leave the start command empty.
6. Deploy, then choose **Generate Domain** under **Networking** once the service is online. A new address can take a few minutes to work on some networks.

Do not set `PORT`. Railway provides it.

## Using the command line

`.railway/railway.ts` describes the same setup. `railway.toml` is not used, because Railway no longer reads it for new services. The definition expects `GROQ_API_KEY` to be set in the dashboard.

```powershell
npm install --global @railway/cli
npm install --prefix .railway railway
railway login
railway config plan
railway config apply
```

## Checks after deploying

- `/api/health` returns `"status": "ok"` and `"public_demo": true`.
- `/agent` opens directly and still works after a refresh.
- A proposal created before a restart is still there afterwards.
- A private browser window starts with its own fresh workspace.
