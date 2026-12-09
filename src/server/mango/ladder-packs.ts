import type { LadderNiche } from "./prompts";

// What the treatment run is told for the ladder shape (the shape the owner's winning Shorts share), and one short
// rule per topic area. Prompt text only: it goes into PROMPTS.treatment when the brief asks for a ladder.

export const LADDER_RULES = `This film is a LADDER, not a plain explainer. Build the whole narration as one chain:
- Line 1 is the hook: it teases the surprising end result in plain words and says the topic's common name (\"Your borewell water comes out of a crack in solid rock. How?\"), never a setup or a negation. Line 2 then sets up the simplest version: "If you [do one trivial everyday thing], you have a [rough version of the thing]." If input/brief.md gives an Opening hook, line 1 of film/lines.json is exactly that text; if that text is not itself the "If you..." setup, the setup comes right after it.
- Then 5 to 8 turns. Each turn is "But [one concrete problem with the version so far]." then "So [one fix]." The fix must cause or reveal the next problem. One or two short lines per turn.
- Make it matter to the viewer within 5 seconds: the first "But" is a loss they would feel (their photos, money, time, safety), said in everyday words, not a part failing.
- Every problem is something that can be drawn happening (it burns, floods, goes dark, snaps, vanishes), and the picture shows it happening.
- A real documented event is optional. Use one, late in the chain, only if it happened to the viewer's kind of person, its source says the very problem the line says, and the line still reads as the next step in the same person's story; say what it meant for people, only as far as the source supports, with that source in film/FACTS.md. Never join the event to a claim its source does not make, and never move the picture to another city for it. Add no sentence that only vouches for it, such as "That really happened." Otherwise leave it out: never invent or stretch one.
- The payoff turns the viewer's view of something they already own or do (the app on their phone, the switch on their wall).
- Keep one person and one place for the whole film. The same person takes the damage in the same spot, worse each time, and the picture returns there (a cut-open view of the same room or machine). Where the problems are caused by someone, such as a thief, keep that one character too.
- One dry, plain joke about what just happened, drawn from this topic, never at a real person's or group's expense.
- Just before the payoff, one surprising fact about the thing that most people do not know, with its source in film/FACTS.md. A well-known story with no reliable source is left out, however good it sounds.
- Name each new part the moment it appears ("This is a jib."), and show it on screen at that moment, not later. Each line's picture shows the problem or the fix.
- The last turn arrives at the real thing and says so. End on that payoff. No intro, no "in this video", no call to action (no subscribe, no comment below).
- Keep the narration brisk: spoken fast and plain, within the length in the brief. Use only words a 12-year-old knows; name a real part once and say what it does in the same line.
The owner should approve the narration the first time. Before you finish, check the narration once as a viewer who knows nothing about the topic and hears each line only once, and fix it yourself:
- Simple words that already mean something else are not used for the thing (a "water hole" is where animals drink; say "tiny well").
- A line holds one idea. A line with two commas or more than about 18 words is split or cut down (the 12 to 18 second film keeps its own limit).
- A fix and the next problem never share words that mean different things (a protector that "cuts the power", then "a power cut"): reword one.
- Line 2 calls the simple version by a smaller, different word, never by the name of the payoff, and what it says is true.
- Each "So" line answers the problem in the line just before it; nothing (a real event, a joke, a fact) stands between a problem and its fix.
- No line only repeats the line before it, and the joke makes plain sense on first hearing.
- A problem line says plainly what physically happened ("the water slid back down the pipe"); a joke is added to that fact, never put in its place.
- Every line is one natural sentence a person would say aloud, and the payoff brings in no new comparison or object the film has not shown.
- No line only vouches for another ("That really happened").
Also write film/TURNS.json beside lines.json: {"turns":[{"line":"n02","problem":"...","fix":"..."}],"payoff":"..."}, the same turns in the same order as the narration, 5 to 8 of them, "line" the id in lines.json of the line where that turn's problem is first said (a different line for each turn, never the first line), and the payoff the name of the real thing.`;

export const LADDER_PACKS: Record<LadderNiche, string> = {
  objects: "Topic area: how a physical object works. Start from the simplest thing a person could make by hand (a rope over a branch, stones across a stream). Each problem is a real physical failure of the previous version (it tips, leaks, snaps, overheats). Each fix adds one part. Stop when the real object appears.",
  tech: "Topic area: how software or the internet works. Start from the simplest possible version (a postcard, one list in one file). Each problem must be a real failure of the previous version (anyone can read it, it is too slow, it breaks at scale), never trivia. Where a step is a simplification of how it really works, say \"roughly\".",
  "science-history": "Topic area: an invention or discovery. Each turn is a real problem the people of the time had and the fix they found, in the true order. Every date, name and number must be in film/FACTS.md with a source, or be left out. Say \"about\" where sources differ.",
  money: "Topic area: how a money system works (UPI, tax, loans). Explain how it works and give no advice: no \"you should\", no guaranteed returns. Every rule, rate or limit needs a source in film/FACTS.md and is stated as of its date. A legal or safety claim must be sourced from an official body.",
};

const SHORT_LADDER = "This film is only 12 to 18 seconds, which overrides the turn counts above: the hook line only as the opening (no separate \"If you...\" setup line), then exactly 2 turns, then a payoff of one short line. Keep the whole narration under about 40 spoken words. Leave out the real-event line, the joke and the surprising fact; keep the one person and place. film/TURNS.json has those 2 turns.";

/** The build rule for a ladder film's burned captions: a few words at a time, on the voice. */
export const WORD_CAPTIONS = `Captions: this film is a ladder Short, so its burned captions are word captions, which replace the style's caption box and any caption design in the treatment.
- Show 1 to 3 words at a time, large (at least 64 px on a 1080 wide film), centred in the upper third, on a small plate in the style's colours. Never cover the subject.
- Each group appears exactly when its first word is spoken, from input/words.json (times count from each line's start). Take the spelling from film/lines.json, not from words.json.
- In window.TEXTS give each group an id starting "word-" and pass: true. They follow the voice, so the reading-time rule is not for them.
- film/cues.json still holds the whole narration lines, for the subtitle file.`;

export const ladderBlock = (niche?: LadderNiche, short = false): string => [LADDER_RULES, niche ? LADDER_PACKS[niche] : "", short ? SHORT_LADDER : ""].filter(Boolean).join("\n");
