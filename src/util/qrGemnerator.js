import QRCode from 'qrcode';
import { EasyQError } from '../config/error.js';
import { httpStatusCode } from '../util/statusCode.js';

/**
 * The hospital app parser only accepts this getdetails URL.
 * Check-in is still refused unless the caller is a member of the booked hospital
 * with a valid access token. A generic camera can open the link, but it cannot check in.
 */
export const generateQR = async (dataToEncodeObject) => {
    try {
        const { userId, appointmentId, hospitalId, tokenNumber, tokenDisplay } = dataToEncodeObject;

        if (!userId || !appointmentId || !hospitalId || tokenNumber == null || !tokenDisplay) {
            throw new EasyQError(
                'ValidationError',
                httpStatusCode.BAD_REQUEST,
                true,
                'A booked appointment token is required before a QR code can be generated.'
            );
        }

        const baseUrl = process.env.BASE_URL;
        if (!baseUrl) {
            throw new EasyQError(
                'ConfigurationError',
                httpStatusCode.INTERNAL_SERVER_ERROR,
                false,
                'BASE_URL is not configured in environment variables.'
            );
        }

        const url = new URL(`${String(baseUrl).replace(/\/$/, '')}/api/qrgenerator/getdetails`);
        url.searchParams.append('userId', userId);
        url.searchParams.append('appointmentId', appointmentId);
        const qrPayload = url.toString();

        const qrCodeDataUrl = await QRCode.toDataURL(qrPayload, {
            type: 'image/png',
            errorCorrectionLevel: 'H',
            width: 250,
            margin: 1,
        });
        return { qrCodeDataUrl, qrPayload };
    } catch (error) {
        if (error instanceof EasyQError) {
            throw error;
        }
        throw new EasyQError(
            'QRCodeGenerationError',
            httpStatusCode.INTERNAL_SERVER_ERROR,
            false,
            `Error generating QR code: ${error.message}`
        );
    }
};
