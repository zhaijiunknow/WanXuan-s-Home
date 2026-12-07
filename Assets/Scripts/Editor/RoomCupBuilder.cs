using System.Collections.Generic;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

/// <summary>
/// 把设置用的那杯茶摆进游戏房间（MainRoom）。菜单：WanXuan > 在游戏房间里摆茶杯。
///
/// 游戏里的设置和主菜单是同一页（WebUI/settings/）：一杯茶是一项设置，圆窗里看到的是 3D 的茶杯和茶包。
/// 主菜单那张桌子就是这间客厅的矮桌，所以茶杯放在同一个位置，镜头用同一个机位（DeskMenu.AimWindowCamera）。
///
/// 做三件事，可以重复跑：
///   1. 把矮桌上素材包自带的餐垫、烟灰缸、香烟、打火机、烟盒关掉（它们压在茶杯的位置上，会伸进圆窗）。
///      是关掉不是删，原因见 ClearTable。
///   2. 摆上茶杯、茶托、茶汤、茶包，挂一个只管设置的 DeskMenu（settingsOnly），放在场景根上的 CupSettings 下面。
///   3. 保存场景。
///
/// 房间是写实光照，灯很多，浅色的东西会曝成一片白。所以这一套用三渲二的材质（WanXuan/Toon）：
/// 颜色就是调色板里写的颜色，不吃房间的灯；不接收影子（主光被天花板挡着），
/// 明暗分界用和主菜单一样的固定方向。它们照常往桌上投影子。
/// </summary>
public static class RoomCupBuilder
{
    private const string ScenePath = "Assets/Scenes/MainRoom.unity";
    private const string RootName = "CupSettings";

    /// <summary>茶杯的位置，和 TitleDesk 里一样（DeskLayoutBuilder.CupSpot、桌面高度 -0.17）。</summary>
    private static readonly Vector3 CupPosition = new Vector3(1.535f, -0.17f, -7.045f);

    /// <summary>矮桌上要关掉的东西：名字以这些开头的。</summary>
    private static readonly string[] Clutter = { "mat05", "ash-tray", "cigarrete", "lighter" };

    [MenuItem("WanXuan/在游戏房间里摆茶杯")]
    public static void Build()
    {
        var scene = SceneManager.GetActiveScene();

        if (EditorApplication.isPlaying || scene.path != ScenePath || Camera.main == null)
        {
            Debug.LogError("[RoomCupBuilder] 请先停止播放并打开 MainRoom 场景。");
            return;
        }

        var removed = ClearTable();

        var old = GameObject.Find(RootName);
        if (old != null) { Object.DestroyImmediate(old); }

        var root = new GameObject(RootName).transform;

        foreach (var model in new[] { "yunomi_cup", "yunomi_saucer", "yunomi_tea" })
        {
            Restyle(DeskLayoutBuilder.Spawn(model, model, root, CupPosition));
        }

        var bag = DeskLayoutBuilder.Spawn("teabag_hang", "Teabag", root, DeskMenu.BagPosition(CupPosition, 0f));
        bag.rotation = Quaternion.Euler(0f, 90f, 0f);      // 纸签的正面朝着设置页的镜头
        Restyle(bag);

        // 画立绘的那台相机：设置页开着的时候关掉（立绘不会跟着镜头走）。
        var portrait = new List<Behaviour>();
        foreach (var cam in Object.FindObjectsByType<Camera>(FindObjectsSortMode.None))
        {
            if (cam != Camera.main) { portrait.Add(cam); }
        }

        var menu = new SerializedObject(root.gameObject.AddComponent<DeskMenu>());
        menu.FindProperty("settingsOnly").boolValue = true;

        var off = menu.FindProperty("offInSettings");
        off.arraySize = portrait.Count;
        for (var i = 0; i < portrait.Count; i++) { off.GetArrayElementAtIndex(i).objectReferenceValue = portrait[i]; }
        menu.ApplyModifiedPropertiesWithoutUndo();

        EditorSceneManager.MarkSceneDirty(scene);
        EditorSceneManager.SaveScene(scene);

        Debug.Log("[RoomCupBuilder] 茶杯摆好了，场景已保存。从矮桌上拿掉了：" + (removed.Count > 0 ? string.Join("、", removed) : "（没有要拿的）"));
    }

    /// <summary>
    /// 把矮桌上那几样东西关掉（SetActive(false)）。只动桌面范围里、名字对得上的那几个物体本身，返回关了哪些。
    ///
    /// 是关掉，不是删：它们是 World 预制体里面的子物体，不是各自独立的预制体。
    /// 这里第一版写的是"找到它所属的预制体实例，整个删掉" —— 找到的是 World，把整间房间删了。
    /// 所以现在绝不往上找父物体，也不删任何东西；关掉的效果一样（不画、不挡、不投影子），而且随时能打开。
    /// </summary>
    private static List<string> ClearTable()
    {
        var table = new Bounds();
        var found = false;

        foreach (var renderer in Object.FindObjectsByType<MeshRenderer>(FindObjectsSortMode.None))
        {
            if (renderer.name.StartsWith("table") && renderer.bounds.Contains(new Vector3(CupPosition.x, renderer.bounds.center.y, CupPosition.z)))
            {
                table = renderer.bounds;
                found = true;
            }
        }

        var removed = new List<string>();
        if (!found) { Debug.LogWarning("[RoomCupBuilder] 没找到茶杯底下的那张矮桌，桌上的东西没有动。"); return removed; }

        foreach (var renderer in Object.FindObjectsByType<MeshRenderer>(FindObjectsSortMode.None))
        {
            var center = renderer.bounds.center;
            var onTable = Mathf.Abs(center.x - table.center.x) < table.extents.x + 0.05f
                && Mathf.Abs(center.z - table.center.z) < table.extents.z + 0.05f
                && renderer.bounds.min.y > table.max.y - 0.03f && renderer.bounds.min.y < table.max.y + 0.2f;

            if (!onTable || !System.Array.Exists(Clutter, prefix => renderer.name.StartsWith(prefix))) { continue; }

            // 保险：桌上的小东西自己最多带一两个子物体。带得多的一定不是它，不碰。
            if (renderer.GetComponentsInChildren<Transform>(true).Length > 4)
            {
                Debug.LogWarning("[RoomCupBuilder] " + renderer.name + " 下面的东西太多，不像桌上的小物件，没有动它。");
                continue;
            }

            renderer.gameObject.SetActive(false);
            removed.Add(renderer.name);
        }

        return removed;
    }

    /// <summary>这一套的材质：三渲二、不接收影子、明暗分界用主菜单那盏光的方向。</summary>
    private static void Restyle(Transform prop)
    {
        var toLight = -DeskToonStyle.KeyLightDirection.normalized;

        foreach (var renderer in prop.GetComponentsInChildren<MeshRenderer>())
        {
            foreach (var material in renderer.sharedMaterials)
            {
                material.SetFloat("_ReceiveShadows", 0f);
                material.SetVector("_LightOverride", new Vector4(toLight.x, toLight.y, toLight.z, 1f));
            }
        }
    }
}
