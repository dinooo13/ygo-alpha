# 0040: A daily catalog update and one update at a time

## Status

Accepted (#206). Replaces "no schedule" in
[0001](0001-card-catalog-data-model.md) and
[0015](0015-german-card-data.md); the update itself stays as they describe it.

## Context

A self-hoster had to schedule the catalog update outside the container and
hand that task the admin token. Doing it once by hand needed the token too.
Nothing kept two updates from running at the same time.

## Decision

1. **`NUXT_CATALOG_SYNC_TIME=04:00` updates the catalog every day at that
   time**, in the process's time zone (`TZ`, UTC by default). Empty, the
   default, is off. An invalid time is logged and off. A failed update waits
   for the next day, and one missed while the app was off isn't caught up.
   Nitro's own `scheduledTasks` are fixed at build time, so they can't follow
   a setting of the published image; a small timer in the server does
   (`server/utils/catalog-schedule.ts`).
2. **`sync-catalog` in the image updates it by hand**
   (`docker compose exec app sync-catalog`), without the admin token: whoever
   can run it already has the container and its database. It only asks the
   running server, over a Unix socket inside the container
   (`server/plugins/command-socket.ts`), and waits for the answer.
3. **One update at a time, in any process.** `refreshCatalog()` and the German
   sync on its own hold an exclusive SQLite lock on an empty file next to the
   database (`app.db.sync-lock`); a second update is refused with 409
   `catalog_sync_running`. The operating system drops the lock when its process
   ends, so a killed update blocks nothing. A `running` row in `catalog_sync`
   can't tell a killed update from a live one, so it isn't used for this.

`sync-catalog` exits with 1 when the update failed or was refused, and also
when the cards were synced but the German card data wasn't. The admin endpoint
still answers 200 in that last case, as before.

## Consequences

- The server stays the only process that writes the database. A command that
  wrote it itself was tried first: SQLite refuses a transaction that reads
  before it writes, without waiting, while another process is writing, so users
  got errors when they moved cards or edited decks during an update.
- The update shares the server's one thread, which used to freeze the app for
  many seconds. The sync now lets waiting requests through after every 500
  rows, so a page or a save waits a few seconds at most.
- The update goes on when the command is interrupted.
- The socket exists only where `YGO_ALPHA_COMMAND_SOCKET` is set, which the
  Dockerfile does.
