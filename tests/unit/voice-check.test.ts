import { describe, expect, it } from "vitest";
import { loudnessProblem, wordProblem } from "@/server/core/voice-check";

// The texts of a real film run (2026-11-29): what was meant, and what speech-to-text heard on each take.
const L07 = "In 1828, under the Thames, the river burst in. Six men died. His son Isambard barely survived. The tunnel still opened in 1843.";
const L07_SAY = "In eighteen twenty-eight, under the Thames, the river burst in. Six men died. His son Isambard barely survived. The tunnel still opened in eighteen forty-three.";
const L11 = "Then come trains, and heat. Surprise: London's deep Tube clay started near 14 degrees Celsius. It has warmed to between 19 and 26.";
const L05 = "But buildings and a river block your path. So you tunnel sideways, where soft ground can collapse.";
const L04 = "Now your street's a pit. So you lay a temporary road across, build underneath, then bury it. That's cut-and-cover.";
const L06 = "Engineer Marc Brunel designed a tunneling shield to protect diggers, reportedly inspired by shipworms.";

describe("wordProblem", () => {
  it("lets a dropped or swapped opening joining word pass, but not a dropped fact", () => {
    const meant = ["But batteries run out in minutes."];
    expect(wordProblem(meant, "The batteries run out in minutes.")).toBeNull();
    expect(wordProblem(meant, "Batteries run out in minutes.")).toBeNull();
    expect(wordProblem(meant, "But batteries do not run out in minutes.")).not.toBeNull();
    expect(wordProblem(meant, "But batteries run out in hours.")).not.toBeNull();
    expect(wordProblem(["So the tunnel opened."], "Tunnel opened.")).not.toBeNull(); // two words missing
  });
  it("treats British and American -tre/-ter spellings as the same word", () => {
    expect(wordProblem(["This is a data centre."], "This is a data center.")).toBeNull();
  });
  it("rejects the real bad takes and says what it heard", () => {
    const bad = wordProblem([L07_SAY, L07], "He was waiting for the bus. The river burst in. Six men died. His son Aizambard barely survived. The tunnel still opened in 1843.");
    expect(bad).toContain("waiting for the bus");
    expect(wordProblem([L11], "Thence kaagai wait paani kondru ndaan. Surprise! London's deep tube clay started near 14 degrees Celsius. It has warmed to between 19 and 26.")).not.toBeNull();
    expect(wordProblem([L05], "Buildings block your path, so you tunnel sideways.")).not.toBeNull();
    expect(wordProblem([L05], "Buildings and a river block your path, so you tunnel sideways where soft ground can collapse.")).toBeNull(); // only the opening \"But\" is missing
  });

  it("passes the real good takes", () => {
    expect(wordProblem([L07_SAY, L07], "In 1828, under the Thames, the river burst in. Six men died. His son Isambard barely survived. The tunnel still opened in 1843.")).toBeNull();
    expect(wordProblem([L11], "Then, come trains and heat, surprise! London's deep tube clay started near 14 degrees Celsius. It has warmed to between 19 and 26.")).toBeNull();
    expect(wordProblem([L04], "Now, your streets are pit, so you lay a temporary road across, built underneath, then bury it. That's cut and cover.")).toBeNull();
    expect(wordProblem([L06], "Engineer Mark Brunel designed a tunneling shield to protect diggers, reportedly inspired by ship worms.")).toBeNull();
  });

  it("treats numbers and their words as the same, either way round", () => {
    expect(wordProblem(["It opened in 1828 with 14 men."], "It opened in eighteen twenty eight with fourteen men.")).toBeNull();
    expect(wordProblem(["It opened in eighteen twenty-eight with fourteen men."], "It opened in 1828 with 14 men.")).toBeNull();
    expect(wordProblem(["Built in 2009 for 26 trains."], "Built in two thousand nine for twenty-six trains.")).toBeNull();
  });

  it("rejects a lost or added 'not', extra words at an end, and silence", () => {
    expect(wordProblem(["The old bridge did not fall that day."], "The old bridge did fall that day.")).not.toBeNull();
    expect(wordProblem(["It didn't fall that day at all."], "It did fall that day at all.")).not.toBeNull();
    expect(wordProblem(["You have built it."], "You have built it. Thank you.")).not.toBeNull();
    expect(wordProblem(["You have built it."], "")).not.toBeNull();
  });

  it("lets one wrong word in the middle pass (the known gap)", () => {
    expect(wordProblem(["The river was deep and cold."], "The river was wide and cold.")).toBeNull();
  });

  it("keeps the reason short", () => {
    expect(wordProblem(["Short line."], "blah ".repeat(200))!.length).toBeLessThan(200);
  });
});

describe("loudnessProblem", () => {
  it("allows 4 dB either side of -16", () => {
    for (const ok of [-16, -19.9, -12.1]) expect(loudnessProblem(ok)).toBeNull();
    for (const bad of [-43.3, -20.1, -11.9, -Infinity, NaN]) expect(loudnessProblem(bad)).not.toBeNull();
  });
});

describe("wordProblem: numbers and opposites matter even in the middle of a line", () => {
  it.each([
    ["The clay was about 14 degrees when dug.", "The clay was about 40 degrees when dug."],
    ["The tunnel opened in 1843 for walkers.", "The tunnel opened in 1853 for walkers."],
    ["It took seven years to finish the work.", "It took seventy years to finish the work."],
    ["It has fourteen lamps along the wall.", "It has forty lamps along the wall."],
    ["It weighs 660 tonnes when it is full.", "It weighs 650 tonnes when it is full."],
    ["The pipe is 3.5 metres wide inside.", "The pipe is 35 metres wide inside."],
    ["The water level began to increase", "The water level began to decrease"],
    ["That makes it possible to dig here.", "That makes it impossible to dig here."],
  ])("rejects %s heard as %s", (meant, heard) => {
    expect(wordProblem([meant], heard)).not.toBeNull();
  });
  it("still passes the same number written another way", () => {
    expect(wordProblem(["It weighs 1,000 tonnes when it is full."], "It weighs 1000 tonnes when it is full.")).toBeNull();
    expect(wordProblem(["The pipe is 3.5 metres wide inside."], "The pipe is three point five metres wide inside.")).toBeNull();
    expect(wordProblem(["It warmed to between 19 and 26 degrees."], "It warmed to between nineteen and twenty-six degrees.")).toBeNull();
  });
  // What speech-to-text heard on the twelve good lines of the live run on 2026-11-29.
  it.each([
    ["There's a hole in your street. You're turning it into a metro.", "There's a hole in your street. You're turning it into a metro."],
    ["First plan: just keep digging. The dirt walls cave in.", "First plan, just keep digging the dirt walls cave in."],
    ["So you wall the sides and wedge steel beams between them: retaining walls and struts.", "So you wall the sides and wedge steel beams between them, retaining walls and struts."],
    ["Now your street's a pit. So you lay a temporary road across, build underneath, then bury it. That's cut-and-cover.", "Now your street's a pit, so you lay a temporary road across, build underneath, then bury it. That's cut and cover."],
    ["But buildings and a river block your path. So you tunnel sideways, where soft ground can collapse.", "But buildings and a river block your path. So you tunnel sideways where soft ground can collapse."],
    ["Engineer Marc Brunel designed a tunneling shield to protect diggers, reportedly inspired by shipworms.", "Engineer Mark Brunel designed a tunnelling shield to protect diggers reportedly inspired by shipworms."],
    ["In 1828, under the Thames, the river burst in. Six men died. His son Isambard barely survived. The tunnel still opened in 1843.", "In 1828, under the temps, the river burst in. Six men died. His son Isambard barely survived. The tunnel still opened in 1843."],
    ["Your machine packs dug soil against the front, pushing back. That's earth pressure balance.", "Your machine packs dug soil against the front, pushing back. That's earth pressure balance."],
    ["Behind it, you build concrete rings. The machine pushes off them. That's segmental lining.", "Behind it, you build concrete rings. The machine pushes off them. That's segmental lining."],
    ["Outside each ring is a gap. Fill it with grout, or your street can sink.", "Outside each ring is a gap. Fill it with grout or your street can sink."],
    ["Then come trains, and heat. Surprise: London's deep Tube clay started near 14 degrees Celsius. It has warmed to between 19 and 26.", "Then come trains and heat. Surprise! London's deep-tripped clay started near 14 degrees Celsius. It has warmed to between 19 and 26."],
    ["So you add vents, track and signals. That hole now carries a city. You have built it.", "So you add vents, track and signals. That hole now carries a city. You have built it."],
  ])("passes the real good take of: %s", (meant, heard) => {
    expect(wordProblem([meant], heard)).toBeNull();
  });
});
