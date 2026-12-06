import { PROMPTS, SOUND_REFERENCE, HERE } from "@/server/mango/prompts";

// What each AI run of a stop-motion film is asked. The directing rules come only from the toolkit's own guides (ref/guides, whole);
// these prompts say the step's task and how this app's tools stand in for the guides' commands. The research and the script are
// asked exactly as for every film: only the drawing differs.

export const HERE_ANIMI = `You are making one stop-motion film, in one session from the research to the finished film. The owner's brief is in input/brief.md.
The guides in ref/guides are the toolkit's own and speak of commands and of a shell. This app runs them for you: where a guide tells you to run something, use these tools instead; everything else in the guides applies.
- You have no shell and no setup to run. Do not ask the owner questions.
- animi(tool, ...) runs one fixed tool on the film folder: styles, init, prompt, lint, board, still, check, slice, anchors, live, selfcheck, voice, render (voice puts the app's voice takes in place and works out the subtitle times: run it after you change the t values in sound.json). It replaces every "$PY $S/animi.py ...", "init_film.py", "film.py lint|board|still", "selfcheck.py" and the final "film.py" of the guides. What it prints comes back to you.
- The tool named credit belongs to the app: it burns the toolkit licence's credit line into the finished picture. Never call it and never write a credit, sign-off or title card yourself.
- make_picture(name, promptFile or prompt, aspect, transparent, refs, redo) replaces gen.sh and image_gen: ONE picture from a finished prompt, saved as film/src/<name>.png. It costs real money: the owner approves a total, there is a hard cap and a picture limit, and a request over them is refused. Plan the whole image list first; never make a picture to try an idea.
- look(file) shows you a sheet or still the tools made (film/work/...) or a picture you made. Every picture you look at is re-read by all later replies: look as few times as the checks need.
- voice_lines() voices film/lines.json with the studio's voice, checked by speech-to-text. There is no edge-tts and no voice to choose: the app puts its own takes where sound.json's narration looks for them.
- sound_check() runs film/mix.py against a silent picture of the film's length and measures it. events() reads the film's length. milestone(name) reports progress.
- Not used here: setup.sh, the review page, title and end cards, sound.py (vo, build, mux, check) and the score and foley of sound.json. The app makes the sound from film/mix.py and joins it to your picture.
- The project folder is film/, as in the guides: sound.json, production-log.md, prompts/, src/, tools/film.py. The app makes film/voice/, film/audio/, film/work/, film/out/, film/events.json and film/cues.json: never write those yourself.
- mix.py starts with sys.path.insert(0, os.environ["LIB"]), reads events.json (its "lines" are the second each voice line starts) and voice/<id>.wav beside itself, and writes out/mix.wav (48 kHz stereo). It sees no other file of the film: put the times of your hits and foley in it as numbers, from your shot list.
- The tools run with no network. Write each file whole, in one go. Every reply re-reads everything so far, so use few replies.`;

const swap = (text: string, from: string, to: string): string => {
  if (!text.includes(from)) throw new Error(`the stop-motion prompt expected to find: ${from.slice(0, 60)}`);
  return text.replace(from, () => to);
};

const BUILD = `Your task now: the whole stop-motion film, picture and sound. Web search is over.
Read in full: ref/guides/workflow.md, ref/guides/directing.md, ref/guides/prompts.md, ref/guides/compositing.md, ref/guides/quality.md, ref/style/STYLE.md, input/brief.md, input/durations.json, input/words.json, film/TREATMENT.md, film/FACTS.md and film/lines.json (the real voice: time the film to it). Open ref/guides/api.md, pitfalls.md, realism.md, sound.md and new-style.md only when a step needs them.
${SOUND_REFERENCE}
In this order, as workflow.md lays it out:
1. Plan: film/production-log.md (logline, beat sheet, shot list timed to input/durations.json, layered action table, image list). Short and decisive. The image list is the money: the fewest pictures that carry the film.
2. animi init (the style of this film, dur = the film's length in seconds, size portrait for a tall (1080x1920) film and landscape for a wide (1920x1080) one, never square: the app refuses a film of another shape than the brief, a short name, lang en). Then in film/sound.json write "vo": one entry for every line of film/lines.json, the same id and the same text, each with t = the second its shot starts. Do not add a voice, music plan or hits to it.
3. Slot files and animi prompt for every picture, then make_picture: the character sheets and one or two backgrounds first, look at them, then the rest. For each sheet: animi check, then look at the sheet and compare every cell with its line of the plan, then animi slice and anchors. A cell that is wrong is made again with redo, at most three times, naming the miss in the slot.
4. film/tools/film.py: SHOTS, build(), load() and render(). animi lint, then board, then still on the key drawings; fix what they show.
5. film/mix.py: the narration from voice/<id>.wav at the starts in events.json, a short score and the foley of your hits, all made in numpy with the library above. Run sound_check. Write film/CREDITS with what the film used, as the guides ask.
6. animi render once, when lint and the board are clean: it draws every frame. Then selfcheck and look at its sheets, fix, and stop. Do not render more often than the checks need: every render takes minutes.
Never write a credit, sign-off or title card of your own.`;

export const ANIMI_PROMPTS = {
  here: () => HERE_ANIMI,
  treatment: (_style: unknown, shape?: Parameters<typeof PROMPTS.treatment>[1]) => {
    let t = PROMPTS.treatment(undefined, shape);
    t = swap(t, HERE, HERE_ANIMI);
    t = swap(t, "ref/guides/DIRECTOR.md, ref/style/STYLE.md, input/brief.md", "ref/guides/directing.md, ref/style/STYLE.md, input/brief.md");
    t = swap(t, "(DIRECTOR.md section 4, all eight parts)", "(directing.md: the logline, the beat sheet and a shot list; the pictures are drawn later, so say what each shot shows)");
    return t;
  },
  // A stop-motion film has no sample-frame step: the steps never ask for one.
  look: () => { throw new Error("a stop-motion film has no sample-frame step"); },
  build: () => BUILD,
  reread: "This is a new session and you have read nothing yet: first read ref/guides/directing.md, ref/guides/workflow.md, ref/style/STYLE.md, input/brief.md, film/TREATMENT.md and film/FACTS.md, even where the task below says you have read them. Pictures already in film/src are paid for: use them, never make them again without a reason.",
  shapeFix: PROMPTS.shapeFix,
  fix: () => "The app rendered the film and these checks failed (input/checks.md). Fix them all in this one round with the animi tools, then run animi render once and stop. Remake a picture only if a check names it: every picture costs money. Everything you re-read stays in the session, so look only where a check needs it.",
  resume: PROMPTS.resume,
};
