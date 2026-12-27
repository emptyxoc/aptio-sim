// Plain C interface to IFRExtractor-RS. build.ps1 copies this file to src/api.rs of the patched copy.
// One WebAssembly instance handles one module, so nothing is ever freed.

use std::sync::{Mutex, OnceLock};

use sha256::digest;

use {framework_find_string_and_form_packages, framework_ifr_extract};
use {uefi_find_string_and_form_packages, uefi_ifr_extract};
use {FormPackage, StringPackage};

#[link(wasm_import_module = "env")]
extern "C" {
    // The host throws when the time is up, which ends the instance
    fn aptio_tick();
}

static TICKS: Mutex<u32> = Mutex::new(0);
static DIGEST: OnceLock<String> = OnceLock::new();
static MODULE: OnceLock<Module> = OnceLock::new();

struct Module {
    data: Vec<u8>,
    uefi: (Vec<StringPackage>, Vec<FormPackage>),
    framework: (Vec<StringPackage>, Vec<FormPackage>),
}

/// Called in the loops over the bytes of the module
pub fn tick() {
    let mut ticks = TICKS.lock().unwrap();
    *ticks = ticks.wrapping_add(1);
    if *ticks % 1024 == 0 {
        unsafe { aptio_tick() }
    }
}

/// The header line of each dump has the hash of the whole module
pub fn digest_once(data: &[u8]) -> &'static String {
    DIGEST.get_or_init(|| digest(data))
}

#[no_mangle]
pub extern "C" fn ifr_alloc(size: usize) -> *mut u8 {
    Box::leak(vec![0u8; size].into_boxed_slice()).as_mut_ptr()
}

/// Takes over the block that ifr_alloc returned
#[no_mangle]
pub unsafe extern "C" fn ifr_open(address: *mut u8, size: usize) {
    let data = Vec::from_raw_parts(address, size, size);
    let uefi = uefi_find_string_and_form_packages(&data);
    let framework = framework_find_string_and_form_packages(&data);
    let _ = MODULE.set(Module { data, uefi, framework });
}

fn packages(framework: u32) -> &'static (Vec<StringPackage>, Vec<FormPackage>) {
    let module = MODULE.get().unwrap();
    if framework != 0 { &module.framework } else { &module.uefi }
}

#[no_mangle]
pub extern "C" fn ifr_form_count(framework: u32) -> usize {
    packages(framework).1.len()
}

#[no_mangle]
pub extern "C" fn ifr_form_offset(framework: u32, index: usize) -> usize {
    packages(framework).1[index].offset
}

#[no_mangle]
pub extern "C" fn ifr_string_count(framework: u32) -> usize {
    packages(framework).0.len()
}

#[no_mangle]
pub extern "C" fn ifr_string_offset(framework: u32, index: usize) -> usize {
    packages(framework).0[index].offset
}

/// Writes address and size of the language name
#[no_mangle]
pub unsafe extern "C" fn ifr_language(framework: u32, index: usize, result: *mut [usize; 2]) {
    let language = &packages(framework).0[index].language;
    *result = [language.as_ptr() as usize, language.len()];
}

/// Writes address and size of the text, which the host frees with ifr_free
#[no_mangle]
pub unsafe extern "C" fn ifr_extract(framework: u32, form: usize, string: usize, verbose: u32, result: *mut [usize; 2]) {
    let (strings, forms) = packages(framework);
    let data = &MODULE.get().unwrap().data;
    let extract = if framework != 0 { framework_ifr_extract } else { uefi_ifr_extract };
    let text = extract(data, &forms[form], &strings[string], verbose != 0).into_boxed_slice();
    *result = [text.as_ptr() as usize, text.len()];
    Box::leak(text);
}

#[no_mangle]
pub unsafe extern "C" fn ifr_free(address: *mut u8, size: usize) {
    drop(Vec::from_raw_parts(address, size, size));
}
