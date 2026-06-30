import { formatCents, formatDollars } from '../utils/math';
import { ParsedMarketInfo } from '../api/gammaClient';

/**
 * Welcome message
 */
export function welcomeMessage(): string {
  return `🤖 Polymarket Market-Making Bot

Я помогу тебе зарабатывать награды (rewards) за предоставление ликвидности на Polymarket.

📌 Как начать:
1. Отправь мне ссылку на событие Polymarket
2. Выбери конкретный исход (рынок)
3. Укажи сторону (YES/NO), сумму и срок
4. Подтверди запуск

📋 Команды:
/start — это сообщение
/status — статус активных рынков
/report — дневной отчёт по наградам и P&L
/stop [id] — остановить конкретный рынок
/stopall — остановить все рынки
/balance — баланс кошелька
/history — история завершённых рынков

💡 Просто отправь ссылку Polymarket чтобы начать!`;
}

/**
 * Loading market message
 */
export function loadingMarketMessage(): string {
  return '🔍 Загружаю рынок...';
}

/**
 * Event not found
 */
export function eventNotFoundMessage(slug: string): string {
  return `❌ Событие не найдено: ${slug}\n\nПроверь правильность ссылки.`;
}

/**
 * Market selection prompt
 */
export function marketSelectionMessage(eventTitle: string, markets: ParsedMarketInfo[]): string {
  let msg = `📊 Событие: ${eventTitle}\n\n`;
  if (markets.length === 25) {
    msg += `⚠️ Слишком много рынков. Показаны топ-25 с наибольшими наградами:\n\n`;
  } else {
    msg += `Выбери конкретный исход:\n\n`;
  }

  for (const m of markets) {
    msg += `• ${m.question}\n`;
    msg += `  YES ${formatCents(m.yesPrice)} / NO ${formatCents(m.noPrice)}`;
    if (m.rewardsRate > 0) {
      msg += ` | 🏆 ${m.rewardsRate} USDC/день`;
    }
    msg += '\n';
  }

  return msg;
}

/**
 * Market selected - show details and ask for side
 */
export function marketDetailsMessage(market: ParsedMarketInfo): string {
  const hasRewards = market.rewardsRate > 0;
  const rewardInfo = hasRewards
    ? `🏆 Награды: ${market.rewardsRate} USDC/день`
    : '⚠️ Награды: НЕТ';

  const competitiveLevel = market.marketCompetitiveness || 0;
  
  // competitive score is high when competition is low (e.g. 0.999 = very low competition)
  let compText = 'Конкуренция: ';
  if (competitiveLevel > 0.9) {
    compText += 'Низкая 🟩⬜⬜⬜⬜';
  } else if (competitiveLevel > 0.7) {
    compText += 'Низкая 🟩🟩⬜⬜⬜';
  } else if (competitiveLevel > 0.4) {
    compText += 'Средняя 🟨🟨🟨⬜⬜';
  } else if (competitiveLevel > 0.2) {
    compText += 'Высокая 🟧🟧🟧🟧⬜';
  } else {
    compText += 'Очень высокая 🟥🟥🟥🟥🟥';
  }

  let warnings = '';
  if (market.negRisk) warnings += '⚠️ Рынок использует negRisk!\n';
  if (!market.acceptingOrders) warnings += '🚫 Рынок не принимает ордера!\n';
  if (!market.enableOrderBook) warnings += '🚫 Order book отключен!\n';

  return `📊 Выбран: ${market.question}

💰 Цена: YES ${formatCents(market.yesPrice)} / NO ${formatCents(market.noPrice)}
${rewardInfo}
${compText}
📏 Макс спред: ±${Math.floor((market.rewardsMaxSpread || 0.04) * 100)}¢
📐 Мин размер: ${market.rewardsMinSize || 5}
📅 До: ${new Date(market.endDate).toLocaleDateString('ru-RU')}
${warnings}
Какую сторону ставим?`;
}

/**
 * Ask for amount
 */
export function askAmountMessage(minSize: number, price: number): string {
  // We need to buy minSize shares at current price.
  // The cost is minSize * price.
  // We add a 20% safety buffer for price movements.
  const costOneSide = minSize * price * 1.2;
  
  let minDollars = Math.ceil(costOneSide);
  minDollars = Math.max(2, minDollars);

  return `💰 Введи сумму в $ (минимум $${minDollars}):\n\n` +
         `ℹ️ *Откуда взялась эта цифра?*\n` +
         `На сайте нужно ставить ордер минимум на ${minSize} долей.\n` +
         `Текущая цена: ~${Math.round(price * 100)}¢.\n` +
         `Значит один ордер обойдется примерно в $${(minSize * price).toFixed(2)}.\n` +
         `Бот использует 100% твоего капитала на покупку токенов, а после покупки выставит их же на продажу! (Заложен запас 20% на изменение цены).`;
}

/**
 * Ask for days
 */
export function askDaysMessage(): string {
  return '📅 На сколько дней? (1-30):';
}

/**
 * Ask for order book position
 */
export function askPositionMessage(): string {
  return '📍 Какую позицию в стакане занять?';
}

/**
 * Confirmation message
 */
export function confirmationMessage(
  question: string,
  side: 'YES' | 'NO',
  amount: number,
  days: number,
  maxSpread: number,
  targetPosition: number
): string {
  return `✅ Подтверди запуск:

📊 Рынок: ${question}
🎯 Сторона: ${side}
💰 Сумма: ${formatDollars(amount)}
📅 Дней: ${days}
📍 Позиция в стакане: ${targetPosition}
📏 Спред: ±${Math.floor(maxSpread * 100)}¢`;
}

/**
 * Market started successfully
 */
export function marketStartedMessage(
  question: string,
  buyPrice: number,
  sellPrice: number,
  side: 'YES' | 'NO'
): string {
  return `🚀 Маркет-мейкинг запущен!

📊 ${question}
🟢 Buy ${side} @ ${formatCents(buyPrice)}
🔴 Sell ${side} @ ${formatCents(sellPrice)}

🔄 Слежу за рынком каждые 15 сек.
Буду присылать уведомления при исполнении ордеров.`;
}

/**
 * Market start failed
 */
export function marketStartFailedMessage(error: string): string {
  return `❌ Не удалось запустить маркет-мейкинг:\n${error}`;
}

/**
 * Market stopped
 */
export function marketStoppedMessage(marketId: string): string {
  return `🛑 Рынок остановлен: \`${marketId.substring(0, 16)}...\`\nВсе ордера отменены.`;
}

/**
 * All markets stopped
 */
export function allStoppedMessage(count: number): string {
  return `🛑 Остановлено рынков: ${count}\nВсе ордера отменены.`;
}

/**
 * Invalid input messages
 */
export function invalidUrlMessage(): string {
  return '❌ Не могу распознать ссылку. Отправь ссылку вида:\nhttps://polymarket.com/event/your-event-slug';
}

export function invalidAmountMessage(): string {
  return '❌ Введи корректную сумму (число больше 0)';
}

export function invalidDaysMessage(): string {
  return '❌ Введи количество дней от 1 до 30';
}

export function operationCancelledMessage(): string {
  return '❌ Операция отменена';
}

export function noActiveMarketsMessage(): string {
  return '📋 Нет активных рынков. Отправь ссылку на событие Polymarket чтобы начать.';
}

export function unknownCommandMessage(): string {
  return '❓ Неизвестная команда. Отправь /start чтобы увидеть список команд, или отправь ссылку на событие Polymarket.';
}
