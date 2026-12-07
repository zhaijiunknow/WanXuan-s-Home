using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEngine;
using UnityEngine.SceneManagement;

/// <summary>
/// 把 TitleDesk 场景里的桌面和茶杯导出成几张图，给网页在**浏览器里直接打开**时顶替 3D 画面用
/// （WebUI/desk/ 和 WebUI/settings/；在 Unity 里跑的时候看到的是真的 3D，用不到这些图）。
///
/// 菜单：WanXuan > 导出桌面菜单的网页替身。先打开 TitleDesk 场景。
///
/// 写到 WebUI/settings/preview/：
///   desk.jpg        圆窗里的画面：桌面和空茶杯
///   bag_0..3.png    茶包（透明底），四页各一种纸签颜色
///   desk_wide.jpg   主菜单机位下的整张桌面（笔记本合着）
///   desk_wide_open.jpg / desk_wide_open_saved.jpg   笔记本翻开的样子：没有存档 / 有存档
///   preview.js      茶包的行程、茶面的轮廓、桌上各物件在画面里占的范围（都是 0~1 的画面坐标）
///
/// 什么时候要重新导出：动了机位、茶杯或茶包的模型、桌上东西的摆放之后。
/// 不导的话浏览器预览里的替身就和 Unity 里的 3D 对不上。
/// 机位和茶包行程这些量取自 DeskMenu 的常量，和运行时是同一份。
/// </summary>
public static class DeskPreviewExporter
{
    private const string OutputFolder = "WebUI/settings/preview";
    private const int WindowPixels = 720;

    [MenuItem("WanXuan/导出桌面菜单的网页替身")]
    public static void Export()
    {
        var rootObject = GameObject.Find("DeskMenu");
        var mainCamera = Camera.main;

        if (SceneManager.GetActiveScene().name != "TitleDesk" || rootObject == null || mainCamera == null)
        {
            Debug.LogError("[DeskPreviewExporter] 请先打开 TitleDesk 场景（需要里面的 DeskMenu 物体和主相机）。");
            return;
        }

        var root = rootObject.transform;
        var cup = root.Find("yunomi_cup");
        var tea = root.Find("yunomi_tea");
        var bag = root.Find("Teabag");

        if (cup == null || tea == null || bag == null)
        {
            Debug.LogError("[DeskPreviewExporter] DeskMenu 下缺 yunomi_cup / yunomi_tea / Teabag。");
            return;
        }

        Directory.CreateDirectory(OutputFolder);

        // 导出过程中会临时开关一些物体、改纸签颜色，结束时全部还原，不留在场景里。
        var toggled = new List<KeyValuePair<GameObject, bool>>();
        var bagPosition = bag.position;
        Material tagMaterial = null;

        foreach (var material in bag.GetComponentInChildren<Renderer>().sharedMaterials)
        {
            if (material != null && material.name.StartsWith("teabag_tag")) { tagMaterial = material; }
        }

        var tagColor = tagMaterial != null ? tagMaterial.color : Color.white;
        var holder = new GameObject("__DeskPreviewCamera") { hideFlags = HideFlags.HideAndDontSave };

        try
        {
            var cam = holder.AddComponent<Camera>();
            cam.aspect = 1f;
            DeskMenu.AimWindowCamera(cam, cup.position);

            // 和主相机用同一份渲染器，圆窗的替身图里才有描边。
            var toon = DeskToonStyle.RendererIndex();
            if (toon >= 0) { UnityEngine.Rendering.Universal.CameraExtensions.GetUniversalAdditionalCameraData(cam).SetRenderer(toon); }

            // 1. 圆窗里的底图：没有茶包，也没有茶汤（茶汤由网页按数值上色）。
            SetActive(toggled, bag.gameObject, false);
            SetActive(toggled, tea.gameObject, false);

            // 物件上方的字在设置页里是不显示的，圆窗的底图里也不能有。拍完圆窗再打开，给整张桌面那几张用。
            var labels = new List<GameObject>();
            foreach (Transform child in root)
            {
                var label = child.Find("Label");
                if (label != null) { labels.Add(label.gameObject); }
            }
            foreach (var label in labels) { SetActive(toggled, label, false); }
            File.WriteAllBytes(OutputFolder + "/desk.jpg", Render(cam, WindowPixels, WindowPixels, false).EncodeToJPG(88));

            // 2. 茶面的轮廓。
            SetActive(toggled, tea.gameObject, true);
            var surface = tea.GetComponentInChildren<Renderer>().bounds;
            var outline = new List<string>();

            for (var i = 0; i < 32; i++)
            {
                var angle = i / 32f * Mathf.PI * 2f;
                outline.Add(Point(cam, new Vector3(
                    surface.center.x + surface.extents.x * Mathf.Cos(angle),
                    surface.center.y,
                    surface.center.z + surface.extents.z * Mathf.Sin(angle))));
            }

            var bagFrom = Point(cam, DeskMenu.BagPosition(cup.position, 0f));
            var bagTo = Point(cam, DeskMenu.BagPosition(cup.position, 1f));

            // 3. 主菜单机位下的整张桌面，和桌上各物件占的范围。
            foreach (var label in labels) { SetActive(toggled, label, true); }
            var wide = Render(mainCamera, 1280, 720, false);
            File.WriteAllBytes(OutputFolder + "/desk_wide.jpg", wide.EncodeToJPG(85));

            // 笔记本翻开的两张：封面和内页都翻过去，显示翻开后的内容。拍完转回来。
            var book = root.Find("ledger");
            var open = book != null ? book.Find("OpenContent") : null;

            if (open != null)
            {
                var flips = new List<Transform>();
                foreach (Transform child in book)
                {
                    if (child.name.StartsWith("Flip")) { flips.Add(child); }
                }

                foreach (var flip in flips) { flip.localRotation = Quaternion.Euler(0f, 0f, 180f); }
                SetActive(toggled, open.gameObject, true);

                var saved = open.Find("Saved");
                var empty = open.Find("Empty");

                for (var hasSave = 0; hasSave < 2; hasSave++)
                {
                    if (saved != null) { SetActive(toggled, saved.gameObject, hasSave == 1); }
                    if (empty != null) { SetActive(toggled, empty.gameObject, hasSave == 0); }

                    File.WriteAllBytes(
                        OutputFolder + (hasSave == 1 ? "/desk_wide_open_saved.jpg" : "/desk_wide_open.jpg"),
                        Render(mainCamera, 1280, 720, false).EncodeToJPG(85));
                }

                foreach (var flip in flips) { flip.localRotation = Quaternion.identity; }

                // 合回去再量下面各物件占的范围：翻开时左页上的小图会把笔记本的范围撑到书脊左边去。
                SetActive(toggled, open.gameObject, false);
            }

            var spots = new List<string>();
            var savedAspect = mainCamera.aspect;
            mainCamera.aspect = 16f / 9f;

            foreach (var pair in DeskMenu.ItemBounds(root))
            {
                spots.Add(pair.Key + ": " + ScreenRect(mainCamera, pair.Value));
            }

            mainCamera.aspect = savedAspect;
            mainCamera.ResetAspect();

            // 4. 茶包：只留它自己，透明底，四种纸签颜色各一张。
            SetActive(toggled, bag.gameObject, true);
            bag.position = DeskMenu.BagPosition(cup.position, 0f);

            foreach (var other in SceneManager.GetActiveScene().GetRootGameObjects())
            {
                if (other != rootObject && other.GetComponentInChildren<Renderer>() != null) { SetActive(toggled, other, false); }
            }

            foreach (Transform child in root)
            {
                if (child != bag) { SetActive(toggled, child.gameObject, false); }
            }

            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = new Color(0f, 0f, 0f, 0f);

            for (var page = 0; page < DeskMenu.PageIds.Length; page++)
            {
                if (tagMaterial != null) { tagMaterial.color = DeskMenu.TagColor(page); }
                File.WriteAllBytes(OutputFolder + "/bag_" + page + ".png", Render(cam, WindowPixels, WindowPixels, true).EncodeToPNG());
            }

            var script = new StringBuilder();
            script.Append("/* 由 Unity 菜单「WanXuan > 导出桌面菜单的网页替身」生成，不要手改（见 DeskPreviewExporter.cs）。\n");
            script.Append("   浏览器里直接打开网页时，用同目录下的几张图顶替 3D 画面；这里是和那些图对应的画面坐标（0~1）。 */\n");
            script.Append("window.SETTINGS_PREVIEW = {\n");
            script.Append("  bagFrom: " + bagFrom + ", bagTo: " + bagTo + ",\n");
            script.Append("  tea: [" + string.Join(",", outline) + "],\n");
            script.Append("  desk: { " + string.Join(", ", spots) + " }\n");
            script.Append("};\n");
            File.WriteAllText(OutputFolder + "/preview.js", script.ToString(), new UTF8Encoding(false));

            Debug.Log("[DeskPreviewExporter] 已导出到 " + OutputFolder + "。");
        }
        finally
        {
            for (var i = toggled.Count - 1; i >= 0; i--) { toggled[i].Key.SetActive(toggled[i].Value); }

            bag.position = bagPosition;
            if (tagMaterial != null) { tagMaterial.color = tagColor; }
            Object.DestroyImmediate(holder);
        }
    }

    private static void SetActive(List<KeyValuePair<GameObject, bool>> log, GameObject target, bool active)
    {
        if (target.activeSelf == active) { return; }

        log.Add(new KeyValuePair<GameObject, bool>(target, target.activeSelf));
        target.SetActive(active);
    }

    private static Texture2D Render(Camera cam, int width, int height, bool alpha)
    {
        var texture = new RenderTexture(width, height, 24, RenderTextureFormat.ARGB32);
        var previous = cam.targetTexture;

        cam.targetTexture = texture;
        cam.Render();
        RenderTexture.active = texture;

        var result = new Texture2D(width, height, alpha ? TextureFormat.RGBA32 : TextureFormat.RGB24, false);
        result.ReadPixels(new UnityEngine.Rect(0, 0, width, height), 0, 0);
        result.Apply();

        RenderTexture.active = null;
        cam.targetTexture = previous;
        texture.Release();
        return result;
    }

    /// <summary>世界坐标 → 画面坐标 [x, y]，左上角是原点。</summary>
    private static string Point(Camera cam, Vector3 world)
    {
        var p = cam.WorldToViewportPoint(world);
        return "[" + Number(p.x) + "," + Number(1f - p.y) + "]";
    }

    /// <summary>包围盒在画面里占的矩形 [x, y, 宽, 高]。</summary>
    private static string ScreenRect(Camera cam, Bounds bounds)
    {
        var min = new Vector2(float.MaxValue, float.MaxValue);
        var max = new Vector2(float.MinValue, float.MinValue);

        for (var i = 0; i < 8; i++)
        {
            var corner = bounds.center + Vector3.Scale(bounds.extents, new Vector3((i & 1) == 0 ? -1 : 1, (i & 2) == 0 ? -1 : 1, (i & 4) == 0 ? -1 : 1));
            var p = cam.WorldToViewportPoint(corner);
            var point = new Vector2(p.x, 1f - p.y);
            min = Vector2.Min(min, point);
            max = Vector2.Max(max, point);
        }

        return "[" + Number(min.x) + "," + Number(min.y) + "," + Number(max.x - min.x) + "," + Number(max.y - min.y) + "]";
    }

    private static string Number(float value)
    {
        return value.ToString("F4", CultureInfo.InvariantCulture);
    }
}
