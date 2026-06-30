import axios from "axios";
import * as dotenv from "dotenv";
dotenv.config();

async function main() {
  console.log("Ищу рынки с активными наградами...\n");

  try {
    // Рынки с наградами
    const res = await axios.get("https://gamma-api.polymarket.com/markets", {
      params: {
        limit: 10,
        active: true,
        order: "rewardDailyRate",
        ascending: false,
      },
    });

    const withRewards = res.data.filter(
      (m: any) => m.rewardDailyRate && parseFloat(m.rewardDailyRate) > 0,
    );

    if (withRewards.length === 0) {
      console.log("Попробуем другой эндпоинт...");

      const res2 = await axios.get("https://gamma-api.polymarket.com/markets", {
        params: {
          limit: 20,
          active: true,
        },
      });

      console.log("Пример структуры первого рынка:");
      console.log(JSON.stringify(res2.data[0], null, 2));
      return;
    }

    console.log(`✅ Найдено рынков с наградами: ${withRewards.length}\n`);

    withRewards.forEach((m: any, i: number) => {
      console.log(`${i + 1}. ${m.question}`);
      console.log(`   conditionId: ${m.conditionId}`);
      console.log(`   Награды/день: ${m.rewardDailyRate}`);
      console.log(`   Max спред: ${m.rewardMaxSpread}`);
      console.log(`   Min размер: ${m.rewardMinSize}`);
      console.log("---");
    });
  } catch (err: any) {
    console.error("❌ Ошибка:", err.message);
    if (err.response) {
      console.error("Статус:", err.response.status);
      console.error("Данные:", JSON.stringify(err.response.data, null, 2));
    }
  }

  // Тест парсинга конкретного URL (тот что ты показывала на скрине)
  console.log("\n--- Тест парсинга URL ---");
  const testUrl =
    "https://polymarket.com/event/will-exponent-launch-a-token-by/will-exponent-launch-a-token-by-december-31-2027";

  try {
    const slug =
      testUrl.split("/event/")[1]?.split("/")[1] ||
      testUrl.split("/event/")[1]?.split("/")[0];

    console.log(`URL: ${testUrl}`);
    console.log(`Извлечённый slug: ${slug}`);

    const eventRes = await axios.get(
      `https://gamma-api.polymarket.com/events`,
      {
        params: { slug },
      },
    );

    if (eventRes.data && eventRes.data.length > 0) {
      const event = eventRes.data[0];
      console.log(`\n✅ Событие найдено: ${event.title}`);
      console.log(`Рынков в событии: ${event.markets?.length || 0}`);

      event.markets?.forEach((m: any, i: number) => {
        console.log(`\n  Исход ${i + 1}: ${m.groupItemTitle || m.question}`);
        console.log(`  conditionId: ${m.conditionId}`);
        console.log(`  Цена YES: ${m.bestBid}¢`);
        console.log(`  Цена NO: ${m.bestAsk}¢`);
        console.log(`  Награды: ${m.rewardDailyRate || "нет"}`);
        console.log(`  Max спред: ${m.rewardMaxSpread || "-"}`);
        console.log(`  Min размер: ${m.rewardMinSize || "-"}`);
      });
    } else {
      console.log("Событие не найдено по slug, пробуем другой способ...");

      // Попробовать через market slug напрямую
      const marketRes = await axios.get(
        `https://gamma-api.polymarket.com/markets`,
        {
          params: { slug: testUrl.split("/event/")[1] },
        },
      );
      console.log("Ответ:", JSON.stringify(marketRes.data[0], null, 2));
    }
  } catch (err: any) {
    console.error("❌ Ошибка парсинга URL:", err.message);
  }
}

main();
