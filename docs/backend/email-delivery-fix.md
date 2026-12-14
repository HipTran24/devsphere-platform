# Local email delivery

The frontend uses the Spring authentication API by default. Start both applications from the instructions in the [README](../../README.md). Next.js proxies browser requests to `http://localhost:8080` by default. Set `DEVSPHERE_BACKEND_URL` before starting Next.js if Spring uses another address. Use `NEXT_PUBLIC_AUTH_MOCK=true npm run dev` for the standalone frontend demo.

## SMTP configuration

Set `AUTH_MAIL_FROM` to an address approved by the SMTP provider. When using the local backend `.env` file, use Spring's properties names for SMTP configuration. The following example references credentials supplied through the backend process environment and uses STARTTLS on port 587. Use the host, port, and TLS mode required by your provider.

```properties
spring.mail.host=smtp.example.test
spring.mail.port=587
spring.mail.username=${DEVSPHERE_SMTP_USERNAME}
spring.mail.password=${DEVSPHERE_SMTP_PASSWORD}
spring.mail.properties[mail.smtp.auth]=true
spring.mail.properties[mail.smtp.starttls.enable]=true
spring.mail.properties[mail.smtp.starttls.required]=true
spring.mail.properties[mail.smtp.ssl.checkserveridentity]=true
```

Set `AUTH_OTP_HMAC_KEY` and `AUTH_OTP_ENCRYPTION_KEY` for registration and password recovery. Treat these keys, SMTP credentials, verification codes, and reset grants as secrets. The code screen can survive a browser reload. After the password reset code is accepted, the reset grant lives in browser memory until it is used, expires, or the page is reloaded.

## Delivery and retry

- Registration and resend return a verification receipt after the backend queues an email. Resend enforces a 30-second cooldown. A pending user who signs in with the correct password can reopen the latest verification receipt for their current email when one exists.
- Password recovery returns the same accepted response for eligible and ineligible addresses. Eligible requests queue an email and enforce a 60-second resend cooldown. The authentication mail worker polls for these jobs and retries SMTP failures.
- Notification emails use the operations outbox. A retryable transport error keeps the notification email `PENDING`. A terminal transition marks it `FAILED`, including when a later dispatch finds that the final attempt's lease expired. A system administrator can retry or requeue the failed job and the notification returns to `PENDING`. The dispatcher records `SENT` when the sending attempt still holds its lease and skips notifications already marked `SENT`. An ambiguous SMTP result or a lease expiring after SMTP acceptance can cause duplicate delivery.

For a local check, use an inbox you control and confirm receipt separately from the HTTP response or job status. For a notification email, a system administrator can inspect `NOTIFICATION_EMAIL` jobs and dispatch due work through `POST /api/v1/admin/operations/jobs/dispatch?jobKind=NOTIFICATION_EMAIL`. Workspace invitation acceptance uses a single-use token from the membership API. In-app alerts have their own delivery channel.

The registration and password recovery integration tests capture mail to exercise code verification without exposing codes in test output. The frontend Playwright auth suite uses the explicitly enabled demo. See the [registration contract](../api/email-registration.openapi.yaml) and [password recovery contract](../api/password-recovery.openapi.yaml).

On December 15, 2026, a real-mode browser check against Spring and PostgreSQL passed signup, code-screen reload, resend, verification, password recovery, reset, and login using captured test SMTP. In a separate controlled test, Gmail SMTP accepted messages for verification, recovery, and notification jobs. Inbox receipt is a separate check.

Project member invitations use a dedicated mail job. The local profile defaults the invitation frontend origin to `http://localhost:3000`. Set `devsphere.project.invitation.frontend-url` or the process environment variable `DEVSPHERE_PROJECT_INVITATION_FRONTEND_URL` to override it. Set an explicit HTTPS origin in a deployed environment. The email link identifies the invitation. The recipient signs in with the verified address that received it before accepting or declining. Workspace-only invitations continue to use the membership API.
