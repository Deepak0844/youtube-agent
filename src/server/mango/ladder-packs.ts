import type { LadderNiche } from "./prompts";

// What the treatment run is told for the ladder shape (the shape the owner's winning Shorts share), and one short
// rule per topic area. Prompt text only: it goes into PROMPTS.treatment when the brief asks for a ladder.

export const LADDER_RULES = `This film is a LADDER, not a plain explainer. Build the whole narration as one chain:
- Line 1 sets up the simplest version: "If you [do one trivial everyday thing], you have a [rough version of the thing]." It confirms the topic at once. If input/brief.md gives an Opening hook, line 1 of film/lines.json is exactly that text.
- Then 5 to 8 turns. Each turn is "But [one concrete problem with the version so far]." then "So [one fix]." The fix must cause or reveal the next problem. One or two short lines per turn.
- Name each new part the moment it appears ("This is a jib."), and show it on screen at that moment, not later. Each line's picture shows the problem or the fix.
- The last turn arrives at the real thing and says so. End on that payoff. No intro, no "in this video", no call to action (no subscribe, no comment below).
- Keep the narration brisk: spoken fast and plain, within the length in the brief.
Also write film/TURNS.json beside lines.json: {"turns":[{"problem":"...","fix":"..."}],"payoff":"..."}, the same turns in the same order as the narration, 5 to 8 of them, and the payoff the name of the real thing.`;

export const LADDER_PACKS: Record<LadderNiche, string> = {
  objects: "Topic area: how a physical object works. Start from the simplest thing a person could make by hand (a rope over a branch, stones across a stream). Each problem is a real physical failure of the previous version (it tips, leaks, snaps, overheats). Each fix adds one part. Stop when the real object appears.",
  tech: "Topic area: how software or the internet works. Start from the simplest possible version (a postcard, one list in one file). Each problem must be a real failure of the previous version (anyone can read it, it is too slow, it breaks at scale), never trivia. Where a step is a simplification of how it really works, say \"roughly\".",
  "science-history": "Topic area: an invention or discovery. Each turn is a real problem the people of the time had and the fix they found, in the true order. Every date, name and number must be in film/FACTS.md with a source, or be left out. Say \"about\" where sources differ.",
  money: "Topic area: how a money system works (UPI, tax, loans). Explain how it works and give no advice: no \"you should\", no guaranteed returns. Every rule, rate or limit needs a source in film/FACTS.md and is stated as of its date. A legal or safety claim must be sourced from an official body.",
};

const SHORT_LADDER = "This film is only 12 to 18 seconds, which overrides the turn counts above: the hook line, then exactly 2 turns, then a payoff of one short line. Keep the whole narration under about 40 spoken words. film/TURNS.json has those 2 turns.";

export const ladderBlock = (niche?: LadderNiche, short = false): string => [LADDER_RULES, niche ? LADDER_PACKS[niche] : "", short ? SHORT_LADDER : ""].filter(Boolean).join("\n");
