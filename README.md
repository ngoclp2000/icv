# ICV · Instant Chat & Video

ICV là web chat và gọi video 1–1. Mở trang, đổi tên hiển thị nếu muốn và sao chép link mời. Người nhận mở cùng link để vào phòng, không cần tài khoản.

- Phòng có tối đa hai kết nối. Link đầy đủ cấp quyền vào phòng. Mã ngắn trên màn hình chỉ để nhận diện.
- Tin nhắn đồng bộ qua Socket.IO. Máy chủ giữ 100 tin nhắn gần nhất của mỗi phòng trong RAM. Lịch sử mất khi máy chủ khởi động lại hoặc phòng trống quá 12 giờ.
- Video và âm thanh truyền qua WebRTC. Người nhận có thể chấp nhận hoặc từ chối. Trong cuộc gọi, mỗi bên có thể bật/tắt mic và camera.
- Giao diện tiếng Việt dùng Vue 3 và Naive UI. [Taste Skill](https://github.com/Leonxlnx/taste-skill) định hướng typography, nhịp khoảng cách và kiểm tra màn hình. [Awesome Gamedev Agent Skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) định hướng bố cục thích ứng, trạng thái cuộc gọi và điều hướng bàn phím.

## Chạy trên máy

Yêu cầu Node.js 24+.

```sh
npm ci
npm run build
npm start
```

Mở [http://localhost:3000](http://localhost:3000). Dùng cửa sổ riêng tư hoặc một trình duyệt khác để thử phía người nhận. Khi phát triển giao diện, giữ `npm start` ở cổng 3000 và chạy thêm `npm run dev` để dùng Vite.

## Triển khai

[Deploy to Render](https://render.com/deploy?repo=https://github.com/ngoclp2000/icv) dùng `render.yaml` để tạo một Web Service Node.js tại Singapore, gói Free. Sau khi dịch vụ chạy, mở URL HTTPS do Render cấp. Bản Free có thể ngủ khi không có lưu lượng, làm mất lịch sử chat lưu trong RAM.

Chạy một tiến trình Node có hỗ trợ WebSocket. Dùng `npm ci && npm run build` làm lệnh build và `npm start` làm lệnh khởi động. Cấu hình health check tại `/healthz`. Đặt HTTPS trước ứng dụng và giữ đường dẫn `/socket.io/` chuyển tiếp cả WebSocket upgrade lẫn HTTP polling. Camera và mic cần HTTPS khi truy cập từ thiết bị khác.

| Biến môi trường | Giá trị |
| --- | --- |
| `PORT` | Cổng lắng nghe, mặc định `3000`. |
| `PUBLIC_ORIGIN` | Origin HTTPS của website khi triển khai, ví dụ `https://icv.example.com`. |
| `ICE_SERVERS` | Mảng JSON theo cấu hình WebRTC. Mặc định dùng STUN. Bổ sung dịch vụ TURN để chuyển tiếp cuộc gọi khi hai thiết bị không kết nối trực tiếp được. Cấu hình ICE được gửi đến trình duyệt, vì vậy chỉ dùng thông tin truy cập được phép cấp cho client. |

Một phòng thuộc về tiến trình đang chạy. Giữ một replica cho bản hiện tại.

## Kiểm tra

```sh
npx playwright install chromium
npm test
```

Playwright khởi động bản build và dùng hai phiên trình duyệt độc lập với camera/mic mô phỏng. Bài kiểm tra bao gồm link mời, cách ly phòng, chat hai chiều, từ chối cuộc gọi, video hai chiều, tắt mic/camera, giải phóng thiết bị và bố cục từ 320 px đến desktop.
