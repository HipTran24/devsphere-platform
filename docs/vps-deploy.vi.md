# Hướng dẫn triển khai DevSphere lên VPS (6 GB RAM / 4 Core / 66 GB SSD)

Tài liệu này tối ưu riêng cho VPS Linux (Ubuntu 22.04/24.04 hoặc Debian 12) cấu hình **6 GB RAM / 4 vCPU / 66 GB SSD**, dùng lớp ghi đè `compose.vps.yaml` trên nền `compose.prod.yaml`.

## Phân bổ tài nguyên trên VPS 6 GB RAM

| Dịch vụ | Giới hạn CPU | Giới hạn RAM | Ghi chú tối ưu |
| --- | :---: | :---: | --- |
| `backend` (Spring Boot JDK 27 + CP-SAT) | `2.5` | `2 GB` | `-Xms384m -Xmx1400m`, Hikari pool `15`, tối đa `2` solver song song |
| `clamav` (quét virus tệp đính kèm) | `1.0` | `1.6 GB` | Tắt `ConcurrentDatabaseReload` để không nhân đôi RAM khi nạp chữ ký |
| `postgres` 18.7 | `1.5` | `1 GB` | `shared_buffers=256MB`, `effective_cache_size=512MB`, `max_connections=80` |
| `frontend` (Next.js 16) | `0.75` | `512 MB` | `NODE_OPTIONS=--max-old-space-size=384` |
| `redis` 7.4 | `0.5` | `256 MB` | `--maxmemory 128mb --appendonly yes` |
| `nginx` 1.28 | `0.5` | `128 MB` | TLS 1.2/1.3, proxy `/api/v1/` & `/ws`, chặn `/actuator/` |
| `prometheus`, `loki`, `alloy`, `grafana` | *Tắt mặc định* | *Profile `monitoring`* | Chỉ bật khi cần theo dõi chuyên sâu |

Tổng tiêu thụ thực tế khối cốt lõi (6 container + OS): **~3.2 – 4.2 GB RAM**, đi kèm **4 GB Swap** chống tràn bộ nhớ đột biến.

---

## Bước 1: Chuẩn bị VPS (chạy 1 lần với quyền root)

1. Trỏ bản ghi DNS `A` của tên miền (ví dụ `devsphere.yourdomain.com`) về địa chỉ IP của VPS.
2. SSH vào VPS và tải mã nguồn vào `/opt/devsphere`, sau đó chạy bootstrap:

```bash
git clone https://github.com/HipTran24/devsphere-platform.git /opt/devsphere
sudo /opt/devsphere/infra/vps/vps-bootstrap.sh
sudo chown -R devsphere:devsphere /opt/devsphere
```

> Mặc định `vps-bootstrap.sh` **không** tắt đăng nhập SSH bằng mật khẩu để tránh khóa phiên SSH của bạn. Sau khi đã thêm SSH public key thành công, bạn có thể chạy lại với `sudo HARDEN_SSH=1 /opt/devsphere/infra/vps/vps-bootstrap.sh`.

---

## Bước 2: Chuẩn bị Object Storage tương thích S3 (Cloudflare R2 / AWS S3 / DigitalOcean Spaces / MinIO HTTPS)

Vì profile `prod` bắt buộc `STORAGE_MODE=aws` cho tệp đính kèm và readiness check:
* Tạo một bucket private (ví dụ `devsphere-attachments-prod`) và tạo cặp khóa `AWS_ACCESS_KEY_ID` + `AWS_SECRET_ACCESS_KEY` có quyền đọc/ghi trên bucket đó.
* **Lưu ý với Cloudflare R2:** Đặt `AWS_REGION=us-east-1` (không dùng `auto`), `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, `S3_PATH_STYLE_ACCESS=true`.

---

## Bước 3: Tạo tệp `.env` (`chmod 600`) trên VPS

Chuyển sang user `devsphere`:

```bash
sudo -iu devsphere
cd /opt/devsphere
cp .env.example .env
chmod 600 .env
```

Tạo các khóa ngẫu nhiên an toàn bằng `openssl`:

```bash
openssl rand -base64 32   # dùng cho AUTH_SESSION_SIGNING_KEY
openssl rand -base64 32   # dùng cho AI_SECRET_ENCRYPTION_KEY (CỐ ĐỊNH, không xoay ngẫu nhiên)
openssl rand -base64 36   # dùng cho BACKUP_ENCRYPTION_KEY
openssl rand -hex 24      # dùng cho DATABASE_PASSWORD, MIGRATION_PASSWORD, REDIS_PASSWORD, GRAFANA_ADMIN_PASSWORD
```

Điền tối thiểu các biến bắt buộc vào `/opt/devsphere/.env`:
* **Tên miền & SSL:** `NGINX_SERVER_NAME`, `LETSENCRYPT_EMAIL`
* **Cơ sở dữ liệu & Redis:** `MIGRATION_PASSWORD`, `DATABASE_PASSWORD`, `REDIS_PASSWORD`
* **Khóa bảo mật:** `AUTH_SESSION_SIGNING_KEY`, `AI_SECRET_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY`, `GRAFANA_ADMIN_PASSWORD` (bắt buộc bởi kiểm tra Compose và sẵn sàng khi bật `--profile monitoring`)
* **Lưu trữ S3/R2:** `AWS_REGION`, `S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, và (nếu không phải AWS S3 gốc) `S3_ENDPOINT`, `S3_PATH_STYLE_ACCESS=true`
* **Tài khoản Admin khởi tạo sẵn trên VPS (khuyên dùng cho lần đầu deploy):**
  ```env
  BOOTSTRAP_ADMIN_EMAIL=admin@example.com
  BOOTSTRAP_ADMIN_PASSWORD=<mat-khau-admin-cua-ban>
  BOOTSTRAP_ADMIN_DISPLAY_NAME=System Admin
  ```
  Khi backend khởi động lần đầu, hệ thống tự động tạo tài khoản với quyền `ADMIN` (`ACTIVE`, đã xác minh email, băm mật khẩu Argon2id). Nếu tài khoản đã tồn tại, runner không ghi đè mật khẩu cũ; sau khi đăng nhập thành công bạn có thể xóa `BOOTSTRAP_ADMIN_PASSWORD` khỏi `.env` nếu muốn.
* **Đăng nhập bằng Google (OAuth2 PKCE):**
  Trên Google Cloud Console → *APIs & Services → Credentials → OAuth 2.0 Client ID (Web application)*, thêm **Authorized JavaScript origins** là `https://<ten-mien>` và **Authorized redirect URIs** là `https://<ten-mien>/oauth/google/callback`, đồng thời **Publish** OAuth Consent Screen nếu muốn mọi Gmail đều đăng nhập được. Sau đó thêm vào `.env`:
  ```env
  OAUTH_GOOGLE_ENABLED=true
  OAUTH_GOOGLE_CLIENT_ID=<client-id>.apps.googleusercontent.com
  OAUTH_GOOGLE_CLIENT_SECRET=<client-secret>
  OAUTH_GOOGLE_REDIRECT_URI=https://<ten-mien>/oauth/google/callback
  ```
* **Gửi mã OTP (Đăng ký / Quên mật khẩu) & Email mời dự án (Gmail SMTP hoặc SMTP khác):**
  Tạo 2 khóa Base64 32-byte **khác nhau** bằng `openssl rand -base64 32` cho `AUTH_OTP_HMAC_KEY` và `AUTH_OTP_ENCRYPTION_KEY`, sau đó cấu hình:
  ```env
  AUTH_OTP_HMAC_KEY=<khoa-base64-32-byte-thu-1>
  AUTH_OTP_ENCRYPTION_KEY=<khoa-base64-32-byte-thu-2>
  AUTH_MAIL_FROM=<email-gui-duoc-smtp-chap-nhan>
  SPRING_MAIL_HOST=smtp.gmail.com
  SPRING_MAIL_PORT=587
  SPRING_MAIL_USERNAME=<tai-khoan-smtp>
  SPRING_MAIL_PASSWORD=<app-password-smtp>
  SPRING_MAIL_PROPERTIES_MAIL_SMTP_AUTH=true
  SPRING_MAIL_PROPERTIES_MAIL_SMTP_STARTTLS_ENABLE=true
  SPRING_MAIL_PROPERTIES_MAIL_SMTP_STARTTLS_REQUIRED=true
  SPRING_MAIL_PROPERTIES_MAIL_SMTP_SSL_CHECKSERVERIDENTITY=true
  DEVSPHERE_PROJECT_INVITATION_FRONTEND_URL=https://<ten-mien>
  ```
  > Nếu gửi OTP thất bại trên VPS (ví dụ nhà cung cấp VPS chặn cổng outbound `587` hoặc sai App Password), xem log chi tiết bằng: `docker logs devsphere-backend | grep "OTP mail delivery failed"`.

---

## Bước 4: Cấp chứng chỉ HTTPS Let's Encrypt

```bash
cd /opt/devsphere
./infra/nginx/init-letsencrypt.sh
```

Thêm cron tự động gia hạn chứng chỉ SSL và sao lưu PostgreSQL hàng ngày (`crontab -e` dưới user `devsphere`):

```cron
0 2 * * * /opt/devsphere/infra/backup/backup-postgres.sh --dir /var/backups/devsphere >> /var/log/devsphere-backup.log 2>&1
30 3 * * 1 docker compose -f /opt/devsphere/compose.prod.yaml -f /opt/devsphere/compose.vps.yaml --env-file /opt/devsphere/.env --profile tools run --rm certbot renew --quiet && docker exec devsphere-nginx nginx -s reload
```

---

## Bước 5: Triển khai & Kiểm tra hoạt động

### Cách 1: Build và chạy trực tiếp trên VPS (lần đầu)
```bash
cd /opt/devsphere
./infra/aws/deploy.sh --vps
```

### Cách 2 (Khuyên dùng cho các lần cập nhật sau): Pull image đã build sẵn từ GHCR
```bash
cd /opt/devsphere
BACKEND_IMAGE="ghcr.io/<owner>/devsphere-backend@sha256:<digest>" \
FRONTEND_IMAGE="ghcr.io/<owner>/devsphere-frontend@sha256:<digest>" \
GHCR_USER="<github-user>" \
./infra/aws/deploy.sh --vps --published <<< "<ghcr-token>"
```

Script sẽ tự động:
1. Kiểm tra quyền `chmod 600 .env` và đầy đủ biến bắt buộc (gồm cả `AI_SECRET_ENCRYPTION_KEY`).
2. Sao lưu mã hóa PostgreSQL trước khi chạy Flyway migration.
3. Chạy `database-setup` cấp quyền least-privilege cho role `devsphere_app`.
4. Khởi chạy 6 container cốt lõi, chờ `backend` báo `healthy`, kiểm tra `/healthz`, xác nhận `/actuator/health` trả `404` và kiểm tra kết nối WebSocket `/ws`.

### Kiểm tra tài nguyên & Rollback khi cần
```bash
docker stats --no-stream
./infra/aws/deploy.sh --vps --rollback
```

### Bật thêm Monitoring (`Prometheus` / `Grafana` / `Loki` / `Alloy`) khi cần
```bash
docker compose -f compose.prod.yaml -f compose.vps.yaml --env-file .env --profile monitoring up -d
```
*(Truy cập Grafana an toàn qua SSH tunnel: `ssh -L 3001:127.0.0.1:3001 user@vps-ip` rồi mở `http://127.0.0.1:3001`.)*
