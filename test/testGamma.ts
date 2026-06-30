import axios from "axios";
import * as dotenv from "dotenv";
dotenv.config();

async function main() {
  console.log("Проверяю Gamma API...");

  try {
    // Тест 1: получить список рынков с наградами
    const res = await axios.get("https://gamma-api.polymarket.com/markets", {
      params: {
        limit: 5,
        active: true,
        reward_min_size: 1,
      },
    });

    console.log("✅ Gamma API работает!");
    console.log(`Найдено рынков: ${res.data.length}`);
    console.log("---");

    res.data.forEach((market: any, i: number) => {
      console.log(`${i + 1}. ${market.question}`);
      console.log(`   conditionId: ${market.conditionId}`);
      console.log(`   Награды: ${market.rewardMinSize || "нет"}`);
      console.log(`   Цена YES: ${market.bestBid}¢ / NO: ${market.bestAsk}¢`);
      console.log("---");
    });
  } catch (err: any) {
    console.error("❌ Ошибка Gamma API:", err.message);
  }
}

main();
