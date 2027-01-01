# Setting up the Meta app and testing Meta sending

A step-by-step guide for the app's owner. It takes you from nothing to one ad sent from Studio to Meta, checked in Ads Manager, and then through Meta's App Review so every workspace can use it. What Studio sends, and why, is in `docs/PROVIDERS.md` ("Sending to Meta").

**Nothing in this guide spends money.** Studio only ever creates campaigns **paused**. An ad runs only if you turn it on yourself in Meta Ads Manager. Part 6 deletes the test campaigns at the end.

Meta renames buttons and menus in its developer dashboard from time to time. Where a name below doesn't match what you see, look for the same idea nearby; each step says what it's for.

---

## Before you start

You need:
- **A Facebook account** that is an admin of:
  - **a Meta ad account.** Your existing Golden Touch ad account is fine: nothing will run.
  - **a Facebook Page** to advertise as.

  It's easiest when both belong to the same business portfolio in Meta Business Suite.
- **Studio deployed** at its real https address, with `APP_URL` set to it. Meta sends people back to that address after they sign in, so this can't be tested on `localhost`.
- **The Base44 command line**, signed in to the app, to store the secrets.
- **A workspace in Studio where you're the owner**, with one project that has:
  - a square (1:1) image
  - optionally, a short vertical (9:16) video, to test video ads

  Both need a commercial licence, or advertising consent if they show a person.

Allow about an hour for Parts 1 to 6. App Review (Part 7) is Meta's own process. How long it takes varies, and Meta may ask questions.

---

## Part 1: Create the Meta app

1. Go to **developers.facebook.com** and sign in with the Facebook account above. If this is your first time, Meta asks you to register as a developer (accept the terms and verify your account).
2. Open **My Apps** and choose **Create app**.
3. When Meta asks what the app is for, choose the option for **creating and managing ads with the Marketing API**. If Meta asks for an app type instead, choose **Business**.
4. Name it something customers will recognise, such as **Advarix Studio**. It appears on the Meta sign-in screen your customers see. Enter your contact email.
5. If asked, connect the app to your **business portfolio**. Meta requires this for Business apps and for App Review later.
6. Create the app.

**Keep this tab open.** You'll come back to the app's dashboard in every part.

## Part 2: Turn on Facebook Login for Business, with Studio's return address

This is what lets a Studio workspace owner sign in with Meta and give Studio permission to create paused ads.

1. In the app's dashboard, add the product **Facebook Login for Business**. It may be under **Add product**, or already offered as part of the ads use case.
2. Open its **Settings**.
3. Under **Valid OAuth Redirect URIs**, add Studio's return address exactly. Replace the start with your real APP_URL and keep the rest:

   ```
   https://YOUR-APP-URL/api/public-routes/meta/callback
   ```

   It must match character for character: `https`, no trailing slash, the same host as `APP_URL`.
4. Leave **Client OAuth login** and **Web OAuth login** on. Save.

## Part 3: Add the Marketing API

1. In the dashboard, add the product **Marketing API** (skip this if the ads use case already added it).
2. Nothing else needs setting here. Studio asks for the permissions it needs when someone connects.

For reference, Studio asks for these five permissions, and no others:

| Permission | Why Studio needs it |
|---|---|
| `ads_management` | Create the paused campaign, ad set, ads, and upload the image or video |
| `business_management` | See ad accounts owned by a business portfolio |
| `pages_show_list` | List the Pages you can advertise as |
| `pages_read_engagement` | Read those Pages' names |
| `pages_manage_ads` | Create ads on behalf of the Page |

## Part 4: Store the three secrets in Base44

1. In the app's dashboard, open **App settings → Basic**. Copy the **App ID** (digits only). Click **Show** next to **App Secret** and copy it too.

   **Never paste the App Secret into a chat, an email or a document.** Anyone who has it can act as your app.
2. Store each value in Base44's Secrets, under exactly these names:

   Add `META_APP_ID` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*).

   Add `META_APP_SECRET` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*).

3. `META_TOKEN_KEY` is a key you make yourself. Studio uses it to lock up each workspace's Meta sign-in before storing it. Make a long random one:

   ```bash
   openssl rand -base64 48
   ```

   Then store the output:

   Add `META_TOKEN_KEY` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*).

   Keep it only in Base44. If it's ever changed, every workspace has to connect Meta again.

## Part 5: Check Studio sees the app

1. Sign in to Studio as the platform admin and open **Setup status** (`/admin/setup`). Click **Check again**.
2. The item **Meta app (sending ads)** should say **Done**, with "Meta accepted the app ID and secret. Workspaces can connect in Settings."

   If it says **Needs fixing**, the page names what's wrong:

   | What it says | What to do |
   |---|---|
   | "META_APP_ID isn't a Meta app ID (digits only)" | Copy the App ID again from App settings → Basic |
   | "META_TOKEN_KEY is shorter than 32 characters" | Make a new one with the `openssl` command in Part 4 |
   | "Meta didn't accept META_APP_ID with META_APP_SECRET" | The two are from different apps, or the secret was reset. Copy both again from the same app |
   | "APP_URL isn't a valid https address" | Set `APP_URL` to Studio's real https address |

A second item, **Meta connections and sends**, appears once the app checks out. It shows 0 workspaces connected for now.

## Part 6: Test it with your own account (before App Review)

Until Meta approves the app, **only people with a role on the app** (admins, developers or testers, under **App roles** in the dashboard) can connect. You created the app, so you already have a role. That's enough to test everything.

### 6.1 Connect

1. In Studio, open your workspace, then **Settings**. Scroll to **Meta ad account** and click **Connect Meta**.
2. Meta's sign-in opens, showing your app's name. Continue, choose the business, ad account and Page when Meta asks, and **allow every permission** requested.
3. You're sent back to Settings. ✅ You should see **"Meta connected. Now choose the ad account and Page."**
4. Choose the **ad account** and **Facebook Page**, then **Save choice**. ✅ "Ad account and Page saved", and then "Ready: ads can be sent from any project's Ads tab."

If you see a red message instead, check the troubleshooting table at the end.

### 6.2 Send an image ad

1. Open the project, then the **Ads** tab. Create an ad:
   - tick **Meta**
   - primary text and headline
   - a call to action
   - the destination (an https page on your site)
   - the square image
2. Save. The Meta card should say **ready**.
3. Click **Send to Meta, paused**:
   - Daily budget: **5** (it's paused, so nothing is spent).
   - Countries: **CA**.
   - Tick the box confirming the ad isn't about credit, jobs, housing, or social issues, elections or politics.
   - Click **Send, paused**.
4. ✅ You should see "Sent to Meta, paused: 1 ad. Turn it on in Ads Manager when you're ready." The ad's history shows "Sent …: 1 ad, CA$5.00/day, paused." with an **Open in Ads Manager** link.

### 6.3 Check it in Ads Manager

Click **Open in Ads Manager** and check:
- [ ] A campaign named after your ad, ending in "(Advarix)", is **Off (paused)**
- [ ] Objective: **Traffic**
- [ ] Ad set: daily budget 5, location Canada, age 18 and over, optimised for link clicks
- [ ] The ad shows your image, primary text, headline, call-to-action button and destination, posted as your Page
- [ ] Nothing says it's delivering or spending

Two settings are the least certain. They're marked "VERIFY WITH A REAL ACCOUNT" in `src/lib/providers/meta-ads.js`:
- **The call-to-action button:** check it's the one you chose (for example "Shop now").
- **Audience:** check that Advantage+ audience is **off**, so the ad set uses exactly the countries and age Studio set.

If either is wrong, tell me what Ads Manager shows and I'll correct it.

### 6.4 Send a video ad (optional, but worth doing once)

1. Add the 9:16 video to the same ad (or a new one) and save.
2. Send it paused, as in 6.2. ✅ You should see "Sent to Meta. 1 video is processing; its ad is added when Meta finishes."
3. Leave the Ads tab open. It checks every 10 seconds. Within a few minutes the history should change to "Sent …: 1 ad … paused."
4. In Ads Manager, check the video ad is there, paused, with a thumbnail.

If Meta can't process the video within 30 minutes, Studio deletes the whole campaign and says so. That's expected behaviour, not a fault in the test.

### 6.5 Check the safety behaviour (5 minutes)

- [ ] **Reconnect keeps your choices.** In Settings, click **Disconnect**, then **Connect Meta** again with the same Facebook account. Your ad account and Page should still be chosen.
- [ ] **A second send is refused while one is running.** While a video is processing, the **Send to Meta, paused** button is greyed out.
- [ ] **An ad can't be deleted mid-send.** Deleting the ad while its video is processing says "This ad is still being sent to Meta. Delete it once sending has finished."

### 6.6 Clean up

In Ads Manager, **delete the test campaigns**. Studio won't turn them on, but you don't want them sitting in the account. Optionally click **Disconnect** in Studio's Settings if you don't want the connection kept.

## Part 7: App Review, so every workspace can connect

Until this is done, your customers can't connect: only people with a role on your app can.

**Use `docs/META_APP_REVIEW.md`:** it has a checklist, ready-to-paste text for each permission, the reviewer account, test instructions and a screen-recording script.

1. **Business verification.** In the app's dashboard (or Meta Business Suite → Security Centre), verify your business. Meta asks for official business documents. Advanced Access needs a verified business.
2. **Request Advanced Access** for each of the five permissions in Part 3. Open **App Review → Permissions and Features**. For each permission, Meta asks:
   - **How the app uses it.** You can adapt the "Why Studio needs it" column from Part 3, for example: "Advarix Studio lets a business create ads from its own images and videos and sends them to its own Meta ad account as paused campaigns, which the business reviews and turns on in Ads Manager."
   - **A screen recording** of the flow. Record Part 6.1 to 6.3: connecting, choosing the ad account and Page, sending a paused ad, and showing it in Ads Manager. Show where each permission is used.
   - **Test instructions and a way for Meta to sign in to Studio.** Create a test user in Studio with a workspace that has a ready ad, and give Meta those sign-in details in the review form (not in chat or email).
3. Fill in these under **App settings → Basic**. Meta won't accept a submission without them.
   - **Privacy Policy URL:** `<APP_URL>/privacy` (the app must be Public for reviewers to open it)
   - **Terms of Service URL:** leave blank if Meta marks it optional; don't use Studio's terms page until your terms are written
   - **User data deletion:** choose **Data deletion callback URL** and enter `<APP_URL>/api/public-routes/meta/deletion`. When someone removes the app in Facebook and asks for their data to be deleted, Meta sends the request there; Studio deletes what it holds for them and gives Meta a confirmation code and a status page to show them. (If Meta only offers an instructions link, use `<APP_URL>/privacy#data-deletion`.)
   - an **app icon** and a **category**

   The privacy policy is published; the terms still need your text. The data deletion page is already written.

   **Test the deletion callback** once `META_APP_SECRET` is set, with a test Facebook account that connected Meta in a test workspace. In Facebook, open **Settings & privacy → Settings → Apps and websites**, remove Advarix Studio, then open the **Removed** tab, choose the app and **Send request** to delete your data (the menu names change from time to time). Facebook shows a confirmation code and a link: the link should open Studio's status page saying **Completed**, and the workspace's Settings should show Meta as not connected. If it says **Received**, the background run retries within 15 minutes. **Passed on the live app on 2027-01-01.** Repeat it after any change to the Meta app or `META_APP_SECRET`.
4. Submit. Meta may come back with questions; answer in the App Review area.
5. When approved, switch the app from **Development** to **Live** mode (the switch is at the top of the dashboard).
6. **Marketing API access level:** Meta limits how many API calls a new app may make. If Meta offers a higher Marketing API access tier in App Review, request it once you have real customers sending ads.

## Part 8: After approval

- [ ] Ask someone **without** a role on the app (a second Facebook account, or a customer) to connect Meta in their own Studio workspace and send one paused ad. This is the real proof App Review worked.
- [ ] Open **Setup status**. **Meta connections and sends** should show the connected workspaces and "0 failed sends in the last 7 days".
- [ ] Meta sign-ins last about 60 days. Studio warns a week before one expires and offers **Connect again**. Diary a check after the first two months.

---

## Troubleshooting

Each message below is what Studio shows, word for word.

| Message | Meaning | What to do |
|---|---|---|
| "Meta isn't set up for this app yet." | One of the three secrets or `APP_URL` is missing or malformed | Check Setup status (Part 5) |
| "The Meta sign-in was cancelled." | Someone clicked Cancel on Meta's screen | Connect again |
| "This sign-in link is invalid or has expired." / "This sign-in was already used or has expired." | The sign-in took over 15 minutes, or the back button was used | Start again from Settings |
| "Only the workspace's owners and admins can connect Meta." | The person isn't an owner or admin of that workspace | Change their role on the Team page, or ask an owner |
| "Meta didn't give Studio the permissions it needs…" | A permission was unticked on Meta's screen | Connect again and allow everything |
| "Connecting to Meta failed. Try again." | Meta refused the sign-in. Most often the redirect address in Part 2 doesn't match exactly, or (before App Review) the person has no role on the app | Check the redirect address; add the person under App roles as a tester |
| "Meta refused: … Check this Meta account can manage the chosen ad account and Page." | The Facebook account lacks access to that ad account or Page | Give it admin access in Meta Business Suite, then choose again |
| "Sending ads in … isn't supported yet." | The ad account's currency isn't one Studio can convert safely | Tell me the currency and I'll add it |
| "Meta refused the ad: …" | Meta's ad policies | Change the ad as Meta's message says |
| "Meta is busy or unavailable: …" | Temporary | Try again in a few minutes |
| "The Meta connection has expired or was removed. Connect again in Settings." | The sign-in ran out (about 60 days), or was removed in Facebook's settings | Connect again |
| "Meta refused Studio's access. Connect again." (Settings) / "Meta refused Studio's access. Connect again in Settings." | Meta turned down the stored sign-in, for example after access was removed in Facebook's settings | Click **Connect again** in Settings |

**If something fails, send me:** the exact message, which step you were on, and what Ads Manager shows. **Don't send** the App Secret, the token key, or screenshots showing them.
