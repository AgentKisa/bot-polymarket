import axios from "axios";
import * as dotenv from "dotenv";
dotenv.config();

const CLOB = "https://clob.polymarket.com";
const GAMMA = "https://gamma-api.polymarket.com";

async function main() {
  // === Тест 1: CLOB /rewards/markets/current ===
  console.log("=== Тест 1: CLOB активные награды ===");
  try {
    const res = await axios.get(`${CLOB}/rewards/markets/current`);
    console.log("✅ Статус:", res.status);
    console.log("Всего рынков с наградами:", res.data?.count);
    console.log("Структура первого элемента:");
    console.log(JSON.stringify(res.data?.data?.[0], null, 2));
  } catch (err: any) {
    console.error("❌ Ошибка:", err.message);
    if (err.response) {
      console.error("Статус:", err.response.status);
      console.error(JSON.stringify(err.response.data, null, 2));
    }
  }

  // === Тест 2: CLOB rewards для конкретного рынка ===
  // conditionId рынка "Will Exponent launch token by Dec 31, 2027?"
  const conditionId =
    "0x98d54453621129d07bfda4840fb6aa59f98fd90663e7fa5ab4541b7ed21da642";

  console.log("\n=== Тест 2: Награды конкретного рынка ===");
  try {
    const res = await axios.get(`${CLOB}/rewards/markets/${conditionId}`);
    console.log("✅ Награды рынка:");
    console.log(JSON.stringify(res.data, null, 2));
  } catch (err: any) {
    console.error("❌ Ошибка:", err.message);
    if (err.response) console.error(JSON.stringify(err.response.data));
  }

  // === Тест 3: Order book конкретного рынка ===
  // tokenId для YES токена "Will Exponent launch token by Dec 31, 2027?"
  const yesTokenId =
    "56476529006139554346553499922042952374606736097127323956731919747829895092649";

  console.log("\n=== Тест 3: Order Book рынка ===");
  try {
    const res = await axios.get(`${CLOB}/book`, {
      params: { token_id: yesTokenId },
    });
    console.log("✅ Order Book:");
    console.log("Best Bid:", res.data?.bids?.[0]);
    console.log("Best Ask:", res.data?.asks?.[0]);
    console.log("Всего бидов:", res.data?.bids?.length);
    console.log("Всего асков:", res.data?.asks?.length);
    console.log("\nТоп 3 бида:");
    res.data?.bids?.slice(0, 3).forEach((b: any, i: number) => {
      console.log(`  ${i + 1}. Цена: ${b.price} | Размер: ${b.size}`);
    });
    console.log("Топ 3 аска:");
    res.data?.asks?.slice(0, 3).forEach((a: any, i: number) => {
      console.log(`  ${i + 1}. Цена: ${a.price} | Размер: ${a.size}`);
    });
  } catch (err: any) {
    console.error("❌ Ошибка:", err.message);
    if (err.response) console.error(JSON.stringify(err.response.data));
  }

  // === Тест 4: Парсинг clobRewards из Gamma ===
  console.log("\n=== Тест 4: Анализ наград из Gamma (Exponent event) ===");
  try {
    const res = await axios.get(`${GAMMA}/events`, {
      params: { slug: "will-exponent-launch-a-token-by" },
    });

    const event = res.data[0];
    console.log(`Событие: ${event.title}`);
    console.log("---");

    event.markets?.forEach((m: any) => {
      const rewards = m.clobRewards?.[0];
      const hasRewards = rewards && rewards.rewardsDailyRate > 0;

      console.log(`\nИсход: ${m.groupItemTitle}`);
      console.log(`  conditionId: ${m.conditionId}`);
      console.log(`  tokenIds: ${m.clobTokenIds}`);
      console.log(`  Активен: ${m.active && !m.closed}`);
      console.log(`  Цена YES: ${m.bestBid} | NO: ${m.bestAsk}`);
      console.log(`  Спред: ${m.spread}`);

      if (hasRewards) {
        console.log(`  ✅ НАГРАДЫ ЕСТЬ:`);
        console.log(`     Daily Rate: ${rewards.rewardsDailyRate}`);
        console.log(`     Min Size: ${m.rewardsMinSize}`);
        console.log(`     Max Spread: ${m.rewardsMaxSpread}`);
        console.log(`     До: ${rewards.endDate}`);
      } else {
        console.log(`  ❌ Наград нет`);
      }
    });
  } catch (err: any) {
    console.error("❌ Ошибка:", err.message);
  }

  // === Тест 5: CLOB market info ===
  console.log("\n=== Тест 5: CLOB market info ===");
  try {
    const res = await axios.get(`${CLOB}/markets/${conditionId}`);
    console.log("✅ CLOB Market:");
    console.log("Поле rewards:");
    console.log(JSON.stringify(res.data?.rewards, null, 2));
    console.log("Tokens:");
    res.data?.tokens?.forEach((t: any) => {
      console.log(`  ${t.outcome}: tokenId=${t.token_id}`);
    });
  } catch (err: any) {
    console.error("❌ Ошибка:", err.message);
    if (err.response) console.error(JSON.stringify(err.response.data));
  }
}

main();
