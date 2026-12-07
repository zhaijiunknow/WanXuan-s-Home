using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

/// <summary>一个手动存档：存在哪一步、那时是哪一场、什么时候存的、当时的画面。</summary>
[Serializable]
public class SaveSlot
{
    public string id;
    public string stepId;
    public string title;
    public string time;
    public string image;

    /// <summary>存档时剧情引擎的状态（标签、向量、犹豫记录），JSON。读档时原样交回网页。</summary>
    public string engine;
}

/// <summary>
/// 手动存档，最多 10 个，新的在前；存满之后再存，最旧的那个被挤掉。
///
/// 游戏里的「记录」页（翻开的笔记本）经 SaveSlotChannel 存、读、删；主菜单的笔记本（DeskMenu）把它们画在左页上，
/// 一页两个，往前翻是更早的。两边看的是同一份。
///
/// 存在 persistentDataPath/saves/ 下：slots.json 是清单，每个存档一张 480x270 的 PNG。
/// 不放 PlayerPrefs，是因为截图是文件，清单跟它们放在一起才不会对不上。
/// （StorySaveStore 那个"读到哪自动记到哪"的单个存档还在，和这里互不相干。）
/// </summary>
public static class SaveSlotStore
{
    public const int Max = 10;

    [Serializable]
    private class SlotList
    {
        public List<SaveSlot> slots = new List<SaveSlot>();
    }

    private static SlotList list;

    /// <summary>存档放在哪个目录。WebUiServer 把它挂在 /saves/ 下，网页靠这个拿截图。</summary>
    public static string Folder => Path.Combine(Application.persistentDataPath, "saves");
    private static string ListPath => Path.Combine(Folder, "slots.json");

    public static IReadOnlyList<SaveSlot> All
    {
        get
        {
            if (list == null)
            {
                list = new SlotList();
                try
                {
                    if (File.Exists(ListPath)) { list = JsonUtility.FromJson<SlotList>(File.ReadAllText(ListPath)) ?? new SlotList(); }
                }
                catch (Exception exception)
                {
                    Debug.LogWarning($"[SaveSlotStore] 存档清单读不出来，当作没有存档：{exception.Message}");
                }
            }

            return list.slots;
        }
    }

    public static void Add(string stepId, string title, string engine, Texture2D picture)
    {
        var slots = (List<SaveSlot>)All;
        var slot = new SaveSlot
        {
            id = DateTime.Now.ToString("yyyyMMdd_HHmmss_fff"),
            stepId = stepId,
            title = title ?? string.Empty,
            engine = engine ?? string.Empty,
            time = DateTime.Now.ToString("MM-dd HH:mm")
        };
        slot.image = slot.id + ".png";

        Directory.CreateDirectory(Folder);
        File.WriteAllBytes(Path.Combine(Folder, slot.image), picture.EncodeToPNG());
        slots.Insert(0, slot);

        while (slots.Count > Max)
        {
            var oldest = slots[slots.Count - 1];
            slots.RemoveAt(slots.Count - 1);
            try { File.Delete(Path.Combine(Folder, oldest.image)); } catch (Exception) { /* 删不掉就留着，不影响清单 */ }
        }

        File.WriteAllText(ListPath, JsonUtility.ToJson(list));
    }

    public static SaveSlot Find(string id)
    {
        foreach (var slot in All)
        {
            if (slot.id == id) { return slot; }
        }

        return null;
    }

    /// <summary>擦掉一条存档（连同它的截图）。没有这一条就什么都不做。</summary>
    public static void Remove(string id)
    {
        var slot = Find(id);
        if (slot == null) { return; }

        ((List<SaveSlot>)All).Remove(slot);
        try { File.Delete(Path.Combine(Folder, slot.image ?? string.Empty)); } catch (Exception) { /* 删不掉就留着，不影响清单 */ }

        Directory.CreateDirectory(Folder);
        File.WriteAllText(ListPath, JsonUtility.ToJson(list));
    }

    /// <summary>读一个存档的截图。读不到返回 null。用完由调用方 Destroy。</summary>
    public static Texture2D LoadPicture(SaveSlot slot)
    {
        var path = Path.Combine(Folder, slot.image ?? string.Empty);
        if (!File.Exists(path)) { return null; }

        var texture = new Texture2D(2, 2, TextureFormat.RGB24, false);
        return texture.LoadImage(File.ReadAllBytes(path)) ? texture : null;
    }
}
