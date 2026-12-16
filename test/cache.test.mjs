import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const posixOnly = {
  skip:
    process.platform === 'win32'
      ? 'fixture executables use a POSIX shell'
      : false,
};
const tinygoArch = os.arch() === 'x64' ? 'amd64' : os.arch();
const binaryenArch =
  os.arch() === 'x64'
    ? 'x86_64'
    : os.arch() === 'arm64' && os.platform() === 'linux'
      ? 'aarch64'
      : os.arch();

function writeExecutable(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), `#!/bin/sh\necho ${name}-fixture\n`, {
    mode: 0o755,
  });
}

function seed(tools, name, version, arch, bin, executable) {
  writeExecutable(path.join(tools, name, version, arch, ...bin), executable);
  fs.writeFileSync(path.join(tools, name, version, `${arch}.complete`), '');
}

// Runs the bundled action with every outgoing request recorded. Downloads are
// answered with a fixture archive, cache service calls with an error.
function run({ env = {}, seedTinyGo = true, seedBinaryen }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-tinygo-cache-'));
  try {
    const tools = path.join(root, 'tools');
    fs.mkdirSync(tools);
    if (seedTinyGo) {
      seed(tools, 'tinygo', '0.40.1', tinygoArch, ['tinygo', 'bin'], 'tinygo');
    }
    if (seedBinaryen) {
      seed(
        tools,
        'binaryen',
        seedBinaryen,
        binaryenArch,
        ['binaryen-version_116', 'bin'],
        'wasm-opt',
      );
    }
    const fixture = path.join(root, 'fixture');
    writeExecutable(
      path.join(fixture, 'binaryen-version_116', 'bin'),
      'wasm-opt',
    );
    const archive = path.join(root, 'binaryen.tar.gz');
    execFileSync('tar', ['czf', archive, '-C', fixture, '.']);
    const requests = path.join(root, 'requests');
    fs.writeFileSync(requests, '');
    for (const file of ['github-path', 'github-output']) {
      fs.writeFileSync(path.join(root, file), '');
    }
    const preload = path.join(root, 'transport.cjs');
    fs.writeFileSync(
      preload,
      `
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
function request(...args) {
  const callback = typeof args.at(-1) === 'function' ? args.pop() : undefined;
  const options = typeof args[0] === 'string' || args[0] instanceof URL ? new URL(args[0]) : args[0];
  const host = options.hostname || options.host;
  fs.appendFileSync(process.env.FIXTURE_REQUESTS, host + '\\n');
  const req = new EventEmitter();
  req.setTimeout = () => req;
  req.write = () => true;
  req.setHeader = () => {};
  req.destroy = () => {};
  req.end = () => queueMicrotask(() => {
    const download = host === 'github.com';
    const response = download
      ? fs.createReadStream(process.env.FIXTURE_ARCHIVE)
      : Readable.from([Buffer.from('{"code":"permission_denied","msg":"fixture"}')], { objectMode: false });
    response.statusCode = download ? 200 : 403;
    response.statusMessage = download ? 'OK' : 'Forbidden';
    response.headers = {};
    if (callback) callback(response);
    req.emit('response', response);
  });
  return req;
}
require('node:http').request = request;
require('node:https').request = request;
require('node:module').syncBuiltinESMExports();
`,
    );
    const bundle = fileURLToPath(new URL('../dist/index.js', import.meta.url));
    const result = spawnSync(process.execPath, ['--require', preload, bundle], {
      cwd: root,
      encoding: 'utf8',
      timeout: 60000,
      env: {
        PATH: process.env.PATH,
        RUNNER_TOOL_CACHE: tools,
        RUNNER_TEMP: root,
        GITHUB_PATH: path.join(root, 'github-path'),
        GITHUB_OUTPUT: path.join(root, 'github-output'),
        GITHUB_SERVER_URL: 'https://github.com',
        FIXTURE_ARCHIVE: archive,
        FIXTURE_REQUESTS: requests,
        'INPUT_TINYGO-VERSION': '0.40.1',
        'INPUT_INSTALL-BINARYEN': 'true',
        'INPUT_BINARYEN-VERSION': '116',
        INPUT_CACHE: 'true',
        ...env,
      },
    });
    return {
      status: result.status,
      log: result.stdout + result.stderr,
      hosts: fs.readFileSync(requests, 'utf8').split('\n').filter(Boolean),
      output: fs.readFileSync(path.join(root, 'github-output'), 'utf8'),
      completed: fs.existsSync(
        path.join(tools, 'binaryen', '116.0.0', `${binaryenArch}.complete`),
      ),
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const service = {
  ACTIONS_CACHE_SERVICE_V2: 'true',
  ACTIONS_RESULTS_URL: 'https://cache.invalid/',
  ACTIONS_RUNTIME_TOKEN: 'fixture',
};

test(
  'finds Binaryen, whose version is not semver, in the tool cache',
  posixOnly,
  () => {
    const result = run({ env: service, seedBinaryen: '116.0.0' });
    assert.equal(result.status, 0, result.log);
    assert.deepEqual(result.hosts, []);
    assert.match(result.log, /wasm-opt-fixture/);
  },
);

test(
  'stores Binaryen under a version that tool-cache can find',
  posixOnly,
  () => {
    const result = run({});
    assert.equal(result.status, 0, result.log);
    assert.deepEqual(result.hosts, ['github.com']);
    assert.ok(result.completed);
  },
);

test(
  'downloads without failing when the cache service is not available',
  posixOnly,
  () => {
    const result = run({});
    assert.equal(result.status, 0, result.log);
    assert.match(
      result.log,
      /GitHub Actions cache is not available, not caching binaryen 116\.0\.0/,
    );
    assert.doesNotMatch(result.log, /::(warning|error)::/);
  },
);

test(
  'asks the cache service before downloading and survives its errors',
  posixOnly,
  () => {
    const result = run({ env: service });
    assert.equal(result.status, 0, result.log);
    assert.equal(result.hosts[0], 'cache.invalid', result.log);
    assert.equal(result.hosts.filter((h) => h === 'github.com').length, 1);
    assert.match(result.log, /wasm-opt-fixture/);
    assert.match(result.output, /cache-hit[\s\S]*false/);
  },
);

test('makes no cache request when the cache input is false', posixOnly, () => {
  const result = run({ env: { ...service, INPUT_CACHE: 'false' } });
  assert.equal(result.status, 0, result.log);
  assert.deepEqual(result.hosts, ['github.com']);
});

test(
  'makes no cache request for tools already in the tool cache',
  posixOnly,
  () => {
    const result = run({
      env: { ...service, 'INPUT_INSTALL-BINARYEN': 'false' },
    });
    assert.equal(result.status, 0, result.log);
    assert.deepEqual(result.hosts, []);
  },
);
