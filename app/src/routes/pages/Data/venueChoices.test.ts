import { describe, expect, it } from "vitest";

import { libraryVenues, nearbyTrackHint, venueChoices, visitedTrackVenue } from "./venueChoices";

describe("libraryVenues", () => {
  it("libraryVenues — tracks and rides with duplicates, blanks and case variants — one of each, sorted", () => {
    // Arrange
    const tracks = [{ venue_name: "Thunderhill" }, { venue_name: "Portland" }, { venue_name: "" }];
    const sessions = [{ venue_name: " portland " }, { venue_name: "Walden" }, { venue_name: "   " }];

    // Act
    const venues = libraryVenues(tracks, sessions);

    // Assert
    expect(venues).toEqual(["Portland", "Thunderhill", "Walden"]);
  });
});

describe("venueChoices", () => {
  const options = ["Beacon", "Broome-Tioga", "Walden"];

  it("venueChoices — empty field — every venue, no create", () => {
    // Arrange
    const text = "";

    // Act
    const choices = venueChoices(options, text, null);

    // Assert
    expect(choices).toEqual([
      { kind: "venue", value: "Beacon" },
      { kind: "venue", value: "Broome-Tioga" },
      { kind: "venue", value: "Walden" },
    ]);
  });

  it("venueChoices — a few letters — the venues containing them, case ignored, and create", () => {
    // Arrange
    const text = "b";

    // Act
    const choices = venueChoices(options, text, null);

    // Assert
    expect(choices).toEqual([
      { kind: "venue", value: "Beacon" },
      { kind: "venue", value: "Broome-Tioga" },
      { kind: "create", value: "b" },
    ]);
  });

  it("venueChoices — a new name — only create", () => {
    // Arrange
    const text = "  Snowshoe ";

    // Act
    const choices = venueChoices(options, text, null);

    // Assert
    expect(choices).toEqual([{ kind: "create", value: "Snowshoe" }]);
  });

  it("venueChoices — the field holds exactly one venue — nothing to offer", () => {
    // Arrange
    const text = "walden";

    // Act
    const choices = venueChoices(options, text, null);

    // Assert
    expect(choices).toEqual([]);
  });

  it("venueChoices — a suggestion — first, with its hint, and not listed twice", () => {
    // Arrange
    const suggested = { venue: "Walden", hint: "Nearest track: Walden MX (300 m)" };

    // Act
    const choices = venueChoices(options, "", suggested);

    // Assert
    expect(choices).toEqual([
      { kind: "suggested", value: "Walden", hint: "Nearest track: Walden MX (300 m)" },
      { kind: "venue", value: "Beacon" },
      { kind: "venue", value: "Broome-Tioga" },
    ]);
  });

  it("venueChoices — typed text the suggestion does not contain — suggestion left out", () => {
    // Arrange
    const suggested = { venue: "Walden", hint: "Nearest track" };

    // Act
    const choices = venueChoices(options, "bea", suggested);

    // Assert
    expect(choices).toEqual([
      { kind: "venue", value: "Beacon" },
      { kind: "create", value: "bea" },
    ]);
  });
});

describe("visitedTrackVenue", () => {
  const tracks = [
    { track_id: "t1", name: "Walden MX", venue_name: "Walden" },
    { track_id: "t2", name: "Practice loop", venue_name: "" },
  ];

  it("visitedTrackVenue — first visit to an unnamed track — the next named one", () => {
    // Arrange
    const visits = [{ track_id: "t2" }, { track_id: "gone" }, { track_id: "t1" }];

    // Act
    const hint = visitedTrackVenue(visits, tracks);

    // Assert
    expect(hint).toEqual({ venue: "Walden", hint: "Track ridden: Walden MX" });
  });

  it("visitedTrackVenue — no visits — null", () => {
    // Arrange
    const visits: { track_id: string }[] = [];

    // Act
    const hint = visitedTrackVenue(visits, tracks);

    // Assert
    expect(hint).toBeNull();
  });
});

describe("nearbyTrackHint", () => {
  it("nearbyTrackHint — under a kilometre — metres", () => {
    // Arrange
    const suggestion = { venue_name: "Walden", track_name: "Walden MX", distance_m: 312.4 };

    // Act
    const hint = nearbyTrackHint(suggestion);

    // Assert
    expect(hint).toEqual({ venue: "Walden", hint: "Nearest track: Walden MX (312 m)" });
  });

  it("nearbyTrackHint — over a kilometre — kilometres", () => {
    // Arrange
    const suggestion = { venue_name: "Beacon", track_name: "Descent 1", distance_m: 1530 };

    // Act
    const hint = nearbyTrackHint(suggestion);

    // Assert
    expect(hint.hint).toBe("Nearest track: Descent 1 (1.5 km)");
  });
});
