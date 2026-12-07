using System.Collections;
using UnityEngine;

/// <summary>
/// 十日元硬币：点一下弹到空中翻几圈，落回桌上转着停下来，哪一面朝上是随机的。
/// 光标指着时，靠里的那一边翘起来一点。在空中时不能再点；落下来还在转的时候可以接着弹。
///
/// 模型的原点在硬币正中（build-props.mjs 的 coin），所以翻的时候要自己保证边缘不扎进桌面：
/// 硬币斜着时，中心至少要比桌面高 半径 × sin(倾角)。
/// </summary>
public class ToyCoin : DeskToy
{
    private const float Radius = 0.014f;
    private const float FlipTime = 0.72f;
    private const float FlipHeight = 0.13f;
    private const float SettleTime = 0.62f;
    private const float Wander = 0.012f;          // 每次落点离原位最多偏这么远
    private const float PeekAngle = 13f;

    private Vector3 home;             // 平躺在原位时中心的位置
    private Quaternion flat;          // 现在平躺着的朝向（哪一面朝上、转到了哪个角度）
    private Vector3 resting;          // 现在平躺着的位置
    private Coroutine flip;
    private bool airborne;
    private float peek;

    private void Awake()
    {
        home = resting = transform.position;
        flat = transform.rotation;
    }

    public override void Poke(Ray ray)
    {
        if (airborne) { return; }

        if (flip != null) { StopCoroutine(flip); }
        flip = StartCoroutine(Flip());
    }

    private void Update()
    {
        if (flip != null) { return; }

        peek = Mathf.MoveTowards(peek, Pointed ? 1f : 0f, Time.deltaTime * 9f);
        Lean(PeekAngle * Mathf.SmoothStep(0f, 1f, peek), Camera.main != null ? Camera.main.transform.right : Vector3.forward);
    }

    private IEnumerator Flip()
    {
        airborne = true;
        peek = 0f;

        var from = transform.position;
        var offset = Random.insideUnitCircle * Wander;
        var to = home + new Vector3(offset.x, 0f, offset.y);

        var spin = Random.Range(0f, Mathf.PI * 2f);
        var axis = new Vector3(Mathf.Cos(spin), 0f, Mathf.Sin(spin));
        var halfTurns = Random.Range(5, 10);      // 奇数：翻了个面

        DeskSounds.Play("ting", 0.7f, Random.Range(0.94f, 1.08f));

        for (var time = 0f; time < FlipTime; time += Time.deltaTime)
        {
            var u = time / FlipTime;
            var angle = 180f * halfTurns * u;
            var position = Vector3.Lerp(from, to, u);

            position.y = home.y + Mathf.Max(FlipHeight * 4f * u * (1f - u), Radius * Mathf.Abs(Mathf.Sin(angle * Mathf.Deg2Rad)));
            transform.SetPositionAndRotation(position, Quaternion.AngleAxis(angle, axis) * flat);
            yield return null;
        }

        flat = Quaternion.AngleAxis(180f * halfTurns, axis) * flat;
        resting = to;
        airborne = false;

        DeskSounds.Play("clink", 0.75f, Random.Range(0.95f, 1.06f));
        DeskSounds.Play("rattle", 0.5f, Random.Range(0.97f, 1.04f));

        // 落下来没有马上躺平：一边翘着，翘起的那一边绕着圈转，越转越快、越翘越低。
        var around = Random.Range(0f, Mathf.PI * 2f);
        var way = Random.value < 0.5f ? -1f : 1f;

        for (var time = 0f; time < SettleTime; time += Time.deltaTime)
        {
            var u = time / SettleTime;
            around += way * (10f + 46f * u) * Time.deltaTime;
            Lean(17f * Mathf.Exp(-4.5f * u) * (1f - u), new Vector3(Mathf.Cos(around), 0f, Mathf.Sin(around)));
            yield return null;
        }

        Lean(0f, Vector3.right);
        flip = null;
    }

    /// <summary>平躺的硬币绕桌面上的一条轴（axis）翘起 degrees 度，低的那一边仍贴着桌面。</summary>
    private void Lean(float degrees, Vector3 axis)
    {
        transform.SetPositionAndRotation(
            resting + Vector3.up * (Radius * Mathf.Sin(Mathf.Abs(degrees) * Mathf.Deg2Rad)),
            Quaternion.AngleAxis(degrees, axis) * flat);
    }
}
