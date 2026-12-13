import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Mode,
  Refusal,
  chooseMode,
  checkHostBind,
  validateInstall,
  planSession,
} from './runtime-policy.mjs';

const SHA = 'a'.repeat(64);

test('无 root 时永远选择 PRoot', () => {
  const result = chooseMode({ rootAvailable: false });
  assert.equal(result.mode, Mode.PROOT);
  assert.equal(result.degraded, false);
  assert.deepEqual(result.reasons, [Refusal.NO_ROOT]);
});

test('隔离条件齐全才选择 chroot', () => {
  const result = chooseMode({
    rootAvailable: true,
    mountNamespaceIsolated: true,
    pidNamespaceAvailable: true,
    userNamespaceAvailable: true,
    chrootExecWorks: true,
    selinuxEnforcing: true,
  });
  assert.equal(result.mode, Mode.CHROOT);
  assert.equal(result.degraded, false);
  assert.deepEqual(result.reasons, []);
});

test('任何隔离缺口都降级 PRoot 并列出原因', () => {
  const result = chooseMode({
    rootAvailable: true,
    mountNamespaceIsolated: true,
    pidNamespaceAvailable: false,
    userNamespaceAvailable: false,
    chrootExecWorks: true,
    selinuxEnforcing: true,
  });
  assert.equal(result.mode, Mode.PROOT);
  assert.equal(result.degraded, true);
  assert.ok(result.reasons.includes(Refusal.NO_PID_NS));
  assert.ok(result.reasons.includes(Refusal.NO_USER_NS));
});

test('SELinux 未强制时不允许声称 chroot 隔离', () => {
  const result = chooseMode({
    rootAvailable: true,
    mountNamespaceIsolated: true,
    pidNamespaceAvailable: true,
    userNamespaceAvailable: true,
    chrootExecWorks: true,
    selinuxEnforcing: false,
  });
  assert.equal(result.mode, Mode.PROOT);
  assert.ok(result.reasons.includes(Refusal.SELINUX_NOT_ENFORCING));
});

test('chooseMode 拒绝非对象输入', () => {
  assert.throws(() => chooseMode(null), TypeError);
});

const PRIVATE_ROOT = '/data/user/0/io.github.ccch1mneyyy.dsh_app';

test('宿主系统分区与块设备不可 bind', () => {
  for (const path of ['/system', '/vendor/x', '/boot', '/dev/block/by-name', '/data/app/x']) {
    assert.equal(checkHostBind(path, PRIVATE_ROOT).allowed, false, path);
  }
});

test('宿主根目录不可 bind', () => {
  assert.equal(checkHostBind('/', PRIVATE_ROOT).allowed, false);
  assert.equal(checkHostBind('/..', PRIVATE_ROOT).allowed, false);
});

test('缺少应用私有根时一律拒绝', () => {
  assert.equal(checkHostBind('/data/user/0/io.github.ccch1mneyyy.dsh_app/files/x').allowed, false);
  assert.equal(checkHostBind('/data/user/0/io.github.ccch1mneyyy.dsh_app/files/x', '/').allowed, false);
});

test('应用私有目录内路径允许 bind', () => {
  assert.equal(checkHostBind(`${PRIVATE_ROOT}/files/runtime/rootfs/root`, PRIVATE_ROOT).allowed, true);
});

test('其他应用私有目录仍拒绝', () => {
  assert.equal(checkHostBind('/data/user/0/com.other.app/files/x', PRIVATE_ROOT).allowed, false);
  assert.equal(checkHostBind('/sdcard/Download', PRIVATE_ROOT).allowed, false);
  assert.equal(checkHostBind('/tmp/x', PRIVATE_ROOT).allowed, false);
});

test('安装验证通过时给出 staged 计划', () => {
  const plan = validateInstall({
    archiveSha256: SHA,
    expectedSha256: SHA,
    abi: 'arm64-v8a',
    releaseId: 'debian',
    versionId: '13',
    unsafePaths: [],
    duplicatePaths: [],
    availableBytes: 8_000_000_000,
    requiredBytes: 4_000_000_000,
  });
  assert.equal(plan.accepted, true);
  assert.equal(plan.staging.keepExisting, true);
});

test('摘要不匹配拒绝安装', () => {
  const plan = validateInstall({
    archiveSha256: 'b'.repeat(64),
    expectedSha256: SHA,
    abi: 'arm64-v8a',
    releaseId: 'debian',
    versionId: '13',
    availableBytes: 8_000_000_000,
    requiredBytes: 1,
  });
  assert.equal(plan.accepted, false);
  assert.ok(plan.reasons.includes('sha256_mismatch'));
});

test('非 arm64 或非 Debian 13 拒绝安装', () => {
  const plan = validateInstall({
    archiveSha256: SHA,
    expectedSha256: SHA,
    abi: 'x86_64',
    releaseId: 'ubuntu',
    versionId: '24.04',
    availableBytes: 8_000_000_000,
    requiredBytes: 1,
  });
  assert.equal(plan.accepted, false);
  assert.ok(plan.reasons.includes('abi_not_arm64'));
  assert.ok(plan.reasons.includes('release_not_debian'));
  assert.ok(plan.reasons.includes('version_not_13'));
});

test('空间不足与未知空间均拒绝', () => {
  const small = validateInstall({
    archiveSha256: SHA, expectedSha256: SHA, abi: 'arm64-v8a',
    releaseId: 'debian', versionId: '13', availableBytes: 10, requiredBytes: 20,
  });
  assert.ok(small.reasons.includes('space_insufficient'));
  const unknown = validateInstall({
    archiveSha256: SHA, expectedSha256: SHA, abi: 'arm64-v8a',
    releaseId: 'debian', versionId: '13',
  });
  assert.ok(unknown.reasons.includes('space_unknown'));
});

test('拒绝越界 bind 的会话计划', () => {
  const plan = planSession({
    mode: Mode.CHROOT,
    rootfs: `${PRIVATE_ROOT}/files/runtime/rootfs`,
    appPrivateRoot: PRIVATE_ROOT,
    hostBinds: [{ host: '/system', guest: '/mnt/system' }],
  });
  assert.equal(plan.ok, false);
  assert.match(plan.reason, /^forbidden:/);
});

test('合法 chroot 会话计划带隔离参数', () => {
  const plan = planSession({
    mode: Mode.CHROOT,
    rootfs: `${PRIVATE_ROOT}/files/runtime/rootfs`,
    appPrivateRoot: PRIVATE_ROOT,
    hostBinds: [{ host: `${PRIVATE_ROOT}/files/runtime/rootfs/tmp`, guest: '/tmp' }],
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.isolation.mountNamespace, true);
  assert.equal(plan.isolation.pidNamespace, true);
  assert.equal(plan.isolation.dropCapabilities, true);
});

test('PRoot 会话计划不声称隔离', () => {
  const plan = planSession({
    mode: Mode.PROOT,
    rootfs: `${PRIVATE_ROOT}/files/runtime/rootfs`,
    appPrivateRoot: PRIVATE_ROOT,
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.isolation.mountNamespace, false);
});

test('会话计划拒绝未知模式和非绝对 rootfs', () => {
  assert.throws(() => planSession({ mode: 'vm', rootfs: '/x' }));
  assert.throws(() => planSession({ mode: Mode.PROOT, rootfs: 'rootfs' }));
  assert.throws(() => planSession({ mode: Mode.PROOT, rootfs: '/x', workdir: 'root' }));
});
