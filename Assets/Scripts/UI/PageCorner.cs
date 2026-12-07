using UnityEngine;

/// <summary>
/// 翻页的"按钮"：页面外下角卷起来的一小块纸。卷着 = 这一页可以翻；指着它卷得更高；点它，这一页翻过去。
/// 哪个页角管往哪翻由 DeskMenu 定（右页的角把右页翻到左边 = 更早的存档，左页的角翻回来），
/// 这里只管把这块纸画出来、按 Raised 卷高或落回。
///
/// 网格是算出来的，不是模型：页角沿一条斜线折起，折线以外的纸贴着一个躺在折线上的圆柱卷上去，
/// 卷过 Wrap 弧度之后顺着切线直着伸出去。卷得多高只取决于 Reach / Radius / Wrap 三个量，
/// 平时和被指着时各一组，中间用弹簧过渡。
/// 另有一块平的三角（第二个材质）垫在卷起的纸下面，是露出来的下一页。
///
/// 自己的坐标：原点是页面的外下角，贴着纸面；+x 和 +z 是这个角的两条边，+y 朝上。
/// 所以放左页的角不用转，放右页的角绕 y 转 -90 度（DeskLayoutBuilder 摆的）。
/// 编辑器里不播放时也会建网格（网格不存进场景），这样导出浏览器替身图时页角也在。
/// </summary>
[ExecuteAlways]
[RequireComponent(typeof(MeshFilter), typeof(MeshRenderer))]
public class PageCorner : MonoBehaviour
{
    // 平时 / 被指着时：折线离页角多远（沿页边量）、卷的半径、卷过多少弧度。
    private const float RestReach = 0.022f;
    private const float RestRadius = 0.0052f;
    private const float RestWrap = 2.2f;
    private const float RaisedReach = 0.034f;
    private const float RaisedRadius = 0.0085f;
    private const float RaisedWrap = 1.9f;

    private const float Stiffness = 260f;
    private const float Damping = 19f;
    private const int Cuts = 10;                  // 页角沿每条边切成几段
    private const float UnderHeight = 0.00016f;   // 垫在下面的那块比纸面高多少（要盖住纸面上的横线）
    private const float FlapHeight = 0.00032f;

    /// <summary>被指着：卷得更高。</summary>
    public bool Raised { get; set; }

    private Mesh mesh;
    private Vector3[] vertices;
    private float lift;           // 0 平时，1 被指着
    private float liftSpeed;
    private float shown = -1f;

    private void OnEnable()
    {
        // 每次出现先多卷起一点再落回去：书刚翻开时页角动一下，看得出这里能点。
        lift = Application.isPlaying ? 0.6f : 0f;
        liftSpeed = 0f;
        Raised = false;
        Shape();
    }

    private void OnDisable()
    {
        if (mesh == null) { return; }

        if (Application.isPlaying) { Destroy(mesh); } else { DestroyImmediate(mesh); }
        mesh = null;
        shown = -1f;
    }

    private void Update()
    {
        if (!Application.isPlaying) { return; }

        var step = Mathf.Min(Time.deltaTime, 1f / 30f);
        liftSpeed += (Stiffness * ((Raised ? 1f : 0f) - lift) - Damping * liftSpeed) * step;
        lift += liftSpeed * step;

        if (Mathf.Abs(lift - shown) > 0.0005f) { Shape(); }
    }

    private void Shape()
    {
        if (mesh == null) { Build(); }

        var reach = Mathf.LerpUnclamped(RestReach, RaisedReach, lift);
        var radius = Mathf.LerpUnclamped(RestRadius, RaisedRadius, lift);
        var wrap = Mathf.LerpUnclamped(RestWrap, RaisedWrap, lift);

        const float diagonal = 0.70710678f;
        var side = (Cuts + 1) * (Cuts + 2) / 2;
        var index = 0;

        for (var i = 0; i <= Cuts; i++)
        {
            for (var j = 0; i + j <= Cuts; j++)
            {
                var x = i * reach / Cuts;
                var z = j * reach / Cuts;

                // 这一点离折线多远；折线上离它最近的那一点。
                var distance = (reach - x - z) * diagonal;
                var footX = x + distance * diagonal;
                var footZ = z + distance * diagonal;

                // 贴着圆柱卷上去；卷够了就顺着切线直着走。
                var angle = Mathf.Min(distance / radius, wrap);
                var straight = distance - angle * radius;
                var along = radius * Mathf.Sin(angle) + straight * Mathf.Cos(angle);
                var height = radius * (1f - Mathf.Cos(angle)) + straight * Mathf.Sin(angle);

                var point = new Vector3(footX - along * diagonal, FlapHeight + height, footZ - along * diagonal);
                vertices[index] = point;              // 纸的正面
                vertices[index + side] = point;       // 纸的背面
                index++;
            }
        }

        // 露出来的下一页：页角那块平的三角。
        vertices[side * 2] = new Vector3(0f, UnderHeight, 0f);
        vertices[side * 2 + 1] = new Vector3(0f, UnderHeight, reach);
        vertices[side * 2 + 2] = new Vector3(reach, UnderHeight, 0f);

        mesh.vertices = vertices;
        mesh.RecalculateNormals();
        mesh.RecalculateBounds();
        shown = lift;
    }

    /// <summary>建网格的骨架：顶点先占位（位置由 Shape 填），三角形连好。</summary>
    private void Build()
    {
        var side = (Cuts + 1) * (Cuts + 2) / 2;
        vertices = new Vector3[side * 2 + 3];

        // 第 i 列第 j 个顶点的编号（每一列比前一列少一个）。
        System.Func<int, int, int> at = (i, j) => i * (Cuts + 1) - i * (i - 1) / 2 + j;

        var front = new System.Collections.Generic.List<int>();
        for (var i = 0; i < Cuts; i++)
        {
            for (var j = 0; i + j < Cuts; j++)
            {
                front.Add(at(i, j)); front.Add(at(i, j + 1)); front.Add(at(i + 1, j));
                if (i + j + 2 <= Cuts) { front.Add(at(i + 1, j)); front.Add(at(i, j + 1)); front.Add(at(i + 1, j + 1)); }
            }
        }

        // 背面：同样的三角形，用另一套顶点、反着绕，法线才各朝各的。
        var flap = new int[front.Count * 2];
        for (var t = 0; t < front.Count; t += 3)
        {
            flap[t] = front[t]; flap[t + 1] = front[t + 1]; flap[t + 2] = front[t + 2];
            flap[front.Count + t] = front[t] + side;
            flap[front.Count + t + 1] = front[t + 2] + side;
            flap[front.Count + t + 2] = front[t + 1] + side;
        }

        mesh = new Mesh { name = "PageCorner", hideFlags = HideFlags.DontSave };
        mesh.MarkDynamic();
        mesh.vertices = vertices;
        mesh.subMeshCount = 2;
        mesh.SetTriangles(flap, 0);
        mesh.SetTriangles(new[] { side * 2, side * 2 + 1, side * 2 + 2 }, 1);

        GetComponent<MeshFilter>().sharedMesh = mesh;
    }
}
