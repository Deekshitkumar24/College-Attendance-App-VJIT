import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import {
  collectBootstrapInputs,
  parseBootstrapCliArgs,
  promptHiddenSecret,
} from './lib/bootstrap-input.mjs';

function makeMockTtyInput() {
  const stream = new PassThrough();
  const rawCalls = [];
  stream.isTTY = true;
  stream.isRaw = false;
  stream.setRawMode = (flag) => {
    rawCalls.push(flag);
    stream.isRaw = flag;
    return stream;
  };
  return { stream, rawCalls };
}

function captureOutput() {
  const chunks = [];
  const stream = new PassThrough();
  stream.on('data', (chunk) => chunks.push(chunk.toString('utf8')));
  return {
    stream,
    getText: () => chunks.join(''),
  };
}

await test('parseBootstrapCliArgs accepts metadata flags and --token-stdin', () => {
  const parsed = parseBootstrapCliArgs([
    '--institutional-id',
    'ADM-001',
    '--full-name=Main Admin',
    '--email',
    'admin@attendpro.local',
    '--phone',
    '+919000000001',
    '--token-stdin',
  ]);
  assert.deepEqual(parsed, {
    institutionalId: 'ADM-001',
    fullName: 'Main Admin',
    email: 'admin@attendpro.local',
    phone: '+919000000001',
    tokenStdin: true,
  });
});

await test('parseBootstrapCliArgs rejects bootstrap token and password CLI arguments without echoing values', () => {
  const forbiddenCases = [
    ['--token', 'super-secret-bootstrap-token'],
    ['--token=super-secret-bootstrap-token'],
    ['--bootstrap-token', 'super-secret-bootstrap-token'],
    ['-t', 'super-secret-bootstrap-token'],
    ['--password', 'UltraSecretPassword!123'],
    ['--password=UltraSecretPassword!123'],
    ['--pass', 'UltraSecretPassword!123'],
    ['-p', 'UltraSecretPassword!123'],
    ['positional-secret'],
    ['FAKE_POSITIONAL_SECRET_TOKEN_987654'],
  ];

  for (const argv of forbiddenCases) {
    let caught = null;
    try {
      parseBootstrapCliArgs(argv);
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof Error, `Expected CLI rejection for ${argv.join(' ')}`);
    assert.doesNotMatch(
      caught.message,
      /super-secret-bootstrap-token|UltraSecretPassword!123|positional-secret|FAKE_POSITIONAL_SECRET_TOKEN_987654/,
    );
  }
});

await test('parseBootstrapCliArgs rejects positional secret without exposing it in the error message', () => {
  const fakeSecret = 'POS_SECRET_SHOULD_NEVER_LEAK_424242';
  let caught = null;
  try {
    parseBootstrapCliArgs([
      '--institutional-id',
      'ADM-001',
      fakeSecret,
    ]);
  } catch (err) {
    caught = err;
  }
  assert.ok(caught instanceof Error);
  assert.equal(caught.message, 'Unexpected positional argument. Positional arguments are prohibited.');
  assert.equal(caught.message.includes(fakeSecret), false);
});

await test('promptHiddenSecret masks/hides secret keystrokes, handles backspace & paste, and restores raw mode', async () => {
  const { stream: input, rawCalls } = makeMockTtyInput();
  const output = captureOutput();

  const secretPromise = promptHiddenSecret('Password', { input, output: output.stream });

  // Simulate pasted prefix, extra char, backspace, remaining chars, Enter
  input.write('SecrX');
  input.write('\u007f');
  input.write('et!Pass2026\r');

  const entered = await secretPromise;
  assert.equal(entered, 'Secret!Pass2026');
  assert.deepEqual(rawCalls, [true, false]);

  const echoed = output.getText();
  assert.equal(echoed, 'Password: \n');
  assert.doesNotMatch(echoed, /Secret!Pass2026|SecrX|2026/);
});

await test('promptHiddenSecret handles Ctrl+C cancellation cleanly without echoing secret bytes and restores raw mode', async () => {
  const { stream: input, rawCalls } = makeMockTtyInput();
  const output = captureOutput();

  const cancelPromise = promptHiddenSecret('One-time bootstrap token (hidden)', {
    input,
    output: output.stream,
  });

  input.write('PartialSecretValue999');
  input.write('\u0003');

  await assert.rejects(cancelPromise, /cancelled/i);
  assert.deepEqual(rawCalls, [true, false]);

  const echoed = output.getText();
  assert.equal(echoed, 'One-time bootstrap token (hidden): \n');
  assert.doesNotMatch(echoed, /PartialSecretValue999/);
});

await test('collectBootstrapInputs reads token and password via --token-stdin without echoing secrets', async () => {
  const stdin = new PassThrough();
  stdin.isTTY = false;
  const output = captureOutput();

  const args = parseBootstrapCliArgs([
    '--institutional-id',
    'ADM-001',
    '--full-name',
    'Main Admin',
    '--email',
    'admin@attendpro.local',
    '--token-stdin',
  ]);

  const collectPromise = collectBootstrapInputs({ args, input: stdin, output: output.stream });
  stdin.end('deadbeef01234567\nMyS3cureBootstrap!2026\n');

  const collected = await collectPromise;
  assert.equal(collected.token, 'deadbeef01234567');
  assert.equal(collected.password, 'MyS3cureBootstrap!2026');
  assert.equal(collected.institutionalId, 'ADM-001');
  assert.equal(output.getText(), '');
});

await test('collectBootstrapInputs refuses non-TTY stdin when --token-stdin is omitted', async () => {
  const stdin = new PassThrough();
  stdin.isTTY = false;
  const output = captureOutput();
  const args = parseBootstrapCliArgs([
    '--institutional-id',
    'ADM-001',
    '--full-name',
    'Main Admin',
    '--email',
    'admin@attendpro.local',
  ]);

  await assert.rejects(
    collectBootstrapInputs({ args, input: stdin, output: output.stream }),
    /--token-stdin/,
  );
});

await test('collectBootstrapInputs interactive TTY prompts metadata normally and hides token/password', async () => {
  const { stream: input } = makeMockTtyInput();
  const output = captureOutput();
  const args = parseBootstrapCliArgs([
    '--institutional-id',
    'ADM-001',
    '--full-name',
    'Main Admin',
    '--email',
    'admin@attendpro.local',
    '--phone',
    '',
  ]);

  const promise = collectBootstrapInputs({ args, input, output: output.stream });
  await new Promise((r) => setTimeout(r, 10));
  input.write('HiddenBootstrapTokenValue\n');
  await new Promise((r) => setTimeout(r, 10));
  input.write('HiddenStrongPass!2026\n');

  const result = await promise;
  assert.equal(result.token, 'HiddenBootstrapTokenValue');
  assert.equal(result.password, 'HiddenStrongPass!2026');

  const terminalOutput = output.getText();
  assert.match(terminalOutput, /One-time bootstrap token \(hidden\):/);
  assert.match(terminalOutput, /Password .*hidden\):/);
  assert.doesNotMatch(terminalOutput, /HiddenBootstrapTokenValue|HiddenStrongPass!2026/);
});

console.log('[bootstrap-input:test] PASSED — hidden terminal prompts, --token-stdin, and CLI secret rejection verified.');

