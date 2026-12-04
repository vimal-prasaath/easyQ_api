import crypto from 'crypto';
import { EasyQError } from '../config/error.js';
import { httpStatusCode } from '../util/statusCode.js';

const PREFIX = 'EASYQ1';

function signingSecret() {
    return process.env.JWT_SECRET || 'secret';
}

function signBody(body) {
    return crypto.createHmac('sha256', signingSecret()).update(body).digest('base64url');
}

/**
 * Opaque appointment QR text. This is not a URL, so a phone camera or generic
 * scanner cannot open the check-in API.
 */
export function createAppointmentQrPayload({
    userId,
    appointmentId,
    hospitalId,
    tokenNumber,
    tokenDisplay,
}) {
    if (!userId || !appointmentId || !hospitalId || tokenNumber == null || !tokenDisplay) {
        throw new EasyQError(
            'ValidationError',
            httpStatusCode.BAD_REQUEST,
            true,
            'A booked appointment token is required before a QR code can be generated.'
        );
    }

    const body = Buffer.from(JSON.stringify({
        v: 1,
        userId: String(userId),
        appointmentId: String(appointmentId),
        hospitalId: String(hospitalId),
        tokenNumber: Number(tokenNumber),
        tokenDisplay: String(tokenDisplay),
    })).toString('base64url');

    return `${PREFIX}.${body}.${signBody(body)}`;
}

export function parseAppointmentQr(raw) {
    const value = String(raw || '').trim();
    if (!value) {
        throw new EasyQError(
            'ValidationError',
            httpStatusCode.BAD_REQUEST,
            true,
            'QR payload is required.'
        );
    }

    if (value.startsWith(`${PREFIX}.`)) {
        return verifySignedPayload(value);
    }

    const legacy = parseLegacyScanUrl(value);
    if (legacy) {
        return legacy;
    }

    throw new EasyQError(
        'ValidationError',
        httpStatusCode.BAD_REQUEST,
        true,
        'Unrecognized QR code. Scan the EasyQ appointment QR from the patient app.'
    );
}

function verifySignedPayload(value) {
    const parts = value.split('.');
    if (parts.length !== 3) {
        throw invalidQr();
    }

    const [, body, signature] = parts;
    const expected = signBody(body);
    const actualBuf = Buffer.from(signature);
    const expectedBuf = Buffer.from(expected);
    if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
        throw invalidQr();
    }

    let claims;
    try {
        claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
        throw invalidQr();
    }

    if (!claims?.userId || !claims?.appointmentId || claims.tokenNumber == null) {
        throw invalidQr();
    }

    return {
        userId: String(claims.userId),
        appointmentId: String(claims.appointmentId),
        hospitalId: claims.hospitalId ? String(claims.hospitalId) : null,
        tokenNumber: Number(claims.tokenNumber),
        tokenDisplay: claims.tokenDisplay ? String(claims.tokenDisplay) : null,
        signed: true,
    };
}

function parseLegacyScanUrl(value) {
    let url;
    try {
        url = new URL(value);
    } catch {
        return null;
    }

    const userId = url.searchParams.get('userId');
    const appointmentId = url.searchParams.get('appointmentId');
    if (!userId || !appointmentId) {
        return null;
    }

    return {
        userId,
        appointmentId,
        hospitalId: null,
        tokenNumber: null,
        tokenDisplay: null,
        signed: false,
    };
}

function invalidQr() {
    return new EasyQError(
        'ValidationError',
        httpStatusCode.BAD_REQUEST,
        true,
        'Invalid or tampered QR code.'
    );
}
