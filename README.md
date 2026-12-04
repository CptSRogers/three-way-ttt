# Three-Way Tic Tac Toe

Three players, one 9×9 board, played online from a shared room link.

**Play:** https://cptsrogers.github.io/three-way-ttt/

## How to play with friends

1. Open the link and choose **Create room**.
2. Send friends the invite link (or the 4-letter code).
3. Set any empty seat to a computer, then press **Start game**.

Anyone who opens a full room watches as a spectator. Refreshing the page or
losing signal does not end the game: reopen the link and you are back in your
seat (on the same browser).

**Play on one device:** add `?local=1` to the address. Nothing touches the network.

## Rules

- A line of three of your pieces (across, down or diagonal) scores 3. Each
  piece longer adds 1, with no cap: four in a row is 4, five is 5, and so on.
- You have 10 seconds a turn. Run out and your turn is skipped. The host can
  change the timer (5 to 60 seconds, or off) in the lobby and between rounds.
- **Board shape:** the host can cut the 9×9 board into a hexagon, diamond,
  trapezoid, triangle or cross in the lobby or between rounds. Lines stop at the
  edge of the shape. Smaller boards mean shorter rounds, and the event window
  shrinks to match.
- **Board events:** 4 to 6 times a round, somewhere between turns 18 and 50,
  the board does something by itself. It happens between turns, so nobody loses one.

  | Event | What happens |
  |---|---|
  | Meteor | Marks a 2×2 area; everything in it 3 turns later is destroyed |
  | Frost | A 2×2 patch of empty cells freezes for two laps |
  | Rubble | A wall drops on an open cell |
  | Quake | One row or column slides a step, wrapping around the edge |
  | Swap | Two pieces of different players trade places |
  | Thaw | All ice melts and one wall crumbles |
  | Bonus cell | Marks a cell; a line through it scores 2 extra this round |
  | Turncoat | One piece changes to another player's colour |
- On your turn do one thing:
  - **Piece**: place a piece on an open cell.
  - **Wall** (2 per round): block a cell. After the first wall you may place the
    second or end your turn. No piece on a wall turn.
  - **Remove** (1 per round): take any piece or wall off the board. That cell is
    frozen for two laps.
- The round ends when no open cell is left. Highest score wins the round. The
  starting seat rotates each round.
- **Take back** undoes your last action until the next player has moved.

## How it works

A static site: no build step, no server of our own.

| File | Job |
|---|---|
| `js/rules.js` | Pure game engine: state, validation, scoring, match totals |
| `js/ai.js` | Computer player (easy and hard) |
| `js/net.js` | Room sync. The only file that knows about the network |
| `js/ui.js` | Rendering |
| `js/main.js` | Boot, routing, wiring |

Rooms sync over MQTT on a free public broker (`broker.emqx.io`). Each piece of
room state is a retained message, so the broker holds the latest copy and there
is no host whose leaving ends the game. The host's browser plays the computer
seats; if the host is away for 10 seconds, the next connected player takes over.

This is built for games between friends. The broker is public and unauthenticated,
so anyone who knows a room code could interfere with that room, and the broker
makes no uptime promise. To move to a private backend (Firebase, PartyKit, your
own MQTT broker), replace `MqttRoom` in `js/net.js`; nothing else changes.

## Develop

```
python -m http.server 8000     # then open http://localhost:8000
node --test                    # engine and AI tests
```

`test/browser.html` runs the same tests in a browser, plus a live two-client
sync check. Pushing to `main` runs the tests and deploys to GitHub Pages.

## Host your own copy

Fork the repo, then in **Settings → Pages** set the source to **GitHub Actions**.
