/**
 * Debug when "Time to Leave" should fire for an appointment.
 *
 * Usage:
 *   node scripts/debug-departure-time.js <appointmentId>
 */
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { BatchOrchestrator } from '../src/services/batchOrchestrator.js';

dotenv.config();

const appointmentId = process.argv[2];
if (!appointmentId) {
    console.error('Usage: node scripts/debug-departure-time.js <appointmentId>');
    process.exit(1);
}

async function main() {
    const uri = process.env.MONGO_URI;
    if (!uri) {
        console.error('MONGO_URI not set in .env');
        process.exit(1);
    }

    await mongoose.connect(uri);
    const preview = await BatchOrchestrator.previewDeparture(appointmentId);
    console.log(JSON.stringify(preview, null, 2));
    await mongoose.disconnect();
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
