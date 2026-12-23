import { describe, expect, it } from "vitest";

import { feedbackUrl } from "./feedback";

describe("feedbackUrl", () => {
  it("feedbackUrl — a screen and version rows — a new issue in the private repository carrying both", () => {
    const url = new URL(feedbackUrl("notebook", [{ label: "Build", value: "221 · nightly" }], "Android 16; Pixel & co"));

    expect(url.origin + url.pathname).toBe("https://github.com/saucyeng/idl1-feedback/issues/new");
    const body = url.searchParams.get("body");
    expect(body).toContain("Screen: notebook\nBuild: 221 · nightly\nDevice: Android 16; Pixel & co");
  });

  it("feedbackUrl — no known screen — the line is left for the person to fill in", () => {
    const url = new URL(feedbackUrl(null, [], "x"));

    expect(url.searchParams.get("body")).toContain("Screen: \nDevice: x");
  });
});
