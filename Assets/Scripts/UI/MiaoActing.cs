using System.Collections.Generic;
using Live2D.Cubism.Core;
using Live2D.Cubism.Rendering;
using UnityEngine;

// 只管 MainRoom 里的林悠怡。机位只动立绘的正交相机，不动房间、茶杯镜头或模型根节点。
// 常态（脸、景别）可直接恢复；短动作都由当前步自己的时钟采样，翻页即取消。
internal sealed class MiaoActing
{
    private readonly GameObject model;
    private readonly MiaoMotionBank bank;
    private MiaoMotionBank.Clip clip;
    private readonly CubismRenderController render;
    private readonly Camera camera;
    private readonly Vector3 origin;
    private readonly float size;
    private readonly Dictionary<string, CubismParameter> parameters = new();
    private bool active, leaving, earsDriven;
    private string gesture, face;
    private float time, clock;
    private Vector3 framing, target;
    private Vector4 mood, goal; // 嘴角、眉形、眼睑、视线高度

    public MiaoActing(GameObject portrait, MiaoMotionBank motions)
    {
        model = portrait;
        render = model.GetComponent<CubismRenderController>();
        var cubism = model.GetComponent<CubismModel>();
        if (cubism != null && cubism.Parameters != null)
            foreach (var p in cubism.Parameters)
                if (p != null) parameters[p.Id] = p;
        bank = motions;
        var parent = model.transform.parent;
        if (parent == null) return;
        foreach (var c in parent.GetComponentsInChildren<Camera>(true))
        {
            if (!c.orthographic || !c.CompareTag("Live2DCamera")) continue;
            camera = c;
            origin = c.transform.localPosition;
            size = c.orthographicSize;
            break;
        }
    }

    public void Reset()
    {
        if (!active) return;
        active = leaving = false;
        StopMotion();
        if (camera != null) { camera.orthographicSize = size; camera.transform.localPosition = origin; }
        if (render != null) render.Opacity = 1;
        ApplyFace(new Vector4(0, 0, 1, 0), 0, 0, 0, 0, 0, 0);
    }

    public void Play(string expression, string shot, string action, string motion, bool instant)
    {
        if (model == null) return;
        StopMotion();
        gesture = instant ? null : action;
        time = 0;
        if (expression == "hidden")
        {
            leaving = active && model.activeSelf && (gesture == "fade" || gesture == "duck");
            if (!leaving) { Reset(); model.SetActive(false); }
            return;
        }
        leaving = false;
        face = expression;
        if (!instant && bank != null) clip = bank.Get(motion);
        goal = face switch
        {
            "idle" => new Vector4(.06f, -.12f, .67f, -.21f),
            "happy" => new Vector4(.96f, .2f, .94f, .05f),
            "smile" => new Vector4(.83f, -.16f, .84f, 0),
            "perfect" => new Vector4(1, .16f, .91f, 0),
            "shy" => new Vector4(.24f, -.38f, .82f, -.26f),
            "sad" => new Vector4(-.58f, -.72f, .83f, -.36f),
            "listen" => new Vector4(-.25f, -.5f, 1, .09f),
            "angry" => new Vector4(-.64f, .7f, .87f, 0),
            "surprised" => new Vector4(-.12f, .18f, 1.18f, .03f),
            _ => new Vector4(.03f, 0, 1, 0)
        };
        // x/y 以可视高度为单位。推近时锁住头顶留白，而非以腰部为中心放大。
        target = shot switch
        {
            "close" => new Vector3(0, 0, 1.18f),
            "far" => new Vector3(.115f, -.10f, .82f),
            "peek" => new Vector3(.06f, -.37f, .92f),
            _ => new Vector3(0, 0, 1)
        };
        if (!active || instant) { mood = goal; framing = target; }
        if (!model.activeSelf) model.SetActive(true);
        active = true;
        if (render != null) render.Opacity = 1;
    }

    // 平滑的单次脉冲，不依赖帧率。
    private float Pulse(float centre, float width)
    {
        return Mathf.SmoothStep(1, 0, Mathf.Abs(time - centre) / width);
    }

    public void Tick()
    {
        if (!active || model == null) return;
        var dt = Mathf.Min(.08f, Time.unscaledDeltaTime);
        time += dt;
        clock += dt;
        framing = Vector3.Lerp(framing, target, 1 - Mathf.Exp(-dt * 6));
        mood = Vector4.Lerp(mood, goal, 1 - Mathf.Exp(-dt * 9));
        float x = framing.x, y = framing.y, zoom = framing.z, alpha = 1;
        float tilt = 0, nod = 0, glance = face == "shy" ? .53f : 0;
        float blink = 0, smile = face == "smile" ? .46f : 0, ears = 0;
        if (leaving)
        {
            bool duck = gesture == "duck";
            var t = Mathf.SmoothStep(0, 1, time / (duck ? .34f : .95f));
            if (t >= 1) { Reset(); model.SetActive(false); return; }
            alpha = 1 - t;
            y -= t * (duck ? .66f : .27f);
            x += t * (duck ? .24f : 0);
            if (!duck) zoom *= 1 - .68f * t;
        }
        switch (gesture)
        {
            case "rush": x -= .16f * Pulse(0,.31f); y -= .19f * Pulse(0,.29f); tilt = -9 * Pulse(.12f,.3f); break;
            case "rise": y -= .14f * Pulse(0,.78f); alpha = 1 - Pulse(0,.56f); break;
            case "peek": y -= .19f * Pulse(0,.37f); tilt = 12 * Pulse(.36f,.57f); break;
            case "slip": x -= .13f * Pulse(.27f,.3f); tilt = 15 * Pulse(.26f,.3f) - 7 * Pulse(.65f,.28f); break;
            case "flinch": y += .022f * Pulse(.10f,.12f); nod = -9 * Pulse(.24f,.2f); blink = Pulse(.12f,.11f); break;
            case "boast": case "nod": nod = -8 * Pulse(.16f,.16f) + 10 * Pulse(.43f,.32f); break;
            case "avert": case "shy": glance = -.8f * Pulse(.48f,.62f); nod = -10 * Pulse(.56f,.66f); break;
            case "tilt": // 约定、回收：同一次眨眼，左右各动一下，第二下轻些。
                blink = Pulse(.17f,.105f); ears = Pulse(.38f,.16f) - .8f * Pulse(.65f,.17f);
                tilt = 8 * Pulse(.41f,.24f) - 5 * Pulse(.72f,.23f); break;
            case "laugh":
                blink = Pulse(.42f,.47f); smile = Mathf.Max(smile, blink);
                nod = -9 * Pulse(.19f,.18f) - 5 * Pulse(.47f,.17f); tilt = 6 * Pulse(.5f,.58f); break;
            case "flicker": alpha = 1 - .37f * Pulse(.27f,.13f) - .22f * Pulse(.53f,.08f); break;
            case "pull": tilt = -11 * Pulse(.32f,.37f); break;
            case "catch": case "reach": zoom += .095f * Pulse(.26f,.3f); nod = -8 * Pulse(.24f,.31f); break;
        }
        if (render != null) render.Opacity = alpha;
        if (camera != null)
        {
            camera.orthographicSize = size / zoom;
            camera.transform.localPosition = origin + Vector3.up * (.91f * (size - camera.orthographicSize))
                - new Vector3(x, y, 0) * (2 * camera.orthographicSize);
        }
        // C 线的替身不再有下意识的歪头和视线游移。
        if (face != "perfect")
        {
            tilt += 1.4f * Mathf.Sin(clock * 1.64f);
            glance += .06f * Mathf.Sin(clock * 2.1f);
        }
        var cycle = clock % 4.63f;
        blink = Mathf.Max(blink, Mathf.SmoothStep(1, 0, Mathf.Abs(cycle - 3.82f) / .11f));
        if (clip != null && time >= MotionEnd) StopMotion();
        ApplyFace(mood, tilt, nod, glance, blink, smile, ears);
        SampleMotion();
    }

    private void StopMotion()
    {
        if (clip == null) return;
        foreach (var key in clip.curves.Keys) Set(key, 0);
        clip = null;
    }

    private float MotionEnd => Mathf.Min(2.85f, clip.duration / 1.65f);

    private void SampleMotion()
    {
        if (clip == null) return;
        var end = MotionEnd;
        var weight = Mathf.SmoothStep(0, 1, time / .18f) * Mathf.SmoothStep(0, 1, (end - time) / .38f);
        foreach (var (key, curve) in clip.curves)
        {
            var value = curve.Evaluate(time * 1.65f) * weight;
            // 头身叠加在本帧的表情上；手臂完全跟随原动作，不叠加上一帧的值。
            if (key.Contains("Angle") && parameters.TryGetValue(key, out var p)) value = p.Value + value * .55f;
            Set(key, value);
        }
    }

    private void ApplyFace(Vector4 m, float tilt, float nod, float glance, float blink, float smile, float ears)
    {
        Set("ParamAngleX", glance * 18); Set("ParamAngleY", nod + m.w * 15); Set("ParamAngleZ", tilt);
        Set("ParamBodyAngleX", 0); Set("ParamBodyAngleY", 0); Set("ParamBodyAngleZ", tilt * .32f);
        Set("ParamEyeBallX", glance); Set("ParamEyeBallY", m.w);
        Set("ParamEyeLOpen", m.z * (1 - blink)); Set("ParamEyeROpen", m.z * (1 - blink));
        Set("ParamEyeLSmile", smile); Set("ParamEyeRSmile", smile);
        Set("ParamBrowLForm", m.y); Set("ParamBrowRForm", m.y);
        Set("ParamBrowLY", m.z - 1); Set("ParamBrowRY", m.z - 1);
        Set("ParamMouthForm", m.x);
        Set("ParamCheek", active && face == "shy" ? .6f : 0);
        // 三套模型共用的耳朵参数：左右独立旋转，未触发时让模型自己的物理继续工作。
        if (ears != 0 || earsDriven)
        {
            Set("Param45", Mathf.Max(0, ears) * .8f);
            Set("Param50", Mathf.Min(0, ears) * .8f);
            earsDriven = ears != 0; // 动作收尾或玩家翻页时归零一次，再交还物理。
        }
    }

    private void Set(string name, float value)
    {
        if (parameters.TryGetValue(name, out var parameter) && parameter != null)
            parameter.Value = Mathf.Clamp(value, parameter.MinimumValue, parameter.MaximumValue);
    }
}
