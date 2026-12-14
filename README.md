# Ryan Akmal Pasya — Personal Portfolio

Static portfolio (`site/`) paired with TypeScript Vercel Functions (`api/music.ts`, `api/github.ts`) for live listening activity and GitHub contribution history, targeted for `ryanakml.is-a.dev`.

## Local Development

Requires Node.js 24+.

```sh
npm ci
cp -n .env.example .env
chmod 600 .env
npm run dev
```

The local preview runs at `http://127.0.0.1:4175/`. Set `PORT` to use another port.

### Environment Variables

| Variable | Description |
| --- | --- |
| `LISTENBRAINZ_USERNAME` | ListenBrainz account for listening activity |
| `LASTFM_USERNAME` | Optional Last.fm account when ListenBrainz is not set |
| `LASTFM_API_KEY` | Optional Last.fm API key |
| `GITHUB_USERNAME` | GitHub profile for the contribution heatmap |
| `GITHUB_TOKEN` | Fine-grained GitHub token with public read access |

## Verification

```sh
npm test
npm run lint
npm run typecheck
```

## Deployment (Vercel)

Configured via `vercel.json`:
- Static assets served from `site/`
- Serverless Functions at `api/music.ts` (`/api/music`) and `api/github.ts` (`/api/github`)
- Security header `X-Content-Type-Options: nosniff` applied across all routes

Set the environment variables above in your Vercel project settings before deploying.
