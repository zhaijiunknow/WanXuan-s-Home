# 项目备忘

Unity 6000.1.17f1 视觉小说《谁的家》。界面是 `WebUI/` 下的网页，由 UnityWebBrowser 嵌进 Unity。

## 文档在哪

- `UI_DESIGN.md`：前端重设计方案和进度。
- `WebUI/README.md`：前端的详细设计说明。**部分内容没有同步。**

## 改了剧本之后

```
node WebUI/tools/build-story.js    # 完整剧本.txt → WebUI/story.js 和 story.sample.js
node WebUI/tools/sim-story.js      # 批量试走：典型路线到预期结局、随机路线都能结束、每一步都走得到
```

两条都必须成功。`story.js` 是生成物，不要手改。

选项的写法有一条硬规矩：同一个节点里的选项要么全是说出口的话（整条在一对引号里），要么全是行动（整条没有引号，要说的话写成转述，原话放在分支正文里）。混着写 `build-story.js` 会报错。编译出来的选择步上有 `say`（true = 这一组是话），给界面用。

Unity 菜单「WanXuan > 导出 Web 剧本」导出的是旧格式，会覆盖 `story.js`，不要用。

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
  - 鼠标移动用 `unity-cli tool call input_mouse`。它的点击不可靠（按下和松开常落在同一帧，游戏的 `wasPressedThisFrame` 读不到）；要测"点了某件东西"，用 `WebUiBridge.Instance.Post("desk.click", "{\"item\":\"cup\"}")` 直接发消息。在 `editor eval` 里用 `InputSystem.QueueStateEvent` 只改得到编辑器那一侧的输入状态，游戏的 `Update` 读不到。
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

游戏的入口是 `Assets/Scenes/TitleDesk.unity`（Build Settings 第一个）：斜俯视客厅矮桌，桌上的东西就是菜单项。能点的东西收在一小块范围里；每件是干什么的写在它上方，标题《谁的家》写在笔记本封面上（都是 3D 里的 TextMeshPro 文字，字体是 `Assets/Fonts/ChillRoundF SDF.asset`）。

| 物件 | 上方的字 | 作用 |
|---|---|---|
| 铅笔 | 开始 | 点它拿起来：笔跟着光标走，笔尖点在光标处。点空白处放下 |
| 笔记本 | （封面压着「YUI的家」） | 在画面正中，平时合着。拿着笔把光标移上去，封面和八张内页一张接一张翻开；移开就合上 |
| 笔记本右页 | 从第一天开始 | 翻开后点它 = 从头开始 |
| 笔记本左页 | 存档 | 一页两个手动存档：游戏内截图 + 标注（第几个、哪一场、时间）。点哪个就从哪个接着读 |
| 卷起的页角 / 滚轮 | | 哪一页能翻，它的外下角就卷着；点它，这一页翻过去。右页的角 = 更早的存档，左页的角 = 翻回来。一共最多 5 页 |
| 茶杯 | 设置 | 打开设置 |
| 橡皮 | 离开 | 退出，要连点两次 |

手动存档：游戏页的「存档」按钮发 `save.request`，`SaveSlotChannel.cs` 截图并记进 `SaveSlotStore.cs`（最多 10 个，满了挤掉最旧的；存在 `persistentDataPath/saves/`）。点存档读档时 `DeskMenu` 先把续玩点交给 `StorySaveStore.PendingResumeStepId`，网页再发 `menu.start`。原来那个"读到哪自动记到哪"的单个存档还在，但主菜单已经不用它了。

桌上另有三件**不是菜单项的小玩意**（头上没有字，点了只是有反应，思路是《炉石传说》棋盘四角能点的东西）：

| 物件 | 在哪 | 点了之后 |
|---|---|---|
| 不倒翁 | 笔记本上方 | 往点的反方向倒，晃着立回来；连点越转越快，转慢了自己转回正面。光标移上去会点一下头 |
| 十日元硬币 | 笔记本下方 | 弹到空中翻几圈，落下转着停住，哪面朝上随机 |
| 印章 + 印泥 + 便签本 | 左上角 | 印章跳去蘸印泥、在便签上盖一个「家」。蘸一次盖三个，越盖越淡；盖满六个，那张便签被抽走 |

- 每件是一个继承 `DeskToy` 的组件（`ToyDaruma` / `ToyCoin` / `ToyStamp`），挂在 DeskMenu 下名字以 `toy_` 开头的物体上，由 `DeskLayoutBuilder.BuildToys` 摆。它们不经过网页：`DeskMenu.SensePointer` 在光标没指着菜单项时问它们谁被指着（`Hit`）、点了调 `Poke`。加新的照着这三个写。
- 声音是 `DeskSounds.cs` 开始时现算的（工程里没有音效素材），音量跟设置里的「音效」走。
- 摆的时候避开两处：翻书时书页扫过的范围，和设置页圆窗的视野（茶杯周围约 15 厘米）。
- 浏览器预览（`WebUI/desk/index.html`）里它们只是替身图上的画，点不了。

**画风是三渲二**（只有 TitleDesk；MainRoom 还是原来的写实光照）。三样东西，都由 `Assets/Scripts/Editor/DeskToonStyle.cs` 在重摆桌面时设好：

- **材质** `WanXuan/Toon`（`Assets/Shaders/WanXuanToon.shader`）：只有亮面和暗面两档。亮面就是材质自己的颜色，不受灯的颜色和强度影响，所以**调色板写什么颜色画面上就是什么颜色**。小物件的颜色在 `build-props.mjs` 的 `mat('名字', 0x颜色)` 里；矮桌的颜色是 `DeskToonStyle.TableColor`；素材包的东西（房间、铅笔）用的是 `Assets/Materials/Toon/Toon_*.mat`，带原来那张色板贴图。属性名沿用 URP Lit 的，`material.color` / `mainTexture` 照常用。
- **光**：只有一盏方向光 `DeskKeyLight`（在场景的根上），方向是 `DeskToonStyle.KeyLightDirection`。房间原来的灯在这个场景里都关了，房间的模型也不投影子。Toon 不认别的灯，加点光源没有用。
- **描边**：整屏后处理 `WanXuanOutline.shader`，挂在单独的渲染器 `Assets/Settings/Desk_Renderer.asset` 上，只有用这份渲染器的相机才有（TitleDesk 的主相机、导出替身图的相机）。线的颜色和粗细是 `DeskToonStyle` 里的常量，改了要重摆桌面才生效。

做这个场景的模型时要注意：

- 贴在别的面上的薄东西（照片、书签带、纸面上的线）只做朝上的那一个面，不要做成有厚度的盒子。不到一个像素宽的侧面会让影子和轮廓出毛病。
- 主相机的远裁面故意压到 2.5 米（`DeskMenu.ViewReach`）：影子贴图的精度是摊在这段距离上的，放远了小东西没有影子、大东西的影子是锯齿。
- 3D 文字是透明物体，画在描边之后，不会被描边。

**摆放由 `Assets/Scripts/Editor/DeskLayoutBuilder.cs` 定**（菜单 WanXuan > 重摆桌面主菜单）：物件的位置、机位、文字、笔记本的搭法都是那个文件里的常量。要调就改常量再跑一遍菜单，它会重建笔记本和文字、保存场景、重新导出替身图。不要在场景里手拖 —— 下次跑菜单会被盖掉。

3D 里的文字（TextMeshPro）一律放在一个普通空物体下面，位置和朝向设在那个空物体上。直接设在带 TextMeshPro 的物体上，保存场景后位置会丢（它用的是 RectTransform），重新打开场景字就全跑到父物体的原点去了。

笔记本是三个模型拼的（`book_back` / `book_cover` / `book_leaf`），封面和每张内页各有一个在书脊上的转轴（`ledger/Flip0..8`），翻开就是绕转轴转 180 度（`DeskMenu.UpdateBook`）。注意 Unity 导入 OBJ 时会把 x 取反，`build-props.mjs` 里这三个模型的 x 是按"取反之后才对"写的。

内页翻的时候会弯：每张 `leaf`（包括翻存档页的 `Turner/leaf`）上挂着 `PaperSheet.cs`，它只看自己的转轴转到哪、转得多快，每帧改网格的顶点（转得快纸梢就落在后面，悬空时往下垂，不会弯进下面那沓纸里）。封面是硬板，不弯。动 `book_leaf` 时要守住三条，否则纸一弯就出毛病：

- 它是一张网格（沿宽度 20 段、沿深度 15 行），纸面上的横线、竖线必须压在格线上、折点和网格对齐。画在格子中间的线，纸弯起来会一截一截陷进纸面里。
- 只有正反两个面，没有四周的窄边。半毫米的窄边不到一个像素宽，纸一动就是一串闪烁的点。
- `book_leaf.obj` 的导入设置要开着 Read/Write（写在它的 .meta 里），否则 `PaperSheet` 读不到顶点，会报一条警告然后不弯。

翻页的按钮是卷起的页角（`PageCorner.cs`，挂在 `OpenContent/Older` 和 `Newer` 上）：网格是脚本算出来的，不是模型，不存进场景；被指着时卷得更高，翻页的那张纸在半空时两个角都收起来。页角不投影子（影子太小，落在纸上像污渍）。`page_arrow` 这个模型（原来的三角箭头）已经没有场景在用。

要测翻页而手头存档不够两页：Play 模式下把 `SaveSlotStore.All` 强转成 `List<SaveSlot>` 往里加几个，再调 `DeskMenu.ShowSavePage`。只要不调 `SaveSlotStore.Add` 就不会写盘，停止播放后就没了。

全部翻过去之后还要等 `DeskMenu.SettleTime`（纸梢贴平）才显示左右页上的东西、才能点。

要看翻页的中间帧：Play 模式下把 `Time.timeScale` 调到 0.05 再截图。光标悬停用 `input_mouse` 不稳（真实鼠标一动就把它盖掉），可以用反射把 `DeskMenu` 的 `mainCamera` 设成 null（它就不再自己判断光标指着什么）、再把 `held` 设成 `pencil`、`hovered` 设成 `ledgerRight`，书会照正常逻辑翻开。

谁做什么：

- `Assets/Scripts/UI/DeskMenu.cs`（挂在场景的 DeskMenu 物体上）：看光标指着、点了哪件东西，发 `desk.hover` / `desk.click` 给网页；收 `desk.mode` 和 `settings.dip`，把东西抬起来、挪相机、挪茶包、换茶色。
- `WebUI/desk/`（这个场景的网页）：只剩右下角一张在必要时贴出来的便签（比如写着"先拿起笔"）；菜单逻辑在 `desk.js`，发 `menu.start` / `menu.continue` / `menu.quit`，由 `WebSceneFlow` 换场景。游戏里点「主菜单」回到的也是 TitleDesk。
- `WebUI/settings/`：设置页，嵌在 desk 那一页里，点茶杯打开。一杯茶是一项设置，茶包浸得越深数值越大；四页（音乐、文字、视频、人设）各一种茶。布局、操作、每一项的说明在 `settings.js` 的文件头。单独打开 `settings/index.html` 可以只看设置页。

设置页里两段要网页和 Unity 配合的动画（消息见 `settings.js` 和 `DeskMenu.cs` 的文件头）：

- **换页**：`settings.dip` 带上 `dir`，`DeskMenu.SwapBag` 让旧茶包先提出杯口、再横着滑出圆窗，换了纸签颜色的新茶包从另一边滑到杯口上方、再落进去（先提后移，否则会从杯壁穿过去）。浏览器预览里是替身图做同样的动作（`settings.js` 的 `swapBag`）。
- **应用**：网页把圆窗放大到全屏（`#flat` 上的遮罩，`drink()`）并发 `settings.drink`；`DeskMenu.Drink` 把茶杯端到镜头前喝一口再放回，发 `settings.drank`；网页收到后关掉设置页，相机平滑退回主菜单机位。网页等不到 `settings.drank` 时 6 秒后自己收场。
- 茶托是单独的模型（`yunomi_saucer`），端起来的只有杯子。

设置页打开时网页铺满全屏、正中留一个透明圆窗，`DeskMenu` 把主相机挪到茶杯跟前并换一个偏心的投影，让茶杯正好落在圆窗里。**不要改成"另起一台小视口的相机"**：试过，URP 下第二台相机画在网页那层之后，会盖住圆窗四周的界面。

浏览器里直接打开 `WebUI/desk/index.html` 也能点（`?save=1` 假装有存档）：桌面和圆窗里的 3D 用 `WebUI/settings/preview/` 下导出的图顶替。动了机位、茶杯或茶包的模型、桌上东西的摆放之后，要在 Unity 里重新导出：打开 TitleDesk，菜单 **WanXuan > 导出桌面菜单的网页替身**（`DeskPreviewExporter.cs`）。

**游戏里的设置也是这一页**（MainRoom）。主菜单那张桌子就是客厅的矮桌，所以茶杯在同一个位置、镜头用同一个机位：

- 场景根上的 `CupSettings`：茶杯、茶托、茶汤、茶包，加一个只管设置的 `DeskMenu`（`settingsOnly`：不看光标、没有菜单）。由 `Assets/Scripts/Editor/RoomCupBuilder.cs` 摆（菜单 WanXuan > 在游戏房间里摆茶杯，要先打开 MainRoom）。
- 游戏页（`WebUI/index.html`）嵌着 `settings/`，对话纸条上的「设置」索引贴调 `app.js` 的 `openSettings()`：发 `desk.mode { mode: settings }`，镜头从游戏机位推到茶杯跟前，画立绘的 Live2D Camera 先关掉；关上设置再退回来、立绘回来。开着的时候剧情停着（不推进、选项计时暂停、自动和快进关掉）。
- 房间是写实光照，浅色的东西会曝白，所以这套茶具用三渲二材质，并且开了 `WanXuan/Toon` 的两个开关：`_ReceiveShadows = 0`、`_LightOverride`（明暗分界用主菜单那盏光的方向）。
- 矮桌上素材包自带的餐垫、烟灰缸、香烟、打火机、烟盒是**关掉**的（`SetActive(false)`），不是删掉。

⚠ **MainRoom 里的房间是一整个预制体实例（`World`，一万个物体），桌上的小物件是它里面的子物体，不是各自独立的预制体。** 不要对它们用 `PrefabUtility.GetNearestPrefabInstanceRoot` / `GetOutermostPrefabInstanceRoot` 再删 —— 拿到的是 `World`，会把整间房间删掉（出过一次，靠 git 里的场景把 `World` 那一段补回来的）。要去掉房间里的东西就 `SetActive(false)`。编辑器脚本里凡是要删场景物体的，先只打印会删哪些，看过再真删，删完保存之前核对物体总数。

还没做的：

- 旧暂停菜单（`WebUI/animus/`）的代码还在页面里，但已经没有入口了（Esc 现在打开的是记录页）。可以整套删掉，还没删。
- 结局卡还是旧样式（`style.css` 的 `#ending-*`），没有改成纸的那一套。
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
- 平躺的 `teabag`、摊开的旧账簿 `ledger` 和单张书页 `ledger_page` 这三个模型现在没有场景在用。

## 游戏进行中的界面（纸的那一套）

样式在 `WebUI/paper.css`，逻辑在 `WebUI/app.js`。和桌面主菜单是一套东西：深棕色的线、硬边的影子。

| 部分 | 元素 | 说明 |
|---|---|---|
| 对话 | `#dialogue-layer` | 一条从笔记本上撕下来的纸。谁在说写在页边线左边：YUI 墨色加粗带下划线，「我」和旁白是铅笔灰（`speakerClass`） |
| 索引贴 | `#tabs` | 自动、快进、回看、记录、设置、收起。动作写在 `data-action` 上，由 `runAction` 分发 |
| 场景条、日历 | `#place` `#calendar` | 来自剧本的场景标题（marker 步的 `markerTitle` / `when` / `day`）。`when` 是 `build-story.js` 从【场景】那行取的 |
| 选项 | `#choice-layer` | 便签。整组是话就用「」粗体，是行动就用铅笔灰；只在标点处换行（`choiceLines`）。选定后红圈、其余擦掉，停 0.64 秒再往下走 |
| 沉默计时 | `.choice-tail` | 日历旁一张小纸片上她的尾巴尖，快到时间时停住。不出现数字 |
| 回看 | `#log` | 走过的台词、换场、选择（`state.log`，最多 400 条）。滚轮往上或按 L 打开。只存在内存里，读档后从头记 |
| 记录 | `#book` | 翻开的笔记本：右页「现在」和「记下来」，左页存档（一页两条，回到这里 / 擦掉），「合上本子，回到桌面」。Esc 打开 |

- 回看和记录同一时间只开一页（`state.overlay`），开着时剧情停着。
- 记录页和 C# 的往来在 `SaveSlotChannel.cs` 的文件头：`save.peek`（翻开前先截图）、`save.request`、`save.list`、`save.delete`、`save.load`。读档不换场景，C# 回一条 `story.start`，网页从那一步接着走。存档截图经 `WebUiServer` 挂在 `/saves/` 下。
- 开发用的开关（主题、背景、参考层、HUD、主菜单）只在地址带 `?hud=1` 或按 D 时出现。
- 浏览器里评审：`?goto=N2-4` 看选项，`?save=1` 假装有五条存档。
- 撕出来的边只能用 `filter: drop-shadow`（`.cut`），它只加在不会变的那层底上，字在外面，否则打字机每出一个字整条纸都要重画。

## 文字特效

`WebUI/fx-text.js`（样式 `fx-text.css`，脚本会自己挂上）。任何文字里都能写 `{效果|文字}`，例如 `{红+抖|出去。}`；效果清单和可交互文字（`注`、`触`）的写法见文件头。

- 剧本里直接写在对白、旁白、选项里。写错的标记 `build-story.js` 会报行号。
- 游戏页的对话、选项、结局卡已经接上；主菜单和旧设置页没有接。新页面要用就引入 `fx-text.js`，用 `FxText.set(元素, 文字)`。
- 打字机用 `FxText.typer`：只往后补字、不重画，否则已经在动的字每打一个字就重来一次。
- C# 如果要把带标记的文字显示在别处（比如存档的标注），得先去掉标记。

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
- 剧情由**网页**来走，浏览器里和 Unity 里都是（`app.js` + `engine.js`：分支、向量、犹豫判定）。在 Unity 的 MainRoom 里，`WebStoryDriver.cs` 收到游戏页的 `ready` 后回 `story.start { stepId, engine }`，网页每走一步报一次 `story.at { stepId, title, expression, engine }`：C# 据此换 YUI 的表情（`hidden` = 她不在场，立绘藏起来；对照表在 `WebStoryDriver.ExpressionFor`）、存档时记下位置和引擎状态。`GameManager.webDrivesStory` 开着时 C# 不播旧的 `StoryAsset`；旧的 C# 驱动那条路（`StoryManager`、bridge 模式）还在，但已经不走了。
- MainRoom 里的立绘是 `CharacterRoot/yui-sister`（Layer 6，由 Live2D Camera 画；名字改不了，Cubism 会把它改回模型名，所以代码里按组件找它，不按名字）。取景是膝上半身：高度约为 Live2D Camera 视野的 1.55 倍，头顶离画面上沿 4%。
- 四套界面主题的 id 和底色与 C# 的 `ChapterTransition.WashFor()` 各存一份，改一边必须改另一边。

## 草稿预览和日报界面

- 预览草稿：`node WebUI/tools/build-story.js --draft <草稿.txt>` 生成 `WebUI/story.draft.js`（已被 git 忽略），浏览器打开 `WebUI/index.html?story=draft`。草稿可以没有结局，走到头是一张「草稿到此为止」。
- 日报：剧本里写 `【日报】` … `【日报结束】`，中间一行一条「栏目｜标题｜正文」，第一条是头条。它挂在后面第一句台词上，剧情走到那一句，对话纸条上的「日报」索引贴亮一个红点；点它（或按 N）打开一整张报纸，左右键翻旧的。没有日报的剧本里这张索引贴不出现。实现在 `app.js` 的 `openPaper` / `renderPaper`，样式在 `paper.css` 的 `#paper`。
