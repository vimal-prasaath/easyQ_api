/**
 * Generates a Postman Collection v2.1 and environment from the live EasyQ API mounts.
 * Source of truth: src/app.js + mounted route files + src/config/protectedRouterConfig.js
 *
 * Usage: node scripts/generate-postman-collection.js
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { randomUUID } from "crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DOCS = path.join(ROOT, "docs");

const COLLECTION_DESCRIPTION = `Master EasyQ API collection generated from live Express mounts.

Import: Postman → Import → this JSON, then import EasyQ_API.postman_environment.json and select "EasyQ API - Local".

Base URLs
- Local: http://localhost:3000
- Production: https://api2-cd3vrfxtha-uc.a.run.app

Path notes (live routes, not Swagger)
- Appointment CRUD is spelled /api/appoitment (typo in the mounted router).
- User-side document upload/delete is /api/appointment (correct spelling).
- Follow-up is /api/follow-up, not /api/appointment/follow-up.
- Duplicate protected-router copies of /api/admin/onboarding, dashboard, and :adminId are omitted; use Hospital Admin instead.

Auth
- Bearer tokens are attached only where runtime middleware requires them.
- Run the matching Login request first; test scripts save tokens into collection variables.
- Patient POST /api/login expects a Firebase ID token in Authorization ({{userToken}}).
- Super-admin routes are mounted without JWT middleware.

Login token capture
- Admin signup/login/refresh → adminToken, adminRefreshToken, adminId
- Doctor login/refresh → doctorToken, doctorRefreshToken
- Nurse login/refresh → nurseToken, nurseRefreshToken
- Common staff login/refresh → staffToken, staffRefreshToken
- Super admin login → superAdminToken`;

function tokenScript({ tokenVar, refreshVar, idVar, idPaths = [] }) {
  const idLines = idPaths
    .map(
      (p) =>
        `      try { const id = ${p}; if (id) pm.collectionVariables.set("${idVar}", id); } catch (e) {}`
    )
    .join("\n");
  return [
    "if (pm.response.code >= 200 && pm.response.code < 300) {",
    "  try {",
    "    const json = pm.response.json();",
    "    const data = json.data || json;",
    "    const nested = data.data || data;",
    "    const token = nested.token || data.token || json.token;",
    "    const refresh = nested.refreshToken || data.refreshToken || json.refreshToken;",
    `    if (token) pm.collectionVariables.set("${tokenVar}", token);`,
    refreshVar
      ? `    if (refresh) pm.collectionVariables.set("${refreshVar}", refresh);`
      : "",
    idVar ? idLines : "",
    "  } catch (e) {}",
    "}",
  ]
    .filter(Boolean)
    .join("\n");
}

const AUTH = {
  admin: "adminToken",
  doctor: "doctorToken",
  nurse: "nurseToken",
  staff: "staffToken",
  user: "userToken",
  superAdmin: "superAdminToken",
};

const bodies = {
  patientSignup: {
    email: "patient@example.com",
    password: "password123",
    name: "Priya Patient",
    gender: "Female",
    dateOfBirth: "1995-04-12",
    mobileNumber: "9876543210",
    role: "user",
    location: "Bengaluru",
  },
  patientLogin: { phoneNumber: "9876543210" },
  resetPassword: { userId: "{{userId}}", password: "newPassword123" },
  adminSignup: {
    email: "admin@hospital.com",
    password: "securePassword123",
    username: "hospitaladmin",
  },
  adminLogin: { email: "admin@hospital.com", password: "securePassword123" },
  refresh: { refreshToken: "{{adminRefreshToken}}" },
  doctorRefresh: { refreshToken: "{{doctorRefreshToken}}" },
  nurseRefresh: { refreshToken: "{{nurseRefreshToken}}" },
  staffRefresh: { refreshToken: "{{staffRefreshToken}}" },
  onboarding: {
    adminId: "{{adminId}}",
    ownerName: "Dr. John Doe",
    ownerMobile: "9876543210",
    ownerProof: "Aadhar",
    ownerProofNumber: "123456789012",
    hospitalName: "City General Hospital",
    hospitalType: "Hospital",
    registrationNumber: "HOSP123456",
    yearEstablished: 2010,
    address: "123 Medical Center Drive",
    city: "Mumbai",
    state: "Maharashtra",
    pincode: "400001",
    location: { coordinates: [72.8777, 19.076] },
    googleMapLink: "https://maps.google.com/?q=123+Medical+Center+Drive",
    addressName: "City General Hospital Main Building",
    origin: { lat: 19.076, lng: 72.8777 },
    fullAddress: "123 Medical Center Drive, Mumbai, Maharashtra 400001, India",
    rating: 4.5,
    userRatingsTotal: 234,
    phoneNumber: "022-12345678",
    alternativePhone: "022-12345679",
    emailAddress: "info@citygeneral.com",
    workingDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    startTime: "09:00",
    endTime: "18:00",
    openAlways: false,
    maxTokenPerDay: 100,
    unlimitedToken: false,
  },
  dashboard: { adminId: "{{adminId}}" },
  todayStats: { adminId: "{{adminId}}", date: "2026-09-15" },
  ownerInfo: {
    adminId: "{{adminId}}",
    name: "Dr. Jane Smith",
    mobile: "9876543211",
    proof: "PAN",
    proofNumber: "ABCDE1234F",
  },
  hospitalBasicInfo: {
    adminId: "{{adminId}}",
    hospitalName: "City General Hospital",
    hospitalType: "Hospital",
    phoneNumber: "022-12345678",
    workingDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    startTime: "09:00",
    endTime: "18:00",
  },
  hospitalCompleteInfo: {
    adminId: "{{adminId}}",
    hospitalId: "{{hospitalId}}",
    hospitalName: "City General Medical Center",
    hospitalType: "Hospital",
    registrationNumber: "HOSP123458",
    yearEstablished: 2015,
    address: "456 Healthcare Avenue",
    city: "Mumbai",
    state: "Maharashtra",
    pincode: "400002",
    location: { coordinates: [72.8777, 19.076] },
    phoneNumber: "022-98765432",
    workingDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    startTime: "08:00",
    endTime: "20:00",
    openAlways: false,
    maxTokenPerDay: 150,
    unlimitedToken: false,
  },
  fileUrl: {
    adminId: "{{adminId}}",
    fileUrl: "https://storage.example.com/hospitals/logo.png",
    fileName: "logo.png",
  },
  documentUrl: {
    adminId: "{{adminId}}",
    documentType: "registration",
    fileUrl: "https://storage.example.com/hospitals/registration.pdf",
    fileName: "registration.pdf",
  },
  superAdminSignup: {
    username: "superadmin",
    email: "admin@easyq.com",
    password: "password123",
  },
  superAdminLogin: { username: "superadmin", password: "password123" },
  holdAdmin: {
    holdReason: "Missing documentation",
    holdBy: "{{superAdminId}}",
    canBeApprovedLater: true,
  },
  approveAdmin: { approvedBy: "{{superAdminId}}" },
  rejectAdmin: { rejectedBy: "{{superAdminId}}", reason: "Incomplete documentation" },
  sendNotification: {
    superAdminId: "{{superAdminId}}",
    title: "Important Announcement",
    body: "This is an important message for all patients.",
    data: { action: "view" },
  },
  doctorSignup: {
    email: "sarah.johnson@hospital.com",
    password: "securePassword123",
    confirmPassword: "securePassword123",
  },
  doctorLogin: {
    email: "sarah.johnson@hospital.com",
    password: "securePassword123",
  },
  nurseSignup: {
    email: "nurse@example.com",
    password: "password123",
    confirmPassword: "password123",
  },
  nurseLogin: { email: "nurse@example.com", password: "password123" },
  staffSignup: {
    email: "user@example.com",
    password: "password123",
    confirmPassword: "password123",
  },
  staffLogin: { email: "user@example.com", password: "password123" },
  userUpdate: {
    name: "Priya Patient",
    gender: "female",
    dateOfBirth: "1995-04-12",
    email: "patient@example.com",
    mobileNumber: "9876543210",
    location: "Bengaluru",
  },
  findUser: { userId: "{{userId}}" },
  addAddress: {
    userId: "{{userId}}",
    addressName: "Home",
    origin: { lat: 12.9716, lng: 77.5946 },
    fullAddress: "123 Main Street, Bangalore, Karnataka, India",
    isDefault: true,
  },
  updateAddress: {
    addressName: "Updated Home",
    origin: { lat: 12.9716, lng: 77.5946 },
    fullAddress: "Updated address",
    isDefault: true,
  },
  hospitalBasic: {
    hospitalName: "City General Hospital",
    hospitalType: "Hospital",
    registrationNumber: "HOSP123456",
    address: "123 Medical Center Drive",
    city: "Mumbai",
    state: "Maharashtra",
    pincode: "400001",
    phoneNumber: "022-12345678",
  },
  hospitalFacilities: {
    hospitalId: "{{hospitalId}}",
    facilities: ["ICU", "Pharmacy", "Laboratory", "Radiology"],
  },
  facilitiesOnly: { facilities: ["ICU", "Pharmacy", "Laboratory"] },
  activateHospital: { hospitalId: "{{hospitalId}}" },
  hospitalReview: {
    hospitalId: "{{hospitalId}}",
    rating: 4,
    comment: "Clean facility and helpful staff",
  },
  hospitalLocation: {
    patientId: "{{userId}}",
    location: { coordinates: [77.5946, 12.9716] },
    city: "Bengaluru",
  },
  autocomplete: {
    input: "City General",
    sessionToken: "optional-session-token",
    country: "IN",
  },
  suggestHospital: {
    userId: "{{userId}}",
    hospitalName: "New Community Clinic",
    location: {
      street: "MG Road",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560001",
      country: "India",
    },
    placeId: "ChIJN1t_tDeuEmsRUsoyG83frY4",
    fullAddress: "MG Road, Bengaluru, Karnataka 560001, India",
    coordinates: { lat: 12.9716, lng: 77.5946 },
  },
  doctorAdd: {
    adminId: "{{adminId}}",
    name: "Dr. Sarah Johnson",
    email: "sarah.johnson@hospital.com",
    mobileNumber: "9876543210",
    gender: "Female",
    dateOfBirth: "1985-06-15",
    specialization: "Cardiology,General Medicine",
    qualification: ["MBBS", "MD Cardiology"],
    serviceStartDate: "2015-03-01",
    hospitalId: "{{hospitalId}}",
    consultantFee: 1500,
    status: "Available",
    unlimitedToken: false,
  },
  doctorGet: { doctorId: "{{doctorId}}" },
  doctorUpdate: {
    doctorId: "{{doctorId}}",
    consultantFee: 1800,
    status: "Available",
  },
  doctorDelete: { adminId: "{{adminId}}", doctorId: "{{doctorId}}" },
  doctorMeet: { hospitalId: "{{hospitalId}}", date: "2026-09-15" },
  doctorImageUrl: {
    adminId: "{{adminId}}",
    doctorId: "{{doctorId}}",
    fileUrl: "https://storage.example.com/doctors/photo.jpg",
    fileName: "photo.jpg",
  },
  availableSlots: { doctorId: "{{doctorId}}", date: "2026-09-15" },
  doctorDelay: {
    doctorId: "{{doctorId}}",
    date: "2026-09-15",
    startTime: "11:00",
    durationMinutes: 45,
    reason: "Emergency surgery",
  },
  resetAvailability: { doctorId: "{{doctorId}}" },
  adjustedTime: {
    doctorId: "{{doctorId}}",
    appointmentDate: "2026-09-15",
    originalTime: "14:00",
  },
  nurseAdd: {
    adminId: "{{adminId}}",
    name: "Jane Nurse",
    email: "nurse@example.com",
    mobileNumber: "9876543210",
    gender: "Female",
    dateOfBirth: "1990-01-01",
    qualification: ["B.Sc Nursing"],
    serviceStartDate: "2020-01-01",
    hospitalId: "{{hospitalId}}",
    status: "Available",
  },
  nurseGet: { nurseId: "{{nurseId}}" },
  nurseUpdate: { nurseId: "{{nurseId}}", name: "Jane Smith Nurse", status: "On Duty" },
  nurseDelete: { nurseId: "{{nurseId}}", adminId: "{{adminId}}" },
  nurseImageUrl: {
    adminId: "{{adminId}}",
    nurseId: "{{nurseId}}",
    fileUrl: "https://storage.example.com/nurses/photo.jpg",
    fileName: "photo.jpg",
  },
  appointment: {
    patientId: "{{userId}}",
    doctorId: "{{doctorId}}",
    hospitalId: "{{hospitalId}}",
    appointmentDate: "2026-09-16",
    appointmentTime: "10:30",
    reasonForAppointment: "General checkup",
    appointmentType: "Consultation",
    status: "Scheduled",
    paymentStatus: "Pending",
    bookingSource: "app",
    paymentAmount: 1500,
  },
  processAppointment: {
    appointmentId: "{{appointmentId}}",
    paymentDetails: { method: "upi", transactionId: "TXN123", amount: 1500 },
  },
  appointmentSummary: { adminId: "{{adminId}}", date: "2026-09-15" },
  appointmentUpdate: { status: "Confirmed", patientNotes: "Bring previous reports" },
  documentUrlBody: {
    documentUrl:
      "https://storage.googleapis.com/your-bucket/appointments/APT001/documents/doc-123.pdf",
  },
  followUp: {
    patientId: "{{userId}}",
    doctorId: "{{doctorId}}",
    hospitalId: "{{hospitalId}}",
    appointmentDate: "2026-09-29",
    appointmentTime: "10:00",
    followUpReason: "Blood test results review",
    createdBy: "doctor",
    createdById: "{{doctorId}}",
    parentAppointmentId: "{{appointmentId}}",
    consultationType: "Follow-up",
    notes: "Follow-up for blood test results",
  },
  search: {
    userId: "{{userId}}",
    name: "City General",
    city: "Mumbai",
    state: "Maharashtra",
    hospitalType: "Hospital",
    specialization: "Cardiology",
    coordinates: [72.8777, 19.076],
  },
  favourite: {
    userId: "{{userId}}",
    hospitalId: "{{hospitalId}}",
    favourite: true,
  },
  doctorReview: {
    doctorId: "{{doctorId}}",
    patientId: "{{userId}}",
    rating: 5,
    comment: "Excellent consultation",
  },
  reviewUpdate: { rating: 4, comment: "Updated review" },
  patientNote: {
    doctorId: "{{doctorId}}",
    patientId: "{{userId}}",
    notes: "Patient reports mild fever for 2 days",
    visitType: "Consultation",
  },
  noteUpdate: { notes: "Follow-up: symptoms improved", visitType: "Follow-up" },
  qrGenerate: { userId: "{{userId}}", appointmentId: "{{appointmentId}}" },
  qrScan: { qrPayload: "{{qrPayload}}" },
  qa: {
    question: "How do I book an appointment?",
    answer: "Search a hospital, pick a doctor, and confirm a slot.",
    category: "Booking",
    tags: ["appointment", "booking"],
  },
  qaUpdate: {
    question: "How do I cancel an appointment?",
    answer: "Open the appointment and tap Cancel.",
    category: "Booking",
  },
  getFile: { userId: "{{userId}}", hospitalId: "{{hospitalId}}" },
  fileKey: { fileKey: "{{fileKey}}" },
  fcmToken: {
    userId: "{{userId}}",
    fcmToken: "dGVzdF90b2tlbl8xMjM0NTY3ODkw",
    deviceInfo: {
      platform: "android",
      appVersion: "1.2.3",
      deviceModel: "Samsung Galaxy S21",
      osVersion: "Android 12",
    },
  },
  fcmTest: {
    userId: "{{userId}}",
    title: "Test Notification",
    body: "Hi, this is a test notification.",
    data: { env: "dev" },
  },
  fcmBooking: {
    userId: "{{userId}}",
    hospitalName: "City General Hospital",
    appointmentDate: "2026-09-16",
    appointmentTime: "10:30",
  },
  fcmDistance: { userId: "{{userId}}", hospitalId: "{{hospitalId}}" },
  tokenMigrate: { doctorId: "{{doctorId}}" },
  eta: {
    origin: { lat: 12.9716, lng: 77.5946 },
    destination: { lat: 12.9352, lng: 77.6245 },
    mode: "driving",
    departureTime: "now",
    includePolyline: false,
  },
  placesAutocomplete: {
    input: "St Johns Bengaluru",
    sessionToken: "optional-session-token",
    country: "IN",
  },
  placeReviews: {
    origin: { lat: 11.672718, lng: 78.1339232 },
    description: "Meyyanur Main Road, Salem, Tamil Nadu, India",
    fullAddress: "Meyyanur Main Road, Salem, Tamil Nadu 636004, India",
    street: "Meyyanur Main Road",
    city: "Salem",
    state: "Tamil Nadu",
    pincode: "636004",
  },
  reminder: { patientId: "{{userId}}", appointmentId: "{{appointmentId}}" },
  navigation: { appointmentId: "{{appointmentId}}" },
  doctorDelayNotify: {
    doctorId: "{{doctorId}}",
    delayMinutes: 30,
    reason: "Emergency surgery",
    date: "2026-09-15",
  },
  batchCheckin: { appointmentId: "{{appointmentId}}" },
  batchAdvance: {
    doctorId: "{{doctorId}}",
    appointmentDate: "2026-09-15",
    appointmentTime: "10:30",
    completedBatchNumber: 1,
  },
  timeToLeave: {
    appointmentId: "{{appointmentId}}",
    force: true,
  },
};

function formFile(fields, fileKey = "file") {
  return [
    ...Object.entries(fields).map(([key, value]) => ({
      key,
      value,
      type: "text",
    })),
    { key: fileKey, type: "file", src: [] },
  ];
}

const folders = [
  {
    name: "System",
    items: [
      {
        name: "Health Check",
        method: "GET",
        path: "/health",
        description: "Public liveness probe. No authentication.",
      },
    ],
  },
  {
    name: "Patient Auth",
    items: [
      {
        name: "Patient Signup",
        method: "POST",
        path: "/api/signup",
        body: bodies.patientSignup,
        description: "Public. Create a patient account.",
      },
      {
        name: "Patient Login",
        method: "POST",
        path: "/api/login",
        auth: "user",
        body: bodies.patientLogin,
        description:
          "Requires Firebase ID token in Authorization ({{userToken}}). Body is phoneNumber.",
      },
      {
        name: "Reset Password",
        method: "POST",
        path: "/api/login/resetPassword",
        body: bodies.resetPassword,
        description: "Public. Reset a user password with userId + new password.",
      },
      {
        name: "Google OAuth Start",
        method: "GET",
        path: "/auth/google",
        description:
          "Browser OAuth start (Passport Google, profile + email). Not a JSON API; open in a browser.",
      },
      {
        name: "Google OAuth Callback",
        method: "GET",
        path: "/auth/google/callback",
        description: "Google OAuth callback. Redirects to BASE_URL on success.",
      },
    ],
  },
  {
    name: "Hospital Admin",
    items: [
      {
        name: "Admin Signup",
        method: "POST",
        path: "/api/admin/signup",
        body: bodies.adminSignup,
        description: "Public. Creates admin and returns JWT.",
        event: tokenScript({
          tokenVar: "adminToken",
          refreshVar: "adminRefreshToken",
          idVar: "adminId",
          idPaths: ["data.admin && data.admin.adminId"],
        }),
      },
      {
        name: "Admin Login",
        method: "POST",
        path: "/api/admin/login",
        body: bodies.adminLogin,
        description: "Public. Returns admin JWT + refresh token.",
        event: tokenScript({
          tokenVar: "adminToken",
          refreshVar: "adminRefreshToken",
          idVar: "adminId",
          idPaths: ["data.admin && data.admin.adminId"],
        }),
      },
      {
        name: "Admin Refresh Token",
        method: "POST",
        path: "/api/admin/refresh",
        body: bodies.refresh,
        description: "Public. Exchange refreshToken for a new admin access token.",
        event: tokenScript({
          tokenVar: "adminToken",
          refreshVar: "adminRefreshToken",
        }),
      },
      {
        name: "Admin Logout",
        method: "POST",
        path: "/api/admin/logout",
        auth: "admin",
        description: "Requires admin JWT.",
      },
      {
        name: "Activate User",
        method: "PUT",
        path: "/api/admin/user/activate/{{userId}}",
        description: "Public. Activate a user by userId.",
      },
      {
        name: "Complete Onboarding",
        method: "PUT",
        path: "/api/admin/onboarding",
        auth: "admin",
        body: bodies.onboarding,
        description: "Requires admin JWT. hospitalType must be Hospital, Clinic, or Consultant.",
      },
      {
        name: "Upload Hospital Documents",
        method: "PUT",
        path: "/api/admin/hospital-documents",
        auth: "admin",
        formdata: formFile({ adminId: "{{adminId}}", documentType: "registration" }),
        description: "Requires admin JWT. Multipart file + adminId + documentType.",
      },
      {
        name: "Upload Owner Documents",
        method: "PUT",
        path: "/api/admin/owner-documents",
        auth: "admin",
        formdata: formFile({ adminId: "{{adminId}}", documentType: "aadhar" }),
        description: "Requires admin JWT. Multipart file + adminId + documentType.",
      },
      {
        name: "Get Admin Details",
        method: "GET",
        path: "/api/admin/{{adminId}}",
        auth: "admin",
        description: "Requires admin JWT.",
      },
      {
        name: "Admin Dashboard",
        method: "POST",
        path: "/api/admin/dashboard",
        auth: "admin",
        body: bodies.dashboard,
        description: "Requires admin JWT.",
      },
      {
        name: "Today Stats",
        method: "POST",
        path: "/api/admin/today-stats",
        auth: "admin",
        body: bodies.todayStats,
        description: "Requires admin JWT. Optional date.",
      },
      {
        name: "Update Owner Info",
        method: "PUT",
        path: "/api/admin/owner-info",
        auth: "admin",
        body: bodies.ownerInfo,
        description: "Requires admin JWT.",
      },
      {
        name: "Update Hospital Basic Info",
        method: "PUT",
        path: "/api/admin/hospital/basic-info",
        auth: "admin",
        body: bodies.hospitalBasicInfo,
        description: "Requires admin JWT.",
      },
      {
        name: "Update Hospital Complete Info",
        method: "PUT",
        path: "/api/admin/hospital/complete-info",
        auth: "admin",
        body: bodies.hospitalCompleteInfo,
        description: "Requires admin JWT.",
      },
      {
        name: "Delete Admin",
        method: "DELETE",
        path: "/api/admin/{{adminId}}",
        auth: "admin",
        description: "Requires admin JWT. Deletes admin and associated data.",
      },
      {
        name: "Update Hospital Logo URL",
        method: "PUT",
        path: "/api/admin/hospital-logo-url",
        auth: "admin",
        body: bodies.fileUrl,
        description: "Requires admin JWT. Frontend already uploaded the file.",
      },
      {
        name: "Update Hospital Images URL",
        method: "PUT",
        path: "/api/admin/hospital-images-url",
        auth: "admin",
        body: bodies.fileUrl,
        description: "Requires admin JWT.",
      },
      {
        name: "Update Hospital Documents URL",
        method: "PUT",
        path: "/api/admin/hospital-documents-url",
        auth: "admin",
        body: bodies.documentUrl,
        description: "Requires admin JWT.",
      },
      {
        name: "Update Owner Documents URL",
        method: "PUT",
        path: "/api/admin/owner-documents-url",
        auth: "admin",
        body: bodies.documentUrl,
        description: "Requires admin JWT.",
      },
    ],
  },
  {
    name: "Super Admin",
    items: [
      {
        name: "Super Admin Signup",
        method: "POST",
        path: "/api/super-admin/auth/signup",
        body: bodies.superAdminSignup,
        description: "No JWT middleware on this router.",
      },
      {
        name: "Super Admin Login",
        method: "POST",
        path: "/api/super-admin/auth/login",
        body: bodies.superAdminLogin,
        description: "No JWT middleware. Saves superAdminToken.",
        event: tokenScript({
          tokenVar: "superAdminToken",
          idVar: "superAdminId",
          idPaths: [
            "data.superAdmin && data.superAdmin.superAdminId",
            "data.superAdminId",
          ],
        }),
      },
      {
        name: "Get All Admins",
        method: "GET",
        path: "/api/super-admin/admins",
        query: [{ key: "status", value: "pending", description: "pending|approved|rejected|on_hold" }],
        description: "Optional status filter.",
      },
      {
        name: "Hold Admin",
        method: "PUT",
        path: "/api/super-admin/admins/{{adminId}}/hold",
        body: bodies.holdAdmin,
      },
      {
        name: "Approve Admin",
        method: "PUT",
        path: "/api/super-admin/admins/{{adminId}}/approve",
        body: bodies.approveAdmin,
      },
      {
        name: "Reject Admin",
        method: "PUT",
        path: "/api/super-admin/admins/{{adminId}}/reject",
        body: bodies.rejectAdmin,
      },
      {
        name: "Get All Users",
        method: "GET",
        path: "/api/super-admin/users",
        query: [
          { key: "page", value: "1" },
          { key: "limit", value: "10" },
        ],
      },
      {
        name: "Get User Appointments",
        method: "GET",
        path: "/api/super-admin/users/{{userId}}/appointments",
        query: [
          { key: "date", value: "2026-09-15" },
          { key: "status", value: "Completed" },
          { key: "startDate", value: "2026-09-01" },
          { key: "endDate", value: "2026-09-30" },
        ],
      },
      {
        name: "Get Hospital Appointments",
        method: "GET",
        path: "/api/super-admin/hospitals/{{hospitalId}}/appointments",
        query: [
          { key: "date", value: "2026-09-15" },
          { key: "status", value: "Completed" },
          { key: "startDate", value: "2026-09-01" },
          { key: "endDate", value: "2026-09-30" },
        ],
      },
      {
        name: "Get Hospital Documents",
        method: "GET",
        path: "/api/super-admin/hospitals/{{hospitalId}}/documents",
      },
      {
        name: "Get Hospital Follow-ups",
        method: "GET",
        path: "/api/super-admin/hospitals/{{hospitalId}}/followups",
      },
      {
        name: "Get Follow-up List",
        method: "GET",
        path: "/api/super-admin/appointments/followups",
        query: [
          { key: "hospitalId", value: "{{hospitalId}}" },
          { key: "startDate", value: "2026-09-01" },
          { key: "endDate", value: "2026-09-30" },
        ],
      },
      {
        name: "Get Check-in List",
        method: "GET",
        path: "/api/super-admin/appointments/checkins",
        query: [
          { key: "hospitalId", value: "{{hospitalId}}" },
          { key: "startDate", value: "2026-09-01" },
          { key: "endDate", value: "2026-09-30" },
        ],
      },
      {
        name: "Get Check-out List",
        method: "GET",
        path: "/api/super-admin/appointments/checkouts",
        query: [
          { key: "hospitalId", value: "{{hospitalId}}" },
          { key: "startDate", value: "2026-09-01" },
          { key: "endDate", value: "2026-09-30" },
        ],
      },
      {
        name: "Get Not Arrived List",
        method: "GET",
        path: "/api/super-admin/appointments/not-arrived",
        query: [
          { key: "hospitalId", value: "{{hospitalId}}" },
          { key: "startDate", value: "2026-09-01" },
          { key: "endDate", value: "2026-09-30" },
        ],
      },
      {
        name: "Send Notification to All Patients",
        method: "POST",
        path: "/api/super-admin/notifications/send",
        body: bodies.sendNotification,
      },
      {
        name: "Get Notification History",
        method: "GET",
        path: "/api/super-admin/notifications",
        query: [
          { key: "page", value: "1" },
          { key: "limit", value: "10" },
          { key: "superAdminId", value: "{{superAdminId}}" },
        ],
      },
    ],
  },
  {
    name: "Staff Auth",
    items: [
      {
        name: "Doctor Signup (Set Password)",
        method: "POST",
        path: "/api/doctor/signup",
        body: bodies.doctorSignup,
        description: "Public. Doctor must already exist (added by admin).",
      },
      {
        name: "Doctor Login",
        method: "POST",
        path: "/api/doctor/login",
        body: bodies.doctorLogin,
        event: tokenScript({
          tokenVar: "doctorToken",
          refreshVar: "doctorRefreshToken",
          idVar: "doctorId",
          idPaths: ["nested.doctor && nested.doctor.doctorId", "data.doctor && data.doctor.doctorId"],
        }),
      },
      {
        name: "Doctor Refresh Token",
        method: "POST",
        path: "/api/doctor/refresh",
        body: bodies.doctorRefresh,
        event: tokenScript({ tokenVar: "doctorToken", refreshVar: "doctorRefreshToken" }),
      },
      {
        name: "Doctor Logout",
        method: "POST",
        path: "/api/doctor/logout",
        auth: "doctor",
        description: "Requires doctor JWT.",
      },
      {
        name: "Doctor Profile",
        method: "GET",
        path: "/api/doctor/profile",
        auth: "doctor",
        description: "Requires doctor JWT.",
      },
      {
        name: "Nurse Signup (Set Password)",
        method: "POST",
        path: "/api/nurse/signup",
        body: bodies.nurseSignup,
      },
      {
        name: "Nurse Login",
        method: "POST",
        path: "/api/nurse/login",
        body: bodies.nurseLogin,
        event: tokenScript({
          tokenVar: "nurseToken",
          refreshVar: "nurseRefreshToken",
          idVar: "nurseId",
          idPaths: ["nested.nurse && nested.nurse.nurseId", "data.nurse && data.nurse.nurseId"],
        }),
      },
      {
        name: "Nurse Refresh Token",
        method: "POST",
        path: "/api/nurse/refresh",
        body: bodies.nurseRefresh,
        event: tokenScript({ tokenVar: "nurseToken", refreshVar: "nurseRefreshToken" }),
      },
      {
        name: "Nurse Logout",
        method: "POST",
        path: "/api/nurse/logout",
        auth: "nurse",
        description: "Requires nurse JWT.",
      },
      {
        name: "Nurse Profile",
        method: "GET",
        path: "/api/nurse/profile",
        auth: "nurse",
        description: "Requires nurse JWT.",
      },
      {
        name: "Common Staff Signup",
        method: "POST",
        path: "/api/auth/signup",
        body: bodies.staffSignup,
        description: "Sets password for an existing doctor or nurse by email.",
      },
      {
        name: "Common Staff Login",
        method: "POST",
        path: "/api/auth/login",
        body: bodies.staffLogin,
        event: tokenScript({
          tokenVar: "staffToken",
          refreshVar: "staffRefreshToken",
        }),
      },
      {
        name: "Common Staff Refresh Token",
        method: "POST",
        path: "/api/auth/refresh",
        body: bodies.staffRefresh,
        event: tokenScript({ tokenVar: "staffToken", refreshVar: "staffRefreshToken" }),
      },
      {
        name: "Common Staff Logout",
        method: "POST",
        path: "/api/auth/logout",
        auth: "staff",
        description: "Requires doctor or nurse JWT.",
      },
    ],
  },
  {
    name: "Users",
    items: [
      {
        name: "Get All Users",
        method: "GET",
        path: "/api/user",
        description: "Policy JWT is commented out at the router layer.",
      },
      {
        name: "Get Inactive Users",
        method: "GET",
        path: "/api/user/admins",
      },
      {
        name: "Activate User",
        method: "PUT",
        path: "/api/user/{{userId}}/activate",
      },
      {
        name: "Update User",
        method: "PUT",
        path: "/api/user/{{userId}}",
        body: bodies.userUpdate,
      },
      {
        name: "Get User Details",
        method: "POST",
        path: "/api/user/getdetails",
        body: bodies.findUser,
      },
      {
        name: "Delete User",
        method: "DELETE",
        path: "/api/user/delete/{{userId}}",
      },
      {
        name: "Get User Appointments",
        method: "GET",
        path: "/api/user/{{userId}}/appointments",
        description: "Open API from userAppointments mount.",
      },
    ],
  },
  {
    name: "User Addresses",
    items: [
      { name: "Add Address", method: "POST", path: "/api/user/address", body: bodies.addAddress },
      { name: "Get Addresses", method: "GET", path: "/api/user/address/{{userId}}" },
      {
        name: "Update Address",
        method: "PUT",
        path: "/api/user/address/{{userId}}/{{addressId}}",
        body: bodies.updateAddress,
      },
      {
        name: "Delete Address",
        method: "DELETE",
        path: "/api/user/address/{{userId}}/{{addressId}}",
      },
    ],
  },
  {
    name: "User Documents",
    items: [
      {
        name: "Get User Documents by Appointment",
        method: "GET",
        path: "/api/user/documents/{{userId}}",
        description: "Open API. Documents grouped by appointment.",
      },
    ],
  },
  {
    name: "Hospitals",
    items: [
      { name: "Create Hospital Basic Details", method: "POST", path: "/api/hospital/basicDetails", body: bodies.hospitalBasic },
      { name: "Create Hospital Facilities", method: "POST", path: "/api/hospital/facilities", body: bodies.hospitalFacilities },
      { name: "Delete Hospital", method: "DELETE", path: "/api/hospital/{{hospitalId}}" },
      { name: "Update Hospital Details", method: "PUT", path: "/api/hospital/details/{{hospitalId}}", body: bodies.hospitalBasic },
      { name: "Update Hospital Facilities (legacy)", method: "PUT", path: "/api/hospital/facilities/{{hospitalId}}", body: bodies.facilitiesOnly },
      { name: "Get Inactive Hospitals", method: "GET", path: "/api/hospital/admin/activate" },
      { name: "Activate Hospital", method: "POST", path: "/api/hospital/admin/activate", body: bodies.activateHospital },
      { name: "Add Facilities", method: "POST", path: "/api/hospital/{{hospitalId}}/facilities", body: bodies.facilitiesOnly },
      { name: "Update Facilities", method: "PUT", path: "/api/hospital/{{hospitalId}}/facilities", body: bodies.facilitiesOnly },
      { name: "Update Hospital Review", method: "PUT", path: "/api/hospital/review/{{hospitalId}}", body: bodies.hospitalReview },
      { name: "Create Hospital Review", method: "POST", path: "/api/hospital/review", body: bodies.hospitalReview },
      { name: "Get Hospital Details", method: "GET", path: "/api/hospital/{{userId}}/{{hospitalId}}" },
      { name: "Search Hospitals by Location", method: "POST", path: "/api/hospital/location", body: bodies.hospitalLocation },
      { name: "Get All Hospitals", method: "GET", path: "/api/hospital" },
      { name: "Get Public Hospitals", method: "GET", path: "/api/hospital/public" },
      {
        name: "Hospital Autocomplete",
        method: "POST",
        path: "/api/hospital/autocomplete",
        body: bodies.autocomplete,
        description: "Open API. input must be at least 2 characters.",
      },
      {
        name: "Suggest Hospital",
        method: "POST",
        path: "/api/hospital/suggest",
        body: bodies.suggestHospital,
        description: "Open API.",
      },
      {
        name: "List Hospital Suggestions",
        method: "GET",
        path: "/api/hospital/suggestions",
        query: [
          { key: "page", value: "1" },
          { key: "limit", value: "20" },
          { key: "search", value: "" },
          { key: "city", value: "Bengaluru" },
          { key: "state", value: "Karnataka" },
          { key: "sortBy", value: "suggestedAt" },
          { key: "sortOrder", value: "desc" },
        ],
        description: "Open API.",
      },
    ],
  },
  {
    name: "Doctors",
    items: [
      {
        name: "Add Doctor",
        method: "POST",
        path: "/api/doctor/add",
        auth: "admin",
        body: bodies.doctorAdd,
        description: "Requires admin JWT + approved hospital verification.",
      },
      { name: "Get Doctor", method: "POST", path: "/api/doctor/get", body: bodies.doctorGet },
      { name: "Update Doctor", method: "PUT", path: "/api/doctor/update", body: bodies.doctorUpdate },
      {
        name: "Delete Doctor",
        method: "DELETE",
        path: "/api/doctor/delete",
        auth: "admin",
        body: bodies.doctorDelete,
        description: "Requires admin JWT + approved hospital verification.",
      },
      { name: "Get Doctors by Hospital", method: "GET", path: "/api/doctor/all/{{hospitalId}}" },
      { name: "Meet Doctor (slots search)", method: "POST", path: "/api/doctor/meet", body: bodies.doctorMeet },
      {
        name: "Upload Doctor Image",
        method: "PUT",
        path: "/api/doctor/upload-image",
        auth: "admin",
        formdata: formFile({ adminId: "{{adminId}}", doctorId: "{{doctorId}}" }),
        description: "Requires admin JWT + verification. Multipart.",
      },
      {
        name: "Update Doctor Image URL",
        method: "PUT",
        path: "/api/doctor/update-image-url",
        auth: "admin",
        body: bodies.doctorImageUrl,
        description: "Requires admin JWT.",
      },
      {
        name: "Get Available Time Slots",
        method: "POST",
        path: "/api/doctor/available-time-slots",
        body: bodies.availableSlots,
      },
    ],
  },
  {
    name: "Doctor Delay",
    items: [
      { name: "Set Delay", method: "POST", path: "/api/doctor/delay", body: bodies.doctorDelay, description: "Open API." },
      {
        name: "Get Delays",
        method: "GET",
        path: "/api/doctor/delay/{{doctorId}}",
        query: [{ key: "date", value: "2026-09-15" }],
      },
      {
        name: "Clear Delays",
        method: "DELETE",
        path: "/api/doctor/delay/{{doctorId}}",
        query: [{ key: "date", value: "2026-09-15" }],
      },
      { name: "Reset Availability", method: "POST", path: "/api/doctor/reset-availability", body: bodies.resetAvailability },
      { name: "Get Adjusted Time", method: "POST", path: "/api/doctor/adjusted-time", body: bodies.adjustedTime },
      {
        name: "Get Hospital Doctors with Delays",
        method: "GET",
        path: "/api/doctor/delays/hospital/{{hospitalId}}",
        query: [{ key: "date", value: "2026-09-15" }],
      },
      { name: "Cleanup Expired Delays", method: "POST", path: "/api/doctor/delays/cleanup" },
    ],
  },
  {
    name: "Nurses",
    items: [
      {
        name: "Add Nurse",
        method: "POST",
        path: "/api/nurse/add",
        auth: "admin",
        body: bodies.nurseAdd,
        description: "Requires admin JWT + approved hospital verification.",
      },
      { name: "Get Nurse", method: "POST", path: "/api/nurse/get", body: bodies.nurseGet },
      { name: "Update Nurse", method: "PUT", path: "/api/nurse/update", body: bodies.nurseUpdate },
      {
        name: "Delete Nurse",
        method: "DELETE",
        path: "/api/nurse/delete",
        auth: "admin",
        body: bodies.nurseDelete,
        description: "Requires admin JWT + approved hospital verification.",
      },
      { name: "Get Nurses by Hospital", method: "GET", path: "/api/nurse/all/{{hospitalId}}" },
      {
        name: "Upload Nurse Image",
        method: "PUT",
        path: "/api/nurse/upload-image",
        auth: "admin",
        formdata: formFile({ adminId: "{{adminId}}", nurseId: "{{nurseId}}" }),
        description: "Requires admin JWT + verification. Multipart.",
      },
      {
        name: "Update Nurse Image URL",
        method: "PUT",
        path: "/api/nurse/update-image-url",
        auth: "admin",
        body: bodies.nurseImageUrl,
        description: "Requires admin JWT.",
      },
    ],
  },
  {
    name: "Appointments",
    items: [
      {
        name: "Create Appointment",
        method: "POST",
        path: "/api/appoitment",
        body: bodies.appointment,
        description: "Live path spelling is appoitment (typo). Rate limited.",
      },
      {
        name: "Safe Create Appointment",
        method: "POST",
        path: "/api/appoitment/check",
        body: bodies.appointment,
      },
      {
        name: "Process Appointment Payment",
        method: "POST",
        path: "/api/appoitment/process",
        body: bodies.processAppointment,
      },
      {
        name: "Appointments Summary",
        method: "POST",
        path: "/api/appointsummary",
        auth: "admin",
        body: bodies.appointmentSummary,
        description: "Requires admin JWT + verification.",
      },
      {
        name: "Update Appointment",
        method: "PUT",
        path: "/api/appoitment/{{appointmentId}}",
        body: bodies.appointmentUpdate,
      },
      { name: "Delete Appointment", method: "DELETE", path: "/api/appoitment/{{appointmentId}}" },
      { name: "Get Appointment", method: "GET", path: "/api/appoitment/{{appointmentId}}" },
      { name: "Get Appointments by Doctor", method: "GET", path: "/api/appoitment/doctor/{{doctorId}}" },
      { name: "Get Appointments by Hospital", method: "GET", path: "/api/appoitment/hospital/{{hospitalId}}" },
      { name: "Get Appointments by Patient", method: "GET", path: "/api/appoitment/userId/{{userId}}" },
    ],
  },
  {
    name: "Appointment Documents",
    items: [
      {
        name: "Admin Upload Appointment Documents",
        method: "POST",
        path: "/api/appoitment/{{appointmentId}}/documents/upload",
        auth: "admin",
        formdata: [{ key: "documents", type: "file", src: [] }],
        description: "Requires admin JWT. Live path uses appoitment. Field name: documents.",
      },
      {
        name: "Admin Get Appointment Documents",
        method: "GET",
        path: "/api/appoitment/{{appointmentId}}/documents",
        auth: "admin",
      },
      {
        name: "Admin Delete Appointment Document",
        method: "DELETE",
        path: "/api/appoitment/{{appointmentId}}/documents",
        auth: "admin",
        body: bodies.documentUrlBody,
      },
      {
        name: "User Upload Appointment Documents",
        method: "POST",
        path: "/api/appointment/{{appointmentId}}/documents/upload",
        formdata: [{ key: "documents", type: "file", src: [] }],
        description: "Open API (correct spelling /api/appointment). Multipart field: documents.",
      },
      {
        name: "User Delete Appointment Document",
        method: "DELETE",
        path: "/api/appointment/{{appointmentId}}/documents",
        body: bodies.documentUrlBody,
        description: "Open API.",
      },
    ],
  },
  {
    name: "Follow-up Appointments",
    items: [
      {
        name: "Create Follow-up",
        method: "POST",
        path: "/api/follow-up",
        body: bodies.followUp,
        description: "Mounted at /api/follow-up (not /api/appointment/follow-up).",
      },
      { name: "Get Follow-ups by Patient", method: "GET", path: "/api/follow-up/patient/{{userId}}" },
      { name: "Get Follow-ups by Doctor", method: "GET", path: "/api/follow-up/doctor/{{doctorId}}" },
      { name: "Get Follow-ups by Hospital", method: "GET", path: "/api/follow-up/hospital/{{hospitalId}}" },
      {
        name: "Get Follow-ups by Creator",
        method: "GET",
        path: "/api/follow-up/creator/{{createdBy}}/{{createdById}}",
        description: "createdBy is admin|doctor|nurse.",
      },
    ],
  },
  {
    name: "Search Favourites Reviews Notes QR QA",
    items: [
      { name: "Search Hospitals", method: "POST", path: "/api/search", body: bodies.search, description: "Search rate limited." },
      { name: "Add Favourite", method: "POST", path: "/api/favourite/addfav", body: bodies.favourite },
      { name: "Get Favourite Status", method: "GET", path: "/api/favourite/{{userId}}/{{hospitalId}}" },
      { name: "Get Favourites by User", method: "GET", path: "/api/favourite/{{userId}}" },
      { name: "Create Doctor Review", method: "POST", path: "/api/doctor/reviews", body: bodies.doctorReview },
      { name: "Get Reviews by Doctor", method: "GET", path: "/api/reviews/doctor/{{doctorId}}" },
      { name: "Get Doctor Rating Summary", method: "GET", path: "/api/reviews/doctor/{{doctorId}}/summary" },
      {
        name: "Update Patient Review",
        method: "PUT",
        path: "/api/reviews/patient/{{userId}}/doctor/{{doctorId}}",
        body: bodies.reviewUpdate,
      },
      { name: "Update Review", method: "PUT", path: "/api/reviews/{{reviewId}}", body: bodies.reviewUpdate },
      { name: "Delete Review", method: "DELETE", path: "/api/reviews/{{reviewId}}" },
      { name: "Create Patient Note", method: "POST", path: "/api/patient-notes", body: bodies.patientNote },
      { name: "Get Notes by Doctor", method: "GET", path: "/api/patient-notes/doctor/{{doctorId}}" },
      { name: "Get Notes by Patient", method: "GET", path: "/api/patient-notes/patient/{{userId}}" },
      { name: "Update Patient Note", method: "PUT", path: "/api/patient-notes/{{noteId}}", body: bodies.noteUpdate },
      { name: "Delete Patient Note", method: "DELETE", path: "/api/patient-notes/{{noteId}}" },
      { name: "Generate QR", method: "POST", path: "/api/qrgenerator", body: bodies.qrGenerate },
      {
        name: "Scan QR",
        method: "POST",
        path: "/api/qrgenerator/scan",
        body: bodies.qrScan,
        auth: "admin",
        description:
          "Hospital member only. Send the opaque qrPayload from Generate QR with that hospital admin, doctor, or nurse access token. The scanner's hospital must be the hospital on the booking, and the appointment must have a token.",
      },
      {
        name: "Get QR Details",
        method: "GET",
        path: "/api/qrgenerator/getdetails",
        auth: "admin",
        description:
          "Same check-in rules as Scan QR. Requires a hospital member token for the booked hospital. A generic scanner opening this URL cannot check the patient in.",
        query: [
          { key: "userId", value: "{{userId}}" },
          { key: "appointmentId", value: "{{appointmentId}}" },
        ],
      },
      { name: "Create QA", method: "POST", path: "/api/qa", body: bodies.qa },
      { name: "Get QAs", method: "GET", path: "/api/qa" },
      { name: "Update QA", method: "PUT", path: "/api/qa/{{qaId}}", body: bodies.qaUpdate },
      { name: "Delete QA", method: "DELETE", path: "/api/qa/{{qaId}}" },
    ],
  },
  {
    name: "Files",
    items: [
      {
        name: "Upload File",
        method: "POST",
        path: "/api/uploadfile",
        formdata: formFile({
          userId: "{{userId}}",
          hospitalId: "{{hospitalId}}",
          fileType: "report",
        }),
        description: "Public at runtime (intended auth is commented out). Multipart.",
      },
      { name: "Get Files", method: "POST", path: "/api/getfile", body: bodies.getFile },
      { name: "Download File", method: "POST", path: "/api/file/download", body: bodies.fileKey },
      { name: "Delete File", method: "DELETE", path: "/api/file/delete", body: bodies.fileKey },
    ],
  },
  {
    name: "FCM",
    items: [
      { name: "Save FCM Token", method: "POST", path: "/api/fcm/token", body: bodies.fcmToken },
      { name: "Get User FCM Tokens", method: "GET", path: "/api/fcm/user/{{userId}}/tokens" },
      { name: "Deactivate FCM Token", method: "PUT", path: "/api/fcm/token/{{tokenId}}/deactivate" },
      { name: "Send Test Notification", method: "POST", path: "/api/fcm/test", body: bodies.fcmTest },
      {
        name: "Send Test Appointment Booking Notification",
        method: "POST",
        path: "/api/fcm/test-appointment-booking",
        body: bodies.fcmBooking,
      },
      { name: "Test Distance Calculation", method: "POST", path: "/api/fcm/test-distance", body: bodies.fcmDistance },
    ],
  },
  {
    name: "Token Migration",
    items: [
      { name: "Migrate Tokens", method: "POST", path: "/api/token/migrate", body: bodies.tokenMigrate },
      {
        name: "Get Token Stats",
        method: "GET",
        path: "/api/token/stats/{{doctorId}}",
        query: [{ key: "date", value: "2026-09-15", description: "YYYY-MM-DD or all" }],
      },
    ],
  },
  {
    name: "Notification Orchestrator",
    items: [
      { name: "Calculate ETA", method: "POST", path: "/api/orchestrator/eta", body: bodies.eta },
      { name: "Places Autocomplete", method: "POST", path: "/api/orchestrator/places/autocomplete", body: bodies.placesAutocomplete },
      { name: "Place Reviews", method: "POST", path: "/api/orchestrator/place-reviews", body: bodies.placeReviews },
      { name: "2-Hour Reminder", method: "POST", path: "/api/orchestrator/notifications/2hour-reminder", body: bodies.reminder },
      { name: "Location-Based Notification", method: "POST", path: "/api/orchestrator/notifications/location-based", body: bodies.reminder },
      { name: "Appointment Navigation Notification", method: "POST", path: "/api/orchestrator/notifications/appointment-navigation", body: bodies.navigation },
      { name: "Doctor Delay Notification", method: "POST", path: "/api/orchestrator/notifications/doctor-delay", body: bodies.doctorDelayNotify },
      {
        name: "List Pending Time to Leave",
        method: "GET",
        path: "/api/orchestrator/notifications/time-to-leave/pending",
        description: "Open API. Lists today's pending Time to Leave items and how many are due now. Does not send.",
      },
      {
        name: "Trigger Time to Leave (pending)",
        method: "POST",
        path: "/api/orchestrator/notifications/time-to-leave",
        body: bodies.timeToLeave,
        description: "Open API. Send Time to Leave for due pending items. Omit appointmentId to process all. force=true skips the ETA wait.",
      },
      { name: "Process ETA Batches", method: "POST", path: "/api/orchestrator/batch/process-eta" },
      { name: "Detect No-Shows", method: "POST", path: "/api/orchestrator/batch/detect-noshow" },
      { name: "Batch Check-in", method: "POST", path: "/api/orchestrator/batch/checkin", body: bodies.batchCheckin },
      { name: "Advance to Next Batch", method: "POST", path: "/api/orchestrator/batch/advance", body: bodies.batchAdvance },
    ],
  },
];

function parseUrl(rawPath, query) {
  const normalized = rawPath.replace(/\/+$/, "") || "/";
  const trimmed = normalized.replace(/^\//, "");
  const url = {
    raw: `{{base_url}}${normalized === "/" ? "" : normalized}`,
    host: ["{{base_url}}"],
    path: trimmed === "" ? [] : trimmed.split("/"),
  };
  if (query && query.length) {
    url.query = query.map((q) => ({
      key: q.key,
      value: q.value,
      description: q.description || "",
    }));
    const qs = query.map((q) => `${encodeURIComponent(q.key)}=${q.value}`).join("&");
    url.raw = `{{base_url}}${normalized === "/" ? "" : normalized}?${qs}`;
  }
  return url;
}

function bearer(tokenVar) {
  return {
    type: "bearer",
    bearer: [{ key: "token", value: `{{${tokenVar}}}`, type: "string" }],
  };
}

function buildRequest(item) {
  const request = {
    method: item.method,
    header: [],
    url: parseUrl(item.path, item.query),
    description: item.description || "",
  };

  if (item.auth && AUTH[item.auth]) {
    request.auth = bearer(AUTH[item.auth]);
  }

  if (item.formdata) {
    request.body = {
      mode: "formdata",
      formdata: item.formdata,
    };
  } else if (item.body) {
    request.header.push({ key: "Content-Type", value: "application/json" });
    request.body = {
      mode: "raw",
      raw: JSON.stringify(item.body, null, 2),
      options: { raw: { language: "json" } },
    };
  }

  const entry = {
    name: item.name,
    request,
    response: [],
  };

  if (item.event) {
    entry.event = [
      {
        listen: "test",
        script: {
          type: "text/javascript",
          exec: item.event.split("\n"),
        },
      },
    ];
  }

  return entry;
}

function collectionVariables() {
  const keys = [
    ["base_url", "http://localhost:3000"],
    ["adminToken", ""],
    ["adminRefreshToken", ""],
    ["doctorToken", ""],
    ["doctorRefreshToken", ""],
    ["nurseToken", ""],
    ["nurseRefreshToken", ""],
    ["staffToken", ""],
    ["staffRefreshToken", ""],
    ["userToken", ""],
    ["superAdminToken", ""],
    ["adminId", "A0001"],
    ["superAdminId", "SA0001"],
    ["userId", "P0001"],
    ["hospitalId", "H0001"],
    ["doctorId", "D0001"],
    ["nurseId", "N0001"],
    ["appointmentId", "APT001"],
    ["addressId", "address-id"],
    ["reviewId", "review-id"],
    ["noteId", "note-id"],
    ["qaId", "qa-id"],
    ["fileKey", "file-key"],
    ["tokenId", "token-id"],
    ["createdBy", "doctor"],
    ["createdById", "D0001"],
  ];
  return keys.map(([key, value]) => ({ key, value }));
}

function buildCollection() {
  return {
    info: {
      _postman_id: randomUUID(),
      name: "EasyQ API",
      description: COLLECTION_DESCRIPTION,
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    item: folders.map((folder) => ({
      name: folder.name,
      item: folder.items.map(buildRequest),
    })),
    variable: collectionVariables(),
  };
}

function buildEnvironment() {
  const values = collectionVariables().map((v) => ({
    key: v.key,
    value: v.value,
    enabled: true,
  }));
  return {
    id: randomUUID(),
    name: "EasyQ API - Local",
    values,
    _postman_variable_scope: "environment",
  };
}

function countRequests(collection) {
  return collection.item.reduce((sum, folder) => sum + folder.item.length, 0);
}

const collection = buildCollection();
const environment = buildEnvironment();

if (!fs.existsSync(DOCS)) fs.mkdirSync(DOCS, { recursive: true });

const collectionPath = path.join(DOCS, "EasyQ_API.postman_collection.json");
const environmentPath = path.join(DOCS, "EasyQ_API.postman_environment.json");

fs.writeFileSync(collectionPath, JSON.stringify(collection, null, 2) + "\n");
fs.writeFileSync(environmentPath, JSON.stringify(environment, null, 2) + "\n");

const total = countRequests(collection);
const methods = {};
const authed = { yes: 0, no: 0 };
const paths = [];
for (const folder of collection.item) {
  for (const req of folder.item) {
    methods[req.request.method] = (methods[req.request.method] || 0) + 1;
    if (req.request.auth) authed.yes += 1;
    else authed.no += 1;
    paths.push(`${req.request.method} ${req.request.url.path.join("/")}`);
  }
}

console.log(`Wrote ${collectionPath}`);
console.log(`Wrote ${environmentPath}`);
console.log(`Requests: ${total}`);
console.log(`Methods: ${JSON.stringify(methods)}`);
console.log(`Auth attached: ${authed.yes}, public/no-header: ${authed.no}`);
console.log(`Folders: ${collection.item.map((f) => `${f.name} (${f.item.length})`).join(", ")}`);

const requiredSnippets = [
  "GET health",
  "POST api/signup",
  "POST api/login",
  "POST api/admin/login",
  "PUT api/admin/onboarding",
  "POST api/super-admin/auth/login",
  "POST api/doctor/add",
  "POST api/appoitment",
  "POST api/appointment/{{appointmentId}}/documents/upload",
  "POST api/follow-up",
  "POST api/orchestrator/eta",
];
for (const snippet of requiredSnippets) {
  const [method, ...rest] = snippet.split(" ");
  const p = rest.join(" ");
  const found = collection.item.some((folder) =>
    folder.item.some((r) => r.request.method === method && r.request.url.path.join("/") === p)
  );
  if (!found) {
    console.error(`MISSING required path: ${snippet}`);
    process.exitCode = 1;
  }
}
