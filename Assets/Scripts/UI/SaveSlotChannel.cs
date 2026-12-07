using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

/// <summary>
/// 手动存档的桥接。游戏页的「记录」页（翻开的笔记本，WebUI/app.js 的 book 那一节）靠它存、读、删。
///
///   收  save.peek             要翻开本子了：先把现在的画面截下来留着（还没存），回 save.peeked { ok, image }。
///                             为什么要先截：本子一翻开就盖住了画面，那时再截，截到的是本子。
///   收  save.request          记下来：用刚才留着的那张（还在同一步的话），没有就现截。
///                             回 save.done { ok, count }，接着再发一次 save.slots。
///   收  save.list             回 save.slots { max, slots: [{ id, stepId, title, time, image }] }，新的在前。
///   收  save.delete { id }    擦掉一条，回 save.slots。
///   收  save.load { id }      回 story.start { stepId, engine }：网页收到就从那一步接着走（不换场景）。
///
/// image 是给网页用的地址（saves/文件名）：WebUiServer 把存档目录挂在了 /saves/ 下。
/// 和其它通道一样靠 AutoInstall 自动挂到有网页的场景上；只有游戏场景里有剧情在跑时才真的会存。
/// 主菜单的笔记本（DeskMenu）直接读 SaveSlotStore，不经过这里。
/// </summary>
public class SaveSlotChannel : MonoBehaviour
{
    private const int PictureWidth = 480;
    private const int PictureHeight = 270;
    private const string PeekFile = "_now.png";

    private WebUiBridge bridge;
    private bool busy;

    private Texture2D peeked;         // 翻开本子之前截的那张
    private string peekedStep;        // 截它的时候读到哪一步

    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
    private static void AutoInstall()
    {
        UwbAutoInstall.Register(() => UwbAutoInstall.Attach<SaveSlotChannel>("SaveSlotChannel"));
    }

    private void Update()
    {
        var current = WebUiBridge.Instance;
        if (current == bridge) { return; }

        if (bridge != null) { bridge.MessageReceived -= HandleMessage; }
        bridge = current;
        if (bridge != null) { bridge.MessageReceived += HandleMessage; }
    }

    private void OnDestroy()
    {
        if (bridge != null) { bridge.MessageReceived -= HandleMessage; }
        if (peeked != null) { Destroy(peeked); }
    }

    private void HandleMessage(string json)
    {
        switch (WebUiBridge.ReadType(json))
        {
            case "save.peek":
                if (!busy) { StartCoroutine(Peek()); }
                break;

            case "save.request":
                if (!busy) { StartCoroutine(Save()); }
                break;

            case "save.list":
                PostSlots();
                break;

            case "save.delete":
                SaveSlotStore.Remove(IdOf(json));
                PostSlots();
                break;

            case "save.load":
                var slot = SaveSlotStore.Find(IdOf(json));
                if (slot != null)
                {
                    bridge.Post("story.start", JsonUtility.ToJson(new StartPayload { stepId = slot.stepId, engine = slot.engine ?? string.Empty }));
                }
                break;
        }
    }

    private IEnumerator Peek()
    {
        if (string.IsNullOrEmpty(WebStoryDriver.Current.stepId))
        {
            bridge.Post("save.peeked", "{\"ok\":false}");
            yield break;
        }

        busy = true;
        var stepId = WebStoryDriver.Current.stepId;

        yield return new WaitForEndOfFrame();      // 等这一帧画完再截，截到的才是玩家看到的画面

        if (peeked != null) { Destroy(peeked); }
        peeked = Capture();
        peekedStep = stepId;

        var image = string.Empty;
        try
        {
            Directory.CreateDirectory(SaveSlotStore.Folder);
            File.WriteAllBytes(Path.Combine(SaveSlotStore.Folder, PeekFile), peeked.EncodeToPNG());
            image = Address(PeekFile);
        }
        catch (Exception exception)
        {
            Debug.LogWarning($"[SaveSlotChannel] 现在这张画面写不出来，本子上那张照片会是空的：{exception.Message}");
        }

        busy = false;
        if (bridge != null) { bridge.Post("save.peeked", JsonUtility.ToJson(new PeekPayload { ok = true, image = image })); }
    }

    private IEnumerator Save()
    {
        // 读到哪了由网页报上来（WebStoryDriver）。没有剧情在跑就存不了。
        var at = WebStoryDriver.Current;

        if (string.IsNullOrEmpty(at.stepId))
        {
            bridge.Post("save.done", "{\"ok\":false}");
            yield break;
        }

        busy = true;
        var stepId = at.stepId;
        var title = at.title;
        var engine = at.engine;

        // 翻开本子之前留着的那张还对得上（还在同一步）就用它；否则现截。
        var kept = peeked != null && peekedStep == stepId;
        Texture2D picture;

        if (kept)
        {
            picture = peeked;
        }
        else
        {
            yield return new WaitForEndOfFrame();
            picture = Capture();
        }

        SaveSlotStore.Add(stepId, title, engine, picture);
        if (!kept) { Destroy(picture); }

        busy = false;
        if (bridge == null) { yield break; }

        bridge.Post("save.done", "{\"ok\":true,\"count\":" + SaveSlotStore.All.Count + "}");
        PostSlots();
    }

    private void PostSlots()
    {
        if (bridge == null) { return; }

        var payload = new SlotsPayload { max = SaveSlotStore.Max };

        foreach (var slot in SaveSlotStore.All)
        {
            payload.slots.Add(new SlotInfo { id = slot.id, stepId = slot.stepId, title = slot.title, time = slot.time, image = Address(slot.image) });
        }

        bridge.Post("save.slots", JsonUtility.ToJson(payload));
    }

    /// <summary>存档目录里的一个文件，网页该用什么地址取。后面带个时间，免得浏览器拿旧的那张。</summary>
    private static string Address(string file)
    {
        return string.IsNullOrEmpty(file) ? string.Empty : "saves/" + file + "?t=" + DateTime.Now.Ticks;
    }

    private static string IdOf(string json)
    {
        var message = JsonUtility.FromJson<IdMessage>(json);
        return message != null && message.payload != null ? message.payload.id : null;
    }

    private static Texture2D Capture()
    {
        var full = ScreenCapture.CaptureScreenshotAsTexture();
        var small = Shrink(full);
        Destroy(full);
        return small;
    }

    private static Texture2D Shrink(Texture2D source)
    {
        var target = RenderTexture.GetTemporary(PictureWidth, PictureHeight);
        Graphics.Blit(source, target);

        var previous = RenderTexture.active;
        RenderTexture.active = target;
        var result = new Texture2D(PictureWidth, PictureHeight, TextureFormat.RGB24, false);
        result.ReadPixels(new Rect(0, 0, PictureWidth, PictureHeight), 0, 0);
        result.Apply();
        RenderTexture.active = previous;

        RenderTexture.ReleaseTemporary(target);
        return result;
    }

    [Serializable]
    private class StartPayload
    {
        public string stepId;
        public string engine;
    }

    [Serializable]
    private class PeekPayload
    {
        public bool ok;
        public string image;
    }

    [Serializable]
    private class SlotInfo
    {
        public string id;
        public string stepId;
        public string title;
        public string time;
        public string image;
    }

    [Serializable]
    private class SlotsPayload
    {
        public int max;
        public List<SlotInfo> slots = new List<SlotInfo>();
    }

    [Serializable]
    private class IdPayload
    {
        public string id;
    }

    [Serializable]
    private class IdMessage
    {
        public IdPayload payload;
    }
}
