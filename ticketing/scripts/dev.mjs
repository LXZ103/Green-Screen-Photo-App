// Starts the API and the web app together for development. Ports and the data folder can be changed, so several copies can run side by side:
//   PORT=8801 WEB_PORT=5181 DATA_DIR=.data/mine npm run dev
import { spawn, spawnSync } from 'node:child_process'

// the store's pictures are made from the photo booth's backdrops and are not kept in git: make them when they are not there yet
if (spawnSync(process.execPath, ['scripts/art.mjs', '--if-missing'], { stdio: 'inherit' }).status) process.exit(1)

const api = process.env.PORT || '8787'
const web = process.env.WEB_PORT || '5173'
const run = (cmd, args, env) => spawn(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } })
const kids = [
  run('npx', ['tsx', 'watch', '--clear-screen=false', 'server/node.ts'], { PORT: api }),
  run('npx', ['vite', '--port', web, '--strictPort'], { API_PORT: api }),
]
const stop = () => { for (const k of kids) k.kill('SIGTERM'); process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
for (const k of kids) k.on('exit', code => { if (code) { console.error('one of the two stopped; stopping the other'); stop() } })
