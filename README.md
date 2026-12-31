# NetWatch — Full-Stack Network Monitoring System

NetWatch is a responsive, full-stack Network Monitoring System built to monitor authorized network hosts and public endpoints with real probe checks, interactive analytics, alerting, private PDF/CSV reporting, and role-based access control.

> **Runtime Note:** To run live end-to-end inside this Node.js / Vite workspace on port 3000, the backend uses **Express + TypeScript + `node:sqlite`** with real ICMP ping probes (`child_process.execFile`), `scrypt` password hashing, and `pdfkit` PDF generation rather than a separate Python/Flask server.

## Core Features

- **Authentication & Role-Based Access Control**
  - First-run inline administrator setup (locks automatically once an admin account exists).
  - Standard user registration (always assigned the `user` role; server ignores any client-supplied role field).
  - Login with email validation, show/hide password toggle, Remember me (7-day vs 24-hour session), rate limiting, and session regeneration.
  - Honest password reset flow: explicitly reports when SMTP variables are unconfigured instead of faking email delivery.
  - Password change revoking other active sessions.
- **Real Network Monitoring Engine (`server/monitor.ts`)**
  - Executes real ICMP ping probes via `execFile('ping', ...)` with strict argument arrays (no shell execution).
  - Falls back cleanly to TCP handshake probes (ports `443` / `80`) if raw ICMP is unavailable or blocked by the OS.
  - Records exact latency (`min`, `avg`, `max`, `jitter`), packet loss, sent/received counts, and failure reasons.
  - Validates hosts and resolved DNS records before probing to block loopback, RFC1918 private networks, multicast, and cloud metadata endpoints.
  - Background scheduler checks due devices every 15 seconds; dashboard refreshes every 20 seconds.
- **Monitoring & Reporting**
  - Live dashboard with all 8 key metrics derived directly from SQLite.
  - Device CRUD with search, status filters, single-device probe trigger, and detail drawer.
  - Device uptime tracking using `(Successful valid checks / Total valid checks) × 100`.
  - Interactive Recharts analytics (`24h`, `7d`, `30d`, and custom date ranges).
  - Alert history for high latency, offline hosts, packet loss, recovery, and check failures.
  - Paginated network history table with search and date/status/device filters.
  - Private PDF (`pdfkit`) and CSV exports stored outside public static directories (`./data/reports/`).
  - Administrator panel with authorized user role management and filterable security audit logs.

## Project Structure

```text
├── server.ts                  # Express + Vite entry point on port 3000
├── server/
│   ├── config.ts              # Environment configuration
│   ├── db.ts                  # SQLite schema & connection (node:sqlite)
│   ├── monitor.ts             # Real ICMP/TCP probing & background scheduler
│   ├── reports.ts             # PDFKit & CSV report generators
│   ├── routes.ts              # REST API endpoints with auth, CSRF & RBAC
│   ├── security.ts            # scrypt hashing, cookies, host validation & audit logs
│   └── types.ts               # Server row interfaces
├── src/
│   ├── App.tsx                # Auth bootstrap, theme sync & SPA routing
│   ├── index.css              # Tailwind v4 + class-based dark variant
│   ├── types.ts               # Shared frontend types
│   ├── services/api.ts        # Credentialed fetch wrapper with in-memory CSRF token
│   ├── components/            # AuthScreen, Layout shell, shared UI primitives
│   └── pages/                 # Dashboard, Devices, Uptime, Analytics, Alerts, History, Reports, Settings, Admin
├── .env.example
└── package.json
```

## Local Setup & Commands

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment (optional for local dev):**
   Copy `.env.example` to `.env` and fill in any desired values:
   - `SESSION_SECRET`: Random string (≥ 16 chars) for session token HMAC peppering (auto-generated in memory if omitted).
   - `DB_PATH`: Optional SQLite database path (defaults to `./data/netwatch.db`).
   - `ALLOWED_ORIGINS`: Optional comma-separated trusted CORS origins.
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`: Optional SMTP configuration for password reset emails.
3. **Run in development:**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.
4. **Build and run for production:**
   ```bash
   npm run build
   npm start
   ```

## First-Run Account Setup

No hardcoded demo passwords are seeded into the source code. On first launch:

1. Open the app and complete the **Set up administrator account** form to create your initial Admin account.
2. Once created, the setup route locks permanently.
3. Sign out and use **Create an account** to register standard (`user`) accounts and verify data isolation.

## Key Security Controls & Known Limitations

**Safeguards implemented:**
- `scrypt` password hashing with random per-user salt and `timingSafeEqual` verification.
- Parameterized SQLite prepared statements across all database queries.
- Opaque session tokens stored only as HMAC-SHA256 hashes server-side; cookies set `HttpOnly` with `SameSite=None; Secure; Partitioned` over HTTPS.
- Per-session CSRF token (`X-CSRF-Token`) and Origin validation on state-changing routes.
- Per-user ownership verification (`403 Forbidden`) on devices, alerts, history, and report downloads.
- Strict server-side role enforcement (`403 Forbidden`) on `/api/admin/*` endpoints.
- CSV formula-injection neutralization and path traversal verification on report downloads.
- Login rate limiting (no permanent lockouts) and structured security event logs.

**Documented limitations:**
- Password reset email dispatch requires connecting an SMTP mail transport (e.g., Nodemailer) when SMTP environment variables are configured.
- Hosted server-side probing intentionally blocks RFC1918 private LAN addresses (`10.x`, `172.16-31.x`, `192.168.x`), loopback, and cloud metadata IPs to prevent SSRF; monitoring private LAN devices requires deploying an internal agent on that network.
- No system is completely secure; before public production deployment, place behind TLS termination, configure persistent `SESSION_SECRET`, attach external log aggregation, and perform periodic penetration testing.

## Security Testing Checklist

1. Call `GET /api/dashboard` without signing in → returns `401`.
2. Submit wrong password 6 times → returns `429` rate-limit error and logs failed attempts.
3. Register a second standard user and try `GET /api/devices/<user1_device_id>` → returns `403` and writes `unauthorized_device_access`.
4. As a standard user, call `GET /api/admin/security-logs` → returns `403` and writes `unauthorized_admin_access`.
5. Attempt to download another user's report via `GET /api/reports/<id>/download` → returns `403`.
6. Sign out and reuse an old session or access private views → returns `401`.
7. Submit `127.0.0.1`, `169.254.169.254`, or `1.1.1.1; ls` as a device host → rejected with `400`.
8. Include `"role": "admin"` inside `POST /api/register` or `PUT /api/settings` → ignored by server.
