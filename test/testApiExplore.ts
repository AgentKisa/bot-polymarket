import axios from "axios";
import * as dotenv from "dotenv";
dotenv.config();

const GAMMA = "https://gamma-api.polymarket.com";

async function main() {
  // === Тест 1: Просто рынки без фильтров ===
  console.log("=== Тест 1: Структура рынка ===");
  try {
    const res = await axios.get(`${GAMMA}/markets`, {
      params: { limit: 1, active: true },
    });
    console.log("Все поля первого рынка:");
    console.log(Object.keys(res.data[0]));
    console.log("\nПолный объект:");
    console.log(JSON.stringify(res.data[0], null, 2));
  } catch (err: any) {
    console.error("❌", err.message);
  }

  // === Тест 2: Поиск по slug события ===
  console.log("\n=== Тест 2: Событие по slug ===");
  try {
    const slug = "will-exponent-launch-a-token-by";
    const res = await axios.get(`${GAMMA}/events`, {
      params: { slug, limit: 5 },
    });
    console.log("Статус:", res.status);
    console.log("Количество:", res.data?.length);
    if (res.data?.[0]) {
      console.log("Поля события:", Object.keys(res.data[0]));
      console.log(JSON.stringify(res.data[0], null, 2));
    }
  } catch (err: any) {
    console.error("❌", err.message);
    if (err.response) console.error(JSON.stringify(err.response.data));
  }

  // === Тест 3: Events без параметров ===
  console.log("\n=== Тест 3: Events список ===");
  try {
    const res = await axios.get(`${GAMMA}/events`, {
      params: { limit: 3, active: true },
    });
    console.log("Количество событий:", res.data?.length);
    if (res.data?.[0]) {
      console.log("Поля:", Object.keys(res.data[0]));
      console.log("Первое событие:");
      console.log(JSON.stringify(res.data[0], null, 2));
    }
  } catch (err: any) {
    console.error("❌", err.message);
  }

  // === Тест 4: Рынки с наградами — правильный фильтр ===
  console.log("\n=== Тест 4: Рынки с наградами ===");
  try {
    const res = await axios.get(`${GAMMA}/markets`, {
      params: {
        limit: 20,
        active: true,
        reward_min_size_min: 1, // попробуем так
      },
    });
    const withRewards = res.data.filter((m: any) => {
      // Смотрим все возможные поля наград
      return (
        m.rewardDailyRate > 0 ||
        m.rewards?.dailyRate > 0 ||
        m.rewardMinSize > 0 ||
        m.liquidityReward > 0
      );
    });
    console.log(`Всего получено: ${res.data.length}`);
    console.log(`С наградами: ${withRewards.length}`);
    if (withRewards[0]) {
      console.log("Пример с наградой:");
      console.log(JSON.stringify(withRewards[0], null, 2));
    } else {
      // Показать поля наград у первого рынка
      console.log("Поля связанные с наградами в первом рынке:");
      const first = res.data[0];
      const rewardFields = Object.entries(first).filter(
        ([key]) =>
          key.toLowerCase().includes("reward") ||
          key.toLowerCase().includes("liquidity"),
      );
      console.log(rewardFields);
    }
  } catch (err: any) {
    console.error("❌", err.message);
    if (err.response) console.error(JSON.stringify(err.response.data));
  }

  // === Тест 5: CLOB API — публичный эндпоинт ===
  console.log("\n=== Тест 5: CLOB публичный ===");
  try {
    const res = await axios.get("https://clob.polymarket.com/markets", {
      params: { limit: 3 },
    });
    console.log("CLOB markets статус:", res.status);
    if (res.data?.data?.[0]) {
      console.log("Поля CLOB рынка:", Object.keys(res.data.data[0]));
    } else {
      console.log(JSON.stringify(res.data, null, 2));
    }
  } catch (err: any) {
    console.error("❌ CLOB:", err.message);
  }
}

main();
