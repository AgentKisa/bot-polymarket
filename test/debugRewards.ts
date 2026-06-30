import axios from 'axios';

async function main() {
  // Condition IDs from the Curvance markets
  const conditionIds = [
    { name: 'June 30, 2026', id: '0xf88c97756d456662b6dfaf6564af7c2f5811769ecc08ef9661e5ab86dc8fbddc' },
    { name: 'Dec 31, 2026', id: '0xe17ec48f01f4196c66a49641bb57d83016f9f7427fe3974afa402bb4c2f27fc7' },
    { name: 'June 30, 2027', id: '0xebcf674ad75e775c4ed8e51afe5911b5fac967db19b0dac8fe761d8b1d62637a' },
  ];

  // 1. Try the CLOB rewards endpoint (the correct one per docs)
  console.log('=== CLOB /rewards/markets/current ===\n');
  
  let cursor = '';
  let found = 0;
  
  do {
    const params: any = {};
    if (cursor) params.next_cursor = cursor;
    
    const resp = await axios.get('https://clob.polymarket.com/rewards/markets/current', { params });
    const body = resp.data;
    
    cursor = body.next_cursor;
    
    for (const entry of body.data || []) {
      const match = conditionIds.find(c => c.id === entry.condition_id);
      if (match) {
        found++;
        console.log(`Market: ${match.name}`);
        console.log(`  condition_id:       ${entry.condition_id}`);
        console.log(`  total_daily_rate:   ${entry.total_daily_rate}`);
        console.log(`  native_daily_rate:  ${entry.native_daily_rate}`);
        console.log(`  sponsored_daily_rate: ${entry.sponsored_daily_rate}`);
        console.log(`  sponsors_count:     ${entry.sponsors_count}`);
        console.log(`  rewards_min_size:   ${entry.rewards_min_size}`);
        console.log(`  rewards_max_spread: ${entry.rewards_max_spread}`);
        console.log(`  rewards_config:     ${JSON.stringify(entry.rewards_config)}`);
        console.log('');
      }
    }
    
    if (found >= conditionIds.length) break;
    
  } while (cursor && cursor !== 'LTE=');
  
  if (found === 0) {
    console.log('None of the target markets found in CLOB rewards endpoint.');
  }
  
  // 2. Also try /rewards/markets/{conditionId} for specific market
  console.log('\n=== CLOB /rewards/markets/{conditionId} ===\n');
  for (const c of conditionIds) {
    try {
      const resp = await axios.get(`https://clob.polymarket.com/rewards/markets/${c.id}`);
      console.log(`Market: ${c.name}`);
      console.log(`  Response: ${JSON.stringify(resp.data)}`);
      console.log('');
    } catch (e: any) {
      console.log(`Market: ${c.name} -> Error: ${e.response?.status} ${e.message}`);
    }
  }
}

main().catch(console.error);
