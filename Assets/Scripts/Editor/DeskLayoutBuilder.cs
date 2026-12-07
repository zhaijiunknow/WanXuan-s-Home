using System.Collections.Generic;
using TMPro;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.TextCore.LowLevel;

/// <summary>
/// 摆桌面主菜单（TitleDesk 场景）。菜单：WanXuan > 重摆桌面主菜单。
///
/// 桌上的东西放在哪、每件东西上方写什么字、笔记本怎么搭、主菜单的机位，都定在这个文件里。
/// 要调摆放就改下面的常量再跑一遍菜单 —— 它会把笔记本和文字删掉重建，把其余物件挪到位，
/// 保存场景，并重新导出浏览器预览用的替身图（DeskPreviewExporter）。
///
/// 摆放的原则：能点的东西收在一小块范围里（笔记本右边紧挨着铅笔、茶杯、橡皮），
/// 笔记本左边空着 —— 那是它翻开之后左页要占的地方。
///
/// 桌上还有几件不是菜单项的小玩意（DeskToy，见 BuildToys）：头上没有字，点了只是有反应。
/// 它们放在翻书时书页扫不到的地方（书的左上方、右上方、正下方），也不放进设置页那个圆窗的视野里。
///
/// 坐标说明：主相机朝 +x 看，所以画面的"上"是 +x、"右"是 -z。
/// 笔记本转了 90 度，它自己的坐标里 +x 是读的人的右手边、+z 是页面的上方、+y 朝上。
///
/// 笔记本的结构（DeskMenu.cs 按名字找这些东西）：
///   ledger
///     back                 封底、书芯、书脊、书签带，不动
///     Flip0 / cover        封面的转轴；封面上有标题
///     Flip1..8 / leaf      八张内页的转轴，翻开时在封面之后一张接一张翻过去
///     Turner / leaf        翻存档页时来回翻的那一张，平时不显示
///   每张 leaf 上挂着 PaperSheet：翻的时候纸会弯（见 PaperSheet.cs）。封面是硬板，不弯。
///     OpenContent          翻开之后才显示的东西
///       Right              右页：「从第一天开始」
///       Empty              左页没有存档时的一句话
///       Slots/Slot0,1      左页的两个存档：Picture（照片，贴图在运行时换成截图）和 Caption（标注）
///       Older / Newer      翻页的页角（PageCorner）：Older 在右页的外下角，Newer 在左页的外下角
///       PageNo             页码
/// 封面和内页的转轴都在书脊上、离桌面 1.125 厘米：绕它转 180 度，封面和每张内页正好平落到左边各自该在的高度。
/// Turner 的转轴高一点：它在右边时纸面刚好在右页的字下面，落到左边时刚好盖在存档的照片上面。
/// </summary>
public static class DeskLayoutBuilder
{
    private const string ScenePath = "Assets/Scenes/TitleDesk.unity";
    private const string Models = "Assets/Models/Props/";
    private const string FontSource = "Assets/TextMesh Pro/Resources/Fonts & Materials/ChillRoundF.ttf";
    private const string FontAsset = "Assets/Fonts/ChillRoundF SDF.asset";

    private const string Title = "YUI的家";
    private const float TableTop = -0.17f;

    // ---- 摆放（世界坐标的 x、z；高度都贴着桌面）----
    // 笔记本合着时在画面正中；翻开后左页往左摊，所以书的左边不放东西。其余三件随手散在右边和下边。
    private static readonly Vector2 BookSpine = new Vector2(1.40f, -6.713f);
    private static readonly Vector2 PencilCenter = new Vector2(1.365f, -6.945f);
    private const float PencilYaw = 68f;
    private static readonly Vector2 CupSpot = new Vector2(1.535f, -7.045f);
    private static readonly Vector2 EraserCenter = new Vector2(1.265f, -6.495f);      // 在翻开后的左页外侧，免得它头上的字压到书页
    private const float EraserYaw = 18f;

    // ---- 小玩意 ----
    private static readonly Vector2 StampSpot = new Vector2(1.605f, -6.400f);      // 便签本的正中；印泥和印章在它右边
    private const float StampYaw = 84f;
    private static readonly Vector2 DarumaSpot = new Vector2(1.655f, -6.835f);      // 离茶杯够远：设置页的圆窗里看不到它
    private const float DarumaYaw = 78f;
    private static readonly Vector2 CoinSpot = new Vector2(1.232f, -6.850f);
    private const float CoinYaw = 118f;
    private static readonly Color SealColor = new Color(0.72f, 0.16f, 0.12f);

    // ---- 主菜单的机位：盯着哪一点、俯角、离多远 ----
    private static readonly Vector3 CameraTarget = new Vector3(1.40f, -0.16f, -6.79f);
    private const float CameraPitch = 54f;
    private const float CameraDistance = 0.60f;
    private const float CameraFieldOfView = 42f;

    // ---- 笔记本的尺寸，和 Tools/props/build-props.mjs 里的 BOOK 一致 ----
    private const float PivotHeight = 0.01125f;
    private const float CoverThickness = 0.003f;
    private const float LeafThickness = 0.0005f;
    private const int LeafCount = 8;
    private const float LeafStackTop = 0.0195f;      // 合着时最上面那张内页的上表面（也是封面的下表面）离桌面多高
    private const float TurnerPivotHeight = 0.01215f;
    private const float TurnerOffset = 0.0034f;

    // ---- 纸页的范围（笔记本自己的坐标），和 build-props.mjs 里的 PAGE 一致 ----
    private const float LeafOuterEdge = 0.149f;         // 内页的外边离书脊多远
    private const float LeafHalfDepth = 0.103f;
    private const float RightPageOuterEdge = 0.148f;    // 翻开后的右页（书芯顶上那一面）略小一圈
    private const float RightPageHalfDepth = 0.102f;
    private const float LeftPageTop = CoverThickness + LeafThickness * LeafCount;
    private const float RightPageTop = 0.0154f;

    private static readonly Color LabelColor = new Color(0.29f, 0.20f, 0.15f);      // 桌面是浅木色，字用深的
    private static readonly Color InkColor = new Color(0.106f, 0.082f, 0.063f);

    [MenuItem("WanXuan/重摆桌面主菜单")]
    public static void Build()
    {
        var scene = SceneManager.GetActiveScene();
        var root = GameObject.Find("DeskMenu");
        var cam = Camera.main;

        if (EditorApplication.isPlaying || scene.path != ScenePath || root == null || cam == null)
        {
            Debug.LogError("[DeskLayoutBuilder] 请先停止播放并打开 TitleDesk 场景。");
            return;
        }

        var font = EnsureFont();
        var desk = root.transform;

        cam.transform.rotation = Quaternion.Euler(CameraPitch, 90f, 0f);
        cam.transform.position = CameraTarget - cam.transform.forward * CameraDistance;
        cam.fieldOfView = CameraFieldOfView;
        cam.farClipPlane = DeskMenu.ViewReach;      // 影子的精度靠它，见 DeskMenu.ViewReach

        // 茶杯、茶托、茶汤在同一个位置；茶包停在提起的位置上，平时不显示。
        var cupPosition = new Vector3(CupSpot.x, TableTop, CupSpot.y);
        foreach (var name in new[] { "yunomi_cup", "yunomi_saucer", "yunomi_tea" })
        {
            var part = desk.Find(name);
            if (part != null) { part.position = cupPosition; }
        }

        var bag = desk.Find("Teabag");
        if (bag != null) { bag.position = DeskMenu.BagPosition(cupPosition, 0f); }

        PlaceFlat(desk.Find("pencil"), Quaternion.Euler(90f, PencilYaw, 0f), PencilCenter);
        PlaceFlat(desk.Find("eraser"), Quaternion.Euler(0f, EraserYaw, 0f), EraserCenter);

        BuildBook(desk, font);
        BuildToys(desk, font);
        DeskToonStyle.Apply(desk, cam);      // 三渲二：材质、主光、描边

        AddLabel(desk.Find("yunomi_cup"), "设置", cam, font);
        AddLabel(desk.Find("pencil"), "开始", cam, font);
        AddLabel(desk.Find("eraser"), "离开", cam, font);

        EditorSceneManager.MarkSceneDirty(scene);
        EditorSceneManager.SaveScene(scene);
        DeskPreviewExporter.Export();

        Debug.Log("[DeskLayoutBuilder] 桌面摆好了，场景已保存，替身图已重新导出。");
    }

    /// <summary>把一件平放的东西转到指定朝向，并挪到：中心在 spot、底面贴着桌面。</summary>
    private static void PlaceFlat(Transform item, Quaternion rotation, Vector2 spot)
    {
        if (item == null) { return; }

        RemoveChild(item, "Label");
        item.rotation = rotation;

        var bounds = item.GetComponentInChildren<Renderer>().bounds;
        item.position += new Vector3(spot.x - bounds.center.x, TableTop - bounds.min.y, spot.y - bounds.center.z);
    }

    private static void BuildBook(Transform desk, TMP_FontAsset font)
    {
        RemoveChild(desk, "ledger");

        var book = new GameObject("ledger").transform;
        book.SetParent(desk, false);
        book.SetPositionAndRotation(new Vector3(BookSpine.x, TableTop, BookSpine.y), Quaternion.Euler(0f, 90f, 0f));

        Spawn("book_back", "back", book, Vector3.zero);

        // 封面：合着时在最上面，压着内页。标题压在封面上，没有底板。
        var cover = Spawn("book_cover", "cover", Pivot(book, "Flip0"), new Vector3(0f, LeafStackTop + CoverThickness * 0.5f - PivotHeight, 0f));
        var title = Text(cover, "Title", Title, 0.3f, new Color(0.20f, 0.12f, 0.08f), font);      // 比封面深的同色系，像压进皮面里的字
        title.transform.parent.localPosition = new Vector3(0.077f, CoverThickness * 0.5f + 0.0008f, 0.0475f);
        title.transform.parent.localRotation = Quaternion.Euler(90f, 0f, 0f);
        title.fontStyle = FontStyles.Bold;

        // 内页：从上往下排，最上面那张先翻。
        Transform lastLeaf = null;
        for (var i = 0; i < LeafCount; i++)
        {
            var leaf = lastLeaf = Leaf(Pivot(book, "Flip" + (i + 1)), LeafStackTop - PivotHeight - (i + 0.5f) * LeafThickness);

            // 每张纸裁得不一样齐、颜色也差一点，叠起来才像一沓纸。
            var uneven = Mathf.Abs(Mathf.Sin((i + 1) * 12.9898f));
            leaf.localScale = new Vector3(1f - 0.007f * uneven, 1f, 1f - 0.004f * (1f - uneven));
            foreach (var material in leaf.GetComponentInChildren<MeshRenderer>().sharedMaterials)
            {
                if (material.name == "ledger_paper") { material.color *= new Color(1f - 0.035f * uneven, 1f - 0.04f * uneven, 1f - 0.055f * uneven, 1f); }
            }
        }

        // 翻存档页时来回翻的那一张。平时不显示。
        var turner = Pivot(book, "Turner");
        turner.localPosition = new Vector3(0f, TurnerPivotHeight, 0f);
        Leaf(turner, TurnerOffset);
        turner.gameObject.SetActive(false);

        // 翻开之后才显示的东西。右页永远是新游戏；左页是存档，一页两个（内容由 DeskMenu 在运行时填）。
        var open = new GameObject("OpenContent").transform;
        open.SetParent(book, false);

        PageText(open, "Right", "从第一天开始", 0.16f, InkColor, font, new Vector3(0.075f, RightPageTop + 0.0006f, 0f));
        PageText(open, "Empty", "还没有记录", 0.13f, new Color(InkColor.r, InkColor.g, InkColor.b, 0.45f), font,
            new Vector3(-0.075f, LeftPageTop + 0.0006f, 0f));
        PageText(open, "PageNo", "", 0.09f, new Color(InkColor.r, InkColor.g, InkColor.b, 0.6f), font,
            new Vector3(-0.075f, LeftPageTop + 0.0006f, -0.096f));

        var slots = new GameObject("Slots").transform;
        slots.SetParent(open, false);

        for (var i = 0; i < 2; i++)
        {
            var slot = new GameObject("Slot" + i).transform;
            slot.SetParent(slots, false);
            slot.localPosition = new Vector3(-0.077f, LeftPageTop + 0.0004f, i == 0 ? 0.052f : -0.040f);

            Spawn("photo", "Picture", slot, new Vector3(0f, 0f, 0.008f));
            PageText(slot, "Caption", "", 0.1f, InkColor, font, new Vector3(0f, 0.0008f, -0.038f));
        }

        // 翻页的页角：哪一页能翻，它的外下角就卷着。翻的就是卷着的那一页 ——
        // 右页的角把右页翻到左边（更早的存档），左页的角把左页翻回右边。
        // 左页是最后那张内页的背面，它裁得比标准尺寸小一点，页角要跟着它的实际大小放。
        var paper = System.Array.Find(lastLeaf.GetComponentInChildren<MeshRenderer>().sharedMaterials, m => m.name == "ledger_paper");
        Corner(open, "Older", new Vector3(RightPageOuterEdge, RightPageTop, -RightPageHalfDepth), -90f, paper);
        Corner(open, "Newer", new Vector3(-LeafOuterEdge * lastLeaf.localScale.x, LeftPageTop, -LeafHalfDepth * lastLeaf.localScale.z), 0f, paper);

        open.gameObject.SetActive(false);
    }

    /// <summary>
    /// 桌上的小玩意。每件一个以 toy_ 开头的物体，上面挂着它自己的 DeskToy 组件；DeskMenu 开始时会找到它们。
    /// 有正面的模型正面朝 -z，转 90 度左右就朝着镜头。
    /// </summary>
    private static void BuildToys(Transform desk, TMP_FontAsset font)
    {
        foreach (var name in new[] { "toy_daruma", "toy_coin", "toy_stamp" }) { RemoveChild(desk, name); }

        // 不倒翁
        var daruma = Spawn("daruma", "toy_daruma", desk, Vector3.zero);
        daruma.SetPositionAndRotation(new Vector3(DarumaSpot.x, TableTop, DarumaSpot.y), Quaternion.Euler(0f, DarumaYaw, 0f));
        daruma.gameObject.AddComponent<ToyDaruma>();

        // 硬币：模型的原点在正中，所以抬高半个厚度。
        var coin = Spawn("coin", "toy_coin", desk, Vector3.zero);
        coin.SetPositionAndRotation(new Vector3(CoinSpot.x, TableTop + 0.0009f, CoinSpot.y), Quaternion.Euler(0f, CoinYaw, 0f));
        coin.gameObject.AddComponent<ToyCoin>();

        // 印章一套：便签本在正中，往右依次是印泥、立着的印章。
        var stamp = new GameObject("toy_stamp").transform;
        stamp.SetParent(desk, false);
        stamp.SetPositionAndRotation(new Vector3(StampSpot.x, TableTop, StampSpot.y), Quaternion.Euler(0f, StampYaw, 0f));

        Spawn("memo_pad", "memo_pad", stamp, Vector3.zero);
        Spawn("memo_sheet", "memo_sheet", stamp, new Vector3(0f, 0.0052f, 0f));
        Spawn("ink_pad", "ink_pad", stamp, new Vector3(0.071f, 0f, -0.018f));
        Spawn("hanko", "hanko", stamp, new Vector3(0.113f, 0f, -0.030f));

        // 一个印的样板：朱红的圈，圈里一个「家」字。平时不显示，每盖一次由 ToyStamp 复制一个。
        var mark = new GameObject("Mark").transform;
        mark.SetParent(stamp, false);
        Spawn("seal_mark", "Ring", mark, Vector3.zero);
        PageText(mark, "Char", "家", 0.125f, SealColor, font, new Vector3(0f, 0.0003f, 0f));
        mark.GetComponentInChildren<TextMeshPro>().fontStyle = FontStyles.Bold;
        mark.gameObject.SetActive(false);

        stamp.gameObject.AddComponent<ToyStamp>();
    }

    /// <summary>
    /// 一个卷起的页角（PageCorner）。corner 是页面外下角的位置，yaw 把它的两条边转到这一页的两条边上。
    /// 从主菜单的机位看到的是卷起来的纸的背面，比纸面暗一点；露出来的下一页再暗一档。
    /// </summary>
    private static void Corner(Transform parent, string name, Vector3 corner, float yaw, Material paper)
    {
        var holder = new GameObject(name, typeof(MeshFilter), typeof(MeshRenderer));
        holder.transform.SetParent(parent, false);
        holder.transform.localPosition = corner;
        holder.transform.localRotation = Quaternion.Euler(0f, yaw, 0f);

        var flap = new Material(paper) { name = "corner_flap", color = paper.color * new Color(0.95f, 0.93f, 0.90f, 1f) };
        var under = new Material(paper) { name = "corner_under", color = paper.color * new Color(0.80f, 0.76f, 0.70f, 1f) };

        // 不投影子：卷起来只有一厘米高，影子糊成一小团，落在纸上像一块污渍。
        holder.GetComponent<MeshRenderer>().sharedMaterials = new[] { flap, under };
        holder.GetComponent<MeshRenderer>().shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
        holder.AddComponent<PageCorner>();
    }

    /// <summary>一张内页：放在转轴上方 height 处，翻的时候会弯。</summary>
    private static Transform Leaf(Transform pivot, float height)
    {
        var leaf = Spawn("book_leaf", "leaf", pivot, new Vector3(0f, height, 0f));
        leaf.gameObject.AddComponent<PaperSheet>();
        return leaf;
    }

    private static Transform Pivot(Transform book, string name)
    {
        var pivot = new GameObject(name).transform;
        pivot.SetParent(book, false);
        pivot.localPosition = new Vector3(0f, PivotHeight, 0f);
        return pivot;
    }

    /// <summary>放一个模型进场景。材质各换成一份三渲二的（同名、同色），存在场景里。</summary>
    public static Transform Spawn(string model, string name, Transform parent, Vector3 localPosition)
    {
        var asset = AssetDatabase.LoadAssetAtPath<GameObject>(Models + model + ".obj");
        var instance = (GameObject)PrefabUtility.InstantiatePrefab(asset);

        instance.name = name;
        instance.transform.SetParent(parent, false);
        instance.transform.localPosition = localPosition;

        foreach (var renderer in instance.GetComponentsInChildren<MeshRenderer>())
        {
            var materials = renderer.sharedMaterials;
            for (var i = 0; i < materials.Length; i++)
            {
                materials[i] = DeskToonStyle.Convert(materials[i]);
            }
            renderer.sharedMaterials = materials;
        }

        return instance.transform;
    }

    /// <summary>写在纸面上的字：平躺着、朝上，读的方向和笔记本一致。</summary>
    private static void PageText(Transform parent, string name, string content, float size, Color color, TMP_FontAsset font, Vector3 localPosition)
    {
        var text = Text(parent, name, content, size, color, font);
        text.transform.parent.localPosition = localPosition;
        text.transform.parent.localRotation = Quaternion.Euler(90f, 0f, 0f);
    }

    /// <summary>物件上方的那两个字：立着、正对主相机，放在物件在画面里的正上方。</summary>
    private static void AddLabel(Transform item, string content, Camera cam, TMP_FontAsset font)
    {
        if (item == null) { return; }

        RemoveChild(item, "Label");
        var bounds = item.GetComponentInChildren<Renderer>().bounds;      // 先量，再加字，免得把字算进去

        var label = Text(item, "Label", content, 0.24f, LabelColor, font);
        label.fontStyle = FontStyles.Bold;
        label.transform.parent.SetPositionAndRotation(new Vector3(bounds.max.x + 0.03f, bounds.max.y + 0.02f, bounds.center.z), cam.transform.rotation);
    }

    private static TextMeshPro Text(Transform parent, string name, string content, float size, Color color, TMP_FontAsset font)
    {
        // 字放在一个普通的空物体下面，位置和朝向都设在那个空物体上。
        // 不能直接设在带 TextMeshPro 的物体上：它的 Transform 是 RectTransform，x / y 存在 anchoredPosition 里，
        // 这里设的位置保存场景后会丢（重新打开场景，字全跑到父物体的原点去了）。
        var holder = new GameObject(name);
        holder.transform.SetParent(parent, false);

        var body = new GameObject("Text");
        body.transform.SetParent(holder.transform, false);

        var text = body.AddComponent<TextMeshPro>();
        text.font = font;
        text.text = content;
        text.fontSize = size;
        text.color = color;
        text.alignment = TextAlignmentOptions.Center;
        text.textWrappingMode = TextWrappingModes.NoWrap;
        text.rectTransform.sizeDelta = new Vector2(0.4f, 0.08f);
        return text;
    }

    private static void RemoveChild(Transform parent, string name)
    {
        var child = parent.Find(name);
        if (child != null) { Object.DestroyImmediate(child.gameObject); }
    }

    /// <summary>
    /// 3D 文字用的中文字体。工程里只有西文的 TMP 字体，所以用界面那款圆体（ChillRoundF）建一份动态字体：
    /// 用到哪个字就往图集里加哪个字。这里先把桌面上要用的字加进去。
    /// </summary>
    private static TMP_FontAsset EnsureFont()
    {
        var font = AssetDatabase.LoadAssetAtPath<TMP_FontAsset>(FontAsset);

        if (font == null)
        {
            var source = AssetDatabase.LoadAssetAtPath<Font>(FontSource);
            font = TMP_FontAsset.CreateFontAsset(source, 90, 9, GlyphRenderMode.SDFAA, 1024, 1024, AtlasPopulationMode.Dynamic);

            System.IO.Directory.CreateDirectory("Assets/Fonts");
            AssetDatabase.CreateAsset(font, FontAsset);

            font.material.name = "ChillRoundF SDF Material";
            font.atlasTexture.name = "ChillRoundF SDF Atlas";
            AssetDatabase.AddObjectToAsset(font.material, font);
            AssetDatabase.AddObjectToAsset(font.atlasTexture, font);
        }

        font.TryAddCharacters(Title + "设置开始离开从第一天接着上次还没有记录0123456789 /-:第章序终", out _);
        EditorUtility.SetDirty(font);
        AssetDatabase.SaveAssets();
        return font;
    }
}
