import type { HostVarPayload, RasterFramePayload } from "../host/protocol";

/** What cell code sees for a host variable: a JSON value as sent, or an array
 *  of records for Plot. `windows`, `unit` and the like are properties of the
 *  array itself, hidden from iteration. */
export function hostValue(payload: HostVarPayload): unknown {
  if (payload.kind === "json") return payload.value;
  const records = payload.kind === "table" ? tableRecords(payload) : payload.frames.map(rasterRecord);
  for (const [name, value] of Object.entries({ ...payload.props, windows: payload.windows })) {
    Object.defineProperty(records, name, { value, enumerable: false });
  }
  return records;
}

function tableRecords({ length, columns }: Extract<HostVarPayload, { kind: "table" }>): Record<string, number>[] {
  const records = Array.from({ length }, (): Record<string, number> => ({}));
  for (const [name, buffer] of Object.entries(columns)) {
    const column = new Float64Array(buffer);
    for (let i = 0; i < length; i++) records[i][name] = column[i];
  }
  return records;
}

/** One window's picture as `Plot.image` takes it: its centre in data
 *  coordinates, its size in CSS px, and `w`, the window it's a facet for. */
function rasterRecord(frame: RasterFramePayload) {
  return {
    x: (frame.xDomain[0] + frame.xDomain[1]) / 2,
    y: (frame.yDomain[0] + frame.yDomain[1]) / 2,
    iw: frame.pixelWidth,
    ih: frame.pixelHeight,
    src: rasterDataUrl(frame),
    w: frame.windowIndex,
  };
}

/** The frame as a PNG `data:` URL, since the sandbox's opaque origin can't
 *  load the page's `blob:` URLs. Empty for a frame with no area. */
// TODO(idl0): encodes on the main thread, longer than a frame for a full-size
// raster; it runs once per fetch, never during a gesture.
function rasterDataUrl({ pixelWidth, pixelHeight, pixels }: RasterFramePayload): string {
  const rgba = new Uint8ClampedArray(pixels);
  const size = pixelWidth * pixelHeight * 4;
  if (size <= 0 || rgba.length < size) return "";
  const canvas = document.createElement("canvas");
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const ctx = canvas.getContext("2d");
  if (ctx === null) return "";
  ctx.putImageData(new ImageData(rgba.subarray(0, size), pixelWidth, pixelHeight), 0, 0);
  return canvas.toDataURL("image/png");
}
