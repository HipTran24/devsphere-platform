# Giao diện DevSphere kết nối backend

## Điều hướng

| Bề mặt | Luồng hoạt động trên backend |
| --- | --- |
| Workspace Home và Setup | Liệt kê workspace theo phiên đăng nhập, tạo workspace/dự án và đề cử PM. |
| Overview, Members, Settings | Đọc thông tin dự án, quản lý lời mời và vai trò theo quyền, cập nhật dự án và trạng thái vòng đời. |
| Requirements, Backlog | Tạo và duyệt yêu cầu, xem phiên bản, quyết định yêu cầu thay đổi, phân rã công việc, phân công, dependency và tiêu chí nghiệm thu. |
| Board, Sprints | Lập, bắt đầu và đóng sprint. Kéo thả trên desktop hoặc dùng các nút chuyển trạng thái. Hành động nghiệm thu dành cho PM. |
| Gantt và AI Planning | Gantt hiển thị lịch đã áp dụng, ngày đã khóa và múi giờ dự án. PM xem toàn bộ lịch trong dự án. Developer xem công việc còn được giao cho mình. PM lập đề xuất, chạy solver, xem kết quả và áp dụng theo quyền. Khi đổi hạn cam kết, PM chỉ định Client phê chuẩn và chia sẻ đường dẫn xác nhận cho đề xuất đã được duyệt. |
| Control Tower | Đường găng, thời gian dự phòng, cảnh báo, phân tích tác động và tạo đề xuất lập lịch lại. |
| GitHub và chất lượng | Kết nối repository theo installation và quyền, trạng thái đồng bộ, CI và bằng chứng theo commit SHA, luồng review và finding. |
| Chat, Reports, Notifications | Kênh chat, lịch sử, reply, WebSocket, tệp đính kèm và thao tác chèn `@ProjectAI` trong kênh nội bộ. Báo cáo có luồng nháp–duyệt–công bố và xuất tệp theo quyền. Trung tâm thông báo cập nhật qua WebSocket và hỗ trợ đánh dấu đã đọc. |
| Capacity và Workspace members | Xem và cấu hình nguồn lực theo quyền. PM ghi nhận thời gian nghỉ theo UTC. Workspace Owner quản lý thành viên và phát mã mời để người nhận chấp nhận tại `/workspace-invitations`. |
| Milestones và Client Portal | PM tạo và sửa bản nháp ở mục Milestones rồi công bố cho Client. Client truy cập roadmap, milestone và báo cáo đã công bố, sau đó duyệt hoặc yêu cầu sửa milestone theo quyền. |
| Account, Security, GitHub Identity | Hồ sơ, phiên đăng nhập, thu hồi phiên, liên kết GitHub. |
| Administration | Quản lý trạng thái tài khoản, phiên, audit và số liệu vận hành. API quản trị yêu cầu quyền System Admin. |

Sau khi vào dự án từ Workspace Home, menu bên trái hiển thị các mục theo vai trò. Cổng Client tự mở khi tài khoản chỉ có vai trò Client và cung cấp chat trong kênh Client–PM mà tài khoản đã được thêm vào. Tài khoản kiêm nhiều vai trò có quyền theo các vai trò backend cấp trong dự án. Dữ liệu demo dùng chế độ `NEXT_PUBLIC_AUTH_MOCK=true`. Bản xem trước cá nhân được gắn nhãn riêng và truy cập bằng liên kết có `preview=personal`.

## Giao diện sáng và tối

Nút hình mặt trời hoặc mặt trăng chuyển giao diện sáng và tối. Giao diện tối được chọn mặc định. Trình duyệt ghi nhớ lựa chọn và áp dụng lại ngay khi tải trang. Hai giao diện dùng chung thành phần và dành các màu riêng cho chữ, nền, viền, focus và trạng thái. Thanh Gantt và các bảng rộng có thể cuộn trong vùng nội dung ở màn hình nhỏ.

Giao diện sáng sử dụng nền trắng, chữ xanh đen, nút xanh teal đậm và màu trạng thái riêng. Mục đang mở trên sidebar có nền mint, thanh đánh dấu và chữ đậm. Các đường viền trường nhập và nút phụ vẫn nhìn rõ khi giao diện đặt cạnh nền trắng.

Trong Account, chọn **Language** để dùng **English** hoặc **Tiếng Việt**. Trình duyệt lưu lựa chọn và cập nhật ngôn ngữ tài liệu khi điều hướng hoặc tải lại. Giao diện giữ nguyên tên dự án, mã công việc và nội dung người dùng nhập. Màn hình đăng nhập, đăng ký, thanh điều hướng và cài đặt tài khoản dùng cùng logo DevSphere với biểu tượng tab.

## Đường dẫn giữa các màn hình

- Tên workspace trong bảng mở trang dự án hoặc tiếp tục cài đặt. Mục Notifications mở inbox tài khoản. Trang lời mời hỗ trợ nhập mã workspace.
- Mục lịch trong Gantt, đường găng, danh sách Sprint và ngữ cảnh Task Chat dẫn tới công việc tương ứng trong Backlog. Board có lối sang Sprint và Backlog. Từ Control Tower có thể mở đúng đề xuất lập lịch lại.
- Liên kết từ thông báo Chat và quá hạn giải quyết theo workspace, dự án và bản ghi của tài khoản đang đăng nhập. Khi quyền hoặc bản ghi thay đổi, trang hiển thị trạng thái không khả dụng. Các URL Backlog, Gantt, Sprints và Plan Approval cũ đưa phiên thật về trang dự án tương ứng.
- PM và các vai trò nội bộ giữ sidebar khi xem Client Portal. Client chỉ thấy cổng công bố và kênh Chat được cấp quyền. Liên kết Milestone cũ mở Client Portal khi chạy bản production. Workspace Owner và ứng viên PM có thể đi tới Settings để hoàn tất đề cử.

### Giao diện dự án từ KieuTien

- Backlog hiển thị cây công việc dạng bảng, lọc trạng thái và loại, mở chi tiết và bằng chứng theo quyền. Gantt giữ cột công việc khi cuộn timeline và dẫn PM tới màn hình so sánh lịch. Control Tower dùng cùng API đường găng, cảnh báo và đề xuất lập lịch lại.
- PM chọn kỳ báo cáo, lưu hoặc sửa nháp trên máy chủ, so sánh lịch đã lưu, duyệt phiên bản và công bố. Lịch sử lấy tối đa 20 phiên bản, bao gồm baseline hiện tại. PM có thể chia sẻ một bản tóm tắt và hai mốc forecast với Client. Client Portal có Roadmap và Reports, tải bản công bố dạng PDF hoặc Excel.
- GitHub & CI kết nối bằng thông tin repository đã được cấp cho dự án. Đọc [GitHub & CI](../github-ci.md) để biết cấu hình workspace thật và các tính năng riêng của profile thử nghiệm.

### Portal bàn giao và giao diện theo vai trò

| Vai trò | Màn hình và dữ liệu |
| --- | --- |
| Client | Client Portal gồm Roadmap, Phạm vi hợp đồng, Báo cáo và Yêu cầu thay đổi. Thanh tiến độ tính từ số mốc đã nghiệm thu trên tổng số mốc công bố. Hạn cam kết và ngày dự báo hoàn thành được hiển thị riêng. |
| Thành viên dự án | Điều hướng Workspace và Project theo quyền. PM công bố thông tin bàn giao, theo dõi báo cáo, công bố milestone và gửi nghiệm thu. |
| System Admin | Sidebar vận hành hệ thống và biểu đồ phân bố trạng thái tài khoản, tác vụ nền. Quyền System Admin không thay thế quyền PM hoặc Client trong dự án. |

PM mở **Client portal** từ thanh điều hướng dự án, chọn **Publish client brief**, nhập tóm tắt phạm vi, điều kiện nghiệm thu và thông tin dự kiến bàn giao, rồi công bố. Client xem phiên bản công bố gần nhất. Nội dung yêu cầu được viết riêng cho khách hàng. API chặn ghi đè khi có phiên bản mới hơn.

Sau khi công bố một milestone, PM mở **Milestones** và chọn **Send for client review**. Client có thể nghiệm thu hoặc yêu cầu chỉnh sửa với nhận xét. PM đọc phản hồi trong Milestones, cập nhật mô tả công bố và gửi mốc đã chỉnh sửa để nghiệm thu lại. Hạn cam kết của mốc được giữ cố định trong luồng chỉnh sửa này. Mục **Change requests** cho phép Client gửi và theo dõi yêu cầu của mình. Việc phê duyệt hoặc thay đổi hạn cam kết tiếp tục theo luồng PM và xác nhận của Client.

Các API nội bộ của Backlog, Requirements và Sprint nằm ngoài phạm vi Client. Danh sách thành viên chỉ trả thông tin của chính Client. Bản xuất Client dùng bản công bố riêng. Báo cáo cũ chưa có nội dung được công bố riêng chỉ hiển thị tiêu đề thay thế. Tệp xuất nội bộ của PM giữ chi tiết trong phạm vi nội bộ.

Kiểm thử trình duyệt với backend và PostgreSQL thử nghiệm đã chạy qua quy trình công bố, yêu cầu chỉnh sửa, nghiệm thu lại và tạo yêu cầu thay đổi. Kiểm tra bao gồm giao diện Client trên mobile và nền sáng, bảng điều khiển Admin theo ngôn ngữ đã chọn, cùng các API bị giới hạn theo vai trò. Maven verify chạy đủ 1.091 ca và frontend unit test chạy đủ 124 ca. Lint và production build hoàn tất. Bộ Playwright chạy đủ 192 ca. Bốn ca cần thử lại và đều đạt khi chạy riêng từng nhóm desktop, mobile.

Thiết kế dựa trên WF-09, WF-16, FC-07.03 và UI-16. [Workflow tác nhân](https://docs.google.com/document/d/1zlWj2YOhR0yQh62FBhNOGuUMCn5hSjZINpwwmcpqA5I/edit#heading=h.wr52gq3j7um) · [Đặc tả DevSphere](https://docs.google.com/document/d/18eQtFFBIu5cESJvwLIiVHGIvE2KeDb9cVXvIqPwFxCA/edit)

Bản phát hành lưu nội dung Client dưới trường `client_publication` từ migration V013. Client Portal giữ tiêu đề cho các báo cáo cũ chưa có bản công bố riêng. Các API báo cáo trả nội dung nội bộ cho đúng vai trò và sử dụng bản công bố khi Client tải PDF hoặc Excel. Kênh chat của Client giới hạn ở kênh PM–Client thuộc dự án. Migration mới trong các nhánh chưa hợp nhất phải có phiên bản cao hơn migration đã chạy trên môi trường triển khai.

## Google OAuth và GitHub Identity

Cấu hình ID, bí mật và địa chỉ trả về bằng `OAUTH_GOOGLE_CLIENT_ID`, `OAUTH_GOOGLE_CLIENT_SECRET`, `OAUTH_GOOGLE_REDIRECT_URI` và các biến tương ứng `OAUTH_GITHUB_*`. Dùng địa chỉ frontend mà người dùng thực sự mở. Ví dụ khi truy cập bằng `http://127.0.0.1:3000`, đăng ký các URL sau ở nhà cung cấp:

- Google `http://127.0.0.1:3000/oauth/google/callback`
- GitHub `http://127.0.0.1:3000/oauth/github/callback`

Trong môi trường triển khai, dùng origin HTTPS của ứng dụng. Access log Nginx ghi đường dẫn callback và mã truy vết, đồng thời che query callback và referrer của callback. Google và GitHub Identity dùng OAuth riêng với cấu hình GitHub App để kết nối repository. Hợp đồng API đọc lịch nằm trong [Workspace and Project OpenAPI](../api/workspace-project.openapi.yaml).

## Tệp đính kèm và realtime

Trong kênh nội bộ, chọn **Files** bên dưới tin nhắn. PM và Developer có thể thêm tệp vào tin nhắn mình gửi. Thành viên kênh có quyền đọc có thể tải tệp đã được backend xác nhận. Khi PUT đã thành công mà bước xác nhận lỗi, nút thử lại chỉ gửi yêu cầu xác nhận.

Backend ký URL theo bucket AWS S3 được cấu hình qua `AWS_REGION` và `S3_BUCKET`. Cấu hình CORS của bucket cho origin frontend với các phương thức PUT và GET, đồng thời cho phép những header do bước ký yêu cầu. File upload cần origin HTTPS hoặc localhost để trình duyệt tính SHA-256. S3-compatible endpoint tùy chỉnh cần được nghiệm thu riêng. Xem cấu hình dịch vụ trong [hướng dẫn triển khai](../deployment.md).

Chat và trung tâm thông báo dùng `/ws` cùng origin. Khi triển khai trên hostname riêng, cấu hình `DEVSPHERE_REALTIME_ALLOWED_ORIGIN_PATTERNS` với origin HTTPS cụ thể của ứng dụng và chuyển tiếp WebSocket Upgrade tại reverse proxy.

## Kiểm chứng

Chạy các lệnh kiểm tra trong [README](../../README.md). Bộ Playwright mặc định dùng phiên mock để kiểm tra hành vi trình duyệt, desktop/mobile và hai giao diện. Kiểm thử PostgreSQL cho API lịch kiểm tra việc đọc đúng phiên bản đã áp dụng và quyền truy cập theo workspace, dự án và phân công. Các lượt kiểm tra trên Spring Boot và PostgreSQL cục bộ sử dụng tài khoản và CSDL dùng riêng cho kiểm thử.

Các luồng có nhà cung cấp bên ngoài cần môi trường tương ứng để nghiệm thu OAuth, GitHub App, S3, SMTP và AI. Danh sách giao diện này ghi nhận các màn hình và thao tác được nối vào ứng dụng.

Để kiểm tra bản render production tại máy, khởi động backend và PostgreSQL, sau đó chạy `npm --prefix frontend run build` với `NEXT_PUBLIC_AUTH_MOCK=false`, rồi `npm --prefix frontend run start`. Có thể chạy `node frontend/tests/project-navigation-browser.mjs` trên frontend bản production để kiểm tra điều hướng và phân quyền UI bằng dữ liệu HTTP kiểm thử. Bộ này không thay đổi dữ liệu trong backend.

### Nghiệm thu bản hợp nhất KieuTien ngày 16/12/2026

| Chốt | Kết quả |
| --- | --- |
| Maven verify, JDK 27 và PostgreSQL 18.7 | 1.089 ca đạt, 0 ca bỏ qua |
| Frontend unit, ESLint và production build | 124 ca đạt, ESLint và build đạt |
| Playwright desktop và mobile | 192 ca đạt, 0 ca bỏ qua |
| Kiểm thử bản production với API thật | Qua đăng nhập PM và Client, điều hướng, đối chiếu lịch, liên kết PR và truy xuất CI, công bố báo cáo, quyền Client và nội dung PDF/Excel |
| Kiểm thử cấu hình hạ tầng và khôi phục | 24 ca đạt. Khôi phục thành công bản sao lưu PostgreSQL V013 trong môi trường thử nghiệm độc lập |

Kiểm thử trình duyệt với backend thật dùng tài khoản và dữ liệu riêng. Ca GitHub kiểm tra luồng trong DevSphere với dữ liệu kiểm thử. Tài khoản GitHub App bên ngoài cần được cấu hình và kiểm chứng tại môi trường triển khai.
