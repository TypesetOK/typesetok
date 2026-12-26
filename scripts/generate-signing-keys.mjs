// Local Ed25519 signing key generator & artifact signer for TypesetOK updates.
// Keys are stored outside the repository by default (%USERPROFILE%\.typesetok-signing)
// and must never be committed to Git.
//
// Usage:
//   node scripts/generate-signing-keys.mjs [--out-dir <dir>]
//   node scripts/generate-signing-keys.mjs --sign <file1> [file2 ...] [--key <priv.pem>]
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const defaultKeyDir = path.join(os.homedir(), '.typesetok-signing');

function getArgValue(flag) {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return null;
  return args[idx + 1];
}

function getSignTargets() {
  const idx = args.indexOf('--sign');
  if (idx === -1) return [];
  const targets = [];
  for (let i = idx + 1; i < args.length; i++) {
    if (args[i].startsWith('--')) break;
    targets.push(args[i]);
  }
  return targets;
}

const signTargets = getSignTargets();

if (signTargets.length > 0) {
  const keyPath = getArgValue('--key') || path.join(defaultKeyDir, 'ed25519_private.pem');
  if (!fs.existsSync(keyPath)) {
    console.error(`[SIGN] Private key not found: ${keyPath}`);
    console.error('[SIGN] Generate one first with: node scripts/generate-signing-keys.mjs');
    process.exit(1);
  }
  const privKey = crypto.createPrivateKey(fs.readFileSync(keyPath, 'utf8'));
  for (const target of signTargets) {
    if (!fs.existsSync(target)) {
      console.error(`[SIGN] File not found: ${target}`);
      process.exit(1);
    }
    const data = fs.readFileSync(target);
    const sig = crypto.sign(null, data, privKey);
    const sigPath = `${target}.sig`;
    fs.writeFileSync(sigPath, sig.toString('hex'), 'utf8');
    console.log(`[SIGN] Wrote ${sigPath} (${sig.length} bytes, hex)`);
  }
  process.exit(0);
}

const outDir = getArgValue('--out-dir') || defaultKeyDir;
const privPath = path.join(outDir, 'ed25519_private.pem');
const pubHexPath = path.join(outDir, 'ed25519_public.hex');

fs.mkdirSync(outDir, { recursive: true });
if (fs.existsSync(privPath) || fs.existsSync(pubHexPath)) {
  console.error(`[SIGN] Refusing to overwrite existing keys in ${outDir}`);
  console.error(`[SIGN] Public key: ${pubHexPath}`);
  process.exit(1);
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const pubDer = publicKey.export({ type: 'spki', format: 'der' });
// Ed25519 SPKI DER ends with the raw 32-byte public key.
const pubRaw = pubDer.subarray(pubDer.length - 32);
const pubHex = pubRaw.toString('hex');

fs.writeFileSync(privPath, privPem, { encoding: 'utf8', mode: 0o600 });
fs.writeFileSync(pubHexPath, pubHex, 'utf8');

console.log(`[SIGN] Generated Ed25519 keypair in: ${outDir}`);
console.log(`[SIGN] Private key (KEEP SECRET, NEVER COMMIT): ${privPath}`);
console.log(`[SIGN] Public key (64-char hex): ${pubHex}`);
console.log('[SIGN] Configure GitHub secrets for release signing:');
console.log(`  gh secret set TOK_UPDATER_PUBKEY --body "${pubHex}"`);
console.log(`  gh secret set TOK_UPDATER_PRIVKEY < "${privPath}"`);
