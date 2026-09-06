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
4. Push to GitHub and let the workflow deploy.

## League rules implemented in the starter app

- Create a league and invite people by email.
- Each participant creates a team name and gets a starter deck based on the required roster mix.
- A schedule is generated as a round-robin 1v1 matchup list.
- Every Tuesday a booster pack can be opened.
- Users must discard an equal number of cards from their roster to make room for the booster pack.
- Trade offers can be created when both teams remain on the valid roster structure.
