import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExecutor } from './executor.mjs';

test('构造器拒绝非法 launcher 与 rootfs', () => {
  assert.throws(() => createExecutor({ launcher: [], rootfs: '/x' }), TypeError);
  assert.throws(() => createExecutor({ launcher: ['/bin/sh'], rootfs: 'relative' }), TypeError);
});

test('空命令与超长命令被拒绝', async () => {
  const exec = createExecutor({ launcher: ['/usr/bin/env'], rootfs: '/tmp/rootfs' });
  assert.equal((await exec.run({ command: '' })).code, 'empty_command');
  assert.equal((await exec.run({ command: 'x'.repeat(9000) })).code, 'command_too_long');
});

test('非法 cwd 被拒绝', async () => {
  const exec = createExecutor({ launcher: ['/usr/bin/env'], rootfs: '/tmp/rootfs' });
  assert.equal((await exec.run({ command: 'ls', cwd: 'root' })).code, 'cwd_not_absolute');
  assert.equal((await exec.run({ command: 'ls', cwd: '/../etc' })).code, 'cwd_escapes_root');
});

test('非法超时被拒绝', async () => {
  const exec = createExecutor({ launcher: ['/usr/bin/env'], rootfs: '/tmp/rootfs' });
  assert.equal((await exec.run({ command: 'ls', timeoutMs: 10 })).code, 'bad_timeout');
});

test('真实本机命令执行成功', async () => {
  const exec = createExecutor({ launcher: ['/usr/bin/env'], rootfs: '/tmp/rootfs' });
  const result = await exec.run({ command: 'printf hello' });
  assert.equal(result.ok, true);
  assert.equal(result.stdout, 'hello');
});

test('真实命令非零退出码被保留', async () => {
  const exec = createExecutor({ launcher: ['/usr/bin/env'], rootfs: '/tmp/rootfs' });
  const result = await exec.run({ command: 'exit 3' });
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 3);
});

test('输出超限会截断', async () => {
  const exec = createExecutor({ launcher: ['/usr/bin/env'], rootfs: '/tmp/rootfs' });
  const result = await exec.run({ command: 'yes 0123456789 | head -c 3000000 || true' });
  assert.ok(result.stdout.length <= 1024 * 1024 + 8);
});

test('超时被标记为 timeout', async () => {
  const exec = createExecutor({ launcher: ['/usr/bin/env'], rootfs: '/tmp/rootfs' });
  const result = await exec.run({ command: 'sleep 5', timeoutMs: 1000 });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'timeout');
});
