import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { photos } from '../../server/schema.js';
import { openTestDb } from '../helpers/sqliteD1.js';

describe('photo table', () => {
    it('matches the drizzle columns to the applied SQL migrations', () => {
        const { sqlite } = openTestDb();
        const migrated = sqlite
            .prepare('PRAGMA table_info(photos)')
            .all()
            .map((column) => {
                if (typeof column.name !== 'string') {
                    throw new Error('PRAGMA table_info returned a column without a name.');
                }
                return column.name;
            })
            .sort();
        const declared = Object.values(getTableColumns(photos))
            .map((column) => column.name)
            .sort();
        expect(declared).toEqual(migrated);
    });

    it('backfills sort_order and normalizes legacy ISO taken_at values in 0009 migration', () => {
        const sqlite = new DatabaseSync(':memory:');
        const migrationsDir = path.join(
            path.dirname(fileURLToPath(import.meta.url)),
            '../../migrations',
        );
        const files = readdirSync(migrationsDir)
            .filter((name) => name.endsWith('.sql'))
            .sort();

        for (const file of files.filter((name) => name < '0009_')) {
            sqlite.exec(readFileSync(path.join(migrationsDir, file), 'utf8'));
        }

        sqlite.exec(`
            INSERT INTO photos (id, storage_key, location, taken_at, uploaded_at) VALUES
                ('p-early', 'photos/1.jpg', 'Kyoto', '2025-08-29T08:00:00.000Z', '2025-08-30T01:00:00.000Z'),
                ('p-late', 'photos/2.jpg', 'Kyoto', '2025-08-29T18:00:00.000Z', '2025-08-30T01:00:00.000Z'),
                ('p-noon-a', 'photos/3.jpg', 'Nara', '2025-08-28T12:00:00.000Z', '2025-08-29T01:00:00.000Z'),
                ('p-noon-b', 'photos/4.jpg', 'Nara', '2025-08-28T12:00:00.000Z', '2025-08-29T02:00:00.000Z');
        `);

        sqlite.exec(readFileSync(path.join(migrationsDir, '0009_add_sort_order.sql'), 'utf8'));

        const rows = sqlite
            .prepare(
                'SELECT id, taken_at, sort_order FROM photos ORDER BY taken_at DESC, sort_order DESC, uploaded_at DESC, id DESC',
            )
            .all();
        expect(rows).toEqual([
            { id: 'p-late', taken_at: '2025-08-29', sort_order: 1 },
            { id: 'p-early', taken_at: '2025-08-29', sort_order: 0 },
            { id: 'p-noon-b', taken_at: '2025-08-28', sort_order: 1 },
            { id: 'p-noon-a', taken_at: '2025-08-28', sort_order: 0 },
        ]);
    });
});
