# AGY 吐槽系猫娘桌宠 (`agy-catgirl-pet`)

融合 [Elainadesne/witch-paintbox](https://github.com/Elainadesne/witch-paintbox) 的单图 WebGL2 软变形与弹簧物理引擎，以及 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) 的 Electron 透明置顶悬浮窗与本机事件接口思路，专为 **Google Antigravity (AGY)** 打造的吐槽系猫娘桌宠插件。

## 核心特性

- **原画级 WebGL2 活立绘（全套素材约 268 KB）**
  - 零第三方图形库，纯 WebGL2 网格权重场驱动呼吸、自然双眨眼、左右猫耳独立抽动、两侧波浪卷发、双臂与百褶裙摆动，配合独立弹簧层（前景呆毛 + 腿后猫尾）。
  - 内置 6 套像素对齐表情贴片（完整保留原图刘海遮挡与粗黑眼线笔触）：`base`、`blink`（闭眼/打盹）、`smug`（半月吐槽眼 + `ω` 猫嘴）、`happy`（摸头眯眼 + 暖腮红）、`focus`（思考星光高光）、`shock`（报错缩瞳 + 波浪嘴）与说话口型 `talk`。
- **精准落位 AGY 右下角透明悬浮窗**
  - Windows 下通过 Win32 DWM API 自动追踪 `Antigravity.exe` 窗口边界，默认锚定在 **AGY 右下角空白区域**（右侧预留 18px，绝不遮挡滚动条）。
  - 基于 1/4 分辨率 Alpha 命中图的精准点击穿透 + `focusable: false`（戳猫不抢输入框焦点），支持随时在托盘或右键菜单切换「贴附 AGY 右下角」与「全桌面常驻置顶」。
- **丰富互动与吐槽人格**
  - 左键戳她 Q 弹吐槽、鼠标在头顶来回滑动摸头（耳朵压平 + 音符星光，摸满 3 秒害羞跳开）、双击蹦跶、拖拽拎起带摆动惯性、拖到右侧边自动缩边偷看、空闲自动打盹吹鼻涕泡。
- **原生 AGY 插件集成（`hooks.json` + `sidecar.json`）**
  - 监听 `SessionStart`、`PreInvocation`、`PostToolUse`、`PostInvocation`、`Stop`（严格返回 `{}` 不触碰权限审批），实时响应思考、敲终端、改代码、报错炸毛与任务完工。
  - 自带 AGY 辅侧栏控制面板（`SIDECAR_UI_ENTRYPOINT_AUX_PANE`）及本机 Web 控制台（`http://127.0.0.1:17342/panel`）。
- **预留透明 `.webm` 视频扩展槽**
  - 将自制 VP9-Alpha `.webm` 放入 `assets/webm/`（如 `thinking.webm`、`working.webm`、`done.webm`、`error.webm`），触发对应事件时自动无缝切播。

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

启动后自动打开右下角透明悬浮窗，并在 `http://127.0.0.1:17342/panel` 提供实时控制与动作试演面板。

## 本机 HTTP 控制接口（`127.0.0.1:17342`）

- `POST /api/say`：`{"text": "写完记得跑测试喵", "face": "smug", "duration": 5}`
- `POST /api/event`：`{"type": "PreInvocation"}` / `{"type": "PostToolUse", "toolName": "run_command", "error": ""}` / `{"type": "Stop", "terminationReason": "NO_TOOL_CALL"}`
- `GET /api/state`：读取当前配置、悬浮窗状态与最近事件流
- `POST /api/desktop/toggle`：`{"action": "start" | "stop" | "restart"}`

## 自制或重建角色素材

若替换自定义三视图与大头图，可执行：

```powershell
python tools/build_assets.py --turnaround path/to/turnaround.jpg --avatar path/to/avatar.jpg
```

## 致谢与参考

- 软变形渲染与弹簧物理架构参考：[Elainadesne/witch-paintbox](https://github.com/Elainadesne/witch-paintbox)
- 透明悬浮窗、点击穿透与对外接口设计参考：[PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)
