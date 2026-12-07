using System.Collections.Generic;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.SceneManagement;

/// <summary>
/// 桌面主菜单（TitleDesk）的三渲二画风。由 DeskLayoutBuilder.Build 调用，不单独跑。
///
/// 画风由三样东西组成：
///   · 材质：全部换成 WanXuan/Toon（两档明暗，亮面就是材质自己的颜色）。
///       - 桌上自己做的小物件：颜色取自模型（Tools/props/build-props.mjs 是调色板）。
///       - 素材包的东西（房间、铅笔）：共用一张色板贴图，换成带同一张贴图的 Assets/Materials/Toon/Toon_*.mat。
///       - 矮桌：单独一个浅木色的材质（Toon_Table），不用色板贴图 —— 原来的桌面太深。
///   · 光：只留一盏方向光 DeskKeyLight（Toon 只认主光），放在场景的根上 —— 不能放在 DeskMenu 下面，
///       导出茶包的替身图时 DeskMenu 的其它子物体会被临时关掉。房间里原来那十几盏灯在这个场景里关掉。
///       光从左前上方来：朝镜头的面和朝上的面是亮面，朝右的面是暗面，影子落在物体右边偏后。
///   · 描边：整屏后处理（WanXuanOutline.shader），挂在单独的一份渲染器 Assets/Settings/Desk_Renderer.asset 上，
///       只有 TitleDesk 的主相机用它。MainRoom 仍用原来的渲染器，不受影响。
///       这份渲染器登记在两个管线资源（PC / Mobile）的渲染器列表里。
/// 都是可以重复跑的：已经换好的不会再换，颜色、光的方向、描边参数以这里的常量为准。
/// </summary>
public static class DeskToonStyle
{
    private const string ToonShaderName = "WanXuan/Toon";
    private const string OutlineShaderName = "Hidden/WanXuan/Outline";
    private const string MaterialFolder = "Assets/Materials/Toon";
    private const string RendererPath = "Assets/Settings/Desk_Renderer.asset";
    private const string SourceRendererPath = "Assets/Settings/PC_Renderer.asset";
    private static readonly string[] PipelineAssets = { "Assets/Settings/PC_RPAsset.asset", "Assets/Settings/Mobile_RPAsset.asset" };
    private const string KeyLightName = "DeskKeyLight";

    // ---- 调色 ----
    private static readonly Color TableColor = Hex("E6C898");
    private static readonly Color OutlineColor = new Color(0.33f, 0.22f, 0.17f, 0.85f);
    private const float OutlineWidth = 1.3f;

    /// <summary>主光照过去的方向（世界坐标）。画面的"上"是 +x、"右"是 -z。</summary>
    public static readonly Vector3 KeyLightDirection = new Vector3(0.32f, -0.80f, -0.52f);

    /// <summary>桌上那些不是 DeskLayoutBuilder 每次重建的物件：它们的颜色从哪个模型取。</summary>
    private static readonly Dictionary<string, string> PropModels = new Dictionary<string, string>
    {
        { "eraser", "eraser" },
        { "yunomi_cup", "yunomi_cup" },
        { "yunomi_saucer", "yunomi_saucer" },
        { "yunomi_tea", "yunomi_tea" },
        { "Teabag", "teabag_hang" }
    };

    public static Shader ToonShader => Shader.Find(ToonShaderName);

    /// <summary>照着一个普通材质做一个三渲二的：同名、同色、同贴图。存在场景里，不是资源。</summary>
    public static Material Convert(Material source)
    {
        var material = new Material(ToonShader) { name = source.name };
        Copy(source, material);
        return material;
    }

    public static void Apply(Transform desk, Camera cam)
    {
        if (ToonShader == null || Shader.Find(OutlineShaderName) == null)
        {
            Debug.LogError("[DeskToonStyle] 找不到 " + ToonShaderName + " 或 " + OutlineShaderName + "，画风没有换。");
            return;
        }

        if (!AssetDatabase.IsValidFolder(MaterialFolder)) { AssetDatabase.CreateFolder("Assets/Materials", "Toon"); }

        RestyleRoom(desk);
        RestyleProps(desk);
        SetUpLight(desk);

        var index = RendererIndex();
        var settings = cam.GetUniversalAdditionalCameraData();
        if (index >= 0) { settings.SetRenderer(index); }
        settings.antialiasing = AntialiasingMode.None;

        AssetDatabase.SaveAssets();
    }

    /// <summary>描边用的那份渲染器在当前管线资源里排第几。没有就建，并登记进两个管线资源。</summary>
    public static int RendererIndex()
    {
        var data = AssetDatabase.LoadAssetAtPath<ScriptableRendererData>(RendererPath);

        if (data == null)
        {
            AssetDatabase.CopyAsset(SourceRendererPath, RendererPath);
            data = AssetDatabase.LoadAssetAtPath<ScriptableRendererData>(RendererPath);

            // 复制来的那份带着环境光遮蔽，三渲二用不上。
            foreach (var feature in data.rendererFeatures.ToArray())
            {
                data.rendererFeatures.Remove(feature);
                if (feature != null) { Object.DestroyImmediate(feature, true); }
            }
        }

        var outline = AssetDatabase.LoadAssetAtPath<Material>(MaterialFolder + "/Desk_Outline.mat");
        if (outline == null)
        {
            outline = new Material(Shader.Find(OutlineShaderName));
            AssetDatabase.CreateAsset(outline, MaterialFolder + "/Desk_Outline.mat");
        }

        outline.SetColor("_LineColor", OutlineColor);
        outline.SetFloat("_Width", OutlineWidth);
        EditorUtility.SetDirty(outline);

        var pass = data.rendererFeatures.Find(feature => feature is FullScreenPassRendererFeature) as FullScreenPassRendererFeature;
        if (pass == null)
        {
            pass = ScriptableObject.CreateInstance<FullScreenPassRendererFeature>();
            pass.name = "DeskOutline";
            AssetDatabase.AddObjectToAsset(pass, data);
            data.rendererFeatures.Add(pass);
        }

        pass.passMaterial = outline;
        pass.injectionPoint = FullScreenPassRendererFeature.InjectionPoint.BeforeRenderingTransparents;
        pass.fetchColorBuffer = false;
        pass.requirements = ScriptableRenderPassInput.Depth | ScriptableRenderPassInput.Normal;
        EditorUtility.SetDirty(pass);

        // 渲染器另存着一份"每个功能的文件内编号"，要和功能列表对上。
        var serialized = new SerializedObject(data);
        var map = serialized.FindProperty("m_RendererFeatureMap");
        map.arraySize = data.rendererFeatures.Count;

        for (var i = 0; i < data.rendererFeatures.Count; i++)
        {
            AssetDatabase.TryGetGUIDAndLocalFileIdentifier(data.rendererFeatures[i], out _, out long id);
            map.GetArrayElementAtIndex(i).longValue = id;
        }

        serialized.ApplyModifiedPropertiesWithoutUndo();
        EditorUtility.SetDirty(data);
        AssetDatabase.SaveAssets();

        var current = -1;

        foreach (var path in PipelineAssets)
        {
            var asset = AssetDatabase.LoadAssetAtPath<UniversalRenderPipelineAsset>(path);
            if (asset == null) { continue; }

            var pipeline = new SerializedObject(asset);
            var list = pipeline.FindProperty("m_RendererDataList");
            var found = -1;

            for (var i = 0; i < list.arraySize; i++)
            {
                if (list.GetArrayElementAtIndex(i).objectReferenceValue == data) { found = i; }
            }

            if (found < 0)
            {
                found = list.arraySize;
                list.arraySize++;
                list.GetArrayElementAtIndex(found).objectReferenceValue = data;
                pipeline.ApplyModifiedPropertiesWithoutUndo();
                EditorUtility.SetDirty(asset);
            }

            if (asset == GraphicsSettings.currentRenderPipeline) { current = found; }
        }

        if (current < 0) { Debug.LogWarning("[DeskToonStyle] 当前用的管线资源不在 " + string.Join(" / ", PipelineAssets) + " 里，描边没有接上。"); }
        return current;
    }

    /// <summary>房间（桌面以外的一切）：素材包的材质换成带同一张贴图的三渲二材质，矮桌换成浅木色。</summary>
    private static void RestyleRoom(Transform desk)
    {
        var book = desk.Find("ledger");
        var onTable = book != null ? book.position : desk.position;      // 桌面上的一点

        var table = Asset("Toon_Table", null);
        table.color = TableColor;
        EditorUtility.SetDirty(table);

        var swapped = new Dictionary<Material, Material>();

        foreach (var root in SceneManager.GetActiveScene().GetRootGameObjects())
        {
            if (root.transform == desk) { continue; }

            foreach (var renderer in root.GetComponentsInChildren<MeshRenderer>(true))
            {
                var bounds = renderer.bounds;
                var isTable = renderer.name.StartsWith("table") && Mathf.Abs(bounds.max.y - onTable.y) < 0.05f
                    && bounds.Contains(new Vector3(onTable.x, bounds.center.y, onTable.z));

                // 房间不投影子：主光是从屋顶外面照进来的，天花板和墙会把整张桌子罩在影子里。
                if (renderer.shadowCastingMode != ShadowCastingMode.Off) { renderer.shadowCastingMode = ShadowCastingMode.Off; }

                var materials = renderer.sharedMaterials;
                var changed = false;

                for (var i = 0; i < materials.Length; i++)
                {
                    var replacement = isTable ? table : Swap(materials[i], swapped);
                    if (replacement == null || replacement == materials[i]) { continue; }

                    materials[i] = replacement;
                    changed = true;
                }

                if (changed) { renderer.sharedMaterials = materials; }
            }
        }
    }

    /// <summary>桌上的物件。DeskLayoutBuilder 重建的那些（笔记本、小玩意）在生成时就已经是三渲二了，这里管剩下的。</summary>
    private static void RestyleProps(Transform desk)
    {
        var swapped = new Dictionary<Material, Material>();

        foreach (Transform prop in desk)
        {
            var palette = new Dictionary<string, Color>();

            if (PropModels.TryGetValue(prop.name, out var model))
            {
                var asset = AssetDatabase.LoadAssetAtPath<GameObject>("Assets/Models/Props/" + model + ".obj");
                foreach (var renderer in asset != null ? asset.GetComponentsInChildren<MeshRenderer>() : new MeshRenderer[0])
                {
                    foreach (var material in renderer.sharedMaterials) { palette[material.name] = material.color; }
                }
            }

            foreach (var renderer in prop.GetComponentsInChildren<MeshRenderer>(true))
            {
                if (renderer.GetComponent<TMPro.TMP_Text>() != null) { continue; }

                var materials = renderer.sharedMaterials;

                for (var i = 0; i < materials.Length; i++)
                {
                    if (materials[i] == null) { continue; }

                    // 素材包的共用材质（铅笔）：换成对应的三渲二资源。自己的材质：就地换，颜色以模型为准。
                    if (AssetDatabase.Contains(materials[i]))
                    {
                        materials[i] = Swap(materials[i], swapped) ?? materials[i];
                        continue;
                    }

                    if (materials[i].shader != ToonShader) { materials[i] = Convert(materials[i]); }
                    if (palette.TryGetValue(materials[i].name, out var color)) { materials[i].color = color; }
                }

                renderer.sharedMaterials = materials;
            }
        }
    }

    /// <summary>素材包里的一个不透明材质对应的三渲二资源（没有就建）。不认识的、透明的原样留着（返回 null）。</summary>
    private static Material Swap(Material source, Dictionary<Material, Material> cache)
    {
        if (source == null || source.shader == ToonShader) { return null; }
        if (cache.TryGetValue(source, out var known)) { return known; }

        var opaque = source.shader.name.StartsWith("Universal Render Pipeline/") && source.renderQueue < (int)RenderQueue.AlphaTest;
        var toon = opaque ? Asset("Toon_" + source.name, source) : null;

        cache[source] = toon;
        return toon;
    }

    private static Material Asset(string name, Material source)
    {
        var path = MaterialFolder + "/" + name + ".mat";
        var material = AssetDatabase.LoadAssetAtPath<Material>(path);

        if (material == null)
        {
            material = new Material(ToonShader);
            AssetDatabase.CreateAsset(material, path);
        }

        if (source != null)
        {
            Copy(source, material);
            EditorUtility.SetDirty(material);
        }

        return material;
    }

    private static void Copy(Material source, Material target)
    {
        if (source.HasProperty("_BaseColor")) { target.color = source.GetColor("_BaseColor"); }

        if (source.HasProperty("_BaseMap"))
        {
            target.mainTexture = source.GetTexture("_BaseMap");
            target.mainTextureScale = source.GetTextureScale("_BaseMap");
            target.mainTextureOffset = source.GetTextureOffset("_BaseMap");
        }
    }

    /// <summary>只留一盏主光。别的灯在这个场景里关掉（它们照不到三渲二的材质，却还在算影子）。</summary>
    private static void SetUpLight(Transform desk)
    {
        var holder = GameObject.Find(KeyLightName);
        if (holder == null) { holder = new GameObject(KeyLightName, typeof(Light)); }
        holder.transform.SetParent(null);

        var key = holder.GetComponent<Light>();
        key.type = LightType.Directional;
        key.color = Color.white;
        key.intensity = 1f;
        key.shadows = LightShadows.Soft;
        key.shadowStrength = 1f;
        holder.transform.rotation = Quaternion.LookRotation(KeyLightDirection.normalized);

        foreach (var light in Object.FindObjectsByType<Light>(FindObjectsSortMode.None))
        {
            if (light != key) { light.gameObject.SetActive(false); }
        }

        RenderSettings.sun = key;
    }

    private static Color Hex(string rgb)
    {
        ColorUtility.TryParseHtmlString("#" + rgb, out var color);
        return color;
    }
}
