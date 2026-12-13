import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linuxTools, linuxTool, validateLinuxArgs, checkGuestPath } from './tool-catalog.mjs';

test('工具名唯一且均带 schema', () => {
  const names = linuxTools.map((t) => t.name);
  assert.equal(new Set(names).size, names.length);
  for (const tool of linuxTools) {
    assert.equal(typeof tool.description, 'string');
    assert.equal(tool.parameters.type, 'object');
    assert.equal(typeof tool.write, 'boolean');
  }
});

test('查找未知工具返回 null', () => {
  assert.equal(linuxTool('linux.nope'), null);
  assert.equal(linuxTool('linux.exec').name, 'linux.exec');
});

test('linux.exec 缺少 command 报错', () => {
  assert.ok(validateLinuxArgs('linux.exec', {}).some((e) => e.message === 'required'));
});

test('linux.exec 拒绝多余参数', () => {
  const errors = validateLinuxArgs('linux.exec', { command: 'ls', sudo: true });
  assert.ok(errors.some((e) => e.message === 'unexpected'));
});

test('linux.exec 超长命令拒绝', () => {
  const errors = validateLinuxArgs('linux.exec', { command: 'x'.repeat(9000) });
  assert.ok(errors.some((e) => e.message.startsWith('maxLength')));
});

test('linux.exec 合法参数通过', () => {
  assert.deepEqual(validateLinuxArgs('linux.exec', { command: 'ls -la', cwd: '/root', timeoutMs: 5000 }), []);
});

test('linux.read 路径必须是绝对路径', () => {
  assert.ok(validateLinuxArgs('linux.read', { path: 'etc/passwd' }).some((e) => e.message.startsWith('pattern')));
  assert.deepEqual(validateLinuxArgs('linux.read', { path: '/etc/passwd' }), []);
});

test('linux.install 要求至少一个包', () => {
  assert.ok(validateLinuxArgs('linux.install', { packages: [] }).some((e) => e.message.startsWith('minItems')));
  assert.deepEqual(validateLinuxArgs('linux.install', { packages: ['git'] }), []);
});

test('linux.install 拒绝非字符串包名', () => {
  assert.ok(validateLinuxArgs('linux.install', { packages: [123] }).some((e) => e.message === 'expected string'));
});

test('linux.desktop.start 校验分辨率格式', () => {
  assert.ok(validateLinuxArgs('linux.desktop.start', { resolution: '1920x1080' }).length === 0);
  assert.ok(validateLinuxArgs('linux.desktop.start', { resolution: 'big' }).some((e) => e.message.startsWith('pattern')));
});

test('未知工具的参数校验明确报错', () => {
  assert.ok(validateLinuxArgs('linux.unknown', {}).some((e) => e.message.includes('unknown tool')));
});

test('客体路径拒绝相对路径和 NUL', () => {
  assert.equal(checkGuestPath('etc/passwd'), 'not_absolute');
  assert.equal(checkGuestPath('/etc/\u0000x'), 'nul_byte');
});

test('客体路径拒绝 ../ 逃逸', () => {
  assert.equal(checkGuestPath('/../etc/passwd'), 'escapes_root');
  assert.equal(checkGuestPath('/root/../../etc'), 'escapes_root');
});

test('客体路径允许正常绝对路径与中间 ..', () => {
  assert.equal(checkGuestPath('/root/work/../file.txt'), null);
  assert.equal(checkGuestPath('/'), null);
});
