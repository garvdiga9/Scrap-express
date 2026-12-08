# Moving ScrapDilli from Render to AWS

Target, all in **AWS Mumbai (ap-south-1)**, the standard AWS setup:

| Part | AWS service | Size |
|---|---|---|
| The website | **EC2** server, Amazon Linux 2023, Node 22 | t4g.small (2 vCPU, 2 GB), 30 GB disk |
| HTTPS | **Caddy** on the server (free certificate, renews by itself) | — |
| Database | **RDS for PostgreSQL 17**, private (not reachable from the internet) | db.t4g.micro, 20 GB, 7-day backups |
| Photos and papers | the server's own disk, `/var/data/uploads`, with daily disk snapshots | in the 30 GB |
| Off-site copies | **S3**: daily backup (data + photos) and the release files | — |
| Logs | **CloudWatch Logs**, kept **180 days** (CERT-In) | — |
| Deploys | GitHub Actions → S3 → **Systems Manager** (no SSH port open) | — |

Data stays in India. Render keeps running until step 9, so customers see no
break. Best done together with buying the domain and Cloudflare.

Passwords and keys are typed into AWS (or into the server's settings file)
by me, never pasted into chat or committed to GitHub.

Photos stay on the server's disk because the site already stores them as
files; nothing in the code has to change. Moving photos to S3 later is
possible but is not needed for this size.

Approximate monthly cost: EC2 + public IP ₹1,800, RDS ₹1,800, disk +
snapshots + S3 + data transfer ₹500, logs and backups ₹700, plus 18 % GST.
The free tier for new accounts can bring the first months down.

---

## 0. Account and safety (once)
1. Create the AWS account (in the business's name with PAN and GSTIN if the
   CA says so: then the 18 % GST on the bills can be claimed back).
2. Root user: turn on **MFA** (two-step login). Don't use the root user day
   to day: in **IAM Identity Center** create my own admin user with MFA and
   use that.
3. **Billing → Budgets**: a monthly budget of about ₹6,000 with email alerts
   at 50 %, 80 % and 100 %. Also turn on **Cost Anomaly Detection**.
4. Choose region **Asia Pacific (Mumbai) ap-south-1** at the top right, and
   use it for everything below.
5. In **Billing → Tax settings** add the GSTIN (if business account).

## 1. Network firewalls (Security groups)
In **EC2 → Security groups**, two groups in the default VPC:
- `website-sg`: inbound **HTTP 80** and **HTTPS 443** from anywhere.
  No SSH (port 22): Session Manager is used instead.
- `database-sg`: inbound **PostgreSQL 5432** only from `website-sg`.

## 2. S3 bucket (backups and releases)
- **S3 → Create bucket**, e.g. `scrapdilli-files-<random>`, region Mumbai,
  *Block all public access* on, versioning on, default encryption on.
- **Management → Lifecycle rules**:
  - `backups/`: delete after **30 days** (keeps a month of daily copies).
  - `releases/`: delete after **30 days**.
  - `restore/`: delete after **7 days**.
  - Delete old (non-current) versions after 7 days.

## 3. Database: RDS for PostgreSQL
- **RDS → Create database** → *Standard create* → **PostgreSQL 17**.
- Template *Free tier* if offered, otherwise *Dev/Test*, **Single-AZ**.
- Name `scrapdilli-db`, master username e.g. `siteadmin`, and choose a long
  password (kept in my password manager; no `@ # / ?` symbols makes the
  address easier).
- Instance **db.t4g.micro**, storage **gp3 20 GB**, storage autoscaling on
  (max 100 GB).
- Connectivity: default VPC, **Public access: No**, security group
  `database-sg`.
- Additional configuration: initial database name **`scrapdilli`**, automated
  backups **7 days**, encryption on, deletion protection **on**.
- When it's ready, copy the **Endpoint**. The address is:

```
postgres://siteadmin:PASSWORD@scrapdilli-db.xxxxxxxx.ap-south-1.rds.amazonaws.com:5432/scrapdilli
```

No `?sslmode=` at the end: the server checks the database's certificate
with the Amazon RDS bundle (`DB_SSL_CA_FILE`), which is stricter.

## 4. The server: EC2
1. **IAM → Roles → Create role** for *EC2*, called `website-server`, with:
   - `AmazonSSMManagedInstanceCore` (Session Manager and deploys)
   - `CloudWatchAgentServerPolicy` (logs)
   - an inline policy for the bucket (replace BUCKET):

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow", "Action": "s3:GetObject",
         "Resource": ["arn:aws:s3:::BUCKET/releases/*", "arn:aws:s3:::BUCKET/restore/*"] },
       { "Effect": "Allow", "Action": "s3:PutObject",
         "Resource": "arn:aws:s3:::BUCKET/backups/*" }
     ]
   }
   ```
2. **EC2 → Launch instance**: name `scrapdilli-web`, **Amazon Linux 2023
   (64-bit Arm)**, type **t4g.small**, *no key pair* (Session Manager
   instead), security group `website-sg`, storage **30 GB gp3** (encrypted),
   *Advanced details → IAM instance profile*: `website-server`.
3. **EC2 → Elastic IPs → Allocate**, then *Associate* it with the server, so
   the address never changes. Note it (e.g. `13.232.10.20`).
4. **EC2 → Volumes** → the server's volume → *Tags*: add `backup` = `daily`.
   Then **EC2 → Lifecycle Manager → Create policy** (EBS snapshot policy)
   for volumes with that tag: daily at 03:00, keep **7**. (This covers the
   photos.)

## 5. First deploy and the settings file
1. **IAM → Identity providers → Add**: *OpenID Connect*, URL
   `https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`.
2. **IAM → Roles → Create role** → *Web identity* → that provider, audience
   `sts.amazonaws.com`, GitHub organization `garvdiga9`, repository
   `Scrap-express`, branch `main`. Name it `github-deploy`, with this inline
   policy (replace BUCKET, ACCOUNT_ID, INSTANCE_ID):

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow", "Action": "s3:PutObject",
         "Resource": "arn:aws:s3:::BUCKET/releases/*" },
       { "Effect": "Allow", "Action": "ssm:SendCommand",
         "Resource": [
           "arn:aws:ec2:ap-south-1:ACCOUNT_ID:instance/INSTANCE_ID",
           "arn:aws:ssm:ap-south-1::document/AWS-RunShellScript"
         ] },
       { "Effect": "Allow", "Action": "ssm:GetCommandInvocation", "Resource": "*" }
     ]
   }
   ```
3. GitHub → repo → **Settings → Secrets and variables → Actions → Variables**:
   `AWS_DEPLOY_ROLE_ARN` (the role's ARN), `AWS_BUCKET`, `AWS_INSTANCE_ID`.
4. GitHub → **Actions → Deploy to AWS → Run workflow**. The first run sets up
   the server (`deploy/aws/install.sh`: Node, Caddy, backups, logs) and then
   stops with "settings file isn't filled in yet". That is expected.
5. **EC2 → the server → Connect → Session Manager → Connect**, then:

   ```
   sudo nano /etc/website.env
   ```

   Copy every value from **Render → Environment**, then change these:

   | Name | Value on AWS |
   |---|---|
   | `DATABASE_URL` | the RDS address from step 3 |
   | `DB_SSL_CA_FILE` | `/etc/ssl/rds-global-bundle.pem` (already there) |
   | `UPLOAD_DIR` | `/var/data/uploads` (already there) |
   | `BACKUP_BUCKET` | the bucket name |
   | `SITE_URL` | **for testing:** `https://13-232-10-20.sslip.io` (the Elastic IP with dashes) |
   | `SESSION_SECRET`, `ADMIN_*` | same as Render |

   Everything else is copied as is: `FIREBASE_*`, `SMTP_*`, `WHATSAPP_*`,
   `BRAND_*`, `GA_MEASUREMENT_ID`, `ANDROID_*`, `GOOGLE_SITE_VERIFICATION`,
   `BING_SITE_VERIFICATION`. Save with Ctrl+O, Enter, Ctrl+X.

6. The test web address for Caddy:

   ```
   sudo nano /etc/caddy/caddy.env      # SITE_DOMAIN=13-232-10-20.sslip.io
   sudo systemctl restart caddy
   ```

7. Run **Deploy to AWS** again. It should end with "Live". Open
   `https://13-232-10-20.sslip.io/healthz`: it should say OK. The site now
   runs on AWS with an empty database (just the default rates).

## 6. Test copy of the data (a rehearsal)
1. On the live site: **Admin → Team → Backups → Download with photos**.
2. **S3 → the bucket → Upload** it into a folder `restore/`.
3. In Session Manager:

   ```
   sudo bash /opt/website/current/deploy/aws/restore-from-s3.sh s3://BUCKET/restore/site-backup-....tar.gz
   ```

   This puts the data into RDS and the photos into `/var/data/uploads`,
   then starts the site again.
4. Check on the test address: admin login, rates, an old pickup with photos,
   staff app login, a test booking (then delete it), customer Google login
   (add the sslip.io address in Firebase → Authentication → Authorized
   domains first), app alerts, Hindi pages.

## 7. Check the safety nets
- **CloudWatch → Log groups**: `website-app` and `website-access` exist with
  retention **6 months (180 days)**.
- Next morning: **S3 → backups/** has last night's file.
- **EC2 → Snapshots**: a snapshot from 03:00.
- **RDS → the database → Maintenance & backups**: automated backups on.

## 8. The real switch (a quiet evening, about 30 minutes)
1. Tell the staff not to use the app for 30 minutes.
2. Download a **fresh backup** from Render and repeat step 6.1–6.3.
3. Point the address at AWS:
   - At the domain seller (or in Cloudflare, set to *DNS only* until the
     certificate is issued): **A** records for `scrapdilli.com` and `www` →
     the Elastic IP.
   - On the server: `SITE_DOMAIN=scrapdilli.com, www.scrapdilli.com` in
     `/etc/caddy/caddy.env`, `SITE_URL=https://scrapdilli.com` in
     `/etc/website.env`, then
     `sudo systemctl restart caddy website`.
   - Add `scrapdilli.com` to Firebase Authorized domains.
4. On **Render**, set `SITE_URL` = `https://scrapdilli.com` too, so anyone
   still using the old onrender address is forwarded to the new one.
   Stop the staff and admin using Render from now on.
5. Check everything from step 6.4 again on the real address.
6. Update: UptimeRobot monitor, Google Search Console (new property +
   sitemap), Google Business Profile website link, Play app (if already
   released, the domain in the app's settings).
7. To deploy every change automatically from now on, add
   `push: branches: [main]` under `on:` in `.github/workflows/aws-deploy.yml`.

## 9. After the move
- Keep Render (forwarding only) for **2 weeks**, then download one last
  backup and delete the Render service and database.
- Delete the files in `restore/` in S3.
- Check the bill in **Billing → Bills** after the first week.
- When Cloudflare's proxy (orange cloud) is turned on later, Caddy must be
  told to trust Cloudflare's addresses, so the per-visitor limits still see
  the real visitor. That is a small change to the Caddyfile, done with the
  Cloudflare step.

## Useful commands (Session Manager)
```
sudo systemctl status website          # is the site running?
sudo tail -n 100 /var/log/website/app.log
sudo systemctl restart website
sudo systemctl start website-backup     # make a backup to S3 now
df -h /                                 # disk space left for photos
```

## If something goes wrong during the switch
Nothing is deleted on Render until step 9, so going back is: set `SITE_URL`
back to the Render address on Render, point the domain DNS back to Render,
and keep working there. Then try again another day.

A bad deploy goes back by itself (the previous version is restarted if the
new one doesn't answer `/healthz`).
