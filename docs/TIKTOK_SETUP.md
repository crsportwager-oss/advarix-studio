# Setting up the TikTok app and testing TikTok upload

A step-by-step guide for the app's owner. It takes you from nothing to one ad's video and identity uploaded from Studio to a TikTok ad account, then checked in TikTok Ads Manager. What Studio uploads, and why it doesn't create campaigns, is in `docs/PROVIDERS.md` ("Uploading to TikTok").

**Nothing in this guide spends money.** For TikTok, Studio creates no campaign, ad group or ad. It only puts videos in the ad account's library, along with an identity: the name and picture an ad shows. Nothing runs until you build and turn on an ad yourself in TikTok Ads Manager.

TikTok renames pages and buttons in its developer portal from time to time. Where a name below doesn't match what you see, look for the same idea nearby; each step says what it's for.

---

## Before you start

You need:
- **A TikTok for Business account** with a **TikTok ad account** you're an admin of. Your existing Golden Touch ad account is fine: nothing will run. TikTok doesn't let personal TikTok accounts or individual developers build apps, so register as the business.
- **Studio deployed** at its real https address, with `APP_URL` set to it. TikTok sends people back to that address after they sign in, so this can't be tested on `localhost`.
- **The Base44 command line**, signed in to the app, to store the secrets.
- **A test video** in a Studio project:
  - vertical 9:16, at least 540×960
  - 5 to 60 seconds long, with sound
  - ideally **under 10 MB**, which is TikTok's advice for videos uploaded by link, as Studio does
- Optionally, a **square image** in the same project (your logo, say) to use as the ad's profile picture. It needs rights recorded, like any file used in an ad.

Allow about 30 minutes of your time, plus TikTok's review of the app, which can take a few days.

## Part 1: Register as a TikTok developer

1. Go to the **TikTok API for Business** portal (`business-api.tiktok.com/portal`) and sign in with your TikTok for Business account.
2. Choose **Become a Developer** and fill in the form: your company name, website and a short description of what you'll build. For example: "Advarix Studio lets businesses upload their own ad videos to their TikTok ad accounts."
3. Submit it and wait for TikTok to approve you as a developer. You'll get an email.

## Part 2: Create the app, with Studio's return address

1. In the portal, open **My Apps** and choose **Create an App** (sometimes **Create New**).
2. Fill in:
   - **App name:** for example `Advarix Studio`.
   - **Description:** what Studio does with TikTok. Say that it uploads the customer's own videos and creates the identity their ad shows, and that it never creates or runs campaigns.
   - **Advertiser redirect URL:** exactly
     ```
     <APP_URL>/api/public-routes/tiktok/callback
     ```
     with Studio's real address in place of `<APP_URL>`, for example `https://studio.example.com/api/public-routes/tiktok/callback`. It must be https, with no space or slash at the end. If it's different by even one character, TikTok refuses the sign-in.
   If the form asks for a **privacy policy** or **terms** address, use `<APP_URL>/privacy` (published; the app must be Public for reviewers to open it) and `<APP_URL>/api/public-routes/legal/terms` once your terms are written (that page says it isn't published until then).
3. Under **Scope of permission**, tick what Studio uses:

   | Permission | Why Studio needs it |
   |---|---|
   | Ad Account Management | List the ad accounts you allow Studio to use, with their names |
   | Ads Management | Upload videos and images to the ad account's library, and create the identity |
   | Creative Management (if listed separately) | Some portal versions put the creative library here |

   If TikTok lists identities or creatives as their own permissions, tick those too. Leave everything else unticked: Studio doesn't read reports, audiences or Pixels.
4. Submit the app. TikTok reviews it before the app can be used. While it's being reviewed, do Part 3.

## Part 3: Store the three secrets in Base44

1. When the app is approved, open it in **My Apps**. Copy the **App ID** (digits only) and the **Secret**.

   **Never paste the Secret into a chat, an email or a document.** Anyone who has it can act as your app.
2. Store each value in Base44's Secrets, under exactly these names:

   Add `TIKTOK_APP_ID` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*).

   Add `TIKTOK_APP_SECRET` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*).

3. `TIKTOK_TOKEN_KEY` is a key you make yourself. Studio uses it to lock up each workspace's TikTok sign-in before storing it. Make a long random one:

   ```bash
   openssl rand -base64 48
   ```

   Then store the output:

   Add `TIKTOK_TOKEN_KEY` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*).

   Keep it only in Base44. If it's ever changed, every workspace has to connect TikTok again.

## Part 4: Check Studio sees the app

1. Sign in to Studio as the platform admin and open **Setup status** (`/admin/setup`). Click **Check again**.
2. The item **TikTok (uploading ad videos)** should say **Done**, with "Settings are in place. 0 workspaces connected, 0 failed uploads in the last 7 days."

   If it says **Needs fixing**, the page names what's wrong:

   | What it says | What to do |
   |---|---|
   | "TIKTOK_APP_ID isn't a TikTok app ID (digits only)" | Copy the App ID again from the app's page in My Apps |
   | "TIKTOK_APP_SECRET is too short" | Copy the Secret again; part of it was probably missed |
   | "TIKTOK_TOKEN_KEY is shorter than 32 characters" | Make a new one with the `openssl` command in Part 3 |
   | "APP_URL isn't a valid https address (TikTok sends people back to it)" | Set `APP_URL` to Studio's real https address |

   Unlike Meta, TikTok has no way for Studio to check the App ID and Secret on their own. The first real check is the sign-in in Part 5.

## Part 5: Connect and upload one ad

### 5.1 Connect

1. In Studio, open the Golden Touch workspace (you must be an owner or admin), then **Settings**. Find the card **TikTok ad account** and click **Connect TikTok**.
2. TikTok asks you to sign in and shows the ad accounts you can give Studio access to. **Tick the ad account to test with**, and allow the permissions it lists.
3. TikTok sends you back to Settings with **"TikTok connected."**
   - If you ticked **one** ad account, it's chosen already.
   - If you ticked **more than one**, pick it under **TikTok ad account** and click **Save choice**.
4. The card now shows **Connected by** (you) and the ad account's name and number, and **"Ready: ads' videos can be uploaded from any project's Ads tab."**

Start the sign-in and finish it within 15 minutes, and don't use the back button on TikTok's screens: each sign-in link works once.

### 5.2 Make a TikTok ad

1. Open the project with your test video, then the **Ads** tab, and click **New ad**.
2. Tick **TikTok** under Platforms. Fill in:
   - **Primary text:** up to 100 characters, no emoji
   - **Call to action**
   - **Destination web address:** starting with `https://`
3. Under **Images and videos**, choose the 9:16 video, then **Save**.
4. The TikTok box on the right should say **TikTok: ready**. A yellow note reminds you TikTok videos need sound: Studio can't check that, so check the video yourself.

### 5.3 Upload it

1. In the TikTok box, click **Upload to TikTok**.
2. **Name shown on the ad:** it starts as the name used last time, or the first time as the workspace's business name. Change it if you like (up to 100 characters).
3. **Profile picture:** choose your square image, or leave **TikTok's default picture**. Only exactly square images with rights recorded are listed.
4. Click **Upload**. It normally takes under a minute. You'll see **"Uploaded 1 video to TikTok ad account … Finish the ad in TikTok Ads Manager."**
5. The ad's history shows the upload, with a link to **Open TikTok Ads Manager**.

### 5.4 Check it in TikTok Ads Manager

1. Open TikTok Ads Manager (`ads.tiktok.com`) and switch to the ad account you chose.
2. Open the ad account's **creative library** (under **Tools** or **Assets → Creatives**, depending on the version). The video should be there, named after the file with the upload date and a short code, for example `Serum turning · 2027-01-02 14:05 3fa1.mp4`.
3. Start creating an ad, and at the ad step look at the **identity** list. **Golden Touch** (or the name you entered), with your picture, should be there as a custom identity.
4. You can stop here without publishing anything: close the draft or delete it. Nothing was spent.

### 5.5 Check the safety behaviour (5 minutes)

- **Upload the same ad again** without changing the name or picture. Studio reuses the identity instead of making a new one, so only one "Golden Touch" identity exists in Ads Manager. If you deleted the identity in Ads Manager, Studio notices and makes a new one.
- **Sign in as a member who isn't an owner or admin** (or ask one to). They see **"Owners and admins can upload this ad to TikTok."** and no button.
- **Disconnect** in Settings. The card goes back to **Connect TikTok**, and Studio asks TikTok to cancel its access. The uploaded videos and identity stay in the ad account.

### 5.6 Clean up (optional)

Delete the test video from the library and the test identity in Ads Manager if you don't want them. Studio doesn't delete anything in TikTok.

## Part 6: After it works

- Tell me it worked, or send me the exact message Studio showed if it didn't. I'll then mark TikTok upload as verified in the docs.
- Every workspace can now connect its own TikTok ad account in Settings. An owner or admin connects it, and the connection ends automatically when that person leaves the workspace or deletes their account. Someone else then connects it again.
- When you want one-click paused campaigns for TikTok, as for Meta and Google, say so. Keep this test ad account: that's what's needed to check TikTok's campaign settings with a real send (see `docs/PROVIDERS.md` for why).

## Troubleshooting

Every message below is worded exactly as Studio shows it. Where Studio adds TikTok's own words, they appear after "TikTok refused".

| Message | Meaning | What to do |
|---|---|---|
| "TikTok isn't set up for this app yet. The app's owner needs to add the TikTok settings (see the setup guide)." | One of the three secrets or `APP_URL` is missing or malformed | Check Setup status (Part 4) |
| "The TikTok sign-in was cancelled." | Someone cancelled on TikTok's screen | Connect again |
| "This sign-in link is invalid or has expired. Start again from Settings." / "This sign-in was already used or has expired. Start again from Settings." | The sign-in took over 15 minutes, or the back button was used | Click **Connect TikTok** again |
| "Only the workspace's owners and admins can connect TikTok." | The person isn't an owner or admin of that workspace | Change their role on the Team page, or have an owner connect |
| "That TikTok sign-in didn't give Studio access to any ad account. Connect again and choose at least one." | No ad account was ticked on TikTok's screen | Connect again and tick the ad account |
| "Connecting to TikTok failed. Try again." | TikTok refused the sign-in. Most often the redirect URL in Part 2 doesn't match exactly, the app isn't approved yet, or the App ID and Secret are from different apps | Check the redirect URL character by character, and that the app shows as approved in My Apps. Then copy both secrets again (Part 3) |
| "That TikTok ad account isn't available to this sign-in." | The account was unticked, or your access to it was removed | Connect again and tick it |
| "TikTok refused access: … Check this TikTok account can manage the chosen ad account, and that the app has the permissions it needs." | Your TikTok user lost access to the ad account, or the app lacks a permission from Part 2 | Check your role on the ad account in TikTok Business Center, and the app's permissions; then connect again |
| "That TikTok ad account no longer exists or isn't available. Choose it again in Settings." | The ad account was closed or moved | Choose another in Settings |
| "The TikTok connection has expired or was removed. Connect again in Settings." | Access was cancelled at TikTok, or the connection was disconnected | Connect again |
| "TikTok refused Studio's access, so nothing can be sent until someone connects again." (Settings) | TikTok turned down the stored sign-in during an upload or while listing ad accounts | Click **Connect again** |
| "TikTok refused: …" mentioning the video or its link | TikTok couldn't fetch or accept the video. Usually it's too large to upload by link, or isn't a supported format | Try a smaller video (under 10 MB) in .mp4 or .mov, then upload again |
| "… 1 of 2 videos were uploaded before it stopped; they're in the ad account's library." | Some videos arrived before a failure | Fix the reason given, then upload again. The library may then hold the first video twice; delete the extra one if you like |
| "The upload stopped part-way… Upload again." | The upload was interrupted (after 10 minutes, Studio records it as stopped) | Upload again |
| "This ad is already being uploaded. Wait a moment, then check its history." | An upload of this ad is still under way | Wait a minute and refresh |
| "The profile picture must be an exactly square image you have the rights to use." | The chosen picture isn't exactly square, or its rights aren't recorded | Record its licence on the Rights page, or choose another |
| "Fix these first: …" | The ad doesn't pass TikTok's checks | Fix what it lists in the ad, save, and try again |
| "TikTok is busy. Try again in a minute." / "TikTok had a problem. Try again." / "TikTok didn't answer. Try again." | Temporary | Try again in a few minutes |

If Setup status shows failed uploads, open the app's server logs in Base44 and look for "tiktok upload failed" or "tiktok connect failed". Those lines hold TikTok's reason without any personal details.
