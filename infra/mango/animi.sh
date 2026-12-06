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
case "$tool" in
  styles) python "$T/animi.py" styles --lang en ;;
  init) python "$T/init_film.py" . --style "$1" --dur "$2" --size "$3" --name "$4" --lang "$5" ;;
  prompt) mkdir -p prompts; python "$T/animi.py" prompt "$1" "$2" "prompts/$3.slots.txt" -o "prompts/$3.txt" --size "$4" ;;
  lint) python tools/film.py lint ;;
  board) python tools/film.py board ;;
  still) python tools/film.py still "$@" ;;
  render) python tools/film.py ;;
  *) echo "unknown tool" >&2; exit 2 ;;
esac
