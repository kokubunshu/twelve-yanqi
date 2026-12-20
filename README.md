# 十二盐器 · 视觉小说年度评选

**今年玩过的 Galgame 里，哪十二部最值得推荐给同好？**

盐城工学院视觉小说同好会用十二盐器举办年度评选。成员从 Bangumi 和 VNDB 提名作品，通过海选选出 48 部，再用两两比较排出自己的偏好。主办方可以在后台整理候选、跟进投票、核对并发布榜单。

[访问十二盐器](https://yanqi.vnfest.top/) · [本地体验](#本地体验) · [接入 VNF](#本地联调) · [管理后台](#管理后台)

![活动中控与三个评选阶段](docs/screenshots/dashboard.jpg)

## 一届评选怎么玩

截图来自本地演示活动，使用模拟账号和票数。示例作品共用几张站内壁纸作为封面。

| 作品提名 | 分组海选 |
| --- | --- |
| 每人提名 **3–12 部**，可查看作品详情、导出个人 PNG 海报。打开实时提名池，看看大家还推荐了什么。 | 管理员整理跨来源重复条目后开放海选。成员在各组点选封面，核对已选作品后统一提交。 |
| ![实时提名池](docs/screenshots/pool.jpg) | ![海选分组与进度](docs/screenshots/audition.jpg) |

### 用两两比较排出偏好

48 部入围作品分为 A–D 四组，每组 12 部。点选更喜欢的封面，难以取舍时可以选「差不多」。比较过程中可以查看暂定分档，也可以用方向键选择、退格键撤销。

![正式投票中的封面对比](docs/screenshots/voting.jpg)

每组的 S、A、B、C 四档各有 3 部作品，分别计 **4、3、2、1 分**。同分时依次比较 S、A、B 档票数，仍相同则并列。公布后可以查看每部作品的票数分布，导出 CSV。

| 桌面端榜单 | 手机端榜单 |
| --- | --- |
| ![排名与各档票数](docs/screenshots/results.jpg) | <img src="docs/screenshots/mobile.jpg" width="190" alt="手机端排名"> |

### 管理后台

管理员逐步开启和截止各轮投票。海选期间可以查看已提交、草稿和未开始的人数，按成员核对进度。正式投票截止后，先核对排名，再向参与者公布。

![海选提交进度与成员筛选](docs/screenshots/admin.jpg)

<details>
<summary>查看登录首页与主题切换入口</summary>

![登录首页](docs/screenshots/home.jpg)

</details>

## 本地体验

安装 Go 1.23 或更新版本，在仓库根目录运行以下 PowerShell 命令。演示模式自带临时 SQLite 数据库、模拟授权和示例作品库。

```powershell
$env:YANQI_TEST_PREVIEW = '1'
go test -run '^TestContestPreview$' -count=1 -timeout 46m -v
```

打开 [本地首页](http://127.0.0.1:18191/)，点击「VNF 账号登录」，选择「模拟管理员登录」。进入管理后台截止提名、整理候选并开放海选。在浏览器隐私窗口选择「模拟成员登录」，即可同时体验投票。

演示运行 45 分钟。也可以在另一个 PowerShell 窗口提前结束，临时数据随测试正常退出清理。

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:18190/stop -Headers @{'X-Preview-Stop'='1'}
```

## 本地联调

正式接入支持 VNF 账号和 QQ 授权登录。十二盐器单独运行，默认使用 `var/yanqi.sqlite` 保存用户和会话。VNF 授权后提供账号标识和显示昵称。重复使用同一 VNF 账号登录会关联到同一个十二盐器账号。退出十二盐器只终止当前的十二盐器会话。

需要 Go 1.23 或更新版本，并准备有可登录账号的 VNF 测试数据库。VNF 代码须包含十二盐器授权端点和第 25 号迁移。

1. 在 VNF 测试环境设置客户端 ID、密钥和固定回调地址。两个服务使用同一份随机客户端密钥。

   | VNF 环境变量 | 本地联调值 |
   | --- | --- |
   | `SITE_URL` | `http://localhost:8090` |
   | `APP_ADDR` | `127.0.0.1:8090` |
   | `YANQI_CLIENT_ID` | `twelve-yanqi` |
   | `YANQI_CLIENT_SECRET` | 至少 32 字节的随机密钥 |
   | `YANQI_REDIRECT_URI` | `http://127.0.0.1:8091/auth/vnf/callback` |

2. 在 VNF 的 `backend/` 目录使用原有测试数据库配置执行迁移并启动。直接从该目录启动时，设置 `BACKEND_ROOT` 为上一级 VNF 项目根目录，以便正常提供登录页与静态资源。

   ```powershell
   go run ./cmd/vnfest-migrate --apply
   go run ./cmd/vnfest-server
   ```

3. 在十二盐器项目目录启动独立站。提供步骤 1 中的同一份密钥。

   ```powershell
   $env:YANQI_PUBLIC_ORIGIN = 'http://127.0.0.1:8091'
   $env:YANQI_VNF_ISSUER = 'http://localhost:8090'
   $env:YANQI_CLIENT_ID = 'twelve-yanqi'
   $env:YANQI_CLIENT_SECRET = '<在当前终端配置测试客户端密钥>'
   go run .
   ```

4. 打开 [十二盐器本地首页](http://127.0.0.1:8091/)，点击「使用 VNF 登录」，在 VNF 登录并允许授权。返回后首页显示登录状态，`GET /api/session` 返回当前十二盐器账号。

`YANQI_ADDR` 可调整监听地址，`YANQI_DB_PATH` 可指定数据库文件。正式环境使用 HTTPS 来源和完全匹配的回调地址，密钥通过进程环境或密钥管理服务下发。测试与正式环境分别配置客户端密钥。

VNF 账号可在站内弹窗登录。正式环境需让 VNF 的授权入口仅允许十二盐器网页嵌入，并设置 `YANQI_EMBEDDED_LOGIN=true`；授权表单提交须保留 VNF 自身的来源。QQ 使用其官方授权页，桌面端在独立窗口完成后回到原活动页，手机端在当前标签页完成后回到活动中控。

## 作品搜索和导入

登录后输入作品名，可以同时搜索两库，也可以选择一个来源。点击作品可查看来源提供的资料；点击「加入名单」会导入标题、封面和来源编号。每组显示最多 12 条作品。一库暂时不可用时，另一库仍可搜索。

导入的作品和来源详情存入十二盐器数据库。同一来源和编号重复导入时刷新资料，保留原有作品记录。Bangumi 的作品卡片和详情弹窗优先经十二盐器读取封面，单个尺寸读取失败时可尝试另一尺寸。每位用户的提名名单自动保存，选满 3 部后可预览和导出海报，最多选 12 部。实时提名池显示已被提名的作品，管理后台可查看每部作品的提名人数。

## 验证

```powershell
go test ./...
```

独立站测试覆盖浏览器会话绑定、账号去重、退出、双源搜索、单源故障和重复导入。VNF 工作树的 `go test ./internal/httpapi -run TestYanqiAuthorizationCode` 检查主站授权、回调、客户端认证、PKCE 和授权码单次兑换。
