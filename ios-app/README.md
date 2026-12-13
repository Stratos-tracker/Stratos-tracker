# Stratos for iPhone and iPad

`ios-app/` is the App Store version of Stratos. It's a native iOS shell made with Capacitor 9 that loads `https://stratos-tracker.com/app/`. The site and the app stay in step, so a website deploy updates the app too and you don't resubmit for every change. Apple reviews the app once per version you submit.

The app adds native features a website can't have:

- **Sign-in sheet.** Google, Apple and Discord sign-in open in the system browser sheet and come back into the app. Google blocks sign-in inside embedded web views.
- **Flight notifications.** You get "about 10 minutes to arrival", scheduled ahead of time so it arrives with the phone locked. If the app is in the background, you also get "airborne" and "landed".
- **Screen stays on.** The EFB and the live map keep the screen on, for a cockpit mount.
- **No Pro purchase buttons.** App Store rule 3.1.1 bans selling digital subscriptions in an app through anything but Apple's in-app purchase.
- **Offline page.** It shows when there is no connection.

There is no Mac, so GitHub's Mac runners build it with `.github/workflows/ios.yml`. Every push that touches `ios-app/` checks that it compiles. To upload a build to TestFlight, go to **Actions → iOS app → Run workflow**.

---

## Your steps, in order

Claude can't do these steps, because each needs your Apple ID, your password, 2FA or a signature. They take about an hour, plus Apple's waiting times.

### 1. Join the Apple Developer Program (US$99 a year)
1. Go to <https://developer.apple.com/programs/enroll/> and sign in with your Apple ID. 2FA must be on.
2. Enroll as an **Individual**. The store then shows your own name as the seller. An Organization needs a D-U-N-S number and takes longer.
3. Pay. Approval can take from a few minutes to about 2 days, and you'll get an email.
4. Open <https://developer.apple.com/account> → **Membership details** and copy your **Team ID**, which is 10 characters like `AB12CD34EF`.

### 2. Accept the agreements
Go to <https://appstoreconnect.apple.com> → **Business** and accept the **Free Apps** agreement. Nothing uploads until you do. You only need Paid Apps if you sell in-app purchases later.

### 3. Register the app's ID
Go to <https://developer.apple.com/account/resources/identifiers/list> → **+** → **App IDs** → **App**:
- Description: `Stratos`
- Bundle ID: **Explicit**, `com.stratostracker.app`
- Capabilities: tick **Sign in with Apple**. Step 7 needs it.
- Then click **Continue → Register**.

### 4. Create the app in App Store Connect
Go to **Apps → + → New App**:
- Platforms: **iOS**
- Name: try `Stratos`. If it's taken, use something like `Stratos Flight Sim Companion`. This is the store name only, and the home screen still says "Stratos".
- Primary language: English
- Bundle ID: `com.stratostracker.app`
- SKU: `stratos-ios`
- Access: Full

### 5. Make an API key so GitHub can sign and upload builds
Go to **Users and Access → Integrations → App Store Connect API → Team Keys → +**:
- Name: `GitHub builds`. Access: **Admin**. Cloud signing needs Admin to create the distribution certificate.
- **Download** the `.p8` file. Apple lets you download it only once, so keep it somewhere safe and don't put it in the repo.
- Copy the **Key ID** from the key's row and the **Issuer ID** shown above the table.

### 6. Give the key to GitHub
Go to <https://github.com/Stratos-tracker/Stratos-tracker/settings/secrets/actions> → **New repository secret** and add four secrets:

| Name | Value |
|---|---|
| `APPLE_TEAM_ID` | your Team ID from step 1 |
| `ASC_KEY_ID` | the Key ID |
| `ASC_ISSUER_ID` | the Issuer ID |
| `ASC_KEY_P8` | open the `.p8` in Notepad and paste **all** of it, including the `-----BEGIN…` and `-----END…` lines |

### 7. Turn on Sign in with Apple
Apple rule 4.8 says that an app offering Google or Discord sign-in must also offer Sign in with Apple. The relay already has the code for it and only needs the keys.
1. Go to **Identifiers → + → Services IDs**. Description `Stratos web sign-in`, identifier `com.stratostracker.signin`. Register it, then open it, tick **Sign in with Apple → Configure**:
   - Primary App ID: `com.stratostracker.app`
   - Domains: `stratos-relay.jadhariri108.workers.dev`
   - Return URL: `https://stratos-relay.jadhariri108.workers.dev/api/auth/oauth/callback/apple`. If you set `OAUTH_REDIRECT_BASE`, use that base plus `/api/auth/oauth/callback/apple` instead.
2. Go to **Keys → +**. Name `Sign in with Apple`, tick **Sign in with Apple**, configure it with the primary App ID, then register and **download** the `.p8`. Copy its Key ID.
3. Set these four secrets on the relay. Run each command, then **paste** the value at its prompt. Don't pipe it in.

   ```powershell
   cd relay/worker
   npx wrangler secret put APPLE_CLIENT_ID      # com.stratostracker.signin
   npx wrangler secret put APPLE_TEAM_ID        # your Team ID
   npx wrangler secret put APPLE_KEY_ID         # the Sign in with Apple key's ID
   npx wrangler secret put APPLE_PRIVATE_KEY    # the whole .p8 text
   ```
4. To check it worked, run `curl https://stratos-relay.jadhariri108.workers.dev/api/auth/providers`. It should now list `apple`.

### 8. Ship the website and relay changes
The app needs this repo's changes to be live:
- `app/js/native-app.js`, `app/js/account/auth.js`, `app/js/account/live.js` and `cloudflare/build.mjs` are part of the site. They deploy when pushed to `main`.
- The hand-back to the app is in `relay/worker/src/accounts.js`. Deploy it with `cd relay/worker; npx wrangler deploy`.

### 9. Build and upload to TestFlight
Go to **GitHub → Actions → iOS app → Run workflow**, leave "upload" ticked and run it. It takes about 10–15 minutes. After that, App Store Connect → **TestFlight** shows the build as "Processing" for another 5–30 minutes.

### 10. Install it on your iPhone
1. Go to **TestFlight → Internal Testing → +**, create a group called `Me` and add yourself.
2. Install **TestFlight** from the App Store on your iPhone and open the invite. Stratos installs like a normal app.
3. Test these:
   - Sign in with email.
   - Sign in with Google, Apple and Discord. A sheet should open and then return you signed in.
   - Fly with the PC bridge running and confirm the phone follows.
   - Lock the phone during a flight more than 12 minutes from landing and check that the arrival notification arrives.
   - Open the EFB on an iPad, if you have one.
   - Delete a test account in Settings.

### 11. Fill in the App Store listing
Do this in App Store Connect → your app → the **1.0** version page.
- **Screenshots** are required for both:
  - iPhone 6.9" at 1320 × 2868
  - iPad 13" at 2064 × 2752

  You can take them on real devices from TestFlight, or ask Claude to capture them from the site at those sizes.
- **Promotional text / description / keywords:** see the draft below.
- **Support URL:** `https://stratos-tracker.com/`. **Privacy Policy URL:** `https://stratos-tracker.com/app/privacy.html`.
- **App Privacy** questionnaire:
  - Data linked to the user: **Contact Info** (email, name) and **User ID**, for App Functionality.
  - **Usage Data → Product Interaction**, for Analytics. Google Analytics runs on the hosted pages after consent.
  - Answer **No** to "used for tracking".
- **Age rating:** answer No to everything. The result is 4+.
- **Category:** Navigation, or Utilities. **Price:** Free.

### 12. Write the review notes, then submit
A reviewer has no flight simulator, so the app has a **demo flight**. On iPhone it's the **Demo flight** button above the tab bar. On iPad it's **▶ Watch a demo flight** at the bottom of the map. It plays a San Francisco → Los Angeles flight in about 3½ minutes through the same screens as a real flight, including the arrival notification. Anyone can use it, not only reviewers; Apple rejects anything that behaves differently for reviewers.

In **App Review Information**:
- **Sign-in required:** no. The map, the demo flight, charts and weather work without an account. Still, create a demo account and enter it, so the reviewer can try the account features.
- **Notes**, for example:
  > Stratos is a companion for desktop flight simulators (X-Plane, MSFS). The Stratos bridge on the pilot's PC publishes the simulated aircraft to their account, and this app follows that flight live, sends arrival notifications, and provides charts, briefing and a logbook.
  > No simulator is needed to review it: tap "Demo flight" (iPhone, above the tab bar) or "Watch a demo flight" (iPad, bottom of the map). A recorded San Francisco → Los Angeles flight plays in about 3½ minutes with the live map, flight data and the arrival notification. Tap the aircraft for its data strip.
- Optional: add a 1-minute video of a real simulator flight being followed on the phone.

Then click **Add for Review → Submit**. Review usually takes 1–3 days.

---

## Draft store text
**Subtitle (30 characters max):** Your flight sim, on your phone

**Promotional text:** Follow your simulator flight live from your phone or iPad: map, flight data, charts and an arrival alert, with no cables or setup on the phone.

**Description:**
Stratos is the companion for X-Plane and Microsoft Flight Simulator pilots.

• Live flight: the Stratos bridge on your PC sends your aircraft to your account, and your iPhone or iPad follows it anywhere, with position, altitude, speed, route progress and ETA.
• Arrival alert: get a notification about ten minutes before you land, even with the phone locked.
• EFB: airport charts, weather and briefing on your iPad, with the screen kept on for your cockpit mount.
• Logbook: every flight recorded with landing rate and route.
• Sign in with your email, Apple, Google or Discord.

Stratos needs the free Stratos bridge running on the PC with your simulator for live tracking. Charts, weather and the logbook work without it.

**Keywords:** flight simulator,x-plane,msfs,efb,charts,flight tracker,logbook,pilot,aviation,simbrief

---

## When something fails
- **The workflow fails at "Sign and upload".** Read the log. "No Accounts" or a permission error usually means the API key isn't **Admin**, or a secret has a typo. "Cloud signing permission error" means the key's role is too low.
- **Sign-in sheet doesn't return to the app.** Check that the relay was deployed after step 8.
- **Pro.** `PRO_LOCKED` in `app/js/pro.js` is `false` today, so everything is free and the app shows no prices. Before you lock features behind Pro, decide how iPhone users get it. Either add Apple in-app purchase, or keep the Pro gate and its prices hidden in the app with `html.ios-app`. Otherwise App Review will reject the update.
- **New version.** Bump `version` in `ios-app/package.json`, run the workflow, and submit that build. Build numbers count up by themselves.
