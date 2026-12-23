// Runs after `npm install`. Electron 33 unpacks its download with an old zip library that stops early on Node 24.16+ / 26
// (exit code 0, no error, but Electron.app has no Frameworks folder, so `npm run dev` cannot start).
// This checks the unpacked copy and, if it is incomplete, unpacks the same checksum-verified download with the system's own tool.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD) process.exit(0)

let root
try { root = dirname(require.resolve('electron/package.json')) } catch { process.exit(0) } // production install without dev dependencies

const { version } = require('electron/package.json')
const platform = process.env.npm_config_platform || process.platform
const arch = process.env.npm_config_arch || process.arch
const exe = platform === 'win32' ? 'electron.exe' : platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron'
const dist = join(root, 'dist')
// the parts that go missing when unpacking stops early (`version` is written last)
const needed = [exe, 'version', ...(platform === 'darwin' ? ['Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework'] : ['resources.pak', 'icudtl.dat'])]

export const complete = () => needed.every(f => existsSync(join(dist, f))) && existsSync(join(root, 'path.txt')) &&
  readFileSync(join(dist, 'version'), 'utf8').trim().replace(/^v/, '') === version

if (!complete()) {
  console.log('electron: the unpacked copy is incomplete, unpacking it again…')
  const { downloadArtifact } = require(require.resolve('@electron/get', { paths: [root] }))
  // same call electron's own installer makes: uses the cached download and checks its checksum
  const zip = await downloadArtifact({ version, artifactName: 'electron', platform, arch, checksums: require('electron/checksums.json') })
  rmSync(dist, { recursive: true, force: true }); mkdirSync(dist, { recursive: true })
  if (process.platform === 'darwin') execFileSync('/usr/bin/ditto', ['-x', '-k', zip, dist])
  else if (process.platform === 'win32') execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', dist])
  else execFileSync('unzip', ['-q', '-o', zip, '-d', dist])
  writeFileSync(join(root, 'path.txt'), exe)
  if (!complete()) { console.error(`electron: still incomplete. delete ${dist} and run npm install again (Node 22 works without this step).`); process.exit(1) }
  console.log(`electron ${version}: ready`)
}
