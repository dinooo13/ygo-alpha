#!/usr/bin/env node
// `docker compose exec app sync-catalog`: has the running app update the card
// catalog and waits for the result (server/plugins/command-socket.ts).
import { request } from 'node:http'

function fail(message) {
  console.error(message)
  process.exitCode = 1
}

console.log('Updating the card catalog. This takes a moment …')
request({ socketPath: process.env.YGO_ALPHA_COMMAND_SOCKET, path: '/sync-catalog', method: 'POST' }, async (response) => {
  const message = (await response.setEncoding('utf8').toArray()).join('')
  if (response.statusCode === 200) {
    console.log(`Done: ${message}`)
  }
  else {
    fail(`Failed: ${message}`)
  }
})
  .on('error', error => fail(['ENOENT', 'ECONNREFUSED'].includes(error.code)
    ? 'Failed: the app is not running yet. Try again in a moment.'
    : `Failed: the app stopped during the update (${error.message}).`))
  .end()
