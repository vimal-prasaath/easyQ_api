/**
 * Database reset for local/test databases.
 *
 * Transactional (default) — bookings, notifications, reviews, files.
 * Keeps users, hospitals, doctors, nurses, admins, super admins.
 *
 *   node scripts/reset-database.js --dry-run
 *   node scripts/reset-database.js --confirm RESET
 *
 * All — every collection, including accounts, hospitals, staff, and ID counters.
 *
 *   node scripts/reset-database.js --all --dry-run
 *   node scripts/reset-database.js --all --confirm RESET
 *
 * Env: MONGO_URI (required), MONGO_DB_NAME (default: easyQ_test)
 */

import 'dotenv/config';
import mongoose from 'mongoose';

const MONGO_URI = process.env.MONGO_URI;
const DB_NAME = process.env.MONGO_DB_NAME || 'easyQ_test';

const TRANSACTIONAL_COLLECTIONS = [
    'appointments',
    'notificationdispatches',
    'notificationhistories',
    'fcmtokens',
    'usertokens',
    'patientnotes',
    'favourites',
    'doctorreviews',
    'hospitalreviews',
    'userhospitalfiles',
    'qaentries',
    'searchsuggestions',
    'hospitalsuggestions',
];

const ACCOUNT_COLLECTIONS = [
    'users',
    'hospitals',
    'hospitaldetails',
    'doctors',
    'nurses',
    'adminprofiles',
    'superadmins',
    'counters',
];

const SYSTEM_PREFIXES = ['system.'];

function parseArgs(argv) {
    const presetIndex = argv.indexOf('--preset');
    const preset = presetIndex >= 0 ? argv[presetIndex + 1] : null;
    const all = argv.includes('--all') || preset === 'all';

    if (preset && preset !== 'all' && preset !== 'transactional') {
        console.error(`Unknown --preset "${preset}". Use transactional (default) or all.`);
        process.exit(1);
    }

    return {
        dryRun: argv.includes('--dry-run'),
        confirm: argv.includes('--confirm') ? argv[argv.indexOf('--confirm') + 1] : null,
        all,
    };
}

function isProtectedDatabaseName(name) {
    const lower = name.toLowerCase();
    return !['test', 'dev', 'local', 'sandbox', 'qa'].some((t) => lower.includes(t));
}

function isSystemCollection(name) {
    return SYSTEM_PREFIXES.some((prefix) => name.startsWith(prefix));
}

async function main() {
    const { dryRun, confirm, all } = parseArgs(process.argv);

    if (!MONGO_URI) {
        console.error('MONGO_URI is not set. Add it to .env');
        process.exit(1);
    }

    if (isProtectedDatabaseName(DB_NAME) && process.env.ALLOW_DB_RESET !== '1') {
        console.error(
            `Refusing to reset "${DB_NAME}". Set ALLOW_DB_RESET=1 only if you are certain.`
        );
        process.exit(1);
    }

    await mongoose.connect(MONGO_URI, { dbName: DB_NAME });
    const db = mongoose.connection.db;

    const existing = (await db.listCollections().toArray())
        .map((c) => c.name)
        .filter((name) => !isSystemCollection(name));

    const targets = all
        ? existing
        : TRANSACTIONAL_COLLECTIONS.filter((name) => existing.includes(name));

    const modeLabel = all ? 'FULL reset (every collection)' : 'transactional reset';
    console.log(`\n=== EasyQ ${modeLabel} ===`);
    console.log(`Database: ${DB_NAME}`);
    console.log(
        all
            ? 'Will delete accounts, hospitals, staff, counters, and all transactional data.\n'
            : 'Will keep users, hospitals, doctors, nurses, and admins.\n'
    );

    let totalDocs = 0;
    for (const name of targets) {
        const count = await db.collection(name).countDocuments();
        totalDocs += count;
        const kind = ACCOUNT_COLLECTIONS.includes(name) ? 'account' : 'data';
        console.log(`  ${name.padEnd(28)} ${String(count).padStart(8)} docs  (${kind})`);
    }
    console.log(`\nCollections: ${targets.length}  |  Documents: ${totalDocs}\n`);

    if (dryRun) {
        console.log(
            all
                ? 'Dry run — nothing deleted. Run: node scripts/reset-database.js --all --confirm RESET'
                : 'Dry run — nothing deleted. Run: node scripts/reset-database.js --confirm RESET'
        );
        await mongoose.disconnect();
        return;
    }

    if (confirm !== 'RESET') {
        console.error(
            all
                ? 'Blocked. Use: node scripts/reset-database.js --all --confirm RESET'
                : 'Blocked. Use: node scripts/reset-database.js --confirm RESET'
        );
        await mongoose.disconnect();
        process.exit(1);
    }

    for (const name of targets) {
        const { deletedCount } = await db.collection(name).deleteMany({});
        console.log(`Cleared ${name}: ${deletedCount} deleted`);
    }

    console.log(
        all
            ? '\nDone. Database is empty. Next signups will start IDs from the beginning.'
            : '\nDone. Users, hospitals, and staff were kept.'
    );
    await mongoose.disconnect();
}

main().catch(async (err) => {
    console.error(err);
    try {
        await mongoose.disconnect();
    } catch {
        /* ignore */
    }
    process.exit(1);
});
