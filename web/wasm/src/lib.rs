//! C-ABI exports for the browser. Memory is passed as (ptr, len) into this module's linear memory;
//! JS allocates with `alloc`/`dealloc`. Handles are boxed models.
#![allow(clippy::missing_safety_doc)]

#[allow(dead_code)]
pub mod nam;

use nam::Model;
use nam::convert::{self, Measure};

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    /// Progress callback from JS: return 0 to stop early.
    fn progress(done: u32, total: u32) -> u32;
}

static mut LAST_ERROR: Vec<u8> = Vec::new();
static mut RESULT: Vec<f32> = Vec::new();

fn set_error(e: String) {
    unsafe { LAST_ERROR = e.into_bytes() }
}

#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn dealloc(p: *mut u8, len: usize) {
    unsafe { drop(Vec::from_raw_parts(p, 0, len.max(1))) }
}

#[unsafe(no_mangle)]
pub extern "C" fn error_ptr() -> *const u8 {
    unsafe { (*(&raw const LAST_ERROR)).as_ptr() }
}
#[unsafe(no_mangle)]
pub extern "C" fn error_len() -> usize {
    unsafe { (*(&raw const LAST_ERROR)).len() }
}
#[unsafe(no_mangle)]
pub extern "C" fn result_ptr() -> *const f32 {
    unsafe { (*(&raw const RESULT)).as_ptr() }
}
#[unsafe(no_mangle)]
pub extern "C" fn result_len() -> usize {
    unsafe { (*(&raw const RESULT)).len() }
}

/// Load a .nam (JSON text). Returns a handle, or 0 with the error in error_ptr/len.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn nam_load(p: *const u8, len: usize) -> *mut Model {
    let s = unsafe { std::slice::from_raw_parts(p, len) };
    let Ok(text) = std::str::from_utf8(s) else {
        set_error("not UTF-8".into());
        return std::ptr::null_mut();
    };
    match Model::from_json_str(text) {
        Ok(m) => Box::into_raw(Box::new(m)),
        Err(e) => {
            set_error(e.to_string());
            std::ptr::null_mut()
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn nam_free(m: *mut Model) {
    if !m.is_null() {
        unsafe { drop(Box::from_raw(m)) }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn nam_reset(m: *mut Model) {
    unsafe { (*m).reset() }
}

/// Model sample rate (0 if the file doesn't say).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn nam_sample_rate(m: *mut Model) -> f64 {
    unsafe { (*m).sample_rate().unwrap_or(0.0) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn nam_process(m: *mut Model, input: *const f32, output: *mut f32, n: usize) {
    unsafe {
        let i = std::slice::from_raw_parts(input, n);
        let o = std::slice::from_raw_parts_mut(output, n);
        (*m).process(i, o);
    }
}

/// Convert for the pedal. measure: 0 app, 1 clean, 2 optimised (calls `progress`).
/// Result: 2048 floats (upload data) + [factor, normalise gain dB] in result_ptr/len.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn nam_convert(m: *mut Model, measure: u32, normalise: u32) -> u32 {
    let model = unsafe { &mut *m };
    let bla = convert::excitation();
    let mut c = match measure {
        0 => convert::convert_measured(model, &bla, Measure::App),
        1 => convert::convert_measured(model, &bla, Measure::Clean),
        _ => convert::convert_optimised(model, &bla, &mut |d, t| unsafe { progress(d as u32, t as u32) != 0 }),
    };
    let gain = if normalise != 0 { convert::normalise_level(&mut c, model) } else { 0.0 };
    let mut out = c.data.clone();
    out.push(c.factor);
    out.push(gain as f32);
    unsafe { RESULT = out };
    1
}

/// The optimiser's objective for 2048 floats of upload data (lower = closer to the model).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn nam_objective(m: *mut Model, data: *const f32) -> f64 {
    let model = unsafe { &mut *m };
    let d = unsafe { std::slice::from_raw_parts(data, 2048) };
    nam::optimise::objective(model, d)
}
