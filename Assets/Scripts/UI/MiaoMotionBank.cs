using System.Collections.Generic;
using Live2D.Cubism.Framework.Json;
using UnityEngine;

// 直接引用原模型的 motion3。只取头身和手势，不让文件里的眼口、物理和循环覆盖剧情表情。
public sealed class MiaoMotionBank : ScriptableObject
{
    [SerializeField] private GameObject origin, lolita;
    [SerializeField] private TextAsset[] motions;
    internal GameObject Outfit(string look) => look == "yui-origin" ? origin : lolita;
    private readonly Dictionary<string, Clip> clips = new();

    internal sealed class Clip
    {
        public float duration;
        public readonly Dictionary<string, AnimationCurve> curves = new();
    }

    internal Clip Get(string key)
    {
        if (string.IsNullOrEmpty(key)) return null;
        if (clips.TryGetValue(key, out var clip)) return clip;
        var file = System.Array.Find(motions, m => m != null && m.name == key + ".motion3");
        // 随模型提供的 v0 文件总点数统计与新版 SDK 约定不同。只读本地绑定并经构建检查的曲线。
        var json = file != null ? CubismMotion3Json.LoadFrom(file, shouldCheckMotionConsistency: false) : null;
        if (json == null)
        {
            Debug.LogWarning($"喵宇宙：无法读取模型动作 {key}");
            return clips[key] = null;
        }
        clip = new Clip { duration = json.Meta.Duration };
        foreach (var c in json.Curves)
        {
            if (c.Id is "ParamAngleX" or "ParamAngleY" or "ParamAngleZ" or
                "ParamBodyAngleX" or "ParamBodyAngleY" or "ParamBodyAngleZ" or
                "Param74" or "Param75" or "Param76" or "Param77" or "Param90" or
                "Param91" or "Param92" or "Param93" or "Param94" or "Param95" or "Param96")
                clip.curves[c.Id] = new AnimationCurve(CubismMotion3Json.ConvertCurveSegmentsToKeyframes(c.Segments));
        }
        return clips[key] = clip;
    }
}
