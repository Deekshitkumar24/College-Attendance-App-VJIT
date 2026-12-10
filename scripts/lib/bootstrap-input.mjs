import readline from 'node:readline/promises';
import { stdin as defaultInput, stdout as defaultOutput } from 'node:process';

const ALLOWED_VALUE_FLAGS = new Set(['institutional-id', 'full-name', 'email', 'phone']);
const PROHIBITED_SECRET_FLAGS = new Set([
  'token',
  'bootstrap-token',
  'password',
  'pass',
  't',
  'p',
]);

export function parseBootstrapCliArgs(argv) {
  const result = {
    institutionalId: undefined,
    fullName: undefined,
    email: undefined,
    phone: undefined,
    tokenStdin: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      continue;
    }

    if (arg === '-t' || arg === '-p') {
      throw new Error(
        'Refused: secrets (--token / --password) are prohibited as command-line arguments. Use interactive hidden prompts or --token-stdin.',
      );
    }

    if (!arg.startsWith('--')) {
      throw new Error(`Unexpected positional argument "${arg}". Positional secret arguments are prohibited.`);
    }

    const eqIdx = arg.indexOf('=');
    const flagName = eqIdx > 0 ? arg.slice(2, eqIdx) : arg.slice(2);
    const inlineValue = eqIdx > 0 ? arg.slice(eqIdx + 1) : undefined;

    if (PROHIBITED_SECRET_FLAGS.has(flagName)) {
      throw new Error(
        'Refused: secrets (--token / --password) are prohibited as command-line arguments. Use interactive hidden prompts or --token-stdin.',
      );
    }

    if (flagName === 'token-stdin') {
      if (inlineValue !== undefined && inlineValue !== 'true') {
        throw new Error('--token-stdin does not accept a value; pipe "<token>\\n<password>\\n" on stdin.');
      }
      result.tokenStdin = true;
      continue;
    }

    if (!ALLOWED_VALUE_FLAGS.has(flagName)) {
      throw new Error(`Unknown CLI flag "--${flagName}".`);
    }

    let value = inlineValue;
    if (value === undefined) {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for "--${flagName}".`);
      }
      value = argv[i + 1];
      i += 1;
    }

    switch (flagName) {
      case 'institutional-id':
        result.institutionalId = value;
        break;
      case 'full-name':
        result.fullName = value;
        break;
      case 'email':
        result.email = value;
        break;
      case 'phone':
        result.phone = value;
        break;
    }
  }

  return result;
}

export function promptHiddenSecret(label, io = {}) {
  const input = io.input ?? defaultInput;
  const output = io.output ?? defaultOutput;

  return new Promise((resolve, reject) => {
    const hadRawMode = typeof input.setRawMode === 'function';
    const previousRawMode = Boolean(input.isRaw);
    let settled = false;
    let buffer = '';

    const cleanup = () => {
      input.off('data', onData);
      input.off('end', onEnd);
      input.off('error', onError);
      if (hadRawMode) {
        try {
          input.setRawMode(previousRawMode);
        } catch {
          // ignore restore error
        }
      }
      if (typeof input.pause === 'function') {
        input.pause();
      }
    };

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) {
        reject(err);
      } else {
        resolve(val);
      }
    };

    const onEnd = () => {
      output.write('\n');
      finish(new Error(`Unexpected end of input while reading "${label}".`));
    };

    const onError = (err) => {
      output.write('\n');
      finish(err);
    };

    const onData = (chunk) => {
      const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      for (const ch of text) {
        if (ch === '\u0003') {
          output.write('\n');
          finish(new Error('Bootstrap cancelled by operator.'));
          return;
        }
        if (ch === '\r' || ch === '\n') {
          output.write('\n');
          finish(null, buffer);
          return;
        }
        if (ch === '\b' || ch === '\u007f') {
          if (buffer.length > 0) {
            buffer = buffer.slice(0, -1);
          }
          continue;
        }
        buffer += ch;
      }
    };

    output.write(`${label}: `);
    if (hadRawMode) {
      input.setRawMode(true);
    }
    if (typeof input.resume === 'function') {
      input.resume();
    }
    input.on('data', onData);
    input.on('end', onEnd);
    input.on('error', onError);
  });
}

export function readTokenAndPasswordFromStdin(input) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const onData = (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
    };
    const onError = (err) => {
      cleanup();
      reject(err);
    };
    const onEnd = () => {
      cleanup();
      const raw = Buffer.concat(chunks).toString('utf8');
      const lines = raw.split(/\r?\n/);
      const token = (lines[0] ?? '').trim();
      const password = lines[1] ?? '';

      if (!token || !password) {
        reject(
          new Error(
            'In --token-stdin mode, stdin must provide "<bootstrap-token>\\n<password>\\n" as two lines.',
          ),
        );
        return;
      }
      resolve({ token, password });
    };

    const cleanup = () => {
      input.off('data', onData);
      input.off('end', onEnd);
      input.off('error', onError);
    };

    if (typeof input.resume === 'function') {
      input.resume();
    }
    input.on('data', onData);
    input.on('end', onEnd);
    input.on('error', onError);
  });
}

export async function collectBootstrapInputs({ args, input = defaultInput, output = defaultOutput }) {
  if (args.tokenStdin) {
    if (input.isTTY) {
      throw new Error(
        '--token-stdin is for non-interactive piped input; pipe "<token>\\n<password>\\n" or omit --token-stdin for hidden terminal prompts.',
      );
    }

    if (!args.institutionalId?.trim() || !args.fullName?.trim() || !args.email?.trim()) {
      throw new Error(
        'In --token-stdin mode, --institutional-id, --full-name, and --email must be supplied on the command line.',
      );
    }

    const { token, password } = await readTokenAndPasswordFromStdin(input);
    return {
      token,
      institutionalId: args.institutionalId.trim(),
      fullName: args.fullName.trim(),
      email: args.email.trim(),
      phone: (args.phone ?? '').trim(),
      password,
    };
  }

  if (!input.isTTY) {
    throw new Error(
      'Non-interactive stdin detected without --token-stdin. Pass --token-stdin with "<token>\\n<password>\\n" on stdin, or run in an interactive terminal for hidden prompts.',
    );
  }

  let institutionalId = args.institutionalId?.trim() || '';
  let fullName = args.fullName?.trim() || '';
  let email = args.email?.trim() || '';
  let phone = args.phone?.trim();

  if (!institutionalId || !fullName || !email || phone === undefined) {
    const rl = readline.createInterface({ input, output });
    try {
      const askText = async (current, label, fallback = '') => {
        if (current !== undefined && current !== '') {
          return current;
        }
        const answer = await rl.question(`${label}: `);
        return answer.trim() || fallback;
      };

      institutionalId = await askText(institutionalId, 'Main Admin Institutional ID (e.g. ADM-001)');
      fullName = await askText(fullName, 'Main Admin Full Name');
      email = await askText(email, 'Main Admin Email');
      phone = await askText(phone, 'Main Admin Phone (optional E.164, e.g. +919000000001)', '');
    } finally {
      rl.close();
    }
  }

  const token = (await promptHiddenSecret('One-time bootstrap token (hidden)', { input, output })).trim();
  const password = await promptHiddenSecret(
    'Password (min 10 chars, not common/breached, hidden)',
    { input, output },
  );

  return {
    token,
    institutionalId,
    fullName,
    email,
    phone: phone ?? '',
    password,
  };
}

