import * as dotenv from "dotenv";
import {
  ClobClient,
  AssetType,
  SignatureTypeV2,
  Side,
  OrderType,
} from "@polymarket/clob-client-v2";
import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygon } from "viem/chains";
import axios from "axios";

dotenv.config();

const CLOB = "https://clob.polymarket.com";

// Рынок: Will Exponent launch token by Dec 31, 2027?
// YES tokenId
const YES_TOKEN_ID =
  "56476529006139554346553499922042952374606736097127323956731919747829895092649";
const NO_TOKEN_ID =
  "75082957719242514250405792462818227018320435057230466155509347284583445507394";
const CONDITION_ID =
  "0x98d54453621129d07bfda4840fb6aa59f98fd90663e7fa5ab4541b7ed21da642";

async function buildClient() {
  const privateKey = process.env.POLYMARKET_PRIVATE_KEY!;
  const walletAddress = process.env.POLYMARKET_DEPOSIT_WALLET!;
  const apiKey = process.env.POLYMARKET_API_KEY!;
  const apiSecret = process.env.POLYMARKET_API_SECRET!;
  const apiPassphrase = process.env.POLYMARKET_API_PASSPHRASE!;

  const formattedKey = privateKey.startsWith("0x")
    ? privateKey
    : `0x${privateKey}`;

  const account = privateKeyToAccount(formattedKey as `0x${string}`);
  const signer = createWalletClient({
    account,
    chain: polygon,
    transport: http(),
  });

  return new ClobClient({
    host: CLOB,
    chain: 137,
    signer: signer as any,
    creds: {
      key: apiKey,
      secret: apiSecret,
      passphrase: apiPassphrase,
    },
    funderAddress: walletAddress,
    signatureType: 2, // POLY_GNOSIS_SAFE
  });
}

async function getOrderBook(tokenId: string) {
  const res = await axios.get(`${CLOB}/book`, {
    params: { token_id: tokenId },
  });
  return res.data;
}

function calcMid(bids: any[], asks: any[]): number {
  const bestBid = parseFloat(bids[0]?.price || "0");
  const bestAsk = parseFloat(asks[0]?.price || "1");
  return (bestBid + bestAsk) / 2;
}

function roundToTick(price: number, tick: number = 0.01): number {
  return Math.round(price / tick) * tick;
}

// Получить цену 2го ордера в книге (стратегия "не первый")
function getSecondOrderPrice(
  orders: any[],
  side: "bid" | "ask",
): number | null {
  if (orders.length < 2) return null;
  return parseFloat(orders[1].price); // индекс 1 = второй ордер
}

async function main() {
  const client = await buildClient();

  // === Шаг 1: Смотрим order book ===
  console.log("=== Order Book ===");
  const book = await getOrderBook(YES_TOKEN_ID);

  const bids = book.bids.sort(
    (a: any, b: any) => parseFloat(b.price) - parseFloat(a.price),
  );
  const asks = book.asks.sort(
    (a: any, b: any) => parseFloat(a.price) - parseFloat(b.price),
  );

  console.log("Топ 5 бидов (покупки):");
  bids.slice(0, 5).forEach((b: any, i: number) => {
    console.log(`  ${i + 1}. ${b.price} | размер: ${b.size}`);
  });

  console.log("Топ 5 асков (продажи):");
  asks.slice(0, 5).forEach((a: any, i: number) => {
    console.log(`  ${i + 1}. ${a.price} | размер: ${a.size}`);
  });

  const mid = calcMid(bids, asks);
  console.log(`\nMid point: ${mid.toFixed(4)}`);
  console.log(`Max Spread (rewards): ±4.5¢ = ±0.045`);
  console.log(`Min Size (rewards): 20 токенов`);

  // === Шаг 2: Считаем цены для наших ордеров ===
  // Стратегия: встать на 2ю позицию в книге

  // BUY YES: берём цену 2го бида
  let buyPrice = getSecondOrderPrice(bids, "bid");
  if (!buyPrice) {
    buyPrice = roundToTick(mid - 0.02);
  }

  // SELL YES: берём цену 2го аска
  let sellPrice = getSecondOrderPrice(asks, "ask");
  if (!sellPrice) {
    sellPrice = roundToTick(mid + 0.02);
  }

  // Проверяем что в диапазоне наград (±4.5¢ от mid)
  const maxSpread = 0.045;
  const buyInRange = Math.abs(mid - buyPrice) <= maxSpread;
  const sellInRange = Math.abs(sellPrice - mid) <= maxSpread;

  // === ВАРИАНТ А: считаем размер из баланса ===
  const MIN_REWARDS_SIZE = 20; // минимум для получения наград
  const BALANCE_RESERVE = 0.5; // оставляем 50 центов запаса

  // Получаем баланс
  let balanceUSDC = 0;
  try {
    const balanceRes = await client.getBalanceAllowance({
      asset_type: AssetType.COLLATERAL,
    });
    balanceUSDC = parseFloat(balanceRes.balance) / 1_000_000;
    console.log(`\n💰 Баланс: $${balanceUSDC.toFixed(2)} USDC`);
  } catch (err: any) {
    console.error("❌ Не удалось получить баланс:", err.message);
    process.exit(1);
  }

  // Считаем максимальный размер который можем купить
  const availableBalance = balanceUSDC - BALANCE_RESERVE;
  const maxAffordableSize = Math.floor(availableBalance / buyPrice);

  console.log(`  Доступно для торговли: $${availableBalance.toFixed(2)}`);
  console.log(`  Макс. токенов по цене ${buyPrice}: ${maxAffordableSize}`);
  console.log(`  Мин. размер для наград: ${MIN_REWARDS_SIZE}`);

  // Проверка: хватает ли на минимальный размер
  if (maxAffordableSize < MIN_REWARDS_SIZE) {
    console.error(`\n❌ Недостаточно баланса!`);
    console.error(
      `   Нужно минимум: $${(MIN_REWARDS_SIZE * buyPrice + BALANCE_RESERVE).toFixed(2)}`,
    );
    console.error(`   Есть сейчас:   $${balanceUSDC.toFixed(2)}`);
    console.error(
      `   Не хватает:    $${(MIN_REWARDS_SIZE * buyPrice + BALANCE_RESERVE - balanceUSDC).toFixed(2)}`,
    );

    const DRY_RUN_CHECK = process.env.DRY_RUN !== "false";
    if (!DRY_RUN_CHECK) {
      console.error("Пополни баланс и попробуй снова.");
      process.exit(1);
    }
  }

  // Берём минимум из: что можем купить vs что хотим
  const orderSize = Math.min(maxAffordableSize, MIN_REWARDS_SIZE);
  const actualCost = orderSize * buyPrice;

  console.log(`\nНаши цены:`);
  console.log(
    `  BUY  YES @ ${buyPrice} | в диапазоне наград: ${buyInRange ? "✅" : "❌"}`,
  );
  console.log(
    `  SELL YES @ ${sellPrice} | в диапазоне наград: ${sellInRange ? "✅" : "❌"}`,
  );
  console.log(`  Размер: ${orderSize} токенов`);
  console.log(`  Стоимость BUY: ~$${actualCost.toFixed(2)}`);
  console.log(`  Баланс после BUY: ~$${(balanceUSDC - actualCost).toFixed(2)}`);
  console.log(
    `  Для наград нужно >= ${MIN_REWARDS_SIZE} токенов: ${orderSize >= MIN_REWARDS_SIZE ? "✅" : "❌ МЕНЬШЕ МИНИМУМА — наград не будет"}`,
  );

  // === Шаг 3: DRY RUN проверка ===
  const DRY_RUN = process.env.DRY_RUN !== "false";

  if (DRY_RUN) {
    console.log("\n⚠️  DRY_RUN=true — ордера НЕ размещаются");
    console.log("Чтобы разместить реальный ордер: DRY_RUN=false в .env");
    return;
  }

  // === Шаг 4: Размещаем BUY ордер ===
  console.log("\n=== Размещаем BUY ордер ===");
  try {
    const buyOrder = await client.createAndPostOrder(
      {
        tokenID: YES_TOKEN_ID,
        price: buyPrice,
        side: Side.BUY,
        size: orderSize,
      },
      undefined,
      OrderType.GTC,
    );

    console.log("✅ BUY ордер размещён!");
    console.log("  Order ID:", buyOrder.orderID);
    console.log("  Статус:", buyOrder.status);
    console.log("  Полный ответ:", JSON.stringify(buyOrder, null, 2));

    // === Шаг 5: Проверяем ордер в книге ===
    await new Promise((r) => setTimeout(r, 2000)); // ждём 2 сек

    const openOrders = await client.getOpenOrders();
    console.log("\n✅ Открытых ордеров после размещения:", openOrders.length);

    // === Шаг 6: Отменяем тестовый ордер ===
    console.log("\n=== Отменяем тестовый ордер ===");
    const cancelRes = await client.cancelOrder({ orderID: buyOrder.orderID });
    console.log("✅ Ордер отменён:", JSON.stringify(cancelRes, null, 2));
  } catch (err: any) {
    console.error("❌ Ошибка размещения:", err.message);
    if (err.response) {
      console.error("Статус:", err.response.status);
      console.error("Данные:", JSON.stringify(err.response.data, null, 2));
    }
  }
}

main();
