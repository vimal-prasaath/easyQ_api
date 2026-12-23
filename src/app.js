import express from "express";
import helmet from "helmet";
import cors from "cors";
import apiRoutes from "./routes/index.js";
import session from "express-session";
import passport from "./config/passport.js";
import authenticate from "./middleware/auth.js";
import httpLogger from "./middleware/httpLogger.js";
import { batchEtaCatchUpMiddleware } from "./middleware/batchEtaCatchUp.js";
import { sanitizeInput, normalizeInput } from "./middleware/inputSanitizer.js";
import { generalRateLimit, authRateLimit } from "./middleware/rateLimiter.js";
import ValidationErrorHandler from "./util/validationErrorHandler.js";
import dotenv from "dotenv";
import sign from "./routes/sign/index.js";
import login from "./routes/login/index.js";
import admin from "./routes/admin/index.js";
import userAppointments from "./routes/userAppointments.js";
import fcmToken from "./routes/fcmToken.js";
import swaggerUi from "swagger-ui-express";
import swaggerSpecs from "./config/swagger.js";
import { EasyQError } from "./config/error.js";
import { httpStatusCode } from "./util/statusCode.js";
import { logError, logInfo } from "./config/logger.js";
import orchestratorRoutes from "./notificationOrchestrator/routes/index.js";
import tokenRoutes from "./routes/token/index.js";
import doctorDelayRoutes from "./routes/doctorDelay/index.js";
import userAddressRoutes from "./routes/userAddress/index.js";
import userDocumentsRoutes from "./routes/userDocuments/index.js";
import followUpAppointmentRoutes from "./routes/followUpAppointment/index.js";
import superAdminRoutes from "./routes/superAdmin/index.js"; // Super Admin routes
import announcementRoutes from "./routes/announcement/index.js";
import notificationRoutes from "./routes/notification/index.js";
import appointmentDocumentsRoutes from "./routes/appointmentDocuments/index.js"; // Open API for appointment documents
import hospitalAutocompleteRoutes from "./routes/hospitalAutocomplete/index.js"; // Open API for hospital autocomplete

// Import schedulers
import "./config/sheduler.js"; // 2-hour reminder scheduler
import "./config/batchScheduler.js"; // Batch orchestration schedulers
import "./config/delayCleanupScheduler.js"; // Automatic delay cleanup scheduler

dotenv.config();

const app = express();

// 1. Security middleware (should be first)
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: [
          "'self'",
          "https://api2-cd3vrfxtha-uc.a.run.app",
          "https://api3-cd3vrfxtha-uc.a.run.app",
          "http://localhost:3000",
        ],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

// 2. CORS configuration
app.use(
  cors({
    credentials: true,
    origin: function (origin, callback) {
      // Allow requests with no origin (like mobile apps, curl, etc.)
      if (!origin) return callback(null, true);
      // Allow localhost, all subdomains, and any origin
      const allowed = [
        /^http:\/\/localhost(:\d+)?$/,
        /^http:\/\/127\.0\.0\.1(:\d+)?$/,
        /^https?:\/\/.+$/, // Allow all http/https origins
      ];
      if (allowed.some((re) => re.test(origin))) {
        return callback(null, true);
      }
      return callback(null, true); // fallback: allow all
    },
  })
);
// 3. HTTP request logging (early in stack)
app.use(httpLogger);

// 3.1 Serverless ETA catch-up — node-cron may miss ticks when instance is cold
app.use(batchEtaCatchUpMiddleware);

// 4. General rate limiting
app.use(generalRateLimit);

// 5. Body parsing
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// 5.1. JSON parsing error handler
app.use((error, req, res, next) => {
  if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
    return res.status(400).json({
      status: 'error',
      name: 'JSONParseError',
      message: 'Invalid JSON format in request body',
      details: error.message
    });
  }
  next(error);
});

// 6. Input sanitization and normalization
// app.use(sanitizeInput);
// app.use(normalizeInput);

// 7. Session configuration
app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: 1000 * 60 * 60 * 24,
      secure: process.env.NODE_ENV === "production",
      httpOnly: true,
    },
  })
);

// 8. Passport initialization
app.use(passport.initialize());
app.use(passport.session());

// 10. Public routes with specific rate limiting

app.use("/api/signup", authRateLimit, sign);
app.use("/api/login", authRateLimit, login);
app.use("/api/admin", authRateLimit, admin);
// app.use("/api/user", authRateLimit, login);

// 9. Swagger Documentation (public)
app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerSpecs));

// 11. Google OAuth routes
app.get(
  "/auth/google",
  passport.authenticate("google", {
    scope: ["profile", "email"],
  })
);

app.get(
  "/auth/google/callback",
  passport.authenticate("google", { failureRedirect: "/login" }),
  (req, res) => {
    logInfo("Google OAuth success", {
      userId: req.user?.userId,
      email: req.user?.email,
      ip: req.ip,
    });
    res.redirect(process.env.BASE_URL);
  }
);

// 12. Open API routes (no authentication required)
app.use("/api", userAppointments);
app.use("/api/fcm", fcmToken);
app.use("/api/orchestrator", orchestratorRoutes);
app.use("/api/token", tokenRoutes);
app.use("/api/doctor", doctorDelayRoutes);
app.use("/api/user", userAddressRoutes);
app.use("/api/user", userDocumentsRoutes);
app.use("/api/follow-up", followUpAppointmentRoutes);
app.use("/api/super-admin", superAdminRoutes);
app.use("/api/appointment", appointmentDocumentsRoutes); // Open API for user-side document upload/delete
app.use("/api/hospital", hospitalAutocompleteRoutes); // Open API for hospital autocomplete and suggestions

// 13. API routes (authentication will be applied per route basis)
app.use("/api/announcements", announcementRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api", apiRoutes);

// 14. Health check endpoint (public)
app.get("/health", (req, res) => {
  res.status(200).json({
    status: "OK",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV || "development",
  });
});

// 15. 404 handler
app.use((req, res, next) => {
  logError(new Error(`Route not found: ${req.originalUrl}`), {
    method: req.method,
    url: req.originalUrl,
    ip: req.ip,
    userAgent: req.get("User-Agent"),
  });

  next(
    new EasyQError(
      "NotFoundError",
      httpStatusCode.NOT_FOUND,
      true,
      `Cannot find ${req.originalUrl} on this server!`
    )
  );
});

// 16. Global error handler
app.use((err, req, res, next) => {
  // Process the error using our centralized error handler
  const processedError = ValidationErrorHandler.processError(err, req);
  // Log the error with context
  logError(processedError, {
    originalError: err.message,
    method: req.method,
    url: req.originalUrl,
    ip: req.ip,
    userAgent: req.get("User-Agent"),
    userId: req.user?.userId || "anonymous",
    body: req.method !== "GET" ? req.body : undefined,
  });

  // Send formatted error response
  const errorResponse =
    ValidationErrorHandler.formatErrorResponse(processedError);
  res.status(processedError.statusCode || 500).json(errorResponse);
});

export default app;
