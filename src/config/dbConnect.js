import mongoose from "mongoose";
import { dbLogger } from './logger.js';
import User from '../model/userProfile.js';

const MONGO_URL = process.env.MONGO_URI;
const DATABASE_NAME = process.env.MONGODB_DB_NAME || process.env.MONGO_DB_NAME || "easyQ_test";

export const dbConnect = async ({ syncIndexes = true, autoIndex = true, autoCreate = true } = {}) => {
    try {
        await mongoose.connect(MONGO_URL, {
            dbName: DATABASE_NAME,
            autoIndex,
            autoCreate,
            useNewUrlParser: true,
            useUnifiedTopology: true,
            serverSelectionTimeoutMS: 10000, // 10 seconds timeout
            connectTimeoutMS: 10000, // 10 seconds timeout
            socketTimeoutMS: 10000, // 10 seconds timeout
        });
        
        dbLogger.info("Database connected successfully.", {
            database: DATABASE_NAME,
        });

        if (syncIndexes) {
            try {
                await User.syncIndexes();
                dbLogger.info("User collection indexes synced");
            } catch (syncErr) {
                dbLogger.warn("User.syncIndexes() failed (indexes may need manual update)", {
                    message: syncErr.message
                });
            }
        }

        // Log database connection events
        mongoose.connection.on('disconnected', () => {
            dbLogger.warn('📦 Database disconnected');
        });

        mongoose.connection.on('reconnected', () => {
            dbLogger.info('🔄 Database reconnected');
        });

        mongoose.connection.on('error', (err) => {
            dbLogger.error('❌ Database connection error', {
                error: err.message,
                stack: err.stack
            });
        });

    } catch (error) {
        dbLogger.error("Database connection failed.", {
            error: error.message,
            stack: error.stack,
            database: DATABASE_NAME,
        });
        throw error;
    }
};
