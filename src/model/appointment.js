import mongoose from "mongoose";
import generateUniqueId from "generate-unique-id"; // npm install generate-unique-id

const { Schema, model } = mongoose;

const appointmentSchema = new Schema({

    appointmentId: { 
        type: String,
        required: [true, 'Appointment ID is required'],
        unique: true,
        default: () => {
        return generateUniqueId({
                length: 5,
                useLetters: false,
                useNumbers: true
            });
        }
    },
    patientId: { 
        type: String,
        ref: 'User',
        required: [true, 'Patient ID is required'],
        validate: {
            validator: function(v) {
                return v && v.trim().length > 0;
            },
            message: 'Patient ID cannot be empty'
        }
    },
    doctorId: { 
        type: String,
        ref: 'Doctor', 
        required: [true, 'Doctor ID is required'],
        validate: {
            validator: function(v) {
                return v && v.trim().length > 0;
            },
            message: 'Doctor ID cannot be empty'
        }
    },
    hospitalId: { 
        type: String,
        ref: 'Hospital', 
        required: [true, 'Hospital ID is required'],
        validate: {
            validator: function(v) {
                return v && v.trim().length > 0;
            },
            message: 'Hospital ID cannot be empty'
        }
    },
    hospitalName: {
       type: String,
       required: true
    },
    doctorName:{
       type: String,
       required: true
    },
   appointmentDate: {
        type: Date,
        required: [true, 'Appointment date is required'],
        validate: {
            validator: function(v) {
                if (v instanceof Date) {
                    const today = new Date();
                    today.setHours(0, 0, 0, 0);
                    const appointmentDate = new Date(v);
                    appointmentDate.setHours(0, 0, 0, 0);
                    return appointmentDate >= today;
                }

                if (typeof v === 'string') {
                    const dateRegex = /^(0[1-9]|1[0-2])\/(0[1-9]|[1-2][0-9]|3[0-1])\/\d{4}$/;
                    if (!dateRegex.test(v)) {
                        this.invalidate('appointmentDate', 'Appointment date must be in MM/DD/YYYY format.', v);
                        return false;
                    }

                    const parsedDate = new Date(v);
                    const [month, day, year] = v.split('/').map(Number);
                    if (
                        isNaN(parsedDate.getTime()) || 
                        parsedDate.getMonth() + 1 !== month ||
                        parsedDate.getDate() !== day ||
                        parsedDate.getFullYear() !== year
                    ) {
                        this.invalidate('appointmentDate', 'Invalid date provided. Please use a valid MM/DD/YYYY date.', v);
                        return false;
                    }

                    const today = new Date();
                    today.setHours(0, 0, 0, 0);
                    const parsedDateOnly = new Date(parsedDate);
                    parsedDateOnly.setHours(0, 0, 0, 0);

                    return parsedDateOnly >= today; 
                }

                this.invalidate('appointmentDate', 'Appointment date must be a valid date string or Date object.', v);
                return false;
            },
            message: props => {
                if (props.reason && props.reason.message) {
                    return props.reason.message;
                }
                return 'Appointment date must be today or in the future and in MM/DD/YYYY format.';
            }
        }
    },
    appointmentTime: { 
        type: String,
        required: [true, 'Appointment time is required'],
        trim: true,
        validate: {
            validator: function(v) {
                return /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/.test(v);
            },
            message: 'Please provide a valid time in HH:MM format'
        }
    },
    reasonForAppointment: {
        type: String,
        trim: true,
        maxlength: [500, 'Reason for appointment cannot exceed 500 characters'],
        required: [true, 'Reason for appointment is required']
    },
    appointmentType: { 
        type: String,
         required: true
    },
    status: {
        type: String,
        required: true
    },
    bookingSource: { 
        type: String,
    },
    bookedByID: {
        type: String,
        sparse: true
    },
    confirmationSent: {
        type: Boolean,
        default: false
    },
    reminderSent: {
        type: Boolean,
        default: false
    },

    // Follow-up appointment fields
    followUp: {
        isFollowUp: {
            type: Boolean,
            default: false,
            index: true
        },
        parentAppointmentId: {
            type: String,
            ref: 'Appointment',
            sparse: true
        },
        followUpReason: {
            type: String,
            trim: true,
            maxlength: [500, 'Follow-up reason cannot exceed 500 characters'],
            sparse: true
        },
        createdBy: {
            type: String,
            enum: ['admin', 'doctor', 'nurse'],
            sparse: true
        },
        createdById: {
            type: String,
            sparse: true
        }
    },
    
    // Batch orchestration fields
    batchNumber: {
        type: Number,
        min: 1,
        sparse: true
    },
    batchStatus: {
        type: String,
        enum: ['pending', 'sent', 'arrived', 'no_show'],
        default: 'pending',
        sparse: true
    },
    suggestedArrivalAt: {
        type: Date,
        sparse: true
    },
    /** When to send "Time to Leave" (slot start − drive ETA − buffer), set at booking */
    suggestedDepartureAt: {
        type: Date,
        sparse: true
    },
    patientNotes: {
        type: String,
        trim: true,
        maxlength: 1000
    },
    doctorNotes: {
        type: String,
        trim: true,
        maxlength: 2000
    },
    reportUrls: { 
        type: [String],
        default: []
    },
    meetingPlatform: {
        type: String,
    },
     paymentStatus: {
        type: String,
        required: true
    },
    paymentAmount: {
        type: Number,
        min: 0,
        default: 0
    },
    currency: { 
        type: String,
        default: "INR"
    },
    paymentMethod: {
        type: String,
        trim: true
    },
    transactionId: {
        type: String, 
        unique: true,
        sparse: true,
        trim: true
    },
 cancellationReason: {
        type: String,
        trim: true,
        maxlength: 500,
        sparse: true
    },
    rescheduledFrom: {
        type: {
            originalAppointmentId: { type: String, ref: 'Appointment' },
            originalDate: { type: Date },
            originalTime: { type: String }
        },
        sparse: true
    },
    // Durable retry marker: cleared only after appointment.booked is in the outbox.
    notificationEventPending: { type: Boolean, default: false, index: true },
   createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    },
     qrCodeDataUrl: {
        type: String,
    },
    
    // Check-in/Check-out fields
    checkInTime: {
        type: Date,
        default: null
    },
    checkOutTime: {
        type: Date,
        default: null
    },
    isCheckedIn: {
        type: Boolean,
        default: false
    },
    lastScannedDate: {
        type: Date,
        default: null
    },
    checkInStatus: {
        type: String,
        enum: ['Not Checked-in', 'Checked-in', 'Checked-out'],
        default: 'Not Checked-in'
    },
    scannedBy: {
        type: String,
        default: null
    },
    
    statusHistory: [
        {
            status: { type: String },
            timestamp: { type: Date, default: Date.now },
            changedBy: { type: String, ref: 'User' } 
        }
    ],
    
    // Token numbering system
    slotNumber: {
        type: Number,
        min: 1,
        sparse: true
    },
    tokenNumber: {
        type: Number,
        min: 1,
        sparse: true
    },
    tokenDisplay: {
        type: String,
        sparse: true,
        validate: {
            validator: function(v) {
                if (!v) return true; // Allow empty for backward compatibility
                return /^S\d+T\d{3}$/.test(v);
            },
            message: 'Token display must be in format S{slotNumber}T{tokenNumber} (e.g., S1T001)'
        }
    },
    
    // Patient address for ETA calculations
    patientAddress: {
        addressId: {
            type: String,
            sparse: true
        },
        addressName: {
            type: String,
            trim: true,
            maxlength: [100, 'Address name cannot exceed 100 characters']
        },
        origin: {
            lat: {
                type: Number,
                min: [-90, 'Latitude must be between -90 and 90'],
                max: [90, 'Latitude must be between -90 and 90']
            },
            lng: {
                type: Number,
                min: [-180, 'Longitude must be between -180 and 180'],
                max: [180, 'Longitude must be between -180 and 180']
            }
        },
        fullAddress: {
            type: String,
            trim: true,
            maxlength: [500, 'Full address cannot exceed 500 characters']
        }
    }
});

appointmentSchema.index({ patientId: 1 });
appointmentSchema.index({ doctorId: 1 });
appointmentSchema.index({ hospitalId: 1 }); 
appointmentSchema.index({ appointmentDate: 1, appointmentTime: 1 });
appointmentSchema.index({ doctorId: 1, appointmentDate: 1, status: 1 }); 
appointmentSchema.index({ status: 1 });
appointmentSchema.index({ paymentStatus: 1 });
appointmentSchema.index({ doctorId: 1, appointmentDate: 1, slotNumber: 1, tokenNumber: 1 });
appointmentSchema.index({ tokenDisplay: 1 });

// Follow-up indexes
appointmentSchema.index({ 'followUp.isFollowUp': 1, patientId: 1 });
appointmentSchema.index({ 'followUp.parentAppointmentId': 1 });
appointmentSchema.index({ 'followUp.createdBy': 1, 'followUp.createdById': 1 });


appointmentSchema.pre('save', function(next) {
    this.updatedAt = Date.now();
    next();
});

appointmentSchema.index({ notificationEventPending: 1, createdAt: 1 });

const Appointment = model('Appointment', appointmentSchema);
export default Appointment;