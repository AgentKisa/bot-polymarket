import { Telegraf } from "telegraf";
import * as dotenv from "dotenv";

dotenv.config();

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    console.error("❌ Нет TELEGRAM_BOT_TOKEN или TELEGRAM_CHAT_ID в .env");
    process.exit(1);
  }

  console.log("Проверяю Telegram...");

  const bot = new Telegraf(token);

  try {
    await bot.telegram.sendMessage(
      chatId,
      "✅ Telegram подключён! Бот работает.",
    );
    console.log("✅ Сообщение отправлено успешно!");
  } catch (err: any) {
    console.error("❌ Ошибка:", err.message);
  }

  process.exit(0);
}

main();
