# Luna Raly面板

参考 [翼龙面板（Pterodactyl）](https://pterodactyl.io/) 的交互结构，用 **Xiaomi HyperOS 4** 的「柔光玻璃」视觉语言重新设计的 Minecraft 服务器管理面板。后端零第三方依赖（Node.js 内置模块），前端零框架、零构建，内置完整的账号与权限体系，部署后即可直接投入运营。

| 概览（浅色） | 实时控制台 |
| --- | --- |
| ![概览](docs/screenshots/overview-light.png) | ![控制台](docs/screenshots/console-light.png) |

| 概览（深色） | 移动端 390px |
| --- | --- |
| ![深色](docs/screenshots/overview-dark.png) | ![移动端](docs/screenshots/mobile-overview.png) |

| 服务器管理 · 编辑与删除 | 编辑服务器配置 |
| --- | --- |
| ![服务器管理](docs/screenshots/admin-manage.png) | ![编辑服务器](docs/screenshots/edit-server-modal.png) |

| 启动检测 · 弹窗自动安装 JRE | 新建服务器 · 上传服务端自动识别 |
| --- | --- |
| ![启动时自动检测 Java 运行时，未找到可弹窗自动安装](docs/screenshots/runtime-modal.png) | ![新建服务器 · 上传服务端并自动识别](docs/screenshots/import-modal.png) |

| 首次访问 · 创建超级管理员 | 登录面板 | 账号与角色管理 |
| --- | --- | --- |
| ![首次访问创建超级管理员](docs/screenshots/account-setup.png) | ![登录面板](docs/screenshots/account-login.png) | ![账号与角色管理](docs/screenshots/user-manage.png) |

## 快速开始

要求 **Node.js ≥ 20**（推荐 22），系统需安装 `zip` 命令以生成真实备份归档。

```bash
cd mc-panel
npm start            # 等价于 node server.js
```

打开 <http://localhost:3000>。**首次访问会引导你创建超级管理员账号**（显示名称 + 邮箱 + 密码），创建完成后自动登录进入面板。之后访问走登录页；侧栏锁图标可临时锁定面板（重新输入密码解锁），头像菜单可退出登录。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `MCP_DATA_DIR` | `<项目>/data` | 数据目录（服务器文件、备份归档、托管运行时、状态文件） |
| `MCP_RUNTIMES_DIR` | `<MCP_DATA_DIR>/runtimes` | Java 托管运行时安装目录 |

> 数据目录支持整盘迁移：把 `data/` 拷贝到新机器后通过 `MCP_DATA_DIR` 指向即可，无需重新生成种子。

### 部署到服务器

面板无任何第三方依赖，任意能跑 Node.js ≥ 20 的主机都可以直接部署：

```bash
git clone <本仓库> mc-panel && cd mc-panel
npm start                       # 前台运行
PORT=8080 npm start             # 自定义端口
```

推荐用 systemd 托管常驻进程（`/etc/systemd/system/mc-panel.service`）：

```ini
[Unit]
Description=Luna Raly Minecraft Panel
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/mc-panel
ExecStart=/usr/bin/node server.js
Environment=PORT=3000
Environment=MCP_DATA_DIR=/opt/mc-panel/data
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now mc-panel
```

部署要点：

- **反向代理**：面板使用 SSE（`/api/events`）做实时推送，Nginx 反代时对该路径关闭缓冲（`proxy_buffering off;`），并将 `proxy_read_timeout` 调大（建议 ≥ 1h）。
- **安全**：面板已内置账号鉴权与会话管理，但为进一步降低公网风险，仍建议置于内网 / VPN，或在反代层加 IP 白名单与 HTTPS（会话 Cookie 建议在 HTTPS 下传输）。
- **Java 运行时**：首次点击「启动」若本机无匹配 JRE，面板会弹窗并从 Eclipse Adoptium 自动下载（需要外网）；离线环境可提前把解压好的 JRE 放入 `data/runtimes/<名称>/bin/java`，或使用系统包管理器安装。
- **磁盘**：`data/` 会随备份与上传的服务端包增长，建议单独规划磁盘或定期清理旧备份（面板内备份配额会自动滚动清理）。

### 重置演示数据

```bash
npm run reset
```

该命令会**清空 `data/` 目录**（服务器文件、备份归档与 `panel.json`），重新生成 3 台种子服务器、4 份种子备份（约 27 MB，真实 zip）与 8 个计划任务，并清空全部账号与会话（`data/sessions.json`）——重置后再次访问面板需重新创建超级管理员；`data/runtimes/` 中已安装的 Java 托管运行时会被**保留**，无需重复下载。执行前请先停止面板进程。

## 功能一览

参考翼龙面板的「服务器列表 → 单服务器多标签」信息架构，共 10 个页面：

- **概览**：运行状态 Hero 区（`打开控制台 / 重启 / 停止`）、悬浮岛插画、实时性能折线图（CPU / 内存 / Tick / 吞吐，支持 1h / 6h / 24h 与指标切换）、资源环形仪表、在线玩家、快捷操作与最近动态。
- **控制台**：暗色沉浸终端，滚动日志（普通 / 警告 / 错误 / 聊天 / 系统 / 指令着色）、历史命令与 Tab 补全建议、快捷指令、实时推送；右侧主电源操作、运行时长 / 在线人数 / TPS / 吞吐、CPU·内存·磁盘迷你条、连接地址与指令速查。
- **玩家**：在线 / 白名单 / 管理员 / 封禁分栏，延迟分格与颜色档位，玩家详情抽屉（头像、OP / 白名单、封禁备注、观察 / 传送 / 管理员 / 踢出）。
- **文件**：真实文件管理器（`data/servers/<id>/`），面包屑导航、新建文件夹 / 文件、上传（支持多选）、下载、重命名与删除（二次确认）；单文件上传上限 64 MB；内置深色代码编辑器（行号、Tab 缩进、脏标记、Ctrl+S 保存）。
- **备份**：真实 zip 归档，手动创建（带进度）、下载、还原、锁定 / 解锁、删除，配额展示与超限自动清理最旧未锁定备份。
- **计划任务**：Cron 任务（备份 / 重启 / 命令 / 保存），5 字段表达式与常用周期模板、实时执行预览、启停开关与执行历史。
- **网络**：主连接地址、端口分配（主端口标记、别名编辑、备注、增删）、SFTP 账号与 DNS 解析流程（CNAME / SRV）。
- **启动**：由启动变量实时解析的启动指令预览（JVM 参数着色）、记忆分配 / 版本 / Jar 等变量、启动步骤与运行时信息。
- **Java 运行时自动检测与安装**：点击「启动」时后端会自动扫描本机全部 Java 运行时（环境变量、PATH、系统目录、面板托管目录），并与启动变量 `JAVA_VERSION` 比对；版本不满足时启动被拦截并自动弹出检测弹窗，展示启动要求、已检测到的运行时清单，并提供两条安装路径——**自动安装**（从 Eclipse Adoptium 下载对应版本 Temurin JRE 到面板托管目录 `data/runtimes/`，带下载 / 解压 / 校验进度，完成后一键「继续启动服务器」）与**手动安装**（按平台给出安装命令、可复制、附官方下载页链接，安装后可「重新检测」）。检测支持按需刷新，托管的运行时重复安装会安全替换旧版本。
- **设置**：基本信息、标签与简介、配色主题（森林晨雾 / 暮光橙 / 海盐蓝 / 薰衣草）、成员与角色、配额、会话与维护操作，以及底部的**危险操作**（删除当前服务器）。
- **服务器管理**：节点状态与资源仪表、跨服务器实例表（**编辑配置 / 删除 / 进入管理**）、面板用户与 2FA 状态、审计日志、新建服务器。
  - **节点管理**：面板预置状态为空，部署后需自行创建节点（节点 = 一台运行 Minecraft 服务端的实际机器）。管理后台「节点」区可**新建 / 编辑 / 删除**节点（名称、位置、FQDN、内网 IP、CPU 核数、内存与磁盘总量、SSL），节点卡片实时展示 CPU / 内存 / 磁盘用量与承载实例数；只有节点下没有任何服务器时才允许删除。新建服务器与导入服务端时必须选择一个节点，未分配节点的实例会显示「未分配」标记，可在编辑弹窗中随时指派。
  - **管理已创建的服务器**：实例表每行提供「编辑」与「删除」操作，设置页底部也有「删除此服务器」入口。编辑弹窗可修改名称、标签、简介、部署节点以及内存 / 磁盘配额（1–32 GB 内存、2–100 GB 磁盘）；配额变更会同步启动变量的 `MIN_MEMORY` / `MAX_MEMORY` 与启动指令，并在运行中阻止把内存限制调到低于当前占用、把磁盘限制调到低于已用空间。
  - **删除服务器**：二次确认后强制停止任何进行中的启停 / 重启流程，并永久清除该服务器的文件目录、世界存档、全部备份归档、备份记录、计划任务与端口分配（管理端审计日志保留一条记录）。为避免面板无服务器可用，**至少保留一台服务器**；删除当前服务器时会自动切换到剩余实例。
  - **新建服务器支持两种方式**：① 选用官方核心（Paper / Purpur / Fabric / Forge / Vanilla）；② **上传自己的服务端**（`.jar` 核心或 `.zip` 整合包，**上限 2 GB**；自动按 8 MB 分片上传并显示进度条，网络抖动自动重试），创建前自动识别并预览，创建时在后台任务中解压导入并显示文件进度，应用配置。
  - **上传服务端的自动识别**：核心类型（Paper / Purpur / Spigot / Fabric / Forge / NeoForge / Vanilla / 自定义核心）与 Minecraft 版本；`server.properties`（端口、MOTD、最大玩家、难度、视距、关卡名、online-mode 等）；`eula.txt`、`ops.json`、`whitelist.json`、`bukkit.yml`、`spigot.yml`、`paper-global.yml`、`purpur.yml` 等配置文件；`plugins/` 与 `mods/` 下的 jar 数量、`world/level.dat` 世界目录。识别到的端口若被占用会自动改用空闲端口并写回 `server.properties`，核心文件名、难度、视距、最大玩家、MOTD 会同步到启动变量，并显示识别依据与风险提示（如 Forge 安装包、eula=false、模组与核心不匹配等）。
  - 上传的压缩包只做读取解析，不执行其中内容；对 ZIP 炸弹、路径穿越、符号链接、加密压缩包均会拦截。大包落盘后再识别，不把整个压缩包读进内存；单个大文件采用流式解压。解压上限 4 GB、条目数上限 60000、单个条目上限 256 MB；ZIP64（超过 4 GB）暂不支持。

- **账号与权限体系**：首次访问自助创建超级管理员；账号以邮箱 + scrypt 加盐哈希密码登录，会话以 HttpOnly Cookie 保存（7 天滑动续期，重启保持登录），支持修改密码、锁定面板与退出登录。全部 API 强制鉴权，未登录返回 401 并自动回到登录页。
- **用户管理（超级管理员）**：在管理后台创建账号、分配角色、重置密码、禁用 / 启用与删除；系统保护包括不能删除 / 降级自己、至少保留一位启用的超级管理员、被禁用或重置密码的账号会话立即失效；登录失败限流（同 IP 15 分钟 10 次）。
- **四级角色**：**超级管理员**（全部权限 + 用户管理）＞ **管理员**（日常管理全部服务器与配置写入）＞ **技术支持**（只读 + 仅查看）与 **只读访客**（仅查看）——写操作按角色在服务端拦截（403）。

另外还有：

- **锁屏页、命令面板（⌘K / Ctrl+K）**：跳转页面、切换服务器、执行常用动作。
- **小月助手**：右下角悬浮球，基于规则回答状态、玩家、备份、TPS 等问题，并可直达对应操作。
- **通知与主题**：通知中心、浅色 / 深色一键切换、移动端底部 Dock 与更多面板。

## HyperOS 4 设计说明

- **柔光玻璃**：侧栏、卡片、弹层均为半透明毛玻璃（`backdrop-filter`），叠加暖调噪点与多层环境光斑，浅色底为暖米白 `#f3eee4`，深色底为墨黑 `#0e0c09`。
- **环境色**：每台服务器有独立配色（`forest / sunset / ocean / lavender`），切换服务器时页面主色、Hero 光晕、图表与仪表渐变随之柔和过渡。
- **点按光晕**：卡片指针跟随高光 `.spot`，按钮与可点区域按下时扩散暖橙涟漪 `.tap-glow`。
- **圆润弹性框架**：大圆角（20–36px）与宽缓阴影，页面切换轻量淡入上浮，悬浮岛与云朵带缓慢漂浮动画。
- **字体与图标**：MiSans VF 可变字体（含官方 LICENSE），图标为内置 Lucide SVG 雪碧图，无外部 CDN 依赖。
- **响应式**：≤980px 侧栏收起为底部 Dock，≤820px 表格转为卡片行，≤640px 弹层变为底部抽屉；适配 390px 手机视口且无横向溢出。

## 项目结构

```
mc-panel/
├─ server.js              # HTTP 服务、路由、SSE、静态资源与 CSP
├─ lib/
│  ├─ config.js           # 路径、端口、配色与软件版本表
│  ├─ store.js            # JSON 状态读写、种子初始化、活动流
│  ├─ seed.js             # 3 台演示服务器与文件树
│  ├─ runtime.js          # 模拟 MC 运行时：状态机、指标、日志、指令解释
│  ├─ files.js            # 文件管理（上传 / 重命名 / 删除）
│  ├─ importer.js         # 服务端包解析：ZIP 读取、核心/配置识别、导入落盘
│  ├─ uploads.js          # 分片上传会话：临时文件、分片追加、过期清理
│  ├─ runtimes.js         # Java 运行时探测：候选扫描、版本解析、匹配下载信息
│  ├─ runtime-install.js  # 托管 JRE 安装器：Adoptium 下载、解压校验、任务轮询
│  ├─ backups.js          # zip 备份创建 / 还原 / 锁定 / 清理
│  ├─ cron.js             # 5 秒轮询的轻量 Cron 调度器
│  └─ utils.js            # 工具函数
├─ public/
│  ├─ index.html          # 单页外壳（锁屏、弹层、图标雪碧图引用）
│  ├─ app.js              # 前端逻辑（hash 路由 + 各页面渲染）
│  ├─ styles.css          # HyperOS 4 设计系统与全部页面样式
│  └─ assets/             # favicon、MiSans 字体、lucide.svg
├─ scripts/reset.js       # npm run reset
├─ docs/screenshots/      # README 展示图
└─ data/                  # 运行时数据（可由 npm run reset 重建）
```

## 数据与实时通道

- 状态保存在 `data/panel.json`，服务器文件位于 `data/servers/<serverId>/`，备份归档位于 `data/backups/<serverId>/*.zip`。
- 前端通过 `GET /api/bootstrap` 获取初始状态，通过 `GET /api/events?server=<id>`（SSE）订阅日志、指标、状态、玩家、活动、备份与计划任务事件，其余 CRUD 走 `/api/...` JSON 接口。服务器配置更新用 `PATCH /api/servers/:id`，删除用 `DELETE /api/servers/:id`。节点管理走 `GET/POST /api/nodes` 与 `PATCH/DELETE /api/nodes/:id`（写操作需管理员及以上角色）。
- 运行时状态机：`offline → starting → running → stopping → offline`，启动 / 停止过程中有过渡日志与耗时；每 3 秒采样一次指标供折线图与仪表使用。

## 说明与边界

- 账号体系为真实实现：密码 scrypt 加盐哈希、服务端会话持久化、接口级鉴权与角色控制，可直接投入运营使用。
- 服务器**运行时为内置模拟引擎**（状态机 + 指标采样 + 指令解释）：上传的服务端核心/整合包会被真实识别、原样解压到服务器目录并写入启动变量，但「启动」不会真正执行上传的 jar 或拉起 Minecraft 进程——用于托管真实服务器时，可将面板的文件、备份、计划任务与 Java 运行时管理能力与外部启动器配合使用。文件管理、zip 备份、计划任务调度均为真实文件系统操作。
- 备份还原、文件删除、删除服务器等破坏性操作在界面内均有二次确认；其中还原会以归档内容覆盖当前服务器文件，请先创建备份；删除服务器会同时移除其全部文件与备份且不可恢复。
- MiSans 字体版权归小米所有，使用前请阅读 `public/assets/fonts/misans/LICENSE.txt`。

## License

MIT
