# Football Card Fantasy

A Cloudflare-first fantasy football card league app built with:

- React + Vite frontend
- Hono API running on Cloudflare Workers
- D1 database for persistent league, roster, trade, and invite data
- GitHub Actions for CI/CD deployment to Cloudflare

## Architecture

- UI: React app in `apps/web`
- API: Hono worker in `apps/api`
- Storage: D1 (configured in `wrangler.jsonc`)
- Deployment: GitHub Actions workflow in `.github/workflows/deploy.yml`

## Local development

```bash
npm install
npm run dev:web
npm run dev:api
```

Then open the Vite app at `http://localhost:5173` and the worker at `http://localhost:8787`.

## Cloudflare deployment

1. Create a D1 database in Cloudflare.
2. Update `wrangler.jsonc` with the real `database_id`.
3. Add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as GitHub repository secrets.
4. Add a strong `AUTH_SECRET` to the Cloudflare Worker:
   ```bash
   npx wrangler secret put AUTH_SECRET
   ```
5. Apply the migrations before the first deployment:
   ```bash
   npx wrangler d1 migrations apply fb-card-db --remote --config wrangler.jsonc
   ```
6. Push to `trunk`. GitHub Actions applies migrations, builds the app, and deploys it.

## League rules implemented in the starter app

- Create a league and invite people by email.
- Each participant creates a team name and gets a starter deck based on the required roster mix.
- A schedule is generated as a round-robin 1v1 matchup list.
- Every Tuesday a booster pack can be opened.
- Users must discard an equal number of cards from their roster to make room for the booster pack.
- Trade offers can be created when both teams remain on the valid roster structure.
- Trade offers can be accepted or rejected, with card transfers applied only when both resulting rosters remain valid.
- Commissioners resolve the current week by lineup score, then advance to the next week.
- The top teams enter a playoff semifinal/championship flow after the regular season.
- Unauthenticated visitors only see the account screen.

## Authentication

Passwords are salted and derived with PBKDF2-SHA-256. Sessions are HMAC-signed,
expire after seven days, and contain no user password data. Local development
uses a development-only signing secret; deployed environments require the
`AUTH_SECRET` Worker secret.
