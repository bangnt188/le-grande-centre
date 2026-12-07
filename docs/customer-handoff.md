# Chuẩn bị chuyển website sang tài khoản khách hàng

Ngày đối chiếu: **23/10/2026**. Tài liệu vận hành **nội bộ của chủ dịch vụ**, không xuất sang Git của khách. Đây là kế hoạch và bằng chứng kiểm tra, **không phải biên bản đã chuyển/deploy**.

## 1. Kết luận và phạm vi đã chốt

**Mô hình đúng ở source; chưa đủ điều kiện cutover toàn bộ.** Bot vẫn là dịch vụ của chủ sở hữu. Không chuyển bot sang tài khoản Render mà khách đã tạo.

- Khách sở hữu Git website private, Cloudflare website, Neon website/Auth/media, dữ liệu và domain của mình.
- Chủ dịch vụ giữ Git bot private, Render, DB/queue/registry bot, Zalo token và quyền quản trị dịch vụ.
- Với Resend BYOK, khách sở hữu tài khoản, domain, quota và chi phí Resend. Khách cấp key **sending-only, giới hạn đúng domain** để operator cấu hình trong secret store Render của chủ dịch vụ.
- Website chỉ giữ key dịch vụ riêng site, không giữ hoặc gửi Resend key trong từng request. Không import source/SDK bot vào website; tích hợp hiện tại là server-side `fetch`.
- Đích giao tiếp mong muốn: API gateway `workers.dev` **của chủ dịch vụ** đứng trước Render. Gateway không chuyển quyền sở hữu bot cho khách.
- Domain thử đang hoạt động trên Worker hiện tại theo xác nhận owner. Giữ nguyên đường đang chạy cho tới cutover; tài liệu lịch sử về domain không thay thế xác nhận này.

## 2. Bằng chứng và khoảng trống hiện tại

| Hạng mục | Đối chiếu ngày 23/10/2026 | Ý nghĩa khi chuyển |
| --- | --- | --- |
| Website gọi bot | `src/server/contact-notifications.ts` dùng `NOTIFICATIONS_URL`, Bearer key và `Idempotency-Key`; `src/server/email-notifications.ts` dùng cùng key cho email settings | Đã có ranh giới HTTP, không cần bàn giao source bot |
| Resend theo khách | Bot có `RESEND_KEY_<SITE>`, registry/job lưu `email_secret_ref`; adapter resolve đúng secret, không fallback key chung | Mô hình BYOK có trong source; phải cấu hình đúng tenant/runtime thật |
| Smoke adapter thực | Hai key fixture riêng được chọn đúng, thiếu ref bị từ chối trước HTTP, idempotency được giữ | External HTTP bị chặn bằng fixture; không phải bằng chứng mail production tới inbox hoặc toàn bộ tenant isolation |
| Endpoint local | Đọc riêng URL từ `.env.local`: `https://zalo-render-bot.onrender.com/v1/notifications` | Chưa chuyển cấu hình local sang gateway; chưa đọc giá trị Worker runtime secret |
| Route live Render | GET `/v1/email-settings` không credential trả **401** | Route có phản hồi và chặn request này; không chứng minh tenant đã cấu hình provider hay gửi mail được |
| Worker trong source bot | `edge/worker.js` chỉ keep-warm; `demo/worker.mjs` là ứng dụng demo riêng, gọi Render | Không phải gateway API dùng chung cho khách. Chưa có bằng chứng gateway production đáp ứng hợp đồng bên dưới |
| Git website owner | GitHub CLI trả `bangnt188/le-grande-centre`: **PUBLIC**; tên `le-grande-center` hiện redirect về repo này | Chưa đạt yêu cầu private; không đổi remote chỉ vì redirect |
| Git thư viện/bot owner | `component-ui`, `lib-ts-be`, `zalo-render-bot`: **PRIVATE** | Tiếp tục giữ private, không cấp khách quyền bot |
| Git archive | `3d-model-mall`: **PUBLIC** | Không xuất archive sang khách; nếu yêu cầu private áp dụng toàn bộ source, đổi visibility archive riêng |
| Tenant Le Grande | Bằng chứng lịch sử 22/10 trong [kiến trúc thông báo](notification-architecture.md#notification-service-release--2026-10-22) ghi provider `cloudflare`, chưa phải Resend production của khách | Không suy ra đã đổi provider từ demo Resend; phải kiểm tra registry, domain và secrets lúc cutover |
| Website recovery | `wrangler.jsonc` đang `crons: []`; có event wake sau contact201 | Không hứa retry tự động khi không còn event. Giữ hiện trạng; nếu cần bật fallback, duyệt riêng lịch mỗi giờ |

Nguồn source bot để operator đối chiếu: repo private [zalo-render-bot](https://github.com/bangnt188/zalo-render-bot), thư mục local `/Users/suntech/zalo demo/zalo-bot/render-relay`. Không đọc/in secret values để làm bằng chứng. Các mục chưa kiểm chứng không được đánh dấu đã đạt.

## 3. Tài khoản và ranh giới key

| Dữ liệu/quyền | Nơi giữ | Quy tắc |
| --- | --- | --- |
| `NOTIFICATIONS_API_KEY` | Worker website của khách | Key riêng site, hữu hạn, bot có thể revoke/rotate; không phải key quản trị bot |
| `NOTIFICATION_DISPATCH_SECRET` | Worker website của khách | Riêng cho dispatch nội bộ, ít nhất32 ký tự; không dùng lại service key |
| `RESEND_KEY_<SITE>` | Render bot của chủ dịch vụ | Giá trị key thuộc khách; chỉ sending-only/domain-scoped; không nằm trong Git, DB, queue, frontend hoặc chat |
| `RESEND_WEBHOOK_<SITE>` | Render bot của chủ dịch vụ | Signing secret webhook, khác API key; suffix tương ứng secret-ref |
| Bot DB URL, Zalo token, owner credentials | Hạ tầng chủ dịch vụ | Không bàn giao cho khách; bot không nhận DB nghiệp vụ website |
| DB/Auth/media secrets website | Worker và media origin của khách, theo chức năng | Không đưa vào `NEXT_PUBLIC_*`, build artifact hoặc Git |
| Git/deploy credentials | GitHub App hoặc token scoped của khách | Chỉ repo/tài nguyên cần dùng; không dùng PAT cá nhân của owner làm phụ thuộc lâu dài |

Khách giữ email khôi phục, 2FA và billing. Operator dùng quyền được mời, không chia sẻ mật khẩu tài khoản. Giao secret qua kênh riêng có kiểm soát; tài liệu chỉ ghi tên secret, nơi giữ và trạng thái cấu hình. Backend do khách quản trị có thể đọc service key của chính họ; key này không cho quyền tenant khác.

## 4. Gateway `workers.dev`: điều kiện trước khi đổi endpoint

Đây là **công việc cần hoàn tất trước chuyển**, không phải endpoint đã được tạo trong lần chuẩn bị này.

- Gateway thuộc account chủ dịch vụ, upstream HTTPS cố định tới Render; không nhận upstream tùy ý từ caller.
- Chuyển tiếp nguyên Authorization, `Idempotency-Key`, content type, payload, status và receipt; bot vẫn kiểm tra key/tenant ở mỗi request. Không log credential/payload hoặc tự đổi 3xx/5xx thành thành công.
- Không tự retry POST hoặc follow redirect mang credential sang host khác; retry bền vững vẫn do website outbox/bot queue quản lý.
- Hỗ trợ đủ `POST /v1/notifications`, `GET /v1/notifications/:id`, `GET/PUT /v1/email-settings`, `POST /v1/email-settings/verify`; giữ kiểm tra receipt thuộc tenant tại bot.
- Không mở proxy tới `/internal/*`, API quản trị hoặc route bất kỳ. Zalo webhook và Resend signed webhook có thể tiếp tục đi thẳng Render; không chuyển chúng chỉ để đổi URL API website.
- Chứng minh qua gateway: key sai/hết hạn bị từ chối, key khách A không đọc receipt khách B, replay trả cùng receipt, settings CAS409 giữ nguyên draft, và lỗi upstream không bị nuốt.
- Website phải cấu hình `NOTIFICATIONS_URL` là URL HTTPS **đầy đủ, path chính xác `/v1/notifications`**, không trailing slash; email-settings backend kiểm tra path này. Gateway origin khác **registry origin**: registry vẫn là domain website của khách, không phải hostname gateway/demo.

Không dùng Worker `notification-demo` làm gateway production, không dùng tenant demo, key demo hoặc From `onboarding@resend.dev` cho khách thật. Gateway proxy cũng không tự tạo durable ingress cho webhook Zalo hoặc loại bỏ giới hạn cold-start Render Free.

## 5. Resend BYOK: chuẩn bị theo từng khách

1. Khách tạo/giữ tài khoản Resend, xác minh domain gửi bằng các record provider thực sự cấp. Đối chiếu DNS authoritative hiện tại; không đổi nameserver/MX chỉ để bật Resend outbound. Inbound forwarding là hạng mục riêng.
2. Tạo key `sending_access` giới hạn đúng domain. Operator kiểm tra quyền qua tài khoản/provider; adapter không thể suy ra scope từ chuỗi `re_...`.
3. Đặt key và webhook signing secret vào Render qua kênh bảo mật. Nếu cần key full-access để setup, giữ riêng ở operator tooling, không đưa vào runtime bot.
4. Giữ nguyên tenant/registry origin đang phục vụ domain khách; chỉ issue tenant mới khi thực sự là website mới. Bind secret **NAME**, sender và Reply-To bằng CLI owner. Sender phải phù hợp domain website theo kiểm tra hiện có.
5. Cấu hình người nhận; đăng ký signed webhook của chính tài khoản Resend khách tới `/v1/webhooks/resend/RESEND_KEY_<SITE>` trên service owner. Bật các events gửi/delayed/delivered/bounced/complained/failed/suppressed theo runbook bot.
6. Chạy email verification có chủ đích và được chấp thuận: **Resend verification gửi mail thử thật** tới danh sách người nhận, không phải probe read-only. Provider chấp nhận test không chứng minh mailbox ownership hoặc inbox delivery.
7. Acceptance: một lead synthetic được phép → source outbox → bot202/receipt → provider ACK → signed webhook; đối chiếu mailbox thực tế. `sent` là provider ACK; `delivered` không phải người nhận đã đọc hoặc chắc chắn thư nằm inbox.

CLI hiện có trong repo bot, không chạy từ repo website; các biến shell bên dưới phải được operator đặt đúng domain/mailbox/ref, không chứa giá trị key. Đây là lệnh chuẩn bị, **chưa được thực thi trong lần viết tài liệu**:

```sh
node --env-file=.env.local scripts/website.mjs resend --origin "$CUSTOMER_ORIGIN" --secret-ref "$RESEND_SECRET_REF" --from "$MAIL_FROM" --reply-to "$MAIL_REPLY_TO"
node --env-file=.env.local scripts/website.mjs gmail --origin "$CUSTOMER_ORIGIN" --gmail-to "$MAIL_RECIPIENT"
node --env-file=.env.local scripts/website.mjs email-verify --origin "$CUSTOMER_ORIGIN"
```

**Cảnh báo side effect:** `scripts/website.mjs` gọi `db.migrate()` trước khi xử lý command. Các lệnh trên có thể áp dụng migration bot đang chờ; chỉ chạy sau khi xác minh bot DB, backup và duyệt schema đích. Không dùng CLI này làm probe read-only.

Operator environment phải có secret tương ứng runtime qua kênh riêng; không copy bot envfile sang website/khách. `gmail` là tên channel/command đang dùng, không có nghĩa gửi qua Gmail SMTP. `/site email` không phải lệnh chọn Resend provider. Rotate service key làm key cũ mất hiệu lực ngay; cập nhật mọi backend còn phục vụ cùng tenant. Rotate Resend bằng **secret name mới**, giữ API/signing secret cũ tới khi jobs/callbacks snapshot cũ xử lý xong; không tái dùng ref cho khách khác.

## 6. Git private và gói source-only

Thực hiện trong thư mục export mới do operator sở hữu, **không xóa docs/lịch sử khỏi repo phát triển hiện tại**. Tài liệu này cũng không được xuất.

### Quy tắc xuất

- Tạo repo khách private ngay từ đầu, lịch sử mới với commit khởi tạo. Không fork, mirror, push branches/tags cũ hoặc chỉ xóa docs ở commit cuối.
- Giữ app source, assets runtime được phép bàn giao, schema/migrations/seed được duyệt, tests, lockfile, build/runtime scripts và cấu hình cần vận hành; migrations không phải tài liệu thiết kế.
- Đóng gói đúng phiên bản `packages/ui` và `packages/backend` thành thư mục bình thường trong repo khách để fresh clone không cần quyền repo owner. Ghi lại upstream commit/checksum trong hồ sơ nội bộ; xử lý `.git` pointer/nested metadata và `.gitmodules` trong bản export.
- Loại docs/plans ở mọi cấp, README/AGENT/AGENTS/CLAUDE/CONTEXT/DESIGN/PRODUCT và tài liệu nội bộ khác; loại archive3D, reference/mockup không dùng runtime, cấu hình AI/editor cá nhân. Giữ LICENSE/NOTICE bắt buộc theo quyền phân phối thư viện/assets.
- Không xuất `.env*` chứa giá trị thật, `.neon`, `.wrangler`, `.git`, DB dumps/backups, logs, temp, `node_modules`, `.next*`, `.open-next`, `out`, `artifacts` hoặc credential trong Git URL/config. `.env.example` chỉ giữ tên biến và cấu hình public cần thiết.
- Chuyển repo website owner sang private; kiểm tra lại hai thư viện và bot private. Archive public không đi sang khách; nếu phạm vi private bao gồm archive thì đổi riêng. Đổi visibility không thu hồi public clones/forks hoặc secret đã lộ: kiểm tra lịch sử và revoke/rotate credential bị lộ.

### Không được xóa docs rồi giữ nguyên pipeline

Hiện `.github/workflows/backend-ci.yml` fetch private submodules và chạy `prepare-backend-handoff`; script backend đọc `docs/portability.md` để tạo `HANDOFF.md`. Backend `check-integrity.mjs` fingerprint cả docs. `packages/backend/package.json` còn khai báo docs trong npm artifact.

Trong **bản export** phải cập nhật CI/build/package scripts và manifest tương ứng với gói source-only, bỏ công đoạn tạo tài liệu bàn giao không còn dùng; vẫn giữ typecheck/tests/build và kiểm tra source provenance. Không thay manifest canonical ở repo owner để che source drift. Kiểm tra không còn command hoặc dependency yêu cầu docs đã bỏ, không còn token đọc repo owner. Fresh clone repo private của khách phải tự chạy được các checks mục9 bằng credentials của khách.

## 7. Chuyển Neon, storage và cấu hình website

### Neon website

- Kiểm tra project có chỉ chứa tài nguyên thuộc khách hay không; backup riêng được mã hóa trước thao tác. Không chuyển project bot hoặc tài nguyên tenant khác.
- Ưu tiên **project transfer / claim link** nếu đủ điều kiện. Neon công bố credentials/connection string không đổi; destination plan phải cùng tier hoặc cao hơn, còn capacity, gỡ integrations trước. Claim link mặc định24giờ; giao riêng như quyền truy cập nhạy cảm.
- Nếu transfer không phù hợp: restore sang project khách, bảo toàn UUID/FK, roles/grants/RLS, sequences, audit/CAS/receipts và migration ledger/checksums. Xác minh trên restore trước; khóa ghi ngắn lúc copy cuối. Không seed/reset DB đang có nghiệp vụ.
- Đối chiếu pooled runtime và direct migration URL cùng branch bằng truy vấn identity an toàn; không tin nhãn `stage2` hoặc tên project. Migrations chỉ operator chạy sau xác minh, không chạy trong build/deploy; không sửa migration đã áp dụng.
- Kiểm tra riêng Neon Auth, Object Storage và media function sau transfer. Tài liệu transfer không đủ để khẳng định các service này bị loại trừ hoặc đã hoạt động đầy đủ. Nếu endpoint/issuer thay đổi, xử lý identity issuer/subject binding và staff/root mapping có kiểm soát; không copy cookie hoặc đánh dấu verified bằng SQL.
- Bảo toàn `PASSWORD_PREFIX` nếu đang dùng: đổi tùy tiện làm mật khẩu hiện có không khớp. Rotate cookie secret sẽ buộc đăng nhập lại; không thay hàng loạt secrets trước khi có phương án login/recovery.

### Media và Cloudflare

- Inventory/copy **đúng objects của khách** trong R2 và Neon Storage, giữ stable keys, bytes/checksum, MIME/custom metadata, quyền public/private và review/retention. Không coi presigned URL là dữ liệu cần di chuyển; không copy cả bucket dùng chung có tenant khác.
- Tạo R2 cache, D1 tag cache và Durable Object cache mới; đây không phải dữ liệu nghiệp vụ. Tạo bindings `PRIVATE_DOCUMENTS`, `PUBLIC_ASSETS`, `NEXT_INC_CACHE_R2_BUCKET`, `NEXT_TAG_CACHE_D1`, `NEXT_CACHE_DO_QUEUE`, `ASSETS`; self-binding `WORKER_SELF_REFERENCE` phải trỏ **Worker khách**.
- Đổi account/resource IDs, tên Worker/bucket/D1 và vars trong bản export; không deploy nguyên `wrangler.jsonc` đang trỏ tài nguyên owner. Kiểm tra account và ingress trước/sau deploy; giữ chủ đích `workers_dev:true`, `preview_urls:false` khi nghiệm thu trên URL tạm.
- `src/config/site.ts` còn default R2/Neon media origin của owner; `src/features/public/site-content.ts` còn hardcoded video R2. Có cả stored media URLs và image-generation manifest/script cần đối chiếu. Không coi chỉ đổi hai biến public là đã hết phụ thuộc storage owner.
- `scripts/public-build-env.mjs` mặc định lấy public projection từ Worker owner; chuyển sang nguồn public đã kiểm chứng của khách hoặc snapshot public đã validate để bootstrap. Không đưa DB/Auth credentials hoặc dữ liệu private vào build snapshot.
- Dùng secret store đúng nơi: `DATABASE_URL`, Auth cookie/base URL, password prefix nếu dùng, rate-limit secret, ba biến notification, `NEON_MEDIA_FUNCTION_URL`, `MEDIA_ORIGIN_SECRET`; S3 write keys chỉ ở media origin. `DATABASE_URL_UNPOOLED` và root-password input dành cho operator, không tự thêm vào Worker. R2 bindings không cần S3 key tại Worker; môi trường Node ngoài bindings có yêu cầu riêng.
- Giữ `SEO_INDEXABLE=false` lúc thử. Chỉ đổi SEO/canonical theo domain chính thức khi được duyệt. Không thay cron đang tắt; nếu cần recovery không phụ thuộc event, duyệt riêng hourly `0 * * * *` hoặc quy trình dispatch thủ công được bảo vệ.

## 8. Trình tự cutover và rollback

1. **Chốt inventory:** repo/ref source và thư viện, account/project/branch/resource IDs, registry origin/provider/expiry, URL gateway thật, domain/DNS registrar, dung lượng objects và backup/restore evidence. Không điền bằng suy luận từ docs lịch sử.
2. **Chuẩn bị không đổi traffic:** export/fresh clone source-only private, gateway đạt mục4, Resend BYOK đạt mục5, resource và secrets phía khách. Giữ bot/DB bot/Zalo webhook trên hạ tầng owner.
3. **Chuyển/copy dữ liệu:** nếu transfer giữ nguyên DB, kiểm tra Auth/media/access sau transfer; nếu restore DB mới, dừng writes cũ trước copy cuối. Bảo toàn outbox IDs/request keys/forwarded state để không blast lead lịch sử. Không chạy song song hai source DB cùng nhận lead.
4. **Deploy và nghiệm thu URL tạm:** lệnh `npm run deploy` chỉ chạy trong checkout/export đã chọn đúng account/bindings khách. Lệnh này không tự chuyển Neon, deploy bot hoặc di chuyển DNS. Hoàn tất mục9 trước đổi domain.
5. **Đổi domain cuối:** xác minh zone/account và registrar hiện tại. Custom Domain cần zone có quyền/active phù hợp; nếu chuyển zone giữa Cloudflare accounts phải xuất/import đủ web/Auth/media/MX/TXT/DKIM/DMARC, xử lý DNSSEC và SSL theo runbook provider. Giữ inbound forwarding hiện có; không đổi MX chỉ vì dùng Resend outbound. Nameserver propagation/certificate issuance có thể gây gián đoạn, không hứa zero downtime.
6. **Xác minh domain chính thức:** routes/assets, login/mutations/media, public API, gateway notifications, email/Zalo được phép thử, DNS/mail flow và Worker version. Ghi bằng chứng không có PII/key. Chỉ sau acceptance mới thu hồi quyền/tokens tạm và dừng deployment cũ theo thời gian theo dõi đã thống nhất.

**Rollback:** trước writes mới có thể trả traffic về deployment cũ với cấu hình/key hiện hành. Sau khi DB mới nhận writes, không chỉ trỏ DNS về DB cũ; đóng writes, chọn một DB authoritative và reconcile thay đổi trước. Nếu vẫn cùng DB, bản code cũ phải tương thích schema và secrets hiện hành. Giữ objects/key refs cần jobs cũ; không revoke sớm credential dùng cho rollback. Rollback code không hoàn tác DB, DNS, object bytes hoặc provider sends.

## 9. Checklist go/no-go

Các ô dưới đây là acceptance phải thực hiện trong đợt chuyển, **chưa được đánh dấu đạt bởi lần viết docs này**:

- [ ] Repo owner/customer đúng private; khách clone không cần quyền repo owner; snapshot không có docs/plans, bot source, secret, dumps, Git history hoặc archive ngoài phạm vi.
- [ ] CI của gói export không tham chiếu docs đã bỏ; Node22.22+, `npm ci`, `npm run check:backend`, `npm run typecheck`, `npm run test:backend`, `npm run test:admin`, `npm run build:cloudflare` pass. DB regression dùng runner disposable sở hữu riêng nếu môi trường có PostgreSQL.
- [ ] Source/artifact scan không có credential; public projection chỉ dữ liệu public; config không còn phụ thuộc tài nguyên owner ngoài API bot được chủ đích giữ.
- [ ] DB branch/ledger/checksums, restore/backup và Auth issuer/subject được xác minh; Administrator/Editor, session900giây và private access đúng; form không tạo dữ liệu demo khi lỗi.
- [ ] Public routes, 6tầng/81căn của catalog hiện tại và ảnh/video đúng; chạy `npm run smoke:public -- "$CUSTOMER_PREVIEW_ORIGIN"` trên deployment thật. Nếu catalog đã đổi có duyệt, đối chiếu snapshot được duyệt thay vì ép số lịch sử.
- [ ] Upload ảnh/logo, đọc ảnh và authorized private PDF thật hoạt động; người không có quyền bị chặn; kiểm checksum objects. Lịch sử Worker→Neon media từng403 không được bỏ qua bằng build pass.
- [ ] Gateway API đầy đủ, tenant isolation và auth/replay/CAS/error behavior đạt mục4; website service key không lộ browser/artifact/log. Runtime URL/key target được đối chiếu an toàn.
- [ ] Lead được phép nghiệm thu commit cùng hai source jobs; đúng nhóm Zalo nhận, email dùng Resend của khách, provider receipt/signed callback và mailbox được kiểm tra; một channel lỗi không resend channel đã thành công. Không coi HTTP201/202 là mail đã tới inbox.
- [ ] Expiry/rotate/revoke service key và Resend rotation/drain được diễn tập trên tenant test, không làm mất payload/job hoặc key snapshots của khách thật.
- [ ] Owner chấp nhận recovery hiện tại khi cron tắt và giới hạn Render Free, hoặc đã duyệt phương án recovery khác trước khi mở traffic.
- [ ] Domain/DNS/SSL/mail routing, rollback data và quyền vận hành/billing/2FA được owner/khách xác nhận; hồ sơ release có source ref, Worker version và DB identity không chứa secrets.

## 10. Hồ sơ và tài liệu liên quan

Lưu hồ sơ account/resource mapping, export source refs/checksums, backup/restore, secret **names/status**, kiểm thử, thời điểm cutover và quyền được thu hồi tại nơi nội bộ của owner; không commit credentials hoặc đưa tài liệu này vào repo khách.

- [Deployment hiện tại](deployment.md), [notification contract](notification-architecture.md), [database guide](../database/README.md), [database portability](database-portability.md), [admin contract](admin-data-contract.md), [Neon/Auth/media](neon-setup.md).
- [Neon project transfer/claim link](https://neon.com/docs/manage/orgs-project-transfer).
- [Cloudflare Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), [move domain between accounts](https://developers.cloudflare.com/fundamentals/manage-domains/move-domain/), [R2 Super Slurper](https://developers.cloudflare.com/r2/data-migration/super-slurper/). R2 copy giữ source; ETag sau migration có thể khác, không dùng ETag bằng nhau làm checksum tuyệt đối.
- [GitHub visibility](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility), [Resend domain-scoped sending keys](https://resend.com/docs/api-reference/api-keys/create-api-key), [signed webhook verification](https://resend.com/docs/webhooks/verify-webhooks-requests).

Đợt chuẩn bị này chỉ đối chiếu source, đọc GitHub visibility, probe GET không credential và smoke adapter với HTTP fixture. **Không** đổi private/public, tạo repo/export, cấp/rotate key, đọc tenant registry production, gửi mail/Zalo thật, migrate DB, copy storage, deploy hoặc sửa DNS.
