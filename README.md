# Bridget — Gender Bias Auditor for Applicant Screening

Bridget is a full-stack React, TypeScript, Tailwind CSS, and Express decision-support web application focused strictly on **gender equality during inbound applicant screening**. It provides two human-in-the-loop workspaces powered by server-side Google Gemini integration:

1. **Resume Anonymization** (`POST /api/anonymize`) — Detects user-selected personal identifiers (`NAME`, `HONORIFIC`, `GENDERED_PRONOUN`, and optional `CONTACT_INFO`) and applies exact redactions only to occurrences explicitly approved by a human reviewer.
2. **Screening Criteria Auditor** (`POST /api/audit`) — Audits inbound ATS screening criteria, knockout questions, and evaluation rubrics (with optional `Role Context`) for potential gender bias, weighted inclusivity rubric sub-scores (`35% / 30% / 25% / 10%`), and editable rewrite suggestions.

## Prerequisites

- **Node.js `>= 22.18.0`** (required so `node server.ts` executes TypeScript natively via `npm start`)
- **npm** (uses `package-lock.json` for reproducible dependency resolution)
- A server-side **Google Gemini API key** configured via environment secrets (never committed to git or exposed in client `VITE_` variables)

## Environment Variables

Copy `.env.example` to `.env` for local development (never commit `.env`):

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Yes (for live AI calls) | — | Server-side Google Gemini API key |
| `GEMINI_MODEL` | No | `gemini-4-hydrogen` | Gemini model ID used by the backend Interactions API client |
| `PORT` | No | `3000` | HTTP port bound on `0.0.0.0` |
| `NODE_ENV` | Recommended (`production` when deployed) | `development` | Switches Express between Vite dev middleware and serving static `dist/` assets |

## Local Development

```bash
npm ci
npm run dev
```

For updating dependencies after modifying `package.json`, run `npm install`. The server listens on `http://0.0.0.0:3000` by default.

## Verification & Automated Tests

```bash
# TypeScript type-checking
npm run lint

# Backend and frontend integration tests
npx tsx --test server/tests/resumeAnonymization.test.ts server/tests/screeningAudit.test.ts src/tests/frontendIntegration.test.ts
```

## Production Build & Startup

```bash
NODE_ENV=production npm run build
NODE_ENV=production npm start
```

Verify the running server:

- `GET /api/health` — Returns `{ status: "ok", apiMode: "interactions", model, geminiConfigured, statelessStorage: true }` with `Cache-Control: no-store`.
- `GET /` — Serves the compiled frontend (`dist/index.html`).

## Privacy & Ethical Boundaries

- Bridget stores no submitted resumes, screening criteria, user accounts, or audit history in an application database.
- Gemini Interactions API requests set `store: false`, and all `/api/*` responses include `Cache-Control: no-store`.
- Error logs redact API keys and auth tokens and never log raw submitted documents.
- Bridget never infers applicant gender, scores candidates, or makes hiring recommendations. All AI-generated outputs are decision-support aids requiring human review.
