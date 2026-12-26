# Chọn nhà cung cấp AI trong DevSphere

## Kết nối cho tài khoản và không gian làm việc

1. Mở **Cài đặt AI → Kết nối & định tuyến** trong dự án (hoặc **Cài đặt tài khoản → Nhà cung cấp AI**). Nếu bạn là chủ không gian làm việc, chuyển giữa **Không gian làm việc** và **Cá nhân**. Kết nối cá nhân dùng chung cho các dự án đặt ở chế độ **Tự động**.
2. Chọn DeepSeek, Codex (OpenAI), Google Gemini, Claude, nhà cung cấp tùy chỉnh hoặc máy chủ tự quản lý. Bốn lựa chọn chính thức có địa chỉ cố định. Bấm trực tiếp vào ô **Mã mô hình** để mở danh sách các mô hình từ thế hệ cũ tới mới nhất của hãng hoặc tự nhập thủ công bất kỳ mã mô hình (`Model ID`) nào mà khóa API hỗ trợ.
3. Với nhà cung cấp tùy chỉnh, nhập tên, địa chỉ HTTPS tương thích OpenAI, mã mô hình và khóa. Với máy chủ tự quản lý, có thể bỏ trống khóa nếu máy chủ không yêu cầu xác thực.
4. Chọn **Kiểm tra kết nối** để gửi yêu cầu mẫu. DevSphere chỉ chấp nhận phản hồi JSON xác nhận sẵn sàng. Mẫu không chứa dữ liệu dự án. Nhà cung cấp có thể tính phí.
5. Chọn **Xác minh và lưu** để xác minh lại và lưu kết nối. Nếu kiểm tra thất bại, cấu hình đang lưu vẫn còn nguyên. Mỗi tài khoản giữ một kết nối cá nhân. Dùng nút quay về mặc định của không gian làm việc để xóa kết nối cá nhân.

Khóa được mã hóa `AES-256-GCM` ở backend. Khi chỉnh mô hình trên cùng địa chỉ và nhà cung cấp, có thể để trống ô khóa để dùng lại khóa đã lưu. Đổi nhà cung cấp hoặc địa chỉ sẽ không chuyển tiếp khóa cũ đến địa chỉ khác.

## Chính sách & quyền hạn trong dự án

Trong trang **Cài đặt AI**, chuyển sang tab **Chính sách & quyền hạn**, sau đó chọn chế độ kết nối AI cho dự án và lưu.

| Chế độ | Cách xử lý yêu cầu của bạn |
| --- | --- |
| Tự động | Ưu tiên kết nối cá nhân. Khi chưa cấu hình, dùng kết nối workspace. Nếu kết nối cá nhân bị chặn, yêu cầu sẽ dừng. |
| Không gian làm việc | Dùng kết nối chung do chủ workspace chọn cho từng tác vụ. |
| Tắt | Dừng yêu cầu AI của bạn trong dự án và thu hồi các quyền AI đã cấp cho bạn tại đây. |

Quyền nghiệp vụ của thành viên vẫn áp dụng cho từng tính năng. Việc lưu khóa không mở quyền xem dữ liệu dự án. Mục **Quyền AI** cho phép PM và lập trình viên xin quyền đọc mã nguồn. PM có thể xin quyền truy cập đầy đủ để áp dụng kế hoạch. Chủ workspace hoặc PM duyệt một lượt hoặc đến thời điểm cụ thể, từ chối hoặc thu hồi. Quyền một lượt chưa sử dụng hết hạn sau 24 giờ. Người yêu cầu cũng có thể tự thu hồi quyền đã được cấp cho mình.

Đổi chế độ hoặc đổi nơi nhận mã nguồn sẽ hủy quyền đọc mã liên quan. Khi cần, hãy xin lại quyền. Việc áp dụng lịch và phân công vẫn cần PM duyệt.

## Cấu hình chung và quản trị hệ thống

- **Chủ workspace** mở **Cài đặt AI → Kết nối & định tuyến → Không gian làm việc** để chọn kết nối cho tám tác vụ. Lưu kết nối mới sẽ phân bổ cả tám tác vụ cho kết nối này. Chọn chính sách chỉ dùng máy chủ tự quản lý nếu cần giới hạn dữ liệu. Trong chế độ này, kết nối cá nhân phải dùng đúng địa chỉ máy chủ tự quản lý đã bật tại workspace.
- **Quản trị viên hệ thống** mở **Quản trị hệ thống → Sử dụng AI**:
  - **Chính sách nhà cung cấp AI**: bật hoặc tắt từng nhà cung cấp và chế độ chỉ dùng nhà cung cấp chính thức.
  - **Danh mục mô hình AI**: thêm hoặc xóa các mã mô hình mới cho từng nhà cung cấp khi hãng phát hành mô hình mới. Người dùng cuối vẫn luôn có thể nhập thủ công mã mô hình bất kỳ.
- Nếu hệ thống chỉ cho nhà cung cấp chính thức còn workspace chỉ cho máy chủ tự quản lý, không có kết nối hợp lệ. Chủ workspace và quản trị viên cần thống nhất chính sách trước khi tiếp tục.

## Yêu cầu triển khai Production

Máy chủ tự quản lý cần hỗ trợ Chat Completions và phản hồi JSON (`/` hoặc `/v1`). Trong môi trường `prod`, chỉ cho phép điểm cuối HTTPS công khai hoặc HTTPS nội bộ đã duyệt tại workspace (`devsphere.ai.allow-loopback-self-host=false`). Khi triển khai, cần áp dụng đầy đủ các migration qua `V021` và cấu hình biến môi trường bắt buộc `AI_SECRET_ENCRYPTION_KEY` (chuỗi Base64 giải mã đúng 32 byte, tạo bằng `openssl rand -base64 32`) và giữ ổn định khóa này để giải mã các khóa API đã lưu.
