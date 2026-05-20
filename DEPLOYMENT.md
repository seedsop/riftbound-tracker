# Deploy the Riftbound Card Tracker

The app is a static site. The easiest free deployment is GitHub Pages.

## GitHub Pages

1. Create a new GitHub repository.
2. Upload every file in this folder to the repository root.
3. In GitHub, open `Settings` > `Pages`.
4. Under `Build and deployment`, set:
   - Source: `Deploy from a branch`
   - Branch: `main`
   - Folder: `/ (root)`
5. Save.
6. Wait for GitHub Pages to publish the site.

The app will use the Supabase project configured in `supabase-config.js`.

## After publishing

Open the GitHub Pages URL and confirm:

- Database status says `Online`.
- Cards loaded shows `1,064`.
- Updating a quantity persists after refresh.

## Before sharing publicly

The current Supabase policies allow browser writes for testing. Before sharing the link publicly, add Supabase Auth and restrict `collection_entries` so only your logged-in account can edit your collection.
