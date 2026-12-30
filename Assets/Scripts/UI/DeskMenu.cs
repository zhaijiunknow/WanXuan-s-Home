using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.InputSystem;

/// <summary>
/// 桌面主菜单（TitleDesk 场景）。挂在场景里的 DeskMenu 物体上，桌上的物件都是它的子物体。
///
/// 分工：**菜单的逻辑在网页里**（WebUI/desk/desk.js：拿没拿笔、点了什么该干什么、
/// 什么时候开始游戏），和旧主菜单一样由网页发 menu.start / menu.continue / menu.quit，
/// WebSceneFlow 负责换场景。这个组件只做网页做不了的两件事：
///
///   1. 当鼠标的"眼睛"：光标指着桌上哪件东西、点了哪件，告诉网页
///        发  desk.hover { item }    item 为空 = 没指着任何东西
///        发  desk.click { item }
///      item 是 cup / pencil / eraser / ledgerLeft / ledgerRight 之一。
///      笔记本平时合着（只有 ledgerRight）；拿着笔把光标移到它上面，它一页一页翻开。
///      翻开之后右页是新游戏（ledgerRight）；左页是手动存档（SaveSlotStore），一页两个，
///      指着哪个就是 save0 / save1（没有存档的地方是 ledgerLeft）。点存档时这里先把续玩点交给
///      StorySaveStore，网页再发 menu.start。翻页（点卷起的页角或滚轮）是这里自己做的，不经过网页：
///      翻的就是卷着角的那一页 —— 右页的角 pageOlder 把右页翻到左边（更早的存档），左页的角 pageNewer 翻回来。
///      拿着笔时笔跟着光标走、笔尖指着光标；这时点空白处 = 把笔放下（当作点了 pencil 发出去）。
///
///      桌上还有几件不是菜单项的小玩意（DeskToy：不倒翁、硬币、印章），点了只是有反应。
///      它们不经过网页：光标没指着菜单上的东西时，这里直接问它们谁被指着、谁被点了。
///
///   2. 照网页说的摆 3D：
///        收  desk.mode { mode, held }   mode = desk / settings / leaving；held = 手里拿着什么（pencil 或空）
///        收  settings.dip { page, key, value, dir }   设置页里茶包浸多深（0~1）、是哪一页的茶。
///                                    换页时旧茶包先提出杯口再横着滑出圆窗，换了纸签颜色的新茶包从另一边滑进来、落回杯里；
///                                    dir = 1 往后翻（旧的往左出、新的从右进），-1 往前翻
///        收  settings.drink          点了「应用」：等网页把圆窗放大到全屏，把茶端起来喝一口，再放回去
///        发  settings.drank          喝完了，网页可以关掉设置页了
///
/// **在游戏房间里（MainRoom）也用它，但只管设置**（settingsOnly）：矮桌上只有茶杯一套，没有菜单。
/// 那时它不看光标，只收 desk.mode / settings.*：游戏页点「设置」→ 发 desk.mode { mode: settings }
/// → 镜头从游戏的机位推到茶杯跟前，立绘先让开（offInSettings）；关上设置再退回来。
/// 由 Assets/Scripts/Editor/RoomCupBuilder.cs 摆进场景。
///
/// 设置页打开时（mode = settings），网页铺满全屏、正中留一个透明的圆窗。
/// 这时把主相机挪到茶杯跟前，并换一个偏心的投影，让茶杯正好落在圆窗所在的那块正方形里
/// （见 UpdateWindow）。关掉设置页再挪回来。
///
/// 为什么不另起一台只画那块区域的相机：试过，URP 下第二台相机画在网页那层界面**之后**，
/// 它的正方形画面会盖住圆窗四周的界面。只用一台相机就没有先后的问题。
/// 机位、茶包的行程、茶色这几个量同时被 DeskPreviewExporter 用来导出浏览器预览的替身图，
/// 所以都写成了这里的常量和静态方法 —— 两边用的是同一份。
/// </summary>
[DefaultExecutionOrder(50)]
public class DeskMenu : MonoBehaviour
{
    // ------------------------------------------------------------------
    // 圆窗相机、茶包、茶色：运行时和导出替身图共用
    // ------------------------------------------------------------------

    public const float WindowFieldOfView = 24f;
    public const float WindowPitch = 46f;
    public const float WindowYaw = 90f;
    public const float WindowDistance = 0.54f;

    /// <summary>圆窗相机盯着的点，相对茶杯底面中心。</summary>
    public static readonly Vector3 WindowTargetOffset = new Vector3(0.005f, 0.070f, 0f);

    /// <summary>茶包完全提起 / 完全浸没时的位置，相对茶杯底面中心。茶包挂在离镜头远的那一侧杯沿。</summary>
    public static readonly Vector3 BagLifted = new Vector3(0.019f, 0.090f, 0f);
    public static readonly Vector3 BagSunk = new Vector3(0.019f, 0.033f, 0f);

    /// <summary>设置页的四页，顺序和 WebUI/settings/settings.js 的 PAGES 一致。</summary>
    public static readonly string[] PageIds = { "sound", "text", "video", "portrait" };

    private static readonly Color[] TeaLight =
    {
        new Color(0.84f, 0.62f, 0.36f), new Color(0.82f, 0.83f, 0.50f),
        new Color(0.80f, 0.72f, 0.45f), new Color(0.87f, 0.70f, 0.745f)
    };

    private static readonly Color[] TeaDark =
    {
        new Color(0.36f, 0.13f, 0.06f), new Color(0.33f, 0.42f, 0.14f),
        new Color(0.30f, 0.17f, 0.07f), new Color(0.43f, 0.157f, 0.275f)
    };

    private static readonly Color[] TagColors =
    {
        new Color(0.79f, 0.31f, 0.24f), new Color(0.36f, 0.54f, 0.31f),
        new Color(0.79f, 0.60f, 0.24f), new Color(0.66f, 0.36f, 0.52f)
    };

    public static int PageIndex(string id)
    {
        var index = Array.IndexOf(PageIds, id);
        return index < 0 ? 0 : index;
    }

    public static Color TeaColor(int page, float value)
    {
        return Color.Lerp(TeaLight[page], TeaDark[page], Mathf.Clamp01(value));
    }

    public static Color TagColor(int page)
    {
        return TagColors[page];
    }

    public static Vector3 BagPosition(Vector3 cupPosition, float value)
    {
        return cupPosition + Vector3.Lerp(BagLifted, BagSunk, Mathf.Clamp01(value));
    }

    /// <summary>
    /// 这个场景的相机看多远（远裁面）。故意设得很近：URP 的影子只算到"管线设置的距离和远裁面里较小的那个"，
    /// 影子贴图的精度是摊在这段距离上的。管线里设的是 50 米（给 MainRoom 用），摊到桌面上一格有三四毫米，
    /// 铅笔和硬币根本没有影子，书的影子是锯齿。压到 2.5 米之后一格不到一毫米。画面里最远只看得到桌边的地板，够用。
    /// </summary>
    public const float ViewReach = 2.5f;

    public static void AimWindowCamera(Camera cam, Vector3 cupPosition)
    {
        cam.fieldOfView = WindowFieldOfView;
        cam.nearClipPlane = 0.02f;
        cam.farClipPlane = ViewReach;
        cam.transform.rotation = Quaternion.Euler(WindowPitch, WindowYaw, 0f);
        cam.transform.position = cupPosition + WindowTargetOffset - cam.transform.forward * WindowDistance;
    }

    /// <summary>
    /// 桌上能点的东西和它们各自占的范围（世界坐标的包围盒）。
    /// 账簿拆成左右两页：右页是空白页（开始），左页是有记录的那一页（继续）。
    /// </summary>
    public static List<KeyValuePair<string, Bounds>> ItemBounds(Transform root)
    {
        var result = new List<KeyValuePair<string, Bounds>>();

        AddItem(result, "cup", root.Find("yunomi_cup"), 0.012f);
        AddItem(result, "pencil", root.Find("pencil"), 0.012f);
        AddItem(result, "eraser", root.Find("eraser"), 0.012f);

        var ledger = root.Find("ledger");
        if (ledger != null && TryGetBounds(ledger, out var book))
        {
            // 合着的时候书只占书脊右边；翻开后的左页，是它沿书脊对称过去的那一块。
            var right = ledger.right;
            var mirrored = book.center - 2f * Vector3.Dot(book.center - ledger.position, right) * right;

            result.Add(new KeyValuePair<string, Bounds>("ledgerRight", book));
            result.Add(new KeyValuePair<string, Bounds>("ledgerLeft", new Bounds(mirrored, book.size)));
        }

        return result;
    }

    private static void AddItem(List<KeyValuePair<string, Bounds>> list, string id, Transform target, float padding)
    {
        if (target != null && TryGetBounds(target, out var bounds))
        {
            bounds.Expand(padding * 2f);
            list.Add(new KeyValuePair<string, Bounds>(id, bounds));
        }
    }

    /// <summary>一件东西占的范围。写在它上面的字（物件上方的标签、封面的标题）不算在内。</summary>
    private static bool TryGetBounds(Transform target, out Bounds bounds)
    {
        var found = false;
        bounds = default;

        foreach (var renderer in target.GetComponentsInChildren<Renderer>())
        {
            if (renderer.GetComponent<TMPro.TMP_Text>() != null) { continue; }

            if (found) { bounds.Encapsulate(renderer.bounds); }
            else { bounds = renderer.bounds; found = true; }
        }

        return found;
    }

    // ------------------------------------------------------------------
    // 运行时
    // ------------------------------------------------------------------

    private const float HoverLift = 0.007f;
    private const float HeldLift = 0.04f;

    /// <summary>网页的设计尺寸和圆窗的位置（WebUI/settings/settings.css 里的 #window）。</summary>
    private const float StageWidth = 1920f;
    private const float StageHeight = 1080f;
    private const float WindowCenterY = 520f;
    private const float WindowSize = 584f;

    private enum Mode { Desk, Settings, Leaving }

    private class Item
    {
        public string id;
        public Bounds bounds;
        public Transform target;

        /// <summary>细长、斜放的东西（铅笔）包围盒比它本身大得多，再按它自己的朝向精确判一次。</summary>
        public Renderer precise;
    }

    private class Prop
    {
        public Transform transform;
        public Vector3 restPosition;
        public Quaternion restRotation;
    }

    [Tooltip("只管设置：不看光标、没有菜单。游戏房间里用。")]
    [SerializeField] private bool settingsOnly;

    [Tooltip("设置页开着的时候要关掉的东西（游戏房间里画立绘的那台相机）。")]
    [SerializeField] private Behaviour[] offInSettings = new Behaviour[0];

    private readonly List<Item> items = new List<Item>();
    private DeskToy[] toys = new DeskToy[0];
    private DeskToy pointedToy;
    private readonly List<Prop> props = new List<Prop>();

    private Transform cup;
    private Transform teabag;
    private Transform pencil;
    private Vector3 cupRest;

    /// <summary>茶包横着挪多远才算出了圆窗（圆窗在茶包那个距离上半径大约 0.115 米）。</summary>
    private const float BagSideOut = 0.19f;

    /// <summary>换页时茶包横移的高度：在"完全提起"的位置上再高这么多，袋底离杯口约 2 厘米。</summary>
    private const float BagSwapClearance = 0.012f;

    // 笔记本翻开：封面和每张内页各用多久、相邻两张隔多久开始。
    private const float FlipDuration = 0.5f;
    private const float FlipStagger = 0.07f;

    /// <summary>全部翻过去之后再等这么久才算翻开了：最后一张纸的纸梢这时才贴平，左页上的东西不会从纸里戳出来。</summary>
    private const float SettleTime = 0.22f;
    private const float PageTurnDuration = 0.5f;

    private readonly List<Transform> bookFlips = new List<Transform>();     // 封面和内页的转轴，按翻开的先后
    private readonly List<Transform> labels = new List<Transform>();        // 物件上方的字
    private Transform openContent;
    private float bookOpen;       // 0 合着，1 完全翻开
    private float bookSettled;    // 完全翻开之后过了多久

    private bool BookIsOpen => bookSettled >= SettleTime;

    // 存档页
    private const int SlotsPerPage = 2;
    private Transform bookRoot;
    private Transform turner;
    private Transform slotsRoot;
    private Transform emptyNote;
    private PageCorner olderCorner;       // 右页的外下角：往更早的翻
    private PageCorner newerCorner;       // 左页的外下角：翻回来
    private bool turningPage;
    private TMPro.TMP_Text pageNumber;
    private int savePage;                 // 0 = 最近的两个
    private Coroutine pageTurn;
    private readonly Dictionary<string, Texture2D> pictures = new Dictionary<string, Texture2D>();

    // 铅笔：笔尖在哪、从笔尖到笔尾是哪个方向（都在铅笔自己的坐标里）
    private Vector3 pencilTip;
    private Vector3 pencilAxis = Vector3.up;

    private static bool OverBook(string item)
    {
        return item.StartsWith("ledger") || item.StartsWith("save") || item.StartsWith("page");
    }

    private Transform tea;
    private Vector3 teaRestPosition;
    private Vector3 teaRestScale;

    private Coroutine bagSwap;
    private Coroutine cameraBlend;
    private Coroutine drinkRoutine;
    private bool bagBusy;         // 茶包正在换页的过场里或被拿走了，别按数值去摆它
    private bool drinking;        // 正在喝茶：茶杯归喝茶的动画管
    private int targetPage;       // 换页过场结束后是哪一页（过场前半段 dipPage 还是旧的那一页）

    private Camera mainCamera;
    private bool cameraAtWindow;
    public bool ControlsCamera => cameraAtWindow || cameraBlend != null;
    private Vector3 deskCameraPosition;
    private Quaternion deskCameraRotation;
    private float deskFieldOfView;
    private float deskNear;
    private float deskFar;
    private Material teaMaterial;
    private Material tagMaterial;

    private WebUiBridge bridge;
    private Mode mode = Mode.Desk;
    private string hovered = string.Empty;
    private string held = string.Empty;
    private int dipPage;
    private float dipValue = 0.5f;

    private void Awake()
    {
        mainCamera = Camera.main;
        cup = transform.Find("yunomi_cup");
        teabag = transform.Find("Teabag");
        pencil = transform.Find("pencil");

        tea = transform.Find("yunomi_tea");
        if (cup != null && tea != null)
        {
            // 茶汤跟着茶杯走（悬停时茶杯会抬起一点，喝茶时整个端起来）。
            tea.SetParent(cup, true);
            teaRestPosition = tea.localPosition;
            teaRestScale = tea.localScale;
            var renderer = tea.GetComponentInChildren<Renderer>();
            if (renderer != null) { teaMaterial = renderer.material; }
        }

        if (cup != null) { cupRest = cup.position; }

        if (mainCamera != null)
        {
            deskCameraPosition = mainCamera.transform.position;
            deskCameraRotation = mainCamera.transform.rotation;
            deskFieldOfView = mainCamera.fieldOfView;
            deskNear = mainCamera.nearClipPlane;
            deskFar = mainCamera.farClipPlane;
        }

        if (teabag != null)
        {
            foreach (var material in teabag.GetComponentInChildren<Renderer>().materials)
            {
                if (material.name.StartsWith("teabag_tag")) { tagMaterial = material; }
            }

            teabag.gameObject.SetActive(false);
        }

        foreach (var pair in ItemBounds(transform))
        {
            var target = transform.Find(pair.Key.StartsWith("ledger") ? "ledger" : pair.Key == "cup" ? "yunomi_cup" : pair.Key);
            items.Add(new Item
            {
                id = pair.Key,
                bounds = pair.Value,
                target = target,
                precise = pair.Key == "pencil" && target != null ? target.GetComponentInChildren<Renderer>() : null
            });

            if (target != null && !props.Exists(p => p.transform == target))
            {
                props.Add(new Prop { transform = target, restPosition = target.position, restRotation = target.rotation });
            }
        }

        toys = GetComponentsInChildren<DeskToy>();

        // 笔记本的转轴（Flip0 是封面，后面是内页），和翻开之后才显示的东西。
        var book = transform.Find("ledger");
        if (book != null)
        {
            foreach (Transform child in book)
            {
                if (child.name.StartsWith("Flip")) { bookFlips.Add(child); }
            }
            bookFlips.Sort((a, b) => string.CompareOrdinal(a.name, b.name));

            bookRoot = book;
            turner = book.Find("Turner");
            openContent = book.Find("OpenContent");

            if (openContent != null)
            {
                slotsRoot = openContent.Find("Slots");
                emptyNote = openContent.Find("Empty");
                olderCorner = openContent.GetComponentsInChildren<PageCorner>(true).FirstOrDefault(corner => corner.name == "Older");
                newerCorner = openContent.GetComponentsInChildren<PageCorner>(true).FirstOrDefault(corner => corner.name == "Newer");
                var number = openContent.Find("PageNo");
                if (number != null) { pageNumber = number.GetComponentInChildren<TMPro.TMP_Text>(true); }

                ShowSavePage();
                openContent.gameObject.SetActive(false);
            }
        }

        if (pencil != null)
        {
            // 铅笔的长轴就是笔杆；模型里笔尖在长轴的负方向那一头。
            var body = pencil.GetComponentInChildren<Renderer>();
            var box = body.localBounds;
            var axis = box.size.x > box.size.y && box.size.x > box.size.z ? Vector3.right
                : box.size.y > box.size.z ? Vector3.up : Vector3.forward;
            var half = Vector3.Scale(axis, box.extents);

            pencilTip = pencil.InverseTransformPoint(body.transform.TransformPoint(box.center - half));
            pencilAxis = (pencil.InverseTransformPoint(body.transform.TransformPoint(box.center + half)) - pencilTip).normalized;
        }

        foreach (var prop in props)
        {
            var label = prop.transform.Find("Label");
            if (label != null) { labels.Add(label); }
        }

        ShowTea();
    }

    private void OnDestroy()
    {
        if (bridge != null) { bridge.MessageReceived -= HandleMessage; }

        foreach (var picture in pictures.Values) { if (picture != null) { Destroy(picture); } }
        if (teaMaterial != null) { Destroy(teaMaterial); }
        if (tagMaterial != null) { Destroy(tagMaterial); }
    }

    /// <summary>
    /// 主相机挪到茶杯跟前（打开设置页）或退回主菜单的机位（关上）。
    /// 打开是一下子切过去的 —— 那一刻网页正盖着整个画面，看不见。关上时画面是露着的，所以平滑地退回去。
    /// </summary>
    private void MoveCamera(bool toWindow)
    {
        if (mainCamera == null || cup == null || toWindow == cameraAtWindow) { return; }

        cameraAtWindow = toWindow;

        // 镜头停稳着的时候打开设置：现在的机位就是关上以后要回去的地方。
        // （正在退回来的半路上又打开的话，回去的地方不变。）
        if (toWindow && cameraBlend == null)
        {
            deskCameraPosition = mainCamera.transform.position;
            deskCameraRotation = mainCamera.transform.rotation;
            deskFieldOfView = mainCamera.fieldOfView;
            deskNear = mainCamera.nearClipPlane;
            deskFar = mainCamera.farClipPlane;
        }

        if (cameraBlend != null) { StopCoroutine(cameraBlend); cameraBlend = null; }

        if (toWindow)
        {
            // 立绘是另一台相机画的，不会跟着镜头走，所以镜头一动它就得先让开。
            foreach (var behaviour in offInSettings) { if (behaviour != null) { behaviour.enabled = false; } }

            ResetTea();
            cameraBlend = StartCoroutine(BlendCameraToWindow());
            return;
        }

        cameraBlend = StartCoroutine(BlendCameraToDesk());
    }

    /// <summary>
    /// 打开设置页：镜头从主菜单的机位推到茶杯跟前。
    /// 网页那边同时把平面界面从四周合拢到圆窗（settings.js 的 open），两边都是半秒左右。
    /// </summary>
    private IEnumerator BlendCameraToWindow()
    {
        var fromPosition = mainCamera.transform.position;
        var fromRotation = mainCamera.transform.rotation;
        var fromProjection = mainCamera.projectionMatrix;

        AimWindowCamera(mainCamera, cupRest);
        var toPosition = mainCamera.transform.position;
        var toRotation = mainCamera.transform.rotation;

        for (var time = 0f; time < 0.5f; time += Time.deltaTime)
        {
            var t = Mathf.SmoothStep(0f, 1f, time / 0.5f);
            var toProjection = WindowProjection();
            var projection = new Matrix4x4();
            for (var i = 0; i < 16; i++) { projection[i] = Mathf.Lerp(fromProjection[i], toProjection[i], t); }

            mainCamera.projectionMatrix = projection;
            mainCamera.transform.SetPositionAndRotation(Vector3.Lerp(fromPosition, toPosition, t), Quaternion.Slerp(fromRotation, toRotation, t));
            yield return null;
        }

        mainCamera.transform.SetPositionAndRotation(toPosition, toRotation);
        cameraBlend = null;
    }

    private IEnumerator BlendCameraToDesk()
    {
        var fromPosition = mainCamera.transform.position;
        var fromRotation = mainCamera.transform.rotation;
        var fromProjection = mainCamera.projectionMatrix;

        mainCamera.fieldOfView = deskFieldOfView;
        mainCamera.nearClipPlane = deskNear;
        mainCamera.farClipPlane = deskFar;
        mainCamera.ResetProjectionMatrix();
        var toProjection = mainCamera.projectionMatrix;

        for (var time = 0f; time < 0.65f; time += Time.deltaTime)
        {
            var t = Mathf.SmoothStep(0f, 1f, time / 0.65f);
            var projection = new Matrix4x4();
            for (var i = 0; i < 16; i++) { projection[i] = Mathf.Lerp(fromProjection[i], toProjection[i], t); }

            mainCamera.projectionMatrix = projection;
            mainCamera.transform.SetPositionAndRotation(
                Vector3.Lerp(fromPosition, deskCameraPosition, t),
                Quaternion.Slerp(fromRotation, deskCameraRotation, t));
            yield return null;
        }

        mainCamera.transform.SetPositionAndRotation(deskCameraPosition, deskCameraRotation);
        mainCamera.ResetProjectionMatrix();
        ResetTea();          // 喝掉的那一口，退远了再悄悄满上
        foreach (var behaviour in offInSettings) { if (behaviour != null) { behaviour.enabled = true; } }      // 镜头回到原位了，立绘回来
        cameraBlend = null;
    }

    private void ResetTea()
    {
        if (tea == null) { return; }
        tea.localPosition = teaRestPosition;
        tea.localScale = teaRestScale;
    }

    /// <summary>
    /// 换页：旧茶包先提出杯口，横着滑出圆窗；换上新一页的纸签和茶色，
    /// 新茶包从另一边滑到杯口上方，再落到这一项的深度。
    /// 必须先提起来再横移 —— 茶包平时浸在杯子里，直接横着走会从杯壁穿过去。
    /// dir = 1 往后翻：旧的往左出、新的从右进；-1 反过来。
    /// </summary>
    private IEnumerator SwapBag(int page, int dir)
    {
        bagBusy = true;

        var side = (mainCamera != null ? mainCamera.transform.right : Vector3.back) * BagSideOut;
        var above = BagPosition(cupRest, 0f) + Vector3.up * BagSwapClearance;     // 杯口上方，横移时走的高度
        var start = teabag.position;

        // 1. 提出杯口。浸得越深提得越久；本来就在杯口上方的话这一步几乎不花时间。
        var liftTime = 0.22f * Mathf.Clamp01((above.y - start.y) / (BagLifted.y - BagSunk.y));
        for (var time = 0f; time < liftTime; time += Time.deltaTime)
        {
            teabag.position = Vector3.Lerp(start, above, Mathf.SmoothStep(0f, 1f, time / liftTime));
            yield return null;
        }

        // 2. 横着滑出圆窗。
        for (var time = 0f; time < 0.2f; time += Time.deltaTime)
        {
            var t = time / 0.2f;
            teabag.position = above - side * (dir * t * t);
            yield return null;
        }

        dipPage = page;
        ShowTea();

        // 3. 新茶包从另一边滑到杯口上方。
        for (var time = 0f; time < 0.26f; time += Time.deltaTime)
        {
            var t = 1f - time / 0.26f;
            teabag.position = above + side * (dir * t * t);
            yield return null;
        }

        // 4. 落到这一项的深度。（落的过程中数值可能还在变，所以每帧重新取目标。）
        var dropTime = 0.1f + 0.2f * dipValue;
        for (var time = 0f; time < dropTime; time += Time.deltaTime)
        {
            teabag.position = Vector3.Lerp(above, BagPosition(cupRest, dipValue), Mathf.SmoothStep(0f, 1f, time / dropTime));
            yield return null;
        }

        bagBusy = false;
        bagSwap = null;
    }

    /// <summary>
    /// 点了「应用」：把茶端起来喝一口。
    /// 网页这时正在把圆窗放大到全屏，先等它一下；喝完告诉网页（settings.drank），由它关掉设置页。
    /// </summary>
    private IEnumerator Drink()
    {
        drinking = true;
        bagBusy = true;

        if (bagSwap != null)
        {
            StopCoroutine(bagSwap);
            bagSwap = null;
            dipPage = targetPage;
            ShowTea();
        }

        yield return new WaitForSeconds(0.4f);

        var eye = mainCamera.transform;
        var restPosition = cup.position;
        var restRotation = cup.rotation;
        var lifted = Quaternion.AngleAxis(-16f, eye.right) * restRotation;     // 端起来时杯口稍微朝自己这边歪
        var tipped = Quaternion.AngleAxis(-58f, eye.right) * restRotation;     // 喝的时候杯口对着自己
        var raised = eye.position + eye.forward * 0.27f - eye.up * 0.045f;
        var bagStart = teabag != null ? teabag.position : Vector3.zero;

        // 1. 茶包提走，杯子端到眼前。
        for (var time = 0f; time < 0.6f; time += Time.deltaTime)
        {
            var t = Mathf.SmoothStep(0f, 1f, time / 0.6f);
            cup.SetPositionAndRotation(Vector3.Lerp(restPosition, raised, t), Quaternion.Slerp(restRotation, lifted, t));
            if (teabag != null) { teabag.position = bagStart + Vector3.up * (0.35f * Mathf.Clamp01(time / 0.3f)); }
            yield return null;
        }

        if (teabag != null) { teabag.gameObject.SetActive(false); }

        // 2. 倒过来喝一口。茶面不降 —— 只是抿一口。
        for (var time = 0f; time < 0.85f; time += Time.deltaTime)
        {
            var tilt = Mathf.SmoothStep(0f, 1f, time / 0.35f);

            cup.rotation = Quaternion.Slerp(lifted, tipped, tilt);
            yield return null;
        }

        // 3. 放回茶托上。
        for (var time = 0f; time < 0.55f; time += Time.deltaTime)
        {
            var t = Mathf.SmoothStep(0f, 1f, time / 0.55f);
            cup.SetPositionAndRotation(Vector3.Lerp(raised, restPosition, t), Quaternion.Slerp(tipped, restRotation, t));
            yield return null;
        }

        cup.SetPositionAndRotation(restPosition, restRotation);
        yield return new WaitForSeconds(0.15f);

        drinking = false;
        bagBusy = false;
        drinkRoutine = null;

        if (bridge != null) { bridge.Post("settings.drank", "{}"); }
    }

    private void Update()
    {
        EnsureSubscribed();

        if (mode == Mode.Desk && !settingsOnly) { SensePointer(); } else { PointAtToy(null); }

        MoveProps();
        UpdateBook();

        if (mode == Mode.Settings) { UpdateWindow(); }
    }

    private void EnsureSubscribed()
    {
        var current = WebUiBridge.Instance;
        if (current == bridge) { return; }

        if (bridge != null) { bridge.MessageReceived -= HandleMessage; }

        bridge = current;
        hovered = string.Empty;

        if (bridge != null) { bridge.MessageReceived += HandleMessage; }
    }

    /// <summary>光标指着桌上哪件东西。只在它变了的时候才告诉网页。</summary>
    private void SensePointer()
    {
        if (mainCamera == null || Mouse.current == null || bridge == null) { return; }

        var position = Mouse.current.position.ReadValue();
        var over = string.Empty;
        DeskToy toy = null;

        if (position.x >= 0f && position.y >= 0f && position.x <= Screen.width && position.y <= Screen.height)
        {
            var ray = mainCamera.ScreenPointToRay(position);
            var nearest = float.MaxValue;

            foreach (var item in items)
            {
                // 书合着的时候没有左页。一旦开始翻就算有了 —— 否则翻到一半把光标移到左边，书会以为光标离开了而合上。
                if (item.id == "ledgerLeft" && bookOpen <= 0.001f) { continue; }
                if (item.id == "pencil" && held == "pencil") { continue; }      // 笔在手里，桌上那个位置是空的

                if (item.bounds.IntersectRay(ray, out var distance) && distance < nearest && HitsPrecisely(item, ray))
                {
                    nearest = distance;
                    over = item.id;
                }
            }

            // 没指着菜单上的东西，才轮到桌上的小玩意。
            if (over.Length == 0)
            {
                foreach (var candidate in toys)
                {
                    if (candidate != null && candidate.isActiveAndEnabled && candidate.Hit(ray, out var distance) && distance < nearest)
                    {
                        nearest = distance;
                        toy = candidate;
                    }
                }
            }
        }

        PointAtToy(toy);

        if (OverBook(over) && bookOpen > 0.001f) { over = BookPart(over, position); }

        if (over != hovered)
        {
            hovered = over;
            bridge.Post("desk.hover", JsonUtility.ToJson(new ItemPayload { item = over }));
        }

        if (OverBook(over) && BookIsOpen)
        {
            var scroll = Mouse.current.scroll.ReadValue().y;
            if (scroll < -0.01f) { TurnPage(1); } else if (scroll > 0.01f) { TurnPage(-1); }
        }

        if (!Mouse.current.leftButton.wasPressedThisFrame) { return; }

        // 点了小玩意：它自己有反应，和菜单无关（手里的笔也不放下）。
        if (over.Length == 0 && toy != null)
        {
            toy.Poke(mainCamera.ScreenPointToRay(position));
            return;
        }

        // 拿着笔点空白处：把笔放下。
        if (over.Length == 0)
        {
            if (held == "pencil") { bridge.Post("desk.click", JsonUtility.ToJson(new ItemPayload { item = "pencil" })); }
            return;
        }

        // 拿着笔点笔记本：要等它翻开了才算数，翻到一半时点的不知道是哪一页。
        if (OverBook(over) && held == "pencil" && !BookIsOpen) { return; }

        if (over == "pageOlder") { TurnPage(1); return; }
        if (over == "pageNewer") { TurnPage(-1); return; }

        // 从哪里开始读，交给 StorySaveStore：点存档就是那个存档的位置，点右页（新游戏）就清掉。
        if (held == "pencil" && over.StartsWith("save"))
        {
            var index = savePage * SlotsPerPage + (over == "save0" ? 0 : 1);
            if (index < SaveSlotStore.All.Count)
            {
                StorySaveStore.PendingResumeStepId = SaveSlotStore.All[index].stepId;
                WebStoryDriver.PendingEngine = SaveSlotStore.All[index].engine;
            }
        }
        else if (over == "ledgerRight")
        {
            StorySaveStore.PendingResumeStepId = null;
            WebStoryDriver.PendingEngine = null;
        }

        bridge.Post("desk.click", JsonUtility.ToJson(new ItemPayload { item = over }));
    }

    private void PointAtToy(DeskToy toy)
    {
        if (toy == pointedToy) { return; }

        if (pointedToy != null) { pointedToy.Pointed = false; }
        pointedToy = toy;
        if (pointedToy != null) { pointedToy.Pointed = true; }
    }

    /// <summary>光标在翻开的笔记本上的哪一块：右页、卷起的页角、左页的上一个或下一个存档。</summary>
    private string BookPart(string fallback, Vector2 screenPosition)
    {
        var plane = new Plane(Vector3.up, bookRoot.position + Vector3.up * 0.011f);
        var ray = mainCamera.ScreenPointToRay(screenPosition);
        if (!plane.Raycast(ray, out var distance)) { return fallback; }

        var point = bookRoot.InverseTransformPoint(ray.GetPoint(distance));
        var inCorner = point.z < -0.075f && Mathf.Abs(point.x) > 0.118f;

        if (point.x >= 0f)
        {
            return BookIsOpen && inCorner && olderCorner != null && olderCorner.gameObject.activeSelf ? "pageOlder" : "ledgerRight";
        }

        if (!BookIsOpen) { return "ledgerLeft"; }
        if (inCorner && newerCorner != null && newerCorner.gameObject.activeSelf) { return "pageNewer"; }

        var slot = point.z > 0.006f ? 0 : 1;
        return savePage * SlotsPerPage + slot < SaveSlotStore.All.Count ? "save" + slot : "ledgerLeft";
    }

    /// <summary>把当前这一页的两个存档画到左页上：照片换成截图，下面写哪一场、什么时候存的。</summary>
    private void ShowSavePage()
    {
        var slots = SaveSlotStore.All;
        var pages = Mathf.Max(1, Mathf.CeilToInt(slots.Count / (float)SlotsPerPage));
        savePage = Mathf.Clamp(savePage, 0, pages - 1);

        for (var i = 0; slotsRoot != null && i < slotsRoot.childCount; i++)
        {
            var holder = slotsRoot.GetChild(i);
            var index = savePage * SlotsPerPage + i;
            holder.gameObject.SetActive(index < slots.Count);
            if (index >= slots.Count) { continue; }

            var slot = slots[index];
            if (!pictures.TryGetValue(slot.id, out var picture))
            {
                picture = SaveSlotStore.LoadPicture(slot);
                pictures[slot.id] = picture;
            }

            foreach (var material in holder.Find("Picture").GetComponentInChildren<Renderer>().materials)
            {
                if (!material.name.StartsWith("photo_picture")) { continue; }
                material.color = Color.white;
                material.SetTexture("_BaseMap", picture);
                material.mainTextureScale = new Vector2(-1f, -1f);     // 模型导入时左右镜像过、贴图坐标的上下也和页面相反，都翻回来
            }

            holder.Find("Caption").GetComponentInChildren<TMPro.TMP_Text>(true).text =
                (index + 1) + "  " + (string.IsNullOrEmpty(slot.title) ? slot.stepId : slot.title) + "\n" + slot.time;
        }

        if (emptyNote != null) { emptyNote.gameObject.SetActive(slots.Count == 0); }
        ShowCorners();
        if (pageNumber != null) { pageNumber.text = slots.Count > 0 ? (savePage + 1) + " / " + pages : string.Empty; }
    }

    /// <summary>哪边还有页可翻，哪边的页角就卷着。正在翻的时候两个都收起来：卷着的那一页正在半空中。</summary>
    private void ShowCorners()
    {
        var pages = Mathf.Max(1, Mathf.CeilToInt(SaveSlotStore.All.Count / (float)SlotsPerPage));

        if (olderCorner != null) { olderCorner.gameObject.SetActive(!turningPage && savePage < pages - 1); }
        if (newerCorner != null) { newerCorner.gameObject.SetActive(!turningPage && savePage > 0); }
    }

    /// <summary>翻存档页。step = 1 往更早的翻（一张纸从右翻到左），-1 翻回来。</summary>
    private void TurnPage(int step)
    {
        var pages = Mathf.Max(1, Mathf.CeilToInt(SaveSlotStore.All.Count / (float)SlotsPerPage));
        if (pageTurn != null || !BookIsOpen || turner == null || savePage + step < 0 || savePage + step >= pages) { return; }

        turningPage = true;
        pageTurn = StartCoroutine(TurnPageRoutine(step));
    }

    private IEnumerator TurnPageRoutine(int step)
    {
        turner.gameObject.SetActive(true);
        ShowCorners();

        // 往回翻：纸从左边掀起来，下面露出的就是新的那一页，所以先换内容。
        if (step < 0) { savePage += step; ShowSavePage(); }

        for (var time = 0f; time < PageTurnDuration; time += Time.deltaTime)
        {
            var t = Mathf.SmoothStep(0f, 1f, time / PageTurnDuration);
            turner.localRotation = Quaternion.Euler(0f, 0f, 180f * (step > 0 ? t : 1f - t));
            yield return null;
        }

        // 转轴到位了，纸梢还要一小会儿才贴平。
        turner.localRotation = Quaternion.Euler(0f, 0f, step > 0 ? 180f : 0f);
        yield return new WaitForSeconds(SettleTime);

        // 往更早的翻：纸落到左边之后，上面是更早的那一页。
        if (step > 0) { savePage += step; ShowSavePage(); }

        turner.gameObject.SetActive(false);
        pageTurn = null;
        turningPage = false;
        ShowCorners();
    }

    private static bool HitsPrecisely(Item item, Ray ray)
    {
        if (item.precise == null) { return true; }

        // 把射线换到这件东西自己的坐标系里，和它没旋转过的包围盒比。四周留一圈余量，免得太难点中。
        var toLocal = item.precise.transform.worldToLocalMatrix;
        var local = new Ray(toLocal.MultiplyPoint(ray.origin), toLocal.MultiplyVector(ray.direction));
        var box = item.precise.localBounds;
        var scale = item.precise.transform.lossyScale;

        box.Expand(0.03f / Mathf.Max(0.0001f, Mathf.Min(Mathf.Abs(scale.x), Mathf.Abs(scale.y), Mathf.Abs(scale.z))));
        return box.IntersectRay(local);
    }

    /// <summary>被指着的东西抬起一点；拿在手里的笔抬得更高，笔尖朝下斜着。</summary>
    private void MoveProps()
    {
        var ease = 1f - Mathf.Exp(-14f * Time.deltaTime);
        Transform pointed = null;

        if (mode == Mode.Desk)
        {
            foreach (var item in items)
            {
                if (item.id == hovered) { pointed = item.target; }
            }
        }

        foreach (var prop in props)
        {
            if (drinking && prop.transform == cup) { continue; }      // 喝茶时茶杯归 Drink() 管

            // 笔在手里：跟着光标走，笔尖点在光标指的地方，笔杆朝右后方斜着，像握在手里。
            if (held == "pencil" && prop.transform == pencil && mode == Mode.Desk && mainCamera != null && Mouse.current != null)
            {
                var cursor = Mouse.current.position.ReadValue();
                var onScreen = cursor.x >= 0f && cursor.y >= 0f && cursor.x <= Screen.width && cursor.y <= Screen.height;
                var ray = mainCamera.ScreenPointToRay(cursor);
                var surface = new Plane(Vector3.up, new Vector3(0f, prop.restPosition.y + 0.022f, 0f));

                // 光标出了窗口就停在原地，别跟着飞出去。
                if (onScreen && surface.Raycast(ray, out var reach))
                {
                    var away = Vector3.ProjectOnPlane(mainCamera.transform.forward, Vector3.up).normalized;
                    // 笔杆往右下方倒，像右手握着；不能只往自己这边倒 —— 从这个俯视的机位看会缩成一小截，看不出是支笔。
                    var tail = (Vector3.up * 0.55f + mainCamera.transform.right * 0.6f - away * 0.55f).normalized;

                    pencil.rotation = Quaternion.Slerp(pencil.rotation, Quaternion.FromToRotation(pencilAxis, tail), ease);
                    var offset = ray.GetPoint(reach) - pencil.TransformPoint(pencilTip);
                    pencil.position += offset * (1f - Mathf.Exp(-30f * Time.deltaTime));
                }

                continue;
            }

            var isHeld = held == "pencil" && prop.transform == pencil && mode != Mode.Settings;
            // 拿着笔指着笔记本时它不抬起来 —— 这时它在翻页。
            var flipping = held == "pencil" && prop.transform.name == "ledger";
            var lift = isHeld ? HeldLift : (prop.transform == pointed && !flipping ? HoverLift : 0f);
            var rotation = isHeld ? Quaternion.AngleAxis(-14f, mainCamera != null ? mainCamera.transform.right : Vector3.right) * prop.restRotation : prop.restRotation;

            prop.transform.position = Vector3.Lerp(prop.transform.position, prop.restPosition + Vector3.up * lift, ease);
            prop.transform.rotation = Quaternion.Slerp(prop.transform.rotation, rotation, ease);
        }

        // 物件上方的字：只在主菜单显示；被指着的那件，字大一点。
        foreach (var label in labels)
        {
            var show = mode == Mode.Desk && !(held == "pencil" && label.parent == pencil);      // 笔拿起来了，它头上的字就不跟着晃了
            if (label.gameObject.activeSelf != show) { label.gameObject.SetActive(show); }

            var size = label.parent == pointed ? 1.22f : 1f;
            label.localScale = Vector3.Lerp(label.localScale, Vector3.one * size, ease);
        }
    }

    /// <summary>
    /// 笔记本：拿着笔、光标在它上面时翻开，否则合上。
    /// 封面先翻，内页一张接一张跟上；合上时倒着来。每张都是绕书脊转 180 度。
    /// 这里只管转轴；内页翻的时候弯成什么样由每张纸上的 PaperSheet 自己算。
    /// </summary>
    private void UpdateBook()
    {
        if (bookFlips.Count == 0) { return; }

        // 已经在离开（开始游戏）的话保持翻开的样子，别在转场时合上。
        var want = mode == Mode.Leaving
            ? bookOpen > 0.5f
            : mode == Mode.Desk && held == "pencil" && OverBook(hovered);

        var total = FlipDuration + FlipStagger * (bookFlips.Count - 1);
        bookOpen = Mathf.MoveTowards(bookOpen, want ? 1f : 0f, Time.deltaTime / total);
        bookSettled = bookOpen >= 1f ? bookSettled + Time.deltaTime : 0f;

        for (var i = 0; i < bookFlips.Count; i++)
        {
            var progress = Mathf.Clamp01((bookOpen * total - i * FlipStagger) / FlipDuration);
            bookFlips[i].localRotation = Quaternion.Euler(0f, 0f, 180f * Mathf.SmoothStep(0f, 1f, progress));
        }

        if (openContent != null && openContent.gameObject.activeSelf != BookIsOpen)
        {
            openContent.gameObject.SetActive(BookIsOpen);
        }

        if (olderCorner != null) { olderCorner.Raised = hovered == "pageOlder"; }
        if (newerCorner != null) { newerCorner.Raised = hovered == "pageNewer"; }
    }

    /// <summary>
    /// 设置页开着：让茶杯正好落在网页那个圆窗所在的正方形里，茶包慢慢到位。
    ///
    /// 做法是给主相机一个偏心的视锥：以"只看那块正方形、视角 24 度"的视锥为基准，
    /// 按屏幕上正方形到四边的像素距离，把视锥的四个边各自往外推。
    /// 这样正方形里的画面和导出的替身图（DeskPreviewExporter，同样的机位、24 度、正方形）完全一致。
    /// 每帧重算是因为窗口大小会变，网页那边是跟着窗口等比缩放的。
    /// </summary>
    private void UpdateWindow()
    {
        // 镜头还在推过来的路上时，投影由 BlendCameraToWindow 管。
        if (mainCamera != null && cameraAtWindow && cameraBlend == null)
        {
            mainCamera.projectionMatrix = WindowProjection();
        }

        if (teabag != null && !bagBusy)
        {
            teabag.position = Vector3.Lerp(teabag.position, BagPosition(cupRest, dipValue), 1f - Mathf.Exp(-12f * Time.deltaTime));
        }
    }

    /// <summary>让茶杯正好落在网页圆窗所在的正方形里的那个偏心投影（算法见 UpdateWindow 的说明）。</summary>
    private Matrix4x4 WindowProjection()
    {
        var scale = Mathf.Min(Screen.width / StageWidth, Screen.height / StageHeight);
        var size = WindowSize * scale;
        var centerFromBottom = Screen.height - ((Screen.height - StageHeight * scale) * 0.5f + WindowCenterY * scale);

        const float near = 0.02f;      // AimWindowCamera 设的近裁面
        var perPixel = 2f * near * Mathf.Tan(WindowFieldOfView * 0.5f * Mathf.Deg2Rad) / size;

        return Matrix4x4.Frustum(
            -Screen.width * 0.5f * perPixel,
            Screen.width * 0.5f * perPixel,
            -centerFromBottom * perPixel,
            (Screen.height - centerFromBottom) * perPixel,
            near,
            ViewReach);
    }

    private void ShowTea()
    {
        if (teaMaterial != null) { teaMaterial.color = TeaColor(dipPage, dipValue); }
        if (tagMaterial != null) { tagMaterial.color = TagColor(dipPage); }
    }

    private void SetMode(Mode next)
    {
        if (next == mode) { return; }

        mode = next;
        hovered = string.Empty;

        var inSettings = mode == Mode.Settings;

        // 换页的过场、喝茶的动画如果还没播完，就地收掉。
        if (bagSwap != null) { StopCoroutine(bagSwap); bagSwap = null; }
        if (drinkRoutine != null)
        {
            StopCoroutine(drinkRoutine);
            drinkRoutine = null;
            foreach (var prop in props)
            {
                if (prop.transform == cup) { cup.SetPositionAndRotation(prop.restPosition, prop.restRotation); }
            }
        }

        bagBusy = false;
        drinking = false;
        dipPage = targetPage;
        ShowTea();

        MoveCamera(inSettings);

        if (teabag != null)
        {
            teabag.gameObject.SetActive(inSettings);
            // 每次打开都从提起的位置落下去。
            if (inSettings) { teabag.position = BagPosition(cupRest, 0f); }
        }
    }

    private void HandleMessage(string json)
    {
        switch (WebUiBridge.ReadType(json))
        {
            case "desk.mode":
                var modeMessage = JsonUtility.FromJson<ModeMessage>(json);
                if (modeMessage == null || modeMessage.payload == null) { break; }

                held = modeMessage.payload.held ?? string.Empty;
                SetMode(modeMessage.payload.mode == "settings" ? Mode.Settings
                    : modeMessage.payload.mode == "leaving" ? Mode.Leaving
                    : Mode.Desk);
                break;

            case "settings.dip":
                var dip = JsonUtility.FromJson<DipMessage>(json);
                if (dip == null || dip.payload == null) { break; }

                var page = PageIndex(dip.payload.page);
                dipValue = Mathf.Clamp01(dip.payload.value);

                if (page != targetPage)
                {
                    targetPage = page;

                    // 茶包在场、而且不在喝茶：走换页的过场。否则直接换。
                    if (mode == Mode.Settings && !drinking && teabag != null && teabag.gameObject.activeInHierarchy)
                    {
                        if (bagSwap != null) { StopCoroutine(bagSwap); }
                        bagSwap = StartCoroutine(SwapBag(page, dip.payload.dir < 0 ? -1 : 1));
                        break;
                    }

                    dipPage = page;
                }

                ShowTea();
                break;

            case "settings.drink":
                if (mode == Mode.Settings && drinkRoutine == null && cup != null && mainCamera != null)
                {
                    drinkRoutine = StartCoroutine(Drink());
                }
                break;

            // 网页重新载入过（比如刷新）：它不知道光标现在指着什么，下一帧重新告诉它。
            case "ready":
                hovered = string.Empty;
                break;
        }
    }

    [Serializable]
    private class ItemPayload
    {
        public string item;
    }

    [Serializable]
    private class ModePayload
    {
        public string mode;
        public string held;
    }

    [Serializable]
    private class ModeMessage
    {
        public ModePayload payload;
    }

    [Serializable]
    private class DipPayload
    {
        public string page;
        public string key;
        public float value;
        public int dir;
    }

    [Serializable]
    private class DipMessage
    {
        public DipPayload payload;
    }
}
