import { Telegraf, Markup, Context } from 'telegraf';
import { config } from '../config';
import { logger } from '../utils/logger';
import { parsePolymarketInput, isPolymarketUrl } from '../utils/parser';
import { GammaClient, ParsedMarketInfo } from '../api/gammaClient';
import { ClobClient } from '../api/clobClient';
import { PortfolioManager } from '../core/PortfolioManager';
import * as msg from './messages';

interface UserSession {
  step: 'SELECT_MARKET' | 'SELECT_SIDE' | 'ENTER_AMOUNT' | 'ENTER_DAYS' | 'SELECT_POSITION' | 'CONFIRM';
  markets?: ParsedMarketInfo[];
  selectedMarket?: ParsedMarketInfo;
  side?: 'YES' | 'NO';
  amount?: number;
  days?: number;
  position?: number;
}

export class TelegramBot {
  private bot: Telegraf;
  private gammaClient: GammaClient;
  private clobClient: ClobClient;
  private portfolioManager: PortfolioManager;
  private sessions: Map<number, UserSession> = new Map();
  private authorizedChatId: string;

  constructor(gammaClient: GammaClient, portfolioManager: PortfolioManager, clobClient: ClobClient) {
    this.bot = new Telegraf(config.telegram.botToken);
    this.gammaClient = gammaClient;
    this.clobClient = clobClient;
    this.portfolioManager = portfolioManager;
    this.authorizedChatId = config.telegram.chatId;

    this.setupCommands();
    this.setupCallbacks();
    this.setupMessageHandler();
  }

  /**
   * Check if the user is authorized
   */
  private isAuthorized(ctx: Context): boolean {
    const chatId = ctx.chat?.id?.toString();
    return chatId === this.authorizedChatId;
  }

  /**
   * Setup bot commands
   */
  private setupCommands(): void {
    // /start
    this.bot.command('start', (ctx) => {
      if (!this.isAuthorized(ctx)) return;
      ctx.reply(msg.welcomeMessage(), { parse_mode: 'Markdown' });
    });

    // /status
    this.bot.command('status', (ctx) => {
      if (!this.isAuthorized(ctx)) return;
      const summary = this.portfolioManager.getStatusSummary();
      ctx.reply(summary, { parse_mode: 'Markdown' });
    });

    // /report
    this.bot.command('report', (ctx) => {
      if (!this.isAuthorized(ctx)) return;
      const report = this.portfolioManager.getDailyReport();
      ctx.reply(report, { parse_mode: 'Markdown' });
    });

    // /stop [marketId]
    this.bot.command('stop', async (ctx) => {
      if (!this.isAuthorized(ctx)) return;

      const args = ctx.message.text.split(' ').slice(1);
      if (args.length === 0) {
        ctx.reply('Использование: /stop <marketId>\nИспользуй /status чтобы увидеть ID рынков.');
        return;
      }

      const marketId = args[0];
      const success = await this.portfolioManager.stopMarket(marketId);

      if (success) {
        ctx.reply(msg.marketStoppedMessage(marketId), { parse_mode: 'Markdown' });
      } else {
        ctx.reply(`❌ Рынок не найден: ${marketId}`);
      }
    });

    // /stopall
    this.bot.command('stopall', async (ctx) => {
      if (!this.isAuthorized(ctx)) return;

      ctx.reply('⏳ Останавливаю все рынки...');
      const count = await this.portfolioManager.stopAll();
      ctx.reply(msg.allStoppedMessage(count));
    });

    // /balance
    this.bot.command('balance', async (ctx) => {
      if (!this.isAuthorized(ctx)) return;
      // Balance checking is limited without specific token context
      ctx.reply('💰 Для проверки баланса используй сайт Polymarket.\n' +
        `Активных рынков: ${this.portfolioManager.getActiveCount()}`);
    });

    // /history
    this.bot.command('history', (ctx) => {
      if (!this.isAuthorized(ctx)) return;
      const history = this.portfolioManager.getHistorySummary();
      ctx.reply(history, { parse_mode: 'Markdown' });
    });
  }

  /**
   * Setup inline keyboard callback handlers
   */
  private setupCallbacks(): void {
    // Market selection callback
    this.bot.action(/^select_market:(\d+)$/, async (ctx) => {
      if (!this.isAuthorized(ctx)) return;
      await ctx.answerCbQuery();

      const chatId = ctx.chat?.id;
      if (!chatId) return;

      const index = parseInt(ctx.match[1], 10);
      const session = this.sessions.get(chatId);

      if (!session || session.step !== 'SELECT_MARKET' || !session.markets) {
        ctx.reply('❌ Сессия устарела. Отправь ссылку заново.');
        return;
      }

      const market = session.markets[index];
      if (!market) {
        ctx.reply('❌ Рынок не найден');
        return;
      }

      session.selectedMarket = market;
      session.step = 'SELECT_SIDE';

      ctx.reply(
        msg.marketDetailsMessage(market),
        Markup.inlineKeyboard([
          [
            Markup.button.callback('🟢 YES', 'side:YES'),
            Markup.button.callback('🔴 NO', 'side:NO'),
          ],
          [Markup.button.callback('❌ Отмена', 'cancel')],
        ])
      );
    });

    // Side selection callback
    this.bot.action(/^side:(YES|NO)$/, async (ctx) => {
      if (!this.isAuthorized(ctx)) return;
      await ctx.answerCbQuery();

      const chatId = ctx.chat?.id;
      if (!chatId) return;

      const session = this.sessions.get(chatId);
      if (!session || session.step !== 'SELECT_SIDE') {
        ctx.reply('❌ Сессия устарела. Отправь ссылку заново.');
        return;
      }

      session.side = ctx.match[1] as 'YES' | 'NO';
      session.step = 'ENTER_AMOUNT';

      const market = session.selectedMarket!;
      const minSize = market.rewardsMinSize || 5;
      const price = session.side === 'YES' ? market.yesPrice : market.noPrice;
      ctx.reply(msg.askAmountMessage(minSize, price));
    });

    // Confirm callback
    this.bot.action('confirm_start', async (ctx) => {
      if (!this.isAuthorized(ctx)) return;
      await ctx.answerCbQuery();

      const chatId = ctx.chat?.id;
      if (!chatId) return;

      const session = this.sessions.get(chatId);
      if (!session || session.step !== 'CONFIRM' ||
        !session.selectedMarket || !session.side || !session.amount || !session.days || !session.position) {
        ctx.reply('❌ Сессия устарела. Отправь ссылку заново.');
        return;
      }

      ctx.reply('⏳ Запускаю маркет-мейкинг...');

      const result = await this.portfolioManager.addMarket(
        session.selectedMarket,
        session.side,
        session.amount,
        session.days,
        session.position
      );

      if (result.success) {
        ctx.reply(msg.marketStartedMessage(
          session.selectedMarket.question,
          result.buyPrice || 0.5,
          result.sellPrice || 0.5,
          session.side
        ));
      } else {
        ctx.reply(msg.marketStartFailedMessage(result.error || 'Неизвестная ошибка'));
      }

      this.sessions.delete(chatId);
    });

    // Position selection callback
    this.bot.action(/^position:(\d+)$/, async (ctx) => {
      if (!this.isAuthorized(ctx)) return;
      await ctx.answerCbQuery();

      const chatId = ctx.chat?.id;
      if (!chatId) return;

      const session = this.sessions.get(chatId);
      if (!session || session.step !== 'SELECT_POSITION') {
        ctx.reply('❌ Сессия устарела. Отправь ссылку заново.');
        return;
      }

      session.position = parseInt(ctx.match[1], 10);
      session.step = 'CONFIRM';

      const market = session.selectedMarket!;
      
      // Check depth and calculate expected rewards
      const tokenId = session.side === 'YES' ? market.tokenIdYes : market.tokenIdNo;
      const depthWarn = await this.portfolioManager.checkDepthWarning(tokenId, session.position);
      
      let confirmationText = msg.confirmationMessage(
          market.question,
          session.side!,
          session.amount!,
          session.days!,
          market.rewardsMaxSpread || 0.04,
          session.position
      );
      
      if (depthWarn.isHigh) {
        confirmationText += `\n\n⚠️ **ПРЕДУПРЕЖДЕНИЕ**: На ${session.position}-й позиции уже стоит ${depthWarn.size.toFixed(0)} токенов! Конкуренция очень высокая, твой % наград будет минимальным.`;
      }

      // Rough calculation: your_amount / (your_amount + existing_size)
      // Since size is tokens and amount is USD, we use the actual token price
      const price = session.side === 'YES' ? market.yesPrice : market.noPrice;
      const ourTokens = session.amount! / price;
      const estimatedShare = ourTokens / (ourTokens + depthWarn.size);
      const expectedDaily = (market.rewardsRate || 0) * estimatedShare;

      if (expectedDaily < 1 && market.rewardsRate! > 0) {
        confirmationText += `\n\n⚠️ **ВНИМАНИЕ**: Ожидаемый заработок: **~${expectedDaily.toFixed(2)}/день**.\nМинимальная выплата от Polymarket — $1. Награды могут сгореть!`;
      }

      ctx.reply(
        confirmationText,
        {
          parse_mode: 'Markdown',
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback(depthWarn.isHigh ? '🚀 Запустить всё равно' : '🚀 Запустить', 'confirm_start'),
              Markup.button.callback('❌ Отмена', 'cancel'),
            ],
          ])
        }
      );
    });

    // Cancel callback
    this.bot.action('cancel', async (ctx) => {
      if (!this.isAuthorized(ctx)) return;
      await ctx.answerCbQuery();

      const chatId = ctx.chat?.id;
      if (chatId) this.sessions.delete(chatId);
      ctx.reply(msg.operationCancelledMessage());
    });

    // Handle ignore alert
    this.bot.action('ignore_alert', async (ctx) => {
      if (!this.isAuthorized(ctx)) return;
      await ctx.answerCbQuery('Продолжаем...');
      // Just edit message to remove buttons
      try {
        await ctx.editMessageReplyMarkup(undefined);
      } catch (e) {}
    });

    // Handle stop_market from alerts
    this.bot.action(/^stop_(.+)$/, async (ctx) => {
      if (!this.isAuthorized(ctx)) return;
      
      const shortId = ctx.match[1];
      const success = await this.portfolioManager.stopMarket(shortId);
      
      if (success) {
        await ctx.answerCbQuery('Рынок остановлен');
        try {
          await ctx.editMessageText(`🛑 Рынок остановлен: \`${shortId.substring(0, 16)}...\`\nВсе ордера отменены.`, { parse_mode: 'Markdown' });
        } catch (e) {}
      } else {
        await ctx.answerCbQuery('❌ Рынок не найден', { show_alert: true });
      }
    });
  }

  /**
   * Setup message handler for URLs and text input
   */
  private setupMessageHandler(): void {
    this.bot.on('text', async (ctx) => {
      if (!this.isAuthorized(ctx)) return;

      const text = ctx.message.text.trim();
      const chatId = ctx.chat.id;

      // Check if we're in a session waiting for input
      const session = this.sessions.get(chatId);

      if (session) {
        // Handle amount input
        if (session.step === 'ENTER_AMOUNT') {
          const amount = parseFloat(text);
          if (isNaN(amount) || amount <= 0) {
            ctx.reply(msg.invalidAmountMessage());
            return;
          }

          session.amount = amount;
          session.step = 'ENTER_DAYS';
          ctx.reply(msg.askDaysMessage());
          return;
        }

        // Handle days input
        if (session.step === 'ENTER_DAYS') {
          const days = parseInt(text, 10);
          if (isNaN(days) || days < 1 || days > 30) {
            ctx.reply(msg.invalidDaysMessage());
            return;
          }

          session.days = days;
          session.step = 'SELECT_POSITION';

          ctx.reply(
            msg.askPositionMessage(),
            Markup.inlineKeyboard([
              [
                Markup.button.callback('2-я позиция', 'position:2'),
                Markup.button.callback('3-я позиция', 'position:3'),
              ],
              [Markup.button.callback('❌ Отмена', 'cancel')],
            ])
          );
          return;
        }
      }

      // Check if it's a Polymarket URL
      if (isPolymarketUrl(text)) {
        await this.handlePolymarketUrl(ctx, text);
        return;
      }

      // Unknown input
      if (!text.startsWith('/')) {
        ctx.reply(msg.unknownCommandMessage());
      }
    });
  }

  /**
   * Handle Polymarket URL input
   */
  private async handlePolymarketUrl(ctx: Context & { chat: { id: number } }, url: string): Promise<void> {
    const parsed = parsePolymarketInput(url);
    if (!parsed) {
      ctx.reply(msg.invalidUrlMessage());
      return;
    }

    ctx.reply(msg.loadingMarketMessage());

    try {
      // Fetch event from Gamma API
      const event = await this.gammaClient.getEventBySlug(parsed.eventSlug);

      if (!event || !event.markets || event.markets.length === 0) {
        // Try as a direct market slug
        const market = await this.gammaClient.getMarketBySlug(parsed.marketSlug || parsed.eventSlug);
        if (market) {
          let parsedMarket = this.gammaClient.parseMarket(market);
          // Enrich with real reward rates from CLOB API
          const enriched = await this.enrichWithClobRewards([parsedMarket]);
          parsedMarket = enriched[0];
          // Skip selection, go directly to side choice
          this.sessions.set(ctx.chat.id, {
            step: 'SELECT_SIDE',
            markets: [parsedMarket],
            selectedMarket: parsedMarket,
          });

          ctx.reply(
            msg.marketDetailsMessage(parsedMarket),
            Markup.inlineKeyboard([
              [
                Markup.button.callback('🟢 YES', 'side:YES'),
                Markup.button.callback('🔴 NO', 'side:NO'),
              ],
              [Markup.button.callback('❌ Отмена', 'cancel')],
            ])
          );
          return;
        }

        ctx.reply(msg.eventNotFoundMessage(parsed.eventSlug));
        return;
      }

      // Parse all markets in the event
      let parsedMarkets = event.markets
        .filter(m => m.active && !m.closed)
        .map(m => this.gammaClient.parseMarket(m));

      // Enrich with real reward rates from CLOB API (native + sponsored)
      parsedMarkets = await this.enrichWithClobRewards(parsedMarkets);

      if (parsedMarkets.length === 0) {
        ctx.reply('❌ Все рынки в этом событии закрыты или неактивны.');
        return;
      }

      if (parsedMarkets.length === 1) {
        // Only one market - skip selection
        const market = parsedMarkets[0];
        this.sessions.set(ctx.chat.id, {
          step: 'SELECT_SIDE',
          markets: parsedMarkets,
          selectedMarket: market,
        });

        ctx.reply(
          msg.marketDetailsMessage(market),
          Markup.inlineKeyboard([
            [
              Markup.button.callback('🟢 YES', 'side:YES'),
              Markup.button.callback('🔴 NO', 'side:NO'),
            ],
            [Markup.button.callback('❌ Отмена', 'cancel')],
          ])
        );
        return;
      }

      // Multiple markets - show selection. Sort by rewards (descending) and limit to 25 to avoid Telegram limits.
      parsedMarkets.sort((a, b) => b.rewardsRate - a.rewardsRate);
      if (parsedMarkets.length > 25) {
        parsedMarkets = parsedMarkets.slice(0, 25);
      }

      this.sessions.set(ctx.chat.id, {
        step: 'SELECT_MARKET',
        markets: parsedMarkets,
      });

      const buttons = parsedMarkets.map((m, index) => {
        const label = `${m.question.substring(0, 40)}${m.question.length > 40 ? '...' : ''} — YES ${Math.round(m.yesPrice * 100)}¢`;
        return [Markup.button.callback(label, `select_market:${index}`)];
      });

      buttons.push([Markup.button.callback('❌ Отмена', 'cancel')]);

      ctx.reply(
        msg.marketSelectionMessage(event.title, parsedMarkets),
        Markup.inlineKeyboard(buttons)
      );
    } catch (error) {
      logger.error(`Error loading market: ${(error as Error).message}`);
      ctx.reply(`❌ Ошибка при загрузке: ${(error as Error).message}`);
    }
  }

  /**
   * Send a message to the authorized chat
   */
  async sendMessage(text: string, inlineButtons?: Array<{text: string, callbackData: string}>): Promise<void> {
    try {
      let extra: any = { parse_mode: 'Markdown' };
      if (inlineButtons && inlineButtons.length > 0) {
        const buttons = inlineButtons.map(b => Markup.button.callback(b.text, b.callbackData));
        extra = { ...extra, ...Markup.inlineKeyboard([buttons]) };
      }
      await this.bot.telegram.sendMessage(this.authorizedChatId, text, extra);
    } catch (error) {
      logger.error(`Failed to send Telegram message: ${(error as Error).message}`);
    }
  }

  /**
   * Start the bot
   */
  async start(): Promise<void> {
    await this.bot.launch();
    logger.info('Telegram bot started');
  }

  /**
   * Stop the bot
   */
  async stop(): Promise<void> {
    this.bot.stop('SIGTERM');
    logger.info('Telegram bot stopped');
  }

  /**
   * Get the underlying Telegraf instance
   */
  getBotInstance(): Telegraf {
    return this.bot;
  }

  /**
   * Enrich parsed markets with real reward rates from CLOB API.
   * Gamma API only returns native rate; CLOB API returns total (native + sponsored).
   */
  private async enrichWithClobRewards(markets: ParsedMarketInfo[]): Promise<ParsedMarketInfo[]> {
    const enriched: ParsedMarketInfo[] = [];
    logger.info(`Enriching ${markets.length} markets with CLOB rewards...`);

    const conditionIds = markets.map(m => m.conditionId);
    const rewardConfigs = await this.clobClient.getMarketRewardConfigs(conditionIds);

    for (const market of markets) {
      try {
        const rewardConfig = rewardConfigs.get(market.conditionId.toLowerCase());
        if (rewardConfig) {
          logger.info(`Enriched ${market.question.substring(0, 30)}: ${market.rewardsRate} -> ${rewardConfig.totalDailyRate}`);
          enriched.push({
            ...market,
            rewardsRate: Math.round(rewardConfig.totalDailyRate * 100) / 100,
            // Also update min size and max spread from CLOB if available
            rewardsMinSize: rewardConfig.rewardsMinSize || market.rewardsMinSize,
            rewardsMaxSpread: rewardConfig.rewardsMaxSpread
              ? rewardConfig.rewardsMaxSpread / 100 // CLOB returns 4.5 for 4.5%
              : market.rewardsMaxSpread,
          });
        } else {
          logger.warn(`No CLOB reward data for ${market.question.substring(0, 30)}, keeping Gamma rate: ${market.rewardsRate}`);
          enriched.push(market);
        }
      } catch (error) {
        logger.error(`Error enriching ${market.question.substring(0, 30)}: ${(error as Error).message}`);
        enriched.push(market);
      }
    }

    return enriched;
  }
}
