# Jingle Quiz 🎄

A live multiplayer quiz for the Christmas event. Show the host screen on a projector; players join on their phones with a PIN.

## Run
```bash
npm install
npm start            # PORT=8080 npm start to change port
```
- Host: open http://localhost:3000/host on the projector computer
- Players: open the address shown on the host screen (the computer's LAN IP, e.g. http://192.168.1.20:3000) and enter the PIN

Phones must be on the same Wi-Fi/network as the host computer (allow port 3000 through the firewall if needed).

## Host password
Set `HOST_PASSWORD` and the host screen asks for it before anyone can create a game (players never need it):
```bash
HOST_PASSWORD=choose-something npm start
```
Without it, anyone who can reach `/host` can create games — fine on a private Wi-Fi, not on the internet.
Wrong guesses are limited to 5 per minute per IP, and the startup banner tells you which mode you're in.

## Deploy on Render
1. Push this folder to a GitHub repo (`node_modules` and `.env` are already git-ignored).
2. In Render: **New + > Blueprint**, pick the repo. `render.yaml` sets everything up; Render asks for `HOST_PASSWORD`.
3. Open `https://<your-service>.onrender.com/host` and give players the address and PIN shown there.

Good to know: the free plan sleeps after ~15 minutes idle (open `/host` a few minutes before the event, or use a paid
plan); games live in memory, so a redeploy or restart ends any game in progress — don't push updates mid-event;
keep it to a single instance.

## Project layout
```
server.js            entry point (wires HTTP + WebSocket, starts listening)
src/                 shared infrastructure
  config.js            every tunable constant (ports, limits, timeouts, MIME types)
  http-server.js       static files, /host and /play shortcuts, /api/info, /api/rush
  connection.js        WebSocket message routing (host vs player)
  room.js              base class: PIN, host, players, lobby, reconnect, podium
  registry.js          live games by PIN, PIN generation, cleanup of abandoned games
  quiz-data.js         loading + validating quizzes
  messaging.js, network.js
games/               one file per game
  index.js             the list of games
  quiz.js              Christmas Quiz
  rush.js              Snowball Rush (settings in rush.json)
public/              browser side
  index.html, host.html, play.html
  css/                 style.css (shared), host.css, play.css
  js/                  common.js (shared helpers), host.js, play.js,
                       rush-host.js, rush-player.js (Rush's screens, self-contained)
```
To add a game: write `games/<name>.js`, register it in `games/index.js`, and add a `<name>-host.js` / `<name>-player.js`
pair that calls `registerGame()` (copy the Rush ones), then load them from `host.html` / `play.html`.

## Games
The host home screen offers two games (same PIN, lobby and podium):
- **Christmas Quiz** – multiple-choice questions (details below).
- **Snowball Rush** – tap race. Pick a round length (10–60 s); everyone taps a big snowball on their phone and the host screen shows a live leaderboard. The server caps taps at 14 per second per player, so auto-clickers can't win.

## How the quiz works
Lobby → question (4 s "get ready", then a countdown) → answer reveal with a bar chart → scoreboard → … → podium.
The host clicks one **Next** button to move through each step, and can click a player's name in the lobby to remove them.
If every connected player answers, the question ends early.

Scoring: correct answers earn 500–1000 points depending on speed, plus +100 per streak (max +500).
Players and the host can refresh or reconnect without losing progress.

## Your own questions
Edit `questions.json`, or choose "My own quiz (JSON)" on the host screen:
```json
{ "title": "My quiz",
  "questions": [ { "q": "Question?", "choices": ["A", "B", "C", "D"], "answer": 0, "time": 20 } ] }
```
`answer` is the index of the correct choice (0 = first). Each question needs 2–4 choices; `time` is in seconds (5–120).
