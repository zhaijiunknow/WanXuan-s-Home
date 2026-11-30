# 项目备忘

Unity 6000.1.17f1 视觉小说《附带原住户一名》。界面是 `WebUI/` 下的网页，由 UnityWebBrowser 嵌进 Unity。

## 文档在哪

- `完整剧本.txt`：剧本正文，末尾附录是标注语法和数值规则。
- `SCRIPT_DESIGN.md`：剧本机制设计（选择向量）。
- `UI_DESIGN.md`：前端重设计方案和进度。
- `WebUI/README.md`：前端的详细设计说明。**大量内容还是上一版剧本的，没有同步。**

## 改了剧本之后

```
node WebUI/tools/build-story.js    # 完整剧本.txt → WebUI/story.js 和 story.sample.js
node WebUI/tools/sim-story.js      # 批量试走：典型路线到预期结局、随机路线都能结束、每一步都走得到
```

两条都必须成功。`story.js` 是生成物，不要手改。

Unity 菜单「WanXuan > 导出 Web 剧本」导出的是旧格式，会覆盖 `story.js`，在 C# 解析器跟上新格式之前不要用。

## 改了前端之后

```
node --check WebUI/app.js          # 其它 .js 同理；项目里没有打包和 lint
```

浏览器里直接打开 `WebUI/index.html` 就能试玩（不需要 Unity，也不需要起服务）。评审用的地址参数：

- `?hud=1`：打开开发 HUD，能看到向量、标签、犹豫次数、当前会判成哪个结局。
- `?goto=步骤id`：从指定步骤开始，例如 `?goto=N2-4`（选择节点）、`?goto=end-D`（结局卡）。

无头截图：

```
chrome --headless=new --window-size=1920,1080 --virtual-time-budget=6000 --screenshot=out.png "file:///…/WebUI/index.html?goto=N2-4"
```

## 操作 Unity 编辑器

用 `unity-cli`（akiojin 版，0.18.1），工程里装了对应的桥接包 `com.akiojin.unity-cli-bridge`。配置里的 `unityMCP`（127.0.0.1:8080）没有服务在跑，不要用它。

```
unity-cli doctor                   # 连不上时先跑它，会说清是哪一种原因
unity-cli editor status            # state 为 ready 才能发命令
unity-cli editor eval '<C# 表达式>'  # 在编辑器里求值
unity-cli tool list                # 其它可用命令
```

- Unity 装在 `D:\Unity\Unity Editor\`，不是 Hub 默认路径。用 `unity-cli setup --launch-editor` 启动编辑器前要先设环境变量 `UNITY_EDITOR_PATH=D:\Unity\Unity Editor\6000.1.17f1\Editor\Unity.exe`。
- 6400 端口常被另一个工程（StorageMaster）的编辑器占着，这个工程的桥接会自动退到 6401。CLI 在工程目录下运行时能自己找到正确的实例，不用手写端口。
- `unity-cli setup --launch-editor` 在编辑器已经就绪后仍可能报 `PRECONDITION_FAILED`，以 `unity-cli doctor` 的结果为准。
- **先确认连上的是这个工程。** 另一个工程的编辑器也会应答 ping，`doctor` 照样报 OK。症状是 `editor eval` 报 `Unknown command type: eval_csharp`、`editor status` 一直是 `stopped`。这时这个工程的编辑器多半没开：`setup --launch-editor` 看到端口有人应答就不会再启动，要直接运行 `Unity.exe -projectPath <工程目录>`，然后给每条命令加 `--port 6401`（6400 被占时它用的端口）。
- 在 Play 模式里做自动测试：
  - 编辑器窗口不在前台时游戏不跑帧。测试时可以执行 `Application.runInBackground = true`，但它会写进 ProjectSettings，测完要用 `PlayerSettings.runInBackground = false` 改回去。
  - 鼠标用 `unity-cli tool call input_mouse`。在 `editor eval` 里用 `InputSystem.QueueStateEvent` 只改得到编辑器那一侧的输入状态，游戏的 `Update` 读不到。
  - `input_keyboard` 的按键到不了网页。要测网页的键盘操作，在页面里派发 `KeyboardEvent`（经 `WebUiBridge` 里那个 client 的 `ExecuteJs`），或者直接 `WebUiBridge.Instance.Post(...)` 模拟 C# 发给网页的消息。

截图看效果（图存在 `.unity/capture/`，已被 git 忽略）：

```
unity-cli tool call play_game --json '{}'
unity-cli editor eval --mode statements 'UnityEditor.EditorApplication.ExecuteMenuItem("Window/General/Game"); return 1;'
unity-cli tool call capture_screenshot --json '{"captureMode":"game","width":1280,"height":720,"includeUI":true}'
unity-cli tool call stop_game --json '{}'
```

带网页那一层的截图必须 `includeUI:true`，而它要求 Game 窗口有焦点，所以中间那一步不能省。

## 主菜单和设置（桌面）

游戏的入口是 `Assets/Scenes/TitleDesk.unity`（Build Settings 第一个）：斜俯视客厅矮桌，桌上的东西就是菜单项。

| 物件 | 作用 |
|---|---|
| 铅笔 | 拿起 / 放下 |
| 账簿右页（空白） | 拿着笔点 = 从头开始 |
| 账簿左页 | 拿着笔点 = 接着存档；有存档时这一页上有一幅小图（`ledger/SaveMark`） |
| 茶杯 | 打开设置 |
| 橡皮 | 退出，要连点两次 |

谁做什么：

- `Assets/Scripts/UI/DeskMenu.cs`（挂在场景的 DeskMenu 物体上）：看光标指着、点了哪件东西，发 `desk.hover` / `desk.click` 给网页；收 `desk.mode` 和 `settings.dip`，把东西抬起来、挪相机、挪茶包、换茶色。
- `WebUI/desk/`（这个场景的网页）：菜单逻辑在 `desk.js`，发 `menu.start` / `menu.continue` / `menu.quit`，由 `WebSceneFlow` 换场景。游戏里点「主菜单」回到的也是 TitleDesk。
- `WebUI/settings/`：设置页，嵌在 desk 那一页里，点茶杯打开。一杯茶是一项设置，茶包浸得越深数值越大；四页（音乐、文字、视频、人设）各一种茶。布局、操作、每一项的说明在 `settings.js` 的文件头。单独打开 `settings/index.html` 可以只看设置页。

设置页打开时网页铺满全屏、正中留一个透明圆窗，`DeskMenu` 把主相机挪到茶杯跟前并换一个偏心的投影，让茶杯正好落在圆窗里。**不要改成"另起一台小视口的相机"**：试过，URP 下第二台相机画在网页那层之后，会盖住圆窗四周的界面。

浏览器里直接打开 `WebUI/desk/index.html` 也能点（`?save=1` 假装有存档）：桌面和圆窗里的 3D 用 `WebUI/settings/preview/` 下导出的图顶替。动了机位、茶杯或茶包的模型、桌上东西的摆放之后，要在 Unity 里重新导出：打开 TitleDesk，菜单 **WanXuan > 导出桌面菜单的网页替身**（`DeskPreviewExporter.cs`）。

还没做的：

- 设置里的「画面亮度」和「外观」只存不用（`UiSettings.brightness` / `portraitModel` 没有东西读）。
- 游戏里暂停菜单的设置仍是旧的 `WebUI/animus/` 那一套。它不认识新加的五项设置，`WebSettingsChannel` 对这五项是"消息里有才改"，所以旧界面改设置不会把它们清掉。
- 旧的 `MainMenu.unity` + `WebUI/menu/` 还在工程里（Build Settings 里也还在），已经不是入口。`TitleRoom.unity` + `WebUI/title/` + `TitleStage.cs` 是更早的一版试验（房间里站着 YUI），没有被采用。

桌上的小物件有一部分是用 three.js 生成的（素材包里没有）：

```
cd Tools/props && npm install    # 只需一次
node build-props.mjs             # 写到 Assets/Models/Props/*.obj 和 *.mtl
```

- 模型单位是米，原点在底面中心，平直着色。改形状改 `build-props.mjs`，不要手改 obj。
- 茶包是 `DeskMenu/Teabag`（模型 `teabag_hang`），平时隐藏。它的行程、圆窗的机位、四种茶的颜色都是 `DeskMenu.cs` 里的常量，导出替身图时用的也是这一份。
- 桌上要能动的东西**不能勾 Static**：素材包里的铅笔原本是 Static，被合批之后既挪不动，包围盒也是错的。
- 平躺的 `teabag` 和单张书页 `ledger_page` 这两个模型现在没有场景在用。

## 文字特效

`WebUI/fx-text.js`（样式 `fx-text.css`，脚本会自己挂上）。任何文字里都能写 `{效果|文字}`，例如 `{红+抖|出去。}`；效果清单和可交互文字（`注`、`触`）的写法见文件头。

- 剧本里直接写在对白、旁白、选项里。写错的标记 `build-story.js` 会报行号。
- 游戏页的对话、选项、结局卡已经接上；主菜单和旧设置页没有接。新页面要用就引入 `fx-text.js`，用 `FxText.set(元素, 文字)`。
- 打字机用 `FxText.typer`：只往后补字、不重画，否则已经在动的字每打一个字就重来一次。
- Unity 里 C# 驱动的那条路（bridge 模式）播的还是旧剧本，没有这些标记；C# 如果要把带标记的文字显示在别处，得先去掉标记。

## 给动画截图

`chrome --screenshot --virtual-time-budget` 下 `requestAnimationFrame` 和 CSS 过渡几乎不走，截到的是动画刚开始的样子。有动画的页面用：

```
node WebUI/tools/shot.js "file:///…/WebUI/settings/index.html?v=0.7" out.png 3500
node WebUI/tools/shot.js "<url>" out.png 2500 "e,ArrowDown,ArrowLeft,Enter@300"   # 载入后按这几个键，每次隔 300ms
node WebUI/tools/shot.js "<url>" out.png 2500 "drag:960:403:960:360@900"          # 鼠标从 (960,403) 拖到 (960,360)
```

它等的是真实时间，并且会把页面的报错打出来。动作可以混着写（按键名和 `drag:x1:y1:x2:y2` 用逗号隔开）。

设置页里调数值的三种拖法（纸签、表盘、数字）各自的抓手是 `#bag-grip`、`#dial-hit`、`#big-hit` 和每一行的 `.vl`。纸签的抓手是网页按茶包的行程算出来的位置，3D 茶包的模型或行程改了要跟着改 `settings.js` 里的 `BAG_TRAVEL_M` / `TAG_ABOVE_BAG_M`。

## 约定

- 所有文本文件用 UTF-8、不带 BOM。之前有工具按 GBK 读写，把 `WebUiServer.cs` 的中文注释和代码一起弄坏过。
- 网页分两种运行模式：浏览器里是 standalone（`engine.js` 算分支和向量），接进 Unity 是 bridge（C# 驱动，网页只显示）。新剧本的规则目前只在 standalone 里实现了，Unity 里播的还是旧剧本资产。
- 四套界面主题的 id 和底色与 C# 的 `ChapterTransition.WashFor()` 各存一份，改一边必须改另一边。
