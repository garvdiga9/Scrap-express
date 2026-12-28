# ScrapYug on Google Play (Android app)

Our customer app is the website wrapped as a "Trusted Web Activity" (TWA).
Every website update reaches the app by itself; the app package only needs
rebuilding if the name, icon or web address changes. The staff and admin
apps are not on Play: our team installs them from the site (Install button).

Plan: closed testing in **March–April 2027**, public on Play at launch in
**May 2027** (after my exams).

## Before I build the package: decide these first

The package is tied to three things that are hard or impossible to change
later, so I build it only when all three are final:

1. **The brand name: ScrapYug** (chosen 28 Dec 2026). The app name comes from the site
   (`BRAND_NAME` on the server); the icon is `public/icons/icon-512.png`.
2. **The final web address** (`scrapyug.com`, our own domain on AWS, not
   `scrap-express.onrender.com`). The app opens this address and checks it
   through `/.well-known/assetlinks.json`.
3. **The package ID**, e.g. `com.scrapyug.app`. **It can never change once
   uploaded.** Set the same value on the server as `ANDROID_PACKAGE_NAME`.
   (The code already uses `com.scrapyug.app`.)

## Which Play account (decide with the CA and family)

| | Personal account | Organisation account (our LLP) |
|---|---|---|
| Fee | US$25 once | US$25 once |
| Needs | Aadhaar/PAN ID check | D-U-N-S number for the LLP (free, takes 1–4 weeks), LLP documents |
| Shown on Play as | My own name | The LLP's name |
| Testing rule | **Closed test with at least 12 testers for 14 days in a row** before going public | Not required |

Since we're starting an LLP, I'll open an **organisation account** once the
LLP is registered: it shows the firm's name and skips the 14-day test. I'll
check Google's current rules when I create it. If the LLP isn't ready in
time, a personal account works, but then the closed test must **start by
mid-April 2027** to go public in May.

## The store pictures (in this folder)

| File | Where it goes in Play Console |
|---|---|
| `play-icon-512.png` | Store listing → App icon |
| `feature-graphic-1024x500.png` | Store listing → Feature graphic |
| `screenshot-1-home.png` … `screenshot-4-what-we-buy.png` (1080 × 1920) | Store listing → Phone screenshots |

They are made from the site itself, with its current name. After the rename
or any new look, with the site running (locally or on the live address):

```
npm run store-pictures
node scripts/store-screenshots.js https://<our-domain>
```

## Store listing text (check every line before submitting)

**App name:** ScrapYug (30 characters max)

**Short description** (80 max):
> Bulk scrap pickup for businesses in Delhi NCR. Get quotes and track pickups.

**Full description:**
> ScrapYug buys scrap in bulk from factories, offices, hospitals, schools, malls,
> hotels, restaurants and warehouses across Delhi NCR.
>
> With the app:
> • Request a one-time or regular pickup (50 kg and above, within 50 km of Delhi)
> • Attach photos and videos of the scrap for an accurate quote
> • See today's scrap rates and get them every morning
> • Get the quote in the app and accept it with one tap
> • Choose a pickup slot and follow the pickup step by step
> • Get alerts when the quote is ready and when the team is on the way
> • Download the weighbridge slip, receipt and bills for every pickup
> • Keep business details (GSTIN, site address) for faster booking
>
> Every pickup is weighed on a weighbridge and paid by cash, UPI or bank
> transfer. We also take on demolition of commercial and institutional
> buildings within 50 km of Delhi, with a site survey and a detailed quote.

(The "GST invoice" wording is waiting for the CA: see the pre-launch list.)

**Category:** Business
**Contact email, phone, website:** our final ones (the site's footer)
**Privacy policy:** `https://<our-domain>/privacy`
**Account deletion:** `https://<our-domain>/delete-account`

## App content forms

- **Ads:** No.
- **App access:** "Login is optional (Google sign-in). Booking, rates and
  quotes work without an account." If Google asks for a test login, I make
  a fresh Google account only for reviewers.
- **Target audience:** 18 and over (businesses).
- **Government app / financial features / health:** No.

### Data safety answers

- Collects user data: **Yes**. Shares it with third parties: **No**.
- Encrypted in transit: **Yes**. Users can ask for deletion: **Yes** (in My
  Account, and at the deletion address above).

| Data type | Collected | Why |
|---|---|---|
| Personal info → Name | Yes | Contact person on requests, account |
| Personal info → Email address | Yes | Google sign-in; contact (optional on requests) |
| Personal info → Phone number | Yes | Contact for pickups |
| Personal info → Address | Yes | Pickup / site address |
| Personal info → Other info | Yes | Company name, GSTIN (optional); last 4 digits of the seller's ID, noted by our staff at the weighing |
| Location → Precise location | Yes (optional) | Only when the customer taps "Use my current location" |
| Photos and videos | Yes | Attached to requests for quoting; weighing photo |
| Files and docs | Yes (optional) | A GST-registered seller's own invoice, uploaded after the pickup |
| Device or other IDs | Yes (optional) | Notification token, only if alerts are turned on |

Not collected: contacts, payment card or bank details, messages, health,
web browsing, analytics that identify a person. (Payments to sellers are
made by our office; UPI/bank reference numbers are stored with the pickup.)

## Building the package (once the three decisions above are made)

1. Open **https://www.pwabuilder.com**, enter our final web address, then
   **Package for stores → Android → Generate package**.
   - Package ID: the one decided above.
   - App name and short name: ScrapYug.
   - Signing key: **Create new**.
2. Download the zip. **It holds `signing.keystore` and
   `signing-key-info.txt`: without them the app can never be updated.** I
   keep copies in Google Drive and on a pen drive, and never commit them.
3. Upload the `.aab` file from the zip to Play Console (closed testing
   first).

## After the first upload: open full-screen, no address bar

1. Play Console → **Test and release → App integrity → App signing**: copy
   the **SHA-256 fingerprint** of the *App signing key certificate* (and of
   the upload key from the PWABuilder zip).
2. On the server (`/etc/website.env` on AWS, see `docs/AWS-MOVE.md`):
   `ANDROID_PACKAGE_NAME=<package ID>` and
   `ANDROID_SHA256_CERT_FINGERPRINTS=<fingerprint 1>,<fingerprint 2>`,
   then restart the site.
3. Check `https://<our-domain>/.well-known/assetlinks.json` shows them, and
   open the test app: no browser bar at the top means it worked.

## Closed test (personal account only)

At least 12 testers, opted in, for 14 days in a row: family, staff and
friends with Android phones. Each one opens the test link, taps "Become a
tester" and installs the app from Play. I ask them to open it a few times
during the 14 days and tell me anything that looks wrong.
