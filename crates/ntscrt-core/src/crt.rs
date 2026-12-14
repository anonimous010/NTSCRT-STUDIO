use crate::params::NtscrtParams;

#[cfg(feature = "parallel")]
use rayon::prelude::*;

pub const CRT_WGSL: &str = r#"
struct Params {
  in_size: vec2<f32>,
  out_size: vec2<f32>,
  scale: f32,
  curve: f32,
  vig: f32,
  conv: f32,
  scan: f32,
  mask: f32,
  mask_t: u32,
  glow: f32,
  warm: f32,
  cbri: f32,
};

@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var<uniform> p: Params;

fn sample_h(fx: f32, yr: i32) -> vec3<f32> {
  let fl = floor(fx);
  let x0 = i32(clamp(fl, 0.0, p.in_size.x - 1.0));
  let x1 = min(x0 + 1, i32(p.in_size.x) - 1);
  let ax = select(fx - fl, 0.0, fx < 0.0 || fx >= p.in_size.x - 1.0);
  let c0 = textureLoad(src_tex, vec2<i32>(x0, yr), 0).rgb;
  let c1 = textureLoad(src_tex, vec2<i32>(x1, yr), 0).rgb;
  return mix(c0, c1, ax);
}

@fragment
fn fs_main(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let ox = floor(pos.x);
  let oy = floor(pos.y);
  let u = (ox + 0.5) / p.out_size.x * 2.0 - 1.0;
  let v = (oy + 0.5) / p.out_size.y * 2.0 - 1.0;
  let uu = select(u, u * (1.0 + v * v * p.curve), p.curve > 0.0);
  let vv = select(v, v * (1.0 + u * u * p.curve), p.curve > 0.0);
  if (uu < -1.0 || uu > 1.0 || vv < -1.0 || vv > 1.0) {
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
  }
  let fx = (uu + 1.0) * 0.5 * p.in_size.x - 0.5;
  let fy = (vv + 1.0) * 0.5 * p.in_size.y;
  let yr = i32(clamp(floor(fy), 0.0, p.in_size.y - 1.0));
  let s_pos = fy - 0.5 / p.scale;
  let dy = s_pos - round(s_pos);
  let vig = 1.0 - p.vig * (u * u + v * v) * 0.35;
  var col: vec3<f32>;
  if (p.conv > 0.0) {
    let sh = p.conv * (0.35 + 0.65 * min(1.0, length(vec2<f32>(u, v))));
    col = vec3<f32>(sample_h(fx - sh, yr).r, sample_h(fx, yr).g, sample_h(fx + sh, yr).b);
  } else {
    col = sample_h(fx, yr);
  }
  col.r *= (1.0 + p.warm * 0.14);
  col.b *= (1.0 - p.warm * 0.16);
  let lum = clamp(dot(col, vec3<f32>(0.3, 0.59, 0.11)), 0.0, 1.0);
  let scan_w = 1.0 - p.scan + p.scan * exp(-(dy * dy) * (6.0 / (1.0 + p.glow * 2.5 * lum)));
  let w = scan_w * vig * (p.cbri * (1.0 + p.scan * 0.38) / max(0.05, 1.0 - p.mask * 0.48));
  return vec4<f32>(clamp(col * w, 0.0, 1.0), 1.0);
}
"#;

pub struct CrtBuffers {
    pub out: Vec<u8>,
    pub lut: [f32; 1024],
}

impl CrtBuffers {
    pub fn new(ow: usize, oh: usize) -> Self {
        Self {
            out: vec![255u8; ow * oh * 4],
            lut: [0.0; 1024],
        }
    }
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

pub fn render_crt_rgba(
    src: &[u8],
    dw: usize,
    dh: usize,
    scale: usize,
    a: &NtscrtParams,
    bufs: &mut CrtBuffers,
) -> (usize, usize) {
    let ow = dw * scale;
    let oh = dh * scale;
    if bufs.out.len() != ow * oh * 4 {
        bufs.out.resize(ow * oh * 4, 255);
    }

    let sc = a.scan;
    let mk = a.mask;
    let mt = a.mask_t.round() as i32;
    let gl = a.glow;
    let wr = 1.0 + a.warm * 0.14;
    let wb = 1.0 - a.warm * 0.16;
    let br = a.cbri * (1.0 + sc * 0.38) / (1.0 - mk * 0.48).max(0.05);
    let m1 = 1.0 - mk;
    let slot_dim = 1.0 - mk * 0.32;
    let half_s = 0.5 / scale as f32;
    let k_curv = a.curve;
    let vg = a.vig;
    let conv = a.conv;

    let mut avg_luma = 0.0f32;
    if a.crt_sag > 0.01 && !src.is_empty() {
        let step = (src.len() / 512).max(4) & !3;
        let mut sum = 0.0f64;
        let mut cnt = 0usize;
        let mut idx = 1usize;
        while idx < src.len() {
            sum += src[idx] as f64;
            cnt += 1;
            idx += step;
        }
        avg_luma = ((sum / (cnt.max(1) as f64 * 255.0)) as f32) * a.crt_sag * 0.055;
    }
    let sag_scale = if avg_luma > 0.0 { 1.0 / (1.0 + avg_luma) } else { 1.0 };

    for l in 0..32 {
        let kk = 6.0 / (1.0 + gl * 2.5 * (l as f32 / 31.0));
        for j in 0..32 {
            bufs.lut[l * 32 + j] = 1.0 - sc + sc * (-(j as f32 / 124.0) * kk).exp();
        }
    }
    let lut = &bufs.lut;

    let render_row = |oy: usize, row: &mut [u8]| {
        let v = (oy as f32 + 0.5) / oh as f32 * 2.0 - 1.0;
        let row_off = if mt == 1 {
            if (oy & 3) >= 2 { 1 } else { 0 }
        } else if mt == 2 {
            oy & 1
        } else {
            0
        };
        let slot_row = if mt == 1 && (oy & 3) == 3 { slot_dim } else { 1.0 };

        for ox in 0..ow {
            let u = (ox as f32 + 0.5) / ow as f32 * 2.0 - 1.0;
            let uu = (if k_curv > 0.0 { u * (1.0 + v * v * k_curv) } else { u }) * sag_scale;
            let vv = (if k_curv > 0.0 { v * (1.0 + u * u * k_curv) } else { v }) * sag_scale;
            let o = ox * 4;
            if uu < -1.0 || uu > 1.0 || vv < -1.0 || vv > 1.0 {
                row[o] = 0;
                row[o + 1] = 0;
                row[o + 2] = 0;
                row[o + 3] = 255;
                continue;
            }
            let fx = (uu + 1.0) * 0.5 * dw as f32 - 0.5;
            let fy_raw = (vv + 1.0) * 0.5 * dh as f32;
            let fl = fx.floor();
            let x0 = (fl as isize).clamp(0, dw as isize - 1) as usize;
            let x1 = (x0 + 1).min(dw - 1);
            let ax = if fx < 0.0 || fx >= (dw - 1) as f32 { 0.0 } else { fx - fl };
            let yr = (fy_raw.floor() as isize).clamp(0, dh as isize - 1) as usize;
            let s_pos = fy_raw - half_s;
            let dy = s_pos - s_pos.round();
            let d2 = dy * dy;
            let vig = 1.0 - vg * (u * u + v * v) * 0.35;

            let a_idx = (yr * dw + x0) * 4;
            let b_idx = (yr * dw + x1) * 4;
            let g = src[a_idx + 1] as f32 + (src[b_idx + 1] as f32 - src[a_idx + 1] as f32) * ax;

            let (r, bl) = if conv > 0.0 {
                let edge = 0.35 + 0.65 * u.hypot(v).min(1.0);
                let sh = conv * edge;
                let fxr = fx - sh;
                let flr = fxr.floor();
                let xr0 = (flr as isize).clamp(0, dw as isize - 1) as usize;
                let xr1 = (xr0 + 1).min(dw - 1);
                let xr = if fxr < 0.0 || fxr >= (dw - 1) as f32 { 0.0 } else { fxr - flr };
                let ar0 = (yr * dw + xr0) * 4;
                let ar1 = (yr * dw + xr1) * 4;

                let fxb = fx + sh;
                let flb = fxb.floor();
                let xb0 = (flb as isize).clamp(0, dw as isize - 1) as usize;
                let xb1 = (xb0 + 1).min(dw - 1);
                let xb = if fxb < 0.0 || fxb >= (dw - 1) as f32 { 0.0 } else { fxb - flb };
                let ab0 = (yr * dw + xb0) * 4 + 2;
                let ab1 = (yr * dw + xb1) * 4 + 2;

                (
                    src[ar0] as f32 + (src[ar1] as f32 - src[ar0] as f32) * xr,
                    src[ab0] as f32 + (src[ab1] as f32 - src[ab0] as f32) * xb,
                )
            } else {
                (
                    src[a_idx] as f32 + (src[b_idx] as f32 - src[a_idx] as f32) * ax,
                    src[a_idx + 2] as f32 + (src[b_idx + 2] as f32 - src[a_idx + 2] as f32) * ax,
                )
            };

            let r_w = r * wr;
            let b_w = bl * wb;
            let lm = ((r_w * 0.3 + g * 0.59 + b_w * 0.11) * 0.12157) as i32;
            let lm_u = lm.clamp(0, 31) as usize;
            let dj = ((d2 * 124.0) as usize).min(31);
            let wgt = lut[(lm_u << 5) + dj] * vig * br * slot_row;
            let mx = if mt == 3 { (ox >> 1) % 3 } else { (ox + row_off) % 3 };
            row[o] = clamp_u8(r_w * wgt * if mx == 0 { 1.0 } else { m1 });
            row[o + 1] = clamp_u8(g * wgt * if mx == 1 { 1.0 } else { m1 });
            row[o + 2] = clamp_u8(b_w * wgt * if mx == 2 { 1.0 } else { m1 });
            row[o + 3] = 255;
        }
    };

    #[cfg(feature = "parallel")]
    bufs.out
        .par_chunks_mut(ow * 4)
        .enumerate()
        .for_each(|(oy, row)| render_row(oy, row));

    #[cfg(not(feature = "parallel"))]
    bufs.out
        .chunks_mut(ow * 4)
        .enumerate()
        .for_each(|(oy, row)| render_row(oy, row));

    (ow, oh)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_crt_grid() {
        let src = vec![200u8; 32 * 24 * 4];
        let params = NtscrtParams::default();
        let mut bufs = CrtBuffers::new(64, 48);
        let (ow, oh) = render_crt_rgba(&src, 32, 24, 2, &params, &mut bufs);
        assert_eq!((ow, oh), (64, 48));
        assert_eq!(bufs.out.len(), 64 * 48 * 4);
    }
}
