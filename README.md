# Riftbound Card Tracker

A free-hostable personal Riftbound TCG collection tracker.

## What it does

- Syncs card metadata from the open Riftcodex API.
- Tracks non-foil and foil as separate collection entries, each with its own quantity, language, notes, and TCGPlayer median USD price.
- Calculates PHP value as `TCGPlayer median x 60`.
- Stores data in browser localStorage for the first personal version.
- Exports and imports your collection as JSON.
- Exports the full tracker as an Excel-friendly CSV.
- Includes a Supabase schema for the later hosted database upgrade.

## Run locally

Serve the folder with any static file server, then open the URL in a browser.

```powershell
python -m http.server 4173
```

Then open `http://localhost:4173`.

## Free hosting path

The current version is static, so the easiest free hosting options are:

- GitHub Pages
- Netlify
- Cloudflare Pages
- Vercel static deployment

For the hosted database upgrade, use Supabase's free tier and run `supabase-schema.sql` in the Supabase SQL editor.

See `DEPLOYMENT.md` for the GitHub Pages steps.

## Supabase setup

This app is configured for:

- Project URL: `https://ngopsytrczzuihjaiqgm.supabase.co`
- Browser-safe publishable key in `supabase-config.js`

To create the hosted database:

1. Open the Supabase project.
2. Go to SQL Editor.
3. Paste and run `supabase-schema.sql`.
4. Reload the app.
5. Click `Sync cards` to upload the Riftcodex card database into Supabase.

The first version uses open policies so the browser can write with the publishable key. Before public launch, add Supabase Auth and lock collection rows to the logged-in user.

## Price sync plan

The app currently lets you manually enter TCGPlayer median USD values. Later, add a serverless function that:

1. Reads each card's `tcgplayerId`.
2. Calls a pricing provider with your API key.
3. Saves `tcgMedianUsd` per finish: non-foil and foil.
4. Lets the frontend calculate PHP at the configured rate.

Keeping that call server-side prevents exposing API keys in the browser.
