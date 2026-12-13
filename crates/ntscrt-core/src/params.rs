use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EventType {
    Track,
    Scan,
    Vhold,
    Hhold,
    Audio,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TimelineEvent {
    pub id: u32,
    #[serde(rename = "type")]
    pub kind: EventType,
    pub start: f64,
    pub len: f64,
    #[serde(default)]
    pub n: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct NtscrtParams {
    pub crop: f32,
    pub dh: f32,
    pub samp: f32,
    pub interlace: f32,

    pub tape: f32,
    pub gen: f32,
    pub comp: f32,
    pub comb: f32,
    pub lsmear: f32,
    pub clp: f32,
    pub cbleed: f32,
    pub csat: f32,
    pub cdx: f32,
    pub cph: f32,
    pub cphn: f32,
    pub lnoise: f32,
    pub cnoise: f32,
    pub snow: f32,
    pub fleck: f32,
    pub ring: f32,
    pub sharp: f32,
    pub tsat: f32,
    pub bstreak: f32,
    pub ghost: f32,
    pub gdel: f32,
    pub gblur: f32,
    pub edge: f32,
    pub closs: f32,
    pub vblend: f32,
    pub hs: f32,
    pub hss: f32,
    pub hsa: f32,
    pub hsw: f32,
    pub hsx: f32,
    pub hswh: f32,
    pub tnh: f32,
    pub tnw: f32,
    pub tns: f32,
    pub tna: f32,
    pub tni: f32,
    pub tnsm: f32,

    pub sig: f32,
    pub bri: f32,
    pub hum: f32,
    pub rfint: f32,
    pub jit: f32,
    pub pause: f32,
    pub crk: f32,
    pub clog: f32,
    pub drop: f32,
    pub dcomp: f32,
    pub over: f32,
    pub tear: f32,
    pub blue: f32,
    pub bars: f32,
    #[serde(rename = "barsT")]
    pub bars_t: f32,
    pub stutter: f32,
    pub hue: f32,
    #[serde(rename = "hueLink")]
    pub hue_link: f32,

    pub scan: f32,
    pub mask: f32,
    #[serde(rename = "maskT")]
    pub mask_t: f32,
    pub curve: f32,
    pub glow: f32,
    pub bloom: f32,
    pub conv: f32,
    pub bezel: f32,
    pub glare: f32,
    pub warm: f32,
    pub vig: f32,
    pub cbri: f32,

    #[serde(flatten)]
    pub extra: HashMap<String, f32>,
}

impl Default for NtscrtParams {
    fn default() -> Self {
        Self {
            crop: 1.0,
            dh: 240.0,
            samp: 0.0,
            interlace: 0.0,
            tape: 3.0,
            gen: 0.0,
            comp: 0.25,
            comb: 0.4,
            lsmear: 0.25,
            clp: 4.0,
            cbleed: 0.25,
            csat: 1.05,
            cdx: 2.0,
            cph: 0.0,
            cphn: 0.1,
            lnoise: 0.12,
            cnoise: 0.15,
            snow: 0.004,
            fleck: 0.15,
            ring: 0.25,
            sharp: 0.3,
            tsat: 0.2,
            bstreak: 0.0,
            ghost: 0.0,
            gdel: 12.0,
            gblur: 0.0,
            edge: 0.12,
            closs: 0.01,
            vblend: 1.0,
            hs: 6.0,
            hss: 0.3,
            hsa: 0.5,
            hsw: 1.0,
            hsx: 0.0,
            hswh: 0.025,
            tnh: 12.0,
            tnw: 5.0,
            tns: 0.15,
            tna: 0.5,
            tni: 0.25,
            tnsm: 0.5,
            sig: 1.0,
            bri: 1.0,
            hum: 0.0,
            rfint: 0.0,
            jit: 0.0,
            pause: 0.0,
            crk: 0.0,
            clog: 0.0,
            drop: 0.0,
            dcomp: 0.0,
            over: 0.0,
            tear: 0.0,
            blue: 0.0,
            bars: 0.03,
            bars_t: 0.015,
            stutter: 0.0,
            hue: 0.0,
            hue_link: 0.6,
            scan: 0.6,
            mask: 0.35,
            mask_t: 1.0,
            curve: 0.08,
            glow: 0.3,
            bloom: 0.35,
            conv: 0.4,
            bezel: 0.25,
            glare: 0.15,
            warm: 0.05,
            vig: 0.3,
            cbri: 1.1,
            extra: HashMap::new(),
        }
    }
}

impl NtscrtParams {
    #[inline]
    pub fn event_param(&self, id: u32, key: &str, default: f32) -> f32 {
        let full = format!("e{}.{}", id, key);
        self.extra.get(&full).copied().unwrap_or(default)
    }
}
