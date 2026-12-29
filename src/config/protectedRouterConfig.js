import {
    getAllUser,
    updateUser,
    finduser,
    deleteUser,
    resetUserPassword,
    activateUser,
    getAllInActiveUser
} from "../controller/user.js";
import {login} from "../controller/login.js"
import { appointmentLimiter } from "../middleware/appointment-rate-controller.js";
import {
    createHospital,
    getHospitalDetails,
    updateFacility,
    updateReviewComment,
    hospitalFacility,
    createReviews,
    deleteHsptl,
    getAllHospitalDetails,
    updateHospitalBasicDetails,
    getHospitalDetailsBylocation,
    getAllInActiveHsptl,
    activateHsptl,
    addFacilities,
    updateFacilities
} from "../controller/hospital.js";

import {
    createDoctor,
    getDoctor,
    deleteDoctor,
    getAllDoctor,
    updateDoctor,
    meetDoctor,
    uploadDoctorImage,
    getAvailableTimeSlots
} from "../controller/doctor.js";

import {
    createNurse,
    getNurse,
    deleteNurse,
    getAllNurse,
    updateNurse,
    uploadNurseImage,
    updateNurseImageUrl
} from "../controller/nurse.js";

import {
    
    createAppointment,
    updateAppointment,
    deleteAppointment,
    processAppointment,
    getAppointmentsByDoctor,
    getAppointmentById,
    getAppointmentsByHospital,
    getAppointmentsByPatient,
    safeCreateAppointment,
    uploadAppointmentDocuments,
    deleteAppointmentDocument,
    getAppointmentDocuments,
    getAppointmentsSummary
} from "../controller/appointment.js"; 

import { searchHospital } from '../controller/searchController.js'; 

import {
    createPatientNote,
    getPatientNotesByDoctor,
    getPatientNotesByPatient,
    updatePatientNote,
    deletePatientNote
} from '../controller/patientNotes.js';


import { qrGeneator, getQRCode, scanAppointmentQr } from '../controller/qrgeneratorControllr.js'; 

import { postfavourite, getfavourite , getfavouriteById } from '../controller/favourite.js'; 

import { createQA, getQAs, updateQA, deleteQA } from '../controller/helpCenter.js'; 

import {
    createReview,
    getReviewsByDoctor,
    getDoctorRatingSummary,
    updateReview,
    updatePatientReview,
    deleteReview,
    moderateReview,
    bulkModerateReviews,
    getSuspiciousReviews
} from '../controller/review.js';

import { uploadFile, getFiles, deleteFile , downloadFile } from "../controller/uploadFile.js"; 
import {uploadMiddleware , busboyErrorHandler, uploadMultipleFilesMiddleware} from './fileConfig.js'; 
import { searchRateLimit } from '../middleware/rateLimiter.js';
import { updateOnboardingInfo, getAdminDetails, getAdminDashboard } from '../controller/admin.js';
import authenticateAdmin from '../middleware/adminAuth.js';
import adminVerificationCheck from '../middleware/adminVerificationCheck.js';

import { updateDoctorImageUrl } from '../controller/doctor.js';
import { doctorSignup, doctorLogin, doctorRefreshToken, doctorLogout, getDoctorProfile } from '../controller/doctorAuth.js';
import { authenticateDoctor } from '../middleware/doctorAuth.js';
import { signup as commonSignup, login as commonLogin, refresh as commonRefresh, logout as commonLogout } from '../controller/commonAuth.js';
import { authenticateStaff } from '../middleware/staffAuth.js';
import { nurseSignup, nurseLogin, nurseRefreshToken, nurseLogout, getNurseProfile } from '../controller/nurseAuth.js';
import { authenticateNurse } from '../middleware/nurseAuth.js';

const protectedRoutesConfig = [
    //admin
    { path: '/user', method: 'get', resourceType: 'admin', action: 'read_all', handlers: [getAllUser] },
    // { path: '/user/activate/:userId', method: 'put', resourceType: 'admin', action: 'activate', resourceIdParamName: 'userId', handlers: [activateUser] },
    { path: '/user/admins', method: 'get', resourceType: 'admin', action: 'read_inactive_users', handlers: [getAllInActiveUser] },
    
    // --- ACCOUNT MANAGEMENT ROUTES ---
    { path: '/user/:userId/activate', method: 'put', resourceType: 'user', action: 'activate', resourceIdParamName: 'userId', handlers: [activateUser] },
    
    // --- ADMIN ROUTES ---
    { path: '/admin/onboarding', method: 'put', resourceType: 'admin_profile', action: 'update_onboarding_info', handlers: [updateOnboardingInfo] },
    { path: '/admin/dashboard', method: 'post', resourceType: 'admin_profile', action: 'read_dashboard', handlers: [getAdminDashboard] },
    { path: '/admin/:adminId', method: 'get', resourceType: 'admin_profile', action: 'read', resourceIdParamName: 'adminId', handlers: [getAdminDetails] },
    
    //user
    { path: '/user/:userId', method: 'put', resourceType: 'profile', action: 'update', resourceIdParamName: 'userId', handlers: [updateUser] },
    { path: '/user/getdetails', method: 'post', resourceType: 'profile', action: 'read', handlers: [finduser] },
    { path: '/user/delete/:userId', method: 'delete', resourceType: 'profile', action: 'delete', resourceIdParamName: 'userId', handlers: [deleteUser] },
    // { path: '/user/login', method: 'post', resourceType: 'profile', action: 'read', resourceIdParamName: 'userId', handlers: [login] },
  
    // --- HOSPITAL ROUTES ---
       //hospital --> Admin Roles
    { path: '/hospital/basicDetails', method: 'post', resourceType: 'hospital', action: 'create', handlers: [createHospital] },
    { path: '/hospital/facilities', method: 'post', resourceType: 'hospital', action: 'create', handlers: [hospitalFacility] },
    { path: '/hospital/:hospitalId', method: 'delete', resourceType: 'hospital', action: 'delete', resourceIdParamName: 'hospitalId', handlers: [deleteHsptl] },
    { path: '/hospital/details/:hospitalId', method: 'put', resourceType: 'hospital', action: 'update_basic_details', resourceIdParamName: 'hospitalId', handlers: [updateHospitalBasicDetails] },
    { path: '/hospital/facilities/:hospitalId', method: 'put', resourceType: 'hospital', action: 'update_facilities_details', resourceIdParamName: 'hospitalId', handlers: [updateFacility] },
    { path: '/hospital/admin/activate', method: 'get', resourceType: 'hospital', action: 'read', handlers: [getAllInActiveHsptl] },
    { path: '/hospital/admin/activate', method: 'post', resourceType: 'hospital', action: 'read', handlers: [activateHsptl] },
    
    // --- HOSPITAL FACILITIES ROUTES ---
    { path: '/hospital/:hospitalId/facilities', method: 'post', resourceType: 'hospital_facilities', action: 'add', resourceIdParamName: 'hospitalId', handlers: [addFacilities] },
    { path: '/hospital/:hospitalId/facilities', method: 'put', resourceType: 'hospital_facilities', action: 'update', resourceIdParamName: 'hospitalId', handlers: [updateFacilities] },
    
        //hospital --> User Roles 
    { path: '/hospital/review/:hospitalId', method: 'put', resourceType: 'hospital_review', action: 'update_review_details', resourceIdParamName: 'hospitalId', handlers: [updateReviewComment] },
    { path: '/hospital/review', method: 'post', resourceType: 'hospital_review', action: 'create', handlers: [createReviews] },
    { path: '/hospital/:userId/:hospitalId', method: 'get', resourceType: 'hospital', action: 'read', resourceIdParamName: 'hospitalId', handlers: [getHospitalDetails] },
    { path: '/hospital/location', method: 'post', resourceType: 'hospital', action: 'read_by_location', handlers: [getHospitalDetailsBylocation] },
    { path: '/hospital', method: 'get', resourceType: 'hospital', action: 'read_all', handlers: [getAllHospitalDetails] },
    { path: '/hospital/public', method: 'get', resourceType: 'hospital', action: 'read_all_public', handlers: [getAllHospitalDetails] },

    // --- DOCTOR ROUTES ---
    { path: '/doctor/add', method: 'post', resourceType: 'doctor', action: 'create', handlers: [authenticateAdmin, adminVerificationCheck, createDoctor] },
    { path: '/doctor/get', method: 'post', resourceType: 'profile', action: 'read', handlers: [getDoctor] },
    { path: '/doctor/update', method: 'put', resourceType: 'profile', action: 'update', handlers: [updateDoctor] },
    { path: '/doctor/delete', method: 'delete', resourceType: 'doctor', action: 'delete', handlers: [authenticateAdmin, adminVerificationCheck, deleteDoctor] },
    { path: '/doctor/all/:hospitalId', method: 'get', resourceType: 'doctor', action: 'read_all_in_hospital', resourceIdParamName: 'hospitalId', handlers: [getAllDoctor] },
    { path: '/doctor/meet', method: 'post', resourceType: 'doctor', action: 'read_all_in_hospital', resourceIdParamName: 'hospitalId', handlers: [meetDoctor] },
    { path: '/doctor/upload-image', method: 'put', resourceType: 'doctor', action: 'upload_image', handlers: [authenticateAdmin, adminVerificationCheck, uploadMiddleware, busboyErrorHandler, uploadDoctorImage] },
    { path: '/doctor/update-image-url', method: 'put', resourceType: 'doctor', action: 'update_image_url', handlers: [authenticateAdmin, updateDoctorImageUrl] },
    { path: '/doctor/available-time-slots', method: 'post', resourceType: 'doctor', action: 'get_available_time_slots', handlers: [getAvailableTimeSlots] },
    
    // --- DOCTOR AUTHENTICATION ROUTES ---
    { path: '/doctor/signup', method: 'post', resourceType: 'doctor_auth', action: 'signup', handlers: [doctorSignup] },
    { path: '/doctor/login', method: 'post', resourceType: 'doctor_auth', action: 'login', handlers: [doctorLogin] },
    { path: '/doctor/refresh', method: 'post', resourceType: 'doctor_auth', action: 'refresh', handlers: [doctorRefreshToken] },
    { path: '/doctor/logout', method: 'post', resourceType: 'doctor_auth', action: 'logout', handlers: [authenticateDoctor, doctorLogout] },
    { path: '/doctor/profile', method: 'get', resourceType: 'doctor_auth', action: 'get_profile', handlers: [authenticateDoctor, getDoctorProfile] },
    
    // --- COMMON AUTHENTICATION ROUTES ---
    { path: '/auth/signup', method: 'post', resourceType: 'common_auth', action: 'signup', handlers: [commonSignup] },
    { path: '/auth/login', method: 'post', resourceType: 'common_auth', action: 'login', handlers: [commonLogin] },
    { path: '/auth/refresh', method: 'post', resourceType: 'common_auth', action: 'refresh', handlers: [commonRefresh] },
    { path: '/auth/logout', method: 'post', resourceType: 'common_auth', action: 'logout', handlers: [authenticateStaff, commonLogout] },
    
    // --- NURSE ROUTES ---
    { path: '/nurse/add', method: 'post', resourceType: 'nurse', action: 'create', handlers: [authenticateAdmin, adminVerificationCheck, createNurse] },
    { path: '/nurse/get', method: 'post', resourceType: 'profile', action: 'read', handlers: [getNurse] },
    { path: '/nurse/update', method: 'put', resourceType: 'profile', action: 'update', handlers: [updateNurse] },
    { path: '/nurse/delete', method: 'delete', resourceType: 'nurse', action: 'delete', handlers: [authenticateAdmin, adminVerificationCheck, deleteNurse] },
    { path: '/nurse/all/:hospitalId', method: 'get', resourceType: 'nurse', action: 'read_all_in_hospital', resourceIdParamName: 'hospitalId', handlers: [getAllNurse] },
    { path: '/nurse/upload-image', method: 'put', resourceType: 'nurse', action: 'upload_image', handlers: [authenticateAdmin, adminVerificationCheck, uploadMiddleware, busboyErrorHandler, uploadNurseImage] },
    { path: '/nurse/update-image-url', method: 'put', resourceType: 'nurse', action: 'update_image_url', handlers: [authenticateAdmin, updateNurseImageUrl] },
    
    // --- NURSE AUTHENTICATION ROUTES ---
    { path: '/nurse/signup', method: 'post', resourceType: 'nurse_auth', action: 'signup', handlers: [nurseSignup] },
    { path: '/nurse/login', method: 'post', resourceType: 'nurse_auth', action: 'login', handlers: [nurseLogin] },
    { path: '/nurse/refresh', method: 'post', resourceType: 'nurse_auth', action: 'refresh', handlers: [nurseRefreshToken] },
    { path: '/nurse/logout', method: 'post', resourceType: 'nurse_auth', action: 'logout', handlers: [authenticateNurse, nurseLogout] },
    { path: '/nurse/profile', method: 'get', resourceType: 'nurse_auth', action: 'get_profile', handlers: [authenticateNurse, getNurseProfile] },
    
    // --- Appoitment ROUTES ---
    { path: '/appoitment', method: 'post', resourceType: 'appointment', action: 'create', handlers: [appointmentLimiter,createAppointment] },
    { path: '/appoitment/check', method: 'post', resourceType: 'appointment', action: 'create', handlers: [safeCreateAppointment] },
    { path: '/appoitment/process', method: 'post', resourceType: 'appointment', action: 'process_payment', handlers: [authenticateAdmin, adminVerificationCheck, processAppointment] },
    // --- APPOINTMENT SUMMARY ROUTE ---
    { path: '/appointsummary', method: 'post', resourceType: 'appointment_summary', action: 'read', handlers: [authenticateAdmin, adminVerificationCheck, getAppointmentsSummary] },
    
    { path: '/appoitment/:appointmentId', method: 'put', resourceType: 'appointment', action: 'update', resourceIdParamName: 'appointmentId', handlers: [updateAppointment] },
    { path: '/appoitment/:appointmentId', method: 'delete', resourceType: 'appointment', action: 'delete', resourceIdParamName: 'appointmentId', handlers: [deleteAppointment] },
    { path: '/appoitment/:appointmentId', method: 'get', resourceType: 'appointment', action: 'read', resourceIdParamName: 'appointmentId', handlers: [getAppointmentById] },
    { path: '/appoitment/doctor/:doctorId', method: 'get', resourceType: 'appointment', action: 'read_by_doctor', resourceIdParamName: 'doctorId', handlers: [getAppointmentsByDoctor] },
    { path: '/appoitment/hospital/:hospitalId', method: 'get', resourceType: 'appointment', action: 'read_by_hospital', resourceIdParamName: 'hospitalId', handlers: [getAppointmentsByHospital] },
    { path: '/appoitment/userId/:patientId', method: 'get', resourceType: 'appointment', action: 'read_by_patient', resourceIdParamName: 'patientId', handlers: [getAppointmentsByPatient] },
    
    // --- APPOINTMENT DOCUMENT ROUTES ---
    { path: '/appoitment/:appointmentId/documents/upload', method: 'post', resourceType: 'appointment_documents', action: 'upload', resourceIdParamName: 'appointmentId', handlers: [authenticateAdmin, adminVerificationCheck, uploadMultipleFilesMiddleware, busboyErrorHandler, uploadAppointmentDocuments] },
    { path: '/appoitment/:appointmentId/documents', method: 'get', resourceType: 'appointment_documents', action: 'read', resourceIdParamName: 'appointmentId', handlers: [authenticateAdmin, adminVerificationCheck, getAppointmentDocuments] },
    { path: '/appoitment/:appointmentId/documents', method: 'delete', resourceType: 'appointment_documents', action: 'delete', resourceIdParamName: 'appointmentId', handlers: [authenticateAdmin, adminVerificationCheck, deleteAppointmentDocument] },

    // --- SEARCH Bar ROUTES ---
    { path: '/search', method: 'post', resourceType: 'search', action: 'search_hospital', handlers: [searchRateLimit,searchHospital] },
  
    // --- PATIENT NOTES ROUTES ---
    { path: '/patient-notes', method: 'post', resourceType: 'patient_notes', action: 'create', handlers: [createPatientNote] },
    { path: '/patient-notes/doctor/:doctorId', method: 'get', resourceType: 'patient_notes', action: 'read_by_doctor', resourceIdParamName: 'doctorId', handlers: [getPatientNotesByDoctor] },
    { path: '/patient-notes/patient/:patientId', method: 'get', resourceType: 'patient_notes', action: 'read_by_patient', resourceIdParamName: 'patientId', handlers: [getPatientNotesByPatient] },
    { path: '/patient-notes/:noteId', method: 'put', resourceType: 'patient_notes', action: 'update', resourceIdParamName: 'noteId', handlers: [updatePatientNote] },
    { path: '/patient-notes/:noteId', method: 'delete', resourceType: 'patient_notes', action: 'delete', resourceIdParamName: 'noteId', handlers: [deletePatientNote] },

      // --- QR GENERATOR ROUTES ---
    { path: '/qrgenerator', method: 'post', resourceType: 'qr_code', action: 'generate', handlers: [qrGeneator] },
    { path: '/qrgenerator/scan', method: 'post', resourceType: 'qr_code', action: 'read', handlers: [scanAppointmentQr] },
    { path: '/qrgenerator/getdetails', method: 'get', resourceType: 'qr_code', action: 'read', handlers: [getQRCode] },

     // --- FAVOURITE ROUTES ---
    { path: '/favourite/addfav', method: 'post', resourceType: 'favourite', action: 'add', handlers: [postfavourite] },
    { path: '/favourite/:userId/:hospitalId', method: 'get', resourceType: 'favourite', action: 'read', resourceIdParamName: 'userId', handlers: [getfavourite] },
    { path: '/favourite/:userId', method: 'get', resourceType: 'favourite', action: 'read', resourceIdParamName: 'userId', handlers: [getfavouriteById] },
     
   // --- HELP CENTER (Q&A) ROUTES ---
    { path: '/qa', method: 'post', resourceType: 'qa', action: 'create', handlers: [createQA] },
    { path: '/qa', method: 'get', resourceType: 'qa', action: 'read_all', handlers: [getQAs] },
    { path: '/qa/:id', method: 'put', resourceType: 'qa', action: 'update', resourceIdParamName: 'id', handlers: [updateQA] },
    { path: '/qa/:id', method: 'delete', resourceType: 'qa', action: 'delete', resourceIdParamName: 'id', handlers: [deleteQA] },

     // --- REVIEW ROUTES ---
    { path: '/doctor/reviews', method: 'post', resourceType: 'review', action: 'create', handlers: [createReview] },
    { path: '/reviews/doctor/:doctorId', method: 'get', resourceType: 'review', action: 'read_by_doctor', resourceIdParamName: 'doctorId', handlers: [getReviewsByDoctor] },
    { path: '/reviews/doctor/:doctorId/summary', method: 'get', resourceType: 'review', action: 'read_doctor_summary', resourceIdParamName: 'doctorId', handlers: [getDoctorRatingSummary] },
    { path: '/reviews/patient/:patientId/doctor/:doctorId', method: 'put', resourceType: 'review', action: 'update_patient_review', resourceIdParamName: 'patientId', handlers: [updatePatientReview] },
    { path: '/reviews/:reviewId', method: 'put', resourceType: 'review', action: 'update', resourceIdParamName: 'reviewId', handlers: [updateReview] },
    { path: '/reviews/:reviewId', method: 'delete', resourceType: 'review', action: 'delete', resourceIdParamName: 'reviewId', handlers: [deleteReview] },
    // { path: '/reviews/:reviewId/moderate', method: 'patch', resourceType: 'review', action: 'moderate', resourceIdParamName: 'reviewId', handlers: [moderateReview] },
    // { path: '/reviews/bulk/moderate', method: 'patch', resourceType: 'review', action: 'bulk_moderate', handlers: [bulkModerateReviews] },
    // { path: '/reviews/admin/suspicious', method: 'get', resourceType: 'review', action: 'read_suspicious', handlers: [getSuspiciousReviews] },
      
    //upload-files
    { path: '/uploadfile', method: 'post', resourceType: 'file', action: 'upload', handlers: [uploadMiddleware,busboyErrorHandler,uploadFile] },
    { path: '/getfile', method: 'post', resourceType: 'file', action: 'read_all', handlers: [getFiles] },
    { path: '/file/download', method: 'post', resourceType: 'file', action: 'download', handlers: [downloadFile] },
    { path: '/file/delete', method: 'delete', resourceType: 'file', action: 'delete', handlers: [deleteFile] },

];

export default protectedRoutesConfig;
