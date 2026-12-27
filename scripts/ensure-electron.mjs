// Runs after `npm install`. Since version 42 the electron package no longer fetches its program files when it is installed:
// it waits for the first `electron` command. `npm run dev` does not go through that command (electron-vite reads
// node_modules/electron/path.txt and stops with "Electron uninstall" when it is missing), so a fresh checkout could not start.
// This runs electron's own installer, then checks that the unpacked copy is whole. If it is not (older unpackers stopped early
// on Node 24.16+ / 26 without reporting an error), it unpacks the same checksum-verified download with the system's own tool.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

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
  // 1. electron's own installer: downloads (or takes from its cache), checks the checksum, unpacks, writes path.txt
  try { execFileSync(process.execPath, [join(root, 'install.js')], { stdio: 'inherit' }) } catch { /* the check below decides */ }
  if (!complete()) {
    // 2. the same download, unpacked with the system's own tool
    console.log('electron: the copy in node_modules is not complete, unpacking the download with the system tool…')
    const get = await import(pathToFileURL(require.resolve('@electron/get', { paths: [root] })).href)
    const downloadArtifact = get.downloadArtifact ?? get.default?.downloadArtifact
    // same call electron's own installer makes: uses the cached download and checks its checksum
    let zip
    try { zip = await downloadArtifact({ version, artifactName: 'electron', platform, arch, checksums: require('electron/checksums.json') }) }
    catch (e) { console.error(`electron ${version}: the download failed (${e?.message ?? e}). check the connection and run npm install again.`); process.exit(1) }
    rmSync(dist, { recursive: true, force: true }); mkdirSync(dist, { recursive: true })
    if (process.platform === 'darwin') execFileSync('/usr/bin/ditto', ['-x', '-k', zip, dist])
    else if (process.platform === 'win32') execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', dist])
    else execFileSync('unzip', ['-q', '-o', zip, '-d', dist])
    writeFileSync(join(root, 'path.txt'), exe)
    if (!complete()) { console.error(`electron: still incomplete. delete ${dist} and run npm install again.`); process.exit(1) }
  }
  console.log(`electron ${version}: ready`)
}
