// 三渲二的描边：整屏后处理，看每个像素四周的深度和法线，变化大的地方画一条线，叠在画面上。
// 由 Desk_Renderer 上的 Full Screen Pass Renderer Feature 调用（在画透明物体之前，所以 3D 文字不会被描边）。
// 只有用 Desk_Renderer 的相机才有描边 —— 现在是 TitleDesk 的主相机。
//
// 深度那一路比的是"左右两边的平均和中间差多少"，不是"相邻两点差多少"：
// 斜着看一个平面（桌面），相邻像素的深度本来就差很多，但设备深度在平面上是直线变化的，左右平均正好等于中间，
// 所以平面上不会出线，只有真正断开或折了一下的地方才出。
// 差值除以中间那一点的深度，就大致是"断开的距离 ÷ 离镜头的距离"，阈值因此和远近无关。
//
// 法线那一路比的是"左边和右边"、"上边和下边"，不看中间那一点：
// 桌上有很多不到一个像素宽的小侧面（封面上半毫米高的压框、书签带的边），拿中间和四周比，
// 这些小侧面会被描成一串断断续续的黑点。左右两边都是同一个朝向的面时，中间夹着什么都不算边。
// 什么都没画到的地方（透明底的截图）法线是零，不参加比较，轮廓交给深度那一路。
Shader "Hidden/WanXuan/Outline"
{
    Properties
    {
        _LineColor ("线的颜色（a = 浓淡）", Color) = (0.30, 0.20, 0.16, 0.85)
        _Width ("线宽（按 1080p 算的像素）", Range(0.5, 4)) = 1.3
        _DepthEdge ("前后差多少算边（差距 ÷ 距离）", Float) = 0.0035
        _NormalEdge ("朝向差多少算边（1 - 夹角余弦）", Range(0, 2)) = 0.4
    }

    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" }

        ZWrite Off
        ZTest Always
        Cull Off
        Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha

        Pass
        {
            Name "Outline"

            HLSLPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.core/Runtime/Utilities/Blit.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareNormalsTexture.hlsl"

            half4 _LineColor;
            float _Width;
            float _DepthEdge;
            float _NormalEdge;

            // 越近越大的设备深度。
            float Depth(float2 uv)
            {
                float depth = SampleSceneDepth(uv);
                #if !UNITY_REVERSED_Z
                    depth = 1.0 - depth;
                #endif
                return depth;
            }

            // 两个朝向差多少（0 一样，2 正相反）。有一边什么都没画到就不算。
            float Turn(float3 a, float3 b)
            {
                return (1.0 - dot(a, b)) * step(0.25, dot(a, a)) * step(0.25, dot(b, b));
            }

            half4 Frag(Varyings input) : SV_Target
            {
                float2 uv = input.texcoord;
                float2 offset = max(1.0, _Width * _ScreenParams.y / 1080.0) / _ScreenParams.xy;
                float2 dx = float2(offset.x, 0);
                float2 dy = float2(0, offset.y);

                float center = Depth(uv);
                float bend = abs(Depth(uv - dx) + Depth(uv + dx) - 2.0 * center) + abs(Depth(uv - dy) + Depth(uv + dy) - 2.0 * center);
                float depthEdge = smoothstep(_DepthEdge, _DepthEdge * 2.2, bend / max(center, 1e-6));

                float normalEdge = smoothstep(_NormalEdge, _NormalEdge + 0.2, max(
                    Turn(SampleSceneNormals(uv - dx), SampleSceneNormals(uv + dx)),
                    Turn(SampleSceneNormals(uv - dy), SampleSceneNormals(uv + dy))));

                return half4(_LineColor.rgb, _LineColor.a * max(depthEdge, normalEdge));
            }
            ENDHLSL
        }
    }

    Fallback Off
}
