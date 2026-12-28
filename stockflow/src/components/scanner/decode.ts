import type * as Reader from "zxing-wasm/reader";

const OPTIONS: Reader.ReaderOptions = {
  formats: ["EAN13", "EAN8", "UPCA", "UPCE", "ITF14", "Code128", "Code39", "Code93", "QRCode", "DataMatrix"],
  tryHarder: true,
  tryRotate: true,
  tryInvert: false,
  maxNumberOfSymbols: 1,
};

let library: Promise<typeof Reader> | null = null;

/** Розпізнавач (приблизно 1 МБ) завантажується лише тоді, коли відкрито сканер, і лише з нашого сервера. */
export function loadDecoder(): Promise<typeof Reader> {
  library ??= import("zxing-wasm/reader")
    .then(async (reader) => {
      const wasm = new URL("zxing-wasm/reader/zxing_reader.wasm", import.meta.url).href;
      await reader.prepareZXingModule({
        overrides: { locateFile: (file: string) => (file.endsWith(".wasm") ? wasm : file) },
        fireImmediately: true,
      });
      return reader;
    })
    .catch((error: unknown) => {
      library = null;
      throw error;
    });
  return library;
}

export async function decode(image: ImageData): Promise<string | null> {
  const [result] = await (await loadDecoder()).readBarcodes(image, OPTIONS);
  return result?.isValid && result.text ? result.text : null;
}
