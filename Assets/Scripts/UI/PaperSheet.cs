using UnityEngine;

/// <summary>
/// 一张会弯的纸。挂在笔记本的每张内页上（DeskLayoutBuilder 搭笔记本时挂的），让它翻的时候不像一块硬板。
///
/// 翻页本身还是转轴在转：父物体绕自己的 z 轴从 0 转到 180 度（DeskMenu.UpdateBook / TurnPageRoutine）。
/// 这里只看转轴转到哪了、转得多快，在它的基础上把纸弯起来：
///   · 转得越快，纸梢越跟不上，落在转轴后面；
///   · 斜着悬在半空时被自重压弯，往近的那一边垂；
///   · 弯度由一根弹簧去追，所以起翻和落下都慢半拍；
///   · 页面上沿和下沿弯得不一样多，每张纸还各差一点，纸边就不是一条直线；
///   · 纸不会弯进它下面那沓纸里：每一小段的朝向都限制在"平躺在右边"和"平躺在左边"之间。
///     所以起翻时是从书脊往外一点点揭起来，落下时是纸梢最后贴平。
/// 弯的形状是一端夹住的悬臂：靠书脊的地方弯得多，纸梢是直的。位置沿宽度逐段累加出来，纸不会被拉长。
///
/// 对模型的要求（Tools/props/build-props.mjs 的 bookLeaf）：原点在靠书脊的那条边上、厚度的正中，纸往 +x 伸，
/// 切成了一张网格；纸面上的横线、竖线都压在网格的格线上（画在格子中间的线，纸一弯就会陷进纸面里）；
/// 导入设置里开着 Read/Write。
/// </summary>
public class PaperSheet : MonoBehaviour
{
    /// <summary>转轴每秒转 1 弧度，纸梢落后多少弧度。</summary>
    private const float Drag = 0.05f;

    /// <summary>斜 45 度悬空时，纸梢被自重压弯多少弧度。</summary>
    private const float Sag = 0.32f;

    private const float Stiffness = 320f;
    private const float Damping = 21f;
    private const float MaxBend = 1.2f;

    // 弯的形状只算页面下沿和上沿两条线（各分成 Steps 段），中间的顶点在两条线之间按比例取。
    private const int Rows = 2;
    private const int Steps = 24;

    private Transform pivot;
    private Mesh mesh;
    private Matrix4x4 toMesh;
    private Vector3[] rest;           // 平着时每个顶点的位置（这张纸自己的坐标）
    private Vector3[] bent;
    private float width;
    private float halfDepth;

    private float drag;
    private float twist;              // 页面上沿比下沿多弯多少（比例）
    private float bend;               // 纸梢相对转轴弯了多少弧度；负的是落在后面
    private float bendSpeed;
    private float lastAngle;
    private bool isFlat = true;

    private readonly float[,] curveX = new float[Rows, Steps + 1];
    private readonly float[,] curveY = new float[Rows, Steps + 1];
    private readonly float[,] curveTilt = new float[Rows, Steps + 1];

    private void Awake()
    {
        var filter = GetComponentInChildren<MeshFilter>();
        pivot = transform.parent;

        if (filter == null || pivot == null || filter.sharedMesh == null || !filter.sharedMesh.isReadable)
        {
            Debug.LogWarning("[PaperSheet] " + name + " 上没有可读写的网格，这张纸不会弯。", this);
            enabled = false;
            return;
        }

        mesh = filter.mesh;
        mesh.MarkDynamic();

        var toSheet = transform.worldToLocalMatrix * filter.transform.localToWorldMatrix;
        toMesh = toSheet.inverse;

        rest = mesh.vertices;
        bent = new Vector3[rest.Length];

        for (var i = 0; i < rest.Length; i++)
        {
            rest[i] = toSheet.MultiplyPoint3x4(rest[i]);
            width = Mathf.Max(width, rest[i].x);
            halfDepth = Mathf.Max(halfDepth, Mathf.Abs(rest[i].z));
        }

        // 每张纸差一点：按它是第几张定，每次运行都一样。
        var seed = pivot.GetSiblingIndex() * 12.9898f;
        drag = Drag * (1f + 0.18f * Mathf.Sin(seed * 1.7f));
        twist = 0.18f + 0.22f * Mathf.Sin(seed);
    }

    private void OnEnable()
    {
        if (pivot == null) { return; }

        lastAngle = PivotAngle();
        bend = 0f;
        bendSpeed = 0f;
    }

    private void LateUpdate()
    {
        var angle = PivotAngle();
        var turned = angle - lastAngle;
        lastAngle = angle;

        // 一帧里转了一大截是被直接摆过去的（比如翻存档页的那张纸从另一边开始），不算转速。
        var speed = Time.deltaTime > 1e-5f && Mathf.Abs(turned) < 1f ? turned / Time.deltaTime : 0f;
        var target = Mathf.Clamp(-drag * speed - Sag * Mathf.Sin(2f * angle), -MaxBend, MaxBend);

        var step = Mathf.Min(Time.deltaTime, 1f / 30f);
        bendSpeed += (Stiffness * (target - bend) - Damping * bendSpeed) * step;
        bend += bendSpeed * step;

        if (Mathf.Abs(target) < 1e-4f && Mathf.Abs(bend) < 0.003f && Mathf.Abs(bendSpeed) < 0.03f)
        {
            bend = 0f;
            bendSpeed = 0f;
            if (isFlat) { return; }
        }

        Shape(angle);
        isFlat = bend == 0f;
    }

    /// <summary>转轴转到多少弧度了：0 平躺在右边，π 平躺在左边。</summary>
    private float PivotAngle()
    {
        var degrees = pivot.localEulerAngles.z;
        return Mathf.Clamp(degrees > 270f ? 0f : degrees, 0f, 180f) * Mathf.Deg2Rad;
    }

    private void Shape(float angle)
    {
        var length = width / Steps;

        for (var row = 0; row < Rows; row++)
        {
            var amount = bend * (1f + twist * (row * 2f / (Rows - 1) - 1f));
            var x = 0f;
            var y = 0f;

            curveX[row, 0] = 0f;
            curveY[row, 0] = 0f;
            curveTilt[row, 0] = 0f;

            for (var i = 1; i <= Steps; i++)
            {
                var middle = Tilt(angle, amount, (i - 0.5f) / Steps);
                x += Mathf.Cos(middle) * length;
                y += Mathf.Sin(middle) * length;

                curveX[row, i] = x;
                curveY[row, i] = y;
                curveTilt[row, i] = Tilt(angle, amount, (float)i / Steps);
            }
        }

        for (var i = 0; i < rest.Length; i++)
        {
            var along = Mathf.Clamp01(rest[i].x / width) * Steps;
            var across = Mathf.Clamp01(rest[i].z / halfDepth * 0.5f + 0.5f) * (Rows - 1);

            var column = Mathf.Min((int)along, Steps - 1);
            var row = Mathf.Min((int)across, Rows - 2);
            var u = along - column;
            var v = across - row;

            var x = Blend(curveX, row, column, u, v);
            var y = Blend(curveY, row, column, u, v);
            var tilt = Blend(curveTilt, row, column, u, v);
            var height = rest[i].y;      // 离纸的正中多高：纸的两面、面上的横线

            bent[i] = toMesh.MultiplyPoint3x4(new Vector3(x - Mathf.Sin(tilt) * height, y + Mathf.Cos(tilt) * height, rest[i].z));
        }

        mesh.vertices = bent;
        mesh.RecalculateNormals();
        mesh.RecalculateBounds();
    }

    /// <summary>离书脊 along（0..1）的那一小段，相对转轴又翘了多少弧度。</summary>
    private static float Tilt(float angle, float amount, float along)
    {
        var free = 1f - along;
        return Mathf.Clamp(angle + amount * (1f - free * free * free), 0f, Mathf.PI) - angle;
    }

    private static float Blend(float[,] table, int row, int column, float u, float v)
    {
        var near = Mathf.Lerp(table[row, column], table[row, column + 1], u);
        var far = Mathf.Lerp(table[row + 1, column], table[row + 1, column + 1], u);
        return Mathf.Lerp(near, far, v);
    }
}
