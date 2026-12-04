import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';

export type E2EServerMode = 'dev' | 'production';

export interface IsolatedServerOptions {
  mode?: E2EServerMode;
  preferredPort?: number;
  runId?: string;
  keepTempFilesOnStop?: boolean;
}

export interface IsolatedServerHandle {
  baseUrl: string;
  port: number;
  mode: E2EServerMode;
  dbPath: string;
  backupDir: string;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

const DEFAULT_PREFERRED_PORT = 3199;
const PORT_LOCK_FILE = '/tmp/bph_e2e_port_3199.lock';

function getProjectRoot(): string {
  return process.cwd();
}

export function resolveServerMode(override?: E2EServerMode): E2EServerMode {
  if (override) return override;
  return process.env.E2E_SERVER_MODE === 'production' ? 'production' : 'dev';
}

function isTcpPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => {
      srv.close(() => resolve(true));
    });
  });
}

function allocateEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to resolve ephemeral port')));
        return;
      }
      const p = addr.port;
      srv.close(() => resolve(p));
    });
  });
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function tryAcquirePreferredPortLock(): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(PORT_LOCK_FILE, 'wx');
      fs.writeFileSync(fd, String(process.pid));
      fs.closeSync(fd);
      return true;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EEXIST') {
        try {
          const raw = fs.readFileSync(PORT_LOCK_FILE, 'utf8').trim();
          const ownerPid = Number(raw);
          if (!isPidAlive(ownerPid)) {
            fs.unlinkSync(PORT_LOCK_FILE);
            continue;
          }
        } catch {
          // Another process is holding or rotating the lock
        }
      }
      return false;
    }
  }
  return false;
}

function releasePreferredPortLock(held: boolean): void {
  if (!held) return;
  try {
    if (fs.existsSync(PORT_LOCK_FILE)) {
      const raw = fs.readFileSync(PORT_LOCK_FILE, 'utf8').trim();
      if (Number(raw) === process.pid) {
        fs.unlinkSync(PORT_LOCK_FILE);
      }
    }
  } catch {
    // Ignore cleanup race
  }
}

async function selectPort(preferredPort: number): Promise<{ port: number; holdsLock: boolean }> {
  if (preferredPort === DEFAULT_PREFERRED_PORT) {
    const holdsLock = tryAcquirePreferredPortLock();
    if (holdsLock) {
      const free = await isTcpPortFree(preferredPort);
      if (free) {
        return { port: preferredPort, holdsLock: true };
      }
      releasePreferredPortLock(true);
    }
  } else if (await isTcpPortFree(preferredPort)) {
    return { port: preferredPort, holdsLock: false };
  }
  const ephemeral = await allocateEphemeralPort();
  return { port: ephemeral, holdsLock: false };
}

function cleanupSqliteFiles(dbPath: string, backupDir: string): void {
  const candidates = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) fs.rmSync(file, { force: true });
    } catch {
      // ignore
    }
  }
  try {
    if (fs.existsSync(backupDir)) fs.rmSync(backupDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

async function waitForServerReady(
  baseUrl: string,
  child: ChildProcess,
  getLogs: () => string,
  timeoutMs = 30_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr = '';

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Isolated server exited prematurely with code ${child.exitCode}.\nLogs:\n${getLogs()}`
      );
    }
    try {
      const res = await fetch(`${baseUrl}/api/auth/status`);
      if (res.status === 200) {
        return;
      }
      lastErr = `HTTP ${res.status}`;
    } catch (err: unknown) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  throw new Error(
    `Timed out waiting for isolated server at ${baseUrl}/api/auth/status (${lastErr}).\nLogs:\n${getLogs()}`
  );
}

function killChildTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (process.platform !== 'win32' && child.pid) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Fallback to direct child kill if process group already exited
    }
  }
  try {
    child.kill(signal);
  } catch {
    // ignore
  }
}

async function terminateChild(child: ChildProcess | null, timeoutMs = 3500): Promise<void> {
  if (!child || child.exitCode !== null) return;

  await new Promise<void>((resolve) => {
    let settled = false;
    let hardKillTimer: NodeJS.Timeout | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (hardKillTimer) clearTimeout(hardKillTimer);
      resolve();
    };

    child.once('exit', finish);
    try {
      killChildTree(child, 'SIGTERM');
    } catch {
      finish();
      return;
    }

    const timer = setTimeout(() => {
      if (settled || child.exitCode !== null) {
        finish();
        return;
      }
      killChildTree(child, 'SIGKILL');
      hardKillTimer = setTimeout(finish, 500);
      hardKillTimer.unref();
    }, timeoutMs);
    timer.unref();
  });
}

export async function startIsolatedServer(
  options: IsolatedServerOptions = {}
): Promise<IsolatedServerHandle> {
  const mode = resolveServerMode(options.mode);
  const preferredPort = options.preferredPort ?? DEFAULT_PREFERRED_PORT;
  const runId =
    options.runId ?? `${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const dbPath = `/tmp/bph_e2e_${runId}.sqlite`;
  const backupDir = `/tmp/bph_e2e_backups_${runId}`;
  const projectRoot = getProjectRoot();
  const tsxBin = path.join(projectRoot, 'node_modules', '.bin', 'tsx');

  if (!fs.existsSync(tsxBin)) {
    throw new Error(`tsx binary not found at ${tsxBin}`);
  }

  cleanupSqliteFiles(dbPath, backupDir);
  fs.mkdirSync(backupDir, { recursive: true });

  const { port, holdsLock } = await selectPort(preferredPort);
  let activePort = port;
  let activeChild: ChildProcess | null = null;
  let stopped = false;

  const spawnInstance = async (targetPort: number): Promise<void> => {
    const logs: string[] = [];
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PORT: String(targetPort),
      NODE_ENV: mode === 'production' ? 'production' : 'test',
      BPH_DB_CLIENT: 'sqlite',
      BPH_DB_PATH: dbPath,
      BPH_BACKUP_DIR: backupDir,
      DATABASE_URL: '',
      ADMIN_ALLOWED_EMAIL: '',
      ADMIN_PASSCODE: '',
      ADMIN_NOTIFY_EMAIL: '',
      RESEND_API_KEY: '',
      SINGLE_USER_MODE: 'true',
      SESSION_SECRET: 'e2e-local-test-secret-minimum-32-chars',
      FORCE_HTTPS: 'false',
      TRUST_PROXY: 'false',
      CORS_ALLOWED_ORIGINS: '',
      APP_URL: '',
      VERCEL: '',
      DISABLE_HMR: 'true',
    };

    const child = spawn(tsxBin, ['server.ts'], {
      cwd: projectRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });

    const appendLog = (chunk: Buffer) => {
      logs.push(chunk.toString('utf8'));
      if (logs.length > 100) logs.shift();
    };
    child.stdout?.on('data', appendLog);
    child.stderr?.on('data', appendLog);

    activeChild = child;
    const baseUrl = `http://127.0.0.1:${targetPort}`;
    try {
      await waitForServerReady(baseUrl, child, () => logs.join(''));
    } catch (err) {
      await terminateChild(child);
      throw err;
    }
  };

  let cleaningUp = false;

  const cleanupOnSignal = () => {
    if (stopped || cleaningUp) return;
    cleaningUp = true;
    if (activeChild && activeChild.exitCode === null) {
      killChildTree(activeChild, 'SIGKILL');
    }
    releasePreferredPortLock(holdsLock);
    if (!options.keepTempFilesOnStop) {
      cleanupSqliteFiles(dbPath, backupDir);
    }
  };

  const onSignal = async (code: number) => {
    if (stopped || cleaningUp) return;
    cleaningUp = true;
    stopped = true;
    process.removeListener('exit', cleanupOnSignal);
    await terminateChild(activeChild, 1500);
    activeChild = null;
    releasePreferredPortLock(holdsLock);
    if (!options.keepTempFilesOnStop) {
      cleanupSqliteFiles(dbPath, backupDir);
    }
    process.exit(code);
  };

  const onSigInt = () => {
    void onSignal(130);
  };
  const onSigTerm = () => {
    void onSignal(143);
  };
  process.once('SIGINT', onSigInt);
  process.once('SIGTERM', onSigTerm);
  process.once('exit', cleanupOnSignal);

  try {
    await spawnInstance(activePort);
  } catch (err) {
    process.removeListener('SIGINT', onSigInt);
    process.removeListener('SIGTERM', onSigTerm);
    process.removeListener('exit', cleanupOnSignal);
    releasePreferredPortLock(holdsLock);
    cleanupSqliteFiles(dbPath, backupDir);
    throw err;
  }

  const handle: IsolatedServerHandle = {
    get baseUrl() {
      return `http://127.0.0.1:${activePort}`;
    },
    get port() {
      return activePort;
    },
    mode,
    dbPath,
    backupDir,
    async restart() {
      if (stopped) throw new Error('Cannot restart a stopped server');
      await terminateChild(activeChild);
      activeChild = null;
      if (!(await isTcpPortFree(activePort))) {
        activePort = await allocateEphemeralPort();
      }
      await spawnInstance(activePort);
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      process.removeListener('SIGINT', onSigInt);
      process.removeListener('SIGTERM', onSigTerm);
      process.removeListener('exit', cleanupOnSignal);
      await terminateChild(activeChild);
      activeChild = null;
      releasePreferredPortLock(holdsLock);
      if (!options.keepTempFilesOnStop) {
        cleanupSqliteFiles(dbPath, backupDir);
      }
    },
  };

  return handle;
}
