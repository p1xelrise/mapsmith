# Getting Mapsmith in front of people

The site and the code live on GitHub. These extras help artists find it and support it.
All are free.

## itch.io page (discovery)

itch.io is where many game developers and 3D artists browse for tools.

1. Create an account at https://itch.io and choose **Upload new project**.
2. Fill in:
   - **Title:** Mapsmith
   - **Kind of project:** Tool (not a game)
   - **Classification:** Tools · Tags: `texture`, `pbr`, `normal-map`, `unreal-engine`, `unity`, `blender`, `free`
   - **Pricing:** No payments, or "$0 or donate" to accept tips
   - **Description:** reuse the first paragraph and feature list from `README.md`
   - **Screenshots:** `docs/hero-strip.jpg` and `docs/app.jpg`
   - **Cover image:** `public/img/social.jpg` (1200×750; itch.io crops to 630×500)
3. Add the links: "Open in your browser" → https://p1xelrise.github.io/mapsmith/app/
   and "Source code" → https://github.com/p1xelrise/mapsmith
4. When the Windows app exists, upload the portable .exe here too. itch.io's `butler`
   command-line tool pushes new versions, and the itch.io desktop app updates users automatically.

The web app needs WebGPU, which works best on its own page, so link to GitHub Pages
rather than embedding it as an itch.io HTML game.

## Donations

Pick one or both, then add the button to the landing page and README.

- **Ko-fi** (https://ko-fi.com): no fees on one-off tips through PayPal or Stripe.
  Sign-up takes a few minutes.
- **GitHub Sponsors** (https://github.com/sponsors): money goes straight to your GitHub
  account. Needs a short application and a Stripe Connect payout account; Greece is supported.

Once you have either, create `.github/FUNDING.yml` so GitHub shows a "Sponsor" button:

```yaml
ko_fi: your-ko-fi-name
github: [p1xelrise]
```

## Sharing

- Good places to post: r/unrealengine, r/blender, r/gamedev, r/Unity3D, Polycount
  forums, Blender Artists, ArtStation, X/Bluesky with the hero image.
- The landing page already has preview tags, so links show the hero image and description
  when pasted into Discord, X, Reddit or LinkedIn.
- Lead with what it does in one line and the free, private, in-browser angle:
  "Free tool: drop a texture photo, get albedo/normal/height/AO/ORM for UE, Unity,
  Blender or Godot. Runs on your GPU in the browser, nothing uploaded."

## Custom domain (optional, later)

A domain like mapsmith.app costs roughly €10–20 a year. In the repository go to
**Settings → Pages → Custom domain**, enter it, and add the DNS records GitHub shows.
The build setting `MAPSMITH_BASE` in `.github/workflows/pages.yml` then changes from
`/mapsmith/` to `/`.
