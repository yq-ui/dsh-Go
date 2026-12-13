/**
 * Linux 客体命令执行器：只通过显式给定的启动器运行，不自己拼宿主 shell。
 * 生产环境由 Android 侧传入 proot/chroot 启动 argv；这里负责
 * 参数白名单校验、超时、输出上限与错误归一化。
 */
import { execFile } from 'node:child_process';
import { checkGuestPath } from './tool-catalog.mjs';

export const DEFAULT_TIMEOUT_MS = 30_000;
export const MAX_OUTPUT_BYTES = 1024 * 1024;

/**
 * @param {object} options
 * @param {string[]} options.launcher 已构造好的启动 argv 前缀（如 ['/path/libproot.so', ...]）
 * @param {string} options.rootfs 客体根（仅用于诊断，不拼接命令）
 */
export function createExecutor({ launcher, rootfs }) {
  if (!Array.isArray(launcher) || launcher.length === 0 || launcher.some((a) => typeof a !== 'string')) {
    throw new TypeError('createExecutor: launcher must be a nonempty string array');
  }
  if (typeof rootfs !== 'string' || !rootfs.startsWith('/')) {
    throw new TypeError('createExecutor: rootfs must be absolute');
  }

  function run({ command, cwd, timeoutMs = DEFAULT_TIMEOUT_MS, shellPath = '/bin/sh' }) {
    if (typeof command !== 'string' || command.length === 0) {
      return Promise.resolve(fail('empty_command'));
    }
    if (command.length > 8192) return Promise.resolve(fail('command_too_long'));
    if (cwd !== undefined) {
      const bad = checkGuestPath(cwd);
      if (bad) return Promise.resolve(fail(`cwd_${bad}`));
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 640_000) {
      return Promise.resolve(fail('bad_timeout'));
    }
    const argv = [...launcher, shellPath, '-lc', command];
    return new Promise((resolve) => {
      const child = execFile(argv[0], argv.slice(1), {
        timeout: timeoutMs,
        maxBuffer: MAX_OUTPUT_BYTES,
        encoding: 'utf8',
        env: { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', HOME: '/root', LANG: 'C.UTF-8' },
      }, (error, stdout, stderr) => {
        if (error) {
          const code = error.killed ? 'timeout' : (error.code ?? 'exec_failed');
          resolve({
            ok: false, code: String(code), exitCode: typeof error.code === 'number' ? error.code : null,
            stdout: clamp(stdout), stderr: clamp(stderr),
          });
          return;
        }
        resolve({ ok: true, code: 'ok', exitCode: 0, stdout: clamp(stdout), stderr: clamp(stderr) });
      });
      child.on('error', () => resolve(fail('spawn_failed')));
    });
  }

  return { run, rootfs };
}

function clamp(text) {
  const value = typeof text === 'string' ? text : '';
  if (value.length <= MAX_OUTPUT_BYTES) return value;
  return `${value.slice(0, MAX_OUTPUT_BYTES)}\n…[截断]`;
}

function fail(code) {
  return { ok: false, code, exitCode: null, stdout: '', stderr: '' };
}
