using System.Collections;
using System.Collections.Generic;
using UnityEngine;

/// <summary>
/// 印章、印泥和一本便签：点其中任何一件，印章自己跳过去在便签上盖一个印。
///
///   · 蘸一次印泥能盖 InkPerDip 个，一个比一个淡；没墨了先跳去印泥上按一下。第一次点也是先蘸。
///   · 一张便签盖满 6 个，最上面那张被抽走，下面是一张新的。
///   · 印章正忙的时候接着点，会记下来（最多记 3 下），忙完接着盖。
///   · 光标指着时印章稍微提起来一点。
///
/// 子物体（DeskLayoutBuilder.BuildToys 搭的，这里按名字找）：
///   hanko        印章，原点在印面正中
///   ink_pad      印泥盒，印泥的面比它的原点高 PadTop（和 build-props.mjs 的 INK_PAD_TOP 一致）
///   memo_pad     便签本
///   memo_sheet   最上面那一张，印都盖在它上面、跟着它一起被抽走
///   Mark         一个印的样板（朱红的圈 + 圈里的字），平时不显示；每盖一次复制一个
/// 淡的印不是半透明，而是把颜色往纸色那边调：不透明的材质不用管先后遮挡。
/// </summary>
public class ToyStamp : DeskToy
{
    private const int InkPerDip = 3;
    private const int MaxQueued = 3;
    private const float PadTop = 0.0105f;
    private const float SheetTop = 0.0004f;
    private const float HopHeight = 0.032f;

    private static readonly Color Paper = new Color(0.965f, 0.933f, 0.863f);
    private static readonly Color Ink = new Color(0.72f, 0.16f, 0.12f);
    private static readonly float[] Strength = { 0.42f, 0.7f, 1f };       // 剩 1、2、3 次墨时盖出来多浓

    /// <summary>六个印各盖在便签的哪里（便签自己的坐标：x 左右，z 上下）。</summary>
    private static readonly Vector2[] Spots =
    {
        new Vector2(-0.015f, 0.020f), new Vector2(0.015f, 0.020f),
        new Vector2(-0.015f, -0.004f), new Vector2(0.015f, -0.004f),
        new Vector2(-0.015f, -0.028f), new Vector2(0.015f, -0.028f)
    };

    private Transform hanko;
    private Transform pad;
    private Transform sheet;
    private GameObject template;

    private Vector3 hankoRest;
    private Quaternion hankoUpright;
    private Vector3 sheetRest;
    private Quaternion sheetRestRotation;

    private readonly List<GameObject> marks = new List<GameObject>();
    private Coroutine run;
    private int ink;
    private int queued;
    private float lift;

    private void Awake()
    {
        hanko = transform.Find("hanko");
        pad = transform.Find("ink_pad");
        sheet = transform.Find("memo_sheet");
        var mark = transform.Find("Mark");

        if (hanko == null || pad == null || sheet == null || mark == null)
        {
            Debug.LogWarning("[ToyStamp] 印章这一套缺了东西（hanko / ink_pad / memo_sheet / Mark），点了不会有反应。", this);
            enabled = false;
            return;
        }

        template = mark.gameObject;
        hankoRest = hanko.position;
        hankoUpright = hanko.rotation;
        sheetRest = sheet.position;
        sheetRestRotation = sheet.rotation;
    }

    public override void Poke(Ray ray)
    {
        if (!enabled) { return; }

        queued = Mathf.Min(queued + 1, MaxQueued);
        if (run == null) { run = StartCoroutine(Run()); }
    }

    private void Update()
    {
        if (run != null) { return; }

        lift = Mathf.MoveTowards(lift, Pointed ? 1f : 0f, Time.deltaTime * 8f);
        hanko.position = hankoRest + Vector3.up * (0.006f * Mathf.SmoothStep(0f, 1f, lift));
    }

    private IEnumerator Run()
    {
        lift = 0f;

        while (queued > 0)
        {
            queued--;

            if (ink == 0)
            {
                yield return Hop(pad.position + Vector3.up * PadTop, 0.20f);
                DeskSounds.Play("squish", 0.7f, Random.Range(0.95f, 1.08f));
                yield return Press(0.0018f);
                ink = InkPerDip;
            }

            var spot = Spots[marks.Count] + Random.insideUnitCircle * 0.0035f;
            var target = sheet.TransformPoint(new Vector3(spot.x, SheetTop, spot.y));

            yield return Hop(target, 0.22f);
            DeskSounds.Play("thud", 0.85f, Random.Range(0.92f, 1.08f));
            Mark(target, Strength[ink - 1]);
            ink--;
            yield return Press(0f);

            if (marks.Count >= Spots.Length)
            {
                yield return Hop(hankoRest, 0.22f);
                yield return Tear();
            }
        }

        yield return Hop(hankoRest, 0.24f);
        run = null;
    }

    /// <summary>印章跳到 to：走一道弧线，身子朝要去的方向歪一点。</summary>
    private IEnumerator Hop(Vector3 to, float seconds)
    {
        var from = hanko.position;
        var way = Vector3.ProjectOnPlane(to - from, Vector3.up);
        if (way.magnitude < 0.001f && Mathf.Abs(to.y - from.y) < 0.001f) { yield break; }

        var axis = way.magnitude > 0.001f ? Vector3.Cross(Vector3.up, way.normalized) : Vector3.right;

        for (var time = 0f; time < seconds; time += Time.deltaTime)
        {
            var u = time / seconds;
            var arc = Mathf.Sin(Mathf.PI * u);
            var position = Vector3.Lerp(from, to, Mathf.SmoothStep(0f, 1f, u)) + Vector3.up * (HopHeight * arc);

            hanko.SetPositionAndRotation(position, Quaternion.AngleAxis(13f * arc, axis) * hankoUpright);
            yield return null;
        }

        hanko.SetPositionAndRotation(to, hankoUpright);
    }

    /// <summary>按一下：往下陷 sink（按进印泥里），身子压扁一点再弹回来。</summary>
    private IEnumerator Press(float sink)
    {
        var at = hanko.position;
        const float seconds = 0.13f;

        for (var time = 0f; time < seconds; time += Time.deltaTime)
        {
            var squeeze = Mathf.Sin(Mathf.PI * time / seconds);
            hanko.position = at + Vector3.down * (sink * squeeze);
            hanko.localScale = new Vector3(1f + 0.05f * squeeze, 1f - 0.08f * squeeze, 1f + 0.05f * squeeze);
            yield return null;
        }

        hanko.position = at;
        hanko.localScale = Vector3.one;
    }

    private void Mark(Vector3 where, float strength)
    {
        var mark = Instantiate(template, sheet);
        mark.transform.SetPositionAndRotation(where, sheet.rotation * Quaternion.Euler(0f, Random.Range(-28f, 28f), 0f));
        mark.SetActive(true);

        var color = Color.Lerp(Paper, Ink, strength);

        foreach (var renderer in mark.GetComponentsInChildren<Renderer>())
        {
            var text = renderer.GetComponent<TMPro.TMP_Text>();
            if (text != null) { text.color = color; } else { renderer.material.color = color; }
        }

        marks.Add(mark);
    }

    /// <summary>盖满了：最上面这一张带着印被抽走（往远处滑出画面），露出下面一张新的。</summary>
    private IEnumerator Tear()
    {
        var away = Camera.main != null
            ? Vector3.ProjectOnPlane(Camera.main.transform.forward, Vector3.up).normalized
            : transform.forward;

        yield return new WaitForSeconds(0.12f);
        DeskSounds.Play("swish", 0.7f, Random.Range(0.94f, 1.06f));

        const float seconds = 0.42f;
        var turn = Random.Range(-22f, 22f);

        for (var time = 0f; time < seconds; time += Time.deltaTime)
        {
            var u = time / seconds;
            sheet.SetPositionAndRotation(
                sheetRest + away * (0.5f * u * u) + Vector3.up * (0.004f * u),
                Quaternion.AngleAxis(turn * u, Vector3.up) * sheetRestRotation);
            yield return null;
        }

        foreach (var mark in marks)
        {
            foreach (var renderer in mark.GetComponentsInChildren<Renderer>())
            {
                if (renderer.GetComponent<TMPro.TMP_Text>() == null) { Destroy(renderer.material); }
            }

            Destroy(mark);
        }

        marks.Clear();
        sheet.SetPositionAndRotation(sheetRest, sheetRestRotation);
    }
}
