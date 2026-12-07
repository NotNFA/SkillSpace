# SkillSpace — Per-user Zoom host and participant workflow

## Verified and implemented in this source package

- Every Client/Creator connects their own Zoom account through Zoom OAuth. Meetings are created under the original SkillSpace requester’s connected Zoom identity, not a shared server Zoom user.
- OAuth access and refresh tokens are encrypted at rest with AES-256-GCM. The encryption key is derived from `JWT_SECRET`; changing that secret means users must reconnect their Zoom accounts.
- The original `requester_id` remains the host even when the receiver accepts or reschedules the request.
- The host receives only the private `start_url` through the authenticated host-start/settings endpoints. The host key and OAuth tokens are never returned to the browser.
- The participant receives only Zoom's ordinary `join_url`, and that link is withheld until the host saves meeting admission settings.
- The host settings popup has two independent optional switches: **Require host to join first** and **Waiting Room**. Both can be left off. The first maps to Zoom `join_before_host` (inverse value); the second maps to Zoom `waiting_room`.
- Settings are applied with Zoom's Update Meeting API before the participant link is released and before the host is redirected to Zoom. Waiting Room ON leaves admission to Zoom's native Admit/Remove controls.
- The host sees only **Join as Host**. The participant sees only **Join Meeting**. Neither sees a copy/share action for the other role's link.
- Clear History is per account: it inserts rows into `meeting_history_hidden` for that user and never deletes shared meeting records or the other participant's history.

## Required deployment configuration

Create/configure a Zoom OAuth app in the Zoom Marketplace and configure its redirect URL to exactly match:

`https://YOUR-SKILLSPACE-DOMAIN/api/zoom/callback`

Set these Render environment variables:

- `ZOOM_CLIENT_ID`
- `ZOOM_CLIENT_SECRET`
- `ZOOM_REDIRECT_URI` — exact callback URL above

The OAuth app needs permission to identify the connected user and create/read/update that user's meetings (Zoom Marketplace scopes for user read and meeting read/write). Keep the Client Secret private; do not commit it to GitHub.

Apply `db/20261207_zoom_per_user_oauth_and_meeting_settings.sql` in Supabase SQL Editor before deploying the updated code. The migration is additive and preserves existing rows. Also ensure the already-included `20261207_meeting_history_visibility.sql` migration has been applied; do not rerun destructive database setup or reset Supabase.

## Important meeting sequence

1. Requester connects their own Zoom account before scheduling.
2. Requester sends the SkillSpace meeting request.
3. Receiver accepts. SkillSpace creates the Zoom meeting under the requester's connected Zoom account.
4. Participant link remains hidden while host settings are pending.
5. Original requester clicks **Join as Host**, chooses the optional switches and saves.
6. SkillSpace updates the Zoom meeting, marks settings as applied, releases the participant join link and opens the private host start URL.

This ordering avoids a participant joining with provisional settings before the host has made their choices. If the host does not configure the meeting, participants cannot enter through SkillSpace yet.
