# Setting up Google Ads and testing Google Ads sending

A step-by-step guide for the app's owner. It takes you from nothing to one ad sent from Studio to a Google Ads **test account** and checked there. It then covers applying for the access real accounts need. What Studio sends, and why, is in `docs/PROVIDERS.md` ("Sending to Google Ads").

**Nothing in this guide spends money.** Studio only ever creates campaigns **paused**, and the test in Part 6 uses a Google Ads **test account**, where ads never run and nothing is ever charged.

Google renames pages and buttons in Google Ads and Google Cloud from time to time. Where a name below doesn't match what you see, look for the same idea nearby; each step says what it's for.

Google Ads needs three things from Google. It helps to know up front what each is for:

| What | Where it comes from | What it's for |
|---|---|---|
| **Developer token** | A Google Ads **manager account**'s API Center | Identifies Studio to the Google Ads API. It starts limited and needs Google's approval (Basic Access) for real accounts |
| **OAuth client** (client ID and secret) | A **Google Cloud** project | Lets each workspace sign in with Google and allow Studio into its Google Ads |
| **Test accounts** | A separate **test manager account** | Let you try sending before Google approves the developer token |

---

## Before you start

You need:
- **A Google account** with **2-Step Verification** on (Google Ads asks for it when using the API).
- **Studio deployed** at its real https address, with `APP_URL` set to it. Google sends people back to that address after they sign in, so this can't be tested on `localhost`.
- **The Base44 command line**, signed in to the app, to store the secrets.
- **Two images** in a Studio project, each 5 MB or smaller:
  - a **landscape** image at 1.91:1, at least 600×314 (1200×628 is typical)
  - a **square** image, at least 300×300

  Each needs rights recorded, as for any file used in an ad.

Allow about an hour of your time. Google's review of the developer token (Part 7) takes a few days, and test accounts work meanwhile.

## Part 1: Get a developer token

The developer token comes from a Google Ads **manager account**: a Google Ads account for managing other accounts. If you already manage Golden Touch's Google Ads from one, use it.

1. If you don't have a manager account, create one at Google Ads' manager accounts page (search "Google Ads manager account"). It's free and runs no ads itself.
2. Sign in to the manager account and open **Admin → API Center** (in some versions, **Tools & Settings → Setup → API Center**). The API Center appears only in manager accounts.
3. Fill in the form: your company name, website and a contact email. Accept the API terms.
4. The page now shows your **developer token**, a string of letters and numbers, and its **access level**. A new token starts limited: **Test Account Access** works only with Google Ads test accounts. Part 7 applies for **Basic Access**, which works with real accounts.

**Never paste the developer token into a chat, an email or a document.** Keep it for Part 4.

## Part 2: Create the OAuth client in Google Cloud

1. Go to the **Google Cloud console** (`console.cloud.google.com`), signed in with the same Google account. Create a project, for example `Advarix Studio`.
2. **Turn on the API:** in **APIs & Services → Library**, search for **Google Ads API** and click **Enable**.
3. **Set up the sign-in screen:** open **APIs & Services → OAuth consent screen** (called **Google Auth Platform → Branding** in newer versions).
   - **User type:** External.
   - **App name:** `Advarix Studio`. Add a support email, and Studio's address as the home page.
   - **Scopes** (or **Data access**): add `https://www.googleapis.com/auth/adwords`, the Google Ads scope.
   - **Test users** (or **Audience**): add your own Google account. While the screen is in **Testing**, only test users can sign in.
4. **Create the client:** open **APIs & Services → Credentials → Create credentials → OAuth client ID**.
   - **Application type:** Web application.
   - **Name:** `Advarix Studio`.
   - **Authorized redirect URIs:** add exactly
     ```
     <APP_URL>/api/public-routes/google-ads/callback
     ```
     with Studio's real address in place of `<APP_URL>`, for example `https://studio.example.com/api/public-routes/google-ads/callback`. It must be https, with no space or slash at the end. If it's different by even one character, Google shows "redirect_uri_mismatch" instead of signing in.
5. Click **Create**. Google shows the **Client ID** (it ends in `.apps.googleusercontent.com`) and the **Client secret**. Keep them for Part 4.

**While the sign-in screen is in Testing, Google ends each sign-in after 7 days.** That's fine for this test. Before real customers connect, publish it (Part 7).

## Part 3: Make a Google Ads test account

Test accounts behave like real ones, but their ads never run and nothing is charged. They're what a limited developer token works with.

1. Use a Google account that **isn't** already linked to a Google Ads account. A new Gmail address is simplest. Add it as a test user on the sign-in screen (Part 2, step 3) too.
2. Signed in as that account, create a **test manager account**. Google's Google Ads API documentation calls this "Create a test manager account": it's the same sign-up as Part 1, started from the test account page. Test manager accounts show a red **Test account** label.
3. Inside the test manager account, create a **client account**: **Accounts → + → Create new account**. Give it a name like `Golden Touch test`, your currency (for example CAD) and time zone.

## Part 4: Store the four secrets in Base44

Store each value in Base44's Secrets, under exactly these names:

Add `GOOGLE_ADS_DEVELOPER_TOKEN` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*).

Add `GOOGLE_ADS_CLIENT_ID` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*).

Add `GOOGLE_ADS_CLIENT_SECRET` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*).

`GOOGLE_ADS_TOKEN_KEY` is a key you make yourself. Studio uses it to lock up each workspace's Google sign-in before storing it. Make a long random one:

```bash
openssl rand -base64 48
```

Then store the output:

Add `GOOGLE_ADS_TOKEN_KEY` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*).

Keep it only in Base44. If it's ever changed, every workspace has to connect Google Ads again.

## Part 5: Check Studio sees the settings

1. Sign in to Studio as the platform admin and open **Setup status** (`/admin/setup`). Click **Check again**.
2. The item **Google Ads (sending ads)** should say **Done**, with "Settings are in place. 0 workspaces connected, 0 failed sends in the last 7 days. Google can only confirm the settings when someone connects."

   If it says **Needs fixing**, the page names what's wrong:

   | What it says | What to do |
   |---|---|
   | "GOOGLE_ADS_DEVELOPER_TOKEN is too short" | Copy the token again from API Center |
   | "GOOGLE_ADS_CLIENT_ID isn't an OAuth client ID (it ends in .apps.googleusercontent.com)" | Copy the Client ID again from Credentials; it's not the project ID or number |
   | "GOOGLE_ADS_CLIENT_SECRET is too short" | Copy the Client secret again |
   | "GOOGLE_ADS_TOKEN_KEY is shorter than 32 characters" | Make a new one with the `openssl` command in Part 4 |
   | "APP_URL isn't a valid https address (Google sends people back to it)" | Set `APP_URL` to Studio's real https address |

## Part 6: Send one ad to the test account

### 6.1 Connect

1. In Studio, open the Golden Touch workspace (you must be an owner or admin), then **Settings**. Find **Google Ads account** and click **Connect Google Ads**.
2. Google asks you to choose a Google account: pick the **test** account from Part 3. You may see "Google hasn't verified this app". That's expected while the sign-in screen is in Testing: click **Continue**.
3. Allow Studio to **manage your AdWords campaigns** (Google's name for the Google Ads scope).
4. Google sends you back to Settings with **"Google Ads connected. Now choose the account."**
5. Under **Google Ads account**, choose `Golden Touch test (CAD) · test` and click **Save choice**. You'll see **"Google Ads account saved"**, and the card shows **"Ready: ads can be sent from any project's Ads tab."**

   Only accounts that can run ads are listed: the client account is, the test manager account isn't.

Start the sign-in and finish it within 15 minutes, and don't use the back button on Google's screens: each sign-in link works once.

### 6.2 Make a Google Ads ad

1. Open the project with your two images, then the **Ads** tab, and click **New ad**.
2. Tick **Google Ads** under Platforms. Fill in:
   - **Headline:** up to 30 characters
   - **Long headline:** up to 90
   - **Description:** up to 90
   - **Business name:** up to 25
   - **Call to action**
   - **Destination web address:** starting with `https://`
3. Under **Images and videos**, choose the landscape and the square image, then **Save**.
4. The box on the right should say **Google Ads (responsive display): ready**.

### 6.3 Send it, paused

1. In the Google Ads box, click **Send to Google Ads, paused**.
2. Fill in:
   - **Daily budget:** 20 is fine. It's a test account: nothing is spent.
   - **Most per click:** 1.
   - **Countries:** `CA`.
3. Tick **"This ad isn't political advertising aimed at the European Union."** Google asks every campaign to declare this; **Send, paused** stays greyed out until you do.
4. Click **Send, paused**. It takes a few seconds. You'll see **"Sent to Google Ads, paused, in account … Turn it on in Google Ads when you're ready."**
5. The ad's history shows "Sent … to …: CA$20.00/day, paused." with a link to **Open Google Ads**.

### 6.4 Check it in Google Ads

1. Open Google Ads as the test account and switch to `Golden Touch test`.
2. Under **Campaigns**, there's a **paused** Display campaign named after the ad, then "Advarix" and the date and time, for example `Spring serum launch · Advarix · 2027-01-02 14:05 3fa1`.
3. Open it and check:
   - the budget and the maximum per click you entered, and the country
   - an ad group containing one **responsive display ad** with your headline, long headline, description, business name, both images and the destination address
4. Leave it paused. In a test account it would never run anyway.

### 6.5 Check the safety behaviour (5 minutes)

- **Sign in as a member who isn't an owner or admin** (or ask one to). They see "Owners and admins can send this ad to Google Ads." and no button.
- **Disconnect** in Settings. The card goes back to **Connect Google Ads**, and Studio asks Google to cancel its access. The campaign stays in Google Ads.
- **Remove Studio's access in your Google account** (myaccount.google.com → Security → Third-party connections) while connected, then try a send. Studio says Google refused, and Settings now shows **"Google Ads refused Studio's access…"** with **Connect again**.

### 6.6 Clean up (optional)

Remove the test campaign in Google Ads if you like. Studio doesn't delete anything in Google Ads.

## Part 7: Basic Access and publishing the sign-in screen, for real accounts

Two approvals are needed before customers can send to their real Google Ads accounts:

1. **Basic Access for the developer token.** In the manager account's **API Center**, choose **Apply for Basic Access**. Google asks how the tool uses the API. Describe what Studio does:
   - it creates paused Display campaigns with one responsive display ad, from the customer's own images and copy
   - the customer chooses the budget, maximum per click and countries
   - nothing is turned on by Studio

   Google may ask for a short design document with screenshots; the screenshots from Part 6 work. The review usually takes a few business days. Until it's approved, sending to a real account shows "The app's Google Ads developer token only works with test accounts so far. Use a test account, or apply for Basic Access in the API Center."
2. **Publish the sign-in screen.** In Google Cloud's **OAuth consent screen** (or **Audience**), click **Publish app**. The Google Ads scope is a sensitive scope, so Google verifies the app first. Be ready with:
   - a privacy policy page on Studio's domain: `<APP_URL>/api/public-routes/legal/privacy`, once your text is added (see "Privacy policy and terms" on the Setup status page)
   - a short video of the sign-in and a send
   - proof you own the domain

   Until then, only listed test users can connect, and their sign-ins end after 7 days.

When both are approved, tell me. I'll mark Google Ads sending as verified in the docs. Every workspace can then connect its own Google Ads account in Settings; the connection ends automatically when the person who made it leaves the workspace or deletes their account.

## Troubleshooting

Every message below is worded exactly as Studio shows it. Where Studio adds Google's own words, they appear after "refused the ad:" or "refused access:".

| Message | Meaning | What to do |
|---|---|---|
| "Google Ads isn't set up for this app yet." | One of the four secrets or `APP_URL` is missing or malformed | Check Setup status (Part 5) |
| "redirect_uri_mismatch" (on Google's page) | The redirect URI in Part 2 doesn't match exactly | Copy it again, character by character |
| "The Google sign-in was cancelled." | Someone cancelled on Google's screen | Connect again |
| "This sign-in link is invalid or has expired. Start again from Settings." / "This sign-in was already used or has expired. Start again from Settings." | The sign-in took over 15 minutes, or the back button was used | Click **Connect Google Ads** again |
| "Only the workspace's owners and admins can connect Google Ads." | The person isn't an owner or admin of that workspace | Change their role on the Team page, or have an owner connect |
| "Google didn't give Studio access to Google Ads. Connect again and allow access." | The Google Ads permission was unticked on Google's screen | Connect again and allow it |
| "Connecting to Google Ads failed. Try again." | Google refused the sign-in. Most often the Client ID and secret don't belong together, or the account isn't a test user while the screen is in Testing | Copy both again (Part 4), and check the test users (Part 2) |
| "That Google Ads account isn't available to this Google account." | The Google account lost access to it | Give it access in Google Ads, or choose another |
| "The app's Google Ads developer token only works with test accounts so far. Use a test account, or apply for Basic Access in the API Center." | The developer token isn't approved for real accounts yet | Use a test account, or finish Part 7 |
| "Google didn't accept the app's developer token. Check GOOGLE_ADS_DEVELOPER_TOKEN." | The token was mistyped or reset | Copy it again from API Center |
| "Google doesn't allow the app's developer token with this Google Cloud project." | Google has tied the token to another Cloud project | Use the Cloud project the token was first used with, or ask Google Ads API support |
| "This Google account can't manage that Google Ads account. Choose the account again in Settings." | Access to the Google Ads account was removed | Give access again in Google Ads, or choose another account |
| "This Google account has no Google Ads account. Sign in with one that does." | The Google account isn't a Google Ads user | Connect with the account from Part 3 |
| "Google Ads needs 2-Step Verification on this Google account. Turn it on, then connect again." | 2-Step Verification is off | Turn it on in the Google account, then connect again |
| "That Google Ads account isn't active. It may be cancelled or not finished setting up." | The account is cancelled or incomplete | Finish setting it up in Google Ads |
| "The Google Ads account hasn't accepted Google's terms yet. Accept them in Google Ads first." | New account, terms not accepted | Open it in Google Ads and accept |
| "That Google Ads account is suspended." | Google suspended it | Resolve it with Google Ads support |
| "Google Ads refused the ad: …" | Google's ad policies, or a setting Google rejected | Change the ad as Google's message says, or send me the message |
| "An image is over Google Ads' 5 MB limit." | An image is too large | Use a smaller image |
| "Google Ads doesn't recognise these country codes: …" | A country code isn't valid | Use two-letter codes such as CA, US, GB |
| "Sending ads in … isn't supported yet." | The account's currency isn't one Studio can convert safely | Tell me the currency and I'll add it |
| "The most you'll pay per click can't be more than the daily budget." | The maximum per click is above the budget | Lower it, or raise the budget |
| "Google Ads didn't answer in time, so Studio can't tell whether the campaign was made. Check Google Ads for a paused campaign with this ad's name before sending again." | The answer to the create request was lost | Look in Google Ads first; send again only if it isn't there |
| "The Google Ads connection has expired or was removed. Connect again in Settings." / "Google Ads refused Studio's access…" (Settings) | Access was removed in the Google account, or a Testing sign-in passed its 7 days | Click **Connect again** |
| "Google Ads is busy. Try again in a minute." / "Google Ads had a problem. Try again." / "Google didn't answer. Try again." | Temporary | Try again in a few minutes |

If Setup status shows failed sends, open the app's server logs in Base44 and look for "google publish failed" or "google connect failed". Those lines hold Google's reason without any personal details.
