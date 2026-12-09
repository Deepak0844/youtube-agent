#!/bin/sh
# Removes the render helper service. Your films stay.
launchctl bootout "gui/$(id -u)/com.aistudio.render" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/com.aistudio.render.plist"
echo "render helper removed"
