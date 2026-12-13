# Minevia

Live 1.8.9 Minecraft PvP tier testing platform. Node.js + Express + Socket.IO (real-time chat, queues and leaderboard). No database server needed: data is stored in `data/db.json` and uploads in `data/uploads/`.

## OWNER LOGIN (first start)

| | |
|---|---|
| **Username (IGN)** | `MineviaOwner` |
| **Password** | `Minevia@Owner#2026` |

Log in on the normal **Log in** page. You will see a yellow banner asking you to change the password. Do it straight away.

**Important:** if you put this project in a *public* GitHub repo, anyone can read the default password in `server.js`. Either make the repo **private**, or set your own owner credentials as environment variables on Render **before the first deploy**:

| Variable | Meaning |
|---|---|
| `OWNER_USERNAME` | Owner login name (3-16 letters/numbers/underscore). Default `MineviaOwner` |
| `OWNER_PASSWORD` | Owner password. Default `Minevia@Owner#2026` |
| `RESET_OWNER_PASSWORD` | Set to `1` for one boot to force the owner password back to `OWNER_PASSWORD` (then remove it) |
| `DATA_DIR` | Where the data is stored (use your persistent disk path, e.g. `/var/data`) |

The owner account is only created on the very first boot (when no owner exists).

## Deploy on Render

1. Create a GitHub repo and upload the contents of this folder (the `.zip` itself cannot be deployed, unzip it first and upload the files with "Add file > Upload files"). Do **not** upload `node_modules` or `data`.
2. On Render: **New > Web Service** > connect the repo.
   - Runtime: **Node**
   - Build command: `npm install`
   - Start command: `npm start`
3. Add the environment variables above (at least `OWNER_PASSWORD`).
4. **Persistent storage (important):** Render's free instances have a temporary filesystem and spin down when idle, so accounts, tiers and results would be **erased**. For a real server use a paid instance and add a **Disk** (Advanced > Add Disk, mount path `/var/data`), then set `DATA_DIR=/var/data`. `render.yaml` in this folder already describes this setup (New > Blueprint).
5. Open your Render URL. That's it.

Run locally: `npm install && npm start` then open http://localhost:3000

## What is included

- **Landing page** with overview, modes, tier ladder, and rules.
- **Register / login** with IGN, region (AS / EU / NA), password and game mode picker (with icons). IGN is verified against Mojang (can be switched off in Settings).
- **Anti-alt system**: each account is tied to a device (cookie + local id + browser fingerprint + network). A device that already has an account cannot register again, and cannot log in to a different account. Banned players can also have their devices banned. Staff with the alt permission can see linked accounts (Mod panel > Alts) and unlink devices. Best effort: a determined person with a VPN and a fresh browser can still get around any web-based check.
- **Queue and testing**: players queue in several modes at once; testers join/leave queues per mode, hover a player in the queue to see their stats and accept. A private live chat room opens (text, image upload/paste, @pings). Tester submits tier, score and remarks; the chat then closes and the player loses access.
- **Rules**: first test capped at B+ (higher tiers need a vouch ticket approved by an owner), 20 day cooldown per mode (owners exempt), tiers decay one step per 20 days of inactivity (affects the leaderboard), testers need 10 tests per month or lose the role (owners exempt). All numbers can be changed in Mod panel > Settings.
- **Leaderboard** (overall + per mode, region filter, search) modelled on tiertests.com, **Results** tab, owner-only **Announcements**, **General chat**, **Support** tickets (harassment, hacking, higher tier, staff application, other).
- **Profiles** for every player: first test date, tiers, history, rank, cooldowns, decay warnings. Click any username anywhere for a quick card.
- **Tester panel** and **Mod panel**: players, tickets, **custom roles** (name, tag, colour, permissions like Discord), per-mode tester roles, game modes, alts, settings, audit log, ban/mute, set tiers, make other owners (needs your password).

Security notes: owner powers (roles, assigning roles, making owners, settings) are owner-only and can never be granted by a role, so testers/mods cannot become owners.
