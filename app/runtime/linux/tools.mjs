/**
 * 把 Linux 工具注册进 DSH 工具系统。
 * 与手机工具同一个注册形态：{ name, description, parameters }。
 * 执行前统一过参数 schema 与客体路径检查；写操作标记用于权限层。
 */
import { linuxTools, validateLinuxArgs, checkGuestPath } from './tool-catalog.mjs';

const render = (value) => [{ type: 'text', text: JSON.stringify(value) }];

function fail(code, message) {
  return { ok: false, code, message };
}

/**
 * @param {object} ctx DSH 插件上下文，需有 ctx.tools.register
 * @param {object} deps
 * @param {object} deps.executor 由 createExecutor 返回
 * @param {(args:{path:string})=>Promise<{ok:boolean,code:string,data?:any}>} deps.read
 * @param {(args:{path:string,content:string})=>Promise<{ok:boolean,code:string}>} deps.write
 * @param {(args:{path:string})=>Promise<{ok:boolean,code:string,entries?:any[]}>} deps.list
 */
export function registerLinuxTools(ctx, deps) {
  if (!ctx || typeof ctx.tools?.register !== 'function') {
    throw new TypeError('registerLinuxTools: ctx.tools.register required');
  }
  if (!deps || typeof deps !== 'object') throw new TypeError('registerLinuxTools: deps required');
  const disposers = [];
  try {
    for (const definition of linuxTools) {
      disposers.push(ctx.tools.register({
        name: definition.name,
        description: definition.description,
        parameters: definition.parameters,
        timeoutMs: 640_000,
        output: {
          schema: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              code: { type: 'string' },
              stdout: { type: 'string' },
              stderr: { type: 'string' },
              exitCode: { type: ['integer', 'null'] },
              message: { type: 'string' },
            },
          },
          render: (_args, value) => render(value),
        },
        async execute(args) {
          const errors = validateLinuxArgs(definition.name, args);
          if (errors.length) return fail('invalid_args', JSON.stringify(errors));
          return runTool(definition.name, args, deps);
        },
      }));
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) dispose();
    throw error;
  }
  return () => { for (const dispose of disposers.reverse()) dispose(); };
}

async function runTool(name, args, deps) {
  if (name === 'linux.exec') {
    if (!deps.executor) return fail('unavailable', 'executor not configured');
    const result = await deps.executor.run({
      command: args.command,
      cwd: args.cwd,
      timeoutMs: args.timeoutMs,
    });
    return result;
  }
  if (name === 'linux.read') {
    const bad = checkGuestPath(args.path);
    if (bad) return fail(`path_${bad}`, args.path);
    if (!deps.read) return fail('unavailable', 'read not configured');
    return deps.read(args);
  }
  if (name === 'linux.write') {
    const bad = checkGuestPath(args.path);
    if (bad) return fail(`path_${bad}`, args.path);
    if (!deps.write) return fail('unavailable', 'write not configured');
    return deps.write(args);
  }
  if (name === 'linux.files.list' || name === 'linux.process.list') {
    const bad = args.path ? checkGuestPath(args.path) : null;
    if (bad) return fail(`path_${bad}`, args.path);
    if (!deps.list) return fail('unavailable', 'list not configured');
    return deps.list(args);
  }
  if (name === 'linux.install') {
    if (!deps.executor) return fail('unavailable', 'executor not configured');
    const quoted = args.packages.map((p) => `'${String(p).replace(/'/g, `'\\''`)}'`).join(' ');
    return deps.executor.run({ command: `DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ${quoted}` });
  }
  if (name === 'linux.desktop.start') {
    return fail('not_implemented', '图形桌面需要设备图形能力与独立图形服务，尚未接入');
  }
  return fail('unknown_tool', name);
}
