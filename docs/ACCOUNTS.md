# Accounts: setting up, connecting, earning

Checked 31 December 2026; the return addresses on 1 January 2027. The platform pages could not be opened directly from the build environment, so the facts below
come from search results that quote them. "Confidence" says how solid each one is. Nothing here has been tried against a live account yet.

## How each platform is posted

| Platform | Route | Cost | Why |
|---|---|---|---|
| YouTube | Your own Google project, directly | 0 | Allowed for your own channels |
| Instagram | Your own Meta app, directly | 0 | Allowed for your own professional accounts |
| TikTok | Buffer's free plan | 0 for 3 accounts | TikTok refuses private posting tools (below) |

### Why Buffer? Can I not set it up myself?
For YouTube and Instagram, yes, and that is what this system does. For TikTok, no:
- TikTok's guidelines give "a utility tool to help upload contents to the account(s) you or your team manages" as an example of what it does **not** accept. ([Content Sharing Guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines), confidence high)
- An app TikTok has not approved can only make private posts. ([Direct Post reference](https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post), confidence high)

Buffer is a public product that already offers automatic TikTok posting, and its free plan lets your own key use it. The alternative is posting TikToks by hand: the
dashboard gives you the file, the caption and the steps. We do not get around TikTok's rule.

Buffer's free plan holds **3 accounts**, so all three go to TikTok. A fourth TikTok account is posted by hand unless you
pay for Buffer. ([Pricing](https://buffer.com/pricing), confidence high)

### How Buffer gets the video
The system sends the file straight from the computer or server it runs on to Buffer's upload service (`uploads.buffer.com`) and attaches it to the
post by its id. No public link and no hosting are needed. Files up to 100 MB go in one request, and Buffer deletes an upload
that is not used within seven days. ([Hosting Media guide](https://developers.buffer.com/guides/hosting-media.html),
[announcement](https://buffer.com/resources/api-media-uploads/), confidence high. Some older Buffer help pages still say a public link is
required; the announcement says links are being removed on 14 April 2027.)

### YouTube uploads and the private lock
Until recently, videos uploaded through an unaudited project were locked to private. Google's
[revision history](https://developers.google.com/youtube/data/revision_history) for **2 November 2026** says:

> Videos uploaded through the videos.insert method from unverified API projects are no longer restricted to private viewing mode. This change reverses the policy announced on July 28, 2020.

The [quota and audit guide](https://developers.google.com/youtube/data/guides/quota_and_compliance_audits) agrees: an audit is only needed for more than
the default quota (100 uploads a day). Some copies of the `videos.insert` and Videos reference pages still show the old rule.
**Unverified until one real upload is public.** After each upload the system asks YouTube whether the video is public. If it
is not, the post is handed to you with an explanation and is never counted as posted. If uploads do turn out to be locked, apply for the audit through the form linked
in the quota guide, and post by hand until it passes.

## What only you can do
- Create every account, including phone and email checks. We never automate sign-up.
- Sign in once per account so the system gets permission, and again when a permission ends.
- Join the earning programs, give tax and bank details, and pass identity checks.
- Answer copyright claims, strikes and appeals, and close accounts.
- Decide what to do when a post *may* already be live. The system never guesses, because guessing makes duplicates.

## Set up, in this order
TikTok comes first because it has the lowest published entry line. YouTube is next, then Instagram, which has the most steps and the least predictable pay.
Use one browser profile and keep a list of the usernames. Turn on two-factor sign-in everywhere.

### 1. TikTok and Buffer
1. Create one TikTok account per channel. Each needs its own email address or phone number. ([TikTok](https://support.tiktok.com/en/log-in-troubleshoot/log-in/email-and-phone-number))
2. Keep them **personal** accounts. Business accounts cannot join Creator Rewards.
3. Create one free Buffer account and connect the three TikTok accounts in it.
4. In Buffer open Settings, API, and create a personal key with all permissions and the longest lifetime (one year). Put a reminder in your calendar: posting stops when the key ends. ([Buffer](https://support.buffer.com/article/984-how-to-create-your-buffer-api-key))
5. For each channel run the line below. It asks for the key the first time, then which TikTok account belongs to the channel.
   ```
   npx tsx packages/publish/src/cli.ts connect midnight-roulette tiktok
   ```

### 2. YouTube
1. With **one** Google account, create one YouTube channel per niche. One Google account can manage up to 100. ([YouTube](https://support.google.com/youtube/answer/4642409)) Verify the phone number when YouTube asks.
2. At console.cloud.google.com, with the **same** Google account, create a project. Enable "YouTube Data API v3" and "YouTube Analytics API".
3. Set up the sign-in screen (Google Auth Platform, Audience). Choose **Personal** if it is offered: only the account that made the project can use it, with no verification and no weekly sign-out. The choice cannot be changed later. ([Google](https://support.google.com/cloud/answer/15549945), confidence medium)
   If it is not offered, choose External and press **Publish app** *before* connecting. In Testing mode the permission ends every 7 days. Google then shows an "unverified app" warning when you sign in. It is your own app: Advanced, then continue.
4. Create an OAuth client of type **Desktop app**. Keep the client ID and secret. (On a server: **Web application** instead, see [On a server](#on-a-server).)
5. For each channel run the line below, open the address it prints, pick that channel and allow everything.
   ```
   npx tsx packages/publish/src/cli.ts connect midnight-roulette youtube
   ```
6. Watch the first upload: it must show as public when you are signed out.

### 3. Instagram
1. Create one Instagram account per channel, and switch each to a **professional** account (Settings, Account type). Creator is fine.
2. Create one Facebook Page per channel and link it to that Instagram account. Uploading a file directly, without a public link, only works through Facebook Login, which needs the Page. ([Content Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), confidence medium)
3. At developers.facebook.com create one app and add the Instagram use case **with Facebook login**. Add these permissions: `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_insights`, `pages_show_list`, `pages_read_engagement`. Your own accounts need only "Standard Access", so no app review. ([Overview](https://developers.facebook.com/documentation/instagram-platform/overview), confidence high)
4. If the app uses "Facebook Login for Business", create a login configuration with the same permissions and keep its ID.
5. While the app is in Development mode, run the line below for each channel. Sign in with the Facebook account that owns the Pages, and allow all three Pages and Instagram accounts each time.
   ```
   npx tsx packages/publish/src/cli.ts connect midnight-roulette instagram
   ```
6. Then switch the app to **Live** (it asks for a privacy policy link; a simple public page is enough). Meta says things made by an app in Development mode are visible only to people with a role in the app. ([App modes](https://developers.facebook.com/documentation/development/build-and-test/app-modes), confidence medium that this applies to Reels) Check the first Reel from a signed-out browser.
7. This permission has to be renewed about every 90 days. The activity feed warns a week ahead. Switch the app back to Development for the sign-in, because Meta only allows a return address on this computer in that mode. (Not needed on a server, where the return address is https.)
   To avoid that, make a "system user" token without an end date in Meta Business settings, with the Pages and Instagram accounts assigned to it, and run the same line with `--token`. ([Meta](https://developers.facebook.com/docs/business-management-apis/system-users/install-apps-and-generate-tokens), confidence medium)

`npx tsx packages/publish/src/cli.ts status` shows what is connected and what is next.

### On a server
When `PAN_PUBLIC_URL` is set, sign in to YouTube and Instagram from the dashboard (Accounts). The `connect` command refuses those
sign-ins there, because your browser is on another machine. It still works for Buffer keys and for Instagram with `--token`.
Both platforms send you back to one address, with your own domain in place of the example:

    https://pan.example.com/connect/return

- **Google:** Google Auth Platform, Clients, create a client of type **Web application**. Put the address under **Authorised redirect URIs**, and leave the JavaScript origins empty.
  Save this client's ID and secret in the dashboard. A Desktop app client only works on your own computer. Google wants https, a real domain you own or may use (not an IP address), and an exact match:
  scheme, capitals and final slash included. ([Clients](https://support.google.com/cloud/answer/15549257), [Web server apps](https://developers.google.com/identity/protocols/oauth2/web-server), [Policies](https://developers.google.com/identity/protocols/oauth2/policies), confidence high)
- **Meta:** in the app, open the settings of Facebook Login (or Facebook Login for Business) and put the address under **Valid OAuth Redirect URIs**. Keep Client OAuth login, Web OAuth login, Enforce HTTPS and Strict Mode on.
  Strict Mode needs an exact match; a bare domain is not enough. ([Login security](https://developers.facebook.com/documentation/facebook-login/security), confidence high)
  The http exception for localhost exists only in Development mode, so with https the app can stay **Live** when you renew. ([HTTPS rule](https://developers.facebook.com/blog/post/2018/06/08/enforce-https-facebook-login/), a 2018 post, confidence medium)

**Not verified:** these rules come from search results quoting the official pages, not from the pages themselves, and no live sign-in has been tried.
We could not confirm the current names and places of the settings, whether Google's **Personal** audience works with a Web application client, or how long a changed address takes to work.

Accounts connected on your own computer are not carried over: connect each one again on the server. Post from one copy only. Each copy keeps its own record
of what it posted, so two copies running at once can post the same thing twice.

## When each platform starts paying

| Program | Entry line | Confidence |
|---|---|---|
| **TikTok Creator Rewards** | 10,000 followers and 100,000 views in 30 days, age 18+, personal account, supported country. Only videos over one minute count, from 1,000 qualified views each. | High ([TikTok](https://support.tiktok.com/en/business-and-creator/creator-rewards-program/creator-rewards-program)) |
| **YouTube, first tier** (fan funding, shopping; no ads) | 500 subscribers, 3 public uploads in 90 days, and 3 million Shorts views in 90 days or 3,000 watch hours in a year | Medium: current pages say so; the pages about the 2027 change do not mention it ([YouTube](https://support.google.com/youtube/answer/72851)) |
| **YouTube ads, joining before 1 February 2027** | 1,000 subscribers and 10 million Shorts views in 90 days, or 4,000 watch hours in a year | High (same page) |
| **YouTube ads, joining from 1 February 2027** | 1,000 subscribers and **20 million** Shorts views in 90 days, or **8,000** watch hours in a year | High ([YouTube](https://support.google.com/youtube/answer/12843009), [blog](https://blog.youtube/news-and-events/youtube-partner-program-updates-2027-new-opportunities-earn/)) |
| **Instagram gifts** | Professional account, 18+, and 500 followers (help page) or 5,000 (creator blog) | Low: the two disagree ([help](https://help.instagram.com/738469380549477), [blog](https://creators.instagram.com/blog/giving-more-creators-around-the-world-ways-to-earn-money)) |
| **Instagram bonuses** | By invitation | High ([Instagram](https://creators.instagram.com/bonuses)) |
| **Instagram subscriptions** | No official number found | Unknown; the app's Professional dashboard shows it |

New channels started now will almost certainly meet YouTube's **new, doubled** line. From the same date a channel also needs 10 million
Shorts views in the last 90 days to keep sharing in Shorts ad money. Reaching any of these lines in 30 days would be exceptional. Long videos count
toward the hours line, which is one reason to plan for them.

### AI-made videos and money
- **TikTok: a real risk.** Creator Rewards pays for original work that you "design, film, and produce" yourself. The pages we found do not name AI, and other websites disagree about it. But the terms of another TikTok program, the
  [Creator Growth Challenge](https://www.tiktok.com/legal/page/global/tiktok-creator-follower-challenge-program-terms-conditions/en), say AI-generated content is not original and does not count. Do not plan on TikTok income until one account has been accepted and paid. Confidence: medium that fully AI-made videos can be refused.
- **YouTube:** AI is allowed, but mass-produced or repetitive "inauthentic content" cannot earn, and a person reviews the channel. Many near-identical episodes are the danger. ([Policy](https://support.google.com/youtube/answer/1311392), confidence high)
- **Instagram:** only original content can earn, and unlabelled realistic AI content can lose recommendations. ([Policy](https://help.instagram.com/2635536099905516), confidence medium)

We label every video as AI-made on every route that allows it, even though cartoons may not strictly require it. Hiding it to protect income is not an option: it risks the accounts.

## Limits that matter
- YouTube: 100 uploads a day and 10,000 units for everything else, shared by all channels in the project.
- Instagram: 100 posts per account in 24 hours.
- Buffer free: 3,000 requests in 30 days for everything. The system reads TikTok comments at most every 2 hours and results every 8 (Buffer refreshes them once a day), and Buffer allows 100 replies a day per account. ([Limits](https://developers.buffer.com/guides/api-limits.html))
- TikTok posts made by hand, outside Buffer, cannot be measured or answered from here.

## Where the keys live
`data/secrets.json`, readable only by the user the system runs as, and ignored by git. On a server it is in the data volume (`/data/secrets.json`), so whoever controls the server or its backups can read it. Anyone who has that file can post to your channels, so do not share or sync it. If it leaks,
remove the app at myaccount.google.com/permissions, in Facebook's Business Integrations settings, and delete the key in Buffer, then connect again.
