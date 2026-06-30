import fs from 'fs';
import path from 'path';

const clientJsPath = path.join(__dirname, '..', 'node_modules', '@polymarket', 'clob-client-v2', 'dist', 'client.js');
let content = fs.readFileSync(clientJsPath, 'utf8');

// Patch createApiKey
content = content.replace(
  /const headers = await createL1Headers\(this\.signer, this\.chainId, nonce, this\.useServerTime \? await this\.getServerTime\(\) : void 0\);/g,
  'const headers = await createL1Headers(this.signer, this.chainId, nonce, this.useServerTime ? await this.getServerTime() : void 0, this.funderAddress);'
);

fs.writeFileSync(clientJsPath, content, 'utf8');
console.log('Patched client.js!');
