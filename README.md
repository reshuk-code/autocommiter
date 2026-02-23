# AutoCommiter v2 ⚡

AI-powered ghost commits on autopilot — now with server-side scheduling so commits keep happening even when your browser is closed.

## Features

- **Server-side scheduling** via node-cron — runs until your deadline even if you close the browser
- **MongoDB persistence** — sessions, commit logs, and stats stored in the cloud
- **GitHub PAT in localStorage** — add once, never re-enter
- **OpenRouter AI** — generates real, varied code using Claude Haiku
- **Multi-session support** — run multiple repos simultaneously
- **Session recovery** — reconnect and pick up where you left off
- **Live polling UI** — stats and logs update every 8 seconds

## Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment
Edit `.env` (already pre-filled with your credentials):
```
PORT=3000
MONGODB_URI=mongodb+srv://...
OPENROUTER_KEY=sk-or-v1-...
```

### 3. Start the server
```bash
npm start
```

Open `http://localhost:3000` in your browser.

## How it works

1. Enter your GitHub Personal Access Token (needs `repo` scope) — saved to localStorage
2. Pick a repository and configure your schedule
3. Hit **Launch** — the backend takes over
4. Close your browser, the server keeps committing on schedule until your deadline
5. Reconnect anytime to check stats and logs

## Project Structure

```
autocommiter/
├── server.js              # Express app + cron scheduler
├── models/Session.js      # MongoDB session schema
├── routes/api.js          # REST API endpoints
├── services/commitService.js  # AI code gen + GitHub push
├── views/index.ejs        # Frontend template
├── public/
│   ├── css/style.css
│   └── js/app.js
├── .env                   # Secrets (do not commit)
└── package.json
```

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/github/user` | Validate token & get user |
| GET | `/api/github/repos` | List repos |
| POST | `/api/sessions/start` | Start new session |
| GET | `/api/sessions` | List active sessions (by token) |
| GET | `/api/sessions/:id` | Get session status |
| POST | `/api/sessions/:id/stop` | Stop session |
