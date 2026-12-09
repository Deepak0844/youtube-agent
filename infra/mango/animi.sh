#!/bin/sh
# Inside the sound image only: runs ONE fixed stop-motion tool on a copy of the film folder.
# usage: animi.sh <tool> [values...]   /in (read-only): the film folder   /out (writable): film/ = the folder after the tool ran
# The copy lives in /out, not /tmp: a whole film's frames do not fit in the 1 GB temporary space.
set -eu
tool=$1
shift
mkdir -p /out/film
cp -R /in/. /out/film/
cd /out/film
trap 'rm -rf /out/film/frames' EXIT
export ANIMI_SKILL=/opt/animi/tools
T=/opt/animi/tools
# The app's own voice takes stand in for the online speech service: put in place before any tool that reads the sound sheet.
if [ -f sound.json ] && [ -f voice/dur.json ]; then python /opt/animi/voice_stage.py; fi
case "$tool" in
  styles) python "$T/animi.py" styles --lang en ;;
  init) python "$T/init_film.py" . --style "$1" --dur "$2" --size "$3" --name "$4" --lang "$5" ;;
  prompt) mkdir -p prompts; python "$T/animi.py" prompt "$1" "$2" "prompts/$3.slots.txt" -o "prompts/$3.txt" --size "$4" ;;
  lint) python tools/film.py lint ;;
  board) python tools/film.py board ;;
  still) python tools/film.py still "$@" ;;
  check)
    # check <png> <n> <rows> <cols> <group> <clean> <edge> <float>
    mkdir -p work
    png=$1 n=$2 rows=$3 cols=$4 group=$5 clean=$6 edge=$7 float=$8
    set -- --n "$n" --rows "$rows" --cols "$cols" --group "$group" --out "work/check_$png.jpg"
    [ "$edge" = none ] || set -- "$@" --allow-edge "$edge"
    [ "$clean" = 1 ] && set -- "$@" --clean
    [ "$float" = 1 ] && set -- "$@" --float
    python "$T/animi.py" check "src/$png.png" "$@" ;;
  slice)
    # slice <png> <prefix> <fragments> <n> <rows> <cols> <group> <clean>
    mkdir -p work/cells
    png=$1 prefix=$2 fragments=$3 n=$4 rows=$5 cols=$6 group=$7 clean=$8
    set -- --n "$n" --rows "$rows" --cols "$cols" --group "$group" --fragments "$fragments"
    [ "$clean" = 1 ] && set -- "$@" --clean
    python "$T/animi.py" slice "src/$png.png" work/cells "$prefix" "$@" ;;
  anchors) python "$T/animi.py" anchors work/cells --prefix "$1" --json "work/anchors_$1.json" --preview "work/cells_$1.jpg" ;;
  live) python "$T/animi.py" live "out/$1.mp4" --out work/liveness.png ;;
  selfcheck) python "$T/selfcheck.py" "out/$1.mp4" --style "$2" ;;
  credit)
    # credit <text>: the film's last 3 seconds carry the licence's credit line (a second encode of the picture; no sound yet)
    name=$(python -I -c "import json;print(json.load(open('sound.json'))['name'])")
    dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "out/$name.mp4")
    mkdir -p work
    printf '%s' "$1" > work/credit.txt
    ffmpeg -v error -y -i "out/$name.mp4" -an -vf "drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:textfile=work/credit.txt:fontcolor=white:fontsize=min(w/30\\,h/24):box=1:boxcolor=black@0.55:boxborderw=h/90:x=(w-text_w)/2:y=h*0.92-text_h:enable='gte(t,$dur-3)'" -c:v libx264 -crf 16 -preset medium -pix_fmt yuv420p out/credited.mp4 ;;
  # the picture only: the app makes the sound and joins it (its mix.py, the same as every film)
  voice) VOICE_STRICT=1 python /opt/animi/voice_stage.py ;;
  render) VOICE_STRICT=1 python /opt/animi/voice_stage.py; python tools/film.py ;;
  *) echo "unknown tool" >&2; exit 2 ;;
esac
