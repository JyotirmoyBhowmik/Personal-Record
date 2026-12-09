#!/usr/bin/env node
/**
 * Local password hash generator for SITE_PASSWORD_HASH and ADMIN_PASSWORD_HASH.
 * Usage:
 *   npm run hash-password
 *   # or pipe from stdin:
 *   printf '%s' 'my-strong-password' | npm run hash-password
 */
import crypto from 'node:crypto';
import readline from 'node:readline';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

function hashPasswordSync(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 256) {
    throw new Error('Password must be between 8 and 256 characters.');
  }
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

function promptHidden(promptText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    const origWrite = rl._writeToOutput;
    rl._writeToOutput = function writeMasked(str) {
      if (rl.stdoutMuted) {
        if (str.includes('\n') || str.includes('\r')) {
          rl.output.write('\n');
        }
      } else {
        origWrite.call(this, str);
      }
    };
    rl.stdoutMuted = false;
    rl.question(promptText, (answer) => {
      rl.close();
      resolve(answer);
    });
    rl.stdoutMuted = true;
  });
}

async function main() {
  if (!process.stdin.isTTY) {
    let data = '';
    for await (const chunk of process.stdin) {
      data += chunk.toString('utf8');
    }
    const password = data.replace(/[\r\n]+$/, '');
    process.stdout.write(`${hashPasswordSync(password)}\n`);
    return;
  }

  const first = await promptHidden('Enter password (min 8 chars, hidden): ');
  const second = await promptHidden('Confirm password (hidden): ');
  if (first !== second) {
    console.error('Passwords do not match.');
    process.exit(1);
  }
  const hash = hashPasswordSync(first);
  console.log('\nGenerated scrypt hash (paste into Vercel Environment Variables as SITE_PASSWORD_HASH or ADMIN_PASSWORD_HASH):');
  console.log(hash);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : 'Failed to hash password.');
  process.exit(1);
});
