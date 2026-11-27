#!/bin/sh
# Removes the helper service and its secret. Your films in ~/ytstudio-films stay.
launchctl bootout "gui/$(id -u)/com.ytstudio.lemohelper" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/com.ytstudio.lemohelper.plist"
rm -rf "$HOME/Library/Application Support/ytstudio-lemo"
echo "lemo helper removed"
