#!/usr/bin/env node
// `docker compose exec app sync-catalog` and `sync-prices`: has the running
// app update the card catalog or the card prices and waits for the result
// (server/plugins/command-socket.ts). The name it is called by, one of the
// links the Dockerfile makes, is the command.
import { request } from 'node:http'
import { basename } from 'node:path'

const WHAT = { 'sync-catalog': 'card catalog', 'sync-prices': 'card prices' }
const command = basename(process.argv[1])

function fail(message) {
  console.error(message)
  process.exitCode = 1
}

console.log(`Updating the ${WHAT[command]}. This takes a moment …`)
request({ socketPath: process.env.YGO_ALPHA_COMMAND_SOCKET, path: `/${command}`, method: 'POST' }, async (response) => {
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
