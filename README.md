# 课间 · 示例高校公开课表

公开查看一周或全学期课程、教室、老师与自修标记；校园账号在受保护的后台配置。支持课前 Bark 提醒、微信扫码、周次自动推算、多周及列表视图、手机布局、深色模式和全屏大屏。

## 启动

需要 Node.js 22.12 或更高版本。

```sh
cp .env.example .env
# 编辑 .env，设置自己独有的 ADMIN_PASSWORD（至少 12 位）。
npm ci
npm run build
npm start
```

打开 <http://localhost:3000> 查看公开页，<http://localhost:3000/admin> 进入后台，<http://localhost:3000/?demo=1> 查看脱敏抓包示例。开发模式使用 `npm run dev`，前端端口为 5173。

后台操作：填写统一认证账号密码 → 保存并同步 → ddddocr 自动识别并计算学校图形验证码 → 自动同步门户课表和教务自修标记。识别失败时可人工填写。校园密码与 Bark Key 留空保存时保留原值。未配置 `ADMIN_PASSWORD` 时后台登录保持关闭，公开示例可正常使用。

## Docker 与公开访问

```sh
cp .env.example .env
# 设置 ADMIN_PASSWORD；使用域名时设置 PUBLIC_ORIGIN=https://你的域名。
docker compose up -d --build
```

Compose 同时启动网页与内部 OCR 服务，OCR 不发布宿主机端口。可用 `.env` 的 `PORT=18080` 指定公网高位端口。将 HTTPS 反向代理指向此端口时，可设置 `TRUST_PROXY=true`，并用 `BIND_ADDRESS=127.0.0.1` 限制 Docker 端口。使用 HTTPS 的 `PUBLIC_ORIGIN` 会启用 Secure 管理 Cookie。直接访问与 `PUBLIC_ORIGIN` 不同的地址不能提交后台操作。

域名、服务器与 TLS 证书由部署环境提供。该项目不会自动创建公网域名。网页与 OCR 进程需持续运行才能同步与推送。当前部署验证见 `artifacts/transaction/VERIFICATION.txt` 的部署补充记录。

## 抓包对应关系

| 用途 | 接口与字段 |
| --- | --- |
| 当前课表状态 | 门户 `/api/uppcard/kbsz/queryAWeekSchedule`，`results`、`years` 留空 |
| 指定周课表 | 同接口，`results=6&years=2026-2027-1`；附 `cardId` 和实时 `_t` |
| 周次、学期 | `data.zs`、`data.xn`、`data.xq`、`data.weekcount` |
| 课程内容 | `data.resultsJsonArr[星期一至日][第1至12节]` |
| 门户登录 | `ids.gzist.edu.cn/lyuapServer/kaptcha`、`/v1/tickets`，之后 `/shiro-cas`、`/tryLoginUserInfo` |
| 教务互认 | 复用门户统一认证票据访问 `http://jw.gzist.edu.cn/sso/lyiotlogin`；抓包显示教务旧系统使用 HTTP |
| 自修判断 | 教务 `/jwglxt/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151` 中 `kbList[].kcmc` 的 `[自修]` 前缀 |
| 教务学期参数 | 门户 `2026-2027-1` 对应 `xnm=2026&xqm=3`，第二学期对应 `xqm=12` |
| 作息 | 教务 `/jwglxt/kbcx/xskbcx_cxRjc.html?gnmkdm=N2151` 中 `qssj`、`jssj` |

该部署在抓包中的 `accessToken` 为 null，实际依赖登录 Cookie；客户端按学校前端发送 `Authorization: null`，不会拿另一个 `tokenId` 字段替换它。教务 Cookie 失效后，互认会使用保存的 TGT，按门户前端调用 `ids.gzist.edu.cn/lyuapServer/v1/tickets/{TGT}` 换取只用于 `http://jw.gzist.edu.cn/sso/lyiotlogin` 的 ST，随后才查询教务课表。门户和身份认证仍强制 HTTPS，只有抓包确认的教务旧系统允许 HTTP。请求签名参数与登录公钥从学校当前公开脚本读取，不保存原 HAR 中的认证信息。

`fixtures/` 仅提取课表字符串、学期、作息和脱敏课程名称。没有复制 HAR 的 Cookie、账号密码、学生标识、会话票据或认证响应。原始四份 HAR 保持不变，来源文件散列记录在 `fixtures/provenance.json`。

例如第 6 周星期一的第 3、4 节原始单元格都为：

```text
项目管理基础,6-306（智慧教室）,项目管理基础-示例班级(Z),李老师
```

合并后为第 6 周、星期一、第 3–4 节，10:20–12:00；课程名、教室、班级、老师分别解析。教务返回 `[自修]项目管理基础`，因此大屏显示“自修”，Bark 不发送该课程提醒。默认隐藏公开班级名称，可在后台开启；老师默认展示。

补充抓包实际识别的四门自修课程：项目管理基础、信息可视化、产品设计概论、软件工程实践。每天同步时读取当前登录账号及当前学期的名单，不把示例名单硬编码为真实账号的配置。去掉 `[自修]`、规范全半角及空格后按完整课程名称匹配；同名实践课也排除，“信息可视化设计”等其他名称不会被误排除。后台可补充排除名称，但不能撤销教务自修标记。

## Bark

在后台“Bark 推送”填写服务域名（默认 `https://api.day.app`）及设备 Key，设置提前 1–120 分钟提醒，启用并保存。可点击“保存并发送测试”。真实提醒包含课程名、教室、日期、节次、时间、老师及班级。设备 Key 通过 HTTPS POST JSON 发送，不放入推送 URL。

每 20 秒检查提醒，每天更新一次课表及自修状态。使用 `Asia/Shanghai`，按合并后的课程开始节次计算，成功发送后记录持久去重。短暂中断后仅在开课前、计划提醒时间之后 10 分钟内补发；已开课、陈旧缓存、教务核验失败、登录过期或自修课程不推送。Bark 失败保留错误状态并在有效提醒窗口内重试。网络发送与本地落盘不是分布式事务，若进程恰好在远端接收成功而本地保存前崩溃，不能保证绝对一次。

学校图形验证码由私有 ddddocr 服务在内存中识别，再安全解析加减乘除算式；不保存图片或识别答案。采用参考项目的数字混淆修正和同一 uid 刷新方式，最多尝试 3 次，只在验证码错误时重试登录，账号密码错误立即停止。会话过期会自动重新识别并登录；OCR 不可用、识别未通过或学校要求二次认证时，保留人工入口并暂停推送。课表缓存仍可查看。

非 Docker 模式可独立运行 `ocr/server.py` 并设置 `OCR_URL=http://127.0.0.1:8000`；先安装 `ocr/requirements.txt`。未配置 OCR_URL 时使用人工验证码。部署参考项目仅用于识别算法，没有复制其中的账户、密码或签到功能。

## 数据与维护

`data/state.json` 保存配置、缓存及提醒记录；账号密码、设备 Key 与学校会话使用 AES-256-GCM 加密。默认密钥为首次生成的 `data/master.key`（0600 权限），也可在环境设置 64 位十六进制 `MASTER_KEY`。同时备份数据与密钥；密钥丢失将无法恢复认证配置。Docker 使用 `timetable-data` 命名卷。后台会话保存在服务内存中，有效期 8 小时，服务重启后重新登录后台即可。

切换账号、密码、卡片 ID 或校区会清空旧账号课表、教务标记和会话。作息设置即时影响解析及提醒；开启“跟随教务作息”后，下次同步更新。

## 桌面小组件（macOS / Windows）

`widget/` 是独立的 Electron 小组件，把公开课表悬浮在桌面上：无边框圆角卡片、始终置顶、不占任务栏，可拖动、可调大小，头部一屏显示教学周、日期与时钟。

- **今日视图**：按北京时间高亮“进行中”课程并显示剩余时间，下一节显示“还有 X 分钟”倒计时；自修课程保留虚线徽标。今天没课时预告下一个有课日的课程。
- **周视图**：整周 7 天 × 12 节的紧凑网格，今天列高亮。
- **设置**：服务地址、主题（跟随系统/浅色/深色）、周次（跟随本周/固定周）、不透明度、显示老师、始终置顶、鼠标穿透（穿透后从托盘菜单关闭）。设置与窗口位置持久化在系统用户目录。
- 托盘图标可显示/隐藏、切换置顶与穿透、退出；macOS 下隐藏 Dock 图标且在所有空间可见。
- 数据来自公开接口 `/api/public/schedule`，每 60 秒自动刷新；请求由主进程代理，无需改动服务端 CORS。服务不可用时保留上次课表并提示重试。

开发与运行（需要先 `npm ci` 主项目，`npm install` 一次小组件依赖）：

```sh
npm --prefix widget install
npm run widget:dev      # vite + Electron 热更新开发
npm run build:widget    # 仅构建渲染层（产出 widget/dist）
```

直接运行已构建的小组件：`npm --prefix widget run start`（首次启动默认连接 `http://127.0.0.1:3000`，在设置里改成你的服务地址；也可勾选“示例数据”直接预览）。

打包安装版（需要网络下载 Electron 与打包器；Windows x64 安装包可在 macOS 上交叉打包。下载 Electron 二进制失败时可用镜像：`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm run dist:win`）：

```sh
cd widget && npm run dist:mac   # dmg + zip
cd widget && npm run dist:win   # nsis 安装包
```

图标由 `npm --prefix widget run icons` 重新生成（纯 Node PNG 编码，无图像依赖）。

## 验证

```sh
npm run check
python3 tests/ocr_test.py
npm run test:widget
npm run test:ui
```

浏览器测试使用本机 Google Chrome（默认路径），或安装 Playwright Chromium 后设置 `PLAYWRIGHT_USE_BUNDLED=1`。浏览器测试启动独立测试服务，使用模拟学校认证及 Bark，绝不向学校提交测试账号或发送真实推送。小组件页面同样由该测试服务托管（`/widget`），未构建 `widget/dist` 时小组件用例会明确跳过。

### Docker 全量测试

```sh
npm run test:docker
```

使用 `widget/Dockerfile.test` 构建独立镜像（不依赖本机 Chrome 与 Electron 二进制）：容器内安装依赖、构建网页与小组件，依次运行服务端单元测试、小组件逻辑测试和全部 Playwright 浏览器测试（含公开页、后台与小组件页面）。

验证记录、可还原的源码归档、相对本次改动前源码的补丁与针对副本的回滚脚本放在 `artifacts/transaction/`。回滚仅供验证副本使用，拒绝修改本工作目录，不删除 `.env` 或 `data/`。

## 微信扫码与学校会话复用

在“校园账号”填写统一认证账号，点击“微信扫码登录”（会先保存配置），使用学校绑定的微信扫一扫并确认。扫码账号必须与已保存的校园账号一致。二维码 5 分钟过期，支持刷新、关闭、失败提示与成功状态；关闭、退出后台或更换账号后，迟到的扫码结果不能覆盖现有会话。扫码不要求保存校园密码；学校要求额外身份核验时请在学校页面完成后重试。

扫码成功立即加密保存门户、IDS、教务 Cookie 以及 TGT；临时扫码密码、二维码状态不落盘。随后自动同步课表。以后优先直接复用门户与教务 Cookie，门户会话过期时尝试已有 TGT，只有已确认失效后才尝试保存的校园密码。未保存密码且学校会话失效时，管理员重新扫码即可。后台只显示会话保存及验证时间，不返回 Cookie 或票据。容器重启后继续使用原数据卷，学校仍可能主动撤销或缩短登录有效期。

## 多周课表与自动周次

首次成功同步用门户报告的当前教学周和北京时间推算第 1 周的周一，并按学期持久保存。旧部署已有的学期起始日直接迁移保留。之后每周一北京时间 00:00 自动推进当前教学周，网页默认本周和 Bark 课程选择均使用同一个日历，无需等下一次每日同步；“回到本周”恢复自动跟随。学期开始前、结束后保留边界周查看，同时暂停学期外提醒。换学期时建立新的锚点；如门户周次与已保存校历不一致，后台显示提示，需核对学校调历。

每次每日同步后，顺序补齐该学期全部周次（最多 60 周），当前周优先；刷新缓存仍按每天一次。公开页面和 `/api/public/schedule/range?week=1&count=60` 只读已缓存数据，不因访客切周而调用学校接口。未取到的周明确显示“尚未缓存”，不会当成无课或复制其他周。已确认的空周正常展示无课。后台显示缓存进度，部分失败保留已成功周次并在下次同步重试。

公开页“多周”支持从所选周连续查看 4 周、8 周，以及整个学期的课程、地点、老师和自修标记。周次可以在离线时继续推算；课程调课、教室变化及自修名单仍以每日实际同步为准。

学校明确返回 `NOAUTHORIZATION` 或 `NOREGISTER` 时，后台显示真实授权原因并暂停提醒，不反复提交校园密码；学校服务临时 5xx/限流也不会触发重新登录。扫码登录不能代替学校授予教务应用访问权限。


## 每日自动同步的过期会话恢复

当门户 Cookie 失效时，先复用已保存的 TGT。学校这个部署对过期 TGT 的换票请求返回 HTTP 500；客户端现在只在该换票接口上将 HTTP 500 识别为会话不可用，随后按正常流程自动识别验证码、使用已保存密码登录一次并加密保存新会话。教务 Cookie 与 TGT 都过期时也使用同一路径。每日同步保持 24 小时周期，日内不重复同步。

门户接口本身的 HTTP 500、学校连接失败、限流、换票 HTTP 503 或学校明确的 `NOAUTHORIZATION` 仍会保留错误，不触发反复密码登录。只有扫码会话而未保存密码时，过期后仍需要管理员重新扫码。验证码和密码错误沿用原来的有界重试规则。`node scripts/probe-auto-sync.mjs .` 可用完全模拟的响应连续检查两天定时续登，无真实学校请求或 Bark 通知。

## GitHub Pages

项目介绍页已发布到 https://dr-lin-eng.github.io/campus-timetable/ 。仓库中的 docs/index.html 是项目介绍页。GitHub Actions 会在 docs/ 变更后发布到 Pages。介绍页只包含静态项目说明，不承载后台接口或服务器数据。

## 许可证

MIT，见 LICENSE。
