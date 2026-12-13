import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerLinuxTools } from './tools.mjs';
import { createExecutor } from './executor.mjs';

function fakeCtx() {
  const registered = [];
  const ctx = {
    registered,
    tools: {
      register(definition) {
        registered.push(definition);
        return () => {
          const index = registered.indexOf(definition);
          if (index >= 0) registered.splice(index, 1);
        };
      },
    },
  };
  return { registered, ctx };
}

const call = (ctx, name) => ctx.registered.find((d) => d.name === name);

test('构造器拒绝缺少 ctx.tools.register', () => {
  assert.throws(() => registerLinuxTools({}, {}), TypeError);
  assert.throws(() => registerLinuxTools(null, {}), TypeError);
  assert.throws(() => registerLinuxTools({ tools: {} }, {}), TypeError);
});

test('注册全部 7 个工具并带 schema', () => {
  const { ctx, registered } = fakeCtx();
  registerLinuxTools(ctx, {});
  assert.equal(registered.length, 7);
  for (const definition of registered) {
    assert.equal(typeof definition.description, 'string');
    assert.equal(definition.parameters.type, 'object');
  }
});

test('返回的 dispose 可撤销全部注册', () => {
  const { ctx, registered } = fakeCtx();
  const dispose = registerLinuxTools(ctx, {});
  assert.equal(registered.length, 7);
  dispose();
  assert.equal(registered.length, 0);
});

test('非法参数在注册层被拒绝且不触碰执行器', async () => {
  const { ctx } = fakeCtx();
  let called = false;
  registerLinuxTools(ctx, {
    executor: { run: async () => { called = true; return { ok: true }; } },
  });
  const result = await call(ctx, 'linux.exec').execute({});
  assert.equal(result.ok, false);
  assert.equal(result.code, 'invalid_args');
  assert.equal(called, false);
});

test('多余参数被拒绝', async () => {
  const { ctx } = fakeCtx();
  registerLinuxTools(ctx, { executor: { run: async () => ({ ok: true }) } });
  const result = await call(ctx, 'linux.exec').execute({ command: 'ls', sudo: true });
  assert.equal(result.code, 'invalid_args');
});

test('linux.read 拒绝越界客体路径', async () => {
  const { ctx } = fakeCtx();
  let hit = false;
  registerLinuxTools(ctx, { read: async () => { hit = true; return { ok: true }; } });
  const result = await call(ctx, 'linux.read').execute({ path: '/../etc/passwd' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'path_escapes_root');
  assert.equal(hit, false);
});

test('linux.write 拒绝 NUL 路径', async () => {
  const { ctx } = fakeCtx();
  registerLinuxTools(ctx, { write: async () => ({ ok: true }) });
  const result = await call(ctx, 'linux.write').execute({ path: '/a\u0000b', content: 'x' });
  assert.equal(result.code, 'path_nul_byte');
});

test('linux.exec 真实执行并返回 stdout', async () => {
  const { ctx } = fakeCtx();
  const executor = createExecutor({ launcher: ['/usr/bin/env'], rootfs: '/tmp/rootfs' });
  registerLinuxTools(ctx, { executor });
  const result = await call(ctx, 'linux.exec').execute({ command: 'printf reg-ok' });
  assert.equal(result.ok, true);
  assert.equal(result.stdout, 'reg-ok');
});

test('缺少对应依赖时返回 unavailable 而非崩溃', async () => {
  const { ctx } = fakeCtx();
  registerLinuxTools(ctx, {});
  const exec = await call(ctx, 'linux.exec').execute({ command: 'ls' });
  assert.equal(exec.code, 'unavailable');
  const read = await call(ctx, 'linux.read').execute({ path: '/etc/passwd' });
  assert.equal(read.code, 'unavailable');
});

test('linux.install 对包名做 shell 转义', async () => {
  const { ctx } = fakeCtx();
  let seen = '';
  registerLinuxTools(ctx, { executor: { run: async ({ command }) => { seen = command; return { ok: true }; } } });
  await call(ctx, 'linux.install').execute({ packages: ["it's"] });
  assert.ok(seen.includes(`'it'\\''s'`));
});

test('桌面启动明确返回未实现', async () => {
  const { ctx } = fakeCtx();
  registerLinuxTools(ctx, {});
  const result = await call(ctx, 'linux.desktop.start').execute({});
  assert.equal(result.code, 'not_implemented');
});
