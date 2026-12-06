"""Puts the app's own voice takes where the stop-motion tools look for narration (audio/vo/<id>.wav and <id>.json), so
nothing is ever sent to an online speech service, and writes the subtitles (audio/subs.json) from them.
Runs inside the sound image, in the film folder. Needs sound.json with a "vo" list and voice/dur.json, voice/words.json."""
import hashlib, json, os, subprocess, sys

sys.path.insert(0, os.environ["ANIMI_SKILL"])
import sound  # noqa: E402

strict = os.environ.get("VOICE_STRICT") == "1"  # the full render must have it right; the other tools go on without
try:
    d = sound.load_sheet("sound.json")
except (SystemExit, Exception) as e:  # a sheet that is not finished yet (a time that names a shot not linted yet)
    if strict:
        raise
    print(f"voice: sound.json is not ready yet ({e}); skipped")
    sys.exit(0)
lines = sound.vo_lines(d)
if not lines:
    sys.exit(0)
durs = json.load(open("voice/dur.json"))
words = json.load(open("voice/words.json"))
missing = [L["id"] for L in lines if not os.path.exists(f"voice/{L['id']}.wav") or L["id"] not in durs]
if missing:
    sys.exit("narration " + ", ".join(missing) + " in sound.json has no voice: its ids must be the ids in film/lines.json")
os.makedirs("audio/vo", exist_ok=True)
for L in lines:
    i = L["id"]
    wav = f"audio/vo/{i}.wav"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", f"voice/{i}.wav", "-ac", "1", "-ar", str(sound.SR), wav], check=True)
    key = hashlib.md5(json.dumps([L["text"], sound._voice(d, L)], ensure_ascii=False).encode()).hexdigest()[:10]
    w = [dict(t=x["startS"], d=max(0.01, x["endS"] - x["startS"]), w=x["word"]) for x in words.get(i, [])]
    json.dump(dict(key=key, dur=durs[i], words=w, engine="edge", voice=sound._voice(d, L)), open(f"audio/vo/{i}.json", "w"), ensure_ascii=False)
if all(L.get("t") is not None for L in lines):
    cues = sound.build_subs(d)
    json.dump(cues, open("audio/subs.json", "w"), ensure_ascii=False, indent=1)
    json.dump({L["id"]: round(float(L["t"]), 3) for L in lines}, open("audio/lines.json", "w"))   # where each voice starts, for the app
    sound.write_srt(cues, f"{d.get('name', 'film')}.srt")
    print(f"voice: {len(lines)} narration lines in place, {len(cues)} subtitle chunks")
elif strict:
    sys.exit("every narration line in sound.json needs its start time t before the film can be made")
else:
    print(f"voice: {len(lines)} narration lines in place; subtitles wait until every line has a t")
