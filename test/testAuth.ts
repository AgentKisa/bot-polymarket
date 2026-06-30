import * as dotenv from "dotenv";
import { ClobClient, AssetType, SignatureTypeV2 } from "@polymarket/clob-client-v2";
import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygon } from "viem/chains";

dotenv.config();

const CLOB = "https://clob.polymarket.com";

async function main() {
  let apiKey = process.env.POLYMARKET_API_KEY;
  let apiSecret = process.env.POLYMARKET_API_SECRET;
  let apiPassphrase = process.env.POLYMARKET_API_PASSPHRASE;
  const privateKey = process.env.POLYMARKET_PRIVATE_KEY;
  const walletAddress = process.env.POLYMARKET_DEPOSIT_WALLET;

  console.log("Конфиг в .env:");
  console.log("  Wallet (Deposit Address):", walletAddress || "❌ НЕТ");
  console.log("  Private Key:", privateKey ? "✅ Есть" : "❌ НЕТ");
  console.log("  API Key:", apiKey ? apiKey.slice(0, 10) + "..." : "❌ НЕТ (Будет автоматически получен из Private Key)");
  console.log("  API Secret:", apiSecret ? "✅ Есть" : "❌ НЕТ (Будет автоматически получен из Private Key)");
  console.log("  Passphrase:", apiPassphrase ? "✅ Есть" : "❌ НЕТ (Будет автоматически получен из Private Key)");
  console.log("");

  if (!walletAddress) {
    console.error("❌ Заполни POLYMARKET_DEPOSIT_WALLET в .env!");
    process.exit(1);
  }

  if (!privateKey) {
    console.error("❌ Заполни POLYMARKET_PRIVATE_KEY в .env!");
    process.exit(1);
  }

  const formattedKey = privateKey.startsWith("0x") ? privateKey : `0x${privateKey}`;
  const account = privateKeyToAccount(formattedKey as `0x${string}`);
  const signer = createWalletClient({
    account,
    chain: polygon,
    transport: http(),
  });

  // Если ключей L2 API нет в .env, автоматически выведем их с помощью Private Key (L1)
  if (!apiKey || !apiSecret || !apiPassphrase) {
    console.log("🔄 Извлекаем API ключи (L2) из Private Key с помощью Polymarket SDK...");
    try {
      const tempClient = new ClobClient({
        host: CLOB,
        chain: 137,
        signer: signer as any,
      });

      const apiCreds = await tempClient.createOrDeriveApiKey();
      
      apiKey = apiCreds.key;
      apiSecret = apiCreds.secret;
      apiPassphrase = apiCreds.passphrase;

      console.log("✅ Успешно получили API ключи:");
      console.log(`  👉 Добавь эти строки в свой файл .env, чтобы не получать их каждый раз при запуске:\n`);
      console.log(`POLYMARKET_API_KEY=${apiKey}`);
      console.log(`POLYMARKET_API_SECRET=${apiSecret}`);
      console.log(`POLYMARKET_API_PASSPHRASE=${apiPassphrase}`);
      console.log("\n--------------------------------------------------\n");
    } catch (err: any) {
      console.error("❌ Не удалось автоматически получить API ключи:", err.message);
      process.exit(1);
    }
  }

  const signatureType = process.env.POLYMARKET_SIGNATURE_TYPE ? parseInt(process.env.POLYMARKET_SIGNATURE_TYPE, 10) : 2;

  // Создаем полноценный ClobClient с авторизацией L2
  console.log(`🔧 Инициализируем ClobClient (тип подписи: ${SignatureTypeV2[signatureType]})...`);
  const client = new ClobClient({
    host: CLOB,
    chain: 137,
    signer: signer as any,
    creds: {
      key: apiKey!,
      secret: apiSecret!,
      passphrase: apiPassphrase!,
    },
    funderAddress: walletAddress,
    signatureType: signatureType,
  });

  // === Тест 1: Получить баланс ===
  console.log("\n=== Тест 1: Баланс кошелька ===");
  try {
    const res = await client.getBalanceAllowance({ asset_type: AssetType.COLLATERAL });
    console.log(`✅ Баланс/Разрешение (Тип подписи: ${SignatureTypeV2[client.orderBuilder.signatureType]}):`);
    console.log(`   Баланс (в копейках API): ${res.balance}`);
    console.log(`   Баланс (в USDC): ${parseFloat(res.balance) / 1_000_000}`);
    console.log(`   Разрешения (Allowances):`, JSON.stringify(res.allowances, null, 2));
  } catch (err: any) {
    console.error("❌ Ошибка:", err.message);
  }

  // === Тест 2: Мои открытые ордера ===
  console.log("\n=== Тест 2: Мои открытые ордера ===");
  try {
    const res = await client.getOpenOrders();
    console.log("✅ Открытых ордеров:", res.length);
    if (res.length > 0) {
      console.log("Первый ордер:", JSON.stringify(res[0], null, 2));
    }
  } catch (err: any) {
    console.error("❌ Ошибка:", err.message);
  }

  // === Тест 3: Мои награды сегодня ===
  console.log("\n=== Тест 3: Мои награды ===");
  try {
    const today = new Date().toISOString().split("T")[0]; // YYYY-MM-DD
    const res = await client.getTotalEarningsForUserForDay(today);
    console.log("✅ Награды сегодня:", JSON.stringify(res, null, 2));
  } catch (err: any) {
    console.error("❌ Ошибка:", err.message);
  }

  // === Тест 4: % наград по рынкам ===
  console.log("\n=== Тест 4: % наград по рынкам (реальное время) ===");
  try {
    const res = await client.getRewardPercentages();
    console.log("✅ Проценты наград:", JSON.stringify(res, null, 2));
  } catch (err: any) {
    console.error("❌ Ошибка:", err.message);
  }

  // === Тест 5: Мои позиции (трейды) ===
  console.log("\n=== Тест 5: Мои трейды ===");
  try {
    const res = await client.getTrades();
    console.log("✅ Последних трейдов:", res.length);
    if (res.length > 0) {
      console.log("Последний трейд:", JSON.stringify(res[0], null, 2));
    }
  } catch (err: any) {
    console.error("❌ Ошибка:", err.message);
  }
}

main();
