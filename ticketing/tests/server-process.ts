// Programs that a test starts for real, each with its own settings and no others.
import { spawn } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'

export interface Server { port: number; pid: number; said(): string; started: Promise<boolean>; ended: Promise<number | null>; kill(signal: NodeJS.Signals): void }

const running = new Set<Server>()

/** starts a program in a folder with these settings and no others */
export function startProgram(args: string[], env: Record<string, string>, cwd: string): Server {
  const child = spawn(process.execPath, args, { cwd, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  const ended = new Promise<number | null>(done => child.once('close', code => done(code)))
  const started = new Promise<boolean>(done => {
    const hear = (chunk: Buffer) => { out += chunk; if (out.includes('imagination station tickets: http')) done(true) }
    child.stdout.on('data', hear); child.stderr.on('data', hear)
    void ended.then(() => done(false))
  })
  const server: Server = { port: Number(env.PORT), pid: child.pid!, said: () => out, started, ended, kill: signal => { child.kill(signal) } }
  running.add(server)
  void ended.then(() => running.delete(server))
  return server
}

const freePort = () => new Promise<number>(done => { const s = createServer(); s.listen(0, () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)) }) })

/**
 * Starts our server on a port of its own, and answers once it runs or has ended. A port that is free now may be taken by the time the server gets there: test files run
 * side by side, and every program on this computer is given its ports from the same numbers. The server then ends before it has written or sent anything, so it is
 * started again on another one. port: where to try first
 */
export async function startServer(args: string[], env: Record<string, string> | ((port: number) => Record<string, string>), cwd: string, port?: number): Promise<Server> {
  for (let tries = 1; ; tries++) {
    const at = tries === 1 && port || await freePort()
    const server = startProgram(args, { ...(typeof env === 'function' ? env(at) : env), PORT: String(at) }, cwd)
    if (await server.started || tries === 5 || !server.said().includes(`could not listen on port ${at}`)) return server
  }
}

/** ends whatever still runs, also after a test that failed in the middle */
export async function stopPrograms(): Promise<void> {
  const left = [...running]
  for (const s of left) s.kill('SIGKILL')
  await Promise.all(left.map(s => s.ended))
}
