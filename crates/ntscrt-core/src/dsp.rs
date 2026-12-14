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
    agc_state: f32,
    seed: i32,

    y_line: Vec<f32>,
    i_line: Vec<f32>,
    q_line: Vec<f32>,
    t_buf: Vec<f32>,
    g_y: Vec<f32>,
    g_i: Vec<f32>,
    g_q: Vec<f32>,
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
    bw_luma: Vec<f32>,
    bw_hi: Vec<f32>,
    bw_lag_buf: Vec<f32>,
    bw_chroma: Vec<f32>,
    bw_bloom: Vec<f32>,
    bw_row_tmp: Vec<f32>,
    bw_grain_row: Vec<f32>,
    bw_coarse: Vec<f32>,
    bw_coarse_w: usize,
    bw_coarse_h: usize,
    has_bw_lag: bool,
    hv_sag_state: f32,
    pub bw_hv_sag_val: f32,
    color_hv_sag_state: f32,
    pub color_hv_sag_val: f32,
    scratches: [BwScratch; 10],

    rk: [f32; 9],
    rk_p: f32,
    cos_sc: Vec<f32>,
    sin_sc: Vec<f32>,
    sin_lut: [f32; 1024],
}

#[derive(Clone, Copy, Default)]
struct BwScratch {
    active: bool,
    x: f32,
    vx: f32,
    life: i32,
    dark: bool,
    alpha: f32,
    w: u8,
    phase: f32,
    chatter: bool,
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
            agc_state: 128.0,
            seed: 1,
            y_line: Vec::new(),
            i_line: Vec::new(),
            q_line: Vec::new(),
            t_buf: Vec::new(),
            g_y: Vec::new(),
            g_i: Vec::new(),
            g_q: Vec::new(),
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
            bw_luma: Vec::new(),
            bw_hi: Vec::new(),
            bw_lag_buf: Vec::new(),
            bw_chroma: Vec::new(),
            bw_bloom: Vec::new(),
            bw_row_tmp: Vec::new(),
            bw_grain_row: Vec::new(),
            bw_coarse: Vec::new(),
            bw_coarse_w: 8,
            bw_coarse_h: 8,
            has_bw_lag: false,
            hv_sag_state: 0.0,
            bw_hv_sag_val: 0.0,
            color_hv_sag_state: 0.0,
            color_hv_sag_val: 0.0,
            scratches: [BwScratch::default(); 10],
            rk: [0.0; 9],
            rk_p: 0.0,
            cos_sc: Vec::new(),
            sin_sc: Vec::new(),
            sin_lut: std::array::from_fn(|i| ((i as f32) * (2.0 * PI / 1024.0)).sin()),
        };
        p.resize(w, h);
        p
    }

    pub fn release_bw_buffers(&mut self) {
        self.bw_luma = Vec::new();
        self.bw_hi = Vec::new();
        self.bw_lag_buf = Vec::new();
        self.bw_chroma = Vec::new();
        self.bw_bloom = Vec::new();
        self.bw_row_tmp = Vec::new();
        self.bw_grain_row = Vec::new();
        self.bw_coarse = Vec::new();
        self.bw_coarse_w = 0;
        self.bw_coarse_h = 0;
        self.has_bw_lag = false;
    }

    fn ensure_bw_buffers(&mut self, need_lag: bool, need_hi: bool, need_crawl: bool, need_coarse: bool) {
        let w = self.dw;
        let h = self.dh;
        let total = w * h;
        if self.bw_luma.len() != total {
            self.bw_luma.resize(total, 0.0);
        }
        if need_hi {
            if self.bw_hi.len() != total {
                self.bw_hi.resize(total, 0.0);
            }
        } else if !self.bw_hi.is_empty() {
            self.bw_hi = Vec::new();
        }
        if need_lag {
            if self.bw_lag_buf.len() != total {
                self.bw_lag_buf.resize(total, 0.0);
                self.has_bw_lag = false;
            }
        } else if !self.bw_lag_buf.is_empty() {
            self.bw_lag_buf = Vec::new();
            self.has_bw_lag = false;
        }
        if need_crawl {
            if self.bw_chroma.len() != total {
                self.bw_chroma.resize(total, 0.0);
            }
        } else if !self.bw_chroma.is_empty() {
            self.bw_chroma = Vec::new();
        }
        let max_wh = w.max(h);
        if self.bw_bloom.len() != max_wh {
            self.bw_bloom.resize(max_wh, 0.0);
        }
        if self.bw_row_tmp.len() != w {
            self.bw_row_tmp.resize(w, 0.0);
        }
        if self.bw_grain_row.len() != w {
            self.bw_grain_row.resize(w, 0.0);
        }
        if need_coarse {
            let cw = ((w >> 1) + 2).max(8);
            let ch = ((h >> 1) + 2).max(8);
            if self.bw_coarse_w != cw || self.bw_coarse_h != ch || self.bw_coarse.len() != cw * ch {
                self.bw_coarse_w = cw;
                self.bw_coarse_h = ch;
                self.bw_coarse.resize(cw * ch, 0.0);
            }
        } else if !self.bw_coarse.is_empty() {
            self.bw_coarse = Vec::new();
            self.bw_coarse_w = 0;
            self.bw_coarse_h = 0;
        }
    }

    pub fn resize(&mut self, w: usize, h: usize) {
        if w == self.dw && h == self.dh && self.buf.len() == w * h * 4 {
            return;
        }
        self.dw = w;
        self.dh = h;
        self.buf.resize(w * h * 4, 255);
        self.prev_sd = Vec::new();
        self.has_prev_sd = false;

        let len = w + 4;
        self.y_line.resize(len, 0.0);
        self.i_line.resize(len, 0.0);
        self.q_line.resize(len, 0.0);
        self.t_buf.resize(len, 0.0);
        self.g_y.resize(len, 0.0);
        self.g_i.resize(len, 0.0);
        self.g_q.resize(len, 0.0);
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

        self.cos_sc.resize(w, 0.0);
        self.sin_sc.resize(w, 0.0);
        let omega_sc = if w > 564 {
            (6.28318530718 * 188.28) / w as f32
        } else {
            2.09439510239
        };
        for x in 0..w {
            let th = omega_sc * x as f32;
            self.cos_sc[x] = th.cos();
            self.sin_sc[x] = th.sin();
        }

        self.liq_buf = Vec::new();
        self.release_bw_buffers();
        self.bw_hv_sag_val = 0.0;
        self.hv_sag_state = 0.0;
        self.color_hv_sag_val = 0.0;
        self.color_hv_sag_state = 0.0;
    }

    #[inline(always)]
    fn rnd_seed(seed: &mut i32) -> f32 {
        let s = (*seed).wrapping_add(0x6D2B_79F5u32 as i32);
        *seed = s;
        let su = s as u32;
        let mut t = (su ^ (su >> 15)).wrapping_mul(1 | su);
        t = (t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t))) ^ t;
        ((t ^ (t >> 14)) as f32) / 4_294_967_296.0
    }

    #[inline(always)]
    fn rnd(&mut self) -> f32 {
        Self::rnd_seed(&mut self.seed)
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
        let tp = if ntsc_on { (a.tape.round() as usize).min(4) } else { 0 };
        let per = (6.0 * sx).max(3.0);
        let gen = if ntsc_on { a.gen } else { 0.0 };
        let g_mul = 1.0 + gen * 0.45;
        let tp_sm = [0.0, 0.12, 0.24, 0.42, 0.04][tp];
        let sm = ((if ntsc_on { a.lsmear * g_mul } else { 0.0 }) * 0.7 + tp_sm).min(0.95);
        let tp_clp = [0.0, 1.0, 2.0, 4.0, 1.0][tp];
        let tp_snr = [1.0, 1.0, 1.35, 1.65, 0.72][tp];
        let tp_edge = [0.0, 0.08, 0.14, 0.22, 0.05][tp];
        let r_clp = if ntsc_on { ((a.clp * g_mul + tp_clp) * sx).round() as isize } else { 0 };
        let yc_clean = a.yc_sep >= 0.5;
        let rf_active = ntsc_on && a.rf_on >= 0.5;
        let sig = if glitch_on { a.sig } else { 1.0 };
        let snow_p = (if ntsc_on { a.snow * (1.0 + gen * 0.6) * tp_snr } else { 0.0 }) + (1.0 - sig) * 0.3;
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
        let mut color_y_sum = 0.0f64;

        let mut v_jit_off: isize = 0;
        if glitch_on && a.jit_v > 0.0 {
            let r_gate = self.rnd();
            if r_gate < 0.45 + a.jit_v * 0.45 {
                let r_off = self.rnd();
                v_jit_off = ((r_off - 0.5) * a.jit_v * (h as f32 * 0.04).max(2.0)).round() as isize;
            }
        }

        let agc_amt = if ntsc_on { a.agc_pump } else { 0.0 };
        let agc_flutter = if rf_active && agc_amt > 0.0 {
            1.0 + (t * 21.5).sin() * 0.045 * agc_amt
        } else {
            1.0
        };
        let agc_gain = if agc_amt > 0.0 {
            ((1.0 + ((118.0 - self.agc_state) / 145.0) * agc_amt) * agc_flutter).clamp(0.74, 1.38)
        } else {
            1.0
        };
        let mut frame_y_accum = 0.0f32;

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
            if self.liq_buf.len() != h {
                self.liq_buf.resize(h, 0.0);
            }
            let mut v = 0.0f32;
            for y in 0..h {
                v = (v + (self.rnd() - 0.5) * 0.9) * 0.93;
                self.liq_buf[y] = v;
            }
        }

        if ilace == 2 {
            let need_bytes = w * h * 4;
            if self.prev_sd.len() != need_bytes {
                self.prev_sd.resize(need_bytes, 0);
                self.has_prev_sd = false;
            }
        } else if !self.prev_sd.is_empty() {
            self.prev_sd = Vec::new();
            self.has_prev_sd = false;
        }
        let need_prev_line = a.vblend > 0.0 || (glitch_on && a.dcomp > 0.0);

        let (zc, zsn) = match z {
            Some(zz) => {
                let rad = zz.tint * PI / 180.0;
                (rad.cos(), rad.sin())
            }
            None => (1.0, 0.0),
        };

        let beat_omega = ((6.28318530718f32 * 48.43) / w.max(1) as f32).min(2.35);
        let rad_to_lut = 1024.0f32 / (2.0 * PI);
        let mut ge = 0.0f32;

        for y in 0..h {
            let mut sy = (y as isize + v_jit_off).clamp(0, h as isize - 1);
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
                let edge_eff = a.edge * (1.0 + gen * 0.5) + tp_edge * (1.0 + gen * 0.35);
                xo += (y as f32 * 0.09 + t * 3.0).sin() * edge_eff * sx * 0.4;
                if tp > 0 && (gen > 0.3 || a.edge > 0.2) {
                    let top_lim = (h as f32 * 0.11).max(4.0);
                    if (y as f32) < top_lim {
                        let ff = 1.0 - (y as f32) / top_lim;
                        xo += ff * ff * (a.edge * 0.65 + gen * 0.55) * sx * ((t * 6.5).sin() * 2.1 + (self.rnd() - 0.5) * 1.3);
                    }
                }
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
                if rf_active && a.rf_imp > 0.005 && self.rnd() < a.rf_imp * 0.14 {
                    xo += (self.rnd() - 0.5) * a.rf_imp * 14.0 * sx;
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
                // Step 2: RF / Antenna Link (VHF/UHF multipath, VSB Nyquist ramp, fine-tune detune, AWGN & AM impulse)
                if rf_active {
                    if a.ghost != 0.0 || a.ghost2 != 0.0 {
                        self.g_y[..w].copy_from_slice(&self.y_line[..w]);
                        self.g_i[..w].copy_from_slice(&self.i_line[..w]);
                        self.g_q[..w].copy_from_slice(&self.q_line[..w]);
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
                        } else {
                            self.t_buf[..w].copy_from_slice(&self.g_y[..w]);
                        }
                        if a.ghost != 0.0 {
                            let d1 = (a.gdel * sx).round().max(1.0) as usize;
                            let g1 = a.ghost * 0.6;
                            let th1 = a.gdel * 0.37;
                            let c1 = th1.cos();
                            let s1 = th1.sin();
                            let cg1 = a.ghost * 0.34;
                            for x in d1..w {
                                let src_x = x - d1;
                                self.y_line[x] += g1 * self.t_buf[src_x];
                                let gi = self.g_i[src_x];
                                let gq = self.g_q[src_x];
                                self.i_line[x] += cg1 * (gi * c1 - gq * s1);
                                self.q_line[x] += cg1 * (gi * s1 + gq * c1);
                            }
                        }
                        if a.ghost2 != 0.0 {
                            let d2 = ((a.gdel * 1.75 + 4.0) * sx).round().max(2.0) as usize;
                            let g2 = a.ghost2 * 0.48;
                            let th2 = a.gdel * 0.63 + 1.1;
                            let c2 = th2.cos();
                            let s2 = th2.sin();
                            let cg2 = a.ghost2 * 0.25;
                            for x in d2..w {
                                let src_x = x - d2;
                                self.y_line[x] += g2 * self.t_buf[src_x];
                                let gi = self.g_i[src_x];
                                let gq = self.g_q[src_x];
                                self.i_line[x] += cg2 * (gi * c2 - gq * s2);
                                self.q_line[x] += cg2 * (gi * s2 + gq * c2);
                            }
                        }
                    }

                    if a.rf_vsb > 0.01 {
                        let vsb_al = (1.0 - a.rf_vsb * 0.45).max(0.35);
                        for x in 1..w {
                            self.y_line[x] = self.y_line[x - 1] + (self.y_line[x] - self.y_line[x - 1]) * vsb_al;
                        }
                        self.t_buf[..w].copy_from_slice(&self.y_line[..w]);
                        Self::ring_filter(&mut self.rk, &mut self.rk_p, &self.t_buf, &mut self.y_line, w, a.rf_vsb * 0.38, per);
                    }

                    if a.rf_tune.abs() > 0.005 {
                        let det = a.rf_tune;
                        let hue_rad = det * 42.0 * PI / 180.0;
                        let hc = hue_rad.cos();
                        let hs_sin = hue_rad.sin();
                        for x in 0..w {
                            let ii = self.i_line[x];
                            let qq = self.q_line[x];
                            self.i_line[x] = ii * hc - qq * hs_sin;
                            self.q_line[x] = ii * hs_sin + qq * hc;
                        }
                        if det < 0.0 {
                            let soft_al = (1.0 + det * 0.45).max(0.45);
                            for x in 1..w {
                                self.y_line[x] = self.y_line[x - 1] + (self.y_line[x] - self.y_line[x - 1]) * soft_al;
                            }
                        } else if w > 2 {
                            let pk = det * 0.55;
                            let mut prev_y = self.y_line[0];
                            for x in 1..w {
                                let cur = self.y_line[x];
                                self.y_line[x] = cur + pk * (cur - prev_y);
                                prev_y = cur;
                            }
                        }
                        let beat_amp = det.abs() * 20.0;
                        let beat_step = beat_omega * rad_to_lut;
                        let mut beat_idx = (y as f32 * 0.85 + t * 34.0) * rad_to_lut;
                        for x in 0..w {
                            self.y_line[x] += self.sin_lut[(beat_idx as i32 as usize) & 1023] * beat_amp;
                            beat_idx += beat_step;
                        }
                    }

                    if a.rf_vsb > 0.01 || a.rf_noise > 0.005 || a.rf_imp > 0.005 {
                        let k_ire = 92.5f32 / 255.0;
                        let k_ac = 0.625f32 / 100.0;
                        for x in 0..w {
                            let ire = 7.5 + self.y_line[x] * k_ire;
                            self.t_buf[x] = (0.75 - ire * k_ac).max(0.05);
                        }

                        if a.rf_imp > 0.005 && w > 8 && self.rnd() < a.rf_imp * 0.28 {
                            let spikes = 1 + (self.rnd() * 2.0) as usize;
                            for _ in 0..spikes {
                                let x0 = (self.rnd() * (w - 6) as f32) as usize;
                                let len = 2 + (self.rnd() * 12.0 * sx) as usize;
                                let end = (w - 3).min(x0 + len);
                                let depth = 0.34 + self.rnd() * 0.34;
                                for x in x0..end {
                                    let env = 1.0 - (x - x0) as f32 / (len.max(1) as f32);
                                    self.t_buf[x] = (self.t_buf[x] + depth * (0.48 + 0.52 * env)).min(1.06);
                                    self.i_line[x] *= 0.35;
                                    self.q_line[x] *= 0.35;
                                }
                                let tail_end = w.min(end + 3);
                                for x in end..tail_end {
                                    self.t_buf[x] = (self.t_buf[x] - 0.16 * (1.0 - (x - end) as f32 / 3.0) * a.rf_imp).max(0.04);
                                }
                            }
                        }

                        let q_scale = a.rf_vsb * 0.52;
                        let rf_sigma = a.rf_noise * 0.115 * ng;
                        let cn_rf = a.rf_noise * 38.0 * ng;
                        for x in 0..w {
                            let xm1 = x.saturating_sub(1);
                            let xm2 = x.saturating_sub(2);
                            let xp1 = (x + 1).min(w - 1);
                            let ac = self.t_buf[x];
                            let mut mq = if q_scale > 0.001 {
                                q_scale * (0.65 * (ac - self.t_buf[xm1]) + 0.35 * (self.t_buf[xp1] - self.t_buf[xm2]))
                            } else {
                                0.0
                            };
                            let mut ni = 0.0f32;
                            if rf_sigma > 0.0005 {
                                let gi = (self.rnd() + self.rnd() + self.rnd() - 1.5) * 1.15;
                                let gq = (self.rnd() + self.rnd() + self.rnd() - 1.5) * 1.15;
                                ni = gi * rf_sigma;
                                mq += gq * rf_sigma * 0.85;
                                self.i_line[x] += (self.rnd() + self.rnd() - 1.0) * 1.25 * cn_rf;
                                self.q_line[x] += (self.rnd() + self.rnd() - 1.0) * 1.25 * cn_rf;
                            }
                            let acn = ac + ni;
                            let v_det = (acn * acn + mq * mq).sqrt();
                            let ire_out = ((0.75 - v_det) / 0.625) * 100.0;
                            self.y_line[x] = ((ire_out - 7.5) * 255.0) / 92.5;
                        }
                    }
                }

                // Step 3 & 4: Composite CVBS QAM multiplexing (f_sc = 3.579545 MHz, Diff Gain/Phase, 2D Comb)
                if !yc_clean && a.comp > 0.0 {
                    let cm = a.comp;
                    let cb = if y > 0 { a.comb } else { 0.0 };
                    let ps = if ((y & 1) ^ f_odd) != 0 { -1.0f32 } else { 1.0f32 };
                    let nl_amt = cm * (0.35 + gen * 0.45);
                    for x in 0..w {
                        let y_norm = self.y_line[x] * 0.00392157;
                        let dg = 1.0 - nl_amt * 0.07 * (y_norm - 0.4).max(0.0);
                        let dp = nl_amt * 0.14 * (y_norm - 0.5);
                        let ii = self.i_line[x] * dg;
                        let qq = self.q_line[x] * dg;
                        let itx = ii - qq * dp;
                        let qtx = qq + ii * dp;
                        self.c_sig[x] = self.y_line[x] + ps * (itx * self.cos_sc[x] + qtx * self.sin_sc[x]);
                    }
                    for x in 0..w {
                        let xm = x.saturating_sub(1);
                        let xp = (x + 1).min(w - 1);
                        let y1 = (self.c_sig[xm] + self.c_sig[x] + self.c_sig[xp]) / 3.0;
                        let y2 = (self.c_sig[x] + self.p_comp[x]) * 0.5;
                        self.t_buf[x] = y1 * (1.0 - cb) + y2 * cb;
                        let cs1 = self.c_sig[x];
                        let cs2 = (self.c_sig[x] - self.p_comp[x]) * 0.5;
                        let cs = cs1 * (1.0 - cb) + cs2 * cb;
                        self.m_i[x] = 2.0 * ps * cs * self.cos_sc[x];
                        self.m_q[x] = 2.0 * ps * cs * self.sin_sc[x];
                    }
                    for x in 1..w.saturating_sub(1) {
                        self.y_line[x] = self.y_line[x] * (1.0 - cm) + self.t_buf[x] * cm;
                        self.i_line[x] = self.i_line[x] * (1.0 - cm) + ((self.m_i[x - 1] + self.m_i[x] + self.m_i[x + 1]) / 3.0) * cm;
                        self.q_line[x] = self.q_line[x] * (1.0 - cm) + ((self.m_q[x - 1] + self.m_q[x] + self.m_q[x + 1]) / 3.0) * cm;
                    }
                    self.p_comp[..w].copy_from_slice(&self.c_sig[..w]);
                }

                if !yc_clean && a.cross_color > 0.0 && w > 3 {
                    let ps_c = if ((y & 1) ^ f_odd) != 0 { -1.0f32 } else { 1.0f32 };
                    let comb_atten = 1.0 - a.comb.clamp(0.0, 1.0) * 0.55;
                    let cc_gain = a.cross_color * 0.92 * g_mul * comb_atten;
                    for x in 2..(w - 1) {
                        let hf = self.y_line[x] - 0.5 * (self.y_line[x - 2] + self.y_line[x + 1]);
                        let ahf = hf.abs();
                        if ahf > 4.0 {
                            let knee = ((ahf - 4.0) / 14.0).min(1.0);
                            let leak = hf * knee * cc_gain * ps_c;
                            self.i_line[x] += leak * self.cos_sc[x];
                            self.q_line[x] += leak * self.sin_sc[x];
                        }
                    }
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

                // VHS FM Luminance: f^2 triangular high-frequency noise & edge overmodulation sparklies
                if a.fm_noise > 0.005 {
                    let fm_amp = a.fm_noise * tp_snr * g_mul * 36.0 * ng;
                    let mut prev_fm = (self.rnd() + self.rnd() - 1.0) * 1.25;
                    for x in 0..w {
                        let cur_fm = (self.rnd() + self.rnd() - 1.0) * 1.25;
                        let diff_fm = cur_fm - prev_fm;
                        prev_fm = cur_fm;
                        self.y_line[x] += diff_fm * fm_amp;
                    }
                }
                if a.fm_sparkle > 0.005 && w > 4 {
                    let sp_prob = a.fm_sparkle * 0.16 * g_mul;
                    let mut x = 1;
                    while x < w - 1 {
                        let edge = self.y_line[x] - self.y_line[x - 1];
                        if edge.abs() > 36.0 && self.rnd() < sp_prob {
                            let slen = 1 + (self.rnd() * 3.5 * sx) as usize;
                            let sval = if edge > 0.0 { 248.0 } else { 10.0 };
                            let end = (x + slen).min(w);
                            for k in x..end {
                                self.y_line[k] = sval;
                            }
                            x = end + 1;
                        } else {
                            x += 1;
                        }
                    }
                }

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
                if !rf_active && (a.ghost != 0.0 || a.ghost2 != 0.0) {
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
                    } else {
                        self.t_buf[..w].copy_from_slice(&self.g_y[..w]);
                    }
                    if a.ghost != 0.0 {
                        for x in d..w {
                            self.y_line[x] += a.ghost * 0.6 * self.t_buf[x - d];
                        }
                    }
                    if a.ghost2 != 0.0 {
                        let d2 = ((a.gdel * 1.75 + 4.0) * sx).round().max(2.0) as usize;
                        for x in d2..w {
                            self.y_line[x] += a.ghost2 * 0.48 * self.t_buf[x - d2];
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

                let cd = ((a.cdx + gen * 1.15 * if tp > 0 { 1.0 } else { 0.35 }) * sx).round() as isize;
                let rq_clp = r_clp + if tp == 0 && !yc_clean { (2.0 * sx).round() as isize } else { (1.0 * sx).round() as isize };
                self.p_i[0] = 0.0;
                self.p_q[0] = 0.0;
                for x in 0..w {
                    self.p_i[x + 1] = self.p_i[x] + self.i_line[x];
                    self.p_q[x + 1] = self.p_q[x] + self.q_line[x];
                }
                for x in 0..w {
                    let c = (x as isize - cd).clamp(0, w as isize - 1);
                    let loi = (c - r_clp).max(0) as usize;
                    let hii = (c + r_clp).min(w as isize - 1) as usize;
                    let ki = (hii - loi + 1) as f32;
                    self.t_i[x] = (self.p_i[hii + 1] - self.p_i[loi]) / ki;
                    let loq = (c - rq_clp).max(0) as usize;
                    let hiq = (c + rq_clp).min(w as isize - 1) as usize;
                    let kq = (hiq - loq + 1) as f32;
                    self.t_q[x] = (self.p_q[hiq + 1] - self.p_q[loq]) / kq;
                }
                let cbl = (a.cbleed * 0.75 + gen * 0.12).min(0.94);
                if cbl > 0.0 {
                    let al = 1.0 - cbl;
                    for x in 1..w {
                        self.t_i[x] = self.t_i[x - 1] + (self.t_i[x] - self.t_i[x - 1]) * al;
                        self.t_q[x] = self.t_q[x - 1] + (self.t_q[x] - self.t_q[x - 1]) * al;
                    }
                }
                if a.chroma_sub > 0.0 {
                    let step_w = (((2.0 + a.chroma_sub * 5.0) * sx).round() as usize).max(2);
                    let mut x = 0;
                    while x < w {
                        let end = (x + step_w).min(w);
                        let (mut si, mut sq) = (0.0f32, 0.0f32);
                        for k in x..end {
                            si += self.t_i[k];
                            sq += self.t_q[k];
                        }
                        let inv = 1.0 / (end - x) as f32;
                        let avg_i = si * inv;
                        let avg_q = sq * inv;
                        for k in x..end {
                            self.t_i[k] += (avg_i - self.t_i[k]) * a.chroma_sub;
                            self.t_q[k] += (avg_q - self.t_q[k]) * a.chroma_sub;
                        }
                        x += step_w;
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
                let ln = a.lnoise * g_mul * tp_snr * 40.0 * ng;
                let cn = a.cnoise * g_mul * tp_snr * 30.0 * ng;
                for x in 0..w {
                    v1 = v1 * 0.6 + (self.rnd() - 0.5) * 0.8;
                    v2 = v2 * 0.8 + (self.rnd() - 0.5) * 0.6;
                    v3 = v3 * 0.8 + (self.rnd() - 0.5) * 0.6;
                    self.y_line[x] += v1 * ln;
                    self.i_line[x] += v2 * cn;
                    self.q_line[x] += v3 * cn;
                }
                if a.oxide_drop > 0.0 && self.rnd() < a.oxide_drop * 0.14 * g_mul {
                    let x0 = (self.rnd() * w as f32) as usize;
                    let len = 6 + (self.rnd() * 34.0 * sx) as usize;
                    let end = w.min(x0 + len);
                    let bright_spike = self.rnd() < 0.6;
                    let tint_i = (self.rnd() - 0.5) * 140.0 * a.oxide_drop;
                    let tint_q = (self.rnd() - 0.5) * 140.0 * a.oxide_drop;
                    for x in x0..end {
                        let env = 1.0 - (x - x0) as f32 / len as f32;
                        if bright_spike {
                            self.y_line[x] = (self.y_line[x] + 165.0 * env).min(255.0);
                        } else {
                            self.y_line[x] *= 1.0 - 0.85 * env;
                        }
                        self.i_line[x] += tint_i * env;
                        self.q_line[x] += tint_q * env;
                    }
                }
                if agc_amt > 0.0 {
                    let step = (w >> 4).max(1);
                    let mut row_sum = 0.0f32;
                    let mut cnt = 0usize;
                    let mut x = 0;
                    while x < w {
                        row_sum += self.y_line[x];
                        cnt += 1;
                        x += step;
                    }
                    frame_y_accum += row_sum / cnt.max(1) as f32;
                    if (agc_gain - 1.0).abs() > f32::EPSILON {
                        let row_agc = agc_gain + ((y as f32 / h as f32) * 3.14 + t * 2.0).sin() * 0.02 * agc_amt;
                        for x in 0..w {
                            self.y_line[x] *= row_agc;
                        }
                    }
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
            if a.crt_sag > 0.01 {
                let step = (w >> 4).max(1);
                let mut x = 0;
                while x < w {
                    color_y_sum += self.y_line[x].clamp(0.0, 255.0) as f64;
                    x += step;
                }
            }

            if need_prev_line {
                self.v_y[..w].copy_from_slice(&self.y_line[..w]);
                self.v_i[..w].copy_from_slice(&self.i_line[..w]);
                self.v_q[..w].copy_from_slice(&self.q_line[..w]);
            }
        }

        if ilace == 2 {
            self.prev_sd[..w * h * 4].copy_from_slice(&sd[..w * h * 4]);
            self.has_prev_sd = true;
        }
        if agc_amt > 0.0 {
            let avg_y = frame_y_accum / h.max(1) as f32;
            self.agc_state = self.agc_state * 0.82 + avg_y * 0.18;
        }
        self.last_ge = ge / h as f32;
        if a.crt_sag > 0.01 {
            let step = (w >> 4).max(1);
            let row_samples = (w + step - 1) / step;
            let cnt = (h.max(1) * row_samples) as f64;
            let avg_norm = (color_y_sum / (cnt.max(1.0) * 255.0)).clamp(0.0, 1.0) as f32;
            self.color_hv_sag_state = self.color_hv_sag_state * 0.72 + avg_norm * 0.28;
            self.color_hv_sag_val = self.color_hv_sag_state * a.crt_sag * 0.055;
        } else {
            self.color_hv_sag_val = 0.0;
        }

        if a.bw_on > 0.5 {
            let t64 = t as f64;
            let has_active_ev = evs.iter().any(|e| t64 >= e.start && (e.len <= 0.0 || t64 < e.start + e.len));
            let had_prior = ntsc_on || glitch_on || has_active_ev;
            self.apply_vintage_bw(sd, had_prior, t, frame_idx, a);
        } else {
            if !self.bw_luma.is_empty() {
                self.release_bw_buffers();
            }
            self.bw_hv_sag_val = 0.0;
        }

        &self.buf
    }

    fn apply_vintage_bw(&mut self, sd: &[u8], had_prior: bool, t: f32, frame_idx: u32, a: &NtscrtParams) {
        let w = self.dw;
        let h = self.dh;
        if w == 0 || h == 0 {
            return;
        }
        let scale_x = w as f32 / 320.0;

        let era = a.bw_era.round() as i32;
        let tint = a.bw_tint.round() as i32;
        let grain_amt = a.bw_grain;
        let coarse_amt = a.bw_coarse_grain;
        let big_spots_amt = a.bw_big_spots;
        let scratch_amt = a.bw_scratch;
        let ortho_amt = a.bw_ortho;
        let vid_lag_amt = a.bw_vidicon_lag;
        let shading_amt = a.bw_shading;
        let halation_amt = a.bw_halation;
        let if_bw_amt = a.bw_if_bw;
        let ring_amt = a.bw_ring;
        let ghost_amt = a.bw_ghost;
        let impulse_amt = a.bw_impulse;
        let crawl_amt = a.bw_mono_crawl;
        let rf_beat_amt = a.bw_rf_beat;
        let hum_bar_amt = a.bw_hum_bar;
        let hv_sag_amt = a.bw_hv_sag;
        let flicker_amt = a.bw_flicker;
        let weave_amt = a.bw_weave;
        let contrast = a.bw_contrast;
        let fade = a.bw_fade;
        let vig_amt = a.bw_vig;

        self.ensure_bw_buffers(
            vid_lag_amt > 0.01,
            ortho_amt > 0.01 || halation_amt > 0.01,
            crawl_amt > 0.01,
            coarse_amt > 0.01,
        );

        // 1. Sync oscillator drift, gate weave & 60Hz S-deflection
        let wx = if weave_amt > 0.0 {
            (t * 5.7).sin() * weave_amt * 1.3 + (Self::rnd_seed(&mut self.seed) - 0.5) * weave_amt * 1.4
        } else {
            0.0
        };
        let wy = if weave_amt > 0.0 {
            ((t * 4.3).cos() * weave_amt * 1.0 + (Self::rnd_seed(&mut self.seed) - 0.5) * weave_amt * 1.1).round() as isize
        } else {
            0
        };
        let flicker = if flicker_amt > 0.0 {
            1.0 + flicker_amt
                * ((t * 41.0).sin() * 0.045
                    + (t * 17.3).sin() * 0.03
                    + (Self::rnd_seed(&mut self.seed) - 0.5) * 0.075)
        } else {
            1.0
        };

        // Spectral sensitivity: 1940s Iconoscope (blue-green heavy) vs Rec.601 / NTSC 1953
        let (wr, wg, wb) = if era == 0 {
            (0.15f32, 0.58f32, 0.27f32)
        } else {
            (0.299f32, 0.587f32, 0.114f32)
        };

        let inv_hw = 2.0 / w as f32;
        let inv_hh = 2.0 / h as f32;
        let total = w * h;

        // Stage A: Luma conversion + H-sync phase wobble + 60Hz S-bend + Iconoscope shading + Vidicon lag
        let lag_decay = 0.35 + vid_lag_amt * 0.54;
        let lag_mix = vid_lag_amt * 0.65;
        let need_crawl = crawl_amt > 0.01;
        let s_bend_amp = hum_bar_amt * 2.2 * scale_x;
        let s_bend_phase = t * 1.15;
        let h_sync_amp = weave_amt * 1.4 * scale_x;

        {
            let src = if had_prior { &self.buf } else { sd };
            let ilace_bw = a.interlace.round() as i32;
            let f_odd_bw = (frame_idx & 1) as usize;
            for y in 0..h {
                let sy = (y as isize + wy).clamp(0, h as isize - 1) as usize;
                let row_off = sy * w * 4;
                let out_row = y * w;
                let ny = (y as f32 + 0.5) * inv_hh - 1.0;
                let field_decay = if ilace_bw > 0 && ((y & 1) ^ f_odd_bw) != 0 {
                    0.935f32
                } else {
                    1.0f32
                };

                let row_s = if s_bend_amp > 0.0 {
                    ((y as f32 / h as f32) * 6.2832 + s_bend_phase).sin() * s_bend_amp
                } else {
                    0.0
                };
                let row_jit = if h_sync_amp > 0.0 {
                    (Self::rnd_seed(&mut self.seed) - 0.5) * h_sync_amp
                } else {
                    0.0
                };
                let row_dx = (wx + row_s + row_jit).round() as isize;

                for x in 0..w {
                    let sx = (x as isize + row_dx).clamp(0, w as isize - 1) as usize;
                    let p = row_off + sx * 4;
                    let r = src[p] as f32;
                    let g = src[p + 1] as f32;
                    let b = src[p + 2] as f32;
                    let mut lum = (wr * r + wg * g + wb * b) * field_decay;

                    if need_crawl {
                        let ci = 0.596 * r - 0.274 * g - 0.322 * b;
                        let cq = 0.211 * r - 0.523 * g + 0.312 * b;
                        self.bw_chroma[out_row + x] = ci.abs() + cq.abs();
                    }

                    if shading_amt > 0.01 {
                        let nx = (x as f32 + 0.5) * inv_hw - 1.0;
                        let asym = (nx * 0.28 - ny * 0.34 - 0.25 * (nx * nx + ny * ny)) * shading_amt;
                        lum *= (1.0 + asym).clamp(0.45, 1.25);
                    }

                    self.bw_luma[out_row + x] = lum;
                }
            }
        }

        // Vidicon comet-tailing / temporal persistence
        if vid_lag_amt > 0.01 {
            if !self.has_bw_lag {
                self.bw_lag_buf[..total].copy_from_slice(&self.bw_luma[..total]);
                self.has_bw_lag = true;
            } else {
                for i in 0..total {
                    let v = self.bw_luma[i];
                    let mut lg = self.bw_lag_buf[i] * lag_decay;
                    if v > 145.0 && v > lg {
                        lg = v;
                    }
                    self.bw_lag_buf[i] = lg;
                    if lg > v && lg > 110.0 {
                        self.bw_luma[i] = v + (lg - v) * lag_mix;
                    }
                }
            }
        } else {
            self.has_bw_lag = false;
        }

        // Stage B: Image Orthicon Dark Halo & 2D Tube Halation
        if ortho_amt > 0.01 || halation_amt > 0.01 {
            for i in 0..total {
                let v = self.bw_luma[i];
                self.bw_hi[i] = if v > 195.0 { (v - 195.0) * 2.2 } else { 0.0 };
            }
            for y in 0..h {
                let row = y * w;
                let mut acc = 0.0f32;
                for x in 0..w {
                    acc = acc * 0.78 + self.bw_hi[row + x] * 0.22;
                    self.bw_bloom[x] = acc;
                }
                acc = 0.0;
                for x in (0..w).rev() {
                    acc = acc * 0.78 + self.bw_hi[row + x] * 0.22;
                    self.bw_hi[row + x] = (self.bw_bloom[x] + acc) * 0.5;
                }
            }
            for x in 0..w {
                let mut acc = 0.0f32;
                for y in 0..h {
                    let idx = y * w + x;
                    acc = acc * 0.74 + self.bw_hi[idx] * 0.26;
                    self.bw_bloom[y] = acc;
                }
                acc = 0.0;
                for y in (0..h).rev() {
                    let idx = y * w + x;
                    acc = acc * 0.74 + self.bw_hi[idx] * 0.26;
                    self.bw_hi[idx] = (self.bw_bloom[y] + acc) * 0.5;
                }
            }
            let o_mix = ortho_amt * 1.15;
            let h_mix = halation_amt * 0.68;
            for i in 0..total {
                let v = self.bw_luma[i];
                let glow = self.bw_hi[i];
                let mut nv = v + glow * h_mix;
                if o_mix > 0.01 && glow > 2.5 && v < 208.0 {
                    let dark_mask = (1.0 - (v - 95.0).max(0.0) / 115.0).max(0.15);
                    nv -= glow * o_mix * dark_mask;
                }
                self.bw_luma[i] = nv.clamp(0.0, 255.0);
            }
        }

        // Stage C: RF & IF Channel (with FCC IRE Negative-AM VSB Envelope Detector)
        let if_alpha = if if_bw_amt > 0.01 {
            1.0 - (if_bw_amt * 0.68).min(0.72)
        } else {
            1.0
        };
        let peak_gain = ring_amt * 1.15;
        let ghost_delay = (11.0 * scale_x).round().max(2.0) as usize;
        let ghost_scale = ghost_amt * 0.48;
        let f_odd = (frame_idx & 1) as usize;

        for y in 0..h {
            let row = y * w;
            self.bw_row_tmp[..w].copy_from_slice(&self.bw_luma[row..row + w]);

            if if_alpha < 0.999 {
                let mut lp = self.bw_row_tmp[0];
                for x in 1..w {
                    lp += (self.bw_row_tmp[x] - lp) * if_alpha;
                    self.bw_row_tmp[x] = lp;
                }
                lp = self.bw_row_tmp[w - 1];
                for x in (0..w.saturating_sub(1)).rev() {
                    lp += (self.bw_row_tmp[x] - lp) * if_alpha;
                    self.bw_row_tmp[x] = lp;
                }
            }

            if peak_gain > 0.01 && w > 3 {
                let mut ring_carry = 0.0f32;
                let mut prev = self.bw_row_tmp[0];
                for x in 1..(w - 1) {
                    let cur = self.bw_row_tmp[x];
                    let edge = cur - prev;
                    prev = cur;
                    ring_carry = ring_carry * -0.42 + edge * peak_gain * 0.55;
                    self.bw_luma[row + x] = cur + ring_carry + edge * peak_gain * 0.25;
                }
            } else {
                self.bw_luma[row..row + w].copy_from_slice(&self.bw_row_tmp[..w]);
            }

            if ghost_scale.abs() > 0.01 && ghost_delay < w {
                for x in ghost_delay..w {
                    self.bw_luma[row + x] += ghost_scale * self.bw_row_tmp[x - ghost_delay];
                }
            }

            if if_bw_amt > 0.02 || impulse_amt > 0.01 {
                let k_ire = 92.5f32 / 255.0;
                let k_ac = 0.625f32 / 100.0;
                for x in 0..w {
                    let ire = 7.5 + self.bw_luma[row + x] * k_ire;
                    self.bw_bloom[x] = (0.75 - ire * k_ac).max(0.05);
                }
                if impulse_amt > 0.01 && w > 8 && Self::rnd_seed(&mut self.seed) < impulse_amt * 0.24 {
                    let spikes = 1 + (Self::rnd_seed(&mut self.seed) * 2.0) as usize;
                    for _ in 0..spikes {
                        let x0 = (Self::rnd_seed(&mut self.seed) * (w - 6) as f32) as usize;
                        let len = 2 + (Self::rnd_seed(&mut self.seed) * 11.0 * scale_x) as usize;
                        let end = (w - 3).min(x0 + len);
                        let depth = 0.34 + Self::rnd_seed(&mut self.seed) * 0.36;
                        for x in x0..end {
                            let env = 1.0 - (x - x0) as f32 / (len.max(1) as f32);
                            self.bw_bloom[x] = (self.bw_bloom[x] + depth * (0.48 + 0.52 * env)).min(1.06);
                        }
                        let tail_end = w.min(end + 3);
                        for x in end..tail_end {
                            self.bw_bloom[x] = (self.bw_bloom[x] - 0.18 * (1.0 - (x - end) as f32 / 3.0) * impulse_amt).max(0.04);
                        }
                    }
                }
                let q_scale_bw = if_bw_amt * 0.42;
                for x in 0..w {
                    let xm1 = x.saturating_sub(1);
                    let xm2 = x.saturating_sub(2);
                    let xp1 = (x + 1).min(w - 1);
                    let ac = self.bw_bloom[x];
                    let mq = if q_scale_bw > 0.001 {
                        q_scale_bw * (0.65 * (ac - self.bw_bloom[xm1]) + 0.35 * (self.bw_bloom[xp1] - self.bw_bloom[xm2]))
                    } else {
                        0.0
                    };
                    let v_det = (ac * ac + mq * mq).sqrt();
                    let ire_out = ((0.75 - v_det) / 0.625) * 100.0;
                    self.bw_luma[row + x] = ((ire_out - 7.5) * 255.0) / 92.5;
                }
            }

            if need_crawl {
                let ps_bw = if ((y & 1) ^ f_odd) != 0 { -1.0f32 } else { 1.0f32 };
                let crawl_gain = crawl_amt * 0.36 * ps_bw;
                for x in 0..w {
                    let cm = self.bw_chroma[row + x];
                    if cm > 14.0 {
                        self.bw_luma[row + x] += self.cos_sc[x] * cm * crawl_gain;
                    }
                }
            }

            if hum_bar_amt > 0.01 {
                let yn = y as f32 / h as f32;
                let hum_wave = (yn * 6.2832 - t * 0.85).sin() * 0.7 + (yn * 12.5664 - t * 1.7).sin() * 0.3;
                let hum_mul = 1.0 + hum_bar_amt * 0.16 * hum_wave;
                for x in 0..w {
                    self.bw_luma[row + x] *= hum_mul;
                }
            }

            if rf_beat_amt > 0.01 {
                let beat_amp = rf_beat_amt * 16.0;
                let beat_step = 0.44f32 * (1024.0f32 / (2.0 * PI));
                let mut ph_idx = (y as f32 * 0.72 + t * 5.2) * (1024.0f32 / (2.0 * PI));
                let buzz = (y as f32 * 2.15 + t * 44.0).sin() * rf_beat_amt * 7.0;
                for x in 0..w {
                    self.bw_luma[row + x] += self.sin_lut[(ph_idx as i32 as usize) & 1023] * beat_amp + buzz;
                    ph_idx += beat_step;
                }
            }
        }

        // Stage D: Dense Silver / RF Grain ("granito") + Contrast, Setup & Vignette
        let cw = self.bw_coarse_w;
        let ch = self.bw_coarse_h;
        if coarse_amt > 0.01 {
            let c_len = cw * ch;
            for i in 0..c_len {
                let r1 = Self::rnd_seed(&mut self.seed);
                let r2 = Self::rnd_seed(&mut self.seed);
                let r3 = Self::rnd_seed(&mut self.seed);
                self.bw_coarse[i] = (r1 + r2 + r3 - 1.5) * 0.92;
            }
            for cy in 0..ch {
                let ro = cy * cw;
                let mut prev = 0.0f32;
                for cx in 0..cw {
                    let v = self.bw_coarse[ro + cx] * 0.72 + prev * 0.28;
                    self.bw_coarse[ro + cx] = v;
                    prev = v;
                }
            }
        }

        self.bw_grain_row[..w].fill(0.0);
        let floor = fade * 108.0;
        let scale = 1.0 - fade * 0.42;
        let soft_clip = if era == 1 { 0.26f32 } else { 0.16f32 };
        let g_amp = grain_amt * 50.0;
        let cg_amp = coarse_amt * 56.0;
        let mut avg_sum = 0.0f64;

        for y in 0..h {
            let row = y * w;
            let ny = (y as f32 + 0.5) * inv_hh - 1.0;
            let ny2 = ny * ny;
            let cy_f = (y as f32 * 0.5) % (ch as f32 - 1.001);
            let cy0 = cy_f as usize;
            let cfy = cy_f - cy0 as f32;
            let mut prev_g = 0.0f32;

            for x in 0..w {
                let mut v = ((self.bw_luma[row + x] - 128.0) * contrast + 128.0) * flicker;
                if v > 205.0 {
                    let ex = v - 205.0;
                    v = 205.0 + ex / (1.0 + ex * soft_clip * 0.025);
                }
                if v < 0.0 {
                    v = 0.0;
                }
                v = floor + v * scale;

                if vig_amt > 0.0 {
                    let nx = (x as f32 + 0.5) * inv_hw - 1.0;
                    v *= (1.0 - vig_amt * 0.42 * (nx * nx + ny2)).max(0.22);
                }

                avg_sum += v as f64;
                let norm = v * 0.00392157;
                let mid_w = (1.0 - (norm - 0.46) * (norm - 0.46) * 1.7).max(0.26);

                if cg_amp > 0.0 {
                    let cx_f = (x as f32 * 0.5) % (cw as f32 - 1.001);
                    let cx0 = cx_f as usize;
                    let cfx = cx_f - cx0 as f32;
                    let c00 = self.bw_coarse[cy0 * cw + cx0];
                    let c10 = self.bw_coarse[cy0 * cw + cx0 + 1];
                    let c01 = self.bw_coarse[(cy0 + 1) * cw + cx0];
                    let c11 = self.bw_coarse[(cy0 + 1) * cw + cx0 + 1];
                    let coarse = (c00 * (1.0 - cfx) + c10 * cfx) * (1.0 - cfy)
                        + (c01 * (1.0 - cfx) + c11 * cfx) * cfy;
                    v += coarse * cg_amp * mid_w;
                }

                if g_amp > 0.0 {
                    let r1 = Self::rnd_seed(&mut self.seed);
                    let r2 = Self::rnd_seed(&mut self.seed);
                    let raw = (r1 + r2 - 1.0) * 1.28;
                    let clump = raw * 0.58 + prev_g * 0.24 + self.bw_grain_row[x] * 0.18;
                    prev_g = clump;
                    self.bw_grain_row[x] = clump;
                    v += clump * g_amp * mid_w;
                }

                self.bw_luma[row + x] = v.clamp(0.0, 255.0);
            }
        }

        // Track average luma for CRT HV Regulation Sag
        let frame_norm = (avg_sum / (total.max(1) as f64 * 255.0)).clamp(0.0, 1.0) as f32;
        self.hv_sag_state = self.hv_sag_state * 0.72 + frame_norm * 0.28;
        self.bw_hv_sag_val = self.hv_sag_state * hv_sag_amt * 0.075;

        // Stage E: Vertical film scratches
        if scratch_amt > 0.02 {
            let max_active = ((scratch_amt * 6.0).round() as usize).clamp(1, 10);
            for s_idx in 0..max_active {
                let mut sc = self.scratches[s_idx];
                if !sc.active || sc.life <= 0 {
                    if Self::rnd_seed(&mut self.seed) < 0.055 * scratch_amt + 0.015 {
                        let rx = Self::rnd_seed(&mut self.seed);
                        let rvx = Self::rnd_seed(&mut self.seed);
                        let rlife = Self::rnd_seed(&mut self.seed);
                        let rdark = Self::rnd_seed(&mut self.seed);
                        let ralpha = Self::rnd_seed(&mut self.seed);
                        let rw = Self::rnd_seed(&mut self.seed);
                        let rph = Self::rnd_seed(&mut self.seed);
                        let rch = Self::rnd_seed(&mut self.seed);
                        self.scratches[s_idx] = BwScratch {
                            active: true,
                            x: 0.04 + rx * 0.92,
                            vx: (rvx - 0.5) * 0.0032,
                            life: 12 + (rlife * 70.0) as i32,
                            dark: rdark < 0.70,
                            alpha: (0.14 + ralpha * 0.36) * scratch_amt,
                            w: if rw < 0.22 { 2 } else { 1 },
                            phase: rph * 6.28,
                            chatter: rch < 0.28,
                        };
                    }
                    continue;
                }
                let rjit = Self::rnd_seed(&mut self.seed);
                sc.x += sc.vx + (rjit - 0.5) * 0.0012;
                sc.life -= 1;
                if sc.x < 0.01 || sc.x > 0.99 {
                    sc.active = false;
                    self.scratches[s_idx] = sc;
                    continue;
                }
                self.scratches[s_idx] = sc;

                let base_x = (sc.x * (w - 1) as f32).round() as isize;
                let target = if sc.dark { 14.0f32 } else { 244.0f32 };
                let full_h = Self::rnd_seed(&mut self.seed) < 0.65;
                let r_ys = Self::rnd_seed(&mut self.seed);
                let r_ye = Self::rnd_seed(&mut self.seed);
                let y_start = if full_h { 0 } else { (r_ys * h as f32 * 0.5) as usize };
                let y_end = if full_h {
                    h
                } else {
                    h.min(y_start + (h as f32 * (0.20 + r_ye * 0.55)) as usize)
                };
                for y in y_start..y_end {
                    if sc.chatter && ((y >> 2) & 1) == 1 && Self::rnd_seed(&mut self.seed) < 0.65 {
                        continue;
                    }
                    if Self::rnd_seed(&mut self.seed) < 0.07 {
                        continue;
                    }
                    let jx = base_x + ((y as f32 * 0.035 + sc.phase).sin() * 0.8).round() as isize;
                    if jx < 0 || jx >= w as isize {
                        continue;
                    }
                    let jxu = jx as usize;
                    let idx = y * w + jxu;
                    self.bw_luma[idx] = self.bw_luma[idx] * (1.0 - sc.alpha) + target * sc.alpha;
                    if sc.w > 1 && jxu + 1 < w {
                        let a2 = sc.alpha * 0.45;
                        self.bw_luma[idx + 1] = self.bw_luma[idx + 1] * (1.0 - a2) + target * a2;
                    }
                }
            }
        }

        // Stage F: Rare, Truly Irregular Asymmetric Film Stains ("manchas raras, nada de círculos perfectos")
        if big_spots_amt > 0.04 && w > 14 && h > 14 {
            let trigger_chance = 0.28 * big_spots_amt + if big_spots_amt > 0.7 { 0.25 } else { 0.0 };
            if Self::rnd_seed(&mut self.seed) < trigger_chance {
                let stain_count = 1 + (Self::rnd_seed(&mut self.seed) * (1.0 + big_spots_amt * 2.5)) as usize;
                for s in 0..stain_count {
                    let is_giant = Self::rnd_seed(&mut self.seed) < 0.28 * big_spots_amt;
                    let is_dark = Self::rnd_seed(&mut self.seed) < 0.68;
                    let r_rad = Self::rnd_seed(&mut self.seed);
                    let rad = (if is_giant {
                        3.5 + r_rad * 6.5
                    } else {
                        1.4 + r_rad * 2.4
                    }) * scale_x.max(0.8);
                    let cx = 6.0 + Self::rnd_seed(&mut self.seed) * (w - 12) as f32;
                    let cy = 6.0 + Self::rnd_seed(&mut self.seed) * (h - 12) as f32;
                    let ax = rad * (0.55 + Self::rnd_seed(&mut self.seed) * 1.1);
                    let ay = rad * (0.45 + Self::rnd_seed(&mut self.seed) * 1.0);
                    let skew = (Self::rnd_seed(&mut self.seed) - 0.5) * 0.9;
                    let r_cv = Self::rnd_seed(&mut self.seed);
                    let core_val = if is_dark { 12.0 + r_cv * 28.0 } else { 220.0 + r_cv * 30.0 };
                    let r_al = Self::rnd_seed(&mut self.seed);
                    let base_alpha = (0.35 + r_al * 0.48) * (0.35 + big_spots_amt * 0.75).min(1.0);

                    let x0 = ((cx - ax * 1.6).floor() as isize).max(0) as usize;
                    let x1 = ((cx + ax * 1.6).ceil() as isize).min(w as isize - 1) as usize;
                    let y0 = ((cy - ay * 1.6).floor() as isize).max(0) as usize;
                    let y1 = ((cy + ay * 1.6).ceil() as isize).min(h as isize - 1) as usize;
                    let inv_ax = 1.0 / ax.max(0.6);
                    let inv_ay = 1.0 / ay.max(0.6);
                    let phase_seed = (frame_idx.wrapping_mul(73).wrapping_add((s as u32).wrapping_mul(139))) as i32;

                    for py in y0..=y1 {
                        let dy = (py as f32 - cy) * inv_ay;
                        let row = py * w;
                        for px in x0..=x1 {
                            let dx = ((px as f32 - cx) + (py as f32 - cy) * skew) * inv_ax;
                            let mut hsh = ((px as i32).wrapping_add(phase_seed)
                                ^ (py as i32).wrapping_mul(374_761_393)) as u32;
                            hsh = hsh.wrapping_mul(668_265_263);
                            hsh = (hsh ^ (hsh >> 13)).wrapping_mul(1_274_126_177);
                            let n = ((hsh ^ (hsh >> 16)) & 255) as f32 / 255.0;
                            let warped = dx.abs() * 0.68
                                + dy.abs() * 0.68
                                + (dx * dx + dy * dy) * 0.35
                                + (n - 0.45) * 0.72;
                            if warped < 1.05 {
                                let soft = if warped < 0.45 {
                                    1.0
                                } else {
                                    (1.05 - warped) / 0.6
                                };
                                let wgt = base_alpha * soft * (0.65 + 0.35 * n);
                                let idx = row + px;
                                self.bw_luma[idx] = self.bw_luma[idx] * (1.0 - wgt) + core_val * wgt;
                            }
                        }
                    }
                }
            }
        }

        // Stage G: Output Phosphor / Film Stock Tone (#DCE6F2 for authentic P4 CRT phosphor)
        let (tr, tg, tb) = match tint {
            1 => (0.909f32, 0.950f32, 1.000f32),
            2 => (1.05f32, 1.01f32, 0.91f32),
            3 => (1.10f32, 0.98f32, 0.81f32),
            _ => (1.00f32, 1.00f32, 1.00f32),
        };

        for p in 0..total {
            let v = self.bw_luma[p];
            let o = p * 4;
            self.buf[o] = clamp_u8(v * tr);
            self.buf[o + 1] = clamp_u8(v * tg);
            self.buf[o + 2] = clamp_u8(v * tb);
            self.buf[o + 3] = 255;
        }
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

    #[test]
    fn rf_and_svhs_yc_modes_behave_distinctly() {
        let w = 64;
        let h = 48;
        let mut src = vec![255u8; w * h * 4];
        // Sharp vertical color bar transition in center
        for y in 0..h {
            for x in 0..w {
                let i = (y * w + x) * 4;
                if x < w / 2 {
                    src[i] = 220;
                    src[i + 1] = 30;
                    src[i + 2] = 30;
                } else {
                    src[i] = 30;
                    src[i + 1] = 220;
                    src[i + 2] = 220;
                }
            }
        }

        let mut rf_params = NtscrtParams::default();
        rf_params.rf_on = 1.0;
        rf_params.rf_vsb = 0.5;
        rf_params.rf_tune = 0.4;
        rf_params.rf_noise = 0.3;
        rf_params.rf_imp = 0.4;
        rf_params.ghost = 0.5;
        rf_params.ghost2 = -0.3;
        rf_params.crt_sag = 0.6;

        let mut proc_rf = SignalProcessor::new(w, h);
        let out_rf = proc_rf.process_frame(&src, 0.25, 2, 1234, &rf_params, &[], true, true).to_vec();
        assert_eq!(out_rf.len(), w * h * 4);
        assert!(proc_rf.color_hv_sag_val > 0.0);

        let mut svhs_params = NtscrtParams::default();
        svhs_params.yc_sep = 1.0;
        svhs_params.tape = 4.0;
        svhs_params.fm_noise = 0.2;
        svhs_params.fm_sparkle = 0.2;
        let mut proc_svhs = SignalProcessor::new(w, h);
        let out_svhs = proc_svhs.process_frame(&src, 0.25, 2, 1234, &svhs_params, &[], true, true).to_vec();
        assert_eq!(out_svhs.len(), w * h * 4);
        assert_ne!(out_rf, out_svhs);
    }

    #[test]
    fn comb_filter_reduces_cross_color_on_luma_grid() {
        let w = 64;
        let h = 32;
        let mut src = vec![255u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                let i = (y * w + x) * 4;
                let v = if x % 3 == 0 { 235 } else { 20 };
                src[i] = v;
                src[i + 1] = v;
                src[i + 2] = v;
            }
        }
        let mut p_notch = NtscrtParams::default();
        p_notch.yc_sep = 0.0;
        p_notch.comp = 0.9;
        p_notch.comb = 0.0;
        p_notch.cross_color = 0.9;
        p_notch.lnoise = 0.0;
        p_notch.cnoise = 0.0;
        p_notch.snow = 0.0;

        let mut p_comb = p_notch.clone();
        p_comb.comb = 1.0;

        let mut proc_a = SignalProcessor::new(w, h);
        let mut proc_b = SignalProcessor::new(w, h);
        let out_a = proc_a.process_frame(&src, 0.0, 1, 777, &p_notch, &[], true, false).to_vec();
        let out_b = proc_b.process_frame(&src, 0.0, 1, 777, &p_comb, &[], true, false).to_vec();

        let chroma_energy = |buf: &[u8]| -> i64 {
            buf.chunks_exact(4)
                .map(|px| (px[0] as i64 - px[1] as i64).abs() + (px[1] as i64 - px[2] as i64).abs())
                .sum()
        };
        assert!(chroma_energy(&out_b) < chroma_energy(&out_a));
    }

    #[test]
    fn high_res_ntsc_188_cycle_qam_and_bw_ire_vsb_behave_validly() {
        // 1) 640x32 full-width active line QAM (188.28 cycles/line) + diff phase/gain + 920 kHz beat
        let w = 640;
        let h = 32;
        let mut src_color = vec![255u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                let i = (y * w + x) * 4;
                src_color[i] = if x < w / 2 { 240 } else { 40 };
                src_color[i + 1] = 190;
                src_color[i + 2] = if x < w / 2 { 50 } else { 230 };
            }
        }
        let mut ntsc_params = NtscrtParams::default();
        ntsc_params.rf_on = 1.0;
        ntsc_params.rf_vsb = 0.65;
        ntsc_params.rf_noise = 0.25;
        ntsc_params.rf_imp = 0.35;
        ntsc_params.rf_tune = 0.5;
        ntsc_params.comp = 0.85;
        ntsc_params.gen = 1.0;
        ntsc_params.cphn = 0.4;

        let mut proc_hi = SignalProcessor::new(w, h);
        let out_hi = proc_hi.process_frame(&src_color, 0.3, 1, 2026, &ntsc_params, &[], true, false);
        assert_eq!(out_hi.len(), w * h * 4);
        assert!(out_hi.chunks_exact(4).all(|px| px[3] == 255));

        // 2) Vintage B&W FCC IRE negative-AM VSB envelope + 2:1 interlaced P4 field persistence
        let mut bw_params = NtscrtParams::default();
        bw_params.bw_on = 1.0;
        bw_params.bw_era = 2.0;
        bw_params.bw_if_bw = 0.75;
        bw_params.bw_impulse = 0.65;
        bw_params.bw_mono_crawl = 0.6;
        bw_params.bw_rf_beat = 0.4;
        bw_params.bw_tint = 1.0;
        bw_params.interlace = 2.0;

        let mut proc_bw = SignalProcessor::new(w, h);
        let f1 = proc_bw.process_frame(&src_color, 0.0, 1, 4242, &bw_params, &[], true, true).to_vec();
        let f2 = proc_bw.process_frame(&src_color, 0.0167, 2, 4242, &bw_params, &[], true, true).to_vec();
        assert_eq!(f1.len(), w * h * 4);
        assert_eq!(f2.len(), w * h * 4);
        assert_ne!(f1, f2);
    }
}
