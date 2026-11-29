#!/bin/sh
# Removes the render helper service. Your films stay.
launchctl bootout "gui/$(id -u)/com.ytstudio.render" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/com.ytstudio.render.plist"
echo "render helper removed"
