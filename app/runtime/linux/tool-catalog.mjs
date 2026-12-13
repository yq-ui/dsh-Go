/**
 * Linux 工具目录：工具 ID、描述、参数 schema、写操作标记。
 * 只描述协议与校验，不执行；执行器在执行前必须再过一遍权限与路径检查。
 */

export const linuxTools = Object.freeze([
  {
    name: 'linux.exec',
    write: true,
    description: '在 Linux 客体中执行命令（工作目录限定在客体根内）',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['command'],
      properties: {
        command: { type: 'string', minLength: 1, maxLength: 8192 },
        cwd: { type: 'string', pattern: '^/' },
        timeoutMs: { type: 'integer', minimum: 1000, maximum: 640000 },
      },
    },
  },
  {
    name: 'linux.files.list',
    write: false,
    description: '列出 Linux 客体目录',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['path'],
      properties: { path: { type: 'string', pattern: '^/' } },
    },
  },
  {
    name: 'linux.read',
    write: false,
    description: '读取 Linux 客体内文本文件',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['path'],
      properties: {
        path: { type: 'string', pattern: '^/' },
        maxBytes: { type: 'integer', minimum: 1, maximum: 1048576 },
      },
    },
  },
  {
    name: 'linux.write',
    write: true,
    description: '写入 Linux 客体内文本文件',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['path', 'content'],
      properties: {
        path: { type: 'string', pattern: '^/' },
        content: { type: 'string', maxLength: 1048576 },
      },
    },
  },
  {
    name: 'linux.process.list',
    write: false,
    description: '列出 Linux 客体进程',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
  },
  {
    name: 'linux.install',
    write: true,
    description: '在 Linux 客体中安装软件包',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['packages'],
      properties: {
        packages: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', minLength: 1 } },
      },
    },
  },
  {
    name: 'linux.desktop.start',
    write: true,
    description: '启动 Linux 图形桌面（需要设备图形能力）',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        resolution: { type: 'string', pattern: '^[0-9]{3,5}x[0-9]{3,5}$' },
      },
    },
  },
]);

const byName = new Map(linuxTools.map((tool) => [tool.name, tool]));

export function linuxTool(name) {
  return byName.get(name) ?? null;
}

/** 校验参数，返回错误数组；空数组代表通过。 */
export function validateLinuxArgs(name, args) {
  const tool = byName.get(name);
  if (!tool) return [{ path: '', message: `unknown tool ${name}` }];
  return validate(tool.parameters, args, '');
}

function validate(schema, value, path) {
  const errors = [];
  if (!schema || typeof schema !== 'object') return errors;
  if (schema.type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return [{ path, message: 'expected object' }];
    }
    const props = schema.properties ?? {};
    for (const key of schema.required ?? []) {
      if (!(key in value)) errors.push({ path: `${path}/${key}`, message: 'required' });
    }
    for (const [key, item] of Object.entries(value)) {
      if (schema.additionalProperties === false && !(key in props)) {
        errors.push({ path: `${path}/${key}`, message: 'unexpected' });
        continue;
      }
      if (props[key]) errors.push(...validate(props[key], item, `${path}/${key}`));
    }
    return errors;
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return [{ path, message: 'expected array' }];
    if (schema.minItems != null && value.length < schema.minItems) {
      errors.push({ path, message: `minItems ${schema.minItems}` });
    }
    if (schema.maxItems != null && value.length > schema.maxItems) {
      errors.push({ path, message: `maxItems ${schema.maxItems}` });
    }
    value.forEach((item, index) => errors.push(...validate(schema.items, item, `${path}/${index}`)));
    return errors;
  }
  if (schema.type === 'string') {
    if (typeof value !== 'string') return [{ path, message: 'expected string' }];
    if (schema.minLength != null && value.length < schema.minLength) {
      errors.push({ path, message: `minLength ${schema.minLength}` });
    }
    if (schema.maxLength != null && value.length > schema.maxLength) {
      errors.push({ path, message: `maxLength ${schema.maxLength}` });
    }
    if (schema.pattern != null && !new RegExp(schema.pattern, 'u').test(value)) {
      errors.push({ path, message: `pattern ${schema.pattern}` });
    }
    return errors;
  }
  if (schema.type === 'integer') {
    if (!Number.isInteger(value)) return [{ path, message: 'expected integer' }];
    if (schema.minimum != null && value < schema.minimum) {
      errors.push({ path, message: `minimum ${schema.minimum}` });
    }
    if (schema.maximum != null && value > schema.maximum) {
      errors.push({ path, message: `maximum ${schema.maximum}` });
    }
    return errors;
  }
  return errors;
}

/**
 * 执行前的最后一道检查：客体路径必须是绝对路径，且不得指向宿主敏感位置。
 * 返回 null 表示通过，否则返回拒绝原因。
 */
export function checkGuestPath(path) {
  if (typeof path !== 'string' || !path.startsWith('/')) return 'not_absolute';
  if (path.includes('\u0000')) return 'nul_byte';
  const parts = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (parts.length === 0) return 'escapes_root';
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return null;
}
