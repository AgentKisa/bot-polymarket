const { createPublicClient, http } = require('viem');
const { polygon } = require('viem/chains');
const c = createPublicClient({ chain: polygon, transport: http() });
c.getCode({ address: '0xC44d87Dc4c8d3f416deB0c41F77F747E4EB11a25' }).then(code => {
  console.log('Has code:', !!code && code !== '0x');
  console.log('Code length:', code ? code.length : 0);
  process.exit(0);
}).catch(e => { console.error(e.message); process.exit(1); });
