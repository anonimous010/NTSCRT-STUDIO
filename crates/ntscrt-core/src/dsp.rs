use crate::params::{EventType, NtscrtParams, TimelineEvent};
use std::f32::consts::PI;

#[inline(always)]
fn ss(x: f32) -> f32 {
    let c = x.clamp(0.0, 1.0);
    c * c * (3.0 - 2.0 * c)
}

#[inline(always)]
fn clamp_u8(v: f32) -> u8 {
    if v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        v as u8
    }
}

struct TrackLine {
    cy: f32,
    th: f32,
    sh: f32,
    b: f32,
    tn: f32,
    bl: f32,
    col: f32,
    bw: f32,
    stretch: f32,
    soft: f32,
    bend: f32,
    bend_d: f32,
    wave: f32,
    jump: f32,
}

struct VHoldEvent {
    off: f32,
    stretch: f32,
    wrap: bool,
    top: f32,
    bot: f32,
    tear: f32,
    wob: f32,
}

struct HHoldEvent {
    off: f32,
    stretch: f32,
    seam: f32,
    tint: f32,
    liq: f32,
    sw: f32,
}

struct ScanBand {
    cy: f32,
    th: f32,
    bw: f32,
    br: f32,
    soft: f32,
    warp: f32,
    amp: f32,
    wave: f32,
    len: f32,
    dv: f32,
    lx: Vec<f32>,
}

struct TearBand {
    y0: f32,
    h: f32,
    s: f32,
}

pub struct SignalProcessor {
    pub dw: usize,
    pub dh: usize,
    pub buf: Vec<u8>,
    prev_sd: Vec<u8>,
    has_prev_sd: bool,
    last_ge: f32,
    seed: i32,

    y_line: Vec<f32>,
    i_line: Vec<f32>,
    q_line: Vec<f32>,
    t_buf: Vec<f32>,
    g_y: Vec<f32>,
    v_y: Vec<f32>,
    v_i: Vec<f32>,
    v_q: Vec<f32>,
    p_i: Vec<f32>,
    p_q: Vec<f32>,
    n1: Vec<f32>,
    n2: Vec<f32>,
    c_sig: Vec<f32>,
    p_comp: Vec<f32>,
    m_i: Vec<f32>,
    m_q: Vec<f32>,
    t_i: Vec<f32>,
    t_q: Vec<f32>,
    liq_buf: Vec<f32>,

    rk: [f32; 9],
    rk_p: f32,
}

impl SignalProcessor {
    pub fn new(w: usize, h: usize) -> Self {
        let mut p = Self {
            dw: 0,
            dh: 0,
            buf: Vec::new(),
            prev_sd: Vec::new(),
            has_prev_sd: false,
            last_ge: 0.0,
            seed: 1,
            y_line: Vec::new(),
            i_line: Vec::new(),
            q_line: Vec::new(),
            t_buf: Vec::new(),
            g_y: Vec::new(),
            v_y: Vec::new(),
            v_i: Vec::new(),
            v_q: Vec::new(),
            p_i: Vec::new(),
            p_q: Vec::new(),
            n1: Vec::new(),
            n2: Vec::new(),
            c_sig: Vec::new(),
            p_comp: Vec::new(),
            m_i: Vec::new(),
            m_q: Vec::new(),
            t_i: Vec::new(),
            t_q: Vec::new(),
            liq_buf: Vec::new(),
            rk: [0.0; 9],
            rk_p: 0.0,
        };
        p.resize(w, h);
        p
    }

    pub fn resize(&mut self, w: usize, h: usize) {
        if w == self.dw && h == self.dh && self.buf.len() == w * h * 4 {
            return;
        }
        self.dw = w;
        self.dh = h;
        self.buf.resize(w * h * 4, 255);
        self.prev_sd.resize(w * h * 4, 0);
        self.has_prev_sd = false;

        let len = w + 4;
        self.y_line.resize(len, 0.0);
        self.i_line.resize(len, 0.0);
        self.q_line.resize(len, 0.0);
        self.t_buf.resize(len, 0.0);
        self.g_y.resize(len, 0.0);
        self.v_y.resize(len, 0.0);
        self.v_i.resize(len, 0.0);
        self.v_q.resize(len, 0.0);
        self.p_i.resize(len, 0.0);
        self.p_q.resize(len, 0.0);
        self.n1.resize(len, 0.0);
        self.n2.resize(len, 0.0);
        self.c_sig.resize(len, 0.0);
        self.p_comp.resize(len, 0.0);
        self.m_i.resize(len, 0.0);
        self.m_q.resize(len, 0.0);
        self.t_i.resize(len, 0.0);
        self.t_q.resize(len, 0.0);
        self.liq_buf.resize(h, 0.0);
    }

    #[inline(always)]
    fn rnd(&mut self) -> f32 {
        let s = self.seed.wrapping_add(0x6D2B_79F5u32 as i32);
        self.seed = s;
        let su = s as u32;
        let mut t = (su ^ (su >> 15)).wrapping_mul(1 | su);
        t = (t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t))) ^ t;
        ((t ^ (t >> 14)) as f32) / 4_294_967_296.0
    }

    fn ring_filter(rk: &mut [f32; 9], rk_p: &mut f32, a: &[f32], o: &mut [f32], w: usize, amt: f32, per: f32) {
        if (*rk_p - per).abs() > f32::EPSILON {
            *rk_p = per;
            for k in 1..=8 {
                rk[k] = (-(k as f32) / 3.0).exp() * (6.2832 * (k as f32) / per).cos();
            }
        }
        if amt == 0.0 {
            o[..w].copy_from_slice(&a[..w]);
            return;
        }
        for x in 0..w {
            let mut s = 0.0f32;
            for k in 1..=8 {
                if x < k + 1 {
                    break;
                }
                let i = x - k;
                s += rk[k] * (a[i] - a[i - 1]);
            }
            o[x] = a[x] + amt * s;
        }
    }

    fn mk_noise(&mut self, w: usize, per: f32, ani: f32, snow: f32) {
        let mut run = 0i32;
        let mut val = 0.0f32;
        for x in 0..w {
            if run <= 0 {
                run = 1 + (self.rnd() * ani) as i32;
                val = (self.rnd() - 0.5) * 2.0;
            }
            self.n1[x] = val * 0.8 + (self.rnd() - 0.5) * 0.5;
            run -= 1;
            if snow > 0.0 && self.rnd() < snow {
                self.n1[x] = if self.rnd() < 0.5 { -1.6 } else { 1.6 };
            }
        }
        for x in 1..w {
            self.n1[x] = self.n1[x - 1] + (self.n1[x] - self.n1[x - 1]) * 0.6;
        }
        Self::ring_filter(&mut self.rk, &mut self.rk_p, &self.n1, &mut self.n2, w, 1.3, per);
    }

    pub fn process_frame(
        &mut self,
        sd: &[u8],
        t: f32,
        frame_idx: u32,
        seed: i32,
        a: &NtscrtParams,
        evs: &[TimelineEvent],
        ntsc_on: bool,
        glitch_on: bool,
    ) -> &[u8] {
        self.seed = seed;
        let w = self.dw;
        let h = self.dh;
        if sd.len() < w * h * 4 {
            return &self.buf;
        }

        let sx = w as f32 / 320.0;
        let tp = if ntsc_on { (a.tape.round() as usize).min(3) } else { 0 };
        let per = (6.0 * sx).max(3.0);
        let gen = if ntsc_on { a.gen } else { 0.0 };
        let g_mul = 1.0 + gen * 0.45;
        let tp_sm = [0.0, 0.12, 0.25, 0.45][tp];
        let sm = ((if ntsc_on { a.lsmear * g_mul } else { 0.0 }) * 0.7 + tp_sm).min(0.95);
        let tp_clp = [0.0, 1.0, 2.0, 4.0][tp];
        let r_clp = if ntsc_on { ((a.clp * g_mul + tp_clp) * sx).round() as isize } else { 0 };
        let sig = if glitch_on { a.sig } else { 1.0 };
        let snow_p = (if ntsc_on { a.snow * (1.0 + gen * 0.6) } else { 0.0 }) + (1.0 - sig) * 0.3;
        let kill = if sig < 0.4 { ((0.4 - sig) / 0.2).min(1.0) } else { 0.0 };
        let hs_r = if ntsc_on { (a.hs * h as f32 / 240.0).round() as usize } else { 0 };
        let wh_r = if ntsc_on { (a.hswh * h as f32).round() as usize } else { 0 };
        let tr_r = if ntsc_on { (a.tnh * h as f32 / 240.0).round() as usize } else { 0 };
        let yb1 = h.saturating_sub(hs_r);
        let yb0 = yb1.saturating_sub(tr_r);
        let brw = (a.tnsm * tr_r as f32 * 0.6).max(0.001);
        let hd = (self.rnd() - 0.5) * 360.0;
        let ilace = a.interlace.round() as i32;
        let f_odd = (frame_idx & 1) as usize;

        let mut ov_y0 = 0.0f32;
        let mut ov_h = 0.0f32;
        let mut ov_gn = 0.0f32;
        let mut has_ov = false;
        if glitch_on && a.over > 0.0 && self.rnd() < a.over * 0.6 {
            has_ov = true;
            ov_y0 = self.rnd() * h as f32;
            ov_h = h as f32 * a.over * (0.3 + 0.7 * self.rnd());
            ov_gn = 2.0 + self.rnd() * 4.0;
        }

        let mut tb = Vec::new();
        if glitch_on && a.tear > 0.0 && self.rnd() < a.tear * 0.7 {
            let c = 1 + (self.rnd() * 3.0) as usize;
            for _ in 0..c {
                tb.push(TearBand {
                    y0: self.rnd() * h as f32,
                    h: h as f32 * (0.02 + 0.1 * self.rnd()),
                    s: (self.rnd() - 0.5) * w as f32 * 0.5 * a.tear,
                });
            }
        }

        let mut ln_list = Vec::new();
        let mut vh_list = Vec::new();
        let mut hh_list = Vec::new();
        let mut sb_list = Vec::new();

        for e in evs {
            let t64 = t as f64;
            if !(t64 >= e.start && (e.len <= 0.0 || t64 < e.start + e.len)) {
                continue;
            }
            let u = (t64 - e.start) as f32;
            match e.kind {
                EventType::Track => {
                    let sh = a.event_param(e.id, "sh", 0.35);
                    let sg = if e.id % 2 == 1 { 1.0 } else { -1.0 } * if self.rnd() < 0.15 { -1.0 } else { 1.0 };
                    let pos = a.event_param(e.id, "pos", 0.7);
                    let auto = a.event_param(e.id, "auto", -0.12);
                    let cy = (((pos + auto * u) % 1.0) + 1.0) % 1.0 * h as f32;
                    ln_list.push(TrackLine {
                        cy,
                        th: (a.event_param(e.id, "th", 0.05) * h as f32).max(2.0),
                        sh,
                        b: sg * sh * w as f32 * 0.12 * (0.8 + 0.4 * self.rnd()),
                        tn: a.event_param(e.id, "tn", 0.6),
                        bl: a.event_param(e.id, "bl", 0.25),
                        col: a.event_param(e.id, "col", 0.4),
                        bw: a.event_param(e.id, "bw", 0.7),
                        stretch: a.event_param(e.id, "stretch", 0.4),
                        soft: a.event_param(e.id, "soft", 0.4),
                        bend: a.event_param(e.id, "bend", 0.5),
                        bend_d: a.event_param(e.id, "bendD", 0.3),
                        wave: a.event_param(e.id, "wave", 1.5),
                        jump: a.event_param(e.id, "jump", 0.0),
                    });
                }
                EventType::Vhold => {
                    vh_list.push(VHoldEvent {
                        off: a.event_param(e.id, "off", 0.0) + a.event_param(e.id, "auto", 0.8) * u,
                        stretch: a.event_param(e.id, "str", 0.0),
                        wrap: a.event_param(e.id, "wrap", 1.0) > 0.5,
                        top: a.event_param(e.id, "top", 0.04),
                        bot: a.event_param(e.id, "bot", 0.03),
                        tear: a.event_param(e.id, "tear", 0.35),
                        wob: a.event_param(e.id, "wob", 0.2),
                    });
                }
                EventType::Hhold => {
                    hh_list.push(HHoldEvent {
                        off: a.event_param(e.id, "off", 0.15),
                        stretch: a.event_param(e.id, "str", 0.5),
                        seam: a.event_param(e.id, "seam", 0.55),
                        tint: a.event_param(e.id, "tint", 40.0),
                        liq: a.event_param(e.id, "liq", 0.0),
                        sw: a.event_param(e.id, "sw", 0.2),
                    });
                }
                EventType::Scan => {
                    let ln = a.event_param(e.id, "len", 0.35) * h as f32;
                    let vr = a.event_param(e.id, "var", 0.6);
                    let mut lx = vec![0.0f32; w];
                    let mut run = 0i32;
                    let mut val = 1.0f32;
                    for item in &mut lx {
                        if run <= 0 {
                            run = 1 + (self.rnd() * 12.0) as i32;
                            val = 1.0 - vr * self.rnd();
                        }
                        *item = ln * val;
                        run -= 1;
                    }
                    sb_list.push(ScanBand {
                        cy: (a.event_param(e.id, "pos", 0.3) + a.event_param(e.id, "auto", 0.2) * u) * h as f32,
                        th: (a.event_param(e.id, "th", 0.012) * h as f32).max(2.0),
                        bw: a.event_param(e.id, "bw", 1.0),
                        br: a.event_param(e.id, "bright", 0.3),
                        soft: a.event_param(e.id, "soft", 0.5),
                        warp: a.event_param(e.id, "warp", 0.5),
                        amp: a.event_param(e.id, "amp", 0.4),
                        wave: a.event_param(e.id, "wave", 1.5),
                        len: ln,
                        dv: if a.event_param(e.id, "dir", 1.0) >= 0.0 { 1.0 } else { -1.0 },
                        lx,
                    });
                }
                EventType::Audio => {}
            }
        }

        let mut voff = 0.0f32;
        let mut vst = 0.0f32;
        let mut vtop = 0.0f32;
        let mut vbot = 0.0f32;
        let mut vtear = 0.0f32;
        let mut vwob = 0.0f32;
        let mut vwrap = false;
        for v in &vh_list {
            voff += v.off;
            vst += v.stretch;
            vtop = vtop.max(v.top);
            vbot = vbot.max(v.bot);
            vtear = vtear.max(v.tear);
            vwob = vwob.max(v.wob);
            vwrap = vwrap || v.wrap;
        }
        let vs = (1.0 + vst).max(0.2);
        let z = hh_list.first();
        let liq_a = hh_list.iter().fold(0.0f32, |acc, hh| acc.max(hh.liq));
        let zs2 = z.map_or(1.0, |zz| (1.0 + zz.stretch).max(0.2));
        let whole = z.map_or(false, |zz| zz.seam < 0.001);

        if liq_a > 0.0 {
            let mut v = 0.0f32;
            for y in 0..h {
                v = (v + (self.rnd() - 0.5) * 0.9) * 0.93;
                self.liq_buf[y] = v;
            }
        }

        let (zc, zsn) = match z {
            Some(zz) => {
                let rad = zz.tint * PI / 180.0;
                (rad.cos(), rad.sin())
            }
            None => (1.0, 0.0),
        };

        let cos3 = [1.0f32, -0.5, -0.5];
        let sin3 = [0.0f32, 0.8660254, -0.8660254];
        let mut ge = 0.0f32;

        for y in 0..h {
            let mut sy = y as isize;
            let mut bar = false;
            let mut vedge = false;
            let mut row_black = false;
            let mut xo = 0.0f32;
            let mut ng = 1.0f32;
            let mut clog = false;
            let mut active_ln: Option<usize> = None;
            let mut lw = 0.0f32;
            let mut act = 0.0f32;
            let mut band_w = 0.0f32;
            let mut pause_band = 0.0f32;

            if !vh_list.is_empty() {
                let yy = ((((y as f32 + 0.5) / h as f32 - 0.5) / vs + 0.5 - voff) * h as f32).floor() as isize;
                if vwrap {
                    let sy_u = yy.rem_euclid(h as isize) as usize;
                    sy = sy_u as isize;
                    let e1 = h as f32 * vtop;
                    let e2 = h as f32 * (1.0 - vbot);
                    bar = (sy_u as f32) < e1 || (sy_u as f32) >= e2;
                    vedge = bar
                        && (((sy_u as f32 - e1).abs() < 2.0)
                            || ((sy_u as f32 - e2).abs() < 2.0)
                            || (sy_u as f32) < 1.5
                            || (sy_u as f32) > (h as f32 - 2.0));
                    let dd = (sy_u.min(h - 1 - sy_u) as f32) / h as f32;
                    if vtear > 0.0 && dd < 0.14 {
                        let f = 1.0 - dd / 0.14;
                        xo += (self.rnd() - 0.5) * vtear * 40.0 * f + (y as f32 * 0.5).sin() * vtear * 6.0 * f;
                    }
                } else if yy < 0 || yy >= h as isize {
                    row_black = true;
                    sy = 0;
                } else {
                    sy = yy;
                }
                xo += (y as f32 * 0.3 + t * 20.0).sin() * vwob * 3.0;
                act = 0.3;
            }

            if ntsc_on {
                xo += (y as f32 * 0.09 + t * 3.0).sin() * (a.edge * (1.0 + gen * 0.5)) * sx * 0.4;
                if hs_r > 0 && y >= yb1 {
                    ng += 1.5;
                }
                if wh_r > 0 && y >= h - wh_r {
                    let d = (y - (h - wh_r) + 1) as f32 / wh_r as f32;
                    xo += a.hsw
                        * (d * d * w as f32 * 0.12
                            + (self.rnd() - 0.5) * 8.0
                            + (d * 9.42 + a.hsx * 6.2832).sin() * w as f32 * 0.012 * d)
                        + a.hsx * w as f32 * 0.15 * d;
                }
                if !(hs_r > 0 && y >= yb1) && tr_r > 0 && (y as f32) >= (yb0 as f32 - brw) {
                    band_w = if y >= yb0 { 1.0 } else { ss((y as f32 - (yb0 as f32 - brw)) / brw) };
                    ng += band_w * 2.0;
                    xo += band_w * a.tnw * sx * ((y as f32 * 0.55 + t * 9.0).sin() * 0.5 + (self.rnd() - 0.5) * 0.9);
                }
            }

            if glitch_on {
                if a.jit > 0.0 {
                    xo += (self.rnd() - 0.5) * a.jit * 8.0;
                }
                if a.pause > 0.0 {
                    let p1 = (y as f32 - h as f32 * (0.22 + (t * 19.0).sin() * 0.015)).abs() / (h as f32 * 0.08);
                    let p2 = (y as f32 - h as f32 * (0.76 + (t * 17.0).cos() * 0.015)).abs() / (h as f32 * 0.09);
                    pause_band = (if p1 < 1.0 { 1.0 - p1 } else { 0.0 }).max(if p2 < 1.0 { 1.0 - p2 } else { 0.0 }) * a.pause;
                    if pause_band > 0.0 {
                        ng += pause_band * 3.0;
                        xo += (self.rnd() - 0.5) * pause_band * 12.0 * sx;
                        act = act.max(pause_band * 0.6);
                    }
                    if f_odd != 0 {
                        sy = (sy + 1).min(h as isize - 1);
                    }
                }
                if a.crk > 0.0 && self.rnd() < a.crk * 0.08 {
                    xo += (self.rnd() - 0.5) * a.crk * 40.0;
                }
                if a.clog > 0.0 {
                    let hc = ((t * 0.13 + 0.4) % 1.0) * h as f32;
                    if (y as f32) > hc && (y as f32) < hc + a.clog * h as f32 * 0.1 {
                        clog = true;
                    }
                }
                for b in &tb {
                    if (y as f32) >= b.y0 && (y as f32) < b.y0 + b.h {
                        xo += b.s;
                        act = 1.0;
                    }
                }
                if sig < 0.15 {
                    xo += (self.rnd() - 0.5) * w as f32 * (0.15 - sig) * 4.0;
                }
            }

            if liq_a > 0.0 {
                xo += self.liq_buf[y] * liq_a * w as f32 * 0.35;
                act = act.max((self.liq_buf[y] * liq_a * 3.0).abs().min(1.0));
            }

            let mut js = 0.0f32;
            for (idx, l) in ln_list.iter().enumerate() {
                let d = y as f32 - l.cy;
                let ad = d.abs();
                let hw = l.th * 0.5;
                let rw = (l.soft * l.th * 0.6).max(0.001);
                let he = hw + rw;
                if ad <= he {
                    let wgt = if ad <= hw { 1.0 } else { 1.0 - ss((ad - hw) / rw) };
                    if wgt > lw {
                        active_ln = Some(idx);
                        lw = wgt;
                    }
                    xo += l.b + (self.rnd() - 0.5) * l.sh * w as f32 * 0.04 * (0.5 + l.tn) * wgt;
                    ng += l.tn * 4.0 * wgt;
                    act = 1.0;
                } else if d < 0.0 {
                    if l.bend > 0.0 {
                        let zz = (-d - he) / (h as f32 * 0.16 * l.bend);
                        if zz < 1.0 {
                            let e = (1.0 - zz) * (1.0 - zz);
                            xo += l.b * e * (1.0 + 0.6 * (zz * l.wave * 6.2832).sin());
                            act = act.max(0.5 * e);
                        }
                    }
                } else if l.bend_d > 0.0 {
                    let zz = (d - he) / (h as f32 * 0.12 * l.bend_d);
                    if zz < 1.0 {
                        let e = (1.0 - zz) * (1.0 - zz);
                        xo += l.b * e * (1.0 + 0.6 * (zz * l.wave * 6.2832).sin());
                        act = act.max(0.4 * e);
                    }
                }
                if d > -he {
                    js += l.jump * h as f32 * ss((d + he) / (2.0 * he));
                }
            }
            if js != 0.0 {
                sy = (sy + js.round() as isize).rem_euclid(h as isize);
            }

            for b in &sb_list {
                let d = y as f32 - b.cy;
                let he = b.th * 0.5 + (b.soft * b.th * 0.8).max(0.5);
                if d < -he && b.warp > 0.0 {
                    let zz = (-d - he) / (h as f32 * 0.2 * b.warp);
                    if zz < 1.0 {
                        let e = (1.0 - zz) * (1.0 - zz);
                        xo += b.amp * w as f32 * 0.08 * e * (zz * b.wave * 6.2832).sin();
                        act = act.max(0.4 * e);
                    }
                }
            }

            let xo_i = xo.round() as isize;
            act = act.max((xo_i.abs() as f32 / (w as f32 * 0.08)).min(1.0));

            let sy_u = sy.clamp(0, h as isize - 1) as usize;
            let use_prev = ilace == 2 && self.has_prev_sd && (y & 1) == 1;
            let src_data = if use_prev { &self.prev_sd } else { sd };
            let piv = match z {
                Some(zz) => {
                    if whole {
                        w as f32 * 0.5
                    } else {
                        zz.seam * w as f32 + (y as f32 * 0.05 + t * 5.0).sin() * zz.sw * w as f32 * 0.03
                    }
                }
                None => 0.0,
            };
            let b0 = sy_u * w * 4;
            let b1 = (sy_u + 1).min(h - 1) * w * 4;
            if z.is_some() {
                act = act.max(0.5);
            }

            let ilace1_odd = ilace == 1 && f_odd == 1;
            for x in 0..w {
                let mut q = x as isize + xo_i;
                let mut zn = false;
                if let Some(zz) = z {
                    if whole || (x as f32) >= piv {
                        q = (piv + (x as f32 - piv) / zs2 - zz.off * w as f32 + xo_i as f32).round() as isize;
                        zn = true;
                    }
                }
                if q < 0 || q >= w as isize {
                    if zn || (q - x as isize).abs() > 3 {
                        self.y_line[x] = 0.0;
                        self.i_line[x] = 0.0;
                        self.q_line[x] = 0.0;
                        continue;
                    }
                    q = if q < 0 { 0 } else { w as isize - 1 };
                }
                let qu = q as usize;
                let idx = b0 + qu * 4;
                let mut r = src_data[idx] as f32;
                let mut g = src_data[idx + 1] as f32;
                let mut b = src_data[idx + 2] as f32;
                if ilace1_odd {
                    let idx2 = b1 + qu * 4;
                    r = r * 0.6 + src_data[idx2] as f32 * 0.4;
                    g = g * 0.6 + src_data[idx2 + 1] as f32 * 0.4;
                    b = b * 0.6 + src_data[idx2 + 2] as f32 * 0.4;
                }
                let aa = 0.596 * r - 0.274 * g - 0.322 * b;
                let cc = 0.211 * r - 0.523 * g + 0.312 * b;
                self.y_line[x] = 0.299 * r + 0.587 * g + 0.114 * b;
                if zn {
                    self.i_line[x] = aa * zc - cc * zsn;
                    self.q_line[x] = aa * zsn + cc * zc;
                } else {
                    self.i_line[x] = aa;
                    self.q_line[x] = cc;
                }
            }

            for b in &sb_list {
                if b.len <= 0.0 {
                    continue;
                }
                let dist = (y as f32 - b.cy) * b.dv;
                if dist <= 0.0 || dist > b.len {
                    continue;
                }
                let rc = (b.cy.round() as isize).clamp(0, h as isize - 1) as usize * w * 4;
                for x in 0..w {
                    let lx = b.lx[x];
                    if dist > lx {
                        continue;
                    }
                    let q = (x as isize + xo_i).clamp(0, w as isize - 1) as usize;
                    let f = 1.0 - ss((dist - 0.6 * lx) / (0.4 * lx).max(1.0));
                    let idx = rc + q * 4;
                    let r = sd[idx] as f32;
                    let gg = sd[idx + 1] as f32;
                    let bb = sd[idx + 2] as f32;
                    self.y_line[x] += (0.299 * r + 0.587 * gg + 0.114 * bb - self.y_line[x]) * f;
                    let k = 1.0 - b.bw * f;
                    self.i_line[x] = (self.i_line[x] + (0.596 * r - 0.274 * gg - 0.322 * bb - self.i_line[x]) * f) * k;
                    self.q_line[x] = (self.q_line[x] + (0.211 * r - 0.523 * gg + 0.312 * bb - self.q_line[x]) * f) * k;
                }
            }

            if ntsc_on {
                if a.comp > 0.0 {
                    let cm = a.comp;
                    let cb = if y > 0 { a.comb } else { 0.0 };
                    let ps = if ((y & 1) ^ f_odd) != 0 { -1.0f32 } else { 1.0f32 };
                    for x in 0..w {
                        let k = x % 3;
                        self.c_sig[x] = self.y_line[x] + ps * (self.i_line[x] * cos3[k] + self.q_line[x] * sin3[k]);
                    }
                    for x in 0..w {
                        let xm = x.saturating_sub(1);
                        let xp = (x + 1).min(w - 1);
                        let k = x % 3;
                        let y1 = (self.c_sig[xm] + self.c_sig[x] + self.c_sig[xp]) / 3.0;
                        let y2 = (self.c_sig[x] + self.p_comp[x]) * 0.5;
                        self.t_buf[x] = y1 * (1.0 - cb) + y2 * cb;
                        let cs1 = self.c_sig[x];
                        let cs2 = (self.c_sig[x] - self.p_comp[x]) * 0.5;
                        let cs = cs1 * (1.0 - cb) + cs2 * cb;
                        self.m_i[x] = 2.0 * ps * cs * cos3[k];
                        self.m_q[x] = 2.0 * ps * cs * sin3[k];
                    }
                    for x in 1..w.saturating_sub(1) {
                        self.y_line[x] = self.y_line[x] * (1.0 - cm) + self.t_buf[x] * cm;
                        self.i_line[x] = self.i_line[x] * (1.0 - cm) + ((self.m_i[x - 1] + self.m_i[x] + self.m_i[x + 1]) / 3.0) * cm;
                        self.q_line[x] = self.q_line[x] * (1.0 - cm) + ((self.m_q[x - 1] + self.m_q[x] + self.m_q[x + 1]) / 3.0) * cm;
                    }
                    self.p_comp[..w].copy_from_slice(&self.c_sig[..w]);
                }

                if sm > 0.0 {
                    let al = 1.0 - sm;
                    for x in 1..w {
                        self.y_line[x] = self.y_line[x - 1] + (self.y_line[x] - self.y_line[x - 1]) * al;
                    }
                }
                if a.sharp > 0.0 {
                    let sh = a.sharp * 1.4;
                    self.t_buf[0] = self.y_line[0];
                    if w > 1 {
                        self.t_buf[1] = self.y_line[1];
                    }
                    for x in 2..w {
                        self.t_buf[x] = self.y_line[x] + sh * (self.y_line[x] - 0.5 * (self.y_line[x - 1] + self.y_line[x - 2]));
                    }
                } else {
                    self.t_buf[..w].copy_from_slice(&self.y_line[..w]);
                }
                Self::ring_filter(&mut self.rk, &mut self.rk_p, &self.t_buf, &mut self.y_line, w, a.ring * 1.5, per);

                if a.bstreak > 0.0 {
                    let mut dr = 0.0f32;
                    let bs = a.bstreak * 0.75;
                    for x in 0..w {
                        let v = self.y_line[x];
                        if v > 205.0 {
                            dr = (dr + (v - 205.0) * 0.28).min(140.0);
                        } else {
                            dr *= 0.92;
                        }
                        self.y_line[x] = v - dr * bs;
                    }
                }
                if a.tsat > 0.0 {
                    let kn = 255.0 - a.tsat * 90.0;
                    let denom = 95.0 - a.tsat * 55.0;
                    for x in 0..w {
                        if self.y_line[x] > kn {
                            let ex = self.y_line[x] - kn;
                            self.y_line[x] = kn + ex / (1.0 + ex / denom);
                        }
                    }
                }
                if a.ghost != 0.0 {
                    self.g_y[..w].copy_from_slice(&self.y_line[..w]);
                    let d = (a.gdel * sx).round() as usize;
                    let gb = (a.gblur * sx).round() as isize;
                    if gb > 0 {
                        self.p_i[0] = 0.0;
                        for x in 0..w {
                            self.p_i[x + 1] = self.p_i[x] + self.g_y[x];
                        }
                        for x in 0..w {
                            let lo = (x as isize - gb).max(0) as usize;
                            let hi = (x as isize + gb).min(w as isize - 1) as usize;
                            self.t_buf[x] = (self.p_i[hi + 1] - self.p_i[lo]) / ((hi - lo + 1) as f32);
                        }
                        for x in d..w {
                            self.y_line[x] += a.ghost * 0.6 * self.t_buf[x - d];
                        }
                    } else {
                        for x in d..w {
                            self.y_line[x] += a.ghost * 0.6 * self.g_y[x - d];
                        }
                    }
                }
                if a.fleck > 0.0 && self.rnd() < a.fleck * 0.2 * (1.0 + gen * 0.4) {
                    let x0 = (self.rnd() * w as f32) as usize;
                    let len = 8 + (self.rnd() * 40.0) as usize;
                    let end = w.min(x0 + len);
                    for x in x0..end {
                        self.y_line[x] += 150.0 * (1.0 - (x - x0) as f32 / len as f32);
                    }
                }

                let cd = (a.cdx * sx).round() as isize;
                self.p_i[0] = 0.0;
                self.p_q[0] = 0.0;
                for x in 0..w {
                    self.p_i[x + 1] = self.p_i[x] + self.i_line[x];
                    self.p_q[x + 1] = self.p_q[x] + self.q_line[x];
                }
                for x in 0..w {
                    let c = (x as isize - cd).clamp(0, w as isize - 1);
                    let lo = (c - r_clp).max(0) as usize;
                    let hi = (c + r_clp).min(w as isize - 1) as usize;
                    let k = (hi - lo + 1) as f32;
                    self.t_i[x] = (self.p_i[hi + 1] - self.p_i[lo]) / k;
                    self.t_q[x] = (self.p_q[hi + 1] - self.p_q[lo]) / k;
                }
                let cbl = (a.cbleed * 0.75 + gen * 0.12).min(0.94);
                if cbl > 0.0 {
                    let al = 1.0 - cbl;
                    for x in 1..w {
                        self.t_i[x] = self.t_i[x - 1] + (self.t_i[x] - self.t_i[x - 1]) * al;
                        self.t_q[x] = self.t_q[x - 1] + (self.t_q[x] - self.t_q[x - 1]) * al;
                    }
                }
                let ang = (a.cph + (self.rnd() - 0.5) * a.cphn * (1.0 + gen * 0.5) * 40.0) * PI / 180.0;
                let ca = ang.cos();
                let sa = ang.sin();
                let loss = self.rnd() < a.closs * (1.0 + gen * 0.7);
                let cs = a.csat;
                let vb2 = a.vblend * 0.5;
                for x in 0..w {
                    if loss {
                        self.i_line[x] = 0.0;
                        self.q_line[x] = 0.0;
                    } else {
                        let aa = self.t_i[x] * cs;
                        let bb = self.t_q[x] * cs;
                        self.i_line[x] = aa * ca - bb * sa;
                        self.q_line[x] = aa * sa + bb * ca;
                    }
                    if vb2 > 0.0 && y > 0 {
                        self.i_line[x] = self.i_line[x] * (1.0 - vb2) + self.v_i[x] * vb2;
                        self.q_line[x] = self.q_line[x] * (1.0 - vb2) + self.v_q[x] * vb2;
                    }
                }
                let (mut v1, mut v2, mut v3) = (0.0f32, 0.0f32, 0.0f32);
                let ln = a.lnoise * g_mul * 40.0 * ng;
                let cn = a.cnoise * g_mul * 30.0 * ng;
                for x in 0..w {
                    v1 = v1 * 0.6 + (self.rnd() - 0.5) * 0.8;
                    v2 = v2 * 0.8 + (self.rnd() - 0.5) * 0.6;
                    v3 = v3 * 0.8 + (self.rnd() - 0.5) * 0.6;
                    self.y_line[x] += v1 * ln;
                    self.i_line[x] += v2 * cn;
                    self.q_line[x] += v3 * cn;
                }
                if band_w > 0.0 {
                    self.mk_noise(w, per, 1.0 + a.tna * 14.0, 0.0);
                    let tw = a.tni * band_w;
                    for x in 0..w {
                        let ri = (self.rnd() - 0.5) * tw * 80.0;
                        let rq = (self.rnd() - 0.5) * tw * 80.0;
                        self.y_line[x] += self.n2[x] * tw * 130.0;
                        self.i_line[x] += ri;
                        self.q_line[x] += rq;
                    }
                    let sp = a.tns * 0.05 * band_w;
                    let mut x = 0;
                    while x < w {
                        if self.rnd() < sp {
                            let ln2 = 1 + (self.rnd() * (1.0 + a.tna * 30.0)) as usize;
                            for k in 0..ln2 {
                                if x + k >= w {
                                    break;
                                }
                                self.y_line[x + k] = 200.0 + self.rnd() * 55.0;
                            }
                            x += ln2 + 1;
                        } else {
                            x += 1;
                        }
                    }
                }
            }

            if ntsc_on && hs_r > 0 && y >= yb1 && a.hss > 0.0 {
                let d = ((y - yb1 + 1) as f32 / (hs_r as f32).min(h as f32 * 0.12).max(1.0)).min(1.0);
                let sw = a.hss * d;
                self.mk_noise(w, per, 1.0 + a.hsa * 14.0, 0.0);
                for x in 0..w {
                    let ri = (self.rnd() - 0.5) * sw * 50.0;
                    let rq = (self.rnd() - 0.5) * sw * 50.0;
                    self.y_line[x] += self.n2[x] * sw * 110.0;
                    self.i_line[x] += ri;
                    self.q_line[x] += rq;
                }
                let sp = sw * 0.05;
                let mut x = 0;
                while x < w {
                    if self.rnd() < sp {
                        let l2 = 1 + (self.rnd() * (1.0 + a.hsa * 30.0)) as usize;
                        for k in 0..l2 {
                            if x + k >= w {
                                break;
                            }
                            self.y_line[x + k] = 200.0 + self.rnd() * 55.0;
                        }
                        x += l2 + 1;
                    } else {
                        x += 1;
                    }
                }
            }

            if glitch_on {
                let hum = 1.0 + a.hum * 0.3 * ((y as f32 / h as f32) * 6.283 + t * 3.0).sin();
                let kf = 1.0 - kill * (0.7 + 0.3 * self.rnd());
                let yb_mul = hum * a.bri;
                for x in 0..w {
                    self.y_line[x] *= yb_mul;
                    self.i_line[x] *= kf;
                    self.q_line[x] *= kf;
                }
                if a.rfint > 0.0 {
                    let rf = a.rfint * 26.0;
                    let ph = y as f32 * 0.92 + t * 26.0;
                    for x in 0..w {
                        self.y_line[x] += (x as f32 * 0.38 + ph).sin() * rf;
                    }
                }
                if pause_band > 0.0 {
                    self.mk_noise(w, per, 12.0, 0.0);
                    for x in 0..w {
                        self.y_line[x] = self.y_line[x] * (1.0 - pause_band * 0.55)
                            + (128.0 + self.n2[x] * 140.0) * pause_band * 0.7;
                        if self.rnd() < pause_band * 0.06 {
                            self.y_line[x] = 245.0;
                        }
                        self.i_line[x] *= 1.0 - pause_band * 0.6;
                        self.q_line[x] *= 1.0 - pause_band * 0.6;
                    }
                }
                if has_ov && (y as f32) >= ov_y0 && (y as f32) < ov_y0 + ov_h {
                    for x in 0..w {
                        self.y_line[x] = self.y_line[x] * ov_gn + 90.0;
                        self.i_line[x] *= 0.4;
                        self.q_line[x] *= 0.4;
                    }
                    for x in 1..w {
                        self.y_line[x] = self.y_line[x - 1] + (self.y_line[x] - self.y_line[x - 1]) * 0.25;
                    }
                    act = act.max(0.7);
                }
                if a.drop > 0.0 && self.rnd() < a.drop * 0.06 {
                    let x0 = (self.rnd() * w as f32) as usize;
                    let len = 5 + (self.rnd() * 30.0) as usize;
                    let end = w.min(x0 + len);
                    for x in x0..end {
                        if a.dcomp != 0.0 && y > 0 {
                            self.y_line[x] = self.v_y[x];
                            self.i_line[x] = self.v_i[x];
                            self.q_line[x] = self.v_q[x];
                        } else {
                            self.y_line[x] = 255.0;
                            self.i_line[x] = 0.0;
                            self.q_line[x] = 0.0;
                        }
                    }
                }
                if clog {
                    for x in 0..w {
                        self.y_line[x] = 40.0 + self.rnd() * 190.0;
                        self.i_line[x] = 0.0;
                        self.q_line[x] = 0.0;
                    }
                }
            }

            if bar || row_black {
                for x in 0..w {
                    self.y_line[x] = if vedge { self.rnd() * 140.0 } else { 0.0 };
                    self.i_line[x] = 0.0;
                    self.q_line[x] = 0.0;
                }
            } else if vedge {
                for x in 0..w {
                    self.y_line[x] = self.y_line[x] * 0.6 + self.rnd() * 60.0;
                }
            }

            if let Some(l_idx) = active_ln {
                let l_tn = ln_list[l_idx].tn;
                let l_col = ln_list[l_idx].col;
                let l_bw = ln_list[l_idx].bw;
                let l_str = ln_list[l_idx].stretch;
                let l_bl = ln_list[l_idx].bl;
                let k = l_tn * 0.7 * lw;
                let cm = l_col * lw * (1.0 - l_bw);
                let mut bl = 0.0f32;
                let mut ph = self.rnd() * 6.28;
                if l_str > 0.0 {
                    let (mut run, mut hy, mut hi, mut hq) = (0i32, 0.0f32, 0.0f32, 0.0f32);
                    let mx = 1.0 + l_str * 24.0;
                    for x in 0..w {
                        if run <= 0 {
                            run = 1 + (self.rnd() * mx) as i32;
                            hy = self.y_line[x];
                            hi = self.i_line[x];
                            hq = self.q_line[x];
                        }
                        self.y_line[x] += (hy - self.y_line[x]) * lw;
                        self.i_line[x] += (hi - self.i_line[x]) * lw;
                        self.q_line[x] += (hq - self.q_line[x]) * lw;
                        run -= 1;
                    }
                }
                self.mk_noise(w, per, 1.0 + l_tn * 8.0 + l_str * 16.0, l_tn * 0.012);
                for x in 0..w {
                    if self.rnd() < 0.03 {
                        bl = 1.0 - bl;
                    }
                    if self.rnd() < 0.06 {
                        ph = self.rnd() * 6.28;
                    }
                    self.y_line[x] = self.y_line[x] * (1.0 - k)
                        + (128.0 + self.n2[x] * 150.0) * k
                        + bl * l_bl * 200.0 * (0.4 + 0.6 * self.rnd()) * lw;
                    self.i_line[x] = self.i_line[x] * (1.0 - cm * 0.6) + ph.cos() * cm * 110.0;
                    self.q_line[x] = self.q_line[x] * (1.0 - cm * 0.6) + ph.sin() * cm * 110.0;
                    let m = 1.0 - l_bw * lw;
                    self.i_line[x] *= m;
                    self.q_line[x] *= m;
                }
            }

            for b in &sb_list {
                let ad = (y as f32 - b.cy).abs();
                let hw = b.th * 0.5;
                let rw = (b.soft * b.th * 0.8).max(0.5);
                let wgt = if ad <= hw {
                    1.0
                } else if ad <= hw + rw {
                    1.0 - ss((ad - hw) / rw)
                } else {
                    0.0
                };
                if wgt > 0.0 {
                    let k = 1.0 - b.bw * wgt;
                    for x in 0..w {
                        self.y_line[x] = self.y_line[x] * (1.0 + b.br * 0.4 * wgt) + b.br * 40.0 * wgt;
                        self.i_line[x] *= k;
                        self.q_line[x] *= k;
                    }
                    act = act.max(0.2);
                }
            }

            if glitch_on {
                let hh = (a.hue + a.hue_link * (act * hd * (0.6 + 0.4 * self.rnd()) + self.last_ge * hd * 0.6)) * PI / 180.0;
                if hh != 0.0 {
                    let c = hh.cos();
                    let s = hh.sin();
                    for x in 0..w {
                        let aa = self.i_line[x];
                        let bb = self.q_line[x];
                        self.i_line[x] = aa * c - bb * s;
                        self.q_line[x] = aa * s + bb * c;
                    }
                }
            }
            ge += act;

            if snow_p > 0.0 {
                let sp = snow_p * ng;
                for x in 0..w {
                    if self.rnd() < sp {
                        self.y_line[x] = self.rnd() * 255.0;
                    }
                }
            }
            if glitch_on && sig < 0.4 {
                let sc = (0.4 - sig) * 220.0;
                for x in 0..w {
                    let r = (self.rnd() - 0.5) * sc;
                    self.y_line[x] += r;
                }
            }

            let blank = glitch_on
                && ((a.bars > 0.0 && (y as f32) >= h as f32 * (1.0 - a.bars))
                    || (a.bars_t > 0.0 && (y as f32) < h as f32 * a.bars_t));
            let o = y * w * 4;
            if blank {
                for x in 0..w {
                    let k = o + x * 4;
                    self.buf[k] = 0;
                    self.buf[k + 1] = 0;
                    self.buf[k + 2] = 0;
                    self.buf[k + 3] = 255;
                }
            } else {
                for x in 0..w {
                    let yy = self.y_line[x];
                    let ii = self.i_line[x];
                    let qq = self.q_line[x];
                    let k = o + x * 4;
                    self.buf[k] = clamp_u8(yy + 0.956 * ii + 0.621 * qq);
                    self.buf[k + 1] = clamp_u8(yy - 0.272 * ii - 0.647 * qq);
                    self.buf[k + 2] = clamp_u8(yy - 1.106 * ii + 1.703 * qq);
                    self.buf[k + 3] = 255;
                }
            }

            self.v_y[..w].copy_from_slice(&self.y_line[..w]);
            self.v_i[..w].copy_from_slice(&self.i_line[..w]);
            self.v_q[..w].copy_from_slice(&self.q_line[..w]);
        }

        if ilace == 2 {
            self.prev_sd[..w * h * 4].copy_from_slice(&sd[..w * h * 4]);
            self.has_prev_sd = true;
        }
        self.last_ge = ge / h as f32;
        &self.buf
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn processes_frame_without_alloc_panics() {
        let mut proc = SignalProcessor::new(64, 48);
        let src = vec![128u8; 64 * 48 * 4];
        let params = NtscrtParams::default();
        let out = proc.process_frame(&src, 0.5, 1, 7919, &params, &[], true, true);
        assert_eq!(out.len(), 64 * 48 * 4);
        assert_eq!(out[3], 255);
    }
}
