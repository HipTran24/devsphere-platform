# Quét mã nguồn GitHub trong Trợ lý AI

## Cách sử dụng

1. Kết nối repo trong **GitHub** của dự án. Với repo riêng tư, GitHub App cần quyền đọc nội dung. DevSphere kiểm tra một webhook đã xử lý thành công với đúng mã repo và mã cài đặt GitHub App. Nếu gặp `SOURCE_UNVERIFIED`, kiểm tra lượt chuyển webhook đến `/api/v1/github/webhook` và trạng thái xử lý.
2. Người tạo dự án có vai trò PM hoặc lập trình viên mở **Trợ lý AI** và bật **Tra cứu mã nguồn trong repo đã kết nối**. Yêu cầu quyền đọc repo trong **Chính sách AI** nếu cần.
3. Chọn **Quét tất cả các nhánh** để lập chỉ mục cục bộ. Bật tự cập nhật trước khi quét nếu cần theo dõi các lần đẩy mã. Quyền một lượt chỉ cho phép một thao tác. Nếu muốn vừa quét vừa hỏi nhiều câu, hãy dùng quyền có thời hạn.
4. Xem số nhánh đã xử lý và chọn nhánh để kiểm tra commit, số tệp đã lập chỉ mục, số tệp bị loại, số dòng, ký hiệu và các liên kết dự kiến. Mở **Xem tham chiếu** để tìm theo tên tệp, lớp hoặc hàm.
5. Chọn **Soạn câu hỏi đánh giá dự án**, kiểm tra câu hỏi rồi bấm **Gửi**. Nếu bật so sánh, hệ thống đối chiếu đầu nhánh trên GitHub với chỉ mục trước khi gửi số liệu. Tệp trên các nhánh khác nhau có thể trùng nhau.
6. Đối chiếu dẫn chứng trong câu trả lời với **Vị trí mã nguồn đã gửi cho AI** và mã tại đúng commit. Nếu có commit mới giữa hai lần kiểm tra, phiên bản ghi trong câu trả lời là phiên bản đã dùng cho câu hỏi đó.

## Phạm vi và giới hạn

- Quét đầu mỗi nhánh hiện có, dùng chung kết quả khi SHA trùng nhau. Không duyệt lịch sử mọi commit, tag, nội dung submodule hoặc tệp lớn lưu riêng trong Git LFS.
- Khi bật tự cập nhật, các sự kiện push, tạo và xóa đã xử lý sẽ đặt lịch đồng bộ lại. Chu kỳ kiểm tra dự phòng là 30 phút. Tác vụ cần phiên đăng nhập, quyền dự án và quyền đọc hợp lệ. Nếu phiên đã hết hạn, đăng nhập và bắt đầu quét lại.
- Trên mỗi commit, giới hạn là ZIP 16 MiB, dữ liệu giải nén 48 MiB, 12.000 mục và 12 × 1.024 × 1.024 ký tự đã lọc. Hệ thống bỏ qua tệp trên 512 KiB, nội dung không phải văn bản UTF-8, tệp trống, đường dẫn bị loại, một số dạng dữ liệu nhạy cảm, mã sinh tự động và tệp khóa phụ thuộc. Không coi nhánh báo lỗi là đã quét thành công.
- Tên định nghĩa và vị trí tham chiếu được suy ra bằng quy tắc văn bản. Chỉ liên kết tên có một định nghĩa nhận diện được, tối đa một liên kết cho mỗi tên ở mỗi tệp gọi. Phân tích có thể bỏ sót bí danh, hàm nạp động hoặc nhận nhầm văn bản. Mỗi commit giới hạn 40.000 định nghĩa và 60.000 liên kết, bỏ qua dòng dài hơn 4.096 ký tự khi phân tích liên kết. Chỉ số tệp kiểm thử dựa trên tên tệp, không đo độ bao phủ kiểm thử.
- Thao tác quét không gọi mô hình. Khi hỏi với nguồn mã, mô hình nhận thống kê tổng hợp và tối đa 14 trích đoạn, mỗi đoạn tối đa 2.000 ký tự của nhánh được chọn. Nếu yêu cầu so sánh, mô hình nhận số lượng nhánh đã cập nhật và mẫu thống kê tối đa 20 nhánh còn khớp. Chỉ gửi nếu chính sách dự án cho phép chia sẻ mã với nhà cung cấp đã chọn.
- PostgreSQL lưu sơ đồ cấu trúc đã mã hóa, tên nhánh, SHA và số liệu. Nội dung tệp không được ghi vào chỉ mục bền vững. Dùng **Xóa chỉ mục** để hủy tác vụ và xóa dữ liệu chỉ mục. Ngắt kết nối repo cũng xóa chỉ mục.
