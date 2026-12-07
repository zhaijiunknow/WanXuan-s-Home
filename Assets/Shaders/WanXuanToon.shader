// 三渲二的不透明材质：颜色只有"亮面"和"暗面"两档，由一盏主光（方向光）决定哪边亮；接收和投射主光的影子。
// 亮面就是材质自己的颜色，不受灯的颜色和强度影响 —— 调色板写的是什么颜色，画面上就是什么颜色。
// 暗面是颜色乘上 _ShadeColor（偏冷一点的灰紫），落在物体上的影子也是这个颜色。
// 不吃其它灯、不吃环境光、没有高光。
//
// 放进写实光照的场景里用（MainRoom 矮桌上的茶杯）时有两个开关：
//   _ReceiveShadows = 0   不接收影子。那个场景的主光是从屋顶外面照进来的，屋里的东西全在天花板的影子里。
//   _LightOverride.w = 1  明暗分界不看场景的主光，看 xyz 这个固定的方向（指向光源）。
//                         这样同一只杯子在主菜单和游戏里明暗长得一样。
//
// 属性名沿用 URP Lit 的（_BaseMap / _BaseColor / _EmissionColor），所以脚本里的 material.color、
// mainTexture、mainTextureScale 都照常能用。
// 描边不在这里：是整屏后处理（WanXuanOutline.shader），它要用这里的 DepthNormals 通道写出来的法线。
Shader "WanXuan/Toon"
{
    Properties
    {
        [MainTexture] _BaseMap ("贴图", 2D) = "white" {}
        [MainColor] _BaseColor ("颜色", Color) = (1, 1, 1, 1)
        _ShadeColor ("暗面（乘在颜色上）", Color) = (0.76, 0.72, 0.84, 1)
        _ShadeStep ("明暗分界（法线和光的夹角余弦）", Range(-1, 1)) = 0.02
        _ShadeSoft ("分界有多软", Range(0.001, 0.5)) = 0.025
        [HDR] _EmissionColor ("自发光", Color) = (0, 0, 0, 1)
        [Toggle] _ReceiveShadows ("接收影子", Float) = 1
        _LightOverride ("固定的光照方向（xyz 指向光源，w = 1 启用）", Vector) = (0, 1, 0, 0)
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" "Queue" = "Geometry" "RenderPipeline" = "UniversalPipeline" }

        HLSLINCLUDE
        #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

        CBUFFER_START(UnityPerMaterial)
            float4 _BaseMap_ST;
            half4 _BaseColor;
            half4 _ShadeColor;
            half4 _EmissionColor;
            half _ShadeStep;
            half _ShadeSoft;
            half _ReceiveShadows;
            float4 _LightOverride;
        CBUFFER_END

        TEXTURE2D(_BaseMap);
        SAMPLER(sampler_BaseMap);
        ENDHLSL

        Pass
        {
            Name "ForwardLit"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
            #pragma multi_compile_fragment _ _SHADOWS_SOFT _SHADOWS_SOFT_LOW _SHADOWS_SOFT_MEDIUM _SHADOWS_SOFT_HIGH
            #pragma multi_compile_instancing

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 normalOS : NORMAL;
                float2 uv : TEXCOORD0;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
                float3 normalWS : TEXCOORD1;
                float3 positionWS : TEXCOORD2;
                UNITY_VERTEX_OUTPUT_STEREO
            };

            Varyings Vert(Attributes input)
            {
                Varyings output = (Varyings)0;
                UNITY_SETUP_INSTANCE_ID(input);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);

                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                output.normalWS = TransformObjectToWorldNormal(input.normalOS);
                output.uv = TRANSFORM_TEX(input.uv, _BaseMap);
                return output;
            }

            half4 Frag(Varyings input) : SV_Target
            {
                half4 albedo = SAMPLE_TEXTURE2D(_BaseMap, sampler_BaseMap, input.uv) * _BaseColor;
                Light light = GetMainLight(TransformWorldToShadowCoord(input.positionWS));

                // 朝着光的是亮面；被别的东西挡住光的地方也算暗面。两处的边界都收成一条清楚的线。
                float3 toLight = lerp(light.direction, normalize(_LightOverride.xyz), step(0.5, _LightOverride.w));
                half facing = dot(normalize(input.normalWS), toLight);
                half lit = smoothstep(_ShadeStep - _ShadeSoft, _ShadeStep + _ShadeSoft, facing);
                lit *= lerp(1.0, smoothstep(0.38, 0.62, light.shadowAttenuation), _ReceiveShadows);

                half3 color = albedo.rgb * lerp(_ShadeColor.rgb, half3(1, 1, 1), lit) + _EmissionColor.rgb;
                return half4(color, 1);
            }
            ENDHLSL
        }

        Pass
        {
            Name "ShadowCaster"
            Tags { "LightMode" = "ShadowCaster" }

            ZWrite On
            ZTest LEqual
            ColorMask 0

            HLSLPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
            #pragma multi_compile_instancing

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Shadows.hlsl"

            float3 _LightDirection;
            float3 _LightPosition;

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 normalOS : NORMAL;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };

            float4 Vert(Attributes input) : SV_POSITION
            {
                UNITY_SETUP_INSTANCE_ID(input);

                float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
                float3 normalWS = TransformObjectToWorldNormal(input.normalOS);

                #if _CASTING_PUNCTUAL_LIGHT_SHADOW
                    float3 lightDirection = normalize(_LightPosition - positionWS);
                #else
                    float3 lightDirection = _LightDirection;
                #endif

                float4 positionCS = TransformWorldToHClip(ApplyShadowBias(positionWS, normalWS, lightDirection));

                #if UNITY_REVERSED_Z
                    positionCS.z = min(positionCS.z, UNITY_NEAR_CLIP_VALUE);
                #else
                    positionCS.z = max(positionCS.z, UNITY_NEAR_CLIP_VALUE);
                #endif

                return positionCS;
            }

            half4 Frag() : SV_Target { return 0; }
            ENDHLSL
        }

        Pass
        {
            Name "DepthOnly"
            Tags { "LightMode" = "DepthOnly" }

            ZWrite On
            ColorMask R

            HLSLPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile_instancing

            struct Attributes
            {
                float4 positionOS : POSITION;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };

            float4 Vert(Attributes input) : SV_POSITION
            {
                UNITY_SETUP_INSTANCE_ID(input);
                return TransformObjectToHClip(input.positionOS.xyz);
            }

            half4 Frag() : SV_Target { return 0; }
            ENDHLSL
        }

        // 描边要用的法线（写进 _CameraNormalsTexture）。
        Pass
        {
            Name "DepthNormals"
            Tags { "LightMode" = "DepthNormals" }

            ZWrite On

            HLSLPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile_instancing

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 normalOS : NORMAL;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 normalWS : TEXCOORD0;
            };

            Varyings Vert(Attributes input)
            {
                Varyings output;
                UNITY_SETUP_INSTANCE_ID(input);
                output.positionCS = TransformObjectToHClip(input.positionOS.xyz);
                output.normalWS = TransformObjectToWorldNormal(input.normalOS);
                return output;
            }

            half4 Frag(Varyings input) : SV_Target
            {
                return half4(normalize(input.normalWS), 0);
            }
            ENDHLSL
        }
    }

    Fallback Off
}
