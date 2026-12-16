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

Sau khi đăng nhập bằng mật khẩu, System Admin mở trang Administration (`/admin`) theo mặc định. Người dùng thông thường mở Workspace Home. Các liên kết hợp lệ đã cung cấp đích đến lúc đăng nhập vẫn dẫn về đúng trang đó và được kiểm tra quyền khi mở.

## Giao diện sáng và tối

Nút hình mặt trời hoặc mặt trăng chuyển giao diện sáng và tối. Giao diện tối được chọn mặc định. Trình duyệt ghi nhớ lựa chọn và áp dụng lại ngay khi tải trang. Hai giao diện dùng chung thành phần và dành các màu riêng cho chữ, nền, viền, focus và trạng thái. Thanh Gantt và các bảng rộng có thể cuộn trong vùng nội dung ở màn hình nhỏ.

Giao diện sáng sử dụng nền trắng, chữ xanh đen, nút xanh teal đậm và màu trạng thái riêng. Mục đang mở trên sidebar có nền mint, thanh đánh dấu và chữ đậm. Các đường viền trường nhập và nút phụ vẫn nhìn rõ khi giao diện đặt cạnh nền trắng.

Khung đăng nhập và đăng ký chuyển vị trí hai panel trong 260 ms trên desktop. Trên màn hình nhỏ và khi bật giảm chuyển động, hai trang chuyển trực tiếp. Hộp mời thành viên áp dụng màu nền, chữ, placeholder, autofill và viền focus theo giao diện đang dùng. Menu dự án trên mobile đưa tiêu điểm vào menu khi mở và trả tiêu điểm về nút điều hướng khi đóng.

## Đường dẫn giữa các màn hình

- Tên workspace trong bảng mở trang dự án hoặc tiếp tục cài đặt. Mục Notifications mở inbox tài khoản. Trang lời mời hỗ trợ nhập mã workspace.
- Mục lịch trong Gantt, đường găng, danh sách Sprint và ngữ cảnh Task Chat dẫn tới công việc tương ứng trong Backlog. Board có lối sang Sprint và Backlog. Từ Control Tower có thể mở đúng đề xuất lập lịch lại.
- Liên kết từ thông báo Chat và quá hạn giải quyết theo workspace, dự án và bản ghi của tài khoản đang đăng nhập. Khi quyền hoặc bản ghi thay đổi, trang hiển thị trạng thái không khả dụng. Các URL Backlog, Gantt, Sprints và Plan Approval cũ đưa phiên thật về trang dự án tương ứng.
- PM và các vai trò nội bộ giữ sidebar khi xem Client Portal. Client chỉ thấy cổng công bố và kênh Chat được cấp quyền. Liên kết Milestone cũ mở Client Portal khi chạy bản production. Workspace Owner và ứng viên PM có thể đi tới Settings để hoàn tất đề cử.

## Quản trị và đăng xuất

`/admin` dùng logo và điều hướng của DevSphere với sidebar riêng cho Tổng quan, Người dùng, Nhật ký, Vận hành, Webhook và Sử dụng AI. Giao diện quản trị dùng nền tối. Biểu đồ chính hiển thị số sự kiện audit từng ngày trong 7 hoặc 30 ngày theo UTC, gồm ngày không có sự kiện. Mở **Xem số liệu từng ngày** để đọc số đếm chính xác. Các biểu đồ bên dưới hiển thị số sự kiện theo thao tác và tỷ lệ tài khoản đang hoạt động, đang chờ hoặc đã khóa. Tổng quan đọc các số liệu từ Admin API.

Khi đăng xuất, frontend xóa quyền truy cập trong bộ nhớ, thông báo cho các tab cùng origin và yêu cầu backend thu hồi phiên. Nếu máy chủ chưa xác nhận, trình duyệt giữ trạng thái đã đăng xuất cho đến lần đăng nhập tiếp theo. Khi một trang được khôi phục từ bộ nhớ lịch sử, giao diện bảo vệ chỉ xuất hiện sau khi xác thực lại phiên.

## Google OAuth và GitHub Identity

Cấu hình ID, bí mật và địa chỉ trả về bằng `OAUTH_GOOGLE_CLIENT_ID`, `OAUTH_GOOGLE_CLIENT_SECRET`, `OAUTH_GOOGLE_REDIRECT_URI` và các biến tương ứng `OAUTH_GITHUB_*`. Dùng địa chỉ frontend mà người dùng thực sự mở. Ví dụ khi truy cập bằng `http://127.0.0.1:3000`, đăng ký các URL sau ở nhà cung cấp:

- Google `http://127.0.0.1:3000/oauth/google/callback`
- GitHub `http://127.0.0.1:3000/oauth/github/callback`

Trong môi trường triển khai, dùng origin HTTPS của ứng dụng. Access log Nginx ghi đường dẫn callback và mã truy vết, đồng thời che query callback và referrer của callback. Google và GitHub Identity dùng OAuth riêng với cấu hình GitHub App để kết nối repository. Hợp đồng API đọc lịch nằm trong [Workspace and Project OpenAPI](../api/workspace-project.openapi.yaml).

## Tệp đính kèm và realtime

Trong kênh nội bộ, chọn **Files** bên dưới tin nhắn. PM và Developer có thể thêm tệp vào tin nhắn mình gửi. Thành viên kênh có quyền đọc có thể tải tệp đã được backend xác nhận. Khi PUT đã thành công mà bước xác nhận lỗi, nút thử lại chỉ gửi yêu cầu xác nhận.

Backend ký URL theo bucket AWS S3 được cấu hình qua `AWS_REGION` và `S3_BUCKET`. Cấu hình CORS của bucket cho origin frontend với các phương thức PUT và GET, đồng thời cho phép những header do bước ký yêu cầu. File upload cần origin HTTPS hoặc localhost để trình duyệt tính SHA-256. S3-compatible endpoint tùy chỉnh cần được nghiệm thu riêng. Xem cấu hình dịch vụ trong [hướng dẫn triển khai](../deployment.md).

Chat và trung tâm thông báo dùng `/ws` cùng origin. Khi triển khai trên hostname riêng, cấu hình `DEVSPHERE_REALTIME_ALLOWED_ORIGIN_PATTERNS` với origin HTTPS cụ thể của ứng dụng và chuyển tiếp WebSocket Upgrade tại reverse proxy.

Workspace, Backlog, Board, Sprint, Gantt, Control Tower và các màn hình đọc dữ liệu dự án tự kiểm tra dữ liệu mỗi 30 giây khi tab hiển thị và có mạng. Quay lại tab hoặc có kết nối trở lại cũng kích hoạt kiểm tra. Yêu cầu nền giữ kết quả gần nhất khi gặp lỗi tạm thời và xóa dữ liệu nếu máy chủ báo hết quyền truy cập hoặc bản ghi không còn. Các trình sửa có phiên bản như task, requirement, milestone và Project Settings tạm dừng cập nhật phần đang chỉnh để giữ bản nháp. Chat và Thông báo ưu tiên WebSocket, với lượt đọc nền bổ sung cho tin nhắn mới nhất và hộp thông báo.

## Kiểm chứng

Lượt rà soát frontend bao gồm các luồng xác thực, Workspace, tài khoản, quản trị và các tab dự án trên desktop và mobile. Các kiểm tra tự động về khả năng tiếp cận được bổ sung bằng đo tương phản của trường email và kiểm thử bàn phím. Phạm vi kiểm thử giao diện với dữ liệu mô phỏng không bao gồm nghiệm thu SMTP, S3, OAuth hoặc WebSocket trên máy chủ triển khai. Một số màn hình báo cáo và công việc vẫn có nội dung tiếng Anh khi chọn tiếng Việt.

Chạy các lệnh kiểm tra trong [README](../../README.md). Bộ Playwright mặc định dùng phiên mock để kiểm tra hành vi trình duyệt, desktop/mobile và hai giao diện. Kiểm thử PostgreSQL cho API lịch kiểm tra việc đọc đúng phiên bản đã áp dụng và quyền truy cập theo workspace, dự án và phân công. Các lượt kiểm tra trên Spring Boot và PostgreSQL cục bộ sử dụng tài khoản và CSDL dùng riêng cho kiểm thử.

Lượt kiểm tra quản trị trên Chrome với Spring Boot xác nhận sáu màn hình nhận dữ liệu từ API, khoảng audit 7 và 30 ngày trả đúng số liệu, và hộp thoại quản trị trả tiêu điểm về nút đã mở. Kiểm thử đăng xuất bao gồm thu hồi phiên từ Admin và Workspace, nút Back khi Chrome khôi phục trang từ bộ nhớ, nhiều tab cùng phiên và trường hợp yêu cầu đăng xuất bị gián đoạn.

Các luồng có nhà cung cấp bên ngoài cần môi trường tương ứng để nghiệm thu OAuth, GitHub App, S3, SMTP và AI. Danh sách giao diện này ghi nhận các màn hình và thao tác được nối vào ứng dụng.

Để kiểm tra bản render production tại máy, khởi động backend và PostgreSQL, sau đó chạy `npm --prefix frontend run build` với `NEXT_PUBLIC_AUTH_MOCK=false`, rồi `npm --prefix frontend run start`. Có thể chạy `node frontend/tests/project-navigation-browser.mjs` trên frontend bản production để kiểm tra điều hướng và phân quyền UI bằng dữ liệu HTTP kiểm thử. Bộ này không thay đổi dữ liệu trong backend.
