# EasyQ API - Hospital Management System

## 🏥 **Overview**

EasyQ API is a comprehensive hospital management system that provides complete solutions for hospital administration, doctor management, appointment scheduling, patient care, and clinical documentation.

## 🚀 **Quick Start**

### **Prerequisites**
- Node.js (v16+)
- MongoDB
- Firebase account
- Redis (optional, for caching)

### **Installation**
```bash
# Clone the repository
git clone <repository-url>
cd easyQ_api

# Install dependencies
npm install

# Set up environment variables
cp .env.example .env
# Edit .env with your configuration

# Start the server
npm start
```

### **API Documentation**
- **Swagger UI**: `http://localhost:3000/api-docs`
- **Health Check**: `http://localhost:3000/health`

## 📚 **Documentation**

All comprehensive documentation is now organized in the `docs/` folder:

### **📖 [Documentation Hub](./docs/README.md)**
Complete documentation index with links to all guides and references.

### **🏗️ [Codebase Analysis](./docs/CODEBASE_ANALYSIS_AND_RECOMMENDATIONS.md)**
Detailed analysis of the current codebase with improvement recommendations.

### **📋 [Action Items & Roadmap](./docs/ACTION_ITEMS_AND_ROADMAP.md)**
Immediate action items and implementation roadmap for codebase improvements.

### **🔧 [API Testing Guide](./docs/COMPLETE_CURL_COMMANDS.md)**
Complete curl commands for testing all API endpoints.

### **📊 [Admin Requirements & Status](./docs/ADMIN_REQUIREMENTS_AND_STATUS.md)**
Admin portal requirements and current API implementation status.

### **📖 [API Reference](./docs/api.md)**
Comprehensive API documentation and specifications.

### **✨ [Features Overview](./docs/features.md)**
Complete list of features and capabilities.

## 🏗️ **Architecture**

### **Current Structure**
```
src/
├── app.js              # Main application setup
├── server.js           # Server initialization
├── routes/             # Route definitions
├── controller/         # Request handlers
├── services/           # Business logic
├── model/              # Database models
├── middleware/         # Custom middleware
├── config/             # Configuration files
├── util/               # Utility functions
└── policies/           # Authorization policies
```

### **Key Features**
- **MVC Architecture**: Clean separation of concerns
- **JWT Authentication**: Secure token-based authentication
- **Role-based Access**: Granular permission system
- **File Management**: Firebase integration for document storage
- **QR Code System**: Patient check-in/check-out functionality
- **Real-time Updates**: WebSocket support for live updates

## 📊 **API Status**

### **✅ Completed (67.5%)**
- **Doctor Management**: 100% ✅ (6/6 APIs)
- **Appointment System**: 100% ✅ (9/9 APIs)
- **Patient Notes**: 100% ✅ (4/4 APIs)
- **QR Code System**: 100% ✅ (2/2 APIs)
- **Dashboard**: 100% ✅ (1/1 APIs)

### **🔄 In Progress**
- **Account Management**: 40% (2/5 APIs)
- **Hospital Management**: 60% (3/5 APIs)
- **Document Management**: 40% (2/5 APIs)

### **❌ Pending**
- **Notifications**: 0% (0/2 APIs)
- **Activity Logs**: 0% (0/2 APIs)

## 🔧 **Development**

### **Environment Setup**
```bash
# Development
npm run dev

# Production
npm start

# Testing
npm test
```

### **Code Quality**
- **Linting**: ESLint configuration included
- **Formatting**: Prettier configuration
- **Testing**: Jest framework setup
- **Documentation**: JSDoc and Swagger

## 🔒 **Security**

### **Implemented Security Measures**
- **Helmet**: Security headers and CSP
- **CORS**: Cross-origin resource sharing
- **Rate Limiting**: API rate limiting
- **Input Validation**: XSS protection
- **JWT Authentication**: Secure token system
- **Role-based Authorization**: Granular permissions

## 📈 **Performance**

### **Current Optimizations**
- **Database Indexing**: Optimized queries
- **Connection Pooling**: Efficient database connections
- **File Compression**: Optimized file uploads
- **Response Caching**: Improved response times

### **Planned Improvements**
- **Redis Caching**: Advanced caching strategy
- **CDN Integration**: Content delivery optimization
- **Database Optimization**: Query performance improvements
- **Load Balancing**: Scalability enhancements

## 🤝 **Contributing**

### **Development Workflow**
1. **Review [Codebase Analysis](./docs/CODEBASE_ANALYSIS_AND_RECOMMENDATIONS.md)**
2. **Check [Action Items](./docs/ACTION_ITEMS_AND_ROADMAP.md)**
3. **Follow coding standards**
4. **Write tests for new features**
5. **Update documentation**

### **Code Standards**
- **Naming**: camelCase for variables, PascalCase for classes
- **File Size**: Keep files under 200 lines
- **Functions**: Keep functions under 50 lines
- **Comments**: Use JSDoc for documentation
- **Testing**: Maintain 80%+ code coverage

## 📞 **Support**

### **Getting Help**
- **Documentation**: [Complete docs](./docs/README.md)
- **API Testing**: [Curl commands](./docs/COMPLETE_CURL_COMMANDS.md)
- **Code Analysis**: [Detailed analysis](./docs/CODEBASE_ANALYSIS_AND_RECOMMENDATIONS.md)
- **Implementation Guide**: [Action items](./docs/ACTION_ITEMS_AND_ROADMAP.md)

### **Resources**
- **API Documentation**: Available at `/api-docs`
- **Health Check**: Available at `/health`
- **Testing Guide**: Complete curl commands provided
- **Development Guide**: Step-by-step implementation roadmap

## 📄 **License**

This project is licensed under the MIT License - see the LICENSE file for details.

## 🎉 **Acknowledgments**

- **MongoDB**: Database solution
- **Firebase**: File storage and authentication
- **Express.js**: Web framework
- **JWT**: Authentication tokens
- **Swagger**: API documentation

---

**Ready to build the future of healthcare management! 🏥🚀**

### Database reset (test/local only)

Preview transactional wipe (keeps users, hospitals, staff):

```bash
node scripts/reset-database.js --dry-run
```

Run it:

```bash
node scripts/reset-database.js --confirm RESET
```

Wipe everything, including accounts and ID counters:

```bash
node scripts/reset-database.js --all --dry-run
node scripts/reset-database.js --all --confirm RESET
```
## Local environment and Firebase credentials

1. Copy `.env.example` to `.env` and fill in the required values from your secure environment or deployment secret store.
2. Place the Firebase service-account JSON file in a private local location that is not committed to Git or included in shared ZIP archives.
3. Set `SERVICE_ACCOUNT_PATH` to that file path and configure the matching Firebase project and storage bucket values.
4. Keep `.env`, service-account JSON files, private keys, and production connection strings out of source control and shared archives.

The backend ZIP intentionally does not include environment files or Firebase private credentials. The `src/config/firebase.js` compatibility module reuses the single Firebase Admin initialization path in `src/config/firebaseAdmin.js`.


## Appointment booking notification operations

Staff appointment notifications are generated only after the existing `POST /api/appoitment/process` path validates and saves successful payment status. The outbox creates one MongoDB notification for the owning Admin and one for the selected Doctor. Creating an appointment does not itself trigger staff notifications; patient-supplied payment status is not treated as proof of payment. The payment-processing endpoint requires an Admin Bearer token, matching `x-user-id`, and an active, approved Admin assigned to the appointment's hospital. This is an Admin-authorized confirmation path; no payment-provider webhook signature verification is implemented in this repository.

Failed appointment-event recovery defaults to dry-run:

```bash
npm run notifications:recover-failed-appointments
```

Review the report and explicitly apply only against the intended non-production database:

```bash
npm run notifications:recover-failed-appointments -- --apply
```

Limit the scan (maximum 500):

```bash
node src/scripts/recover-failed-appointment-notifications.js --limit=100
```

Configure `MONGO_URI` and `MONGODB_DB_NAME` from a secure environment. `MONGODB_DB_NAME` defaults to the legacy `easyQ_test` value when omitted. Do not deploy or run repair commands against production without explicit operator approval.
