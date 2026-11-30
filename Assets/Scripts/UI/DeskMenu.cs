using System;
using System.Collections.Generic;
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
///
///   2. 照网页说的摆 3D：
///        收  desk.mode { mode, held }   mode = desk / settings / leaving；held = 手里拿着什么（pencil 或空）
///        收  settings.dip { page, key, value }   设置页里茶包浸多深（0~1）、是哪一页的茶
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

    public static void AimWindowCamera(Camera cam, Vector3 cupPosition)
    {
        cam.fieldOfView = WindowFieldOfView;
        cam.nearClipPlane = 0.02f;
        cam.farClipPlane = 50f;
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

        AddItem(result, "cup", root.Find("yunomi_cup"), 0f);
        AddItem(result, "pencil", root.Find("pencil"), 0.012f);
        AddItem(result, "eraser", root.Find("eraser"), 0.012f);

        var ledger = root.Find("ledger");
        if (ledger != null && TryGetBounds(ledger, out var book))
        {
            // 沿着账簿自己的"右"方向把包围盒对半切开。
            var right = ledger.right;
            var alongX = Mathf.Abs(right.x) >= Mathf.Abs(right.z);
            var sign = Mathf.Sign(alongX ? right.x : right.z);
            var half = book.size;
            var shift = Vector3.zero;

            if (alongX) { half.x *= 0.5f; shift.x = book.size.x * 0.25f * sign; }
            else { half.z *= 0.5f; shift.z = book.size.z * 0.25f * sign; }

            result.Add(new KeyValuePair<string, Bounds>("ledgerRight", new Bounds(book.center + shift, half)));
            result.Add(new KeyValuePair<string, Bounds>("ledgerLeft", new Bounds(book.center - shift, half)));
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

    private static bool TryGetBounds(Transform target, out Bounds bounds)
    {
        var renderers = target.GetComponentsInChildren<Renderer>();
        bounds = default;

        for (var i = 0; i < renderers.Length; i++)
        {
            if (i == 0) { bounds = renderers[i].bounds; }
            else { bounds.Encapsulate(renderers[i].bounds); }
        }

        return renderers.Length > 0;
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

    private readonly List<Item> items = new List<Item>();
    private readonly List<Prop> props = new List<Prop>();

    private Transform cup;
    private Transform teabag;
    private Transform pencil;
    private Vector3 cupRest;

    private Camera mainCamera;
    private bool cameraAtWindow;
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

        var tea = transform.Find("yunomi_tea");
        if (cup != null && tea != null)
        {
            // 茶汤跟着茶杯走（悬停时茶杯会抬起一点）。
            tea.SetParent(cup, true);
            var renderer = tea.GetComponentInChildren<Renderer>();
            if (renderer != null) { teaMaterial = renderer.material; }
        }

        if (cup != null) { cupRest = cup.position; }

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

        // 账簿左页上的"插图"（ledger/SaveMark）：有存档才显示 —— 那一页是记过东西的。
        var mark = transform.Find("ledger/SaveMark");
        if (mark != null) { mark.gameObject.SetActive(StorySaveStore.HasSave); }

        ShowTea();
    }

    private void OnDestroy()
    {
        if (bridge != null) { bridge.MessageReceived -= HandleMessage; }

        if (teaMaterial != null) { Destroy(teaMaterial); }
        if (tagMaterial != null) { Destroy(tagMaterial); }
    }

    /// <summary>主相机挪到茶杯跟前（打开设置页）或挪回主菜单的机位（关上）。</summary>
    private void MoveCamera(bool toWindow)
    {
        if (mainCamera == null || cup == null || toWindow == cameraAtWindow) { return; }

        cameraAtWindow = toWindow;

        if (toWindow)
        {
            deskCameraPosition = mainCamera.transform.position;
            deskCameraRotation = mainCamera.transform.rotation;
            deskFieldOfView = mainCamera.fieldOfView;
            deskNear = mainCamera.nearClipPlane;
            deskFar = mainCamera.farClipPlane;

            AimWindowCamera(mainCamera, cupRest);
            UpdateWindow();
            return;
        }

        mainCamera.transform.SetPositionAndRotation(deskCameraPosition, deskCameraRotation);
        mainCamera.fieldOfView = deskFieldOfView;
        mainCamera.nearClipPlane = deskNear;
        mainCamera.farClipPlane = deskFar;
        mainCamera.ResetProjectionMatrix();
    }

    private void Update()
    {
        EnsureSubscribed();

        if (mode == Mode.Desk) { SensePointer(); }

        MoveProps();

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

        if (position.x >= 0f && position.y >= 0f && position.x <= Screen.width && position.y <= Screen.height)
        {
            var ray = mainCamera.ScreenPointToRay(position);
            var nearest = float.MaxValue;

            foreach (var item in items)
            {
                if (item.bounds.IntersectRay(ray, out var distance) && distance < nearest && HitsPrecisely(item, ray))
                {
                    nearest = distance;
                    over = item.id;
                }
            }
        }

        if (over != hovered)
        {
            hovered = over;
            bridge.Post("desk.hover", JsonUtility.ToJson(new ItemPayload { item = over }));
        }

        if (over.Length > 0 && Mouse.current.leftButton.wasPressedThisFrame)
        {
            bridge.Post("desk.click", JsonUtility.ToJson(new ItemPayload { item = over }));
        }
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
            var isHeld = held == "pencil" && prop.transform == pencil && mode != Mode.Settings;
            var lift = isHeld ? HeldLift : (prop.transform == pointed ? HoverLift : 0f);
            var rotation = isHeld ? Quaternion.AngleAxis(-14f, mainCamera != null ? mainCamera.transform.right : Vector3.right) * prop.restRotation : prop.restRotation;

            prop.transform.position = Vector3.Lerp(prop.transform.position, prop.restPosition + Vector3.up * lift, ease);
            prop.transform.rotation = Quaternion.Slerp(prop.transform.rotation, rotation, ease);
        }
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
        if (mainCamera != null && cameraAtWindow)
        {
            var scale = Mathf.Min(Screen.width / StageWidth, Screen.height / StageHeight);
            var size = WindowSize * scale;
            var centerFromBottom = Screen.height - ((Screen.height - StageHeight * scale) * 0.5f + WindowCenterY * scale);

            var near = mainCamera.nearClipPlane;
            var perPixel = 2f * near * Mathf.Tan(WindowFieldOfView * 0.5f * Mathf.Deg2Rad) / size;

            mainCamera.projectionMatrix = Matrix4x4.Frustum(
                -Screen.width * 0.5f * perPixel,
                Screen.width * 0.5f * perPixel,
                -centerFromBottom * perPixel,
                (Screen.height - centerFromBottom) * perPixel,
                near,
                mainCamera.farClipPlane);
        }

        if (teabag != null)
        {
            teabag.position = Vector3.Lerp(teabag.position, BagPosition(cupRest, dipValue), 1f - Mathf.Exp(-12f * Time.deltaTime));
        }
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

                dipPage = PageIndex(dip.payload.page);
                dipValue = Mathf.Clamp01(dip.payload.value);
                ShowTea();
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
    }

    [Serializable]
    private class DipMessage
    {
        public DipPayload payload;
    }
}
