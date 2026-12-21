// Browser-side preview of ESP-IDF build outputs, mirroring the server's
// classify_file() in devices/ota.py. The server re-checks everything; this
// only tells the user what they are about to upload.

const CHIPS = { 0: "esp32", 2: "esp32s2", 5: "esp32c3", 9: "esp32s3", 12: "esp32c2", 13: "esp32c6", 16: "esp32h2", 18: "esp32p4" };
const KEEP_JSON = ["project_description.json", "flasher_args.json"];

export const KIND_LABEL = {
  app: "App image — sent over the air",
  bootloader: "Bootloader — stored, USB flash only",
  partition_table: "Partition table — stored, USB flash only",
  ota_data: "OTA data — stored",
  merged_image: "Merged flash image — stored, USB flash only",
  signature: "Signature",
  build_info: "Build info",
  zip: "Zip — unpacked on the server",
  other: "Not used",
};

export const baseName = (path) => path.split(/[\\/]/).pop();

// Only these leave the browser; a build folder also holds thousands of
// object files that are of no use here.
export function isFirmwareFile(path) {
  const low = baseName(path).toLowerCase();
  return /\.(bin|sig|signature|zip)$/.test(low) || KEEP_JSON.includes(low);
}

const cstr = (bytes) => {
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(end >= 0 ? bytes.slice(0, end) : bytes);
};

export async function inspectFile(file, path = file.name) {
  const low = baseName(path).toLowerCase();
  if (low.endsWith(".zip")) return { kind: "zip" };
  if (/\.(sig|signature)$/.test(low)) return { kind: "signature" };
  if (low.endsWith(".json")) {
    if (low === "project_description.json") {
      try {
        const doc = JSON.parse(await file.text());
        return { kind: "build_info", target: doc.target, version: doc.project_version, appBin: doc.app_bin };
      } catch {
        /* fall through */
      }
    }
    return { kind: "build_info" };
  }
  const head = new Uint8Array(await file.slice(0, 0x80).arrayBuffer());
  if (head[0] === 0xaa && head[1] === 0x50) return { kind: "partition_table" };
  if (low.includes("ota_data")) return { kind: "ota_data" };
  if (head[0] === 0xe9) {
    const view = new DataView(head.buffer);
    const chip = head.length >= 14 ? CHIPS[view.getUint16(12, true)] ?? `chip-${view.getUint16(12, true)}` : "";
    if (/merged|flash_image|factory/.test(low)) return { kind: "merged_image", chip };
    if (head.length >= 0x70 && view.getUint32(0x20, true) === 0xabcd5432) {
      return { kind: "app", chip, version: cstr(head.slice(0x30, 0x50)), project: cstr(head.slice(0x50, 0x70)) };
    }
    return { kind: "bootloader", chip };
  }
  if (file.size <= 0x4000) {
    const all = new Uint8Array(await file.arrayBuffer());
    if (all.length && all.every((b) => b === 0xff)) return { kind: "ota_data" };
  }
  return { kind: "other" };
}
