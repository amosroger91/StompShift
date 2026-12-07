"""Copy open-stomp-lib's NAM module (MIT OR Apache-2.0) into this crate, with the one patch the
browser needs: wasm32-unknown-unknown has no threads, so the optimiser's work-stealing `par_map`
runs inline when only one thread is available (as `par_chunks` already does upstream).

Run after updating vendor/soran/open-stomp-lib:  python sync_nam.py
"""
import pathlib
import subprocess

HERE = pathlib.Path(__file__).resolve().parent
UP = HERE.parents[3] / "vendor" / "soran" / "open-stomp-lib"
DST = HERE / "src" / "nam"

PATCH_FROM = """    let threads = std::thread::available_parallelism().map_or(1, |t| t.get()).clamp(1, 16).min(n.max(1));
    let mut done: Vec<(usize, T)> = std::thread::scope(|s| {"""
PATCH_TO = """    let threads = std::thread::available_parallelism().map_or(1, |t| t.get()).clamp(1, 16).min(n.max(1));
    if threads == 1 {
        // stompshift wasm patch: no threads in the browser
        return (0..n).map(&f).collect();
    }
    let mut done: Vec<(usize, T)> = std::thread::scope(|s| {"""

OBJECTIVE = """
/// stompshift wasm addition: the optimiser's objective for given upload data (lower = the simulated
/// pedal is closer to the model). Used to check browser conversions against native ones.
pub fn objective(model: &mut Model, data: &[f32]) -> f64 {
    let o = Options::default();
    let signal = test_signal();
    let target = render_target(model, &signal.x);
    let problem = Problem::new(&signal.x, &target, &train_slices(&signal.segments), o.weighting);
    let (h1, h2) = super::convert::pedal_irs(data);
    let c = [problem.curves.of(&h1), problem.curves.of(&h2)];
    problem.evaluate(&c, o.smoothness).value
}
"""


def main():
    DST.mkdir(parents=True, exist_ok=True)
    for f in (UP / "src" / "nam").glob("*.rs"):
        text = f.read_text(encoding="utf-8")
        if f.name == "optimise.rs":
            assert PATCH_FROM in text, "upstream par_map changed: update the patch"
            text = text.replace(PATCH_FROM, PATCH_TO)
            marker = "\n#[cfg(test)]\nmod tests {"
            assert marker in text, "upstream test module moved: update the patch"
            text = text.replace(marker, OBJECTIVE + marker, 1)
        (DST / f.name).write_text(text, encoding="utf-8", newline="\n")
    rev = subprocess.run(["git", "-C", str(UP), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    (DST / "UPSTREAM.txt").write_text(
        f"Copied from https://github.com/JackMechem/open-stomp-lib src/nam at {rev}\n"
        "License: MIT OR Apache-2.0 (Copyright (c) 2026 The open-stomp contributors).\n"
        "Patched: optimise.rs par_map runs inline with one thread (wasm); added optimise::objective.\n",
        encoding="utf-8")
    print("synced", rev)


if __name__ == "__main__":
    main()
