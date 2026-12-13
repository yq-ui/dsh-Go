/**
 * Linux 运行时的安全判定层：选模式、验安装、查挂载、定会话。
 * 纯函数，无副作用；供 RootFS 安装器与启动器调用。
 */

export const Mode = Object.freeze({
  PROOT: 'proot',
  CHROOT: 'chroot',
});

export const Refusal = Object.freeze({
  NO_ROOT: 'no_root',
  NO_MOUNT_NS: 'no_mount_namespace',
  NO_PID_NS: 'no_pid_namespace',
  NO_USER_NS: 'no_user_namespace',
  CHROOT_UNVERIFIED: 'chroot_unverified',
  SELINUX_NOT_ENFORCING: 'selinux_not_enforcing',
});

/** 宿主上绝不允许被 Linux 客体直接接管的路径前缀。 */
const FORBIDDEN_HOST_PREFIXES = Object.freeze([
  '/system',
  '/vendor',
  '/product',
  '/boot',
  '/recovery',
  '/dev/block',
  '/dev/block/by-name',
  '/data/app',
  '/data_mirror',
  '/metadata',
  '/persist',
  '/efs',
  '/firmware',
  '/init',
]);

/**
 * 依据设备实测能力选择运行模式。任何隔离条件不满足都降级到 PRoot，
 * 绝不返回 chroot 让调用方误以为已隔离。
 */
export function chooseMode(capabilities) {
  if (!capabilities || typeof capabilities !== 'object') {
    throw new TypeError('chooseMode: capabilities object required');
  }
  const {
    rootAvailable,
    mountNamespaceIsolated,
    pidNamespaceAvailable,
    userNamespaceAvailable,
    chrootExecWorks,
    selinuxEnforcing,
  } = capabilities;

  if (rootAvailable !== true) {
    return { mode: Mode.PROOT, degraded: false, reasons: [Refusal.NO_ROOT] };
  }
  const reasons = [];
  if (mountNamespaceIsolated !== true) reasons.push(Refusal.NO_MOUNT_NS);
  if (pidNamespaceAvailable !== true) reasons.push(Refusal.NO_PID_NS);
  if (userNamespaceAvailable !== true) reasons.push(Refusal.NO_USER_NS);
  if (chrootExecWorks !== true) reasons.push(Refusal.CHROOT_UNVERIFIED);
  if (selinuxEnforcing !== true) reasons.push(Refusal.SELINUX_NOT_ENFORCING);

  if (reasons.length === 0) {
    return { mode: Mode.CHROOT, degraded: false, reasons: [] };
  }
  return { mode: Mode.PROOT, degraded: true, reasons };
}

/**
 * 判断一个宿主路径能否 bind 进客体。必须落在调用方给出的应用私有 root 内，
 * 且不属于系统分区或块设备。返回 { allowed, reason }。
 */
export function checkHostBind(hostPath, appPrivateRoot) {
  if (typeof hostPath !== 'string' || !hostPath.startsWith('/')) {
    return { allowed: false, reason: 'not_absolute' };
  }
  if (typeof appPrivateRoot !== 'string' || !appPrivateRoot.startsWith('/') || normalizePath(appPrivateRoot) === '/') {
    return { allowed: false, reason: 'private_root_required' };
  }
  const normalized = normalizePath(hostPath);
  if (normalized === '/' || normalized === '/..') {
    return { allowed: false, reason: 'host_root' };
  }
  for (const prefix of FORBIDDEN_HOST_PREFIXES) {
    if (matches(normalized, prefix)) {
      return { allowed: false, reason: `forbidden:${prefix}` };
    }
  }
  const privateRoot = normalizePath(appPrivateRoot);
  if (!matches(normalized, privateRoot)) {
    return { allowed: false, reason: 'outside_app_private' };
  }
  return { allowed: true, reason: 'ok' };
}

function matches(value, prefix) {
  return value === prefix || value.startsWith(`${prefix}/`);
}

/** 折叠重复分隔符与 `.`，同时保留 `..` 交给拒绝逻辑处理。 */
function normalizePath(value) {
  const parts = [];
  for (const segment of value.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (parts.length === 0) return '/..';
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return `/${parts.join('/')}` || '/';
}

/**
 * 安装前验证。任何检查不通过返回 { accepted:false, reasons }，
 * 全部通过才产出安装计划；不接受“先装后验”。
 */
export function validateInstall(input) {
  const problems = [];
  const {
    archiveSha256,
    expectedSha256,
    abi,
    releaseId,
    versionId,
    unsafePaths = [],
    duplicatePaths = [],
    availableBytes,
    requiredBytes,
  } = input ?? {};

  if (typeof expectedSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(expectedSha256)) {
    problems.push('expected_sha256_missing');
  }
  if (typeof archiveSha256 !== 'string' || archiveSha256.toLowerCase() !== String(expectedSha256).toLowerCase()) {
    problems.push('sha256_mismatch');
  }
  if (abi !== 'arm64-v8a') problems.push('abi_not_arm64');
  if (releaseId !== 'debian') problems.push('release_not_debian');
  if (versionId !== '13') problems.push('version_not_13');
  if (!Array.isArray(unsafePaths) || unsafePaths.length > 0) problems.push('unsafe_archive_paths');
  if (!Array.isArray(duplicatePaths) || duplicatePaths.length > 0) problems.push('duplicate_archive_paths');
  if (!Number.isFinite(availableBytes) || !Number.isFinite(requiredBytes)) {
    problems.push('space_unknown');
  } else if (availableBytes < requiredBytes) {
    problems.push('space_insufficient');
  }

  if (problems.length > 0) {
    return { accepted: false, reasons: problems };
  }
  return {
    accepted: true,
    reasons: [],
    staging: { mode: 'staged-then-atomic-swap', keepExisting: true },
  };
}

/**
 * 生成一次 Linux 会话的启动描述。chroot 模式必须带隔离参数，
 * PRoot 模式沿用现有兼容启动；缺失必需字段直接抛错而不是猜测。
 */
export function planSession({ mode, rootfs, hostBinds = [], workdir = '/root', appPrivateRoot }) {
  if (typeof rootfs !== 'string' || !rootfs.startsWith('/')) {
    throw new Error('planSession: rootfs must be an absolute path');
  }
  if (![Mode.PROOT, Mode.CHROOT].includes(mode)) {
    throw new Error(`planSession: unknown mode ${mode}`);
  }
  if (typeof workdir !== 'string' || !workdir.startsWith('/')) {
    throw new Error('planSession: workdir must be absolute');
  }
  const privateRoot = appPrivateRoot ?? rootfs;
  const binds = [];
  for (const bind of hostBinds) {
    const verdict = checkHostBind(bind.host, privateRoot);
    if (!verdict.allowed) {
      return { ok: false, reason: verdict.reason, bind: bind.host };
    }
    binds.push({ host: normalizePath(bind.host), guest: bind.guest });
  }
  return {
    ok: true,
    mode,
    rootfs: normalizePath(rootfs),
    workdir,
    binds,
    isolation: mode === Mode.CHROOT
      ? { mountNamespace: true, pidNamespace: true, dropCapabilities: true }
      : { mountNamespace: false, pidNamespace: false, dropCapabilities: false },
  };
}
