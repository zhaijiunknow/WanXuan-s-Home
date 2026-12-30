using UnityEngine;

// MainRoom：从沙发起身，绕过两扇玻璃移门，再转进玄关。水平弧长决定步速和落脚节拍。
internal sealed class MiaoWalk
{
    private const int Samples = 24;
    private readonly Vector3[] path = new Vector3[3 * Samples + 1];
    private readonly float[] distance = new float[3 * Samples + 1];
    private readonly Vector3 startAngles, endAngles, destination;
    private readonly float duration, startHeight;
    private float time;
    private int foot;

    public MiaoWalk(Transform from, Vector3 to, Quaternion aim, float seconds)
    {
        duration = seconds;
        startAngles = from.eulerAngles;
        endAngles = aim.eulerAngles;
        destination = to;
        startHeight = from.position.y;
        path[0] = new Vector3(from.position.x, 0, from.position.z);
        // 第一扇开口 x=-.7，z=-9..-7.3；第二扇 z=-10.23，x=-3..-2.2。
        Bend(0, new Vector3(.06f,0,-9.15f), new Vector3(-.38f,0,-8.45f), new Vector3(-1.08f,0,-8.56f));
        Bend(1, new Vector3(-1.85f,0,-8.68f), new Vector3(-2.35f,0,-9.51f), new Vector3(-2.6f,0,-10.2f));
        Bend(2, new Vector3(-2.82f,0,-10.81f), new Vector3(-3.44f,0,-10.53f), new Vector3(to.x,0,to.z));
    }

    private void Bend(int segment, Vector3 b, Vector3 c, Vector3 d)
    {
        int offset = segment * Samples;
        var a = path[offset];
        for (int i = 1; i <= Samples; i++)
        {
            float t = (float)i / Samples, u = 1 - t;
            int k = offset + i;
            path[k] = u*u*u*a + 3*u*u*t*b + 3*u*t*t*c + t*t*t*d;
            distance[k] = distance[k-1] + Vector3.Distance(path[k-1], path[k]);
        }
    }

    // 前后各 13% 加减速，中段匀速。起身和转头先于第一步；停下时消掉所有步幅偏移。
    public bool Tick(Transform camera, float dt, MiaoSounds sounds)
    {
        time += dt;
        if (time >= duration)
        {
            camera.SetPositionAndRotation(destination, Quaternion.Euler(endAngles));
            return true;
        }
        const float ramp = .13f;
        float t = Mathf.Clamp01((time - .22f) / (duration - .22f));
        float edge = Mathf.Min(t, 1 - t);
        float travel = (edge < ramp ? .5f * edge * edge / ramp : edge - .5f * ramp) / (1 - ramp);
        float progress = t < .5f ? travel : 1 - travel;
        float length = distance[distance.Length - 1];
        float metres = length * progress;
        int k = 1;
        while (k < distance.Length - 1 && distance[k] < metres) k++;
        var pos = Vector3.Lerp(path[k-1], path[k], Mathf.InverseLerp(distance[k-1],distance[k],metres));
        pos.y = Mathf.SmoothStep(startHeight, .62f, time / .65f) + Mathf.SmoothStep(0, destination.y - .62f, (progress - .77f) / .23f);

        // 视线先找门洞，再转向门锁，不跟着脚下的每个拐弯甩头。
        // 水平和俯仰分开过渡，否则大角度四元数插值会让地平线跟着歪。
        float turn = Mathf.SmoothStep(0,1,time / (duration * .48f));
        float settle = Mathf.SmoothStep(0,1,(progress - .55f) / .45f);
        float yaw = Mathf.LerpAngle(Mathf.LerpAngle(startAngles.y,-130,turn),endAngles.y,settle);
        float pitch = Mathf.LerpAngle(Mathf.LerpAngle(startAngles.x,4,turn),endAngles.x,settle);
        var gaze = Quaternion.Euler(pitch,yaw,0);
        float phase = metres * Mathf.PI / .76f;
        float weight = Mathf.SmoothStep(0,1,edge / ramp);
        // 视角落在最低点时脚跟着地。按路程过拍，不开计时器；卡帧也只补最近的一步。
        int landed = Mathf.FloorToInt(phase / Mathf.PI + .25f);
        if (landed > foot)
        {
            foot = landed;
            if (weight > .15f) sounds.Play((foot & 1) == 1 ? "left" : "right");
        }
        float sway = Mathf.Sin(phase) * weight;
        pos += gaze * Vector3.right * (.019f * sway);
        pos.y += .012f * Mathf.Sin(2 * phase) * weight;
        camera.SetPositionAndRotation(pos, gaze * Quaternion.Euler(0,0,.24f * sway));
        return false;
    }
}
