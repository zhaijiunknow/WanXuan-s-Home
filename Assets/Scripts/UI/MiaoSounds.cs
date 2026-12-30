using System;
using System.Collections.Generic;
using UnityEngine;

// 只属于当前 MainRoom。主音量由 AudioListener 控制；短音与窗雨独立，翻页不重启雨声。
internal sealed class MiaoSounds
{
    [Serializable] public class Message { public Cue payload; }
    [Serializable] public class Cue
    {
        public string name;
        public bool rain;
        public string music;
        public float musicGain;
        public bool reset;
        public bool fast;
    }

    // 两路轮换，第三首提前到来时只替换音量较小的那路。音乐音量不经过音效推子。
    private sealed class Deck
    {
        private readonly AudioSource source;
        public float Gain { get; private set; }
        public float Target;
        public string Track { get; private set; }

        public Deck(GameObject host)
        {
            source = host.AddComponent<AudioSource>();
            source.playOnAwake = false;
            source.loop = true;
            source.volume = 0;
        }

        public void Start(string name)
        {
            Stop();
            source.clip = Resources.Load<AudioClip>("MiaoMusic/" + name);
            if (source.clip == null) { Debug.LogWarning("配乐未找到：" + name); return; }
            Track = name;
            source.Play();
        }

        public void Tick(float volume, bool silence)
        {
            if (Track == null) return;
            float seconds = silence || (Target > 0 && Gain > Target) ? .85f : 2.2f;
            Gain = Mathf.MoveTowards(Gain, Target, Time.unscaledDeltaTime / seconds);
            source.volume = volume * Gain;
            if (Gain == 0 && Target == 0) Stop();
        }

        public void Stop()
        {
            Track = null;
            Target = Gain = 0;
            if (source == null) return;
            source.Stop();
            source.volume = 0;
            source.clip = null;
        }
    }

    private readonly Deck first, second;
    private void Score(string name, float gain)
    {
        first.Target = second.Target = 0;
        if (string.IsNullOrEmpty(name)) return;
        var deck = first.Track == name ? first : second.Track == name ? second :
            first.Gain <= second.Gain ? first : second;
        if (deck.Track != name) deck.Start(name);
        deck.Target = Mathf.Clamp01(gain);
    }

    private readonly Dictionary<string, AudioClip> clips = new();
    private readonly AudioSource foley, rain;
    private float wet;
    private bool raining, fast;

    public MiaoSounds(GameObject host)
    {
        foreach (var clip in Resources.LoadAll<AudioClip>("MiaoSfx")) clips[clip.name] = clip;
        foley = host.AddComponent<AudioSource>();
        rain = host.AddComponent<AudioSource>();
        foley.playOnAwake = rain.playOnAwake = false;
        rain.loop = true;
        if (clips.TryGetValue("rain", out var loop)) rain.clip = loop;
        rain.volume = 0;
        first = new Deck(host);
        second = new Deck(host);
    }

    public void Apply(Cue cue)
    {
        if (cue == null) return;
        if (cue.reset) Stop();
        fast = cue.fast; // 镜头走到一半开启快进时，也要静掉余下的脚步。
        raining = cue.rain && !fast;
        if (!fast && string.IsNullOrEmpty(cue.name)) Score(cue.music, cue.musicGain);
        if (!string.IsNullOrEmpty(cue.name)) Play(cue.name);
    }

    public void Play(string name)
    {
        if (fast || name == "rain" || !clips.TryGetValue(name, out var clip)) return;
        foley.volume = Mathf.Clamp01(UiSettingsStore.Current.seVolume);
        if (foley.volume > 0) foley.PlayOneShot(clip);
    }

    public void Tick()
    {
        float volume = Mathf.Clamp01(UiSettingsStore.Current.seVolume);
        float music = Mathf.Clamp01(UiSettingsStore.Current.bgmVolume);
        bool silence = first.Target == 0 && second.Target == 0;
        first.Tick(music, silence);
        second.Tick(music, silence);
        foley.volume = volume;
        wet = Mathf.MoveTowards(wet, raining ? 1 : 0, Time.unscaledDeltaTime / 1.2f);
        rain.volume = wet * volume;
        if (raining && !rain.isPlaying && rain.clip != null) rain.Play();
        if (!raining && wet <= 0 && rain.isPlaying) rain.Stop();
    }

    public void Stop()
    {
        first.Stop();
        second.Stop();
        raining = false;
        wet = 0;
        if (foley != null) foley.Stop();
        if (rain != null) rain.Stop();
    }
}
