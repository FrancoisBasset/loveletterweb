import { sqliteTable, text, integer, index, primaryKey } from 'drizzle-orm/sqlite-core';

export const rooms = sqliteTable('rooms', {
  code: text('code').primaryKey(),
  version: integer('version').notNull(),
  data: text('data').notNull(),
  expires: integer('expires').notNull(),
}, table => [
  index('rooms_expiry').on(table.expires),
]);

export const presence = sqliteTable('presence', {
  code: text('code').notNull().references(() => rooms.code, { onDelete: 'cascade' }),
  seat: text('seat').notNull(),
  seen: integer('seen').notNull(),
}, table => [
  primaryKey({ columns: [table.code, table.seat] }),
]);
