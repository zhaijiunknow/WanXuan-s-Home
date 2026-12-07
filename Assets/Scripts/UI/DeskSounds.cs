using System;
using System.Collections.Generic;
using UnityEngine;

/// <summary>
/// 桌上小玩意的声音。工程里没有音效素材，这几个短促的声音是开始时现算出来的（几个衰减的正弦波加一点噪声）。
/// 音量跟设置里的「音效」走（主音量由 AudioListener 统一管）。
///
/// 有哪些：
///   tap     手指碰了一下硬纸壳的东西（不倒翁）
///   thud    印章按在纸上
///   squish  印章按进印泥
///   swish   抽走一张纸
///   ting    硬币被弹起来
///   clink   硬币落在木桌上
///   rattle  硬币在桌上转着停下来：一串越来越密、越来越轻的碰撞
/// 以后有了正式的音效素材，换掉 Make 里对应的那一项就行，调用的地方不用动。
/// </summary>
public static class DeskSounds
{
    private const int Rate = 44100;
    private const int Voices = 4;         // 同时最多响几个；各自有各自的音高

    private static readonly Dictionary<string, AudioClip> clips = new Dictionary<string, AudioClip>();
    private static AudioSource[] sources;
    private static int next;

    public static void Play(string name, float volume = 1f, float pitch = 1f)
    {
        var loudness = volume * Mathf.Clamp01(UiSettingsStore.Current.seVolume);
        if (loudness <= 0.001f) { return; }

        // 换场景时那个物体跟着没了，下次要响再建。
        if (sources == null || sources[0] == null)
        {
            var host = new GameObject("DeskSounds");
            sources = new AudioSource[Voices];

            for (var i = 0; i < Voices; i++)
            {
                sources[i] = host.AddComponent<AudioSource>();
                sources[i].playOnAwake = false;
            }
        }

        if (!clips.TryGetValue(name, out var clip) || clip == null)
        {
            clip = Make(name);
            clips[name] = clip;
        }

        if (clip == null) { return; }

        var source = sources[next];
        next = (next + 1) % Voices;

        source.pitch = pitch;
        source.PlayOneShot(clip, loudness);
    }

    private static AudioClip Make(string name)
    {
        var noise = new System.Random(name.GetHashCode());
        Func<float> hiss = () => (float)(noise.NextDouble() * 2.0 - 1.0);

        switch (name)
        {
            case "tap":
                return Bake(name, 0.10f, t => (Tone(310f, t) * 0.6f + Tone(545f, t) * 0.3f) * Fade(t, 55f) + hiss() * 0.25f * Fade(t, 240f));

            case "thud":
                return Bake(name, 0.20f, t => Sweep(125f, 70f, 0.2f, t) * Fade(t, 26f) + hiss() * 0.3f * Fade(t, 300f));

            case "squish":
            {
                var soft = 0f;
                return Bake(name, 0.14f, t =>
                {
                    soft += (hiss() - soft) * 0.08f;      // 只留噪声里低的那一部分
                    return soft * 2.2f * Fade(t, 30f) + Tone(170f, t) * 0.25f * Fade(t, 45f);
                });
            }

            case "swish":
            {
                var low = 0f;
                var lower = 0f;
                return Bake(name, 0.34f, t =>
                {
                    var raw = hiss();
                    low += (raw - low) * 0.35f;
                    lower += (raw - lower) * 0.04f;
                    var swell = Mathf.Sin(Mathf.PI * Mathf.Clamp01(t / 0.34f));
                    return (low - lower) * swell * swell;      // 中间那一段频率的噪声，先起后落
                });
            }

            case "ting":
                return Bake(name, 0.65f, t => Ring(t) + hiss() * 0.2f * Fade(t, 400f));

            case "clink":
                return Bake(name, 0.20f, t => Clink(t));

            case "rattle":
                return Bake(name, 0.62f, t =>
                {
                    // 每一下比上一下来得早一点、轻一点。
                    var sum = 0f;
                    var at = 0f;
                    var gap = 0.105f;
                    var strength = 1f;

                    for (var i = 0; i < 14 && at <= t; i++)
                    {
                        sum += Clink(t - at) * strength;
                        at += gap;
                        gap *= 0.80f;
                        strength *= 0.84f;
                    }

                    return sum;
                });
        }

        Debug.LogWarning("[DeskSounds] 没有叫 " + name + " 的声音。");
        return null;
    }

    /// <summary>金属的余音：几个互不成倍数的高音，越高的灭得越快。</summary>
    private static float Ring(float t)
    {
        return Tone(2960f, t) * 0.50f * Fade(t, 7f) + Tone(4480f, t) * 0.35f * Fade(t, 9f)
            + Tone(6890f, t) * 0.20f * Fade(t, 13f) + Tone(9100f, t) * 0.10f * Fade(t, 18f);
    }

    /// <summary>硬币磕在木头上的一下。</summary>
    private static float Clink(float t)
    {
        return (Tone(3400f, t) * 0.5f + Tone(5230f, t) * 0.3f) * Fade(t, 38f) + Tone(150f, t) * 0.5f * Fade(t, 60f);
    }

    private static float Tone(float frequency, float t)
    {
        return Mathf.Sin(2f * Mathf.PI * frequency * t);
    }

    /// <summary>音高在 duration 秒里从 from 滑到 to。</summary>
    private static float Sweep(float from, float to, float duration, float t)
    {
        return Mathf.Sin(2f * Mathf.PI * (from * t + (to - from) * t * t / (2f * duration)));
    }

    private static float Fade(float t, float rate)
    {
        return Mathf.Exp(-t * rate);
    }

    /// <summary>把一个"第 t 秒的波形是多少"的函数算成一段声音。最响处压到 0.8，结尾 5 毫秒收到零，免得有"啪"的一声。</summary>
    private static AudioClip Bake(string name, float seconds, Func<float, float> wave)
    {
        var samples = new float[Mathf.CeilToInt(seconds * Rate)];
        var peak = 0.0001f;

        for (var i = 0; i < samples.Length; i++)
        {
            samples[i] = wave(i / (float)Rate);
            peak = Mathf.Max(peak, Mathf.Abs(samples[i]));
        }

        var tail = Mathf.Min(samples.Length, Rate / 200);

        for (var i = 0; i < samples.Length; i++)
        {
            var close = Mathf.Min(1f, (samples.Length - 1 - i) / (float)tail);
            samples[i] *= 0.8f / peak * close;
        }

        var clip = AudioClip.Create("desk_" + name, samples.Length, 1, Rate, false);
        clip.SetData(samples, 0);
        return clip;
    }
}
