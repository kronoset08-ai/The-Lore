# The Athenaeum — Renaissance Literary Club
Reading-first redesign of Litgames1. Original games and library remain available. The new daily edition includes a collective reading campaign, per-day checkboxes, live Firestore progress for the curator, rotating vocabulary and a starter cabinet of 12 literary practice challenges. Guest preview is local only. New games are single curated challenges, not full daily generators or leaderboard-integrated games.

## Setup
1. npm ci; copy .env.example to .env and set GEMINI_API_KEY locally (never commit it).
2. Configure your own Firebase project in firebase-applet-config.json. Enable Authentication and Firestore. Deploy firestore.rules to the configured database. Review all existing user isAdmin values before launch; the original rules permitted self-promotion. Set isAdmin=true for the verified curator manually in Firebase console after first sign-in. No automatic admin assignment remains.
3. Server now uses Firebase Admin SDK application default credentials. Configure GOOGLE_APPLICATION_CREDENTIALS locally or a suitable service account on Cloud Run. Never commit service account credentials.
4. npm run dev; npm run lint; npm run build. Host the Express server (not GitHub Pages alone). Use NODE_ENV=production npm start for production.
5. Sign in as curator, publish a campaign with one chapter/page assignment per line. Test with a second non-admin account. Verify permissions, progress, existing games, and API quota. The new progress tracks self-reported completion, not proof of reading.

## Limitations
No dependency installation, full typecheck, live Firebase, browser or Gemini tests performed in this environment. Existing library fallback behavior and stricter permissions may require query changes (lending, leaderboards, discussions). Existing public puzzle/quiz generation endpoints still require rate limiting and abuse controls before public launch. Existing AI model availability is unverified. Campaigns replace the current campaign, not a historical archive; vocabulary rotates through seven entries. No new AI librarian, automatic schedule generator, PWA or full daily game engine in this revision. Review content and security before real student use.
