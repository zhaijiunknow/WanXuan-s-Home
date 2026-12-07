using UnityEngine;

/// <summary>
/// 桌上的小玩意：不是菜单项，头上没有字，点了只是有反应（思路是《炉石传说》棋盘四角那些能点的东西）。
///
/// 谁来点：DeskMenu 每帧看光标的射线。指着菜单上的东西时轮不到小玩意；
/// 没指着菜单项时，问每个 DeskToy 射线有没有碰到它（Hit），最近的那个 Pointed = true，点下去调它的 Poke。
/// 这些都不经过网页 —— 网页不知道桌上有小玩意。
///
/// 加一个新的：写一个继承它的组件（参考 ToyDaruma / ToyCoin / ToyStamp），
/// 在 DeskLayoutBuilder.BuildToys 里把模型摆上桌、挂上组件。只要是 DeskMenu 的子物体就会被找到。
/// 声音用 DeskSounds（现算的，工程里没有音效素材）。
/// </summary>
public abstract class DeskToy : MonoBehaviour
{
    /// <summary>小东西不好点中，包围盒四周放宽这么多。</summary>
    private const float Padding = 0.006f;

    private Renderer[] handles;

    /// <summary>光标正指着它。</summary>
    public bool Pointed { get; set; }

    /// <summary>点了它一下。ray 是光标的射线。</summary>
    public abstract void Poke(Ray ray);

    /// <summary>射线有没有碰到它；碰到的话离射线起点多远。看的是它身上每个模型现在的包围盒。</summary>
    public bool Hit(Ray ray, out float distance)
    {
        if (handles == null) { handles = Handles(); }

        distance = float.MaxValue;

        foreach (var handle in handles)
        {
            if (handle == null || !handle.gameObject.activeInHierarchy) { continue; }

            var bounds = handle.bounds;
            bounds.Expand(Padding * 2f);

            if (bounds.IntersectRay(ray, out var reach) && reach < distance) { distance = reach; }
        }

        return distance < float.MaxValue;
    }

    /// <summary>能点的是它身上哪些模型。默认是开始时的全部（写在上面的字不算）。</summary>
    protected virtual Renderer[] Handles()
    {
        return System.Array.FindAll(GetComponentsInChildren<Renderer>(), r => r.GetComponent<TMPro.TMP_Text>() == null);
    }

    /// <summary>射线落在桌面（高度 height）上的哪一点。</summary>
    protected static Vector3 OnTable(Ray ray, float height)
    {
        var plane = new Plane(Vector3.up, new Vector3(0f, height, 0f));
        return plane.Raycast(ray, out var reach) ? ray.GetPoint(reach) : ray.origin;
    }
}
