
# SkillSpace

SkillSpace is a platform that connects Clients and Creators, allowing users to collaborate on projects, manage submissions, communicate, schedule meetings, and track project progress.

## Features

- Creator and Client registration and authentication
- Separate Admin account and Admin dashboard
- Creator profiles and discovery
- Project creation and management
- Project submissions and AI-powered project assurance
- Real-time chat and notifications
- Zoom meeting scheduling and joining
- Creator payment methods (UPI and Bank)
- Direct UPI/bank payment proof, confirmation, dispute and milestone tracking (SkillSpace does not process or hold funds)
- User reporting and Admin moderation
- Creator verification
- Cloudinary media uploads
- PostgreSQL database integration
- Responsive user interface

## Technology Stack

- Backend: Node.js and Express.js
- Frontend: HTML, CSS and JavaScript
- Database: PostgreSQL (Supabase)
- Authentication: JWT
- Real-time communication: Socket.IO
- File storage: Cloudinary
- Video meetings: Zoom API
- AI integrations: Configured AI providers

## Requirements

- Node.js (version supported by the project)
- npm
- Supabase PostgreSQL database
- Cloudinary account
- Required API credentials for enabled integrations

## Installation

Clone the repository:

```bash
git clone YOUR_GITHUB_REPOSITORY_URL
```

Navigate to the project directory:

```bash
cd YOUR_PROJECT_FOLDER
```

Install dependencies:

```bash
npm install
```

Create your environment file:

```bash
copy .env.example .env
```

Configure the required environment variables in `.env`.

Start the application:

```bash
npm start
```

## Environment Variables

Configure the variables required by your project in `.env`.

Examples of integrations that may require credentials:

- PostgreSQL / Supabase
- `JWT_SECRET` (required; at least 32 characters)
- `CLIENT_URL` (the exact frontend origin; comma-separated when multiple)
- Cloudinary
- Zoom API
- AI provider APIs
- Direct UPI / bank transfer tracking (SkillSpace does not collect or process the funds)

Refer to `.env.example` for the exact variable names. `/healthz` reports process liveness and `/readyz` verifies database connectivity and required tables. Authentication rate limiting is shared through PostgreSQL; apply `db/20261207_shared_rate_limits.sql` before deploying this version.

Never commit `.env` or expose API keys, database passwords, JWT secrets, or payment credentials.

## Deployment

SkillSpace is designed to run as a Node.js web service.

For Render deployment:

1. Create a new Web Service.
2. Connect this GitHub repository.
3. Select the appropriate project root directory.
4. Set the Build Command to `npm install`.
5. Set the Start Command to `npm start`.
6. Add the required environment variables in Render, including `JWT_SECRET`, `CLIENT_URL`, and your real `ADMIN_EMAILS` allowlist value (do not use the `.env.example` placeholder). Set `CLIENT_URL` to the exact public frontend origin (for example, `https://your-skillspace-domain.onrender.com`). If you use multiple frontend domains, separate them with commas.
7. Back up Supabase and apply `db/20261207_shared_rate_limits.sql` in the intended project before deploying this version.
8. Deploy the application.

Make sure the database and external integrations are configured before deployment.

## Database

SkillSpace uses PostgreSQL through Supabase.

Database migrations should be applied carefully using the provided additive SQL files. `schema.sqlite.reference.sql` is a legacy SQLite reference only; do not run it on Supabase. Use `npm run db:export` to capture the actual PostgreSQL schema without exporting data.

Do not reset, truncate, or recreate an existing production database during deployment.

## Security

- Never commit `.env` files.
- Keep API keys and credentials server-side.
- Use secure authentication and authorization.
- Protect Admin-only routes.
- Do not expose private meeting host links or sensitive payment information.

## License

All rights reserved.


## Zoom meetings (per-user accounts)

Each Client/Creator must connect their own Zoom account from **My Meetings → Connect Zoom** before scheduling. Configure `ZOOM_CLIENT_ID`, `ZOOM_CLIENT_SECRET` and the exact `ZOOM_REDIRECT_URI` in Render, then apply `db/20261207_zoom_per_user_oauth_and_meeting_settings.sql` in Supabase. The original requester is the host; their private host URL is never returned to the participant. Participants receive the ordinary join URL only after the host saves the optional Join Before Host and Waiting Room settings in the host popup. See `ZOOM_FIRST_SCHEDULER_HOST_IMPLEMENTATION.md` for the deployment sequence and OAuth app requirements.
