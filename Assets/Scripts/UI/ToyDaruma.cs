using UnityEngine;

/// <summary>
/// 不倒翁：点它哪一边，它就往另一边倒，然后晃着立回来。连着点会越转越快；转慢了之后自己转回脸朝镜头的方向。
/// 光标刚移上来时它自己点一下头。
///
/// 它的底是一个球面（半径 BaseRadius，和 build-props.mjs 的 DARUMA_R 一致），倒的时候是在桌面上滚的：
/// 倒多少弧度，球心就往那边挪 半径 × 弧度，这样底不会陷进桌面，也不会在桌上打滑。
/// 倒的角度由一根弹簧拉回来，阻尼很小，所以要晃好几下才停。
/// </summary>
public class ToyDaruma : DeskToy
{
    private const float BaseRadius = 0.027f;
    private const float Spring = 130f;            // 晃一个来回大约 0.55 秒
    private const float Damping = 2.4f;
    private const float PushSpeed = 5.5f;         // 点一下给它多大的角速度（弧度 / 秒），大约倒 28 度
    private const float NodSpeed = 1.1f;
    private const float MaxTilt = 1.05f;

    private Vector3 restPosition;
    private Quaternion restRotation;
    private Vector2 tilt;             // 往世界 x、z 方向各倒了多少弧度
    private Vector2 tiltSpeed;
    private float spin;               // 绕竖轴转了多少度
    private float spinSpeed;
    private float lastPoke = -10f;
    private int streak;
    private bool wasPointed;

    private void Awake()
    {
        restPosition = transform.position;
        restRotation = transform.rotation;
    }

    public override void Poke(Ray ray)
    {
        var from = OnTable(ray, restPosition.y + BaseRadius) - (restPosition + Vector3.up * BaseRadius);
        var push = new Vector2(-from.x, -from.z);

        // 正好点在正中：随便往一边倒。
        push = push.magnitude < 0.002f ? Random.insideUnitCircle.normalized : push.normalized;
        tiltSpeed += push * PushSpeed;

        // 点在它左半边还是右半边，决定它往哪边转；连着点，转得越来越快。
        streak = Time.time - lastPoke < 0.7f ? Mathf.Min(streak + 1, 6) : 0;
        lastPoke = Time.time;

        var side = Camera.main != null ? Vector3.Dot(from, Camera.main.transform.right) : 0f;
        spinSpeed += (Mathf.Abs(side) < 0.003f ? (Random.value < 0.5f ? -1f : 1f) : Mathf.Sign(side)) * (110f + 95f * streak);

        DeskSounds.Play("tap", 0.8f, Random.Range(0.92f, 1.1f));
    }

    private void Update()
    {
        // 光标刚移上来：朝镜头点一下头。正晃着的时候不添乱。
        if (Pointed && !wasPointed && tilt.magnitude < 0.02f && tiltSpeed.magnitude < 0.2f && Camera.main != null)
        {
            var toward = -Camera.main.transform.forward;
            tiltSpeed += new Vector2(toward.x, toward.z).normalized * NodSpeed;
        }

        wasPointed = Pointed;

        var facing = Mathf.Round(spin / 360f) * 360f;      // 离现在最近的、脸朝镜头的角度
        if (tilt == Vector2.zero && tiltSpeed == Vector2.zero && spinSpeed == 0f && spin == facing) { return; }

        // 弹簧很硬，分成小步算，帧率低的时候才不会越晃越大。
        var remaining = Mathf.Min(Time.deltaTime, 0.1f);

        while (remaining > 0f)
        {
            var step = Mathf.Min(remaining, 1f / 120f);
            remaining -= step;

            tiltSpeed += (-Spring * tilt - Damping * tiltSpeed) * step;
            tilt += tiltSpeed * step;

            // 倒到头了：不再往下倒，弹回来一点。
            if (tilt.magnitude > MaxTilt)
            {
                tilt = tilt.normalized * MaxTilt;
                var outward = Vector2.Dot(tiltSpeed, tilt.normalized);
                if (outward > 0f) { tiltSpeed -= tilt.normalized * outward * 1.3f; }
            }
        }

        spin += spinSpeed * Time.deltaTime;
        spinSpeed *= Mathf.Exp(-1.7f * Time.deltaTime);

        // 转慢了就慢慢转回脸朝镜头，不然点几下它就背过身去了。
        if (Mathf.Abs(spinSpeed) < 70f) { spin = Mathf.Lerp(spin, facing, 1f - Mathf.Exp(-3.5f * Time.deltaTime)); }

        if (tilt.magnitude < 0.002f && tiltSpeed.magnitude < 0.02f && Mathf.Abs(spinSpeed) < 2f && Mathf.Abs(spin - facing) < 0.3f)
        {
            tilt = Vector2.zero;
            tiltSpeed = Vector2.zero;
            spinSpeed = 0f;
            spin = facing;
        }

        var angle = tilt.magnitude;
        var direction = angle > 0.0001f ? new Vector3(tilt.x, 0f, tilt.y) / angle : Vector3.forward;
        var lean = Quaternion.AngleAxis(angle * Mathf.Rad2Deg, Vector3.Cross(Vector3.up, direction));
        var center = restPosition + Vector3.up * BaseRadius + direction * (BaseRadius * angle);

        transform.SetPositionAndRotation(center + lean * (Vector3.down * BaseRadius), lean * Quaternion.AngleAxis(spin, Vector3.up) * restRotation);
    }
}
