# NexChat: Cloud-Native Real-Time Chat

A **starter** web chat app that is meant to grow into an AWS EKS DevOps project. This checkpoint supports real-time one-to-one text chat. It does **not yet** include email OTP, group chat, voice/video calling, Kubernetes manifests, or production TLS.

## What you get
- **Modern interface:** light and dark themes (follows your system, switchable in the app), responsive layout with proper phone navigation, grouped messages with day separators, auto-growing message box (Enter sends, Shift+Enter adds a line).
- **Live presence and activity:** online status, typing indicators, unread badges, last-message previews in the conversation list, new people appear without a refresh, and a banner when the connection drops.
- **Sturdier backend:** async error handling, per-connection message throttling, correct client IPs behind Nginx for rate limiting, and indexes for both conversation directions.
- **Better DevOps defaults:** healthchecks on every service, log rotation, gzip and security headers in Nginx, long-term caching for built assets, `.dockerignore` files, and CI that validates the compose file.

## Stack
React + Vite, Express + Socket.IO, MongoDB, JWT + bcrypt, Docker Compose, Nginx, GitHub Actions.

```
frontend/src/   App.jsx (state + sockets)  Auth.jsx  Sidebar.jsx  Chat.jsx  ui.jsx  api.js  utils.js  style.css
backend/src/    server.js (REST API + Socket.IO)
nginx/          reverse proxy (HTTP only for now)
```

## Start on an AWS Ubuntu EC2 instance using Git Bash

1. Create Ubuntu EC2 with SSH 22 limited to your own IP. Allow 80 only for short development testing; configure proper HTTPS before real public use. Check instance sizing and AWS charges.
2. Connect via Git Bash: `ssh -i /path/to/key.pem ubuntu@PUBLIC_IP` (keep key private).
3. Install Git and Docker Engine + Docker Compose plugin from the official Docker Ubuntu instructions.
4. Clone the GitHub repo onto EC2, `cd nexchat-devops`, then `cp .env.example .env`.
5. Set **unique random** values for `JWT_SECRET` (>=32 characters), `MONGO_ROOT_USERNAME`, and `MONGO_ROOT_PASSWORD`. `openssl rand -hex 32` makes a good secret, and hex output is safe inside the Mongo URI. Never commit `.env`.
6. `docker compose up --build -d`
7. `docker compose ps` (wait until services show `healthy`) and `docker compose logs -f backend`.
8. Open `http://PUBLIC_IP` in two separate browsers, register two distinct users, sign in and exchange messages.
9. For cleanup, `docker compose down` preserves messages; `docker compose down -v` **deletes the database volume and chat data**.

## Run locally without Docker
```bash
# terminal 1: needs a MongoDB on localhost:27017
cd backend && npm install && JWT_SECRET=$(openssl rand -hex 32) npm run dev
# terminal 2
cd frontend && npm install && npm run dev      # http://localhost:5173, proxies /api and /socket.io to :4000
```
Run `npm install` once in each folder and commit the generated `package-lock.json` files. After that you can switch the Dockerfiles from `npm install` to `npm ci` for reproducible builds.

**Important:** HTTP is only an initial private demonstration stage. Do not ask real users to enter personal passwords on HTTP. Before sharing with friends, add a domain + valid HTTPS certificate and security hardening. AWS EKS cluster should not be created until code and network settings are ready.

## Basic test checklist
- Register two accounts (different emails), sign in and switch between chats.
- Verify text arrives without page refresh, and that the other person shows as **Online**.
- Type in one browser and confirm **typing…** appears in the other.
- Send a message while viewing a different chat and confirm the unread badge and tab title update.
- Refresh and check the last 100 messages are still stored.
- Try a duplicate email and a short password (both should show a clear error).
- Stop the backend (`docker compose stop backend`) and confirm the reconnect banner appears, then start it again.
- Resize to phone width: list and chat should show one at a time with a back button.

## Known limitations
- Password login is implemented; **email address ownership is NOT verified yet**.
- Session token lives in sessionStorage for this development checkpoint; use hardened HttpOnly refresh-token cookies before production.
- Unread counts are kept in the browser only and reset on refresh. Presence is held in backend memory.
- No WebRTC calling, read receipts or group messaging yet.
- No Redis adapter; run a **single backend replica** until multi-instance fanout is designed (presence also depends on this).
- No TLS in the starter Nginx config; public deployment requires HTTPS. A Content-Security-Policy should be added together with TLS.
- Fonts (Bricolage Grotesque, Figtree) load from Google Fonts. Self-host them if you need zero third-party requests.
- Automated checks compile and build containers and validate the compose file; end-to-end tests are still needed.
- MongoDB data lives in a Docker volume on EC2; back it up separately before deleting resources.

Read [docs/ROADMAP.md](docs/ROADMAP.md) for planned functionality.
