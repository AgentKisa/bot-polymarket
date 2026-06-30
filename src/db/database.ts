import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { logger } from '../utils/logger';

export type MarketState = 'PENDING' | 'VALIDATING' | 'ACTIVE' | 'REBALANCING' | 'STOPPING' | 'CLOSED';

export interface DbMarket {
  id: string;
  condition_id: string;
  token_id_yes: string;
  token_id_no: string;
  name: string;
  user_side: 'YES' | 'NO';
  amount: number;
  days: number;
  started_at: string;
  ends_at: string;
  state: MarketState;
  max_spread: number;
  min_size: number;
  reward_rate: number;
  last_mid: number | null;
  skew_factor: number;
  neg_risk: boolean;
  tick_size: string;
  target_position: number;
}

export interface DbOrder {
  id: string;
  market_id: string;
  side: 'buy' | 'sell';
  price: number;
  size: number;
  status: 'active' | 'filled' | 'cancelled';
  filled_size: number;
  created_at: string;
  updated_at: string;
}

export interface DbInventory {
  market_id: string;
  yes_tokens: number;
  avg_buy_price: number | null;
  realized_pnl: number;
}

export interface DbEventLog {
  id: number;
  market_id: string | null;
  event_type: string;
  data: string | null;
  created_at: string;
}

let db: Database.Database;

export function initDatabase(dbPath: string): Database.Database {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  createTables();
  logger.info(`Database initialized at ${dbPath}`);
  return db;
}

function createTables(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS markets (
      id TEXT PRIMARY KEY,
      condition_id TEXT NOT NULL,
      token_id_yes TEXT NOT NULL,
      token_id_no TEXT NOT NULL,
      name TEXT NOT NULL,
      user_side TEXT NOT NULL CHECK(user_side IN ('YES', 'NO')),
      amount REAL NOT NULL,
      days INTEGER NOT NULL,
      started_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'PENDING',
      max_spread REAL NOT NULL,
      min_size REAL NOT NULL,
      reward_rate REAL NOT NULL DEFAULT 0,
      last_mid REAL,
      skew_factor REAL DEFAULT 0,
      neg_risk INTEGER DEFAULT 0,
      tick_size TEXT DEFAULT '0.01',
      target_position INTEGER DEFAULT 2
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      market_id TEXT NOT NULL,
      side TEXT NOT NULL CHECK(side IN ('buy', 'sell')),
      price REAL NOT NULL,
      size REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      filled_size REAL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (market_id) REFERENCES markets(id)
    );

    CREATE TABLE IF NOT EXISTS inventory (
      market_id TEXT PRIMARY KEY,
      yes_tokens REAL DEFAULT 0,
      avg_buy_price REAL,
      realized_pnl REAL DEFAULT 0,
      FOREIGN KEY (market_id) REFERENCES markets(id)
    );

    CREATE TABLE IF NOT EXISTS event_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      market_id TEXT,
      event_type TEXT NOT NULL,
      data TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_orders_market ON orders(market_id);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_event_log_market ON event_log(market_id);
    CREATE INDEX IF NOT EXISTS idx_markets_state ON markets(state);
  `);

  try {
    db.exec(`ALTER TABLE markets ADD COLUMN target_position INTEGER DEFAULT 2;`);
  } catch (e) {
    // Column might already exist, ignore
  }
}

export function getDb(): Database.Database {
  if (!db) {
    throw new Error('Database not initialized. Call initDatabase() first.');
  }
  return db;
}

// ============= Markets CRUD =============

export function insertMarket(market: Omit<DbMarket, 'last_mid' | 'skew_factor'>): void {
  const stmt = getDb().prepare(`
    INSERT OR REPLACE INTO markets (id, condition_id, token_id_yes, token_id_no, name, user_side, amount, days,
      started_at, ends_at, state, max_spread, min_size, reward_rate, neg_risk, tick_size, target_position)
    VALUES (@id, @condition_id, @token_id_yes, @token_id_no, @name, @user_side, @amount, @days,
      @started_at, @ends_at, @state, @max_spread, @min_size, @reward_rate, @neg_risk, @tick_size, @target_position)
  `);
  stmt.run({
    ...market,
    neg_risk: market.neg_risk ? 1 : 0,
  });
}

export function getMarket(id: string): DbMarket | undefined {
  const row = getDb().prepare('SELECT * FROM markets WHERE id = ?').get(id) as any;
  if (!row) return undefined;
  return { ...row, neg_risk: !!row.neg_risk };
}

export function getActiveMarkets(): DbMarket[] {
  const rows = getDb().prepare(
    "SELECT * FROM markets WHERE state IN ('ACTIVE', 'REBALANCING', 'VALIDATING', 'PENDING')"
  ).all() as any[];
  return rows.map(r => ({ ...r, neg_risk: !!r.neg_risk }));
}

export function getAllMarkets(): DbMarket[] {
  const rows = getDb().prepare('SELECT * FROM markets ORDER BY started_at DESC').all() as any[];
  return rows.map(r => ({ ...r, neg_risk: !!r.neg_risk }));
}

export function getClosedMarkets(): DbMarket[] {
  const rows = getDb().prepare(
    "SELECT * FROM markets WHERE state = 'CLOSED' ORDER BY started_at DESC LIMIT 20"
  ).all() as any[];
  return rows.map(r => ({ ...r, neg_risk: !!r.neg_risk }));
}

export function updateMarketState(id: string, state: MarketState): void {
  getDb().prepare('UPDATE markets SET state = ? WHERE id = ?').run(state, id);
}

export function updateMarketMid(id: string, mid: number): void {
  getDb().prepare('UPDATE markets SET last_mid = ? WHERE id = ?').run(mid, id);
}

export function updateMarketSkew(id: string, skewFactor: number): void {
  getDb().prepare('UPDATE markets SET skew_factor = ? WHERE id = ?').run(skewFactor, id);
}

// ============= Orders CRUD =============

export function insertOrder(order: DbOrder): void {
  getDb().prepare(`
    INSERT INTO orders (id, market_id, side, price, size, status, filled_size, created_at, updated_at)
    VALUES (@id, @market_id, @side, @price, @size, @status, @filled_size, @created_at, @updated_at)
  `).run(order);
}

export function getActiveOrders(marketId: string): DbOrder[] {
  return getDb().prepare(
    "SELECT * FROM orders WHERE market_id = ? AND status = 'active'"
  ).all(marketId) as DbOrder[];
}

export function getAllActiveOrders(): DbOrder[] {
  return getDb().prepare("SELECT * FROM orders WHERE status = 'active'").all() as DbOrder[];
}

export function updateOrderStatus(id: string, status: 'active' | 'filled' | 'cancelled', filledSize?: number): void {
  if (filledSize !== undefined) {
    getDb().prepare(
      'UPDATE orders SET status = ?, filled_size = ?, updated_at = ? WHERE id = ?'
    ).run(status, filledSize, new Date().toISOString(), id);
  } else {
    getDb().prepare(
      'UPDATE orders SET status = ?, updated_at = ? WHERE id = ?'
    ).run(status, new Date().toISOString(), id);
  }
}

export function cancelAllOrdersForMarket(marketId: string): void {
  getDb().prepare(
    "UPDATE orders SET status = 'cancelled', updated_at = ? WHERE market_id = ? AND status = 'active'"
  ).run(new Date().toISOString(), marketId);
}

// ============= Inventory CRUD =============

export function getInventory(marketId: string): DbInventory {
  let inv = getDb().prepare('SELECT * FROM inventory WHERE market_id = ?').get(marketId) as DbInventory | undefined;
  if (!inv) {
    getDb().prepare(
      'INSERT INTO inventory (market_id, yes_tokens, avg_buy_price, realized_pnl) VALUES (?, 0, NULL, 0)'
    ).run(marketId);
    inv = { market_id: marketId, yes_tokens: 0, avg_buy_price: null, realized_pnl: 0 };
  }
  return inv;
}

export function updateInventory(marketId: string, yesTokens: number, avgBuyPrice: number | null, realizedPnl: number): void {
  getDb().prepare(
    'UPDATE inventory SET yes_tokens = ?, avg_buy_price = ?, realized_pnl = ? WHERE market_id = ?'
  ).run(yesTokens, avgBuyPrice, realizedPnl, marketId);
}

// ============= Event Log =============

export function logEvent(marketId: string | null, eventType: string, data?: any): void {
  getDb().prepare(
    'INSERT INTO event_log (market_id, event_type, data, created_at) VALUES (?, ?, ?, ?)'
  ).run(marketId, eventType, data ? JSON.stringify(data) : null, new Date().toISOString());
}

export function getRecentEvents(marketId: string, limit: number = 20): DbEventLog[] {
  return getDb().prepare(
    'SELECT * FROM event_log WHERE market_id = ? ORDER BY created_at DESC LIMIT ?'
  ).all(marketId, limit) as DbEventLog[];
}

export function closeDatabase(): void {
  if (db) {
    db.close();
    logger.info('Database closed');
  }
}
