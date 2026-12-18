# Deploying the demo on Vercel (free)

The demo runs on two free services:

| Part | Service | Cost |
|---|---|---|
| Screens, backend API, daily reminder job | **Vercel** (Hobby plan) | Free, no card |
| MySQL database (data and uploaded documents) | **Railway** (Free plan) | Free, no card, $5 of usage included each month |

Everything else stays the same as on your PC. This is a **demo** setup:

- Uploaded files are limited to **4 MB** (Vercel's request limit).
- Reminders, expiry and approval chasers run **once a day** at 06:00 UTC. No real emails are sent; everything shows under **Notifications**.
- There is no virus scanning.
- After 5 to 10 quiet minutes, Railway's free database goes to sleep. The **first load can then take 10 to 20 seconds**. If that first load shows an error, refresh after a few seconds. Open the site a minute before you present.
- Don't use it for real contracts.

You need a GitHub account with the code pushed (`pramodryadav/CLM`), and the file **`.env.vercel`** in the project folder on your PC. It holds the secrets, isn't in Git, and was generated for you.

---

## Step 1. Create the database on Railway (about 3 minutes)

1. Go to **https://railway.com** and click **Login**, then **Login with GitHub**. Approve the request.
2. On the dashboard, click **New** (or **+ New Project**), then choose **Database → Add MySQL**.
   Wait until the MySQL box shows **Active** (about a minute).
3. Click the **MySQL** box, then open the **Variables** tab.
4. Find **`MYSQL_PUBLIC_URL`**. Click the eye icon to show it, then the copy icon. It looks like:
   `mysql://root:LongPassword@something.proxy.rlwy.net:12345/railway`
   - If there's no `MYSQL_PUBLIC_URL`, open **Settings → Networking → Public Networking** and click **Generate TCP Proxy**. It then appears under Variables.
5. Open **`.env.vercel`** in the project folder, and replace `PASTE_RAILWAY_MYSQL_PUBLIC_URL_HERE` with the copied value. Save.

Don't paste the database URL into a chat. It contains the database password.

## Step 2. Import the project in Vercel (about 5 minutes)

1. Go to **https://vercel.com/signup**, choose **Hobby**, enter your name, then **Continue with GitHub**. Sign in as **pramodryadav** if asked.
2. On the dashboard, click **Add New… → Project**.
3. Under **Import Git Repository**, find **CLM** and click **Import**.
   - If it isn't listed, click **Adjust GitHub App Permissions** (or **Install**), allow access to **pramodryadav/CLM**, and come back.
4. On the **Configure Project** screen:
   - **Project Name:** anything, for example `clm-demo`. It becomes part of the web address.
   - **Framework Preset:** leave as **Other**.
   - **Root Directory:** leave as **./**.
   - **Build and Output Settings:** leave as they are. `vercel.json` in the code sets them.
5. Open **Environment Variables**. Copy the **whole contents** of `.env.vercel` and paste it into the first **Key** box. Vercel splits it into separate variables automatically and skips the comment lines. Check you see these 8:
   `DATABASE_URL`, `DB_ALLOW_PUBLIC_KEY_RETRIEVAL`, `JWT_SECRET`, `CRON_SECRET`, `NODEJS_HELPERS`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `DEMO_PASSWORD`.
6. Click **Deploy**.

The first build takes **about 3 minutes**. It installs the packages, creates the database tables, creates the admin account, loads the demo data, and builds the screens. When it finishes, Vercel shows **Congratulations** and your site address, for example `https://clm-demo.vercel.app`.

## Step 3. Check it works

1. Open your site address. You should see the login page.
2. Sign in with **`ADMIN_EMAIL`** and **`ADMIN_PASSWORD`** from `.env.vercel`.
3. Sign in as a demo user, for example **`legal@clm.local`** with **`DEMO_PASSWORD`** from `.env.vercel`.
   The demo accounts are the same as in `docs/USER_GUIDE.md`, but use **`DEMO_PASSWORD`**, not `Demo@2026pass`.

If the build fails or the site shows an error, open the deployment in Vercel and copy the last lines of **Build Logs** (or **Logs** for errors after deploying). Share them, without any passwords.

---

## After deploying

- **Updating the site:** every `git push` to `main` redeploys automatically. Your data stays. The build only adds new database tables; it never changes or deletes data, and it skips the demo data when contracts already exist.
- **Daily jobs:** Vercel calls `/api/cron/daily` at 06:00 UTC. To see runs, go to **Project → Settings → Cron Jobs**. To run it now, click **Run** there.
- **Who can sign in:** the demo accounts use `DEMO_PASSWORD`, so only people you share it with can sign in. Anyone with the address can see the login page.
- **Free limits:** Railway's $5 monthly allowance covers a demo comfortably. If it ever runs out, the database stops until the next month (data is kept). You can see usage under **Railway → Usage**.

## How it works (for reviewers)

| Piece | Where |
|---|---|
| Vercel settings: build, routing, security headers, daily cron | `vercel.json` |
| The API as one Vercel Function, using the same Express app as local | `api/index.ts` → `backend/src/app.ts` |
| Vercel defaults (database storage, 4 MB uploads, secure cookies, demo mode) | `backend/src/config/env.ts` (switches on when `VERCEL=1`) |
| Uploaded files stored in MySQL instead of on disk | `backend/src/storage/storage.ts` (`DatabaseStorage`), table `file_blobs` |
| Scheduled jobs through an endpoint instead of an always-on scheduler | `backend/src/jobs/cron.routes.ts` |
| Database setup during each build | `backend/package.json` → `vercel-build` |

Local development is unchanged. The Vercel behaviour only switches on when the app runs on Vercel.
