using System.Collections.Generic;
using UnityEngine;

// 只换原版预制体。三套共用一台正交相机，同一时刻只激活一个；退场时仍由原来的那套演完。
internal sealed class MiaoWardrobe
{
    private readonly GameObject sister;
    private readonly Dictionary<string, (GameObject model, MiaoActing actor)> outfits = new();
    private MiaoActing current;
    private GameObject visible;
    private readonly MiaoMotionBank bank;

    public MiaoWardrobe(GameObject portrait)
    {
        sister = portrait;
        bank = Resources.Load<MiaoMotionBank>("MiaoMotionBank");
        visible = sister;
        current = new MiaoActing(sister, bank);
        outfits.Add("yui-sister", (sister, current));
    }

    public void Play(string expression, string shot, string gesture, string motion, string look, bool instant)
    {
        if (expression != "hidden")
        {
            if (look != "yui-origin" && look != "yui-lolita") look = "yui-sister";
            if (!outfits.ContainsKey(look))
            {
                var prefab = bank != null ? bank.Outfit(look) : null;
                if (prefab == null) look = "yui-sister";
                else
                {
                    var anchor = sister.transform;
                    var model = Object.Instantiate(prefab, anchor.parent, false);
                    model.transform.SetLocalPositionAndRotation(anchor.localPosition, anchor.localRotation);
                    model.transform.localScale = anchor.localScale;
                    foreach (var child in model.GetComponentsInChildren<Transform>(true))
                        child.gameObject.layer = sister.layer;
                    // 先复位共用相机，不能把上一个角色的近景当成新模型的基准机位。
                    current.Reset();
                    outfits.Add(look, (model, new MiaoActing(model, bank)));
                }
            }
            var next = outfits[look];
            if (current != next.actor)
            {
                current.Reset();
                visible.SetActive(false);
                (visible, current) = next;
            }
        }
        current.Play(expression, shot, gesture, motion, instant);
    }

    public void Tick() => current.Tick();

    public void Reset()
    {
        current.Reset();
        if (visible != null && visible != sister) visible.SetActive(false);
        (visible, current) = outfits["yui-sister"];
    }

    public void Dispose()
    {
        Reset();
        foreach (var outfit in outfits.Values)
            if (outfit.model != null && outfit.model != sister) Object.Destroy(outfit.model);
    }
}
