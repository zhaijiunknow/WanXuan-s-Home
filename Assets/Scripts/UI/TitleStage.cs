using System;
using Live2D.Cubism.Core;
using Live2D.Cubism.Framework.Expression;
using UnityEngine;
using UnityEngine.InputSystem;

/// <summary>
/// 标题画面（TitleRoom 场景）里站在房间中的 YUI。挂在她的根物体上。
///
/// 这是"房间就是界面"那个方向的试验品，只做三件事：
///   1. 头和视线跟着鼠标 —— 她在看你把光标移到哪儿
///   2. 网页上悬停某个选项时换表情（网页发 title.hover）
///   3. 告诉网页有没有存档（menu.show），「继续」那一项据此显示
///
/// 换场景不归这里：网页发 menu.start / menu.continue，由 WebSceneFlow 处理。
/// </summary>
[DefaultExecutionOrder(1000)]
public class TitleStage : MonoBehaviour
{
    [Header("视线跟随")]
    [SerializeField] private float maxAngleX = 22f;
    [SerializeField] private float maxAngleY = 14f;
    [SerializeField] private float maxBodyAngle = 6f;
    [SerializeField] private float smoothSpeed = 6f;
    [SerializeField] private float headHeight = 0.45f;

    [Header("悬停「设置」时的表情（表情资产名）")]
    [SerializeField] private string settingsExpression = "bzy.exp3";

    private CubismModel model;
    private CubismExpressionController expressions;
    private CubismParameter angleX;
    private CubismParameter angleY;
    private CubismParameter bodyAngleX;
    private CubismParameter eyeBallX;
    private CubismParameter eyeBallY;

    private WebUiBridge bridge;
    private bool greeted;
    private Vector2 look;

    private void Awake()
    {
        model = GetComponentInChildren<CubismModel>();
        expressions = GetComponentInChildren<CubismExpressionController>();

        if (model == null)
        {
            return;
        }

        foreach (var parameter in model.Parameters)
        {
            switch (parameter.Id)
            {
                case "ParamAngleX": angleX = parameter; break;
                case "ParamAngleY": angleY = parameter; break;
                case "ParamBodyAngleX": bodyAngleX = parameter; break;
                case "ParamEyeBallX": eyeBallX = parameter; break;
                case "ParamEyeBallY": eyeBallY = parameter; break;
            }
        }
    }

    private void Update()
    {
        var current = WebUiBridge.Instance;
        if (current != bridge)
        {
            if (bridge != null)
            {
                bridge.MessageReceived -= HandleMessage;
            }

            bridge = current;
            greeted = false;

            if (bridge != null)
            {
                bridge.MessageReceived += HandleMessage;
            }
        }

        if (bridge != null && !greeted)
        {
            Greet();
        }
    }

    private void OnDestroy()
    {
        if (bridge != null)
        {
            bridge.MessageReceived -= HandleMessage;
        }
    }

    // 排在 Cubism 自己的更新之后写参数（DefaultExecutionOrder 1000），
    // 否则这一帧写进去的角度会被它的参数流程盖掉。
    private void LateUpdate()
    {
        var cam = Camera.main;
        if (cam == null || Mouse.current == null)
        {
            return;
        }

        var mouse = cam.ScreenToViewportPoint(Mouse.current.position.ReadValue());
        var head = cam.WorldToViewportPoint(transform.position + Vector3.up * headHeight * transform.lossyScale.y);
        var target = new Vector2(
            Mathf.Clamp((mouse.x - head.x) * 2f, -1f, 1f),
            Mathf.Clamp((mouse.y - head.y) * 2f, -1f, 1f));

        look = Vector2.Lerp(look, target, 1f - Mathf.Exp(-smoothSpeed * Time.deltaTime));

        Set(angleX, look.x * maxAngleX);
        Set(angleY, look.y * maxAngleY);
        Set(bodyAngleX, look.x * maxBodyAngle);
        Set(eyeBallX, look.x);
        Set(eyeBallY, look.y);
    }

    private static void Set(CubismParameter parameter, float value)
    {
        if (parameter != null)
        {
            parameter.Value = Mathf.Clamp(value, parameter.MinimumValue, parameter.MaximumValue);
        }
    }

    private void Greet()
    {
        greeted = true;
        bridge.Post("menu.show", JsonUtility.ToJson(new Greeting { hasSave = StorySaveStore.HasSave }));
    }

    private void HandleMessage(string json)
    {
        switch (WebUiBridge.ReadType(json))
        {
            case "ready":
                Greet();
                break;

            case "title.hover":
                var message = JsonUtility.FromJson<HoverMessage>(json);
                var item = message != null && message.payload != null ? message.payload.item : null;
                SetExpression(item == "settings" ? settingsExpression : null);
                break;
        }
    }

    /// <summary>按资产名换表情；传 null 或找不到就回默认。</summary>
    private void SetExpression(string expressionName)
    {
        if (expressions == null || expressions.ExpressionsList == null)
        {
            return;
        }

        var index = -1;
        var list = expressions.ExpressionsList.CubismExpressionObjects;

        for (var i = 0; list != null && !string.IsNullOrEmpty(expressionName) && i < list.Length; i++)
        {
            if (list[i] != null && string.Equals(list[i].name, expressionName, StringComparison.OrdinalIgnoreCase))
            {
                index = i;
                break;
            }
        }

        expressions.CurrentExpressionIndex = index;
    }

    [Serializable]
    private class Greeting
    {
        public bool hasSave;
    }

    [Serializable]
    private class HoverPayload
    {
        public string item;
    }

    [Serializable]
    private class HoverMessage
    {
        public HoverPayload payload;
    }
}
