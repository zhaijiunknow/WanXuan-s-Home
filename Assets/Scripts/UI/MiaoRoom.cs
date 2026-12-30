using System.Collections.Generic;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

// MainRoom 的实景机位和灯光。步行走门洞，跨时空先淡出，同一房间内小幅推拉；不动 World 预制体和共享材质。
internal sealed class MiaoRoom
{
    private readonly Camera camera;
    private readonly DeskMenu desk;
    private readonly Scene scene;
    private readonly Vector3 origin;
    private readonly Quaternion rotation;
    private readonly float fov, ambient;
    private readonly Material sky, stageSky;
    private readonly List<Lamp> lamps = new();
    private readonly List<(MeshRenderer mesh, MaterialPropertyBlock original, MaterialPropertyBlock night)> surfaces = new();
    private string room, effect;
    private float elapsed, targetFov, sun;
    private Vector3 targetPosition;
    private Quaternion targetRotation;
    private bool moving, snap;
    private MiaoWalk walk;
    private Image curtain;
    private float opacity, fadeOutTime;
    private bool turning;
    private Quaternion turnFrom;
    public bool WaitingForCut { get; private set; }

    private sealed class Lamp
    {
        public readonly Light light;
        public readonly Color color;
        public readonly float intensity, range;
        public readonly Vector3 position;
        public Lamp(Light source)
        {
            light = source;
            color = source.color;
            intensity = source.intensity;
            range = source.range;
            position = source.transform.position;
        }
        public void Restore()
        {
            if (light == null) return;
            light.color = color;
            light.intensity = intensity;
            if (light.type == LightType.Point)
            {
                light.range = range;
                light.transform.position = position;
            }
        }
    }

    private readonly MiaoSounds sounds;

    public MiaoRoom(Camera main, MiaoSounds sounds)
    {
        this.sounds = sounds;
        camera = main;
        scene = main.gameObject.scene;
        desk = Object.FindFirstObjectByType<DeskMenu>();
        origin = main.transform.position;
        rotation = main.transform.rotation;
        fov = main.fieldOfView;
        ambient = RenderSettings.ambientIntensity;
        sky = RenderSettings.skybox;
        if (sky != null && sky.HasProperty("_Exposure"))
            stageSky = new Material(sky) { hideFlags = HideFlags.HideAndDontSave };
        foreach (var l in Object.FindObjectsByType<Light>(FindObjectsSortMode.None))
            if (l.gameObject.scene == scene && l.enabled) lamps.Add(new Lamp(l));
        // 玻璃反射探针里烘着白天的太阳，单调天空曝光去不掉；只处理本户窗和吊灯。
        var window = new Vector3(1.37f,.48f,-5.1f);
        var ceiling = new Vector3(1.37f,1.49f,-7.8f);
        foreach (var r in Object.FindObjectsByType<MeshRenderer>(FindObjectsSortMode.None))
        {
            if (r.gameObject.scene != scene) continue;
            var centre = r.bounds.center;
            bool glass = (centre - window).sqrMagnitude < 1.5f && r.name.StartsWith("window01_") && r.name.EndsWith("_trans");
            if (!glass && ((centre - ceiling).sqrMagnitude > .25f || r.name != "lamp_ceiling04_2 (1)")) continue;
            var original = new MaterialPropertyBlock();
            var night = new MaterialPropertyBlock();
            r.GetPropertyBlock(original);
            r.GetPropertyBlock(night);
            if (glass) night.SetFloat("_Smoothness", .26f);
            else night.SetColor("_EmissionColor", Color.black);
            surfaces.Add((r, original, night));
        }
    }

    private void NightSurfaces(bool dim)
    {
        foreach (var (mesh, original, night) in surfaces)
            if (mesh != null) mesh.SetPropertyBlock(dim ? night : original.isEmpty ? null : original);
    }

    public void Play(string next, string shot, string accent, float walkSeconds, bool instant)
    {
        string previous = room;
        room = next;
        bool changed = previous != room;
        if (effect != null) SetSun(0);
        effect = !instant && (accent == "thunder" || accent == "breakout") ? accent : null;
        elapsed = 0;
        // 两次暗号把人物和背景对到同一位置，只变光线和服饰。
        var (position, pitch, yaw) = room switch
        {
            "door" or "sunny-door" or "morning-door" => (new Vector3(-3.95f,.48f,-10.43f), 2f,-110f),
            "kitchen" => (new Vector3(-1.8f,.62f,-7.15f), 6f,-74f),
            "desk" => (new Vector3(-6.75f,.6f,-7.7f), 6f,58f),
            "bed" => (new Vector3(-5.8f,.54f,-8.7f), 9f,-35f),
            "rain" or "star" or "empty" => (new Vector3(.15f,.29f,-9.57f), 3f,44f),
            "dusk" or "rift" => (new Vector3(.04f,.32f,-9.88f), 1f,40f),
            "dream" or "hush" => (new Vector3(.12f,.48f,-9.66f), -9f,49f),
            "perfect" => (new Vector3(.08f,.4f,-9.8f), 0f,47f),
            _ => (origin, 0f,38.5f)
        };
        targetRotation = Quaternion.Euler(pitch, yaw, 0);
        targetFov = shot switch { "close" => 48, "far" => 60, "peek" => 57, _ => 54 };
        targetPosition = position + targetRotation * Vector3.forward * (shot == "close" ? .085f : 0);
        moving = true;
        snap = instant || previous == null;
        if (snap)
        {
            walk = null;
            if (changed || WaitingForCut) LightRoom();
            WaitingForCut = false;
            SetCurtain(0);
            if (camera != null && !InSettings) Settle();
            return;
        }
        if (!changed) return; // 手动翻页可以改景别，不能把半途的脚步或换场重新计时。
        walk = null;
        if (!WaitingForCut && !InSettings && walkSeconds > 0 &&
            (previous, room) is ("midnight", "door") or ("sunny", "sunny-door") or ("morning", "morning-door"))
        {
            walk = new MiaoWalk(camera.transform, targetPosition, targetRotation, walkSeconds);
            LightRoom();
        }
        else if (!WaitingForCut && (previous, room) is ("rain", "star") or ("dream", "rift") or ("rift", "dream") or ("dream", "hush"))
        {
            // 裂口和星光有自己的出场特效，不用黑幕打断。
            LightRoom();
        }
        else
        {
            // 新目标覆盖尚未落地的转场，沿用当前遮罩透明度。
            WaitingForCut = true;
            turning = previous == "door" && room == "midnight";
            turnFrom = camera.transform.rotation;
            fadeOutTime = turning ? .68f : room == "empty" ? .18f : .32f;
        }
    }

    private bool InSettings => desk != null && desk.ControlsCamera;

    private void Settle()
    {
        camera.transform.SetPositionAndRotation(targetPosition, targetRotation);
        camera.fieldOfView = targetFov;
        moving = false;
    }

    // Canvas 在房间、立绘之上，网页纸条（100）之下，不吃点击，不随场景保存。
    private void SetCurtain(float value)
    {
        opacity = value;
        if (curtain == null)
        {
            if (value <= 0) return;
            var host = new GameObject("MiaoCut", typeof(RectTransform), typeof(Canvas));
            var canvas = host.GetComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            canvas.sortingOrder = 90;
            curtain = new GameObject("Fade", typeof(RectTransform), typeof(Image)).GetComponent<Image>();
            curtain.transform.SetParent(host.transform, false);
            curtain.rectTransform.anchorMin = Vector2.zero;
            curtain.rectTransform.anchorMax = Vector2.one;
            curtain.rectTransform.sizeDelta = Vector2.zero;
            curtain.raycastTarget = false;
        }
        curtain.enabled = value > 0;
        curtain.color = new Color(0,0,0,Mathf.SmoothStep(0,1,value));
    }

    public void Tick()
    {
        if (camera == null) return;
        if (InSettings)
        {
            if (curtain != null) curtain.enabled = false;
            return;
        }
        float dt = Time.unscaledDeltaTime;
        var tr = camera.transform;
        if (WaitingForCut)
        {
            SetCurtain(Mathf.Min(1, opacity + dt / fadeOutTime));
            if (turning) tr.rotation = Quaternion.Slerp(turnFrom, targetRotation, .44f * opacity * opacity);
            if (opacity < 1) return;
            WaitingForCut = false;
            LightRoom();
            Settle();
            if (turning)
            {
                tr.rotation = targetRotation * Quaternion.Euler(0,-18,0);
                moving = true;
            }
            return;
        }
        if (opacity > 0) SetCurtain(Mathf.Max(0, opacity - dt / .46f));
        if (moving)
        {
            float blend = 1 - Mathf.Exp(-dt * 5);
            camera.fieldOfView = Mathf.Lerp(camera.fieldOfView, targetFov, blend);
            if (walk != null)
            {
                // 若途中翻到近景，走完后从门边继续推近，不跳过最后一段。
                if (walk.Tick(tr, dt, sounds)) walk = null;
            }
            else if (snap || (Mathf.Abs(camera.fieldOfView - targetFov) < .005f &&
                (tr.position - targetPosition).sqrMagnitude < .000001f && Quaternion.Angle(tr.rotation,targetRotation) < .02f)) Settle();
            else tr.SetPositionAndRotation(Vector3.Lerp(tr.position, targetPosition, blend), Quaternion.Slerp(tr.rotation, targetRotation, blend));
        }
        if (effect == null) return;
        elapsed += dt;
        bool thunder = effect == "thunder";
        float phase = (elapsed - (thunder ? .26f : .82f)) / (thunder ? .26f : .4f);
        SetSun(Mathf.SmoothStep(thunder ? .54f : .86f, 0, Mathf.Abs(phase)));
        if (phase >= 1) effect = null;
    }

    private void SetSun(float flash)
    {
        foreach (var lamp in lamps)
            if (lamp.light != null && lamp.light.type == LightType.Directional)
                lamp.light.intensity = lamp.intensity * (sun + flash);
    }

    private void LightRoom()
    {
        // 平行光、环境、天空曝光、室内灯。夜景保留窗外冷光和局部暖色光源。
        var values = room switch
        {
            "midnight" or "door" => (.08f,.17f,.025f,.46f),
            "rain" => (.11f,.15f,.015f,.15f),
            "star" => (.04f,.07f,.008f,.06f),
            "kitchen" => (.12f,.22f,.04f,.23f),
            "bed" => (.56f,.73f,.82f,.29f),
            "empty" => (.41f,.56f,.61f,.19f),
            "dusk" => (.46f,.58f,.47f,.58f),
            "sunny" or "sunny-door" or "desk" => (.88f,.86f,1f,.35f),
            "rift" => (.32f,.42f,.38f,.29f),
            "dream" or "hush" => (1.12f,1.05f,1.25f,.88f),
            "perfect" => (1f,1f,1.12f,.6f),
            _ => (.72f,.81f,.93f,.32f)
        };
        var (day, fill, exposure, local) = values;
        bool night = exposure < .1f;
        var cool = new Color(.45f,.64f,1);
        var warm = new Color(1,.63f,.36f);
        var daylight = room switch
        {
            "dusk" => warm,
            "sunny" or "sunny-door" or "desk" or "dream" or "hush" => new Color(1,.88f,.69f),
            "bed" or "empty" => new Color(.76f,.87f,1),
            _ => night || room == "rift" ? cool : Color.white
        };
        sun = day;
        RenderSettings.ambientIntensity = ambient * fill;
        if (stageSky != null)
        {
            stageSky.SetFloat("_Exposure", sky.GetFloat("_Exposure") * exposure);
            if (sky.HasProperty("_SunSize")) stageSky.SetFloat("_SunSize", night ? 0 : sky.GetFloat("_SunSize"));
            RenderSettings.skybox = stageSky;
        }
        NightSurfaces(night || room == "rift");
        foreach (var lamp in lamps)
        {
            lamp.Restore();
            var l = lamp.light;
            if (l == null) continue;
            bool directional = l.type == LightType.Directional;
            float strength = directional ? day : local;
            Color tint = directional ? daylight : warm;
            if (room is "rain" or "star" or "empty" or "rift")
            {
                tint = cool;
                if (l.name == "Point Light")
                {
                    l.transform.position = new Vector3(1.94f,.02f,-6.72f);
                    l.range = 3;
                    strength = room == "rain" ? .76f : .52f;
                    tint = room == "rain" ? new Color(1,.55f,.29f) : new Color(.25f,.67f,1);
                }
            }
            else if (room == "kitchen" && (l.type == LightType.Spot || l.name is "Point Light (1)" or "Point Light (8)")) strength = .94f;
            else if (room == "door" && l.name == "Point Light (7)") strength = .8f;
            else if (room == "bed" && l.name == "Point Light (3)") { strength = .46f; tint = daylight; }
            l.color = lamp.color * tint;
            l.intensity = lamp.intensity * strength;
        }
    }

    public void Dispose()
    {
        if (camera != null)
        {
            camera.transform.SetPositionAndRotation(origin, rotation);
            camera.fieldOfView = fov;
        }
        foreach (var lamp in lamps) lamp.Restore();
        NightSurfaces(false);
        if (scene == SceneManager.GetActiveScene())
        {
            RenderSettings.ambientIntensity = ambient;
            if (RenderSettings.skybox == stageSky) RenderSettings.skybox = sky;
        }
        if (curtain != null) Object.Destroy(curtain.canvas.gameObject);
        if (stageSky != null) Object.Destroy(stageSky);
    }
}
