import mongoose from 'mongoose';
import AdminProfile from '../model/adminProfile.js';
import Doctor from '../model/doctor.js';
import Nurse from '../model/nurse.js';
import Hospital from '../model/hospital.js';
import { compareToken } from './tokenGenerator.js';
import { EasyQError } from '../config/error.js';
import { httpStatusCode } from '../util/statusCode.js';

const MEMBER_ROLES = new Set(['admin', 'hospitaladmin', 'doctor', 'nurse']);

/**
 * The person scanning must present a hospital member access token.
 * Patients and anonymous scanner apps are rejected.
 */
export async function resolveBookedHospitalMember(req) {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
        throw new EasyQError(
            'AuthenticationError',
            httpStatusCode.UNAUTHORIZED,
            true,
            'A hospital member access token is required to scan this QR. A phone camera or generic scanner cannot check the patient in.'
        );
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
        throw new EasyQError(
            'AuthenticationError',
            httpStatusCode.UNAUTHORIZED,
            true,
            'A hospital member access token is required to scan this QR.'
        );
    }

    let decoded;
    try {
        decoded = await compareToken(token);
    } catch (error) {
        throw new EasyQError(
            'AuthenticationError',
            httpStatusCode.UNAUTHORIZED,
            true,
            error.name === 'TokenExpiredError'
                ? 'Access token has expired. Sign in again to scan.'
                : 'Invalid access token. Only a signed-in hospital member can scan this QR.'
        );
    }

    if (decoded.type === 'refresh') {
        throw new EasyQError(
            'AuthenticationError',
            httpStatusCode.UNAUTHORIZED,
            true,
            'Refresh token cannot be used to scan. Use a hospital member access token.'
        );
    }

    const role = decoded.data?.role;
    const userId = decoded.data?.userId;
    if (!userId || !MEMBER_ROLES.has(role)) {
        throw new EasyQError(
            'AuthorizationError',
            httpStatusCode.FORBIDDEN,
            true,
            'Only members of the booked hospital can scan. Patient accounts cannot scan.'
        );
    }

    let member;
    let hospitalId;
    if (role === 'admin' || role === 'hospitaladmin') {
        member = await AdminProfile.findOne({ adminId: userId }).select('adminId hospitalId isActive ownerInfo username');
        hospitalId = await resolveAdminHospitalCode(member?.hospitalId);
    } else if (role === 'doctor') {
        member = await Doctor.findOne({ doctorId: userId }).select('doctorId hospitalId name permissions.scanQr');
        hospitalId = member?.hospitalId ? String(member.hospitalId) : null;
    } else {
        member = await Nurse.findOne({ nurseId: userId }).select('nurseId hospitalId name permissions.scanQr');
        hospitalId = member?.hospitalId ? String(member.hospitalId) : null;
    }

    if (!member || !hospitalId) {
        throw new EasyQError(
            'AuthorizationError',
            httpStatusCode.FORBIDDEN,
            true,
            'This account is not a member of a hospital, so it cannot scan appointment QR codes.'
        );
    }

    if (member.isActive === false) {
        throw new EasyQError(
            'AuthorizationError',
            httpStatusCode.FORBIDDEN,
            true,
            'This hospital account is inactive and cannot scan.'
        );
    }

    if ((role === 'doctor' || role === 'nurse') && member.permissions?.scanQr?.enabled !== true) {
        throw new EasyQError(
            'AuthorizationError',
            httpStatusCode.FORBIDDEN,
            true,
            'You do not have permission to scan QR codes. Ask the hospital admin to enable scan access.'
        );
    }

    return {
        userId: String(userId),
        role: role === 'hospitaladmin' ? 'admin' : role,
        hospitalId,
        name: member.name || member.ownerInfo?.name || member.username || String(userId),
    };
}

/**
 * Admin profiles store the hospital document id. Appointments use the public code (H0001).
 */
async function resolveAdminHospitalCode(storedHospitalId) {
    if (!storedHospitalId) return null;

    const value = String(storedHospitalId);
    const looksLikeObjectId = mongoose.Types.ObjectId.isValid(value)
        && String(new mongoose.Types.ObjectId(value)) === value;

    if (looksLikeObjectId) {
        const hospital = await Hospital.findById(value).select('hospitalId');
        if (hospital?.hospitalId) return String(hospital.hospitalId);
    }

    const hospital = await Hospital.findOne({ hospitalId: value }).select('hospitalId');
    return hospital?.hospitalId ? String(hospital.hospitalId) : null;
}
