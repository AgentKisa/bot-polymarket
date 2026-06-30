/**
 * Безопасный интеграционный тест основного кода (src/).
 * 
 * ⚠️ НЕ размещает и НЕ отменяет ордера — только читает данные.
 * Проверяет что все модули src/ корректно работают с API.
 */
import * as dotenv from 'dotenv';
dotenv.config();

// Импортируем из ОСНОВНОГО кода (src/), а НЕ из SDK напрямую
import { ClobClient } from '../src/api/clobClient';
import { GammaClient } from '../src/api/gammaClient';
import { config } from '../src/config';
import { roundToTick, calculateOrderPrice, dollarsToSize, formatCents, formatDollars, clampPrice } from '../src/utils/math';

// Тестовый рынок (Will Exponent launch token by Dec 31, 2027?)
const TEST_CONDITION_ID = '0x98d54453621129d07bfda4840fb6aa59f98fd90663e7fa5ab4541b7ed21da642';
const TEST_YES_TOKEN = '56476529006139554346553499922042952374606736097127323956731919747829895092649';

let passed = 0;
let failed = 0;
const errors: string[] = [];

function ok(name: string, detail?: string) {
  passed++;
  console.log(`  ✅ ${name}${detail ? ` — ${detail}` : ''}`);
}

function fail(name: string, error: string) {
  failed++;
  errors.push(`${name}: ${error}`);
  console.log(`  ❌ ${name} — ${error}`);
}

async function main() {
  console.log('==============================================');
  console.log('  🧪 Интеграционный тест основного кода (src/)');
  console.log('  ⚠️  Только чтение — ордера НЕ размещаются');
  console.log('==============================================\n');

  // ============================================
  // 1. Config
  // ============================================
  console.log('📋 1. Проверка config.ts');
  try {
    if (!config.polymarket.privateKey) throw new Error('privateKey пустой');
    if (!config.polymarket.privateKey.startsWith('0x')) throw new Error('privateKey не начинается с 0x');
    ok('privateKey', `${config.polymarket.privateKey.slice(0, 6)}...${config.polymarket.privateKey.slice(-4)}`);
  } catch (e: any) { fail('privateKey', e.message); }

  try {
    if (!config.polymarket.depositWallet) throw new Error('depositWallet пустой');
    ok('depositWallet', config.polymarket.depositWallet);
  } catch (e: any) { fail('depositWallet', e.message); }

  try {
    if (typeof config.polymarket.signatureType !== 'number') throw new Error('signatureType не число');
    ok('signatureType', `${config.polymarket.signatureType} (${config.polymarket.signatureType === 2 ? 'POLY_GNOSIS_SAFE' : config.polymarket.signatureType === 0 ? 'EOA' : 'POLY_PROXY'})`);
  } catch (e: any) { fail('signatureType', e.message); }

  try {
    if (!config.telegram.botToken) throw new Error('botToken пустой');
    ok('telegram.botToken', `${config.telegram.botToken.slice(0, 10)}...`);
  } catch (e: any) { fail('telegram.botToken', e.message); }

  try {
    if (!config.telegram.chatId) throw new Error('chatId пустой');
    ok('telegram.chatId', config.telegram.chatId);
  } catch (e: any) { fail('telegram.chatId', e.message); }

  // ============================================
  // 2. ClobClient init (uses .env API keys)
  // ============================================
  console.log('\n📋 2. Проверка ClobClient (src/api/clobClient.ts)');

  const clobClient = new ClobClient(
    config.polymarket.clobHost,
    config.polymarket.chainId,
    config.polymarket.privateKey,
    config.polymarket.depositWallet
  );

  try {
    await clobClient.init();
    ok('ClobClient.init()', 'Инициализирован из .env ключей');
  } catch (e: any) {
    fail('ClobClient.init()', e.message);
    console.log('\n🛑 Без инициализации клиента дальнейшие тесты невозможны');
    printSummary();
    return;
  }

  // 2a. getOrderBook
  try {
    const book = await clobClient.getOrderBook(TEST_YES_TOKEN);
    if (!book.bids || !book.asks) throw new Error('Нет bids/asks');
    if (book.bids.length === 0) throw new Error('bids пустой');
    if (book.asks.length === 0) throw new Error('asks пустой');
    if (book.bestBid <= 0 || book.bestBid >= 1) throw new Error(`bestBid=${book.bestBid} вне [0,1]`);
    if (book.bestAsk <= 0 || book.bestAsk >= 1) throw new Error(`bestAsk=${book.bestAsk} вне [0,1]`);
    if (book.mid <= 0 || book.mid >= 1) throw new Error(`mid=${book.mid} вне [0,1]`);
    ok('getOrderBook()', `mid=${formatCents(book.mid)}, bids=${book.bids.length}, asks=${book.asks.length}`);
  } catch (e: any) { fail('getOrderBook()', e.message); }

  // 2b. getMidpoint
  try {
    const mid = await clobClient.getMidpoint(TEST_YES_TOKEN);
    if (mid <= 0 || mid >= 1) throw new Error(`mid=${mid} вне [0,1]`);
    ok('getMidpoint()', `${formatCents(mid)}`);
  } catch (e: any) { fail('getMidpoint()', e.message); }

  // 2c. getBalanceAllowance
  try {
    const bal = await clobClient.getBalanceAllowance();
    if (typeof bal.balance !== 'number') throw new Error('balance не число');
    if (bal.balance < 0) throw new Error(`balance=${bal.balance} < 0`);
    ok('getBalanceAllowance()', `${formatDollars(bal.balance)} USDC`);
  } catch (e: any) { fail('getBalanceAllowance()', e.message); }

  // 2d. getOpenOrders
  try {
    const orders = await clobClient.getOpenOrders();
    if (!Array.isArray(orders)) throw new Error('Не массив');
    ok('getOpenOrders()', `${orders.length} ордеров`);
  } catch (e: any) { fail('getOpenOrders()', e.message); }

  // 2e. getTrades
  try {
    const trades = await clobClient.getTrades();
    if (!Array.isArray(trades)) throw new Error('Не массив');
    ok('getTrades()', `${trades.length} трейдов`);
  } catch (e: any) { fail('getTrades()', e.message); }

  // ============================================
  // 3. GammaClient (src/api/gammaClient.ts)
  // ============================================
  console.log('\n📋 3. Проверка GammaClient (src/api/gammaClient.ts)');

  const gammaClient = new GammaClient(config.polymarket.gammaHost);

  try {
    const market = await gammaClient.getMarketByConditionId(TEST_CONDITION_ID);
    if (!market) throw new Error('Рынок не найден');
    if (!market.conditionId) throw new Error('conditionId пустой');
    ok('getMarketByConditionId()', `"${market.question?.slice(0, 50)}..."`);
  } catch (e: any) { fail('getMarketByConditionId()', e.message); }

  try {
    const market = await gammaClient.getMarketByConditionId(TEST_CONDITION_ID);
    if (!market) throw new Error('Рынок не найден');
    const parsed = gammaClient.parseMarket(market);
    if (!parsed.tokenIdYes) throw new Error('tokenIdYes пустой');
    if (!parsed.tokenIdNo) throw new Error('tokenIdNo пустой');
    if (parsed.yesPrice <= 0 || parsed.yesPrice >= 1) throw new Error(`yesPrice=${parsed.yesPrice} вне [0,1]`);
    ok('parseMarket()', `YES=${formatCents(parsed.yesPrice)}, rewards=${parsed.rewardsRate}/день, minSize=${parsed.rewardsMinSize}`);
  } catch (e: any) { fail('parseMarket()', e.message); }

  // ============================================
  // 4. math.ts utilities
  // ============================================
  console.log('\n📋 4. Проверка math.ts (src/utils/math.ts)');

  try {
    if (roundToTick(0.625) !== 0.63) throw new Error(`roundToTick(0.625) = ${roundToTick(0.625)}, ожидали 0.63`);
    if (roundToTick(0.624) !== 0.62) throw new Error(`roundToTick(0.624) = ${roundToTick(0.624)}, ожидали 0.62`);
    ok('roundToTick()', '0.625→0.63, 0.624→0.62');
  } catch (e: any) { fail('roundToTick()', e.message); }

  try {
    if (clampPrice(1.5) !== 0.99) throw new Error(`clampPrice(1.5) = ${clampPrice(1.5)}`);
    if (clampPrice(-0.5) !== 0.01) throw new Error(`clampPrice(-0.5) = ${clampPrice(-0.5)}`);
    ok('clampPrice()', '1.5→0.99, -0.5→0.01');
  } catch (e: any) { fail('clampPrice()', e.message); }

  try {
    if (dollarsToSize(10, 0.5) !== 20) throw new Error(`dollarsToSize(10, 0.5) = ${dollarsToSize(10, 0.5)}`);
    if (dollarsToSize(10, 0.6) !== 16) throw new Error(`dollarsToSize(10, 0.6) = ${dollarsToSize(10, 0.6)}`);
    ok('dollarsToSize()', '$10@0.5=20 токенов, $10@0.6=16 токенов');
  } catch (e: any) { fail('dollarsToSize()', e.message); }

  // 4d. calculateOrderPrice — вычисление цены по книге ордеров
  try {
    const mockBids = [
      { price: 0.62, size: 100 },
      { price: 0.61, size: 200 },
      { price: 0.60, size: 150 },
    ];
    const mockAsks = [
      { price: 0.63, size: 100 },
      { price: 0.64, size: 200 },
      { price: 0.65, size: 150 },
    ];
    const mid = 0.625;
    const maxSpread = 0.045;

    // targetPosition=1 means 2nd order (0-indexed)
    const buyPrice = calculateOrderPrice('buy', mockBids, mid, maxSpread, 1, 0);
    const sellPrice = calculateOrderPrice('sell', mockAsks, mid, maxSpread, 1, 0);

    if (buyPrice !== 0.61) throw new Error(`buyPrice=${buyPrice}, ожидали 0.61`);
    if (sellPrice !== 0.64) throw new Error(`sellPrice=${sellPrice}, ожидали 0.64`);
    ok('calculateOrderPrice()', `buy=61¢ (2й бид), sell=64¢ (2й аск)`);
  } catch (e: any) { fail('calculateOrderPrice()', e.message); }

  // ============================================
  // 5. Симуляция полного цикла (без ордеров)
  // ============================================
  console.log('\n📋 5. Симуляция полного цикла маркет-мейкинга (DRY RUN)');

  try {
    // 1. Получить рынок через Gamma
    const market = await gammaClient.getMarketByConditionId(TEST_CONDITION_ID);
    if (!market) throw new Error('Рынок не найден');
    const parsed = gammaClient.parseMarket(market);

    // 2. Получить order book через ClobClient
    const tokenId = parsed.tokenIdYes;
    const book = await clobClient.getOrderBook(tokenId);
    const mid = roundToTick(book.mid);

    // 3. Рассчитать цены
    const targetPosition = config.risk.orderBookPosition - 1;
    const buyPrice = calculateOrderPrice('buy', book.bids, mid, parsed.rewardsMaxSpread || 0.045, targetPosition, 0);
    const sellPrice = calculateOrderPrice('sell', book.asks, mid, parsed.rewardsMaxSpread || 0.045, targetPosition, 0);

    // 4. Рассчитать размеры
    const amountPerSide = 10; // $10 на сторону
    const buySize = dollarsToSize(amountPerSide, buyPrice);
    const sellSize = dollarsToSize(amountPerSide, sellPrice);

    // 5. Проверить баланс
    const bal = await clobClient.getBalanceAllowance();

    // 6. Валидация
    const spread = sellPrice - buyPrice;
    const inRewardRange = spread <= (parsed.rewardsMaxSpread || 0.045) * 2;
    const hasBalance = bal.balance >= amountPerSide;
    const meetsMinSize = buySize >= (parsed.rewardsMinSize || 5);

    console.log(`  📊 Рынок: ${parsed.question?.slice(0, 60)}...`);
    console.log(`  💰 Баланс: ${formatDollars(bal.balance)}`);
    console.log(`  📈 Mid: ${formatCents(mid)}`);
    console.log(`  🟢 BUY  @ ${formatCents(buyPrice)} × ${buySize} = ${formatDollars(buySize * buyPrice)}`);
    console.log(`  🔴 SELL @ ${formatCents(sellPrice)} × ${sellSize} = ${formatDollars(sellSize * sellPrice)}`);
    console.log(`  📏 Спред: ${formatCents(spread)} | В диапазоне наград: ${inRewardRange ? '✅' : '❌'}`);
    console.log(`  💰 Баланс достаточен: ${hasBalance ? '✅' : '❌'}`);
    console.log(`  📐 Мин. размер наград: ${meetsMinSize ? '✅' : '❌'} (${buySize} >= ${parsed.rewardsMinSize || 5})`);
    console.log(`  ⚠️  ОРДЕРА НЕ РАЗМЕЩЕНЫ (DRY RUN)`);

    if (buyPrice < sellPrice && buyPrice > 0 && sellPrice < 1) {
      ok('Полный цикл', 'Все расчёты корректны');
    } else {
      fail('Полный цикл', `Некорректные цены: buy=${buyPrice}, sell=${sellPrice}`);
    }
  } catch (e: any) {
    fail('Полный цикл', e.message);
  }

  // ============================================
  // Итоги
  // ============================================
  printSummary();
}

function printSummary() {
  console.log('\n==============================================');
  console.log(`  📊 ИТОГО: ${passed} ✅ прошло, ${failed} ❌ ошибок`);
  if (errors.length > 0) {
    console.log('\n  Ошибки:');
    errors.forEach(e => console.log(`    ❌ ${e}`));
  }
  console.log('==============================================');
  process.exit(failed > 0 ? 1 : 0);
}

main();
