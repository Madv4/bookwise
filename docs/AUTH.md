# Authentication contract

Auth.js v5 uses the Credentials provider and JWT sessions. Passwords are hashed with bcrypt cost 12. The API issues HS256 JWTs signed by AUTH_SECRET, with sub (user UUID), tenantId and role. Issuer is bookwise and audience is bookwise-api. Auth.js custom encode/decode uses this same contract; no JWE or OAuth is involved. Session cookies use Auth.js CSRF protection and httpOnly cookies; HTTPS deployments use secure cookies. Local HTTP is for development only.

The browser receives a 15-minute API bearer through its authenticated session. The API verifies the algorithm, signature, issuer, audience and expiry with jose. Every request reloads the active membership; stale role claims cannot preserve revoked privileges. Tenant switching checks the requested membership and returns a fresh signed token. No client-supplied tenant or role is accepted as proof of membership.

Magic, reset and verification tokens contain 256 bits of entropy. AuthToken stores SHA-256 digests only, expires after one hour and is claimed atomically through a conditional update. Outbox delivery necessarily carries the one-time email link and must be retained only until delivery. Login attempts are limited per IP and email; five failed attempts lock the email for 15 minutes. Unknown email addresses receive the same token-request response.

The API accepts bearer authentication, not browser session cookies; authenticated API mutations therefore do not rely on ambient cookies. CORS permits only WEB_URL. Auth.js handles CSRF on its own sign-in and sign-out routes.

Pending verification: real-database auth and tenant-isolation integration tests require the local PostgreSQL and Redis services.
