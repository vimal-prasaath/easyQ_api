import mongoose from 'mongoose';
import appointments from '../model/appointment.js';
import UserToken from '../model/fcmToken.js';
import Hospital from '../model/hospital.js';
import admin from '../config/firebaseAdmin.js';
import { logInfo, logWarn, logError } from '../config/logger.js';
import NotificationDispatch from '../model/notificationDispatch.js';
import { appendNotificationSentToToken } from '../util/fcmTokenNotificationLog.js';
import { appointmentStartUtcFromParts, getHospitalCalendarDayBounds } from '../util/appointmentInstant.js';
import { computeDeparturePlan, departurePlanToDebugLines } from '../util/departurePlan.js';
import { toIstIsoString } from '../util/istDateTime.js';
import {
    BATCH_SIZE,
    BATCH_BUFFER_MINUTES,
    BATCH_NO_SHOW_MINUTES,
    BATCH_DEPARTURE_NOTIFICATION_TYPE,
} from '../constants/batchNotification.js';

const JOB = 'BatchOrchestrator';

const batchDbg = (...args) => {
    if (process.env.NODE_ENV !== 'production' || process.env.DEBUG_BATCH_ETA === '1' || process.env.DEBUG_BATCH_ETA === 'true') {
        console.log('[EasyQ batch-ETA]', new Date().toISOString(), ...args);
    }
};

const batchDbgVerbose = (...args) => {
    if (process.env.DEBUG_BATCH_ETA_VERBOSE === '1' || process.env.DEBUG_BATCH_ETA_VERBOSE === 'true') {
        batchDbg(...args);
    }
};

function asError(err) {
    return err instanceof Error ? err : new Error(String(err));
}

function resolvePatientUserId(patientIdField) {
    if (patientIdField == null) return undefined;
    if (typeof patientIdField === 'string') return patientIdField;
    if (typeof patientIdField === 'object' && patientIdField.userId) return patientIdField.userId;
    return undefined;
}

function slotCacheKey(doctorId, appointmentDate, appointmentTime) {
    const d = new Date(appointmentDate);
    return `${doctorId}|${d.toISOString().slice(0, 10)}|${appointmentTime}`;
}

function getAppointmentStartUtc(appointment) {
    return appointmentStartUtcFromParts(appointment.appointmentDate, appointment.appointmentTime);
}

function resolvePatientAddress(appointment) {
    if (appointment.patientAddress?.origin) {
        return appointment.patientAddress;
    }
    const populated = appointment.patientId?.addresses;
    if (!populated?.length) return null;
    const defaultAddress = populated.find((addr) => addr.isDefault) || populated[0];
    if (!defaultAddress?.origin) return null;
    return {
        origin: defaultAddress.origin,
        addressName: defaultAddress.addressName,
    };
}

async function resolveHospital(appointment) {
    if (appointment.hospitalId?.location?.coordinates) {
        return appointment.hospitalId;
    }
    const hospitalId =
        typeof appointment.hospitalId === 'string'
            ? appointment.hospitalId
            : appointment.hospitalId?.hospitalId;
    if (!hospitalId) return null;
    return Hospital.findOne({ hospitalId }).select('location name hospitalId').lean();
}

const APPOINTMENT_POPULATE = [
    {
        path: 'patientId',
        select: 'addresses userId',
        foreignField: 'userId',
    },
    {
        path: 'hospitalId',
        select: 'location name hospitalId',
        foreignField: 'hospitalId',
    },
];

export class BatchOrchestrator {
    static BATCH_SIZE = BATCH_SIZE;
    static BUFFER_MINUTES = BATCH_BUFFER_MINUTES;

    static async assignBatchNumber(doctorId, appointmentDate, appointmentTime, tokenNumber) {
        const batchNumber = Math.ceil(tokenNumber / BATCH_SIZE);
        logInfo('Batch number assigned', {
            doctorId,
            appointmentDate: new Date(appointmentDate).toISOString().split('T')[0],
            appointmentTime,
            tokenNumber,
            batchNumber,
        });
        return batchNumber;
    }

    /**
     * Lowest batch number that still has patients waiting (pending or in transit after notify).
     */
    static async getActiveBatchNumber(doctorId, appointmentDate, appointmentTime) {
        const docs = await appointments
            .find({
                doctorId,
                appointmentDate,
                appointmentTime,
                status: 'Scheduled',
                batchNumber: { $exists: true, $ne: null },
            })
            .select('batchNumber batchStatus')
            .lean();

        if (!docs.length) return null;

        const byBatch = new Map();
        for (const doc of docs) {
            if (!byBatch.has(doc.batchNumber)) byBatch.set(doc.batchNumber, []);
            byBatch.get(doc.batchNumber).push(doc.batchStatus);
        }

        const sorted = [...byBatch.keys()].sort((a, b) => a - b);
        for (const batchNumber of sorted) {
            const statuses = byBatch.get(batchNumber);
            const hasOpen = statuses.some((s) => s === 'pending' || s === 'sent');
            if (hasOpen) return batchNumber;
        }
        return null;
    }

    static async loadPendingTimeToLeaveAppointments(now = new Date()) {
        const { start: today, end: dayEnd } = getHospitalCalendarDayBounds(now);
        return appointments
            .find({
                appointmentDate: { $gte: today, $lt: dayEnd },
                status: 'Scheduled',
                batchStatus: 'pending',
                patientAddress: { $exists: true, $ne: null },
            })
            .populate(APPOINTMENT_POPULATE);
    }

    static hospitalIdOf(appointment) {
        if (!appointment?.hospitalId) return undefined;
        return typeof appointment.hospitalId === 'string'
            ? appointment.hospitalId
            : appointment.hospitalId.hospitalId;
    }

    static summarizeTimeToLeaveItem(appointment, now, activeBatch) {
        const appointmentStart = getAppointmentStartUtc(appointment);
        const patientAddress = resolvePatientAddress(appointment);
        const hospitalCoords = appointment.hospitalId?.location?.coordinates;
        const departureAt = appointment.suggestedDepartureAt
            ? new Date(appointment.suggestedDepartureAt)
            : null;

        let dueNow = false;
        let skipReason = null;

        if (!patientAddress?.origin || !hospitalCoords) {
            skipReason = 'missing_location';
        } else if (activeBatch == null || appointment.batchNumber !== activeBatch) {
            skipReason = 'not_active_batch';
        } else if (!appointmentStart || Number.isNaN(appointmentStart.getTime())) {
            skipReason = 'invalid_slot';
        } else if (now >= appointmentStart) {
            skipReason = 'slot_already_started';
        } else if (!departureAt) {
            skipReason = 'needs_eta_compute';
        } else if (now < departureAt) {
            skipReason = 'before_departure_window';
        } else {
            dueNow = true;
        }

        const minutesUntilLeave = departureAt
            ? Math.round((departureAt.getTime() - now.getTime()) / 60000)
            : null;

        return {
            appointmentId: appointment.appointmentId,
            patientId: resolvePatientUserId(appointment.patientId) || appointment.patientId,
            doctorId: appointment.doctorId,
            hospitalId: this.hospitalIdOf(appointment),
            batchNumber: appointment.batchNumber ?? null,
            activeBatch: activeBatch ?? null,
            appointmentTime: appointment.appointmentTime,
            suggestedDepartureAt: departureAt ? departureAt.toISOString() : null,
            suggestedDepartureAtIst: departureAt ? toIstIsoString(departureAt) : null,
            minutesUntilLeave,
            dueNow,
            skipReason,
        };
    }

    /**
     * Preview today's pending "Time to Leave" notifications without sending.
     */
    static async listPendingTimeToLeave() {
        const now = new Date();
        const pendingAppointments = await this.loadPendingTimeToLeaveAppointments(now);
        const activeBatchCache = new Map();
        const items = [];

        for (const appointment of pendingAppointments) {
            const cacheKey = slotCacheKey(
                appointment.doctorId,
                appointment.appointmentDate,
                appointment.appointmentTime
            );
            if (!activeBatchCache.has(cacheKey)) {
                activeBatchCache.set(
                    cacheKey,
                    await this.getActiveBatchNumber(
                        appointment.doctorId,
                        appointment.appointmentDate,
                        appointment.appointmentTime
                    )
                );
            }

            items.push(
                this.summarizeTimeToLeaveItem(appointment, now, activeBatchCache.get(cacheKey))
            );
        }

        return {
            pendingCount: items.length,
            dueCount: items.filter((item) => item.dueNow).length,
            now: now.toISOString(),
            nowIst: toIstIsoString(now),
            items,
        };
    }

    /**
     * Manually send "Time to Leave" for pending appointments.
     * force=true skips the ETA wait (still requires batchStatus pending).
     */
    static async triggerPendingTimeToLeave({ appointmentId = null, force = false } = {}) {
        if (!appointmentId && !force) {
            return this.processETABasedNotifications();
        }

        const now = new Date();
        let pendingAppointments = await this.loadPendingTimeToLeaveAppointments(now);

        if (appointmentId) {
            pendingAppointments = pendingAppointments.filter(
                (appt) => appt.appointmentId === appointmentId
            );

            if (pendingAppointments.length === 0) {
                const one = await appointments
                    .findOne({
                        appointmentId,
                        status: 'Scheduled',
                        batchStatus: 'pending',
                    })
                    .populate(APPOINTMENT_POPULATE);

                if (!one) {
                    throw new Error(
                        `No pending scheduled appointment found for ${appointmentId}`
                    );
                }
                pendingAppointments = [one];
            }
        }

        const activeBatchCache = new Map();
        const results = [];

        for (const appointment of pendingAppointments) {
            try {
                if (!force) {
                    const cacheKey = slotCacheKey(
                        appointment.doctorId,
                        appointment.appointmentDate,
                        appointment.appointmentTime
                    );
                    if (!activeBatchCache.has(cacheKey)) {
                        activeBatchCache.set(
                            cacheKey,
                            await this.getActiveBatchNumber(
                                appointment.doctorId,
                                appointment.appointmentDate,
                                appointment.appointmentTime
                            )
                        );
                    }
                    const activeBatch = activeBatchCache.get(cacheKey);
                    if (activeBatch == null || appointment.batchNumber !== activeBatch) {
                        results.push({
                            appointmentId: appointment.appointmentId,
                            skipped: true,
                            skipReason: 'not_active_batch',
                            tokensSent: 0,
                        });
                        continue;
                    }
                }

                const result = await this.triggerBatchNotification(appointment, {
                    immediate: force,
                });
                results.push(result);
            } catch (error) {
                logError(asError(error), {
                    job: JOB,
                    step: 'ETA.triggerPendingTimeToLeave',
                    appointmentId: appointment.appointmentId,
                });
                results.push({
                    appointmentId: appointment.appointmentId,
                    skipped: true,
                    skipReason: 'error',
                    error: error.message,
                    tokensSent: 0,
                });
            }
        }

        const sentCount = results.filter((r) => r.tokensSent > 0).length;
        const skippedCount = results.filter((r) => r.skipped).length;

        return {
            success: true,
            notificationsTriggered: sentCount,
            skippedCount,
            force,
            results,
        };
    }

    static async processETABasedNotifications() {
        try {
            const now = new Date();
            const { start: today, end: dayEnd } = getHospitalCalendarDayBounds(now);

            logInfo('ETA batch: querying appointments', {
                job: JOB,
                mongoReadyState: mongoose.connection.readyState,
                hospitalDayStartUtc: today.toISOString(),
                hospitalDayEndUtc: dayEnd.toISOString(),
            });

            const pendingAppointments = await appointments
                .find({
                    appointmentDate: { $gte: today, $lt: dayEnd },
                    status: 'Scheduled',
                    batchStatus: 'pending',
                    patientAddress: { $exists: true, $ne: null },
                })
                .populate(APPOINTMENT_POPULATE);

            const activeBatchCache = new Map();
            const results = [];

            batchDbg('cron tick', { pendingCount: pendingAppointments.length });

            for (const appointment of pendingAppointments) {
                try {
                    const cacheKey = slotCacheKey(
                        appointment.doctorId,
                        appointment.appointmentDate,
                        appointment.appointmentTime
                    );

                    if (!activeBatchCache.has(cacheKey)) {
                        activeBatchCache.set(
                            cacheKey,
                            await this.getActiveBatchNumber(
                                appointment.doctorId,
                                appointment.appointmentDate,
                                appointment.appointmentTime
                            )
                        );
                    }

                    const activeBatch = activeBatchCache.get(cacheKey);
                    if (activeBatch == null || appointment.batchNumber !== activeBatch) {
                        batchDbgVerbose('skip — not active batch', {
                            appointmentId: appointment.appointmentId,
                            batchNumber: appointment.batchNumber,
                            activeBatch,
                        });
                        continue;
                    }

                    const shouldTrigger = await this.shouldTriggerBatchNotification(appointment, now);
                    if (!shouldTrigger) continue;

                    batchDbg('triggering Time to Leave', { appointmentId: appointment.appointmentId });
                    const result = await this.triggerBatchNotification(appointment);
                    results.push(result);
                } catch (error) {
                    logError(asError(error), {
                        job: JOB,
                        step: 'ETA.perAppointment',
                        appointmentId: appointment.appointmentId,
                    });
                }
            }

            const sentCount = results.filter((r) => r.tokensSent > 0).length;
            const skippedNoFcm = results.filter((r) => r.skipped).length;

            logInfo('ETA batch processing completed', {
                notificationsTriggered: sentCount,
                skippedNoFcmTokens: skippedNoFcm,
            });

            return { success: true, notificationsTriggered: sentCount, skippedNoFcmTokens: skippedNoFcm, results };
        } catch (error) {
            logError(asError(error), { job: JOB, step: 'ETA.processETABasedNotifications' });
            throw error;
        }
    }

    static async shouldTriggerBatchNotification(appointment, now) {
        try {
            if (appointment.batchStatus !== 'pending') return false;

            const patientAddress = resolvePatientAddress(appointment);
            const hospital = await resolveHospital(appointment);

            if (!patientAddress?.origin || !hospital?.location?.coordinates) {
                logInfo('Skipping appointment - missing location data', {
                    appointmentId: appointment.appointmentId,
                });
                return false;
            }

            const appointmentStart = getAppointmentStartUtc(appointment);
            if (!appointmentStart || Number.isNaN(appointmentStart.getTime())) {
                return false;
            }

            let departureAt;
            let travelTimeMinutes;

            if (appointment.suggestedDepartureAt) {
                departureAt = new Date(appointment.suggestedDepartureAt);
                travelTimeMinutes = undefined;
            } else {
                const plan = await computeDeparturePlan({
                    appointmentDate: appointment.appointmentDate,
                    appointmentTime: appointment.appointmentTime,
                    patientAddress,
                    hospital,
                });
                departureAt = plan.suggestedDepartureAt;
                travelTimeMinutes = plan.travelTimeMinutes;
            }

            // Never send "Time to Leave" after the slot has started
            if (now >= appointmentStart) {
                logWarn('Departure window missed — slot already started', {
                    job: JOB,
                    appointmentId: appointment.appointmentId,
                    slotStartIst: toIstIsoString(appointmentStart),
                    nowIst: toIstIsoString(now),
                    plannedLeaveIst: toIstIsoString(departureAt),
                });
                return false;
            }

            const shouldTrigger = now >= departureAt;

            if (shouldTrigger) {
                const minutesLate = Math.round((now.getTime() - departureAt.getTime()) / 60000);
                if (minutesLate > 2) {
                    logWarn('Departure notification is late — cron may have missed the window', {
                        job: JOB,
                        appointmentId: appointment.appointmentId,
                        minutesLate,
                        plannedLeaveIst: toIstIsoString(departureAt),
                        slotStartIst: toIstIsoString(appointmentStart),
                    });
                }
            }

            batchDbgVerbose('ETA math', {
                appointmentId: appointment.appointmentId,
                travelTimeMinutes,
                bufferMinutes: BATCH_BUFFER_MINUTES,
                departureAtIst: toIstIsoString(departureAt),
                slotStartIst: toIstIsoString(appointmentStart),
                shouldTrigger,
            });

            return shouldTrigger;
        } catch (error) {
            logError(asError(error), {
                job: JOB,
                step: 'ETA.shouldTriggerBatchNotification',
                appointmentId: appointment.appointmentId,
            });
            return false;
        }
    }

    /** Debug helper — preview leave time for an appointmentId */
    static async previewDeparture(appointmentId) {
        const appointment = await appointments
            .findOne({ appointmentId })
            .populate(APPOINTMENT_POPULATE);
        if (!appointment) throw new Error(`Appointment ${appointmentId} not found`);

        const patientAddress = resolvePatientAddress(appointment);
        const hospital = await resolveHospital(appointment);
        const plan = await computeDeparturePlan({
            appointmentDate: appointment.appointmentDate,
            appointmentTime: appointment.appointmentTime,
            patientAddress,
            hospital,
        });

        return {
            appointmentId,
            batchNumber: appointment.batchNumber,
            batchStatus: appointment.batchStatus,
            storedDepartureAt: appointment.suggestedDepartureAt,
            ...departurePlanToDebugLines(plan),
        };
    }

    /**
     * @param {object} appointment
     * @param {{ immediate?: boolean }} options - immediate=true skips ETA window (batch advance)
     */
    static async triggerBatchNotification(appointment, options = {}) {
        const { immediate = false } = options;

        try {
            if (appointment.batchStatus !== 'pending') {
                return {
                    appointmentId: appointment.appointmentId,
                    skipped: true,
                    skipReason: 'not_pending',
                    tokensSent: 0,
                };
            }

            const existingDispatch = await NotificationDispatch.findOne({
                appointmentId: appointment.appointmentId,
                type: BATCH_DEPARTURE_NOTIFICATION_TYPE,
                batchNumber: appointment.batchNumber ?? null,
                status: 'sent',
            }).lean();

            if (existingDispatch) {
                return {
                    appointmentId: appointment.appointmentId,
                    skipped: true,
                    skipReason: 'already_dispatched',
                    tokensSent: 0,
                };
            }

            const patientAddress = resolvePatientAddress(appointment);
            const hospital = await resolveHospital(appointment);

            if (!patientAddress?.origin || !hospital?.location?.coordinates) {
                throw new Error(`Missing location data for appointment ${appointment.appointmentId}`);
            }

            const plan = await computeDeparturePlan({
                appointmentDate: appointment.appointmentDate,
                appointmentTime: appointment.appointmentTime,
                patientAddress,
                hospital,
            });

            const { appointmentStart, travelTimeMinutes, suggestedDepartureAt, suggestedArrivalAt } = plan;
            const departureAt = appointment.suggestedDepartureAt
                ? new Date(appointment.suggestedDepartureAt)
                : suggestedDepartureAt;
            const now = new Date();

            if (!immediate) {
                if (now >= appointmentStart) {
                    return {
                        appointmentId: appointment.appointmentId,
                        skipped: true,
                        skipReason: 'slot_already_started',
                        tokensSent: 0,
                    };
                }
                if (now < departureAt) {
                    return {
                        appointmentId: appointment.appointmentId,
                        skipped: true,
                        skipReason: 'before_departure_window',
                        tokensSent: 0,
                    };
                }
            }

            const coords = hospital.location.coordinates;
            const destinationLat = coords[1];
            const destinationLng = coords[0];
            const sourceLat = patientAddress.origin.lat;
            const sourceLng = patientAddress.origin.lng;
            const patientUserId = resolvePatientUserId(appointment.patientId);
            const userTokens = await UserToken.find({ userId: patientUserId, isActive: true });

            const hospitalIdStr = hospital.hospitalId ?? undefined;

            if (userTokens.length === 0) {
                logWarn('ETA departure notification skipped — no active FCM tokens', {
                    appointmentId: appointment.appointmentId,
                    patientUserId,
                });

                await NotificationDispatch.updateOne(
                    {
                        appointmentId: appointment.appointmentId,
                        type: BATCH_DEPARTURE_NOTIFICATION_TYPE,
                        batchNumber: appointment.batchNumber ?? null,
                    },
                    {
                        $setOnInsert: {
                            patientId: patientUserId,
                            hospitalId: hospitalIdStr,
                            doctorId: appointment.doctorId ?? undefined,
                            appointmentAt: appointmentStart,
                            suggestedDepartureTime: departureAt,
                            travelTimeMinutes,
                            tokensTargeted: 0,
                            tokensSent: 0,
                            status: 'skipped',
                            skipReason: 'no_fcm_tokens',
                            dispatchedAt: new Date(),
                        },
                    },
                    { upsert: true }
                ).catch(() => {});

                return {
                    appointmentId: appointment.appointmentId,
                    patientId: patientUserId,
                    batchNumber: appointment.batchNumber,
                    travelTimeMinutes,
                    tokensSent: 0,
                    skipped: true,
                    skipReason: 'no_fcm_tokens',
                };
            }

            for (const tokenDoc of userTokens) {
                const fcmPayload = {
                    token: tokenDoc.fcmToken,
                    notification: {
                        title: 'Time to Leave!',
                        body: `Leave now to reach ${hospital.name} in ~${travelTimeMinutes} minutes. Your appointment is at ${appointment.appointmentTime}.`,
                    },
                    data: {
                        appointmentId: appointment.appointmentId,
                        type: BATCH_DEPARTURE_NOTIFICATION_TYPE,
                        travelTimeMinutes: travelTimeMinutes.toString(),
                        batchNumber: appointment.batchNumber?.toString() || '1',
                        hospitalName: hospital.name,
                        hospitalId: hospitalIdStr ?? '',
                        appointmentTime: appointment.appointmentTime,
                        deeplink: `app://appointment/${appointment.appointmentId}`,
                        suggestedDepartureTime: departureAt.toISOString(),
                        sourceLat: String(sourceLat),
                        sourceLng: String(sourceLng),
                        destinationLat: String(destinationLat),
                        destinationLng: String(destinationLng),
                    },
                };
                const messageId = await admin.messaging().send(fcmPayload);
                await appendNotificationSentToToken(tokenDoc._id, {
                    messageId,
                    notification: fcmPayload.notification,
                    data: fcmPayload.data,
                    kind: BATCH_DEPARTURE_NOTIFICATION_TYPE,
                    appointmentId: appointment.appointmentId,
                    patientId: patientUserId,
                    hospitalId: hospitalIdStr,
                    doctorId: appointment.doctorId ?? undefined,
                    travelTimeMinutes,
                    batchNumber: appointment.batchNumber?.toString() || '1',
                    suggestedDepartureTime: departureAt.toISOString(),
                });
            }

            const claimed = await appointments.updateOne(
                { appointmentId: appointment.appointmentId, batchStatus: 'pending' },
                {
                    batchStatus: 'sent',
                    suggestedArrivalAt,
                    suggestedDepartureAt: departureAt,
                }
            );

            if (claimed.modifiedCount === 0) {
                logWarn('Batch departure send completed but appointment was no longer pending', {
                    appointmentId: appointment.appointmentId,
                });
            }

            await NotificationDispatch.updateOne(
                {
                    appointmentId: appointment.appointmentId,
                    type: BATCH_DEPARTURE_NOTIFICATION_TYPE,
                    batchNumber: appointment.batchNumber ?? null,
                },
                {
                    $setOnInsert: {
                        patientId: patientUserId,
                        hospitalId: hospitalIdStr,
                        doctorId: appointment.doctorId ?? undefined,
                        appointmentAt: appointmentStart,
                        suggestedDepartureTime: departureAt,
                        travelTimeMinutes,
                        tokensTargeted: userTokens.length,
                        tokensSent: userTokens.length,
                        status: 'sent',
                        dispatchedAt: new Date(),
                        meta: { hospitalName: hospital.name, immediate },
                    },
                },
                { upsert: true }
            ).catch(() => {});

            logInfo('Batch notification sent', {
                appointmentId: appointment.appointmentId,
                patientId: patientUserId,
                batchNumber: appointment.batchNumber,
                travelTimeMinutes,
                tokensSent: userTokens.length,
                immediate,
            });

            return {
                appointmentId: appointment.appointmentId,
                patientId: patientUserId,
                batchNumber: appointment.batchNumber,
                travelTimeMinutes,
                tokensSent: userTokens.length,
                skipped: false,
            };
        } catch (error) {
            logError(asError(error), {
                job: JOB,
                step: 'ETA.triggerBatchNotification',
                appointmentId: appointment.appointmentId,
            });
            throw error;
        }
    }

    /**
     * Called after QR scan or batch check-in API — updates batch state and may release next wave.
     */
    static async onCheckIn(appointmentId) {
        const appointment = await appointments.findOne({ appointmentId });
        if (!appointment) {
            throw new Error(`Appointment ${appointmentId} not found`);
        }

        if (appointment.batchStatus !== 'arrived') {
            await appointments.updateOne(
                { appointmentId },
                {
                    batchStatus: 'arrived',
                    isCheckedIn: true,
                    ...(appointment.checkInTime ? {} : { checkInTime: new Date() }),
                }
            );
        }

        const shouldAdvance = await this.shouldAdvanceToNextBatch(appointment);

        if (shouldAdvance) {
            await this.advanceToNextBatch(
                appointment.doctorId,
                appointment.appointmentDate,
                appointment.appointmentTime,
                appointment.batchNumber
            );
        }

        logInfo('Check-in handled for batch orchestration', {
            appointmentId,
            batchNumber: appointment.batchNumber,
            shouldAdvance,
        });

        return {
            success: true,
            appointmentId,
            shouldAdvance,
            message: shouldAdvance ? 'Advanced to next batch' : 'Check-in processed',
        };
    }

    /** @deprecated Use onCheckIn — kept for API compatibility */
    static async handleCheckIn(appointmentId) {
        return this.onCheckIn(appointmentId);
    }

    /**
     * Release next batch on first check-in in the current batch (per product spec).
     */
    static async shouldAdvanceToNextBatch(appointment) {
        try {
            const arrivedCount = await appointments.countDocuments({
                doctorId: appointment.doctorId,
                appointmentDate: appointment.appointmentDate,
                appointmentTime: appointment.appointmentTime,
                batchNumber: appointment.batchNumber,
                batchStatus: 'arrived',
            });
            return arrivedCount === 1;
        } catch (error) {
            logError(asError(error), {
                job: JOB,
                step: 'shouldAdvanceToNextBatch',
                appointmentId: appointment.appointmentId,
            });
            return false;
        }
    }

    static async advanceToNextBatch(doctorId, appointmentDate, appointmentTime, completedBatchNumber) {
        try {
            if (completedBatchNumber == null) {
                logWarn('advanceToNextBatch called without completedBatchNumber — skipping', {
                    doctorId,
                    appointmentDate,
                    appointmentTime,
                });
                return null;
            }

            const nextBatchNumber = completedBatchNumber + 1;

            const nextBatchAppointments = await appointments
                .find({
                    doctorId,
                    appointmentDate,
                    appointmentTime,
                    batchNumber: nextBatchNumber,
                    batchStatus: 'pending',
                    status: 'Scheduled',
                })
                .populate(APPOINTMENT_POPULATE);

            if (!nextBatchAppointments.length) {
                logInfo('No pending appointments in next batch', {
                    doctorId,
                    appointmentDate,
                    appointmentTime,
                    nextBatchNumber,
                });
                return {
                    success: true,
                    nextBatchNumber,
                    appointmentsTriggered: 0,
                    results: [],
                };
            }

            const results = [];
            for (const appt of nextBatchAppointments) {
                try {
                    const result = await this.triggerBatchNotification(appt, { immediate: true });
                    results.push(result);
                } catch (error) {
                    logError(asError(error), {
                        job: JOB,
                        step: 'advanceToNextBatch.perAppointment',
                        appointmentId: appt.appointmentId,
                    });
                }
            }

            logInfo('Advanced to next batch', {
                doctorId,
                appointmentDate: new Date(appointmentDate).toISOString().split('T')[0],
                appointmentTime,
                nextBatchNumber,
                appointmentsTriggered: results.filter((r) => r.tokensSent > 0).length,
            });

            return {
                success: true,
                nextBatchNumber,
                appointmentsTriggered: results.filter((r) => r.tokensSent > 0).length,
                results,
            };
        } catch (error) {
            logError(asError(error), {
                job: JOB,
                step: 'advanceToNextBatch',
                doctorId,
                appointmentDate,
                appointmentTime,
            });
            throw error;
        }
    }

    static async handleNoShows() {
        try {
            const now = new Date();
            const cutoff = new Date(now.getTime() - BATCH_NO_SHOW_MINUTES * 60 * 1000);

            const noShowAppointments = await appointments.find({
                batchStatus: 'sent',
                suggestedArrivalAt: { $lt: cutoff },
                isCheckedIn: { $ne: true },
            });

            logInfo('No-show detection started', {
                noShowAppointments: noShowAppointments.length,
                cutoffUtc: cutoff.toISOString(),
            });

            const results = [];
            const advancedSlots = new Set();

            for (const appointment of noShowAppointments) {
                try {
                    await appointments.updateOne(
                        { appointmentId: appointment.appointmentId },
                        { batchStatus: 'no_show' }
                    );

                    const advanceKey = slotCacheKey(
                        appointment.doctorId,
                        appointment.appointmentDate,
                        appointment.appointmentTime
                    );
                    const slotAdvanceKey = `${advanceKey}|${appointment.batchNumber}`;

                    let advanceResult = null;
                    if (!advancedSlots.has(slotAdvanceKey)) {
                        advanceResult = await this.advanceToNextBatch(
                            appointment.doctorId,
                            appointment.appointmentDate,
                            appointment.appointmentTime,
                            appointment.batchNumber
                        );
                        advancedSlots.add(slotAdvanceKey);
                    }

                    results.push({
                        appointmentId: appointment.appointmentId,
                        patientId: appointment.patientId,
                        batchNumber: appointment.batchNumber,
                        advanced: !!advanceResult,
                    });
                } catch (error) {
                    logError(asError(error), {
                        job: JOB,
                        step: 'noShow.perAppointment',
                        appointmentId: appointment.appointmentId,
                    });
                }
            }

            logInfo('No-show detection completed', { noShowsDetected: results.length });

            return { success: true, noShowsDetected: results.length, results };
        } catch (error) {
            logError(asError(error), { job: JOB, step: 'handleNoShows' });
            throw error;
        }
    }
}
