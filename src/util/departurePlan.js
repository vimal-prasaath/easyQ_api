import { getEta } from '../notificationOrchestrator/services/etaService.js';
import { appointmentStartUtcFromParts } from './appointmentInstant.js';
import { toIstIsoString, formatIstTimeDisplay } from './istDateTime.js';
import { BATCH_BUFFER_MINUTES } from '../constants/batchNotification.js';

/**
 * Compute when "Time to Leave" should fire for an appointment.
 */
export async function computeDeparturePlan({
    appointmentDate,
    appointmentTime,
    patientAddress,
    hospital,
}) {
    const appointmentStart = appointmentStartUtcFromParts(appointmentDate, appointmentTime);
    if (!appointmentStart || Number.isNaN(appointmentStart.getTime())) {
        throw new Error(`Invalid appointment date/time: ${appointmentDate} ${appointmentTime}`);
    }

    if (!patientAddress?.origin || !hospital?.location?.coordinates) {
        throw new Error('Missing patient origin or hospital coordinates');
    }

    const etaResult = await getEta({
        origin: patientAddress.origin,
        destination: {
            lat: hospital.location.coordinates[1],
            lng: hospital.location.coordinates[0],
        },
        mode: 'driving',
        departureTime: 'now',
    });

    const travelTimeMinutes = Math.ceil(etaResult.durationSeconds / 60);
    const suggestedDepartureAt = new Date(
        appointmentStart.getTime() - (travelTimeMinutes + BATCH_BUFFER_MINUTES) * 60000
    );
    const suggestedArrivalAt = new Date(
        appointmentStart.getTime() - BATCH_BUFFER_MINUTES * 60000
    );

    return {
        appointmentStart,
        travelTimeMinutes,
        suggestedDepartureAt,
        suggestedArrivalAt,
        bufferMinutes: BATCH_BUFFER_MINUTES,
    };
}

export function departurePlanToDebugLines(plan, now = new Date()) {
    const departureAt = plan.suggestedDepartureAt;
    const start = plan.appointmentStart;
    const minutesUntilLeave = Math.round((departureAt - now) / 60000);
    const minutesUntilSlot = Math.round((start - now) / 60000);
    const minutesLate = now > departureAt ? Math.round((now - departureAt) / 60000) : 0;

    return {
        nowUtc: now.toISOString(),
        nowIst: formatIstTimeDisplay(now),
        slotStartIst: toIstIsoString(start),
        leaveAtIst: toIstIsoString(departureAt),
        arriveByIst: toIstIsoString(plan.suggestedArrivalAt),
        travelTimeMinutes: plan.travelTimeMinutes,
        bufferMinutes: plan.bufferMinutes,
        minutesUntilLeave,
        minutesUntilSlot,
        minutesLate,
        shouldSendNow: now >= departureAt && now < start,
        tooLateForLeave: now >= start,
    };
}
