#!/bin/sh
# Inside the sound container only: makes the film's sound with its own script and joins it to the picture.
# usage: sound.sh <fps> <grain>   /in (read-only): mix.py, events.json, video.mp4, any voice files   /out: final.mp4, mix.wav
set -eu
mkdir -p /tmp/work
cd /in
# Everything but the picture goes to a writable copy (the script writes out/mix.wav beside itself). Links are not followed.
find . -type f ! -path ./video.mp4 -exec sh -c 'mkdir -p "/tmp/work/$(dirname "$1")" && cp "$1" "/tmp/work/$1"' _ {} \;
cd /tmp/work
python /tmp/work/mix.py
sh /opt/mango/core/render/mux.sh /in/video.mp4 /tmp/work/out/mix.wav /out/final.mp4 "$1" "$2"
cp /tmp/work/out/mix.wav /out/mix.wav
