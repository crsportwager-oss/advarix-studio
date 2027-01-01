# Meta App Review kit

Everything to prepare and paste for Meta's App Review, so any workspace (not only people with a role on your Meta app) can connect Meta and send paused ads. Do `docs/META_SETUP.md` Parts 1 to 6 first; this kit expands its Part 7.

Meta's forms and menu names change from time to time. If a field below isn't where this says, look for the nearest match in **App Review → Permissions and Features** or **App settings → Basic**.

## 1. Before you submit

| # | Item | Where | Status |
|---|---|---|---|
| 1 | **Business verification** (official business documents) | App dashboard, or Meta Business Suite → Security Centre | **Done (2027-01-01)** |
| 2 | **Make the Studio app Public** in Base44, so reviewers can open the privacy policy and sign in | Base44 dashboard, or `npx base44 visibility public` | **Done (2027-01-01)**: /privacy opens signed out |
| 3 | **Privacy Policy URL:** `<APP_URL>/privacy` | App settings → Basic | Page is public |
| 4 | **User data deletion:** choose **Data deletion callback URL**, enter `<APP_URL>/api/public-routes/meta/deletion` | App settings → Basic | Tested on the live app, 2027-01-01 |
| 5 | **Terms of Service URL:** leave it blank if Meta marks it optional. Don't point it at Studio's terms page until the terms are written: that page currently says it isn't published | App settings → Basic | Terms not written |
| 6 | **App icon** (1024 × 1024), **category** (Business and pages, or the nearest), **contact email** | App settings → Basic | Owner |
| 7 | **Reviewer account in Studio** (section 3) | Studio | **Done (2027-01-01)** |
| 8 | **Screen recording** (section 4) | Your computer | **Done (2027-01-01)** |

**Submitted 2027-01-01.** Waiting for Meta's decision.

## 2. What to request, and what to paste

Request **Advanced Access** for these five permissions, no more. Studio asks for exactly these when someone connects (`src/lib/providers/meta-ads.js`). Meta rejects apps that ask for permissions they don't use, so don't add others.

Meta's permissions reference lists `pages_show_list` and `pages_read_engagement` as dependencies of `ads_management`, so they're required even though Studio's own use of them is small.

Paste one of these into the "How will your app use this permission?" box for each permission. They describe what Studio actually does.

**`ads_management`**
> Advarix Studio lets a business build ads from its own approved images and videos. When the business chooses "Send to Meta, paused", Studio lists the ad accounts the person can use (GET /me/adaccounts), uploads the chosen images or videos to that ad account (/adimages, /advideos), and creates a campaign, ad set, ad creatives and ads in it. Everything is created with status PAUSED: nothing is spent until the business reviews the ads and turns them on in Ads Manager. Studio only acts when a signed-in workspace owner or admin presses Send, and only in the ad account they chose. The screen recording shows the ad account being chosen, the ad being sent, and the paused campaign in Ads Manager.

**`pages_show_list`**
> When connecting, Studio lists the Facebook Pages the person manages (GET /me/accounts with the fields id, name and tasks) so they can choose which Page their ads run as. Only the chosen Page's ID and name are stored. The screen recording shows the Page being chosen after connecting.

**`pages_read_engagement`**
> Required by Meta as a dependency of ads_management. Studio uses it only to read the names of the Pages returned by /me/accounts, so the person can recognise and choose the Page their ads will run as. Studio does not read posts, comments, followers or any engagement data.

**`pages_manage_ads`**
> Each ad Studio creates names the chosen Page as the advertiser (object_story_spec.page_id in /adcreatives). pages_manage_ads lets Studio create these ads on behalf of that Page. The screen recording shows the paused ad in Ads Manager running as the chosen Page.

**`business_management`**
> Many businesses keep their ad accounts and Pages in a Meta business portfolio. business_management lets Studio see the ad accounts and Pages that the person can use through their business portfolio, so they can choose one when connecting. Studio does not create, change or remove anything in the portfolio itself.

**Data use and AI (if Meta asks):**
> Data received from Meta (ad account and Page IDs and names, ad IDs, and the access token) is used only to send the business's own ads to its own ad account and to show the result. It is never sent to any AI model provider, never sold, and never used for advertising profiles. The access token is encrypted at rest. When the business presses Disconnect, Studio asks Meta to cancel its access (DELETE /me/permissions) and deletes the token straight away; the rest of the Meta data is deleted within 30 days. The deletion callback deletes it at once.

## 3. The reviewer account in Studio

Meta's reviewers need to sign in to Studio and reach the "Send to Meta, paused" screen.

1. Register a new Studio account for the reviewers, with an email address you control (such as a `+meta-review` alias). Use a password that isn't used anywhere else.
2. Create a workspace named **Meta Review** and a brand.
3. Create a project, and add one approved image to it. Upload an image, or make one (6 credits).
4. In the project's **Ads** tab, build one ad for **Meta** with a headline, primary text, a web address and the image. Check it shows no problems.
5. Don't connect Meta in this workspace. The reviewers connect with their own Facebook account, because that shows them the permission screen.
6. Put the sign-in details **only** in Meta's review form, in the field for test credentials. Never send them by email or chat.
7. After approval, remove the account: **Your account → Delete my account**.

**Test instructions** (paste into the review form, replacing `<APP_URL>`):
> 1. Open <APP_URL> and choose Sign in. Use the test credentials provided in this form.
> 2. Open the workspace "Meta Review", then Settings. Under Connected accounts, press Connect Meta. Sign in with Facebook, choose a business, an ad account and a Page, and allow the requested permissions.
> 3. Open Projects, then the project, then the Ads tab. Open the ready ad, choose "Send to Meta, paused", enter a country code (for example US), tick the box confirming the ad isn't about a special category, and send.
> 4. Studio shows "Open in Ads Manager". The campaign, ad set and ad are created paused, so nothing is spent.
> 5. To remove access, open Settings, then Connected accounts, then Disconnect. Studio asks Meta to cancel its access and deletes the token.
> Privacy policy: <APP_URL>/privacy. Data deletion callback: <APP_URL>/api/public-routes/meta/deletion.

## 4. The screen recording

One recording can cover all five permissions. Meta asks that it shows the whole flow, with the Meta permission screen visible, and that it's in English or has English captions.

- Record at 1280 × 720 or larger, with the browser zoomed so text is readable.
- Keep it under 5 minutes. No sound is needed, but add captions or short text notes for each step.
- Hide secrets: don't show Base44 Secrets, tokens or the reviewer's password.

**Script**
1. **(0:00)** Studio's landing page, then sign in to the Meta Review workspace. *Caption: "A business signs in to Advarix Studio."*
2. **(0:20)** Settings → Connected accounts → **Connect Meta**. *Caption: "The workspace owner connects their Meta ad account."*
3. **(0:30)** Meta's sign-in and permission screens. Pause on the permissions list. Choose the business, ad account and Page. *Caption: "Studio asks for ads_management, business_management, pages_show_list, pages_read_engagement and pages_manage_ads."*
4. **(1:10)** Back in Studio: Connected as, with the ad account and Page chosen. *Caption: "pages_show_list / pages_read_engagement: the Page is chosen by name. business_management: ad accounts from the business portfolio are listed."*
5. **(1:30)** Project → **Ads** tab → the ready ad → **Send to Meta, paused**: countries, the special-category box, send. *Caption: "ads_management: Studio uploads the image and creates a paused campaign, ad set and ad."*
6. **(2:10)** **Open in Ads Manager**. Show the campaign, ad set and ad, each **Off / Paused**, and the ad's Page. *Caption: "Everything is created paused. pages_manage_ads: the ad runs as the chosen Page. The business turns it on itself."*
7. **(2:50)** Back in Studio: Settings → **Disconnect**. *Caption: "Disconnect cancels Studio's access with Meta and deletes the token."*
8. **(3:10)** Open `<APP_URL>/privacy` and scroll to **Deleting your data**. *Caption: "Privacy policy and data deletion."*

Upload the same recording for each permission, or trim a copy to the relevant part for each.

## 5. After you submit

- Meta may ask questions in the App Review area. Answer there, and tell me what they asked if you'd like help with the answer.
- **When approved:** switch the app from **Development** to **Live** (top of the dashboard), then follow `docs/META_SETUP.md` Part 8: someone without a role on the app connects and sends one paused ad.
- **If a permission is rejected:** read Meta's reason. Common reasons are a recording that doesn't show where the permission is used, a privacy policy that doesn't load, or a reviewer who couldn't sign in. If `business_management` alone is rejected as unnecessary, Studio can stop asking for it; ad accounts that reach the person only through a business portfolio may then not be listed, so test with your own portfolio first.

Sources: [Meta permissions reference](https://developers.facebook.com/documentation/development/permissions), [Marketing API use cases](https://developers.facebook.com/documentation/development/create-an-app/marketing-api-use-cases), [pages_manage_ads](https://developers.facebook.com/docs/permissions/reference/pages_manage_ads/).
