using System;
using Live2D.Cubism.Framework.Expression;
using UnityEngine;

/// <summary>
/// 游戏场景（MainRoom）里，新剧本由**网页**来走（WebUI/app.js + engine.js：分支、向量、犹豫判定都在那边），
/// C# 不再用旧的 StoryManager 播剧情（GameManager.webDrivesStory）。这个组件是两边的接头：
///
///   收  ready                 游戏页载入好了 → 回 story.start
///   发  story.start { stepId, engine }   从哪一步开始；engine 是读档时带回去的引擎状态（标签、向量…），新游戏为空
///   收  story.at { stepId, title, expression, engine }   网页每走到一步都报一次：
///                             · 记下来，存档时用（SaveSlotChannel 读 Current）
///                             · 按 expression 换 YUI 的表情；hidden = 她不在场，立绘藏起来
///
/// 表情：剧本里写的是 neutral / idle / happy / sad / angry / surprised，
/// 模型（yui-sister）里只有十几个 exp3 表情，下面 ExpressionFor 是两边的对照表。
/// </summary>
public class WebStoryDriver : MonoBehaviour
{
    /// <summary>网页现在读到哪了。没有剧情在跑时 stepId 为空。</summary>
    public static readonly Progress Current = new Progress();

    /// <summary>读档时要带回网页的引擎状态。DeskMenu 在点存档时放进来，这里取走。</summary>
    public static string PendingEngine;

    public class Progress
    {
        public string stepId;
        public string title;
        public string engine;
    }

    private WebUiBridge bridge;
    private CubismExpressionController expressions;
    private GameObject portrait;

    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
    private static void AutoInstall()
    {
        UwbAutoInstall.Register(() =>
        {
            Current.stepId = null;
            if (FindFirstObjectByType<GameManager>() != null) { UwbAutoInstall.Attach<WebStoryDriver>("WebStoryDriver"); }
        });
    }

    private void Update()
    {
        var current = WebUiBridge.Instance;
        if (current == bridge) { return; }

        if (bridge != null) { bridge.MessageReceived -= HandleMessage; }
        bridge = current;
        if (bridge != null) { bridge.MessageReceived += HandleMessage; }

        expressions = FindFirstObjectByType<CubismExpressionController>();
        portrait = expressions != null ? expressions.gameObject : null;
    }

    private void OnDestroy()
    {
        if (bridge != null) { bridge.MessageReceived -= HandleMessage; }
    }

    private void HandleMessage(string json)
    {
        switch (WebUiBridge.ReadType(json))
        {
            case "ready":
                bridge.Post("story.start", JsonUtility.ToJson(new StartPayload
                {
                    stepId = StorySaveStore.ConsumePendingResume() ?? string.Empty,
                    engine = PendingEngine ?? string.Empty
                }));
                PendingEngine = null;
                break;

            case "story.at":
                var message = JsonUtility.FromJson<AtMessage>(json);
                if (message == null || message.payload == null) { break; }

                Current.stepId = message.payload.stepId;
                Current.title = message.payload.title;
                Current.engine = message.payload.engine;
                ShowExpression(message.payload.expression);
                break;
        }
    }

    private void ShowExpression(string expression)
    {
        if (portrait == null) { return; }

        var hidden = expression == "hidden";
        if (portrait.activeSelf == hidden) { portrait.SetActive(!hidden); }
        if (hidden || expressions.ExpressionsList == null) { return; }

        var wanted = ExpressionFor(expression);
        var index = -1;
        var list = expressions.ExpressionsList.CubismExpressionObjects;

        for (var i = 0; wanted != null && list != null && i < list.Length; i++)
        {
            if (list[i] != null && list[i].name == wanted) { index = i; }
        }

        expressions.CurrentExpressionIndex = index;
    }

    /// <summary>剧本里的表情 → 模型里的表情资产名。null = 默认脸。</summary>
    private static string ExpressionFor(string expression)
    {
        switch (expression)
        {
            case "idle": return "bzy.exp3";          // 半睁眼
            case "happy": return "xxy.exp3";         // 星星眼
            case "sad": return "han.exp3";
            case "angry": return "wuyu.exp3";
            case "surprised": return "yyy.exp3";
            default: return null;                    // neutral
        }
    }

    [Serializable]
    private class StartPayload
    {
        public string stepId;
        public string engine;
    }

    [Serializable]
    private class AtPayload
    {
        public string stepId;
        public string title;
        public string expression;
        public string engine;
    }

    [Serializable]
    private class AtMessage
    {
        public AtPayload payload;
    }
}
