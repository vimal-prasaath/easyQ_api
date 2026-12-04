
import  {generateQR} from "../util/qrGemnerator.js"
import { parseAppointmentQr } from "../util/appointmentQr.js"
import { resolveBookedHospitalMember } from "../util/hospitalScanner.js"
import Appointment from '../model/appointment.js'
import User from '../model/userProfile.js'
import { EasyQError } from '../config/error.js';
import { httpStatusCode } from '../util/statusCode.js';
import { qrLogger, logApiRequest, logApiResponse, logDatabaseOperation, logPerformance } from '../config/logger.js';
import {
    formatIstTimeDisplay,
    getIstStartOfToday,
    isSameIstCalendarDay,
    withIstTimestamps,
} from '../util/istDateTime.js';

export async function qrGeneator(req, res ,next) {
   const { userId, appointmentId } = req.body;
   const startTime = Date.now();
   
   // Log API request
   logApiRequest(req, { action: 'generate_qr' });

    try {
        qrLogger.info('QR code generation started', {
            userId: req.user?.userId,
            requestUserId: userId,
            appointmentId
        });

        if (!userId || !appointmentId) {
            qrLogger.warn('QR generation failed: Missing required parameters', {
                userId: req.user?.userId,
                providedUserId: userId,
                providedAppointmentId: appointmentId
            });
            return next(new EasyQError(
                'ValidationError',
                httpStatusCode.BAD_REQUEST,
                true,
                'User ID and Appointment ID are required.'
            ));
        }

        const patientData = await User.findOne({ userId: userId });
        logDatabaseOperation('findOne', 'User', { userId }, patientData ? [patientData] : []);

        const appointment = await Appointment.findOne({ appointmentId: appointmentId });
        logDatabaseOperation('findOne', 'Appointment', { appointmentId }, appointment ? [appointment] : []);

        if (!patientData) {
            qrLogger.warn('QR generation failed: Patient not found', {
                userId: req.user?.userId,
                searchedUserId: userId
            });
            return next(new EasyQError(
                'NotFoundError',
                httpStatusCode.NOT_FOUND,
                true,
                'Patient not found with the provided user ID.'
            ));
        }
        if (!appointment) {
            qrLogger.warn('QR generation failed: Appointment not found', {
                userId: req.user?.userId,
                searchedAppointmentId: appointmentId
            });
            return next(new EasyQError(
                'NotFoundError',
                httpStatusCode.NOT_FOUND,
                true,
                'Appointment not found with the provided appointment ID.'
            ));
        }

        if (String(appointment.patientId) !== String(patientData.userId)) {
            return next(new EasyQError(
                'ValidationError',
                httpStatusCode.BAD_REQUEST,
                true,
                'This user does not match the booked appointment.'
            ));
        }
        if (appointment.tokenNumber == null || !appointment.tokenDisplay) {
            return next(new EasyQError(
                'ValidationError',
                httpStatusCode.BAD_REQUEST,
                true,
                'A booked token is required before a QR code can be generated.'
            ));
        }

        const dataToEncodeObject = {
            userId: patientData.userId.toString(),
            appointmentId: appointment.appointmentId.toString(),
            hospitalId: appointment.hospitalId.toString(),
            tokenNumber: appointment.tokenNumber,
            tokenDisplay: appointment.tokenDisplay,
        };
        const { qrCodeDataUrl, qrPayload } = await generateQR(dataToEncodeObject);

        const updatedAppointment = await Appointment.findOneAndUpdate(
            { appointmentId: appointmentId },
            { qrCodeDataUrl: qrCodeDataUrl },
            { new: true, runValidators: true }
        );
        logDatabaseOperation('findOneAndUpdate', 'Appointment', { appointmentId }, updatedAppointment ? [updatedAppointment] : []);

        const responseData = {
            message: 'QR code generated and attached to appointment successfully.',
            qrCode: qrCodeDataUrl,
            qrPayload
        };

        qrLogger.info('QR code generated successfully', {
            userId: req.user?.userId,
            patientId: patientData.userId,
            appointmentId: appointment.appointmentId
        });

        // Log performance
        logPerformance('QR Code Generation', Date.now() - startTime, {
            appointmentId,
            userId: req.user?.userId
        });

        // Log API response
        logApiResponse(req, res, responseData, { 
            action: 'generate_qr_success',
            appointmentId 
        });

        res.status(httpStatusCode.OK).json(responseData);

    } catch (error) {
        qrLogger.error('QR code generation error', {
            error: error.message,
            stack: error.stack,
            userId: req.user?.userId,
            requestUserId: userId,
            appointmentId
        });

        if (error instanceof EasyQError) {
            return next(error);
        }
        if (error.name === 'CastError') {
            return next(new EasyQError(
                'InvalidInputError',
                httpStatusCode.BAD_REQUEST,
                true,
                `Invalid ID format provided.`
            ));
        }
        next(new EasyQError(
            'InternalServerError',
            httpStatusCode.INTERNAL_SERVER_ERROR,
            false,
            `Failed to generate or store QR code: ${error.message}`
        ));
    }
}



const dateWithoutTimezone = (dateInfo) => {
    const date = new Date(dateInfo);
  const tzoffset = date.getTimezoneOffset() * 60000; //offset in milliseconds
  const withoutTimezone = new Date(date.valueOf() - tzoffset)
    .toISOString()
    .slice(0, -1);
  return new Date(withoutTimezone).toLocaleDateString();
};

export async function scanAppointmentQr(req, res, next) {
    try {
        const raw = req.body?.qrPayload || req.body?.qrContent;
        req.qrClaims = parseAppointmentQr(raw);
        return getQRCode(req, res, next);
    } catch (error) {
        return next(error);
    }
}

export async function getQRCode(req,res,next){
    const userId = req.qrClaims?.userId || req.query.userId;
    const appointmentId = req.qrClaims?.appointmentId || req.query.appointmentId;
    const startTime = Date.now();
    let scanner;

    // Log API request
    logApiRequest(req, { action: 'qr_scan_checkin_checkout' });

    try {
        scanner = await resolveBookedHospitalMember(req);

        qrLogger.info('QR code scan started', {
            userId: scanner.userId,
            scannerRole: scanner.role,
            scannerHospitalId: scanner.hospitalId,
            scannedUserId: userId,
            appointmentId
        });

        if (!userId || !appointmentId) {
            qrLogger.warn('QR scan failed: Missing required parameters', {
                userId: scanner.userId,
                providedUserId: userId,
                providedAppointmentId: appointmentId
            });
            return next(new EasyQError(
                'ValidationError',
                httpStatusCode.BAD_REQUEST,
                true,
                'User ID and Appointment ID are required as query parameters.'
            ));
        }

        const userData = await User.findOne({ userId: userId });
        logDatabaseOperation('findOne', 'User', { userId }, userData ? [userData] : []);

        const appointmentData = await Appointment.findOne({ appointmentId: appointmentId });
        logDatabaseOperation('findOne', 'Appointment', { appointmentId }, appointmentData ? [appointmentData] : []);

        if (!userData) {
            qrLogger.warn('QR scan failed: User not found', {
                userId: scanner.userId,
                searchedUserId: userId
            });
            return next(new EasyQError(
                'NotFoundError',
                httpStatusCode.NOT_FOUND,
                true,
                'User not found with the provided ID.'
            ));
        }
        if (!appointmentData) {
            qrLogger.warn('QR scan failed: Appointment not found', {
                userId: scanner.userId,
                searchedAppointmentId: appointmentId
            });
            return next(new EasyQError(
                'NotFoundError',
                httpStatusCode.NOT_FOUND,
                true,
                'Appointment not found with the provided ID.'
            ));
        }

        if (String(appointmentData.patientId) !== String(userData.userId)) {
            return next(new EasyQError(
                'ValidationError',
                httpStatusCode.BAD_REQUEST,
                true,
                'This QR does not belong to the booked patient.'
            ));
        }

        if (appointmentData.tokenNumber == null || !appointmentData.tokenDisplay) {
            qrLogger.warn('QR scan failed: Appointment has no booked token', {
                userId: scanner.userId,
                appointmentId
            });
            return next(new EasyQError(
                'ValidationError',
                httpStatusCode.BAD_REQUEST,
                true,
                'This appointment does not have a booked token, so it cannot be scanned.'
            ));
        }

        const qrClaims = req.qrClaims;
        if (qrClaims?.signed) {
            const tokenMatches = Number(qrClaims.tokenNumber) === Number(appointmentData.tokenNumber)
                && (!qrClaims.tokenDisplay || qrClaims.tokenDisplay === appointmentData.tokenDisplay);
            if (!tokenMatches) {
                return next(new EasyQError(
                    'ValidationError',
                    httpStatusCode.BAD_REQUEST,
                    true,
                    'This QR does not match the patient’s booked token.'
                ));
            }
        }

        if (String(scanner.hospitalId) !== String(appointmentData.hospitalId)) {
            qrLogger.warn('QR scan failed: Scanner is not a member of the booked hospital', {
                userId: scanner.userId,
                scannerHospitalId: scanner.hospitalId,
                appointmentHospitalId: appointmentData.hospitalId,
                appointmentId
            });
            return next(new EasyQError(
                'AuthorizationError',
                httpStatusCode.FORBIDDEN,
                true,
                'Only members of the hospital where this appointment is booked can scan this QR.'
            ));
        }

        // Validate appointment has valid hospital entry
        if (!appointmentData.hospitalId || !appointmentData.hospitalName) {
            qrLogger.warn('QR scan failed: Appointment has no valid hospital', {
                userId: scanner.userId,
                appointmentId: appointmentId,
                hospitalId: appointmentData.hospitalId,
                hospitalName: appointmentData.hospitalName
            });
            return next(new EasyQError(
                'ValidationError',
                httpStatusCode.BAD_REQUEST,
                true,
                'Appointment does not have a valid hospital associated with it.'
            ));
        }

        // Check-in/Check-out logic
        const currentTime = new Date();
        const istTodayStart = getIstStartOfToday();

        // Validate appointment date matches current date
        const appointmentDate = new Date(appointmentData.appointmentDate);
        const appointmentDateOnly = new Date(appointmentDate);
        appointmentDateOnly.setHours(0, 0, 0, 0);
        console.log(dateWithoutTimezone(appointmentDateOnly),'====',dateWithoutTimezone(istTodayStart));
        // if (dateWithoutTimezone(appointmentDateOnly) !== dateWithoutTimezone(currentDate)) {
        //     qrLogger.warn('QR scan failed: Appointment date mismatch', {
        //         userId: scanner.userId,
        //         appointmentId: appointmentId,
        //         appointmentDate: appointmentDateOnly,
        //         currentDate: currentDate,
        //         scannedUserId: userId
        //     });
        //     return next(new EasyQError(
        //         'ValidationError',
        //         httpStatusCode.BAD_REQUEST,
        //         true,
        //         `QR scan is only allowed on the appointment date (${appointmentDateOnly.toLocaleDateString()}). Today's date is ${currentDate.toLocaleDateString()}.`
        //     ));
        // }

        let responseMessage = '';
        let updatedAppointment;
        let isCompleted = false;

        // Check if appointment is already completed for today
        if (appointmentData.checkInStatus === 'Checked-out' && 
            appointmentData.lastScannedDate && 
            isSameIstCalendarDay(appointmentData.lastScannedDate, istTodayStart)) {
            
            // Appointment already completed for today
            isCompleted = true;
            responseMessage = `Appointment already completed for today. Patient ${userData.name} was checked out at ${formatIstTimeDisplay(appointmentData.checkOutTime)}`;
            
            qrLogger.info('QR scan attempted on completed appointment', {
                userId: scanner.userId,
                patientId: userData.userId,
                appointmentId: appointmentId,
                checkOutTime: appointmentData.checkOutTime,
                lastScannedDate: appointmentData.lastScannedDate
            });
        } else if (!appointmentData.isCheckedIn) {
            // Check-in the patient
            updatedAppointment = await Appointment.findOneAndUpdate(
                { appointmentId: appointmentId },
                {
                    checkInTime: currentTime,
                    isCheckedIn: true,
                    lastScannedDate: istTodayStart,
                    checkInStatus: 'Checked-in',
                    scannedBy: scanner.userId
                },
                { new: true, runValidators: true }
            );
            logDatabaseOperation('findOneAndUpdate', 'Appointment', { appointmentId }, updatedAppointment ? [updatedAppointment] : []);

            responseMessage = `Patient ${userData.name} checked in successfully at ${formatIstTimeDisplay(currentTime)}`;
            
            qrLogger.info('Patient checked in successfully', {
                userId: scanner.userId,
                patientId: userData.userId,
                appointmentId: appointmentId,
                checkInTime: currentTime
            });

            try {
                const { BatchOrchestrator } = await import('../services/batchOrchestrator.js');
                await BatchOrchestrator.onCheckIn(appointmentId);
            } catch (batchError) {
                qrLogger.warn('Batch check-in orchestration failed after QR scan', {
                    appointmentId,
                    error: batchError.message,
                });
            }
        } else {
            // Check-out the patient
            updatedAppointment = await Appointment.findOneAndUpdate(
                { appointmentId: appointmentId },
                {
                    checkOutTime: currentTime,
                    isCheckedIn: false,
                    lastScannedDate: istTodayStart,
                    checkInStatus: 'Checked-out',
                    scannedBy: scanner.userId
                },
                { new: true, runValidators: true }
            );
            logDatabaseOperation('findOneAndUpdate', 'Appointment', { appointmentId }, updatedAppointment ? [updatedAppointment] : []);

            responseMessage = `Patient ${userData.name} checked out successfully at ${formatIstTimeDisplay(currentTime)}`;
            
            qrLogger.info('Patient checked out successfully', {
                userId: scanner.userId,
                patientId: userData.userId,
                appointmentId: appointmentId,
                checkOutTime: currentTime
            });
        }

        const rawAppointment = {
                appointmentId: isCompleted ? appointmentData.appointmentId : updatedAppointment.appointmentId,
                appointmentDate: isCompleted ? appointmentData.appointmentDate : updatedAppointment.appointmentDate,
                appointmentTime: isCompleted ? appointmentData.appointmentTime : updatedAppointment.appointmentTime,
                doctorId: isCompleted ? appointmentData.doctorId : updatedAppointment.doctorId,
                doctorName: isCompleted ? appointmentData.doctorName : updatedAppointment.doctorName,
                hospitalName: isCompleted ? appointmentData.hospitalName : updatedAppointment.hospitalName,
                slotNumber: isCompleted ? appointmentData.slotNumber : updatedAppointment.slotNumber,
                tokenNumber: isCompleted ? appointmentData.tokenNumber : updatedAppointment.tokenNumber,
                tokenDisplay: isCompleted ? appointmentData.tokenDisplay : updatedAppointment.tokenDisplay,
                checkInTime: isCompleted ? appointmentData.checkInTime : updatedAppointment.checkInTime,
                checkOutTime: isCompleted ? appointmentData.checkOutTime : updatedAppointment.checkOutTime,
                isCheckedIn: isCompleted ? appointmentData.isCheckedIn : updatedAppointment.isCheckedIn,
                checkInStatus: isCompleted ? appointmentData.checkInStatus : updatedAppointment.checkInStatus,
                lastScannedDate: isCompleted ? appointmentData.lastScannedDate : updatedAppointment.lastScannedDate
            };

        const responseData = {
            message: responseMessage,
            user: {
                userId: userData.userId,
                name: userData.name,
                email: userData.email
            },
            appointmentDetails: withIstTimestamps(rawAppointment),
            scanInfo: {
                scannedAt: currentTime,
                scannedBy: scanner.userId,
                action: isCompleted ? 'Already Completed' : (updatedAppointment.isCheckedIn ? 'Check-in' : 'Check-out')
            }
        };

        // Log performance
        logPerformance('QR Code Scan', Date.now() - startTime, {
            appointmentId,
            userId: scanner.userId,
            action: isCompleted ? 'already-completed' : (updatedAppointment.isCheckedIn ? 'check-in' : 'check-out')
        });

        // Log API response
        logApiResponse(req, res, responseData, { 
            action: 'qr_scan_success',
            appointmentId,
            actionType: isCompleted ? 'already-completed' : (updatedAppointment.isCheckedIn ? 'check-in' : 'check-out')
        });

        res.status(httpStatusCode.OK).json(responseData);

    } catch (error) {
        qrLogger.error('QR code scan error', {
            error: error.message,
            stack: error.stack,
            userId: scanner?.userId,
            scannedUserId: userId,
            appointmentId
        });

        if (error instanceof EasyQError) {
            return next(error);
        }
        if (error.name === 'CastError') {
            return next(new EasyQError(
                'InvalidInputError',
                httpStatusCode.BAD_REQUEST,
                true,
                `Invalid ID format provided.`
            ));
        }
        next(new EasyQError(
            'InternalServerError',
            httpStatusCode.INTERNAL_SERVER_ERROR,
            false,
            `Failed to process QR code scan: ${error.message}`
        ));
    }
}





