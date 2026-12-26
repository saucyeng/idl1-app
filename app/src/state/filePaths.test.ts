import { describe, expect, it } from "vitest";

import { fileNameOf, isPhotoPath, isVideoPath } from "./filePaths";

describe("fileNameOf", () => {
  it("fileNameOf — a Windows path — returns the file's own name", () => {
    expect(fileNameOf("C:\\rides\\2026\\ride-03.idl0")).toBe("ride-03.idl0");
  });

  it("fileNameOf — a POSIX path — returns the file's own name", () => {
    expect(fileNameOf("/home/rider/rides/ride-03.idl0")).toBe("ride-03.idl0");
  });

  it("fileNameOf — a bare name with no separator — returns it unchanged", () => {
    expect(fileNameOf("ride-03.idl0")).toBe("ride-03.idl0");
  });
});

describe("isPhotoPath", () => {
  it("isPhotoPath — dropped files — takes photos by extension in any case and nothing else", () => {
    // Arrange / Act / Assert
    expect(isPhotoPath("C:\bikes\force.JPG")).toBe(true);
    expect(isPhotoPath("/tmp/side.webp")).toBe(true);
    expect(isPhotoPath("ride.idl0")).toBe(false);
    expect(isPhotoPath("jpg")).toBe(false);
  });
});

describe("isVideoPath", () => {
  it("isVideoPath — mp4 in either case — true; a log — false", () => {
    expect(isVideoPath("C:\\GoPro\\GX010123.MP4")).toBe(true);
    expect(isVideoPath("/clips/run.mp4")).toBe(true);
    expect(isVideoPath("C:\\logs\\ride.idl0")).toBe(false);
  });
});
