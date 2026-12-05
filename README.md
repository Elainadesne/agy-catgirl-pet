# AGY 吐槽系猫娘桌宠 (`agy-catgirl-pet`)

融合 [Elainadesne/witch-paintbox](https://github.com/Elainadesne/witch-paintbox) 的单图 WebGL2 软变形、弹簧物理与 90° 侧边栏趴边引擎，以及 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) 的 Electron 透明置顶悬浮窗与本地事件驱动架构，专为 **Google Antigravity (AGY)** 打造的吐槽系猫娘桌宠插件。

## 核心特性

- **原画级 WebGL2 活立绘 + 90° 侧边双态趴边**
  - 纯 WebGL2 网格权重场驱动呼吸、自然双眨眼、左右猫耳独立抽动、卷发、双臂与百褶裙摆动，配前景呆毛与腿后猫尾弹簧层。
  - 内置 6 套像素对齐精绘表情（`smug`、`happy`、`blink`、`focus`、`shock`、`talk`），并预留吃额度扩展表情槽（`cat_face_eat.webp`、`cat_face_full.webp`）与自定义小鱼干道具槽（`prop_fish_token.webp`）。
  - 支持「全身站立」与 3 种 90° 侧边扒边姿态：**侧边·只露耳朵**（仅露猫耳与呆毛，双爪常驻扒边）、**侧边·露出脑袋**（常驻探头）、**侧边·智能探头**（闲置自动缩耳，悬停/干活/吃额度自动探头）。
- **AGY 真实日志遥测 & 猫娘吃额度系统**
  - 通过官方 Lifecycle Hooks 提供的 `transcriptPath` 增量解析 `transcript.jsonl`，实时计算：
    - **猫娘吃额度**：按每轮真实消耗的新输入、缓存读取与输出 Token，从聊天区方向沿抛物线投喂发光小鱼干/额度能量块（小零嘴 / 正餐 / 豪华大餐金色拖尾），吃撑触发红晕与打嗝吐槽；侧边面板提供今日消耗账单、按模型分账与自定义预算红线。
    - **有效输出速度（tok/s）与卡顿监控**：仅使用非拦截观测 Hook（绝不接管工具权限），结合日志中工具步骤起始时间戳自动剥离命令执行耗时，按 `output_tokens` 计算模型有效吞吐与今日加权均速；高速触发霓虹涡轮速度线与头发风压飘动，单次模型等待超 24 秒提醒是否卡审批或限流；长任务（>20s）完工伴随可选轻提示音提醒。
    - **缓存命中率与 Cache Miss 警报**：单轮按 `cache / (input + cache)` 精确计算，今日均率采用总 Token 加权口径；高命中（≥85%）触发冰蓝星环省钱护盾并累计省下 Token；大上下文缓存归零立刻炸毛提醒。
    - **上下文水位预警 & `/compact` 庆祝**：自动适配常见模型窗口（如 Gemini 4 为 `512K`、Gemini 2.5/3 为 `1M`、Claude 为 `200K/1M`）并支持面板一键切换基准（自动 / 200K / 512K / 1M / 2M）；逼近 65% / 85% 主动催压缩，检测到 `CHECKPOINT` 立即回落至压缩后摘要占用并释放星尘旋风。
  - 悬浮窗底部默认常驻极简**迷你数据胶囊**（`⚡tok/s · 💾缓存% · 🧠上下文% · 🐟今日额度` + 上下文水位进度条），右键菜单或控制面板可随时开关。
- **猫耳毛玻璃气泡 & 精准落位 AGY 右下角**
  - 不对称猫耳气泡、四芒星发卡闪烁挂饰、弯曲猫尾指示尖与 5 档情绪主题色。
  - Windows 下通过 Win32 DWM 实时追踪 `Antigravity.exe` 窗口边界，默认贴附 AGY 右下角（`focusable: false` + 1/4 Alpha 命中图点击穿透），并可一键切换「全桌面常驻置顶」。
- **预留透明 `.webm` 动作视频扩展槽**
  - 将 VP9-Alpha 透明 `.webm` 放入 `assets/webm/`（支持 `eat_feast.webm`、`full_roll.webm`、`turbo.webm`、`done.webm`、`error.webm`、`thinking.webm`、`working.webm`、`greet.webm`），触发对应事件时自动无缝切播。

## 快速安装（Antigravity 全局插件）

### 方式一：一键克隆安装（Windows PowerShell）

```powershell
git clone https://github.com/Elainadesne/agy-catgirl-pet.git "$env:USERPROFILE\.gemini\config\plugins\agy-catgirl-pet"
cd "$env:USERPROFILE\.gemini\config\plugins\agy-catgirl-pet"
npm install
```

安装完成后，在 Antigravity 的 **Customizations → Plugins** 中确认 `agy-catgirl-pet` 已启用并开启其 Sidecar（`猫娘桌宠`），下次启动 AGY 即自动随软件托管运行。

### 方式二：独立运行试用

```powershell
git clone https://github.com/Elainadesne/agy-catgirl-pet.git
cd agy-catgirl-pet
npm install
npm start
```

启动后自动打开右下角透明悬浮窗，并在 `http://127.0.0.1:17342/panel` 提供实时控制、额度账单与动作试演面板。

## 本机 HTTP 控制接口（`127.0.0.1:17342`）

- `GET /api/metrics`：获取今日额度消耗、最新一轮输出速度、缓存命中率与上下文水位
- `POST /api/metrics/feed`：`{"kind": "snack" | "feast" | "turbo" | "cache_miss" | "compact" | "stall"}`
- `POST /api/metrics/reset`：清空今日自定预算账单
- `POST /api/say`：`{"text": "写完记得跑测试喵", "face": "smug", "duration": 5}`
- `POST /api/event`：`{"type": "PreInvocation"}` / `{"type": "PostToolUse", "toolName": "run_command", "error": ""}` / `{"type": "Stop", "terminationReason": "NO_TOOL_CALL"}`
- `GET /api/state`：读取当前配置、悬浮窗状态、遥测快照与最近事件流
- `POST /api/desktop/toggle`：`{"action": "start" | "stop" | "restart"}`

## 扩展角色素材

- 重建基础三视图与大头图素材：
  ```powershell
  python tools/build_assets.py --turnaround path/to/turnaround.jpg --avatar path/to/avatar.jpg
  ```
- 导入 AI 精绘扩展表情（`eat` 张嘴吃额度、`full` 吃撑微醺）与自定义小鱼干道具（`prop_fish_token`）：
  ```powershell
  python tools/import_extra_assets.py --eat eat.png --full full.png --fish fish.png --sync-plugin
  ```

## 致谢与参考

- 软变形渲染、弹簧物理与侧边栏 90° 趴边架构参考：[Elainadesne/witch-paintbox](https://github.com/Elainadesne/witch-paintbox)
- 透明悬浮窗、点击穿透与对外接口设计参考：[PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)
